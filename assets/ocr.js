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
  const c = document.createElement('canvas');
  c.width = W2; c.height = H2;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, W2, H2);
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
  if (x1 < 0 || x1 - x0 < W2 * 0.4 || y1 - y0 < H2 * 0.4) { if (bmp.close) bmp.close(); return null; }
  const cols = new Uint16Array(W2);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) if (lum[y * W2 + x] < inkLevel) cols[x]++;
  }
  const rows = y1 - y0 + 1;
  const sheetW = x1 - x0 + 1;
  /* Every empty vertical band, not just the widest one. A two-column page has exactly one
     (down the middle); a ruled ledger's monospaced columns leave several, and the widest of
     them sits near the middle — measured on the rendered bed, splitting at that one turned a
     cash ledger into two half-tables. So: one band, and it must be the page's own gutter. */
  let bestStart = -1, bestLen = 0, run = 0, runStart = -1;
  for (let x = x0; x <= x1; x++) {
    if (cols[x] / rows < 0.02) {
      if (!run) runStart = x;
      run++;
      if (run > bestLen) { bestLen = run; bestStart = runStart; }
    } else run = 0;
  }
  /* A page's own gutter is wide — a tenth of the sheet on the rendered index. A ruled
     ledger's monospaced columns leave 3–4% gaps, and splitting at one turns the table into
     two half-tables; measured, that is why this threshold is 6% rather than "the widest". */
  if (bestLen < sheetW * 0.06) { if (bmp.close) bmp.close(); return null; }
  const centre = (bestStart + bestLen / 2 - x0) / sheetW;
  if (centre < 0.35 || centre > 0.65) { if (bmp.close) bmp.close(); return null; }
  let left = 0, right = 0;
  for (let x = x0; x < bestStart; x++) left += cols[x];
  for (let x = bestStart + bestLen; x <= x1; x++) right += cols[x];
  if (left < rows * 2 || right < rows * 2) { if (bmp.close) bmp.close(); return null; }
  const sx = w / W2;
  return {
    bmp,
    left: [Math.max(0, x0 * sx), Math.max(1, bestStart * sx)],
    right: [Math.min(w - 1, (bestStart + bestLen) * sx), Math.min(w, (x1 + 1) * sx)],
    h,
  };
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
    const split = await columnSplit(image).catch(() => null);
    let text, confidence;
    if (split) {
      /* Column-major, the way a person reads an index: left column, then right. */
      const reads = [];
      for (const [a, b] of [split.left, split.right]) {
        const c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(b - a));
        c.height = split.h;
        c.getContext('2d').drawImage(split.bmp, a, 0, b - a, split.h, 0, 0, c.width, split.h);
        const { data } = await Promise.race([w.recognize(c), stopped]);
        reads.push(data);
      }
      if (split.bmp.close) split.bmp.close();
      text = reads.map((r) => (r.text || '').replace(/\r/g, '').trim()).filter(Boolean).join('\n');
      let weight = 0, sum = 0;
      for (const r of reads) {
        const n = ((r.text || '').match(/\S+/g) || []).length || 1;
        weight += n;
        sum += (typeof r.confidence === 'number' ? r.confidence : 0) * n;
      }
      confidence = weight ? sum / weight : 0;
    } else {
      const { data } = await Promise.race([w.recognize(image), stopped]);
      text = (data.text || '').replace(/\r/g, '').trim();
      confidence = typeof data.confidence === 'number' ? data.confidence : 0;
    }
    const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
    if (log) log.debug('ocr done', `${text.length} chars`, `conf ${Math.round(confidence)}`);
    return { text, confidence, lines, layout: lineShape(lines), split: !!split };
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
  const w = worker;
  worker = null;
  workerPromise = null;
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
  { id: 'ssn', label: 'Possible US SSN', re: /\b\d{3}-\d{2}-\d{4}\b/ },
  { id: 'dob', label: 'Possible date of birth', re: /\b(?:dob|date of birth|born)\b[^\n]{0,24}\d{1,4}[/.-]\d{1,2}[/.-]\d{1,8}/i },
  { id: 'acct', label: 'Possible account number', re: /\b(?:account|acct|a\/c)\s*(?:no\.?|number|#)?\s*[:#]?\s*[\d-]{6,20}\b/i },
  { id: 'routing', label: 'Possible routing number', re: /\b(?:routing|aba)\b[^\n]{0,20}\b\d{9}\b/i },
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
