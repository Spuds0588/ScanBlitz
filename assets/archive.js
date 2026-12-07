/* ScanBlitz — archive.js
   Host-side storage: folder pick, serialized disk writes, page index, generated viewer,
   and on-demand exports.

   Everything that touches the directory goes through `_serial()`. Two phones acking at the
   same instant used to throw InvalidStateError on archive.jsonl; this is the fix.
*/

import {
  openDB, idbPut, idbGet, idbAll, idbClear, uid, escapeHtml,
} from './core.js';

const DB_NAME = 'scanblitz-host';
const DB_VER = 1;
const HANDLE_KEY = 'dir-handle';

export const DEFAULT_COLLECTION = {
  title: 'Untitled collection',
  source: '',
  rights: 'CC0-1.0',
  prefix: 'Doc',
  piiEnabled: true,
  ocrEnabled: true,
  facesEnabled: false,   // detection only, off by default (§4: no model for a disabled feature)
  /* A vision model runs inside this page (transformers.js + SmolVLM ONNX). Off by
     default; the weights come down once and are cached by the browser. `model` names
     the checkpoint: '256m' is the quick default, and '500m' reads a printed title the
     small one invents at about six times the time (measured, testbed/report.md,
     2026-12-03). */
  vlm: {
    enabled: false,
    model: '256m',
  },
  nextEventUrl: '',
};

/* ------------------------------------------------------------------ *
 * small image helpers
 * ------------------------------------------------------------------ */
export async function makeThumb(blob, maxW = 220, quality = 0.62) {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, maxW / bmp.width);
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(bmp, 0, 0, w, h);
  if (bmp.close) bmp.close();
  return await new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
}

/* ------------------------------------------------------------------ *
 * what kind of thing is on this sheet?
 *
 * Art prints, maps, diagrams and blueprints carry little or no machine-readable text. A
 * text-only pipeline files them as empty documents that are mislabelled `type: Text` in the
 * CSV and invisible to search — they are still captured, still exported as JPEG, still in
 * the PDF, but nothing says what they are.
 *
 * Two pixel measurements, no model and no download: how much of the sheet is inked, and how
 * much of it is actually coloured. Typed paper is 2–15% ink and grey; a lithograph, a
 * blueprint or a route map is either far inkier or far more colourful. A black-and-white
 * line drawing looks like text by ink alone, which is why the OCR pass refines the verdict
 * with `refineMaterial` when it can see whether any words came out.
 *
 * These are hints in the record, never claims: a wrong `material` costs a sort order, not a
 * page.
 * ------------------------------------------------------------------ */
export async function classifyPage(blob) {
  /* Full resolution, drawn down for the cheap pass: the stroke pass below needs the sheet's
     real pixels, and a 128 px sample cannot keep a 1–2 px drawing line connected. */
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, 128, 128);
  const d = g.getImageData(0, 0, 128, 128).data;
  const n = 128 * 128;
  const CELL = 16;                       // 8×8 grid over the 128 px sample
  const cells = new Uint16Array(64);
  const rows = new Uint16Array(128);      // ink per pixel row, for the line-gap measurement
  let ink = 0;
  let colourful = 0;
  let lumSum = 0;
  for (let i = 0; i < n; i++) {
    const r = d[i * 4];
    const gg = d[i * 4 + 1];
    const b = d[i * 4 + 2];
    const lum = 0.299 * r + 0.587 * gg + 0.114 * b;
    lumSum += lum;
    if (Math.max(r, gg, b) - Math.min(r, gg, b) > 46) colourful++;   // a real hue, not a scanner tint
    if (lum < 190) {                                                 // darker than paper
      ink++;
      const y = Math.floor(i / 128);
      const x = i % 128;
      cells[Math.floor(y / CELL) * 8 + Math.floor(x / CELL)]++;
      rows[y]++;
    }
  }
  const inkCoverage = +(ink / n).toFixed(3);
  const colourfulness = +(colourful / n).toFixed(3);
  const meanLum = Math.round(lumSum / n);

  /* The sheet, not the table.
   *
   * A phone photograph has a dark table around the paper, and the absolute ink test above
   * counts that table as ink. Measured on the rendered bed (testbed/targets.py): a blank
   * sheet photographed on a tabletop measured 36% "ink" and was filed `graphic`; the same
   * sheet on a bright surface measured 1%. So find the sheet — the columns and rows whose
   * paper is bright — and measure ink inside it against the paper's own level, not a fixed
   * 190. `inkCoverage` and the rest stay absolute so every number recorded before today
   * means the same thing; `sheetInk` is the sheet-aware one, and it decides `blank`. */
  const lum = new Uint8Array(n);
  for (let i = 0; i < n; i++) lum[i] = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
  const paper = (() => {
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) hist[lum[i]]++;
    let acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.9) return v; }
    return 255;
  })();
  let bx0 = 128, by0 = 128, bx1 = -1, by1 = -1;
  for (let y = 0; y < 128; y++) {
    for (let x = 0; x < 128; x++) {
      if (lum[y * 128 + x] >= paper - 55) {
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
      }
    }
  }
  if (bx1 < 0 || (bx1 - bx0 + 1) * (by1 - by0 + 1) < n * 0.35) {
    bx0 = 0; by0 = 0; bx1 = 127; by1 = 127;
  }
  const sheetArea = (bx1 - bx0 + 1) * (by1 - by0 + 1);
  const inkLevel = paper - 45;
  let sheetInk = 0;
  /* Pixels between ink and paper: antialiasing and shadows leave a few, a photograph of a
     scene leaves most of the sheet there. Measured and recorded for now — the verdict does
     not use it until a bed run shows it separates a faded plate from a typed page. */
  let midTone = 0;
  for (let y = by0; y <= by1; y++) {
    for (let x = bx0; x <= bx1; x++) {
      const v = lum[y * 128 + x];
      if (v < inkLevel) sheetInk++;
      else if (v < paper - 10) midTone++;
    }
  }
  const sheetInkCoverage = +(sheetInk / sheetArea).toFixed(3);
  const photoShare = +(midTone / sheetArea).toFixed(3);

  /* Sharp edges, not "dark pixels". A shadow across a blank page is dark but smooth; a line
     of type, a drawing and a map are not. Measured at 128 px on the rendered bed: blank sheets
     (one of them across a hard shadow) 0.026–0.027, a line drawing 0.063, a plate 0.070, a
     title page 0.059, typed pages 0.079–0.117. This is what lets a blank sheet with a shadow
     stop being filed as a picture. */
  let edges = 0;
  for (let y = 0; y < 127; y++) {
    for (let x = 0; x < 127; x++) {
      const v = lum[y * 128 + x];
      if (Math.abs(v - lum[y * 128 + x + 1]) > 35 || Math.abs(v - lum[(y + 1) * 128 + x]) > 35) edges++;
    }
  }
  const edgeDensity = +(edges / (127 * 127)).toFixed(4);

  /* How much of the sheet carries ink. A typed page leaves the margins and the gaps between
     lines empty; a map or a drawing puts a mark in nearly every part of the sheet. This is
     the measurement that catches a thin-line map, which is neither colourful nor inky. */
  let occupied = 0;
  for (const c of cells) if (c / (CELL * CELL) > 0.02) occupied++;
  const spread = +(occupied / 64).toFixed(3);

  /* Empty scanlines. Typed text is a ladder: a line of ink, a gap, a line of ink, and the
     gaps survive even on a page with no margins. A drawing or a map has ink in almost every
     row. This is what separates a dense letter from a sparse map when both fill the sheet. */
  let emptyRows = 0;
  for (const r of rows) if (r / 128 < 0.01) emptyRows++;
  const rowGap = +(emptyRows / 128).toFixed(3);

  /* Blank is a colourless sheet, not a page the paper finder lost. An under-exposed or heavily
     distorted photograph has no paper level to measure (the 90th percentile of luminance can be
     as dark as the ink), so `sheetInk` alone called 11 SmartDoc-QA photographs `blank` — and a
     blank sheet is colourless (0.002–0.006 on the bed, whatever its paper). Those 11 measured
     colour 0.90–0.95. Both tests are required now. */
  let material = 'text';
  if (sheetInkCoverage < 0.012 && colourfulness < 0.1) material = 'blank';
  else if (colourfulness >= 0.18) material = 'graphic';
  else if (inkCoverage >= 0.34) material = 'graphic';
  /* Pixel-only verdict, so a job with OCR switched off still files a map as an image. */
  else if (spread >= 0.8 && rowGap < 0.2) material = 'graphic';

  /* A drawing's strokes run across the sheet; a line of type is bounded by its own size.
   *
   * Measured on the source imagery at the resolution the app receives (testbed/realistic/*.jpg,
   * cropped to the sheet, inset 4%, sampled at an 800 px long edge): the largest connected ink
   * component that does not touch the edge spans **51.0–51.4% of the page's height over 33% of
   * its width on all four plates**, and **at most 13.5% of the height on every typed page**
   * (title plate 5.0%, index card 3.3%, record card 3.4%, intake form 3.1%, annotated mount
   * 13.5% — its photograph's edge). At 128 px the same strokes fall apart into fragments, so
   * this is a second pass at 800 px, and only when the cheap verdict is `text`: a page already
   * filed `graphic` pays nothing. */
  let strokeShare = 0;
  let strokeWidth = 0;
  if (material === 'text') {
    try {
      const probe = await strokeSample(bmp, bx0, by0, bx1, by1);
      if (probe) {
        strokeShare = probe.height; strokeWidth = probe.width;
      }
    } catch { /* a failed probe leaves the pixel verdict alone */ }
  }
  /* The same rule where OCR is off: the stroke is pixels, so it needs no reader. */
  if (material === 'text' && strokeShare >= 0.3 && strokeWidth >= 0.15) material = 'graphic';
  if (bmp.close) bmp.close();

  return { material, inkCoverage, sheetInk: sheetInkCoverage, edges: edgeDensity, colourfulness, spread, rowGap, meanLum, photoShare, strokeShare, strokeWidth };
}

