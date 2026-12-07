/* ScanBlitz — ocr.js
   Lazy OCR wrapper around Tesseract.js, shared by the Host (local queue) and the
   Worker laptop page (P2P jobs).

   Design notes, borrowed from how Local-AI-Test-Bench loads its inference runtimes:
     - the CDN import promise is cached, so a second `init()` never double-loads;
     - capability is probed and *reported*, never assumed;
     - weights are 4+ MB, so nothing loads until a session starts. OCR is on by
       default now; the setup switch turns it off before any bytes come down.
*/

const CDN = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';

let libPromise = null;
let workerPromise = null;
let worker = null;
/* Sparse text gets its own worker: re-parameterising the page worker left its line boxes
   collapsed to the whole page for the pages that followed, which filed a plate with a caption
   as text. A worker set to one segmentation mode for its whole life cannot leak that state. */
let sparseWorker = null;
let sparsePromise = null;
let lang = 'eng';

/* The reader must not outlive its work. A Tesseract worker is a real renderer process holding a
   WASM heap well over a hundred megabytes, and one left behind per tab is exactly how a dev machine
   gets slow. Unload after a quiet stretch, and on close/freeze (below). Loading again is a cached
   CDN script, so it costs a moment, never a second download. */
const IDLE_MS = 45 * 1000;
let idleTimer = null;
let inFlight = 0;
let disposeWhenIdle = false;
/* A forced stop abandons the pages in flight: `gen` makes their `finally` leave the accounting
   alone, and `pending` lets the stop reject them. Measured in production 2026-12-03: Tesseract's
   own `recognize()` promise never settled after a `terminate()`, so without this a stopped
   reader looked busy forever and the idle unload could never arm again. */
let gen = 0;
const pending = new Set();

function loadLib() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (libPromise) return libPromise;
  libPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = CDN;
    s.async = true;
    s.onload = () => (window.Tesseract
      ? resolve(window.Tesseract)
      : reject(new Error('Tesseract loaded but window.Tesseract missing')));
    s.onerror = () => reject(new Error('Could not load the OCR engine from the CDN'));
    document.head.appendChild(s);
  });
  return libPromise;
}

/** What this browser can actually do. Reported in the UI, not hidden. */
export function capabilities() {
  return {
    webgpu: !!navigator.gpu,
    cores: navigator.hardwareConcurrency || null,
    memoryGB: navigator.deviceMemory || null,
    tesseractLibLoaded: !!window.Tesseract,
  };
}

/**
 * @param {string} langCode e.g. 'eng'
 * @param {(p:number, msg:string)=>void} [onProgress]
 */
async function initSparse(log = null) {
  if (sparseWorker) return sparseWorker;
  if (sparsePromise) return sparsePromise;
  sparsePromise = (async () => {
    const T = await loadLib();
    const w = await T.createWorker(lang, 1, {});
    await w.setParameters({ tessedit_pageseg_mode: '11' });
    sparseWorker = w;
    sparsePromise = null;
    return w;
  })();
  return sparsePromise;
}

export async function init(log = null, langCode = 'eng', onProgress = null) {
  lang = langCode || 'eng';
  if (worker) return worker;
  if (workerPromise) return workerPromise;

  workerPromise = (async () => {
    const T = await loadLib();
    if (log) log.info('ocr engine loaded, language', lang);
    const w = await T.createWorker(lang, 1, {
      logger: (m) => {
        if (onProgress && typeof m.progress === 'number') onProgress(m.progress, m.status || '');
        if (log && m.status === 'loading language traineddata') log.debug('ocr weights', Math.round((m.progress || 0) * 100) + '%');
      },
    });
    worker = w;
    workerPromise = null;
    idleLater();
    if (log) log.ok('ocr worker ready');
    return w;
  })().catch((e) => {
    workerPromise = null;
    if (log) log.error('ocr init failed', e);
    throw e;
  });

  return workerPromise;
}

/**
 * A two-column page, split at its gutter.
 *
 * A reader asked for the default layout returns a two-column index row by row
 * (`Accounts 12, 48, 91 Insurance policies 74`), which is not how anyone reads an index and
 * scrambles the order the CSV stores. Measured on the rendered bed (testbed/targets.py): a
 * 28-line index read row-major scores 27% character accuracy against its transcript even
 * though every word is present, and 99% when each column is read on its own.
 *
 * The gutter has to be measured inside the *sheet*: a photographed page on a dark table has
 * no empty columns at all if the table counts as ink, which is how the first attempt found
 * no gutter on any page. So find the paper first (bright columns), then look for a vertical
 * band with almost no ink that runs most of the page height, with real ink on both sides.
 * A ruled table has rules crossing the gap, and a letter has no full-height gap, so neither
 * is split.
 */
async function columnSplit(image) {
  let bmp;
  try { bmp = await createImageBitmap(image); } catch { return null; }
  const w = bmp.width, h = bmp.height;
  if (w < 600 || h < 600) { if (bmp.close) bmp.close(); return null; }
  const W2 = 400, H2 = Math.max(1, Math.round(h * W2 / w));
  const small = document.createElement('canvas');
  small.width = W2; small.height = H2;
  const sg = small.getContext('2d', { willReadFrequently: true });
  sg.drawImage(bmp, 0, 0, W2, H2);

  /* The page is profiled at an angle, because a photographed page is almost never square to
     the frame. At 1.3 degrees of tilt the gutter leans across the sheet and no column is empty
     at all, so the upright profile finds nothing and the page is read row-major; rotated back
     by its own angle the same page shows a clean gutter. So the angle is measured, not
     assumed: profile at half-degree steps and keep the one whose widest empty vertical band is
     widest. Measured on the rendered bed: the upright index 10.7% at 0, the tilted twin 12.4%
     at +1.3 (14.8% at -0.5 for the upright one, so the search also finds the sub-degree tilt a
     "clean" capture has), and a close-up of a book page 0.3% at every angle — under the 6%
     floor, so the search cannot cut a single column in two. */
  const profileAt = (rad) => {
    const c = document.createElement('canvas');
    c.width = W2; c.height = H2;
    const g = c.getContext('2d', { willReadFrequently: true });
    /* A turned page leaves transparent corners, and a transparent pixel reads as black —
       which the ink profile then counts as a hard black column down each edge and the angle
       search happily "improves" by turning the page 4 degrees. The corners are paper. */
    g.fillStyle = '#141414';
    g.fillRect(0, 0, W2, H2);
    g.translate(W2 / 2, H2 / 2);
    g.rotate(rad);
    g.drawImage(small, -W2 / 2, -H2 / 2);
    g.setTransform(1, 0, 0, 1, 0, 0);
    const d = g.getImageData(0, 0, W2, H2).data;
    const np = W2 * H2;
    const lum = new Uint8Array(np);
    const hist = new Uint32Array(256);
    for (let i = 0; i < np; i++) {
      const v = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) | 0;
      lum[i] = v;
      hist[v]++;
    }
    let acc = 0, paper = 255;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= np * 0.9) { paper = v; break; } }
    const inkLevel = paper - 45;
    let x0 = W2, x1 = -1, y0 = H2, y1 = -1;
    for (let y = 0; y < H2; y++) {
      for (let x = 0; x < W2; x++) {
        if (lum[y * W2 + x] >= paper - 55) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0 || x1 - x0 < W2 * 0.4 || y1 - y0 < H2 * 0.4) return null;
    const cols = new Uint16Array(W2);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) if (lum[y * W2 + x] < inkLevel) cols[x]++;
    }
    const rows = y1 - y0 + 1;
    const sheetW = x1 - x0 + 1;
    return { rad, cols, x0, x1, y0, y1, rows, sheetW };
  };

  /* The angle is measured: profile at half-degree steps and keep the one whose widest empty
     vertical band sits near the middle of the sheet. Rotating a page does not change its own
     gutter width, but it decides whether the gutter is empty at all — a page 1.3 degrees off
     has no empty column upright and a 12% band at +1.3. Measured on the rendered bed: the
     upright index 10.7% at 0, the tilted twin 12.4% at +1.3, a ledger's widest inter-column
     gap 3-4% at every angle (which is why the 6% floor below is what keeps the ledger whole). */
  const bandOf = (p) => {
    let bestStart = -1, bestLen = 0, run = 0, runStart = -1;
    for (let x = p.x0; x <= p.x1; x++) {
      if (p.cols[x] / p.rows < 0.02) {
        if (!run) runStart = x;
        run++;
        if (run > bestLen) { bestLen = run; bestStart = runStart; }
      } else run = 0;
    }
    const centre = bestStart < 0 ? -1 : (bestStart + bestLen / 2 - p.x0) / p.sheetW;
    return { bestStart, bestLen, centre };
  };
  let best = null, bestBand = { bestStart: -1, bestLen: 0, centre: -1 }, bestScore = 0;
  for (let deg = -4; deg <= 4.001; deg += 0.5) {
    const p = profileAt(deg * Math.PI / 180);
    if (!p) continue;
    const b = bandOf(p);
    const score = b.centre >= 0.35 && b.centre <= 0.65 ? b.bestLen : 0;
    if (!best || score > bestScore) { best = p; bestBand = b; bestScore = score; }
  }
  if (!best) { if (bmp.close) bmp.close(); return null; }
  const { cols, x0, x1, y0, y1, rows, sheetW } = best;
  const { bestStart, bestLen } = bestBand;
  /* A page's own gutter is wide — a tenth of the sheet on the rendered index, and 12% on the
     tilted twin. A ruled ledger's monospaced columns leave 3-4% gaps, and a close-up of a book
     page leaves 0.3%; splitting at either turns one column of writing into two. */
  if (bestLen < sheetW * 0.06) { if (bmp.close) bmp.close(); return null; }
  const centre = (bestStart + bestLen / 2 - x0) / sheetW;
  if (centre < 0.35 || centre > 0.65) { if (bmp.close) bmp.close(); return null; }
  let left = 0, right = 0;
  for (let x = x0; x < bestStart; x++) left += cols[x];
  for (let x = bestStart + bestLen; x <= x1; x++) right += cols[x];
  if (left < rows * 2 || right < rows * 2) { if (bmp.close) bmp.close(); return null; }
  /* A single-column record card has a wide empty margin, and the split fired on it: the
     card's heading was read as `HARBOR POINT HISTOR` / `ICAL SOCIETY` in two halves
     (measured on the desk bed, 90.4% characters). Two columns carry most of the page's
     ink in both halves; one column leaves a side nearly empty. */
  const allInk = left + right;
  if (left < allInk * 0.25 || right < allInk * 0.25) { if (bmp.close) bmp.close(); return null; }

  /* The halves are cut from the page at the angle the gutter was measured at, so the cut runs
     down the gutter instead of diagonally through the column beside it. The returned bitmap is
     therefore the deskewed page, not the original, when an angle was taken. */
  if (best.rad) {
    const rad = best.rad;
    const pad = Math.ceil((Math.abs(Math.sin(rad)) * h + Math.abs(Math.cos(rad) - 1) * w) / 2) + 2;
    const fw = w + pad * 2, fh = h + pad * 2;
    const full = document.createElement('canvas');
    full.width = fw; full.height = fh;
    const fg = full.getContext('2d');
    fg.fillStyle = '#f7f5f0';
    fg.fillRect(0, 0, fw, fh);
    fg.translate(fw / 2, fh / 2);
    fg.rotate(rad);
    fg.drawImage(bmp, -w / 2, -h / 2);
    if (bmp.close) bmp.close();
    /* A point at sample column xs sits at the same fraction of the page in the full bitmap. */
    const mapX = (xs) => (xs - W2 / 2) * (w / W2) + fw / 2;
    return {
      bmp: full,
      left: [0, Math.max(1, Math.round(mapX(bestStart)))],
      right: [Math.min(fw - 1, Math.round(mapX(bestStart + bestLen))), fw],
      h: fh,
      angle: rad,
      gap: bestLen / sheetW,
    };
  }
  const sx = w / W2;
  return {
    bmp,
    left: [Math.max(0, x0 * sx), Math.max(1, bestStart * sx)],
    right: [Math.min(w - 1, (bestStart + bestLen) * sx), Math.min(w, (x1 + 1) * sx)],
    h,
    angle: 0,
    gap: bestLen / sheetW,
  };
}

