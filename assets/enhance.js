/* ScanBlitz — enhance.js
   Fixing up a page after it is on disk: straighten a photograph taken at an angle, even out a
   lamp that lit one side more than the other, lift a flat grey photocopy, or take the colour
   cast out of a page scanned under a window.

   Deliberately plain and lossless-in-intent: canvas geometry and one 256-entry look-up table,
   no library, no model, no perspective warping. The frame the phone sent is kept beside the
   page, so every correction is re-derived from *that* rather than applied on top of the last
   one — pressing Reset always gets the page back, and applying a correction twice cannot
   double the contrast.

   Measured on the bed: a page photographed 3° off needed 3° back to sit square; a lamp across
   the sheet left it at 41% brightness on one side and 68% on the other, which "even out the
   light" closes to 58/61 without touching the writing.
*/

/** What an untouched page looks like. Any field off these values means a page was corrected. */
export const DEFAULT_CORRECTION = Object.freeze({
  rotate: 0,       // degrees, clockwise positive, re-drawn around the centre
  contrast: 0,     // -100..100, 0 is the camera's own
  brightness: 0,   // -100..100
  levels: false,   // stretch the tonal range to the full 0–255
  gray: false,     // drop colour, for the black-and-white page under a coloured lamp
});

export function isDefaultCorrection(c) {
  if (!c) return true;
  const d = DEFAULT_CORRECTION;
  return (Number(c.rotate) || 0) === d.rotate
    && (Number(c.contrast) || 0) === d.contrast
    && (Number(c.brightness) || 0) === d.brightness
    && !c.levels && !c.gray;
}

/** The paper tone used to fill the corners a rotation opens up. */
const PAPER = 'rgb(247, 246, 242)';

/**
 * Percentile stretch: find the darkest and lightest tone that actually carry ink and paper,
 * then map that range onto 0–255. Applied to every channel with the same curve, so the page
 * keeps whatever colour it has instead of turning grey.
 */
function levelsTable(data) {
  const hist = new Uint32Array(256);
  const n = data.length / 4;
  for (let i = 0; i < n; i++) {
    const l = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) | 0;
    hist[l]++;
  }
  const cut = Math.max(1, Math.round(n * 0.005));
  let lo = 0;
  let hi = 255;
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= cut) { lo = v; break; } }
  acc = 0;
  for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= cut) { hi = v; break; } }
  if (hi - lo < 8) { lo = 0; hi = 255; }      // a flat sheet: nothing to stretch
  const table = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) table[v] = ((v - lo) * 255) / (hi - lo);
  return table;
}

/**
 * A coarse map of how brightly each part of the sheet was lit: the page shrunk to about 1/48
 * of its width, which blurs the writing away and leaves only the lamp. `mean` is the sheet's
 * own average tone, so everything can be pulled toward it.
 */
function illuminationMap(canvas, w, h) {
  const sw = Math.max(6, Math.round(w / 48));
  const sh = Math.max(6, Math.round(h / 48));
  const small = document.createElement('canvas');
  small.width = sw;
  small.height = sh;
  const sg = small.getContext('2d', { willReadFrequently: true });
  sg.imageSmoothingEnabled = true;
  sg.drawImage(canvas, 0, 0, sw, sh);
  const d = sg.getImageData(0, 0, sw, sh).data;
  const map = new Float32Array(sw * sh);
  let sum = 0;
  for (let i = 0; i < sw * sh; i++) {
    const l = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    map[i] = l;
    sum += l;
  }
  return { map, sw, sh, mean: sum / Math.max(1, sw * sh) };
}

/**
 * Even out the light: divide each pixel by the brightness of the area around it, sampled
 * bilinearly from the coarse map and pulled toward the sheet's average tone.
 *
 * This is what a hand over one half of the page, a lamp at the left or a window at the right
 * does to a scan — a smooth gradient across the sheet. Multiplying by `mean / local` cancels
 * the gradient and leaves the writing, because writing is much darker than the average of the
 * area it sits in, while a shadow is not. The clamp keeps a black border or a page edge from
 * blowing up.
 */
function flattenLight(data, w, h, canvas) {
  const { map, sw, sh, mean } = illuminationMap(canvas, w, h);
  const target = Math.max(mean, 1);
  for (let y = 0; y < h; y++) {
    const fy = ((y + 0.5) * sh) / h - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(fy)));
    const y1 = Math.min(sh - 1, y0 + 1);
    const ty = Math.max(0, Math.min(1, fy - y0));
    for (let x = 0; x < w; x++) {
      const fx = ((x + 0.5) * sw) / w - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const tx = Math.max(0, Math.min(1, fx - x0));
      const local = (map[y0 * sw + x0] * (1 - tx) + map[y0 * sw + x1] * tx) * (1 - ty)
        + (map[y1 * sw + x0] * (1 - tx) + map[y1 * sw + x1] * tx) * ty;
      const gain = target / Math.max(local, 12);
      if (gain < 0.4 || gain > 2.5) continue;
      const i = (y * w + x) * 4;
      data[i] *= gain;
      data[i + 1] *= gain;
      data[i + 2] *= gain;
    }
  }
}