/** The longest ink stroke on the sheet, as shares of the page's height and width. */
async function strokeSample(bmp, bx0, by0, bx1, by1) {
  const fx0 = bx0 / 128;
  const fx1 = (bx1 + 1) / 128;
  const fy0 = by0 / 128;
  const fy1 = (by1 + 1) / 128;
  /* `cropToBox` keeps a 6% table margin around the sheet, and that margin is one dark frame:
     measured in the lane at 0.92–0.97 of the page's height on every page until it was cut. The
     sheet is inset past that margin, so the frame is not a stroke. */
  const ix = (fx1 - fx0) * 0.09;
  const iy = (fy1 - fy0) * 0.09;
  const sx = Math.max(0, (fx0 + ix) * bmp.width);
  const sx1 = Math.min(bmp.width, (fx1 - ix) * bmp.width);
  const sy = Math.max(0, (fy0 + iy) * bmp.height);
  const sy1 = Math.min(bmp.height, (fy1 - iy) * bmp.height);
  const cw = sx1 - sx;
  const ch = sy1 - sy;
  if (cw < 32 || ch < 32) return null;
  const scale = Math.min(1, 800 / Math.max(cw, ch));
  const pw = Math.max(1, Math.round(cw * scale));
  const ph = Math.max(1, Math.round(ch * scale));
  const c = document.createElement('canvas');
  c.width = pw;
  c.height = ph;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, sx, sy, cw, ch, 0, 0, pw, ph);
  const d = g.getImageData(0, 0, pw, ph).data;
  const n = pw * ph;
  const lum = new Uint8Array(n);
  for (let i = 0; i < n; i++) lum[i] = Math.round(0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[lum[i]]++;
  let acc = 0;
  let paper = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.9) { paper = v; break; } }
  /* The stored page is the sheet *plus a 6% table margin* (`cropToBox`'s own margin), so the
     frame is not the sheet: find the paper inside it, as the cheap pass does. Otherwise the
     table around the page is one dark component framing the whole crop — measured 0.92–0.97 on
     every page of the bed until this was added. */
  let qx0 = pw, qy0 = ph, qx1 = -1, qy1 = -1;
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      if (lum[y * pw + x] >= paper - 55) {
        if (x < qx0) qx0 = x;
        if (x > qx1) qx1 = x;
        if (y < qy0) qy0 = y;
        if (y > qy1) qy1 = y;
      }
    }
  }
  if (qx1 < 0 || (qx1 - qx0 + 1) * (qy1 - qy0 + 1) < n * 0.35) { qx0 = 0; qy0 = 0; qx1 = pw - 1; qy1 = ph - 1; }
  const ink = new Uint8Array(n);
  let inkCount = 0;
  const qw = qx1 - qx0 + 1;
  const qh = qy1 - qy0 + 1;
  for (let y = qy0; y <= qy1; y++) {
    for (let x = qx0; x <= qx1; x++) if (lum[y * pw + x] < paper - 60) { ink[y * pw + x] = 1; inkCount++; }
  }
  if (!inkCount) return null;
  const seen = new Uint8Array(n);
  const stack = new Int32Array(inkCount);
  let best = 0, bestH = 0, bestW = 0;
  for (let start = 0; start < n; start++) {
    if (!ink[start] || seen[start]) continue;
    let top = 0;
    stack[top++] = start;
    seen[start] = 1;
    let count = 0, minx = pw, maxx = -1, miny = ph, maxy = -1, edge = false;
    while (top) {
      const i = stack[--top];
      count++;
      const y = (i / pw) | 0;
      const x = i - y * pw;
      if (x <= qx0 + 1 || y <= qy0 + 1 || x >= qx1 - 1 || y >= qy1 - 1) edge = true;
      if (x < minx) minx = x;
      if (x > maxx) maxx = x;
      if (y < miny) miny = y;
      if (y > maxy) maxy = y;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= ph) continue;
        const row = yy * pw;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= pw) continue;
          const j = row + xx;
          if (ink[j] && !seen[j]) { seen[j] = 1; stack[top++] = j; }
        }
      }
    }
    if (!edge && count > best) { best = count; bestH = maxy - miny + 1; bestW = maxx - minx + 1; }
  }
  return { height: +(bestH / qh).toFixed(3), width: +(bestW / qw).toFixed(3) };
}

/**
 * The OCR pass gets the last word, because text is what it can actually see.
 *
 * Ink and colour used to short-circuit to `graphic`, which is right on a flat scan and wrong
 * on every photograph of a page: the 2026-12-02 bed run measured 193 of 194 camera
 * photographs as `graphic`, because a photo's paper is dimmer than the fixed threshold and
 * the sheet fills the frame (testbed/report.md). So the decision now weighs how much the
 * reader actually read — `words × confidence/100`. Measured on that same bed: a Federal
 * Register page is 961 words at 82 (score 788), dense newsprint 860 at 41 (353), a badly
 * lit page 1,095 at 25 (274); a map's 40 street names at 80 score 32. A saturated sheet
 * with only a handful of words stays a picture (the poster/map case), and sparse black ink
 * with no words is a line drawing rather than a typed page.
 */
export function refineMaterial(base, {
  words = 0, conf = 0, spread = 0, rowGap = 1, inkCoverage = 0, colourfulness = 0, layout = null,
  edges = 0, textCover = null, textSpan = 0, strokeShare = 0, strokeWidth = 0,
} = {}) {
  const score = words * Math.max(0, Math.min(1, conf / 100));
  if (base === 'blank') {
    /* A faint pencil page or a carbon copy can measure as an empty sheet at 128 px. If
       the reader found real words at real confidence, it is a document, not a blank. */
    return words >= 5 && conf >= 60 ? 'text' : base;
  }
  /* A sheet with nothing sharp on it and nothing read from it is blank, whatever the table
     or the shadow around it measured. A record from before `edges` was measured carries 0,
     which must not become "no edges": only a measured value decides. */
  if (words < 5 && edges > 0 && edges < 0.045) return 'blank';
  if (words < 5) return 'graphic';
  /* A plate's caption is a few words under a drawing, and the words alone call it a page of
     writing. The stroke does not: measured on the source imagery, a plate's largest stroke runs
     51% of the page's height over 33% of its width, while a typed page's longest stroke is at
     most 13.5% of the height. Under 80 words is a caption, not a letter. */
  if (strokeShare >= 0.3 && strokeWidth >= 0.15 && words < 80) return 'graphic';
  /* A vivid sheet with a caption is a poster, not a letter — colour wins until the page
     carries enough words to be a document in its own right. */
  if (colourfulness >= 0.5 && words < 200) return 'graphic';
  if (score >= 60) return 'text';
  /* Long lines, stacked down the sheet: a page of writing, however badly it was read.
     Measured on the bed, a handwritten will at 28% confidence reads as 6+ lines of 30+
     characters, where a map's street names read as a scatter of short lines and a
     photograph of an object reads as one or two words. This is what separates the case the
     score cannot: handwriting is legitimately low-confidence. */
  if (words >= 25 && layout && layout.lines >= 4 && layout.meanChars >= 20) return 'text';
  /* Many tokens across many lines is a page of writing even when the reader is making
     nonsense of the script: 80+ tokens over 12+ lines is denser than any map's labels, which
     measured 57 tokens over 16 lines on the synthetic control. This is the one place the
     English model's failure is still evidence of text. */
  if (words >= 80 && layout && layout.lines >= 12) return 'text';
  /* A picture the reader made nothing of is still a picture. The pixels already said
     `graphic`; a handful of punctuation-shaped fragments at low confidence must not outvote
     them. Measured on the rendered bed (testbed/targets.py): a line drawing read as five
     1–2 character "words" at confidence 29 and was filed as a page of writing. The pages
     that *should* be promoted from a photo carry 25+ words over 4+ lines of 20+ characters
     and are caught by the two clauses above, so this guard costs them nothing — and it is
     the same case the live book run hit, where 11 noise pages were promoted on
     `words × conf/100`. */
  if (base === 'graphic' && conf < READ_CONF
    && !(words >= 25 && layout && layout.lines >= 4 && layout.meanChars >= 20)) {
    return 'graphic';
  }
  /* A sheet with almost no ink on it is a drawing or a diagram, whatever handful of
     labels OCR picked off it — and that is true before the row gaps are trusted. Measured:
     the line-art control read 6 words and 1.4% ink, and its ladder of clean gaps filed it
     as a page of writing until this check came first; a photographed diploma spread has
     9% ink where the line drawing has 1.4%. Only a measured value can decide this: an
     older record carries 0 for "not measured", which must not become "no ink". */
  if (inkCoverage > 0 && inkCoverage < 0.05) return 'graphic';
  /* No pixel spread to go on (a record from before the measurement, or a failed
     classification) must not be forced by a default — the default would file a map with
     40 street names as text. The row gaps are the next best measurement, and no opinion
     beats a default: keep the verdict the commit recorded. */
  if (!(spread > 0.02)) {
    if (rowGap >= 0.3 && words >= 5) return 'text';
    return base;
  }
  /* A picture with a caption is a picture. The caption is a few short lines under a drawing,
     and every word-shaped test calls it a page of writing; where the ink lies says otherwise —
     most of the page's ink is outside the lines that were read, and those lines cover only a
     strip of the page. `textCover` and `textSpan` come from the reader's own line boxes;
     measured on the rendered bed a plate reads 0.07–0.18 cover over a 0.06–0.14 span, a title
     page 1.0 over 0.55 once its display type is read. Only a `graphic` base can be kept this
     way, so a text page cannot become a picture by it. */
  if (base === 'graphic' && words < 80 && textCover !== null && textCover < 0.45
      && textSpan > 0 && textSpan < 0.25) return 'graphic';
  /* Ink confined to a block with white around it is a letter, however dense.
     Measured on fixtures: typed 0.64 spread / 0.68 row gap, dense typed 1.0 / 0.445,
     thin-line map 0.84 / 0.008, line drawing 0.56 / 0.922. */
  if (spread < 0.8) return 'text';
  if (rowGap >= 0.3) return 'text';
  /* Gaps in between (0.2–0.3): trust the words only if they read cleanly. */
  if (rowGap >= 0.2 && conf >= 80) return 'text';
  return 'graphic';
}