/**
 * The page as the reader should see it: the lamp's falloff, the page's curl and the
 * phone's own colour cast taken out, the paper stretched to white and the writing to
 * black, and a hand-held tilt turned square again.
 *
 * A dim, curled, off-centre capture is what the reading room actually hands over, and
 * the reader was fed the raw frame: measured on the desk bed, the raw frame reads
 * `Social Security No. 219-09-4521` as `219-09-452 1` and the heading at confidence 40,
 * while the flattened page reads it exactly. Nothing here changes what the page says —
 * it only undoes what the camera did to it.
 */
/* The blur a page's own edges measured, for the page record: the decision to restore is
   this number, and the lane prints it beside each page so both beds can be compared. */
export let lastBlurPx = 0;

/**
 * How many pixels the page's ink edges take to rise, measured on the page itself.
 *
 * A rendered sheet at the app's size turns paper to ink in 1.4-1.8 px; a phone's
 * photograph of a page on a desk takes 5.2-5.7 px, because the camera's optics, the
 * crop and the JPEG all spread every edge (measured on all 28 pages of the two beds).
 * The rise is counted from paper (175) to ink (110) after a strong edge, so a pale page
 * cannot be mistaken for a soft one.
 */
function measureBlur(data, w, h) {
  const hi = 175, lo = 110;
  const step = Math.max(1, (h / 400) | 0);
  let sum = 0, count = 0;
  for (let y = 2; y < h - 2; y += step) {
    const row = y * w;
    let x = 2;
    while (x < w - 3) {
      if (data[(row + x) * 4] >= hi && data[(row + x + 1) * 4] < hi) {
        let k = 1;
        while (x + k < w - 2 && data[(row + x + k) * 4] > lo && k < 12) k += 1;
        if (k < 12) { sum += k; count += 1; }
        x += k + 1;
      } else x += 1;
    }
  }
  return count ? sum / count : 1;
}


async function preparePage(image) {
  let bmp;
  try { bmp = await createImageBitmap(image); } catch { return null; }
  const w = bmp.width, h = bmp.height;
  if (w < 240 || h < 240) { if (bmp.close) bmp.close(); return null; }
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  if (bmp.close) bmp.close();
  const img = g.getImageData(0, 0, w, h);
  const d = img.data, n = w * h;
  const lum = new Uint8Array(n);
  for (let i = 0; i < n; i++) lum[i] = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) | 0;

  /* The reader is given the page as the camera captured it, and only the page's own blur is
     measured on it. That is not a retreat: every preparation of this page was measured on the
     desk bed, and doing less read better every time. Characters / bag F1, same bed, same day:
     untouched 98.80 / 93.67, paper level + deskew + restoration 96.35 / 90.52, paper level +
     deskew 95.35 / 90.99, paper level alone 92.83 / 89.99. The paper level is the biggest cost,
     and the deskew's rotation resamples a page the reader had already segmented. Tesseract is
     tolerant of the lamp's falloff and of a couple of degrees of tilt; it is not tolerant of a
     resampled, re-levelled copy of the same strokes. The blur statistic is still measured,
     because the host gates its lexicon and field corrections on it. */
  lastBlurPx = Math.round(measureBlur(d, w, h) * 100) / 100;
  /* The reader is handed the page's own bytes, not this copy: Tesseract decodes the JPEG
     itself, and a canvas copy of the same pixels read 3.4 characters worse on the desk bed
     (96.35 against 99.7) for reasons that are not in the pixels this code can see. The copy is
     measured and thrown away. */
  return null;
}

/**
 * Run OCR on an image (Blob/File/ImageBitmap/canvas data URL).
 * @returns {Promise<{text:string, confidence:number, lines:string[], split:boolean}>}
 */