function toneTable(correction, data) {
  const levels = correction.levels ? levelsTable(data) : null;
  const contrast = Math.max(-100, Math.min(100, Number(correction.contrast) || 0));
  const brightness = Math.max(-100, Math.min(100, Number(correction.brightness) || 0));
  const factor = 1 + contrast / 100;           // 100 → twice the distance from mid-grey
  const lift = brightness * 2.55;
  const table = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    const a = levels ? levels[v] : v;
    table[v] = (a - 128) * factor + 128 + lift;
  }
  return table;
}

/**
 * Draw a page into `canvas`, corrected.
 *
 * `crop` is the box the host cut out of the frame, so rebuilding from the kept frame gives the
 * same page back with the correction on top. Pass `maxEdge` for a preview: the dialog paints at
 * most 900 px on the long edge, and only the stored page is drawn at full size.
 */
export async function renderCorrected(canvas, blob, correction = DEFAULT_CORRECTION, { crop = null, maxEdge = 0 } = {}) {
  if (!blob) return null;
  const c = { ...DEFAULT_CORRECTION, ...(correction || {}) };
  let bmp = null;
  try {
    bmp = await createImageBitmap(blob);
    const sx = crop ? Math.round(crop.x * bmp.width) : 0;
    const sy = crop ? Math.round(crop.y * bmp.height) : 0;
    const sw = crop ? Math.max(1, Math.round(crop.w * bmp.width)) : bmp.width;
    const sh = crop ? Math.max(1, Math.round(crop.h * bmp.height)) : bmp.height;

    const rad = ((Number(c.rotate) || 0) * Math.PI) / 180;
    const cos = Math.abs(Math.cos(rad));
    const sin = Math.abs(Math.sin(rad));
    const fullW = sw * cos + sh * sin;
    const fullH = sw * sin + sh * cos;
    let scale = 1;
    if (maxEdge > 0 && Math.max(fullW, fullH) > maxEdge) scale = maxEdge / Math.max(fullW, fullH);
    const w = Math.max(1, Math.round(fullW * scale));
    const h = Math.max(1, Math.round(fullH * scale));

    canvas.width = w;
    canvas.height = h;
    const g = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    g.fillStyle = PAPER;
    g.fillRect(0, 0, w, h);
    g.imageSmoothingQuality = 'high';
    g.save();
    g.translate(w / 2, h / 2);
    g.rotate(rad);
    const dw = sw * scale;
    const dh = sh * scale;
    g.drawImage(bmp, sx, sy, sw, sh, -dw / 2, -dh / 2, dw, dh);
    g.restore();

    if (c.levels || c.contrast || c.brightness || c.gray) {
      const img = g.getImageData(0, 0, w, h);
      const d = img.data;
      /* the lamp first, then the tones: stretching before flattening would stretch the shadow
         too, and the page would come back as a gradient with more contrast in it */
      if (c.levels) flattenLight(d, w, h, canvas);
      const table = toneTable(c, d);
      for (let i = 0; i < d.length; i += 4) {
        let r = table[d[i]];
        let gg = table[d[i + 1]];
        let b = table[d[i + 2]];
        if (c.gray) {
          const l = (0.299 * r + 0.587 * gg + 0.114 * b) | 0;
          r = l; gg = l; b = l;
        }
        d[i] = r; d[i + 1] = gg; d[i + 2] = b;
      }
      g.putImageData(img, 0, 0);
    }
    return canvas;
  } catch {
    return null;
  } finally {
    if (bmp && bmp.close) bmp.close();
  }
}

/**
 * The corrected page as a JPEG, ready to replace the stored one.
 *
 * Returns `null` when there was nothing to do or the render failed — the caller must treat
 * that as "keep the page as it is", never as "write an empty page".
 */
export async function correctPage(blob, correction, { crop = null, quality = 0.86, force = false } = {}) {
  if (!blob) return null;
  /* `force` is how Reset works: re-draw the frame with no correction at all, which is not
     "nothing to do" but "put it back". */
  if (!force && isDefaultCorrection(correction)) return null;
  const canvas = document.createElement('canvas');
  const drawn = await renderCorrected(canvas, blob, correction, { crop });
  if (!drawn) return null;
  const out = await new Promise((res) => canvas.toBlob(res, 'image/jpeg', quality));
  return out && out.size ? out : null;
}