/**
 * The confidence below which the reader's words are noise, not a reading.
 *
 * Measured over the 194-photograph bed: median confidence **26**, and **182 of 194 pages carry
 * 25+ "words" under this bar** — strings like `| SESE GES E5SEXBES SESE s Ear Ean dats scs 2 GO`.
 * Counting those as text suppressed the face detector on almost every photograph, fed the same
 * noise to the repeat test, and put junk in the folder viewer's search. The reads that were
 * real measured 82 and 84; the noise sat at 16–37 (`testbed/report.md`).
 */
export const READ_CONF = 55;

/** The page's text, but only when the reader could stand behind it. */
export function readableText(p) {
  if (!p || p.ocrStatus !== 'done') return '';
  return (p.ocrConf || 0) >= READ_CONF ? (p.ocrText || '') : '';
}

/** Recognised words that count — zeros for a read the reader is not sure of. */
export function readableWords(p) {
  return readableText(p).split(/\s+/).filter(Boolean).length;
}

/* ------------------------------------------------------------------ *
 * what still needs a person — the worklog and the review queue agree
 *
 * The rule lives here, below both users: `worklog.json` counts what is owed from the
 * folder, and `auditQueue` decides what the review dialog shows. It used to be defined
 * only in `audit.js`, so the worklog wrote a second, looser rule ("no `auditAt` → a
 * person is waiting") and reported 36 pages waiting for review on a set where the queue
 * held 26. One definition, imported by `audit.js` and re-exported for its callers.
 * ------------------------------------------------------------------ */

/** OCR confidence below this on a page with real words is a read a person should check. */
export const LOW_CONF = 55;
const WEAK_MIN_WORDS = 5;

/** Recognised words on the page, as the rest of the app counts them. */
export function wordsOf(p) {
  return ((p && p.ocrText) || '').split(/\s+/).filter(Boolean).length;
}

/** `''` when the page needs nobody; otherwise one of the audit reasons. */
export function auditReason(p) {
  if (!p || p.repeatOf) return '';
  if ((p.piiFlags || []).length && !p.reviewCleared) return 'flags';
  if (p.material === 'mixed') return 'mixed';
  if (p.needsCitation) return 'citation';
  if (p.repeatCandidateOf) return 'repeat';
  if (p.ocrStatus === 'done' && (p.ocrConf || 0) < LOW_CONF && wordsOf(p) >= WEAK_MIN_WORDS) return 'weak';
  return '';
}

/**
 * Still waiting for a person.
 *
 * A classification answer (`auditAt`) settles a mixed sheet, a weak read or a citation.
 * A flagged page is not settled by saying what it is: the flags need their own "I looked"
 * (`reviewCleared`), because that is the privacy decision and nothing else stands in for it.
 */
export function needsAudit(p) {
  const reason = auditReason(p);
  if (!reason) return false;
  if (p.auditAt && reason !== 'flags') return false;
  return true;
}

/**
 * The patch a corrected page needs so its metadata follows the page.
 *
 * A correction redraws the page on disk from the kept frame, so everything derived from
 * the pixels is out of date: the words read before it came from a crooked, dim or colour-cast
 * image, and so did ink, colour, spread and row gap. The patch re-arms the reading
 * (`ocrStatus: 'pending'`, empty text) and re-measures the pixel fields; OCR then decides
 * text-vs-graphic again on the corrected page.
 *
 * Two things are deliberately kept. A person's own `material` answer wins (audit.js) —
 * otherwise a correction would quietly take back what somebody decided. And a repeat page
 * (`repeatOf`) was never read: it stays set aside.
 */
export function correctionPatch(rec, look = null) {
  if (!rec) return null;
  const patch = {
    ocrText: '',
    ocrConf: 0,
    piiFlags: [],
    reviewCleared: true,
    needsCitation: false,
    repeatCandidateOf: null,
    repeatScore: null,
    repeatNumbers: null,
    repeatWords: null,
  };
  if (look) {
    patch.inkCoverage = look.inkCoverage || 0;
    patch.colourfulness = look.colourfulness || 0;
    patch.spread = look.spread || 0;
    patch.rowGap = look.rowGap || 0;
    patch.meanLum = look.meanLum || 0;
    if (rec.materialSource !== 'manual') {
      patch.material = look.material;
      patch.materialSource = 'auto';
      patch.materialBy = '';
      patch.materialAt = null;
    }
  }
  /* `done` and `error` both go back in the queue; `off` (OCR switched off for this
     session) and a repeat page have nothing to re-read. */
  if (!rec.repeatOf && (rec.ocrStatus === 'done' || rec.ocrStatus === 'error')) {
    patch.ocrStatus = 'pending';
  }
  return patch;
}

/** Dublin Core `type`, from what the sheet looks like. */
export function dcmiType(material) {
  if (material === 'graphic') return 'Still Image';
  if (material === 'blank') return 'Still Image';
  return 'Text';
}

/**
 * Is this sheet worth a detector run?
 *
 * The shape of the sheet is already known before the ack (`material`, measured at
 * commit), so a typed letter and a blank sheet are ruled out without loading a model:
 * a deed is not a portrait, and there is nothing to find on an empty page. `mixed`
 * (the pixel pass failed) stays eligible — not knowing is not evidence of text.
 *
 * Once OCR has read the sheet, its words are the better test: a deed is hundreds of
 * words, a photo is a handful of signs and captions.
 */
export function photoLike(p) {
  if (!p || p.repeatOf) return false;
  if (p.material === 'text' || p.material === 'blank') return false;
  if (p.ocrStatus !== 'done') return true;      // OCR off or still reading: the pixels decide
  /* Only words the reader stood behind can veto a detector run. Measured on the bed: 182 of
     194 photographs carried 25+ junk tokens at a median confidence of 26, so this test used to
     answer "not a photo" for almost every page (`testbed/report.md`, finding 4). */
  return readableWords(p) < 25;
}

/* ------------------------------------------------------------------ *
 * duplicate detection
 *
 * Two kinds of repeat, and they need two different tests.
 *
 * 1. The SAME capture arriving twice — a phone that lost its ack and re-sent, a queue
 *    flushed twice after a reconnect. Caught by a SHA-256 of the bytes: exact, no false
 *    positives, and it costs one digest per page.
 *
 * 2. The same PAGE shot twice — the gate re-armed, or two people covered one stack. The
 *    bytes differ (sensor noise, a few pixels of movement), so the only reliable signal is
 *    the text. 5-word shingle Jaccard on the OCR output separates a re-shot page from a
 *    lookalike document that merely has the same layout.
 *
 * A coarse image hash was tried first and rejected on measurements: two deeds with the same
 * margins and line count came out 7 bits apart (aHash, 1024 bits) while the same page
 * re-shot 6 px over came out 49 — the discriminator was inverted. Text is the signal.
 *
 * Neither path throws a page away: exact repeats land in `duplicates/`, and a page found to
 * repeat another is marked `repeatOf` and held out of the exports.
 * ------------------------------------------------------------------ */
export async function blobHash(blob) {
  const buf = await blobToArrayBuffer(blob);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Newest-first lookup of a page with the identical bytes. */
export function findExactDuplicate(pages, sha, { max = 800 } = {}) {
  if (!sha) return null;
  const from = Math.max(0, pages.length - max);
  for (let i = pages.length - 1; i >= from; i--) {
    if (pages[i].sha && pages[i].sha === sha) return pages[i];
  }
  return null;
}

/* 5-word shingles, lowercased and stripped to letters and digits. */
function shingles(text, n = 5) {
  const words = String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
  const set = new Set();
  for (let i = 0; i + n <= words.length; i++) set.add(words.slice(i, i + n).join(' '));
  return { set, words: words.length };
}

/**
 * Jaccard similarity over 5-word shingles, 0–1.
 * Pages with under 25 recognised words are never called duplicates: a short header or a
 * blank page would otherwise look like every other short page.
 */
export function textSimilarity(a, b) {
  const A = shingles(a);
  const B = shingles(b);
  if (A.words < 25 || B.words < 25) return 0;
  if (!A.set.size || !B.set.size) return 0;
  const [small, big] = A.set.size <= B.set.size ? [A.set, B.set] : [B.set, A.set];
  let inter = 0;
  for (const s of small) if (big.has(s)) inter++;
  return inter / (A.set.size + B.set.size - inter);
}

/* Measured on fixtures: the same page re-shot lands at 0.95+, two lookalike deeds at ~0.25. */
export const TEXT_DUPLICATE = 0.82;

/*
 * Boilerplate is the trap. Two lease agreements off the same template differ in a name, a
 * date and a rent figure — everything else is the same thirty lines of standard language —
 * so whole-text similarity puts them far above 0.82 while they are plainly different pages.
 * Hiding one of those from the exports would be a silent loss.
 *
 * So a second test runs over the *content-bearing* tokens only, and it splits them in two:
 *
 *   numbers  — anything with two or more digits: dates, amounts, case numbers, addresses.
 *              These must survive almost exactly. A changed digit is a different document,
 *              not a bad scan.
 *   words    — long alphabetic tokens: names, places, the substance of a clause. These are
 *              compared with a tolerance of two edits, because a re-shot page really does
 *              come back as AGREEMFNT and surrendcr.
 *
 * A re-shot page passes both. A contract with three fields changed fails on the numbers and
 * on the names. When a page has no numbers at all, that test abstains rather than vetoing.
 */
const tokenize = (text) => String(text || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);

function numberTokens(text) {
  const set = new Set();
  for (const w of tokenize(text)) if ((w.match(/\d/g) || []).length >= 2) set.add(w);
  return set;
}

function wordTokens(text) {
  const set = new Set();
  for (const w of tokenize(text)) if (w.length >= 6 && !/\d/.test(w)) set.add(w);
  return set;
}

/* Levenshtein distance <= 2, banded and abandoned as soon as a row cannot recover. */
function withinTwoEdits(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 2) return false;
  const n = b.length;
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    let rowMin = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > 2) return false;
    const t = prev; prev = cur; cur = t;
  }
  return prev[n] <= 2;
}