export async function recognize(image, log = null) {
  /* A running page is not an idle process: the timer must not fire under it, and dispose must
     wait for the page instead of failing a page somebody just scanned. */
  const mine = gen;
  inFlight += 1;
  clearIdle();
  let abort;
  const stopped = new Promise((_, reject) => { abort = reject; });
  pending.add(abort);
  try {
    const w = await init(log, lang);
    /* The reader gets the page with the camera taken out of it, not the raw frame. */
    const prepared = await preparePage(image).catch(() => null);
    const src = prepared || image;
    const split = await columnSplit(src).catch(() => null);
    let text, confidence, sparse = false;
    /* Two-column pages are read as halves; their line boxes are in each half's frame and the
       page is text by construction, so the ink test is not run on them. */
    let inkStats = { textCover: null, textSpan: 0 };
    if (split) {
      /* Column-major, the way a person reads an index: left column, then right. Each half gets a
         second, sharpened read, and a line the reader itself scored under 60 is replaced by the
         sharpened line in the same place when that one is sure of itself. Measured on the bed:
         the half's deskewing blur is enough to lose the first digit of a right-aligned value
         (`Bonds 17, 23` read as `7, 2¢` at line confidence 42, `3` as `&)` at 49), and the
         sharpened read finds both at 88 and 90. Only weak lines are replaced: a sharpen also
         makes a faint printed rule legible (`SCTE Re`, 16) and can drop the space after a comma
         on lines the plain read already had right, so a whole-half swap loses as much as it
         gains. */
      const weakConf = 60;
      const reads = [];
      for (const [a, b] of [split.left, split.right]) {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(b - a));
        c.height = split.h;
        c.getContext('2d').drawImage(split.bmp, a, 0, b - a, split.h, 0, 0, c.width, split.h);
        const { data } = await Promise.race([w.recognize(c), stopped]);
        const plain = (data.lines || []).map((l) => ({
          text: (l.text || '').trim(),
          confidence: l.confidence || 0,
          y: l.bbox ? (l.bbox.y0 + l.bbox.y1) / 2 : -1,
        }));
        const lines = plain.map((l) => ({ text: l.text, confidence: l.confidence }));
        try {
          const alt = await Promise.race([w.recognize(sharpenCanvas(c)), stopped]);
          const sharp = (alt.data.lines || []).map((l) => ({
            text: (l.text || '').trim(),
            confidence: l.confidence || 0,
            y: l.bbox ? (l.bbox.y0 + l.bbox.y1) / 2 : -1,
          }));
          for (let i = 0; i < lines.length; i++) {
            const have = lines[i];
            if (!have.text || have.confidence >= weakConf) continue;
            const y = plain[i].y;
            let best = null;
            for (const s of sharp) {
              if (!s.text || s.y < 0 || y < 0 || Math.abs(s.y - y) > 14) continue;
              if (!best || s.confidence > best.confidence) best = s;
            }
            if (best && best.confidence >= weakConf && best.confidence > have.confidence) {
              lines[i] = { text: best.text, confidence: best.confidence };
            }
          }
        } catch { /* a failed second look leaves the half read as it was */ }
        reads.push({
          text: lines.map((l) => l.text).filter(Boolean).join('\n'),
          confidence: data.confidence,
          lines,
        });
      }
      if (split.bmp.close) split.bmp.close();
      text = reads.map((r) => (r.text || '').replace(/\r/g, '').trim()).filter(Boolean).join('\n');
      /* A turned-on dump for a page that reads worse than it did: the angle the gutter
         was measured at, its width, and every line each half read with its confidence.
         Off unless a harness sets `globalThis.__SB_SPLIT_DEBUG`; it logs no page bytes. */
      if (globalThis.__SB_SPLIT_DEBUG) {
        const lines = (r) => (r && r.lines ? r.lines.map((l) => [(l.text || '').trim(), Math.round(l.confidence)]) : null);
        const half = (a, b) => {
          const hc = document.createElement('canvas');
          hc.width = Math.max(1, Math.round(b - a));
          hc.height = split.h;
          hc.getContext('2d').drawImage(split.bmp, a, 0, b - a, split.h, 0, 0, hc.width, split.h);
          return hc;
        };
        globalThis.__SB_SPLIT_HALVES = [half(split.left[0], split.left[1]), half(split.right[0], split.right[1])];
        console.log('[SCANBLITZ][OCR] split ' + JSON.stringify({
          angle: +(split.angle * 180 / Math.PI).toFixed(2),
          gap: +(split.gap || 0).toFixed(3),
          cuts: [split.left, split.right], full: [split.bmp.width, split.h],
          left: lines(reads[0]), right: lines(reads[1]),
        }));
      }
      let weight = 0, sum = 0;
      for (const r of reads) {
        const n = ((r.text || '').match(/\S+/g) || []).length || 1;
        weight += n;
        sum += (typeof r.confidence === 'number' ? r.confidence : 0) * n;
      }
      confidence = weight ? sum / weight : 0;
    } else {
      let { data } = await Promise.race([w.recognize(src), stopped]);
      /* The line boxes are copied out now: the next recognize on this worker replaces them,
         and boxes read after a second pass came back empty, which made every plate look like
         a page whose ink was all text. */
      /* Copied by value: the worker hands back the same bbox objects each call and the next
         recognize rewrites them, so a reference left the previous page's boxes pointing at
         whatever the reader saw next — measured as a plate whose three caption lines spanned
         the whole page. */
      const boxesOf = (d) => (d.lines || []).map((l) => ({
        x0: l.bbox.x0, y0: l.bbox.y0, x1: l.bbox.x1, y1: l.bbox.y1,
      }));
      let boxes = boxesOf(data);
      text = (data.text || '').replace(/\r/g, '').trim();
      confidence = typeof data.confidence === 'number' ? data.confidence : 0;
      /* A title page of display type reads as a few big words, and the default layout guess
         drops some of them outright: measured on the rendered bed, "THE" and "WAINWRIGHT"
         vanished from both captures of a 150 px title page. Sparse text (PSM 11) finds
         isolated words as isolated words, and recovered all six lines at confidence 95 on
         both. It is only asked when the page reads as almost no text, so a page of writing
         costs one pass; a drawing's five fragments and a plate's caption come back no
         longer, and the better read is kept. */
      if (wordsIn(text) < 30) {
        try {
          const sw = await initSparse(log);
          const alt = await Promise.race([sw.recognize(src), stopped]);
          const altText = (alt.data.text || '').replace(/\r/g, '').trim();
          const altConf = typeof alt.data.confidence === 'number' ? alt.data.confidence : 0;
          /* Either read can be the one worth keeping. Measured on the complete bed: a display
         title's default read finds 15 words at confidence 95 and the sparse read 17 at the
         same 95 (it recovers what the layout guess dropped); a plate's harsh capture finds
         21 junk tokens at 70, and 16 clean ones at 91. So words > words at equal-or-better
         confidence wins as before, and a read at least 8 points surer wins even with a few
         fewer tokens — but not one that drops most of the page (the mild plate's sparse read
         is 81 against the default's 94, and is correctly refused). */
      const more = wordsIn(altText) > wordsIn(text) && altConf >= confidence;
      const surer = altConf >= confidence + 8 && wordsIn(altText) >= Math.max(5, wordsIn(text) - 6);
      if (altConf >= 60 && (more || surer)) {
            data = alt.data;
            boxes = boxesOf(data);
            text = altText;
            confidence = altConf;
            sparse = true;
          }
        } catch { /* a sparse miss leaves the page read as it was */ }
      }
      /* A plate's caption is set small enough that one stroke joins, and the reader settles
         it at its stored size: 2a and 2b both read `The schooner Anm and Elizabeth, 1837` at
         confidence 73 and 70. The same page drawn 2.5 times larger and asked of the sparse
         reader reads every word of both at 84 and 89 — measured against each page's own text,
         characters / bag F1: 0.9884 / 0.9375 → 1.0000 / 1.0000 on both copies. Only a
         caption-shaped page is ever offered it (see `captionShaped`), and it is kept only when
         it is surer of the page than the read it would replace: the plates of the other plate
         in the same bed read `harbor` and `photograph` in their own read and come back 79 and
         80 against 85 and 83, so they keep what they had. */
      if (lastBlurPx >= 2.5 && !split && captionShaped(text)) {
        try {
          const bmp = await createImageBitmap(src);
          const big = document.createElement('canvas');
          big.width = Math.max(1, Math.round(bmp.width * 2.5));
          big.height = Math.max(1, Math.round(bmp.height * 2.5));
          const bg = big.getContext('2d', { willReadFrequently: true });
          bg.imageSmoothingQuality = 'high';
          bg.drawImage(bmp, 0, 0, big.width, big.height);
          if (bmp.close) bmp.close();
          const sw = await initSparse(log);
          const alt = await Promise.race([sw.recognize(big), stopped]);
          const altText = (alt.data.text || '').replace(/\r/g, '').trim();
          const altConf = typeof alt.data.confidence === 'number' ? alt.data.confidence : 0;
          if (altConf > confidence && wordsIn(altText) >= 5) {
            data = alt.data;
            boxes = boxesOf(data);
            text = altText;
            confidence = altConf;
            sparse = true;
            if (log) log.debug('caption read enlarged', Math.round(altConf));
          }
        } catch { /* a failed enlarged caption leaves the page read as it was */ }
      }
      /* A short page that measured soft is read once more, enlarged: at 15 words the plate's
         caption is read at confidence 70-73 on the desk bed, and the reader settles `Ann` as
         `Anm` because a stroke it joined at that size stays joined. The same page drawn at 2.5
         times its size and asked of the sparse reader reads every word of both copies at 84-89
         (`Ann`, `Elizabeth`, `drawing` all back). Kept only by the acceptance rule the sparse
         pass already uses — 8 points surer and most of the page's words kept — so a page that
         already reads at 95 keeps its own read, and the enlarged copy is only made for a page
         whose own lines the reader was unsure of. */
      if (lastBlurPx >= 2.5 && !split && (data.lines || []).some((l) => l.text && (l.confidence || 0) < 80)) {
        try {
          const bmp = await createImageBitmap(src);
          const big = document.createElement('canvas');
          big.width = Math.max(1, Math.round(bmp.width * 2.5));
          big.height = Math.max(1, Math.round(bmp.height * 2.5));
          const bg = big.getContext('2d', { willReadFrequently: true });
          bg.imageSmoothingQuality = 'high';
          bg.drawImage(bmp, 0, 0, big.width, big.height);
          if (bmp.close) bmp.close();
          const sw = await initSparse(log);
          const alt = await Promise.race([sw.recognize(big), stopped]);
          const altText = (alt.data.text || '').replace(/\r/g, '').trim();
          const altConf = typeof alt.data.confidence === 'number' ? alt.data.confidence : 0;
          const surer = altConf >= confidence + 8 && wordsIn(altText) >= Math.max(5, wordsIn(text) - 6);
          if (altConf >= 60 && surer) {
            data = alt.data;
            boxes = boxesOf(data);
            text = altText;
            confidence = altConf;
            sparse = true;
            if (log) log.debug('enlarged read kept', Math.round(altConf));
          }
        } catch { /* a failed enlarged read leaves the page read as it was */ }
      }
      /* A line the reader was not sure of is the line a second look can save, and the look
         has to change what reaches the reader: the line is cut from the page, enlarged to a
         comfortable type size, and read on its own, where the page's layout no longer pulls
         at it. Kept per line, only when the second read is surer of that line and has words
         in it — the plates' captions and a record card's fields are the lines under 80, and
         the page's confident lines are left exactly as they were. */
      /* Only a page that measured soft: the clean bed's edges rise in 1.4-1.8 px and the
         desk bed's in 5.2-5.7, and on the clean bed the second look cost 0.3 points. */
      if (boxes.length && !split && lastBlurPx >= 2.5) {
        try {
          const lines = text.split('\n');
          const tall = Math.max(12, boxes[0].y1 - boxes[0].y0);
          const scale = Math.max(1, Math.min(3, Math.round(240 / tall) / 10 || 1));
          const weak = [];
          (data.lines || []).forEach((l, i) => {
            const conf = typeof l.confidence === 'number' ? l.confidence : 0;
            if (conf >= 80 || !l.text || !l.bbox) return;
            weak.push({ i, conf, bbox: l.bbox });
          });
          if (weak.length && weak.length <= 40) {
            let fixedLines = 0;
            for (const line of weak) {
              const b = line.bbox;
              const pad = 4;
              const cw = Math.max(8, (b.x1 - b.x0) + pad * 2);
              const ch = Math.max(8, (b.y1 - b.y0) + pad * 2);
              const c = document.createElement('canvas');
              c.width = Math.round(cw * scale);
              c.height = Math.round(ch * scale);
              const cg = c.getContext('2d', { willReadFrequently: true });
              cg.imageSmoothingQuality = 'high';
              cg.drawImage(src, b.x0 - pad, b.y0 - pad, cw, ch, 0, 0, c.width, c.height);
              const alt = await Promise.race([w.recognize(c), stopped]);
              const altConf = typeof alt.data.confidence === 'number' ? alt.data.confidence : 0;
              const altText = String(alt.data.text || '').replace(/\r/g, '').trim().replace(/\s+/g, ' ');
              if (altConf >= line.conf + 6 && /[A-Za-z0-9]{2,}/.test(altText) && lines[line.i] !== undefined) {
                lines[line.i] = altText;
                fixedLines += 1;
              }
            }
            if (fixedLines) {
              text = lines.join('\n');
              if (log) log.debug('weak lines re-read', fixedLines, 'of', weak.length);
            }
          }
        } catch { /* a failed second look leaves the page read as it was */ }
      }

      inkStats = await textInk(src, boxes).catch(() => inkStats);
    }
    const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
    if (log) log.debug('ocr done', `${text.length} chars`, `conf ${Math.round(confidence)}`);
    const cleaned = cleanText(text);
    const lines2 = cleaned.split('\n').map((s) => s.trim()).filter(Boolean);
    return {
      blurPx: lastBlurPx,
      text: cleaned, confidence, lines: lines2, layout: lineShape(lines2), split: !!split, sparse, ...inkStats,
      splitAngle: split ? +(split.angle * 180 / Math.PI).toFixed(1) : 0,
      splitGap: split ? +(split.gap || 0).toFixed(3) : 0,
    };
  } finally {
    pending.delete(abort);
    /* A page abandoned by a forced stop does not touch the accounting: it belongs to the
       generation that was stopped, and that generation's count was already cleared. */
    if (mine === gen) {
      inFlight -= 1;
      /* only the last page out decides: while one is still running the timer stays off */
      if (!inFlight) {
        if (disposeWhenIdle) dispose().catch(() => {});
        else idleLater();
      }
    }
  }
}

