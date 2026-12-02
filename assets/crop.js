/* ScanBlitz — crop.js
   Find the sheet inside a camera frame, and cut the frame down to it.

   The phone sends the whole camera frame: the page, plus whatever is on the table around
   it — a dark tabletop, a hand steadying the sheet, the edge of the desk. None of that is
   part of the document, and all of it lands in the PDF, in the 128 px ink measurement and
   in the OCR input. Measured on the 194-photograph bed, every page read ink 0.55–1.00 and
   spread 1.00 (testbed/report.md) because the background counted as ink.

   The measurement here is deliberately the cheapest thing that works on a page laid on a
   table under a phone: paper is the biggest bright, unsaturated blob in the frame. One
   Otsu threshold on a 384 px sample, one connected component, one bounding box, then a
   margin. No perspective correction, no library, no model.

   Two rules keep it from doing harm:
   - It only reports a box it is confident about. No bright blob, a blob that is mostly
     background, a blob that fills the frame, or a crop that would remove almost nothing
     all return `null`, and the frame is stored exactly as it arrived.
   - Nothing is thrown away: the host stores the cropped page as the page and the
     untouched capture beside it in `originals/`, so a bad crop costs a file, not a page.
*/

/* Paper is bright and close to grey. A strong cast (a yellow lamp, blue daylight) moves
   the hue without making the sheet colourful, so the saturation limit is generous. */
const SAT_MAX = 110;
const MIN_FILL = 0.5;      // a sheet is a solid blob, not a scattering of highlights
const MIN_AREA = 0.06;     // of the frame; below this the "blob" is a reflection
const MAX_AREA = 0.995;    // the whole frame: nothing to crop
const MIN_REMOVED = 0.03;  // do not re-encode a page to remove 2% of background
const MARGIN = 0.012;      // of the frame on each side, so the edge of the sheet stays

/* Why the last call went the way it did. Nothing in the app reads this; the tuning harness
   does, and so does anyone re-checking a threshold on the bed. */
let lastDiag = null;
export function lastCropDiag() { return lastDiag; }
function diag(o) { lastDiag = o; return o; }

/** Otsu's threshold: the luminance that best splits a bimodal histogram. */
function otsu(hist, total) {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) { bestVar = between; best = t; }
  }
  return best;
}

/**
 * Where is the sheet?
 *
 * @param {Blob} blob the page JPEG, as received
 * @param {{sample?:number, margin?:number}} [opts]
 * @returns {Promise<{x:number,y:number,w:number,h:number,removed:number}|null>}
 *          normalized crop box, or `null` when the frame should be kept whole
 */
export async function findPageBox(blob, { sample = 384, margin = MARGIN } = {}) {
  if (!blob || !blob.size) return null;
  let bmp = null;
  try {
    bmp = await createImageBitmap(blob);
    const long = Math.max(bmp.width, bmp.height) || 1;
    const W = Math.max(32, Math.round((sample * bmp.width) / long));
    const H = Math.max(32, Math.round((sample * bmp.height) / long));

    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(bmp, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data;

    const n = W * H;
    const lum = new Uint8Array(n);
    const hist = new Uint32Array(256);
    for (let i = 0; i < n; i++) {
      const r = d[i * 4];
      const gg = d[i * 4 + 1];
      const b = d[i * 4 + 2];
      const l = (0.299 * r + 0.587 * gg + 0.114 * b) | 0;
      lum[i] = l;
      hist[l]++;
    }
    /* A frame with no contrast has nothing to find; Otsu would still return a number. */
    /* Both ends have to exist for a sheet on a surface: something clearly darker than paper
       and something clearly lighter than it. The bright end is measured at 140, not 170 —
       measured on the bed, a page photographed in a dim room sits at 150–165 and the strict
       cut rejected the whole frame as "flat" on 2 of 8 pages. */
    let dark = 0;
    let bright = 0;
    for (let i = 0; i < 256; i++) {
      if (i < 70) dark += hist[i];
      if (i > 140) bright += hist[i];
    }
    if (dark / n < 0.02 || bright / n < 0.03) {
      return diag({ reject: 'flat frame', dark: +(dark / n).toFixed(3), bright: +(bright / n).toFixed(3) }) && null;
    }

    const t = Math.min(235, Math.max(90, otsu(hist, n)));
    const mask = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const r = d[i * 4];
      const gg = d[i * 4 + 1];
      const b = d[i * 4 + 2];
      const sat = Math.max(r, gg, b) - Math.min(r, gg, b);
      mask[i] = lum[i] >= t && sat <= SAT_MAX ? 1 : 0;
    }

    /* Largest bright component. Four-neighbour flood fill with an explicit stack: a page
       is one connected region, a scatter of specular highlights is not. */
    const seen = new Uint8Array(n);
    const stack = new Int32Array(n);
    let bestArea = 0;
    let bx0 = 0;
    let by0 = 0;
    let bx1 = 0;
    let by1 = 0;
    for (let start = 0; start < n; start++) {
      if (!mask[start] || seen[start]) continue;
      let top = 0;
      stack[top++] = start;
      seen[start] = 1;
      let area = 0;
      let x0 = W;
      let y0 = H;
      let x1 = -1;
      let y1 = -1;
      while (top) {
        const p = stack[--top];
        const x = p % W;
        const y = (p / W) | 0;
        area++;
        if (x < x0) x0 = x;
        if (y < y0) y0 = y;
        if (x > x1) x1 = x;
        if (y > y1) y1 = y;
        if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[top++] = p - 1; }
        if (x < W - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[top++] = p + 1; }
        if (y > 0 && mask[p - W] && !seen[p - W]) { seen[p - W] = 1; stack[top++] = p - W; }
        if (y < H - 1 && mask[p + W] && !seen[p + W]) { seen[p + W] = 1; stack[top++] = p + W; }
      }
      if (area > bestArea) { bestArea = area; bx0 = x0; by0 = y0; bx1 = x1; by1 = y1; }
    }

    const bw = bx1 - bx0 + 1;
    const bh = by1 - by0 + 1;
    const stats = {
      t, maskShare: +(mask.reduce((a, b) => a + b, 0) / n).toFixed(3),
      blobShare: +(bestArea / n).toFixed(3),
      boxShare: +((bw * bh) / n).toFixed(3),
      fill: +((bestArea / (bw * bh)) || 0).toFixed(3),
    };
    if (bestArea < n * MIN_AREA) return diag({ ...stats, reject: 'blob too small' }) && null;
    if (bw < 8 || bh < 8) return diag({ ...stats, reject: 'box too small' }) && null;
    /* A sheet fills its own box. A bright wall, a lamp or a window does not. */
    if (bestArea / (bw * bh) < MIN_FILL) return diag({ ...stats, reject: 'box not filled' }) && null;

    const area = (bw * bh) / n;
    if (area > MAX_AREA) return diag({ ...stats, reject: 'fills the frame' }) && null;


    const padX = margin * W;
    const padY = margin * H;
    const x = Math.max(0, (bx0 - padX) / W);
    const y = Math.max(0, (by0 - padY) / H);
    const w = Math.min(1 - x, (bw + padX * 2) / W);
    const h = Math.min(1 - y, (bh + padY * 2) / H);
    const removed = 1 - w * h;
    if (removed < MIN_REMOVED) return diag({ ...stats, removed: +removed.toFixed(3), reject: 'nothing to remove' }) && null;

    diag({ ...stats, removed: +removed.toFixed(3), reject: '' });
    return {
      x: +x.toFixed(4), y: +y.toFixed(4), w: +w.toFixed(4), h: +h.toFixed(4), removed: +removed.toFixed(3),
    };
  } catch {
    return null;
  } finally {
    if (bmp && bmp.close) bmp.close();
  }
}