function jaccard(A, B) {
  if (!A.size || !B.size) return 1;          // nothing to disagree about
  const [small, big] = A.size <= B.size ? [A, B] : [B, A];
  let inter = 0;
  for (const s of small) if (big.has(s)) inter++;
  return inter / (A.size + B.size - inter);
}

function fuzzyJaccard(A, B) {
  if (!A.size || !B.size) return 1;
  const [small, big] = A.size <= B.size ? [A, B] : [B, A];
  const bigList = [...big];
  const used = new Set();
  let matched = 0;
  for (const a of small) {
    if (big.has(a)) { matched++; used.add(a); continue; }
    for (const b of bigList) {
      if (used.has(b)) continue;
      if (withinTwoEdits(a, b)) { matched++; used.add(b); break; }
    }
  }
  const union = A.size + B.size - matched;
  return union ? matched / union : 0;
}

/** How alike are the two texts on the tokens that carry identity? 0–1 each, 1 = abstains. */
export function strongSimilarity(a, b) {
  return {
    numbers: jaccard(numberTokens(a), numberTokens(b)),
    words: fuzzyJaccard(wordTokens(a), wordTokens(b)),
  };
}

/* Numbers almost exactly; words with OCR damage allowed. Measured: re-shot 1.00 / 1.00,
   the same template with three fields changed 0.55 / 0.80.
 *
 * The number gate is 0.80, measured on the cross-network beds' own pages on 2026-12-07 rather
 * than on fixtures. The tokeniser splits `No. 2026.14` into `2026` and `14`, so on one copy of
 * the accession record that `2026` collides with the year it was received and the set carries
 * one distinct number fewer than its twin: the pair lands at 0.800 and nothing about how
 * numbers are matched lifts it, because the sets differ in size and not in agreement. The bed's
 * three intended pairs measure 1.000, 0.900 and 0.800 (letters, intake form, accession record)
 * on the desk bed and 1.000, 1.000, 1.000 on the clean bed, where nothing is misread; every
 * other pair on either bed fails the whole-text prefilter before the gates. 0.80 therefore
 * admits all three on both beds and nothing else, and the fixtures' boilerplate case is 0.55. */
export const STRONG_NUMBERS = 0.8;
export const STRONG_WORDS = 0.92;

/**
 * Newest-first scan for a page that *might* be the same sheet. Never decides anything:
 * a candidate has to be confirmed by a person, because the cost of wrongly hiding a page
 * from the exports is a page the organizer never sees again.
 *
 * Returns `{ page, score, strong }` or null.
 */
export function findRepeatCandidate(pages, text, { max = 800, exceptId = null, conf = 100, same = null } = {}) {
  /* Neither side of the comparison may be noise. A junk read can match another junk read on
     its digits alone, and the cost of that is a person being asked to adjudicate a page they
     never needed to see. */
  if (!text || conf < READ_CONF) return null;
  let best = null;
  let bestScore = 0;
  let bestStrong = null;
  const from = Math.max(0, pages.length - max);
  for (let i = pages.length - 1; i >= from; i--) {
    const p = pages[i];
    if (!p.ocrText || p.pageId === exceptId || p.repeatOf) continue;
    if ((p.ocrConf || 0) < READ_CONF) continue;
    /* Both sides are measured in the same space. `text` has already been through the
       corrections, so a page stored before those corrections existed would be compared as
       `ihe` against `the` and fall under the word gate on exactly the tokens that make it the
       same page. `same` puts the stored text through the same pipeline; it is a function of
       the text alone, so the answer cannot drift as a session grows. */
    const other = same ? same(p) : p.ocrText;
    /* Whole-text similarity is only a cheap filter now: it skips pages with nothing in
       common before the expensive token work, but it does not get to veto. A short page
       re-shot under different light loses whole shingles and would otherwise be missed. */
    const score = textSimilarity(text, other);
    if (score < PREFILTER) continue;
    /* The decision belongs here: boilerplate fails on the tokens that carry identity. */
    const s = strongSimilarity(text, other);
    if (s.numbers < STRONG_NUMBERS || s.words < STRONG_WORDS) continue;
    if (score <= bestScore) continue;
    best = p;
    bestScore = score;
    bestStrong = s;
  }
  if (!best) return null;
  return { page: best, score: bestScore, numbers: bestStrong.numbers, words: bestStrong.words };
}

/* Below this, the two pages share nothing worth the fuzzy comparison. */
const PREFILTER = 0.5;

export { PREFILTER as REPEAT_PREFILTER };


export async function blobToArrayBuffer(blob) {
  if (blob instanceof ArrayBuffer) return blob;
  if (blob.arrayBuffer) return blob.arrayBuffer();
  return await new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(fr.error);
    fr.readAsArrayBuffer(blob);
  });
}

/* ------------------------------------------------------------------ *
 * Archive
 * ------------------------------------------------------------------ */
export class Archive {
  constructor(log) {
    this.log = log;
    this.dir = null;
    this.pendingHandle = null;
    this.pages = [];              // in-memory index, mirrors archive.jsonl
    this.collection = { ...DEFAULT_COLLECTION };
    this._chain = Promise.resolve();
    this._jsonlOffset = 0;
    this._db = null;
    this._viewerDirty = false;
    this._viewerTimer = null;
    /* People are archive-level, not per page: a face on a page points at one of these. */
    this.persons = [];
    /* Set by the host: lets extra destinations copy the generated manifests too. */
    this.onManifestWritten = null;
    /* The worklog (below): what is still owed, written into the folder itself. */
    this._worklogTimer = null;
    this._worklogDirty = false;
    this.sessionActive = false;
    this.sessionCode = '';
  }

  /* -- mutex ------------------------------------------------------- */
  _serial(fn) {
    const run = this._chain.then(fn, fn);
    // Keep the chain alive even when fn rejects.
    this._chain = run.then(() => undefined, () => undefined);
    return run;
  }