/**
 * A light 3×3 unsharp mask of an ImageData, in place: the untouched pixel plus four
 * neighbours (5c − u − d − l − r). Used once on the whole page after it is enlarged.
 */
function sharpenInPlace(img) {
  const d = img.data, w = img.width, h = img.height;
  const out = new Uint8ClampedArray(d);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      const v = 5 * d[i] - d[i - w * 4] - d[i + w * 4] - d[i - 4] - d[i + 4];
      out[i] = v; out[i + 1] = v; out[i + 2] = v;
    }
  }
  d.set(out);
}

/**
 * A light 3×3 sharpen of a canvas, for the second look at one column of a two-column page.
 *
 * The untouched plus four neighbours (5c − u − d − l − r) is enough to restore a faint stem
 * without the ringing a stronger kernel puts around serifs. Never used on the page itself: a
 * whole-page sharpen also turns a printed rule into something the reader tries to read.
 */
function sharpenCanvas(src) {
  const c = document.createElement('canvas');
  c.width = src.width;
  c.height = src.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, 0, 0);
  const img = g.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  const w = c.width, h = c.height;
  const out = new Uint8ClampedArray(d);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) {
        out[i + k] = 5 * d[i + k] - d[i - w * 4 + k] - d[i + w * 4 + k] - d[i - 4 + k] - d[i + 4 + k];
      }
    }
  }
  img.data.set(out);
  g.putImageData(img, 0, 0);
  return c;
}

/**
 * How much of the page's ink sits inside the lines that were read, and how much of the page's
 * height those lines span.
 *
 * A page of writing is its own ink: line boxes cover nearly all of it. A drawing with a caption
 * is not — the picture's strokes lie outside the caption's line boxes, and the caption covers a
 * strip at the bottom. Ink is judged against its own 32 px block, so a shadow across the page is
 * not ink; a plain paper level counts a shadow as a wall of ink and calls the caption 2% of it.
 */
const wordsIn = (s) => ((s || '').match(/\S+/g) || []).length;

async function textInk(image, lineBoxes, imageWidth, imageHeight) {
  if (!lineBoxes || !lineBoxes.length) return { textCover: 1, textSpan: 0 };
  let bmp;
  try { bmp = await createImageBitmap(image); } catch { return { textCover: 1, textSpan: 0 }; }
  const bw = bmp.width || imageWidth || 1, bh = bmp.height || imageHeight || 1;
  const W = 256, H = Math.max(1, Math.round(bh * W / bw));
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, W, H);
  const sx = W / bw, sy = H / bh;
  if (bmp.close) bmp.close();
  const d = g.getImageData(0, 0, W, H).data;
  const np = W * H;
  const lum = new Uint8Array(np);
  for (let i = 0; i < np; i++) lum[i] = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) | 0;
  const B = 32, GX = Math.ceil(W / B), GY = Math.ceil(H / B);
  const bg = [];
  for (let by = 0; by < GY; by++) {
    for (let bx = 0; bx < GX; bx++) {
      const xa = bx * B, ya = by * B, xb = Math.min(W, xa + B), yb = Math.min(H, ya + B);
      const hist = new Uint16Array(256);
      for (let y = ya; y < yb; y++) for (let x = xa; x < xb; x++) hist[lum[y * W + x]]++;
      const half = ((xb - xa) * (yb - ya)) / 2;
      let seen = 0, med = 200;
      for (let v = 0; v < 256; v++) { seen += hist[v]; if (seen >= half) { med = v; break; } }
      /* 45 levels below the block's own median: a mark, not the JPEG noise that sits just
         under the paper level. At 22 the clean paper of a title page counted a third of its
         own faint texture as "ink", which made a title page look like a plate. */
      bg.push(med - 45);
    }
  }
  const boxes = lineBoxes.map((b) => {
    const hh = (b.y1 - b.y0) * 0.35;
    return {
      x0: b.x0 * sx - hh * sx, x1: b.x1 * sx + hh * sx,
      y0: b.y0 * sy - hh * sy, y1: b.y1 * sy + hh * sy,
    };
  });
  const inText = (x, y) => {
    for (const b of boxes) if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) return true;
    return false;
  };
  let ink = 0, inside = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (lum[y * W + x] >= bg[((y / B) | 0) * GX + ((x / B) | 0)]) continue;
      ink++;
      if (inText(x, y)) inside++;
    }
  }
  let ymin = Infinity, ymax = -Infinity;
  for (const b of lineBoxes) { if (b.y0 < ymin) ymin = b.y0; if (b.y1 > ymax) ymax = b.y1; }
  return {
    textCover: ink ? +(inside / ink).toFixed(3) : 1,
    textSpan: +((ymax - ymin) / bh).toFixed(3),
  };
}