/**
 * The JPEG, cut down to `box`.
 *
 * Re-encoded at the capture's own 0.86, so the cut never costs more bytes than it saves —
 * measured: a 0.92 re-encode of a cropped page came out *larger* than the frame it came from.
 * Returns `null` if the cut does not produce a usable file.
 *
 * The cut keeps a margin of its own around the sheet, in the sheet's own paper tone. That is
 * not decoration: measured on the bed, a sheet flush to the edge of the image loses its
 * paragraphs — Tesseract read 69 words from a tight crop where the whole frame and the same
 * crop with a border both read ~300. A crop is for the archive, not a guillotine.
 *
 * @param {Blob} blob
 * @param {{x:number,y:number,w:number,h:number}} box normalized, from `findPageBox`
 * @returns {Promise<Blob|null>}
 */
export async function cropToBox(blob, box, quality = 0.86, margin = 0.06) {
  if (!blob || !box) return null;
  let bmp = null;
  try {
    bmp = await createImageBitmap(blob);
    const sx = Math.max(0, Math.round(box.x * bmp.width));
    const sy = Math.max(0, Math.round(box.y * bmp.height));
    const sw = Math.min(bmp.width - sx, Math.round(box.w * bmp.width));
    const sh = Math.min(bmp.height - sy, Math.round(box.h * bmp.height));
    if (sw < 16 || sh < 16) return null;

    /* A light margin, so the sheet has an edge to be a page against. Measured: a fill taken
       from the sheet's own corner came out dark on a red-table photo and cost the page nine
       tenths of its words, where a light fill read the page whole. */
    const pad = Math.max(12, Math.round(margin * Math.max(sw, sh)));
    const c = document.createElement('canvas');
    c.width = sw + pad * 2;
    c.height = sh + pad * 2;
    const g = c.getContext('2d', { alpha: false });
    const probe = document.createElement('canvas');
    probe.width = 8;
    probe.height = 8;
    const pg = probe.getContext('2d', { willReadFrequently: true });
    pg.drawImage(bmp, sx, sy, sw, sh, 0, 0, 8, 8);
    const d = pg.getImageData(0, 0, 8, 8).data;
    let r = 0;
    let gg = 0;
    let b = 0;
    for (let i = 0; i < 64; i++) { r += d[i * 4]; gg += d[i * 4 + 1]; b += d[i * 4 + 2]; }
    const tone = (v) => Math.max(236, Math.round(v / 64));   // paper, never the table
    g.fillStyle = `rgb(${tone(r)},${tone(gg)},${tone(b)})`;
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, sx, sy, sw, sh, pad, pad, sw, sh);
    const out = await new Promise((res) => c.toBlob(res, 'image/jpeg', quality));
    return out && out.size ? out : null;
  } catch {
    return null;
  } finally {
    if (bmp && bmp.close) bmp.close();
  }
}