  /* -- indexeddb --------------------------------------------------- */
  async db() {
    if (this._db) return this._db;
    this._db = await openDB(DB_NAME, DB_VER, (db) => {
      if (!db.objectStoreNames.contains('pages')) db.createObjectStore('pages', { keyPath: 'pageId' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
    });
    return this._db;
  }

  async saveSessionMeta() {
    try {
      const db = await this.db();
      await idbPut(db, 'kv', { collection: this.collection, jsonlOffset: this._jsonlOffset }, 'session');
    } catch (e) { this.log.warn('idb session meta failed', e); }
  }

  async loadSessionMeta() {
    try {
      const db = await this.db();
      const v = await idbGet(db, 'kv', 'session');
      if (v && v.collection) this.collection = { ...DEFAULT_COLLECTION, ...v.collection };
      if (v && typeof v.jsonlOffset === 'number') this._jsonlOffset = v.jsonlOffset;
      const people = await idbGet(db, 'kv', 'persons');
      this.persons = Array.isArray(people) ? people : [];
      this.pages = await idbAll(db, 'pages');
      this.pages.sort((a, b) => (a.capturedAt || '').localeCompare(b.capturedAt || ''));
      this.log.info('restored index from indexeddb', this.pages.length, 'pages');
      return true;
    } catch (e) {
      this.log.warn('idb restore failed', e);
      return false;
    }
  }

  /* -- run state --------------------------------------------------- *
   * What a reload, a crash or a closed lid needs to put the party back together: the
   * session code (so phones can find the same peer id again), when it started, and
   * whether it was still live. Pages and their ocrStatus already live in `pages`.
   */
  async saveRunState(state) {
    const db = await this.db();
    await idbPut(db, 'kv', state, 'run');
  }

  async loadRunState() {
    try {
      const db = await this.db();
      return (await idbGet(db, 'kv', 'run')) || null;
    } catch (e) {
      this.log.warn('run state read failed', e);
      return null;
    }
  }

  /* -- folder ------------------------------------------------------ */
  static fsSupported() {
    return typeof window.showDirectoryPicker === 'function';
  }

  async pickFolder(log = this.log) {
    if (!Archive.fsSupported()) throw new Error('This browser cannot write to a folder. Use Chrome or Edge on the desktop.');
    const dir = await window.showDirectoryPicker({ id: 'scanblitz-archive', mode: 'readwrite', startIn: 'documents' });
    const ok = await this._verifyWritable(dir, log);
    if (!ok) throw new Error('That folder is not writable.');
    this.dir = dir;
    try {
      const db = await this.db();
      await idbPut(db, 'kv', dir, HANDLE_KEY);
    } catch (e) { log.warn('could not remember folder handle', e); }
    log.ok('archive folder ready:', dir.name);
    return dir;
  }

  async restoreFolder(log = this.log) {
    try {
      const db = await this.db();
      const h = await idbGet(db, 'kv', HANDLE_KEY);
      if (!h) return { state: 'none' };
      const perm = await h.queryPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        this.dir = h;
        log.ok('archive folder restored:', h.name);
        return { state: 'granted', name: h.name };
      }
      this.pendingHandle = h;
      log.info('archive folder needs re-permission:', h.name);
      return { state: 'prompt', name: h.name };
    } catch (e) {
      log.warn('folder restore failed', e);
      return { state: 'none' };
    }
  }

  async regrantFolder(log = this.log) {
    if (!this.pendingHandle) return false;
    const perm = await this.pendingHandle.requestPermission({ mode: 'readwrite' });
    if (perm !== 'granted') { log.warn('permission denied'); return false; }
    this.dir = this.pendingHandle;
    this.pendingHandle = null;
    log.ok('archive folder re-granted:', this.dir.name);
    return true;
  }

  async _verifyWritable(dir, log) {
    try {
      const fh = await dir.getFileHandle('.scanblitz-write-test', { create: true });
      const w = await fh.createWritable();
      await w.write('ok');
      await w.close();
      await dir.removeEntry('.scanblitz-write-test');
      return true;
    } catch (e) {
      log.error('folder write test failed', e);
      return false;
    }
  }

  get writable() { return !!this.dir; }

  /** Reads the on-disk manifest, so a reload can pick the session back up. */
  async readManifestFromDisk() {
    if (!this.dir) return [];
    try {
      const fh = await this.dir.getFileHandle('archive.jsonl');
      const file = await fh.getFile();
      const text = await file.text();
      this._jsonlOffset = file.size;
      const rows = text.split('\n').filter(Boolean).map((l) => {
        try { return JSON.parse(l); } catch { return null; }
      }).filter(Boolean);
      this.log.info('read disk manifest', rows.length, 'rows');
      return rows;
    } catch (e) {
      if (e && e.name !== 'NotFoundError') this.log.warn('manifest read failed', e);
      return [];
    }
  }

  /**
   * Makes an archive that is already in this folder the live index.
   *
   * This is the "resume from the folder" half of picking a session back up: a laptop that was
   * refreshed, a folder carried in on a stick, or a run that was ended on purpose. The folder
   * is the truth, and `archive-data.js` is the complete picture (collection, people, pages);
   * `archive.jsonl` is the fallback for a folder where only the log survived.
   *
   * The pages go back into IndexedDB so the next reload has them before this read happens, and
   * nothing on disk is rewritten here — a resume only reads.
   */
  async openFromDisk(log = this.log) {
    if (!this.dir) return { pages: 0, collection: this.collection };

    let data = null;
    try {
      const fh = await this.dir.getFileHandle('archive-data.js');
      const text = await (await fh.getFile()).text();
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      if (start >= 0 && end > start) data = JSON.parse(text.slice(start, end + 1));
    } catch (e) {
      if (e && e.name !== 'NotFoundError') log.warn('archive-data.js could not be read', e && e.message);
    }

    /* This also puts the jsonl offset at the end of the file, so the next page appends instead
       of overwriting the record it just resumed. */
    const rows = await this.readManifestFromDisk();
    const dataPages = data && Array.isArray(data.pages) ? data.pages : [];
    const pages = rows.length >= dataPages.length ? rows : dataPages;
    if (!pages.length) return { pages: 0, collection: this.collection };

    this.pages = pages.slice().sort((a, b) => (a.capturedAt || '').localeCompare(b.capturedAt || ''));
    if (data && data.collection) this.collection = { ...DEFAULT_COLLECTION, ...data.collection };
    if (data && Array.isArray(data.persons)) this.persons = data.persons;

    try {
      const db = await this.db();
      await idbClear(db, 'pages');
      for (const p of this.pages) await idbPut(db, 'pages', p);
      await this.saveSessionMeta();
    } catch (e) {
      log.warn('could not index the folder archive in this browser', e && e.message);
    }

    log.ok('archive opened from the folder:', this.pages.length, 'pages ·', this.collection.title);
    return { pages: this.pages.length, collection: this.collection };
  }

  /* -- ids --------------------------------------------------------- */
  nextDocId() {
    const re = new RegExp(`^${this.collection.prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`);
    /* Highest id ever handed out, not just the highest one with pages. A document is minted
       before its first page is committed, and a page that turns out to be a repeat never joins
       `pages` at all — counting only committed pages gave the same id out twice in a row
       (measured: four `new-doc` frames in one batch all minted Doc-0002). */
    let max = this._docHigh || 0;
    for (const p of this.pages) {
      const m = re.exec(p.docId || '');
      if (m) max = Math.max(max, parseInt(m[1], 10));
    }
    this._docHigh = max + 1;
    return `${this.collection.prefix}-${String(max + 1).padStart(4, '0')}`;
  }

  pagesInDoc(docId) {
    return this.pages.filter((p) => p.docId === docId);
  }

  /* -- people ------------------------------------------------------ *
   * A person is an archive-level record. A face is a box on one page that points at one.
   * The relationship *is* the data: every photo of a person is a page whose `faces[]` names
   * them, so "everything with Ruth" is a filter, and co-occurrence (who is pictured with
   * whom) falls out of the same records without a second index.
   *
   * Nothing here guesses an identity. `personId` is filled in by a person on the host, and
   * every name is typed by a human who knows the collection.
   */
  nextPersonId() {
    let max = 0;
    for (const p of this.persons) {
      const m = /^P-(\d+)$/.exec(p.personId || '');
      if (m) max = Math.max(max, Number(m[1]));
    }
    return `P-${String(max + 1).padStart(4, '0')}`;
  }

  personName(personId) {
    const p = this.persons.find((x) => x.personId === personId);
    return p ? p.name : '';
  }

  /** New person, or the existing one with that name — never a duplicate record. */
  async addPerson(name) {
    const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    if (clean) {
      const existing = this.persons.find((p) => p.name.toLowerCase() === clean.toLowerCase());
      if (existing) return existing;
    }
    const person = {
      personId: this.nextPersonId(),
      name: clean || this.nextPersonId(),
      createdAt: new Date().toISOString(),
    };
    this.persons.push(person);
    await this.savePersons();
    this.log.info('person added', person.personId, person.name);
    return person;
  }

  async renamePerson(personId, name) {
    const p = this.persons.find((x) => x.personId === personId);
    if (!p) return null;
    p.name = String(name || '').trim().slice(0, 80) || p.personId;
    await this.savePersons();
    return p;
  }

  async savePersons() {
    try {
      const db = await this.db();
      await idbPut(db, 'kv', this.persons, 'persons');
    } catch (e) { this.log.warn('persons persist failed', e); }
    this._scheduleViewer();
  }

  /** Attach (or detach, with personId null) one detected face to a person. */
  async linkFace(pageId, faceId, personId) {
    const page = this.pages.find((p) => p.pageId === pageId);
    if (!page) return null;
    const faces = (page.faces || []).map((f) => (f.faceId === faceId ? { ...f, personId: personId || null } : f));
    return this.updatePage(pageId, { faces });
  }

  async setFaces(pageId, faces, status = 'done') {
    return this.updatePage(pageId, { faces, faceStatus: status });
  }

  /** How many pages this person appears on (promoting a face is what creates the link). */
  pagesWithPerson(personId) {
    return this.pages.filter((p) => !p.repeatOf && (p.faces || []).some((f) => f.personId === personId));
  }

  /* -- write ------------------------------------------------------- */
  /**
   * @param {{pageId:string, docId:string, seq:number, blob:Blob, thumb:Blob|null,
   *          stationId:string, volunteerName:string, quality:object}} capture
   * @returns {Promise<object>} the archive record
   */
  async addPage(capture) {
    const rec = {
      pageId: capture.pageId,
      docId: capture.docId,
      seq: capture.seq,
      relativePath: `images/${capture.docId}/p${String(capture.seq).padStart(4, '0')}_${capture.pageId}.jpg`,
      /* The frame the page was cut out of, when it was cropped. Same folder, `_orig` name,
         so a backup folder copies it with no extra rules and the page still opens alone. */
      originalPath: capture.original
        ? `images/${capture.docId}/p${String(capture.seq).padStart(4, '0')}_${capture.pageId}_orig.jpg`
        : '',
      originalBytes: capture.original ? capture.original.size : 0,
      /* Where the sheet was inside the frame, as fractions of the received image. */
      crop: capture.crop || null,
      stationId: capture.stationId,
      volunteerName: capture.volunteerName,
      bytes: capture.blob.size,
      capturedAt: capture.capturedAt || new Date().toISOString(),
      savedAt: null,
      status: 'accepted',
      collection: {
        title: this.collection.title,
        source: this.collection.source,
        rights: this.collection.rights,
      },
      quality: capture.quality || null,
      sha: capture.sha || '',
      repeatOf: null,
      duplicates: [],
      ocrStatus: this.collection.ocrEnabled ? 'pending' : 'off',
      ocrText: '',
      piiFlags: [],
      reviewCleared: true,
      faces: [],
      faceStatus: this.collection.facesEnabled ? 'pending' : 'off',
      /* What the sheet looks like, so an art print is not filed as an empty letter. */
      material: capture.material || 'mixed',
      /* Who decided that: OCR may refine an `auto` verdict, a person's answer stands. */
      materialSource: 'auto',
      materialBy: '',
      materialAt: null,
      /* Set when a person has looked at the page in the review queue (audit.js). */
      auditAt: null,
      auditBy: '',
      /* Set after OCR: a graphic sheet with no readable text at all is the rare case that
         needs a person to write the citation. */
      needsCitation: false,
      /* One sentence from a local vision model, for the pages a text reader cannot read. */
      caption: '',
      captionStatus: 'off',
      captionBy: '',
      inkCoverage: capture.inkCoverage || 0,
      photoShare: capture.photoShare || 0,
      /* The longest ink stroke, measured at 800 px: a drawing against a line of type. */
      strokeShare: capture.strokeShare || 0,
      strokeWidth: capture.strokeWidth || 0,
      /* Ink measured inside the sheet, against the paper's own level. */
      sheetInk: capture.sheetInk || 0,
      /* Share of sharp pixel steps: a shadow is smooth, a mark is not. */
      edges: capture.edges || 0,
      /* Share of the ink that lies inside the text lines read on this page, and how much of
         the page's height those lines span. */
      textCover: capture.textCover === undefined ? null : capture.textCover,
      textSpan: capture.textSpan || 0,
      colourfulness: capture.colourfulness || 0,
      spread: capture.spread || 0,
      rowGap: capture.rowGap || 0,
      meanLum: capture.meanLum || 0,
      ocrConf: 0,
    };

    await this._serial(async () => {
      if (!this.dir) throw new Error('No archive folder selected');

      const images = await this.dir.getDirectoryHandle('images', { create: true });
      const docDir = await images.getDirectoryHandle(capture.docId, { create: true });
      const fh = await docDir.getFileHandle(rec.relativePath.split('/').pop(), { create: true });
      const w = await fh.createWritable();
      await w.write(capture.blob);
      await w.close();

      /* The uncropped frame, when there is one. A failure here is a warning, not a nack:
         the page itself is already on disk and is what the phone is waiting for. */
      if (capture.original) {
        try {
          const ofh = await docDir.getFileHandle(rec.originalPath.split('/').pop(), { create: true });
          /* `createWritable()` answers a promise on a real handle: without the await this
             threw every time ("ow.write is not a function", seen in the headed desk run) and
             the uncropped frame was cleared off the record instead of being kept. */
          const ow = await ofh.createWritable();
          await ow.write(capture.original);
          await ow.close();
        } catch (e) {
          rec.originalPath = '';
          rec.originalBytes = 0;
          this.log.warn('original frame not kept', rec.relativePath, e && e.message);
        }
      }

      rec.savedAt = new Date().toISOString();

      const line = JSON.stringify(rec) + '\n';
      const jh = await this.dir.getFileHandle('archive.jsonl', { create: true });
      const jw = await jh.createWritable({ keepExistingData: true });
      await jw.seek(this._jsonlOffset);
      await jw.write(line);
      await jw.close();
      this._jsonlOffset += new Blob([line]).size;
    });

    this.pages.push(rec);
    try {
      const db = await this.db();
      // 'pages' uses an in-line keyPath, so no explicit key may be passed.
      await idbPut(db, 'pages', { ...rec, thumb: capture.thumb || null, ocrText: '' });
    } catch (e) { this.log.warn('index persist failed', e); }

    this.scheduleWorklog();
    this._scheduleViewer();
    this.log.ok('page on disk', rec.relativePath, rec.bytes, 'bytes');
    return rec;
  }

  /**
   * A repeat of a page that is already in the archive.
   *
   * The bytes go to `duplicates/<docId>/…` — outside `images/`, so the viewer, the PDFs and
   * the Dublin Core CSV never see them — and the page they repeat carries the record, so
   * `archive.jsonl` still accounts for every file on disk.
   */
  async addDuplicate({ pageId, docId, seq, blob, stationId, volunteerName, capturedAt }, ofPage) {
    const name = `p${String(seq || ofPage.seq).padStart(4, '0')}_${pageId}.jpg`;
    const relativePath = `duplicates/${docId}/${name}`;

    await this._serial(async () => {
      if (!this.dir) throw new Error('No archive folder selected');
      const dupDir = await this.dir.getDirectoryHandle('duplicates', { create: true });
      const docDir = await dupDir.getDirectoryHandle(docId, { create: true });
      const fh = await docDir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
    });

    const entry = {
      pageId,
      stationId: stationId || '',
      volunteerName: volunteerName || '',
      relativePath,
      bytes: blob.size,
      capturedAt: capturedAt || new Date().toISOString(),
    };
    await this.updatePage(ofPage.pageId, { duplicates: [...(ofPage.duplicates || []), entry] });
    this.log.info('repeat page kept aside as a copy of', ofPage.pageId, relativePath);
    return { relativePath, of: ofPage.pageId };
  }

  /** Persist an OCR/PII update for one page (index + rewrite of the jsonl is deferred). */
  async updatePage(pageId, patch) {
    const i = this.pages.findIndex((p) => p.pageId === pageId);
    if (i < 0) return null;
    Object.assign(this.pages[i], patch);
    try {
      const db = await this.db();
      const prev = await idbGet(db, 'pages', pageId);
      await idbPut(db, 'pages', { ...(prev || this.pages[i]), ...this.pages[i], ...patch });
    } catch (e) { this.log.warn('index update failed', e); }
    this.scheduleWorklog();
    this._scheduleViewer();
    return this.pages[i];
  }

  /**
   * Keep the frame a page came from when it was not cropped.
   *
   * A correction is always re-derived from the frame, so a page that was never cropped needs
   * one before it can be corrected — otherwise the only copy of the page would be the one being
   * written over. Written under the same name a cropped page's frame uses, so a backup folder
   * copies it with no extra rules.
   */
  async keepFrame(pageId, blob) {
    const rec = this.pages.find((p) => p.pageId === pageId);
    if (!rec) return null;
    const name = `p${String(rec.seq).padStart(4, '0')}_${rec.pageId}_orig.jpg`;
    const originalPath = `images/${rec.docId}/${name}`;
    await this._serial(async () => {
      if (!this.dir) throw new Error('No archive folder selected');
      const images = await this.dir.getDirectoryHandle('images', { create: true });
      const docDir = await images.getDirectoryHandle(rec.docId, { create: true });
      const fh = await docDir.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
    });
    this.log.info('frame kept beside the page', originalPath, blob.size, 'bytes');
    return this.updatePage(pageId, { originalPath, originalBytes: blob.size });
  }

  /**
   * Put new bytes in place of a stored page — a correction — without changing its identity.
   *
   * Same folder, same name, same record: the page keeps its pageId, its document and its place
   * in the sequence, so exports, repeats, citations and the viewer all still find it. A line is
   * appended to archive.jsonl exactly as a first write does, so the file on disk is accounted
   * for by the log either way. Under the write mutex, because a phone can still be sending.
   */
  async rewritePage(pageId, blob, patch = {}) {
    const rec = this.pages.find((p) => p.pageId === pageId);
    if (!rec) return null;
    if (!blob || !blob.size) throw new Error('refusing to write an empty page');
    const next = { ...patch, bytes: blob.size, savedAt: new Date().toISOString() };
    await this._serial(async () => {
      if (!this.dir) throw new Error('No archive folder selected');
      const images = await this.dir.getDirectoryHandle('images', { create: true });
      const docDir = await images.getDirectoryHandle(rec.docId, { create: true });
      const fh = await docDir.getFileHandle(rec.relativePath.split('/').pop(), { create: true });
      const w = await fh.createWritable();
      await w.write(blob);
      await w.close();
      const line = JSON.stringify({ ...rec, ...next }) + '\n';
      const jh = await this.dir.getFileHandle('archive.jsonl', { create: true });
      const jw = await jh.createWritable({ keepExistingData: true });
      await jw.seek(this._jsonlOffset);
      await jw.write(line);
      await jw.close();
      this._jsonlOffset += new Blob([line]).size;
    });
    this.log.ok('page rewritten in place', rec.relativePath, blob.size, 'bytes');
    return this.updatePage(pageId, next);
  }

  /**
   * Rewrites archive.jsonl + archive-data.js + viewer.html from memory.
   * Debounced; called after page writes and OCR updates.
   */
  _scheduleViewer() {
    this._viewerDirty = true;
    if (this._viewerTimer) return;
    this._viewerTimer = setTimeout(() => {
      this._viewerTimer = null;
      if (!this._viewerDirty) return;
      this._viewerDirty = false;
      this.writeManifest().catch((e) => this.log.warn('manifest write failed', e));
    }, 1200);
  }

  /* ------------------------------------------------------------------ *
   * the worklog — what is still owed, in the folder, so a dead laptop can be picked up
   *
   * `archive.jsonl` is the truth and stays the truth (§2.7). This file is a small derived
   * snapshot — counts and the ids that still need a machine or a person — written beside it so
   * that pointing a fresh browser at the folder says what is unfinished without an IndexedDB
   * index having to exist. It is capped and debounced because a party of thousands of pages must
   * not rewrite a megabyte every time a page lands.
   * ------------------------------------------------------------------ */
  static WORKLOG = 'worklog.json';
  static WORKLOG_FORMAT = 'scanblitz-worklog/1';

  /** A snapshot small enough to rewrite: counts, plus at most 400 waiting pages. */
  worklogData() {
    const waiting = [];
    let review = 0;
    let ocr = 0;
    let failed = 0;
    let repeats = 0;
    for (const p of this.pages) {
      repeats += (p.duplicates || []).length;
      const needs = [];
      if (p.ocrStatus === 'error') { needs.push('ocr-failed'); failed += 1; }
      else if (p.ocrStatus === 'pending') { needs.push('ocr'); ocr += 1; }
      /* The same rule the review queue uses: a page with nothing wrong with it is not
         waiting for a person just because nobody has answered for it. */
      const reason = auditReason(p);
      if (needsAudit(p)) { needs.push('person', reason); review += 1; }
      if (needs.length && waiting.length < 400) {
        waiting.push({ pageId: p.pageId, docId: p.docId, seq: p.seq, file: p.relativePath, needs });
      }
    }
    return {
      format: Archive.WORKLOG_FORMAT,
      updatedAt: new Date().toISOString(),
      code: this.sessionCode || '',
      title: (this.collection && this.collection.title) || '',
      autoParsing: !!(this.collection && this.collection.ocrEnabled),
      sessionActive: !!this.sessionActive,
      counts: { pages: this.pages.length, waitingForReview: review, waitingForParsing: ocr, failed, repeatsSetAside: repeats },
      waiting,
      truncated: waiting.length >= 400,
    };
  }

  scheduleWorklog() {
    this._worklogDirty = true;
    if (this._worklogTimer) return;
    this._worklogTimer = setTimeout(() => {
      this._worklogTimer = null;
      if (!this._worklogDirty) return;
      this._worklogDirty = false;
      this.writeWorklog().catch((e) => this.log.warn('worklog write failed', e && e.message));
    }, 2000);
  }

  async writeWorklog() {
    if (!this.dir) return null;
    const data = this.worklogData();
    await this._serial(async () => {
      const fh = await this.dir.getFileHandle(Archive.WORKLOG, { create: true });
      const w = await fh.createWritable();
      await w.write(JSON.stringify(data, null, 2));
      await w.close();
    });
    return data;
  }

  /** Says a session started or ended, and writes the worklog straight away. */
  setSessionActive(flag, code = '') {
    this.sessionActive = !!flag;
    if (code) this.sessionCode = code;
    if (!flag) this.sessionCode = '';
    return this.writeWorklog().catch((e) => {
      this.log.warn('worklog write failed', e && e.message);
      return null;
    });
  }

  /** What the folder itself says is unfinished, or null when there is no readable worklog. */
  async readWorklog() {
    if (!this.dir) return null;
    try {
      const fh = await this.dir.getFileHandle(Archive.WORKLOG);
      const text = await (await fh.getFile()).text();
      const data = JSON.parse(text);
      if (!data || data.format !== Archive.WORKLOG_FORMAT) return null;
      return data;
    } catch { return null; }
  }

  async writeManifest() {
    if (!this.dir) return;
    const jsonl = this.pages.map((p) => JSON.stringify(p)).join('\n') + (this.pages.length ? '\n' : '');
    const data = `window.__SB_ARCHIVE = ${JSON.stringify({
      generatedAt: new Date().toISOString(),
      collection: this.collection,
      persons: this.persons,
      pages: this.pages,
    })};`;
    const people = JSON.stringify({ generatedAt: new Date().toISOString(), persons: this.persons }, null, 2);
    const viewer = buildViewerHtml();

    await this._serial(async () => {
      const jh = await this.dir.getFileHandle('archive.jsonl', { create: true });
      const jw = await jh.createWritable();
      await jw.write(jsonl);
      await jw.close();
      this._jsonlOffset = new Blob([jsonl]).size;

      const dh = await this.dir.getFileHandle('archive-data.js', { create: true });
      const dw = await dh.createWritable();
      await dw.write(data);
      await dw.close();

      const vh = await this.dir.getFileHandle('viewer.html', { create: true });
      const vw = await vh.createWritable();
      await vw.write(viewer);
      await vw.close();

      /* People travel with the archive: a reader who only has the folder needs the names. */
      const ph = await this.dir.getFileHandle('persons.json', { create: true });
      const pw = await ph.createWritable();
      await pw.write(people);
      await pw.close();
    });
    this.log.debug('manifest + viewer written', this.pages.length);

    if (typeof this.onManifestWritten === 'function') {
      Promise.resolve()
        .then(() => this.onManifestWritten())
        .catch((e) => this.log.warn('manifest fan-out failed', e));
    }
  }

  async clearIndex() {
    try {
      const db = await this.db();
      await idbClear(db, 'pages');
    } catch (e) { this.log.warn('index clear failed', e); }
    this.pages = [];
    this._jsonlOffset = 0;
  }
}

/* ------------------------------------------------------------------ *
 * generated viewer.html (works from file://, no server, no network)
 * ------------------------------------------------------------------ */
export function buildViewerHtml() {
  // Closing script tags are escaped so this template can never terminate its own script.
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ScanBlitz archive</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#14181a;--mut:#5b666c;--line:#dcdfda;--sf:#f5f6f4}
@media (prefers-color-scheme:dark){:root{--bg:#0c0f11;--fg:#e8ecee;--mut:#a9b4ba;--line:#2a3237;--sf:#14181b}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Arial,sans-serif}
.wrap{max-width:1100px;margin:0 auto;padding:20px 16px 60px}
h1{font-size:1.3rem;margin:0 0 4px}
h2{font-size:1rem;margin:26px 0 8px}
.mut{color:var(--mut);font-size:.88rem}
.doc{border:1px solid var(--line);border-radius:12px;padding:14px;margin:14px 0;background:var(--sf)}
.pages{display:grid;grid-template-columns:repeat(auto-fill,minmax(140px,1fr));gap:10px;margin-top:10px}
figure{margin:0;border:1px solid var(--line);border-radius:8px;overflow:hidden;background:var(--bg)}
figure img{width:100%;display:block}
    figcaption{padding:4px 6px;font-size:.7rem;color:var(--mut);font-family:ui-monospace,Menlo,monospace}
    .vcap{margin:0;padding:0 6px 6px;font-size:.75rem;color:var(--ink);line-height:1.35}
.flag{color:#8a5a00}
@media (prefers-color-scheme:dark){.flag{color:#f0c267}}
.shot{position:relative;display:block}
.face{position:absolute;margin:0;padding:0;border:2px solid #4ddba5;border-radius:6px;background:rgba(77,219,165,.14);cursor:pointer;overflow:hidden}
.face.known{border-color:#f2b53c;background:rgba(242,181,60,.16)}
.face span{position:absolute;left:2px;bottom:2px;font:600 10px/1.2 ui-monospace,Menlo,monospace;background:#0e6650;color:#fff;padding:1px 4px;border-radius:4px;white-space:nowrap;max-width:90%;overflow:hidden;text-overflow:ellipsis}
.q{width:100%;max-width:420px;padding:10px 12px;font-size:16px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--fg)}
.people{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0}
.person{display:inline-flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:999px;padding:6px 12px;background:var(--sf);cursor:pointer;font-weight:600;color:inherit}
.person small{color:var(--mut);font-weight:400}
#sheet{position:fixed;left:0;right:0;bottom:0;max-height:72vh;overflow:auto;background:var(--bg);border-top:1px solid var(--line);box-shadow:0 -8px 24px rgba(0,0,0,.18);padding:16px;display:none;z-index:9}
#sheet.open{display:block}
#sheet h3{margin:0 0 4px;font-size:1.05rem}
#sheet .close{position:absolute;right:14px;top:10px;border:1px solid var(--line);background:var(--sf);border-radius:8px;padding:6px 10px;font-size:.85rem;cursor:pointer;color:inherit}
a{color:inherit}
</style></head><body><div class="wrap">
<h1 id="t">ScanBlitz archive</h1>
<div class="mut" id="m">Loading…</div>
<div id="find" style="margin:14px 0 4px;display:none">
  <input class="q" id="q" type="search" placeholder="Search text or a name" aria-label="Search text or a name">
  <div class="mut" id="qhits" style="margin-top:6px"></div>
</div>
<div id="people"></div>
<div id="out"></div>
<div id="sheet"></div>
<p class="mut" style="margin-top:40px">Generated by ScanBlitz. No server required.</p>
</div>
<script src="archive-data.js">\x3C/script>
<script>
(function(){
  var A = window.__SB_ARCHIVE || {pages:[],collection:{}};
  var esc = function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){
    return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});};
  var t = A.collection && A.collection.title ? A.collection.title : 'ScanBlitz archive';
  document.getElementById('t').textContent = t;
  var docs = {};
  (A.pages||[]).forEach(function(p){ if (p.repeatOf) return; (docs[p.docId] = docs[p.docId] || []).push(p); });
  var ids = Object.keys(docs).sort();
  var total = (A.pages||[]).filter(function(p){ return !p.repeatOf; }).length;
  var repeats = (A.pages||[]).length - total;
  var persons = A.persons || [];
  var pName = {};
  persons.forEach(function(p){ pName[p.personId] = p.name; });
  var byPerson = {};
  (A.pages||[]).forEach(function(p){
    if (p.repeatOf) return;
    var seen = {};
    (p.faces||[]).forEach(function(f){
      if (!f.personId || seen[f.personId]) return;
      seen[f.personId] = 1;
      (byPerson[f.personId] = byPerson[f.personId] || []).push(p);
    });
  });
  var personsNamed = Object.keys(byPerson).length;
  var graphicCount = (A.pages||[]).filter(function(p){ return !p.repeatOf && p.material === 'graphic'; }).length;
  var citeCount = (A.pages||[]).filter(function(p){ return !p.repeatOf && p.needsCitation; }).length;
  var shortName = function(s){
    return String(s||'').split(/\s+/).slice(0,2).map(function(w){ return w.charAt(0).toUpperCase(); }).join('') || '?';
  };
  document.getElementById('m').textContent = ids.length + ' document' + (ids.length===1?'':'s') + ' · ' + total + ' page' + (total===1?'':'s')
    + (A.collection && A.collection.source ? ' · ' + A.collection.source : '')
    + (A.collection && A.collection.rights ? ' · ' + A.collection.rights : '')
    + (repeats ? ' · ' + repeats + ' repeat page' + (repeats === 1 ? '' : 's') + ' left out' : '')
    + (personsNamed ? ' · ' + personsNamed + ' person' + (personsNamed === 1 ? '' : 's') + ' linked' : '')
    + (graphicCount ? ' · ' + graphicCount + ' image page' + (graphicCount === 1 ? '' : 's') : '')
    + (citeCount ? ' · ' + citeCount + ' need' + (citeCount === 1 ? 's' : '') + ' a citation' : '');
  var out = document.getElementById('out');
  if (!ids.length) { out.innerHTML = '<p class="mut">No pages yet.</p>'; return; }
  var html = ids.map(function(id){
    var pages = docs[id].slice().sort(function(a,b){return a.seq-b.seq;});
    var imgs = pages.map(function(p){
      var flag = (p.piiFlags && p.piiFlags.length) ? ' <span class="flag">⚑ needs review</span>' : '';
      var faces = (p.faces || []).map(function(f){
        var who = f.personId ? (pName[f.personId] || f.personId) : 'Unidentified face';
        return '<button class="face' + (f.personId ? ' known' : '') + '"'
          + ' style="left:' + (f.x * 100) + '%;top:' + (f.y * 100) + '%;width:' + (f.w * 100) + '%;height:' + (f.h * 100) + '%"'
          + ' data-page="' + esc(p.pageId) + '" data-face="' + esc(f.faceId) + '"'
          + ' aria-label="' + esc(who) + '" title="' + esc(who) + '">'
          + '<span>' + esc(f.personId ? shortName(who) : '?') + '</span></button>';
      }).join('');
      return '<figure id="pg-' + esc(p.pageId) + '"><div class="shot"><img loading="lazy" src="' + esc(p.relativePath) + '" alt="' + esc(p.docId + ' page ' + p.seq) + '">' + faces + '</div>'
        + '<figcaption>p' + String(p.seq).padStart(4,'0')
        + (p.material === 'graphic' ? ' · image' : '')
        + (p.needsCitation ? ' <span class="flag">no text</span>' : '')
        + flag + '</figcaption>'
        + (p.caption ? '<p class="vcap">' + esc(p.caption) + '</p>' : '')
        + '</figure>';
    }).join('');
    return '<div class="doc"><strong>' + esc(id) + '</strong>'
      + '<div class="mut">' + pages.length + ' page' + (pages.length===1?'':'s') + '</div>'
      + '<div class="pages">' + imgs + '</div></div>';
  }).join('');
  out.innerHTML = html;

  /* ---- people: the relationship view ---------------------------------- */
  var peopleBox = document.getElementById('people');
  var linked = Object.keys(byPerson).filter(function(k){ return byPerson[k].length; });
  if (linked.length) {
    peopleBox.innerHTML = '<h2>People</h2><div class="people">' + linked.map(function(k){
      return '<button class="person" data-person="' + esc(k) + '">' + esc(pName[k] || k)
        + ' <small>' + byPerson[k].length + '</small></button>';
    }).join('') + '</div>';
  }

  var sheet = document.getElementById('sheet');
  var pageById = function(id){
    var all = A.pages || [];
    for (var i = 0; i < all.length; i++) if (all[i].pageId === id) return all[i];
    return null;
  };
  var closeSheet = function(){ sheet.className = ''; sheet.innerHTML = ''; };
  var grid = function(pages){
    return '<div class="pages">' + pages.map(function(p){
      return '<figure><a href="#pg-' + esc(p.pageId) + '"><img loading="lazy" src="' + esc(p.relativePath) + '" alt=""></a>'
        + '<figcaption>' + esc(p.docId) + ' p' + String(p.seq).padStart(4,'0') + '</figcaption></figure>';
    }).join('') + '</div>';
  };
  var showPerson = function(pid){
    var pages = byPerson[pid] || [];
    var together = {};
    pages.forEach(function(p){
      (p.faces||[]).forEach(function(f){ if (f.personId && f.personId !== pid) together[f.personId] = 1; });
    });
    var mates = Object.keys(together).map(function(k){ return pName[k] || k; });
    sheet.innerHTML = '<button class="close" type="button">Close</button>'
      + '<h3>' + esc(pName[pid] || pid) + '</h3>'
      + '<div class="mut">' + pages.length + ' photo' + (pages.length === 1 ? '' : 's') + ' in this archive'
      + (mates.length ? ' · also pictured with ' + esc(mates.join(', ')) : '') + '</div>'
      + grid(pages);
    sheet.className = 'open';
  };
  var showFace = function(pageId, faceId){
    var p = pageById(pageId);
    if (!p) return;
    var f = (p.faces || []).filter(function(x){ return x.faceId === faceId; })[0];
    if (!f) return;
    if (f.personId) { showPerson(f.personId); return; }
    var others = (p.faces || []).filter(function(x){ return x.personId; })
      .map(function(x){ return pName[x.personId] || x.personId; });
    sheet.innerHTML = '<button class="close" type="button">Close</button>'
      + '<h3>Unidentified face</h3>'
      + '<div class="mut">On ' + esc(p.docId) + ' page ' + p.seq
      + (others.length ? ' · other people here: ' + esc(others.join(', ')) : '')
      + '. Give it a name on the Host and it joins the set.</div>'
      + grid([p]);
    sheet.className = 'open';
  };
  document.addEventListener('click', function(e){
    var t = e.target;
    var face = t && t.closest ? t.closest('.face') : null;
    if (face) { showFace(face.getAttribute('data-page'), face.getAttribute('data-face')); return; }
    var person = t && t.closest ? t.closest('.person') : null;
    if (person) { showPerson(person.getAttribute('data-person')); return; }
    if (t && t.classList && t.classList.contains('close')) closeSheet();
  });

  /* ---- search: document text and people in one box -------------------- */
  var find = document.getElementById('find');
  if ((A.pages||[]).length) find.style.display = 'block';
  var q = document.getElementById('q');
  var hits = document.getElementById('qhits');
  q.addEventListener('input', function(){
    var needle = q.value.trim().toLowerCase();
    var shown = 0;
    Array.prototype.forEach.call(document.querySelectorAll('#out figure'), function(fig){
      var p = pageById(fig.id.replace(/^pg-/, ''));
      var names = p && p.faces ? p.faces.map(function(f){ return pName[f.personId] || ''; }).join(' ') : '';
      /* Search only the reads the reader was sure of: a page whose OCR confidence is under 55
         carries junk, and finding "GES E5SEXBES" in it is not a search result. */
      var sure = p && ((p.ocrConf || 0) >= 55) ? (p.ocrText || '') : '';
      var hay = sure + ' ' + ((p && p.caption) || '') + ' ' + names + ' ' + ((p && p.material) || '');
      var hit = !needle || hay.toLowerCase().indexOf(needle) >= 0;
      fig.style.display = hit ? '' : 'none';
      if (hit) shown++;
    });
    Array.prototype.forEach.call(document.querySelectorAll('#out .doc'), function(d){
      var anyVisible = d.querySelector('figure:not([style*="display: none"])');
      d.style.display = (!needle || anyVisible) ? '' : 'none';
    });
    hits.textContent = needle ? shown + ' page' + (shown === 1 ? '' : 's') : '';
  });
})();
\x3C/script>
</body></html>`;
}

/* ------------------------------------------------------------------ *
 * exports
 * ------------------------------------------------------------------ */
let pdfLib = null;
async function loadPdfLib() {
  if (pdfLib) return pdfLib;
  pdfLib = import('https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/+esm');
  return pdfLib;
}

/** Reads a page's JPEG back off disk so exports never depend on memory. */
export async function pageBlob(archive, rec) {
  if (!archive.dir) return null;
  try {
    const images = await archive.dir.getDirectoryHandle('images');
    const docDir = await images.getDirectoryHandle(rec.docId);
    const fh = await docDir.getFileHandle(rec.relativePath.split('/').pop());
    return await fh.getFile();
  } catch {
    return null;
  }
}

/** Reads any stored file by its archive-relative path (used for a page's kept frame). */
export async function fileBlob(archive, relativePath) {
  if (!archive.dir || !relativePath) return null;
  try {
    const parts = relativePath.split('/');
    const name = parts.pop();
    let dir = archive.dir;
    for (const seg of parts) dir = await dir.getDirectoryHandle(seg);
    const fh = await dir.getFileHandle(name);
    return await fh.getFile();
  } catch {
    return null;
  }
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Multi-page PDFs, one per document, written into the archive folder (or downloaded).
 * @returns {Promise<{files:number, skipped:number}>}
 */
export async function exportPdfs(archive, log, onProgress = null) {
  const { PDFDocument } = await loadPdfLib();
  const docs = {};
  for (const p of archive.pages) {
    if (p.repeatOf) continue;        // the same page scanned twice is one page in the PDF
    (docs[p.docId] = docs[p.docId] || []).push(p);
  }

  const ids = Object.keys(docs).sort();
  let files = 0;
  let skipped = 0;

  const out = archive.dir ? await archive.dir.getDirectoryHandle('pdf', { create: true }) : null;

  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    const pdf = await PDFDocument.create();
    pdf.setTitle(`${archive.collection.title} — ${id}`);
    pdf.setSubject(archive.collection.source || '');
    pdf.setCreator('ScanBlitz');

    const pages = docs[id].slice().sort((a, b) => a.seq - b.seq);
    for (const rec of pages) {
      const blob = await pageBlob(archive, rec);
      if (!blob) { skipped++; continue; }
      const buf = await blobToArrayBuffer(blob);
      let img;
      try {
        img = await pdf.embedJpg(buf);
      } catch {
        skipped++;
        continue;
      }
      const page = pdf.addPage([img.width, img.height]);
      page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    }

    if (pdf.getPageCount() === 0) { skipped++; continue; }
    const bytes = await pdf.save();
    const name = `${id}.pdf`;
    if (out) {
      const fh = await out.getFileHandle(name, { create: true });
      const w = await fh.createWritable();
      await w.write(bytes);
      await w.close();
    } else {
      download(new Blob([bytes], { type: 'application/pdf' }), name);
    }
    files++;
    if (onProgress) onProgress((i + 1) / ids.length);
    log.info('pdf written', name, pdf.getPageCount(), 'pages');
  }
  return { files, skipped };
}

/** Dublin Core CSV, the shape Internet Archive and Omeka both accept. */
export function buildDublinCoreCsv(archive, { publicOnly = false } = {}) {
  const cols = ['identifier', 'title', 'creator', 'date', 'description', 'subject',
    'coverage', 'rights', 'type', 'format', 'source', 'language', 'relation', 'needsCitation',
    'caption'];

  const q = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const rows = [cols.join(',')];
  const pages = archive.pages
    .filter((p) => (publicOnly ? p.reviewCleared && !(p.piiFlags || []).length : true))
    .filter((p) => !p.repeatOf)      // a detected repeat is not another page of the document
    .slice()
    .sort((a, b) => (a.docId + String(a.seq).padStart(6, '0')).localeCompare(b.docId + String(b.seq).padStart(6, '0')));

  const nameOf = (id) => (archive.persons || []).find((x) => x.personId === id)?.name || id;
  const peopleOf = (p) => {
    const ids = [...new Set((p.faces || []).map((f) => f.personId).filter(Boolean))];
    return ids.map(nameOf);
  };

  for (const p of pages) {
    const people = peopleOf(p);
    rows.push([
      p.pageId,
      `${p.docId} page ${p.seq}`,
      p.volunteerName || '',
      (p.capturedAt || '').slice(0, 10),
      /* Only text the reader stood behind (§14's READ_CONF gate). Measured on the owner's two live
         books: 20 pages of pure noise at confidence 24–28 were being written into `description`,
         so a catalogue would have indexed `4 : i " Rex “ p n Be` as the page's content. A blank
         description is honest; invented text is not. */
      readableText(p).slice(0, 1200).replace(/\s+/g, ' '),
      [archive.collection.title || '', ...people].filter(Boolean).join('; '),
      p.docId,
      archive.collection.rights || '',
      dcmiType(p.material),
      'image/jpeg',
      archive.collection.source || '',
      'en',
      p.relativePath,
      p.needsCitation ? 'yes' : '',
      p.caption || '',
    ].map(q).join(','));
  }
  return rows.join('\r\n') + '\r\n';
}

export async function exportDublinCoreCsv(archive, log, opts = {}) {
  const csv = buildDublinCoreCsv(archive, opts);
  const name = `${(archive.collection.prefix || 'scanblitz')}-dublin-core.csv`;
  if (archive.dir) {
    const fh = await archive.dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(csv);
    await w.close();
  } else {
    download(new Blob([csv], { type: 'text/csv' }), name);
  }
  log.ok('dublin core csv written', name);
  return name;
}

export async function exportJsonl(archive, log) {
  const jsonl = archive.pages.map((p) => JSON.stringify(p)).join('\n') + '\n';
  const name = 'archive.jsonl';
  if (archive.dir) {
    const fh = await archive.dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable();
    await w.write(jsonl);
    await w.close();
  } else {
    download(new Blob([jsonl], { type: 'application/x-ndjson' }), name);
  }
  log.ok('jsonl written', name);
  return name;
}