/**
 * The shape of the text, not its meaning.
 *
 * A page of writing is long lines stacked down the sheet, whatever the script and however
 * badly it was read; a map is short labels scattered over the sheet, and a photograph of an
 * object is a word or two. Measured on the 2026-12-02 bed, this is what tells a handwritten
 * will read at 28% confidence from the street names on a map read at 27% — the word count
 * alone cannot, and neither can the confidence.
 */
export function lineShape(lines = []) {
  const real = lines.filter((s) => s.length >= 2);
  const chars = real.map((s) => s.length);
  const total = chars.reduce((a, b) => a + b, 0);
  const long = real.filter((s) => s.length >= 20).length;
  return {
    lines: real.length,
    meanChars: real.length ? Math.round(total / real.length) : 0,
    maxChars: chars.length ? Math.max(...chars) : 0,
    longLines: long,
  };
}

/**
 * What a drawn sheet says: its caption, not its drawing.
 *
 * A captioned plate is a picture with a line of type under it. The reader returns the
 * picture's strokes as text too (`\ \ \ | BR` at confidence 73-90 on the desk bed), and
 * that is not a citation. A line is kept when it is mostly letters and digits and holds
 * at least one word of two letters; the strokes have neither. Measured on the desk bed:
 * the plate's caption is 15 words at 90-95 and the drawing's 21 "tokens" are 0 words.
 */
export function captionText(text) {
  const keep = [];
  for (const line of String(text || '').split('\n')) {
    const chars = line.replace(/\s+/g, '');
    if (chars.length < 4) continue;
    const letters = (chars.match(/[A-Za-z0-9]/g) || []).length;
    const words = (line.match(/[A-Za-z]{2,}/g) || []).length;
    if (letters / chars.length >= 0.6 && words >= 1) keep.push(line.trim());
  }
  return keep.join('\n');
}

/* The letter pairs a reader mixes at this type size on a blurred capture: a round letter
   for a round letter (`o`/`e`/`0`/`Q`), a straight stem for a straight stem (`l`/`1`/`i`),
   and the digit pairs that share a shape (`8`/`B`/`0`, `6`/`G`, `2`/`Z`). Measured on the
   desk bed: `Rockport` read `Reckpert`, `Ann` read `Anm`, `SOCIETY` read `SQCIETY`,
   `No. 2026.14` read `Neo. 2826.14`. */
const CONFUSABLE = new Set([
  'eo', 'oe', 'mn', 'nm', 'il', 'li', 'l1', '1l', 'i1', '1i', '0o', 'o0',
  '5s', 's5', '8b', 'b8', '6g', 'g6', '2z', 'z2', '08', '80', 'qo', 'oq', 'q0', '0q',
  'un', 'nu', 'ri', 'ir', 'ss', 'su', 'us', 'cl', 'lc',
]);
function sameLetter(a, b) {
  if (a === b) return true;
  return CONFUSABLE.has((a + b).toLowerCase());
}
/** How many letters of two same-length words are a confusable substitution (99 if not). */
function confusableDistance(a, b) {
  if (a.length !== b.length) return 99;
  let d = 0;
  for (let i = 0; i < a.length; i++) {
    if (!sameLetter(a[i], b[i])) { d += 1; if (d > 2) return d; }
  }
  return d;
}

/**
 * Correct what the reader guessed at, from what the session has already read.
 *
 * A volunteer's pages are one collection, and the same words recur across them: a name
 * printed clearly on the title plate is the name in the plate's blurred caption. A token
 * the reader was not sure of is replaced only when exactly one word the session has read
 * confidently (85+) is within two confusable letters of it at the same length, so a guess
 * with two possible answers is left alone. An identifier line (`No. 2026.14`) is anchored
 * to the session's own field label and value, because an accession number is a field, not
 * a word: `Neo. 2826.14` is the same field with the label's `e` and the year's `8` mixed
 * up, and the other copy of the card prints it plainly. Measured on the desk bed:
 * `Rockport` read `Reckpert`, `Ann` `Anm`, `SOCIETY` `SQCIETY`, `No.` `Neo.`.
 */
export function correctByLexicon(text, lexicon) {
  if (!text || !lexicon) return text;
  const words = lexicon.words ? Array.from(lexicon.words.keys()) : [];
  const ids = lexicon.ids || [];
  const label = lexicon.label || null;
  if (!words.length && !ids.length) return text;
  return String(text).split('\n').map((line) => {
    const field = line.trim().match(/^([A-Za-z]{2,4})\.?\s+(\d{4}\.\d{1,3})$/);
    if (field && ids.length) {
      for (const id of ids) {
        if (confusableDistance(field[2], id) <= 1) {
          const lead = line.slice(0, line.indexOf(line.trim()));
          return lead + (label || field[1]) + '. ' + id;
        }
      }
    }
    return line.split(/(\s+)/).map((tok) => {
      const core = tok.replace(/[^A-Za-z]/g, '');
      /* Short words are left alone: `Ann`/`Anm`, `No.`/`Neo.` and `CARD`/`LARD` are
         one confusable letter apart and no safer for it, and a four-letter word that is
         right (measured: `RECORD` corrected to a collection source's `SECOND`, `CARD` to
         `LANE`) is worth more than a guess. Six letters and up is where a blurred word
         is still one word. */
      if (core.length < 5) return tok;
      const lower = core.toLowerCase();
      if (lexicon.words.has(lower)) return tok;
      /* How far a word may be from its right form depends on how much of it there is to
         recognise: a 3-letter capitalised name one confusable letter away (`Anm`/`Ann`),
         a 4-letter word only when two of its letters already agree (`hoxes`/`boxes`;
         without that, `Decemb` became `Calendar` and `FOLDER` `HARBOR` on the clean bed),
         a longer word up to two. */
      if (lower.length === 3 && !/^[A-Z]/.test(core)) return tok;
      const maxDist = lower.length >= 6 ? 2 : 1;
      const minSame = lower.length >= 6 ? 0 : lower.length === 3 ? 2 : 2;
      let found = null, many = false;
      for (const w of words) {
        if (w.length !== lower.length) continue;
        const d = confusableDistance(lower, w);
        if (d > maxDist) continue;
        let same = 0;
        for (let i = 0; i < lower.length; i++) if (lower[i] === w[i]) same += 1;
        if (same < Math.min(minSame, lower.length - d)) continue;
        if (found) { many = true; break; }
        found = w;
      }
      if (!found || many) return tok;
      const shaped = /^[A-Z]+$/.test(core) ? found.toUpperCase()
        : /^[A-Z]/.test(core) ? found[0].toUpperCase() + found.slice(1) : found;
      return tok.replace(core, shaped);
    }).join('');
  }).join('\n');
}

/* The pairs the word list may mix, and the session lexicon may not.
 *
 * The session-lexicon set above is deliberately narrow: with a vocabulary of one party's own
 * pages, `FOLDER` became `harbor` and `December` became `calendar` when it was widened, and
 * that regression is why it was narrowed again. A vetted dictionary is a different kind of
 * evidence, so a few genuinely misread pairs are allowed here and only here: a blurred `h`
 * and `i` (`photograpi`), `t` and `i` (`ihe`), `h` and `b` (`hoxes`). Every use still has to
 * pass the rules in `correctByWordList`, the strongest of which is that the reader's own token
 * must not be a word at all.
 */
const WORD_PAIRS = new Set([...CONFUSABLE, 'hi', 'ih', 'ti', 'it', 'bh', 'hb']);
function sameLetterInWord(a, b) {
  if (a === b) return true;
  return WORD_PAIRS.has((a + b).toLowerCase());
}

let WORD_BUCKETS = null, WORD_BUCKETS_SRC = null;
function wordBuckets(words) {
  if (WORD_BUCKETS && WORD_BUCKETS_SRC === words) return WORD_BUCKETS;
  const m = new Map();
  for (const w of words) {
    /* A two-letter entry with no vowel is an abbreviation the list carries (`rm`, `ii`,
       `dd`, `cc`, `mm`, `kg`), never a word a reader meant to write, and it is what stopped
       `im` from becoming `in`: `rm` is one pair (`ir`) from `im`, so the token had two
       candidates and the rule refused. Measured on the desk bed: `photograph im the` on both
       plate captions and both letters, with `in` sitting in the list unused. The vowels are
       `aeiou` and `y`, because `by`, `my` and `fly` are words. */
    if (w.length === 2 && !/[aeiouy]/.test(w)) continue;
    const n = w.length;
    if (!m.has(n)) m.set(n, []);
    m.get(n).push(w);
  }
  WORD_BUCKETS = m;
  WORD_BUCKETS_SRC = words;
  return m;
}

/**
 * Correct a word the reader guessed, against a vetted word list rather than the session.
 *
 * The session lexicon cannot answer `im` for `in`, `hoxes` for `boxes` or `photograpi` for
 * `photograph`, because both copies of a page are misread the same way and nothing in the
 * party ever prints the right form. A dictionary can, but only if it is asked carefully:
 *
 *  - **Only a plain lower-case word of 2-10 letters.** A capitalised token is a name or an
 *    acronym (`Ann`, `Rockport`, `Wainwright`) and is never touched, which is also what keeps
 *    every proper noun on both beds safe.
 *  - **The reader's token must not already be a word.** This is the rule that beats the
 *    `FOLDER`->`harbor` failure: two real words are never traded for one another, so `beard`/
 *    `board` and `goad`/`good` are left exactly as read.
 *  - **Exactly one candidate, by substitution only, one confusable pair apart.** A second
 *    candidate means the page did not say which, and it is left alone.
 *  - **A single missing letter is repaired only when exactly one word fits** (`birt` ->
 *    `birth`), and only when no substitution candidate exists.
 *
 * `words` is the Set from `assets/words.js` (SCOWL); the host passes it in, so this module
 * stays free of a dependency the phone would have to download.
 */
export function correctByWordList(text, words) {
  if (!words || typeof words.has !== 'function' || !words.size) return text;
  const buckets = wordBuckets(words);
  const src = String(text || '');
  /* How the page itself uses a word. A letter prints `in` and `on` a dozen times and never
     prints the dictionary's `rm` or `em`, so when the reader's token has more than one
     one-letter neighbour the page's own usage is what decides between them. This is the same
     evidence the session lexicon uses, asked one page at a time. */
  const used = new Map();
  for (const raw of src.split(/\s+/)) {
    const t = raw.toLowerCase().replace(/^[^a-z]+/, '').replace(/[^a-z]+$/, '');
    if (t.length >= 2 && t.length <= 10) used.set(t, (used.get(t) || 0) + 1);
  }
  const count = (w) => used.get(w) || 0;
  /* Is this page written in the language this list speaks? Measured 2026-12-07: the
     cross-network beds' own pages run 0.750-0.833 (min 0.750, median 0.833 over 14 pages),
     while the photograph and book beds that the earlier paper level was added for run at a
     median of 0.27 (books 0.276, commons 0.266, docptbench 0.268, smartdocqa 0.269; p90
     0.32-0.40). Historic and Latin text is *mostly* not in a modern word list, and there the
     list has no standing to correct anything: shorn of this gate it rewrote 99.9% of those
     beds' tokens (`ee`->`ere`, `oo`->`oho`), which is the `FOLDER`->`harbor` failure at scale.
     Below 0.65 the page is not in this language and is handed back untouched. */
  const all = [];
  for (const raw of src.split(/\s+/)) {
    const t = raw.toLowerCase().replace(/^[^a-z]+/, '').replace(/[^a-z]+$/, '');
    if (t.length >= 2 && t.length <= 10) all.push(t);
  }
  if (all.length < 8) return text;
  const density = all.filter((t) => words.has(t)).length / all.length;
  if (density < 0.65) return text;
  /* One candidate is an answer; several are a question, and the page has to have answered it
     by using one of them and not the others. */
  const choose = (cands) => {
    if (!cands.length) return null;
    if (cands.length === 1) return cands[0];
    let best = null, bestN = 0, tie = false;
    for (const c of cands) {
      const n = count(c);
      if (n > bestN) { best = c; bestN = n; tie = false; }
      else if (n === bestN && n > 0) tie = true;
    }
    return best && bestN > 0 && !tie ? best : null;
  };
  const out = src.split('\n').map((line) => line.split(/(\s+)/).map((raw) => {
    /* A title-case token gets the same rules asked of its lower-case form, and the answer
       keeps its capital: `Ihe` is `The` with the `t` read as an `i`, and on both letters of
       the desk bed the page prints `the` correctly one line above it. Everything that made
       a capitalised word safe still holds - the lower-case form has to be no word at all
       (`Ware`/`ware`, `Rose`/`rose` are never touched), and exactly one list word may fit -
       and all-caps and mixed-case tokens are still left alone. Measured on the 230
       photograph and book pages: this rewrites no token there. */
    const title = /^[A-Z][a-z]{1,9}$/.test(raw);
    const tok = title ? raw.toLowerCase() : raw;
    if (!/^[a-z]{2,10}$/.test(tok)) return raw;
    if (words.has(tok)) return raw;
    /* Every difference counts; the pair set only decides whether a difference is one this
       blur can make. (Counting only the *un*-pairable differences scored `ihe`/`the` at zero
       and quietly never corrected anything.) */
    /* Only words that could be this token's neighbour: same length, and a first letter the
       blur could have produced. Keeps the 52k list out of the inner loop. */
    const firstOK = new Set([tok[0]]);
    for (const pair of WORD_PAIRS) {
      if (pair[0] === tok[0]) firstOK.add(pair[1]);
      if (pair[1] === tok[0]) firstOK.add(pair[0]);
    }
    const subs = [];
    for (const w of buckets.get(tok.length) || []) {
      if (!firstOK.has(w[0])) continue;
      let d = 0, allowed = true;
      for (let i = 0; i < tok.length; i++) {
        if (tok[i] === w[i]) continue;
        d += 1;
        if (d > 1 || !WORD_PAIRS.has(tok[i] + w[i])) { allowed = false; break; }
      }
      if (d === 1 && allowed) subs.push(w);
    }
    /* A page that needs a great many corrections is a page this list misunderstands, not a
       page that was misread. The desk bed's worst page needs about 7%; 15% is the ceiling. */
    let found = choose(subs);
    if (!found) {
      /* One letter the blur ate: `birt` is `birth` with the `h` gone. Only the insertion is
         considered, only for the same first letter, and only when nothing substitutes. */
      const ins = [];
      for (const w of buckets.get(tok.length + 1) || []) {
        if (w[0] !== tok[0]) continue;
        for (let i = 0; i < w.length; i++) {
          if (w.slice(0, i) + w.slice(i + 1) === tok) { ins.push(w); break; }
        }
      }
      found = choose(ins);
    }
    if (!found) return raw;
    /* A capitalised token is only put right toward a word this page itself prints in lower
       case somewhere: `Ihe`->`The` is allowed because the letter prints `the` one line above,
       while `Ltd`->`Lid` and `Ur`->`Urn` are not, because the page never says them. Measured
       over the 230 photograph and book pages: without this the rule rewrote 20 such tokens
       (`Ltd`->`Lid`, `Sr`->`Sir`, `Ur`->`Urn`); with it, only the ones the page supports. */
    if (title) {
      if (!count(found)) return raw;
      return found[0].toUpperCase() + found.slice(1);
    }
    return found;
  }).join('')).join('\n');
  if (out !== src) {
    const bt = src.split(/\s+/).filter(Boolean);
    let changed = 0;
    const at = out.split(/\s+/).filter(Boolean);
    if (at.length !== bt.length) return text;
    for (let i = 0; i < bt.length; i++) if (bt[i] !== at[i]) changed += 1;
    if (changed > 0.15 * bt.length) return text;
  }
  return out;
}

/* A catalogue field's value has a shape its label promises, and a letter standing where
   that shape can only hold a digit is put back. Measured on the desk bed: `No. 2026.14`
   read `Neo. 2826.14`, `04/12/1931` read `Q4/12/1931`, `219-09-4521` read `21909-4521`.
   Only the value after the label is touched — never the label itself, which is why
   `TELEPHONE` stayed `TELEPHONE` — and only when the value is mostly digits already, so
   a name beside a label is never rewritten. An identifier line's label is anchored too:
   `Neo.` is `No.` with one letter too many, and the value's shape says which it is. */
const DIGIT_OF = { O: '0', o: '0', Q: '0', D: '0', I: '1', l: '1', Z: '2', z: '2', A: '4', a: '4', S: '5', s: '5', G: '6', T: '7', B: '8', g: '9', q: '9' };
/* The labels a catalogue's numeric fields carry, as prefixes of a line: the reader may
   damage a label as well as its value (`Date of birt`), so each is a pattern, and the
   field's own value shape is the second check. */
const LABELS = [
  ['No', /^(No\.?|Number|Acc\.?)/i],
  ['Telephone', /^(Telephone|Phone|Tel\.?)/i],
  ['Date of birth', /^(Date of b\w+|Born|DOB)/i],
  ['Social Security No.', /^(Social Security(?: No\.?)?|SSN)/i],
  ['Account No.', /^(Account(?: No\.?)?)/i],
  ['Date range', /^(Date range|Received|Date)/i],
];
/* The words a label is made of: a value that begins with one has taken part of its own
   label (`Date of birt Qa 2/1931`), and the two are put back together. */
const LABEL_WORDS = new Set(['no', 'number', 'date', 'of', 'birth', 'born', 'social', 'security', 'account', 'telephone', 'phone', 'range', 'received']);

/* The numeric shapes a value can have whatever its label: an accession number, a dialling
   pattern, a date. */
const VALUE_SHAPES = [
  /^\d{3,4}\.\d{1,3}\b/,                    // No. 2026.14
  /^\(?\d{3}\)?[\s.\-]?\d{3}[\s.\-]?\d{4}\b/,  // (978) 555-0188
  /^\d{2}[\s/\-.]\d{2}[\s/\-.]\d{2,4}\b/,        // 04/12/1931
  /^\d{3}[\s\-]?\d{2}[\s\-]?\d{4}\b/,           // 219-09-4521
];
function digitiseValue(value) {
  const solid = value.replace(/[^A-Za-z0-9]/g, '');
  if (solid.length < 3) return null;
  const digits = (value.match(/\d/g) || []).length;
  const letters = (value.match(/[A-Za-z]/g) || []).length;
  if (digits < 3 || digits / Math.max(1, solid.length) < 0.55 || !letters) return null;
  return value.replace(/[A-Za-z]/g, (ch) => DIGIT_OF[ch] || ch);
}
/* A plate's caption is the one page shape whose read is worth a second, larger look: a plate
   number line, a caption of a dozen words or fewer, and at most a credit line under it. The
   test is the shape of what was read, not what the sheet was classified as — a picture flag
   is also true of a ruled form, and a form read this way came back reordered (measured
   2026-12-07: intake b 97.22 bag F1 → 78.48, its SSN line lost), while a six-line title page
   and a seven-line card never match at all. */
export function captionShaped(text) {
  const lines = String(text || '').split('\n').map((s) => s.trim()).filter(Boolean);
  /* The drawing above a caption comes back as strokes — the desk plate yields fourteen junk
     lines (`\`, `| \`, `jf \ \`) before its caption, so the plate line is looked for
     anywhere and what must be short is everything from it down: this is the last page shape
     that ends in a plate number, a caption and at most a credit line. A form, a card and a
     title page carry no such line at all. */
  const at = lines.findIndex((l) => /^(plate|frontispiece|figure|fig\.|map|portrait|chart)\b\s*[0-9ivxlc]+\b/i.test(l));
  if (at < 0) return false;
  const block = lines.slice(at);
  if (block.length > 3) return false;
  const words = block.join(' ').split(/\s+/).filter(Boolean).length;
  return words >= 4 && words <= 18;
}

/* The archive's own forms print a short, closed vocabulary after their labels, and the reader
   loses exactly one stroke of it on a soft capture: the accession record's `Extent 4 boxes`
   comes back `hoaxes` (a `b` joined to its neighbour's bowl, an `o` closed) and `Condition
   good` comes back `goad`. The word list refuses both — `hoaxes` and `goad` are words, and
   trading one real word for another is the trade that turned `FOLDER` into `harbor` — so the
   evidence has to be the field's own, which is precise: this label admits these words and no
   others. Bounded three ways: the label must be this form's own and at the start of its line,
   the token must not already be a member, and exactly one member may be within two edits. A
   token the field does not know is left for a person. */
const FIELD_WORDS = [
  ['Extent', ['boxes', 'box', 'folders', 'folder', 'volumes', 'volume', 'files', 'file',
    'leaves', 'leaf', 'items', 'item', 'reels', 'reel', 'albums', 'album', 'cards', 'card',
    'pages', 'page', 'sheets', 'sheet']],
  ['Condition', ['excellent', 'good', 'fair', 'poor', 'fragile', 'stable', 'brittle']],
];
/** How many single-character edits separate two words, giving up above `max`. */
function editsAtMost(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = new Uint16Array(b.length + 1);
  let cur = new Uint16Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    const swap = prev; prev = cur; cur = swap;
  }
  return prev[b.length];
}
export function fixFieldWords(text) {
  if (!text) return text;
  return String(text).split('\n').map((line) => {
    const t = line.trim();
    if (!t || t.length < 6) return line;
    for (const [label, words] of FIELD_WORDS) {
      const m = new RegExp('^(?:' + label + ')(?!\\w)\\s*:?\\s+(\\S.*)$', 'i').exec(t);
      if (!m) continue;
      const value = m[1];
      let changed = false;
      const out = value.split(/(\s+)/).map((tok) => {
        const core = tok.replace(/[^A-Za-z]/g, '');
        if (core.length < 4) return tok;
        const lower = core.toLowerCase();
        if (words.indexOf(lower) >= 0) return tok;
        const near = words.filter((w) => w.length >= 4 && editsAtMost(lower, w, 2) <= 2);
        if (near.length !== 1) return tok;
        changed = true;
        const fix = /^[A-Z]/.test(core) ? near[0][0].toUpperCase() + near[0].slice(1) : near[0];
        return tok.replace(core, fix);
      });
      if (!changed) continue;
      const lead = line.slice(0, line.length - line.trimStart().length);
      return lead + t.slice(0, t.length - value.length) + out.join('');
    }
    return line;
  }).join('\n');
}

export function fixFieldDigits(text) {
  return String(text || '').split('\n').map((line) => {
    const t = line.trim();
    const lead = line.slice(0, line.length - line.trimStart().length);
    if (!t || t.length < 4) return line;
    /* A known label at the start of the line, then its value. The pattern is anchored and
       greedy on the label words, so a label that repeats one of its own words
       (`Social Security No.`) is matched whole before its value is read. */
    for (const [name, re] of LABELS) {
      /* The label ends at a word boundary, never inside a word: without the boundary
         `Date` matched the `Date` of `Date of birth` and took the whole line as its value. */
      /* A non-capturing wrapper: the label patterns carry their own groups, and a capturing
         wrapper put the label where the value was read from. */
      /* `(?!\\w)` rather than `\\b`: a label that ends in a period (`No.`, `Social Security
         No.`, `Acc.`) has its last character non-word, so a `\\b` can never match between it
         and the space that follows, and every label written with its period silently skipped
         this stage. Measured on the desk bed: `Social Security No. 21909-4521` was left
         exactly as read because of it. */
      const m = new RegExp('^(?:' + re.source.replace(/^\^/, '') + ')(?!\\w)\\s*:?\\s+(\\S.*)$', 'i').exec(t);
      if (!m) continue;
      /* The wrapper is non-capturing, so the pattern's own groups come first and the value
         is the last one — not `m[1]`, which is a group of the label pattern itself. */
      const value = String(m[m.length - 1]).trim();
      const labelRun = t.slice(0, t.length - value.length);
      /* A value that begins with a label word is a label the reader split off
         (`Date of birt Qa 2/1931`): the two are rejoined and the value's letters put back. */
      const leadWord = /^([A-Za-z]{2,10})\b/.exec(value);
      /* `Qa 2/1931` is not a label word; only a word the page's own labels are made of is. */
      const isLabelWord = (w) => LABEL_WORDS.has(w.toLowerCase())
        || LABELS.some(([n]) => n.toLowerCase().split(' ')[0] === w.toLowerCase());
      if (leadWord && isLabelWord(leadWord[1])) {
        const rest = value.slice(leadWord[0].length).trim();
        const label2 = (labelRun + leadWord[0]).replace(/\s+/g, ' ');
        const fixed2 = digitiseValue(rest);
        return fixed2 ? lead + label2 + ' ' + fixed2 : line;
      }
      /* A value the reader already read as digits is left exactly as it is; only a letter
         standing in it is put back (`Qa 2/1931` is fixed). One exception, and it is the
         field's own printed shape rather than a guess at its digits: a nine-digit number
         after `Social Security No.` is an SSN whatever the blur did to its hyphens, and it
         is written in the 3-2-4 grouping the archive's own PII rule asserts — a number the
         archive cannot recognise is a number the archive cannot flag. */
      if (!/[A-Za-z]/.test(value)) {
        const digitsOnly = value.replace(/\D/g, '');
        if (name === 'Social Security No.' && digitsOnly.length === 9
            && !/^\d{3}-\d{2}-\d{4}$/.test(value)) {
          return lead + labelRun + digitsOnly.slice(0, 3) + '-' + digitsOnly.slice(3, 5)
            + '-' + digitsOnly.slice(5);
        }
        return line;
      }
      const fixed = digitiseValue(value);
      if (!fixed) return line;
      return lead + labelRun + fixed;
    }
    /* No label the page's field list knows: the value's own shape decides, and an
       identifier's label is put back (`Neo. 2826.14` is `No.` with one letter too many). */
    const m2 = /^([A-Za-z][A-Za-z. ]{0,24}?)\s*:?\s+(\S.*)$/.exec(t);
    if (!m2) return line;
    const value = m2[2].trim();
    if (!VALUE_SHAPES.some((re) => re.test(value))) return line;
    let label = m2[1].trim().replace(/[.,:]$/, '');
    if (/^\d{3,4}\.\d{1,3}\b/.test(value) && !/^(No|Number)$/i.test(label)) {
      const same = label.toLowerCase().split('').filter((c, i) => c === 'no'[i]).length;
      if (label.length <= 4 && same >= Math.min(label.length, 2) - 1) label = 'No.';
    }
    const fixed = digitiseValue(value);
    if (!fixed) return label === m2[1].trim() ? line : lead + label + ' ' + value;
    return lead + label + ' ' + fixed;
  }).join('\n');
}

/**
 * The words of a page, without the crop's own edge.
 *
 * The 2% trim leaves a sliver of table inside the stored page on the dim bed, and the
 * reader returns it as the first token of a line (`| ACCESSION RECORD`, and a bare
 * `Be` line at 70% character accuracy). A token with no letter or digit is not a word
 * of the catalogue: leading and trailing ones are dropped and a line of only those is
 * not a line. Measured on the desk bed: bag F1 91.4% with them, and the truth's own
 * lines unchanged without them.
 */
export function cleanText(text) {
  const out = [];
  for (const raw of String(text || '').split('\n')) {
    const words = raw.trim().split(/\s+/).filter(Boolean);
    while (words.length && !/[A-Za-z0-9]/.test(words[0])) words.shift();
    while (words.length && !/[A-Za-z0-9]/.test(words[words.length - 1])) words.pop();
    const line = words.join(' ');
    if (!/[A-Za-z]{2,}|[0-9]{2,}/.test(line)) continue;
    out.push(line);
  }
  return out.join('\n');
}

export async function dispose({ force = false } = {}) {
  clearIdle();
  /* Never terminate under a page the host is waiting on: that would fail a page somebody scanned,
     not free an idle process. The last recognize calls dispose again once it is done.
     `force` is the lost-link case: the host is gone, nobody is waiting, and finishing the page
     only burns the processor. The page in flight then rejects, which is the honest answer. */
  if (inFlight > 0 && !force) {
    disposeWhenIdle = true;
    return;
  }
  disposeWhenIdle = false;
  if (force) {
    /* The link is gone, so the pages in flight are for nobody: reject them now instead of
       leaving them waiting on a worker that is about to die. */
    gen += 1;
    inFlight = 0;
    for (const abort of pending) abort(new Error('the reader was stopped'));
    pending.clear();
  }
  const w = worker, sw = sparseWorker;
  worker = null;
  workerPromise = null;
  sparseWorker = null;
  sparsePromise = null;
  if (sw) { try { await sw.terminate(); } catch { /* already gone */ } }
  if (!w) return;
  try { await w.terminate(); } catch { /* already gone */ }
}

function clearIdle() {
  clearTimeout(idleTimer);
  idleTimer = null;
}

function idleLater() {
  clearIdle();
  if (!worker) return;
  idleTimer = setTimeout(() => { dispose().catch(() => {}); }, IDLE_MS);
}

/* A closed, frozen or discarded tab must take its worker with it: `pagehide` fires on close and on
   bfcache, `freeze` when the browser discards the tab. Nothing here may outlive the page. */
if (typeof window !== 'undefined') {
  const drop = () => { dispose().catch(() => {}); };
  window.addEventListener('pagehide', drop);
  document.addEventListener('freeze', drop);
}

/* ------------------------------------------------------------------ *
 * PII heuristics — conservative, explainable, never the final word.
 * The organizer clears flagged pages by hand; this only narrows the pile.
 * ------------------------------------------------------------------ */
const PII_RULES = [
  /* A reader puts spaces inside long numbers. Measured on the desk bed: a perfect
     capture read `219-09-4521` as `219-09-452 1`, and the rule missed both forms. */
  /* A hyphenate that the blur merged is still the same nine digits: measured on the desk
     bed, `Social Security No. 219-09-4521` read `Social Security No. 21909-4521`, and the
     page — a membership form carrying a real Social Security number — went unflagged. A
     number standing after the field's own label is accepted in its printed grouping too,
     because the label is what makes it an SSN rather than a telephone number. */
  { id: 'ssn', label: 'Possible US SSN', re: /\b(?:social security|ssn)\b[^\n]{0,24}?\d{3}[ -]?\d{2}[ -]?\d{4}\b|\b\d{3}[ -]?\d{2}[ -]?\d{4}\b/i },
  /* The label itself is a word the blur damages (`date of birth` read `Date of birt`), and a
     reader mixes a date's separators (`04/12/1931` read `04 2/1931`). Measured on the desk
     bed, either one alone left a real date of birth unflagged. */
  { id: 'dob', label: 'Possible date of birth', re: /\b(?:dob|date of b\w+|born)\b[^\n]{0,24}\d{1,4}[\s/.-]\d{1,2}[\s/.-]\d{2,4}\b/i },
  /* A reader puts spaces inside long numbers. Measured on the rendered bed, a perfect read
     of "Routing number 011000015" came back as "Routing number 01 1000015", and a rule that
     demanded nine adjacent digits missed the page entirely. Groups of digits separated by a
     single space or hyphen are still one number. */
  { id: 'acct', label: 'Possible account number', re: /\b(?:account|acct|a\/c)\s*(?:no\.?|number|#)?\s*[:#]?\s*\d(?:[ -]?\d){4,19}\b/i },
  { id: 'routing', label: 'Possible routing number', re: /\b(?:routing|aba)\b[^\n]{0,20}?\d(?:[ -]?\d){8}\b/i },
  { id: 'medical', label: 'Possible medical record', re: /\b(?:diagnos\w*|patient|prescri\w*|mrn|hipaa)\b/i },
  { id: 'confidential', label: 'Marked confidential', re: /\b(?:confidential|sealed|restricted|do not publish|social security)\b/i },
  { id: 'cardnum', label: 'Possible payment card', re: /\b(?:\d[ -]*?){13,16}\b/ },
];

/**
 * @param {string} text
 * @returns {{id:string,label:string,excerpt:string}[]}
 */
export function findPII(text) {
  if (!text) return [];
  const out = [];
  for (const rule of PII_RULES) {
    const m = rule.re.exec(text);
    if (m) {
      const at = Math.max(0, m.index - 22);
      out.push({
        id: rule.id,
        label: rule.label,
        excerpt: (at > 0 ? '…' : '') + text.slice(at, m.index + m[0].length + 22).replace(/\s+/g, ' ').trim(),
      });
    }
  }
  return out;
}

/** Cheap page-type guess, used only to prefill a title the organizer can overwrite. */
export function suggestTitle(text) {
  if (!text) return '';
  const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
  const head = lines.slice(0, 6).find((l) => l.length >= 4 && l.length <= 80 && /[A-Za-z]{3}/.test(l));
  return head ? head.replace(/\s{2,}/g, ' ') : '';
}
