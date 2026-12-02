/* ScanBlitz — gate.js
   Frame quality gate. Runs on a 160x120 downscale, ~5 times a second, so it stays cheap
   on a phone that has to last a whole scan-a-thon.

   It answers two questions:
     1. Is this frame a good capture?  (sharp, lit, not blown out, holding still)
     2. Is the scene different from the page I already captured?  (i.e. has the volunteer
        turned the page yet?)
*/

export const GW = 160;
export const GH = 120;

export const DEFAULTS = {
  sharpMin: 62,      // variance of Laplacian on 160x120 grey. 40 = mushy, 120 = crisp
  brightMin: 52,     // mean luminance 0..255
  brightMax: 232,
  glareMax: 0.055,   // fraction of pixels at >= 250
  stabMax: 7.5,      // mean abs frame delta between consecutive gate frames
  rearmDiff: 14,     // mean abs delta that means "a different page is on the table"
  rearmFrames: 5,    // consecutive frames over rearmDiff before re-arming (~1 s)
  cooldownMs: 1300,  // dead time after a capture, so a nudge cannot double-shoot a page
};

export class Gate {
  /**
   * @param {HTMLVideoElement} video
   * @param {object} [opts] threshold overrides
   */
  constructor(video, opts = {}) {
    this.video = video;
    this.o = { ...DEFAULTS, ...opts };

    this.canvas = document.createElement('canvas');
    this.canvas.width = GW;
    this.canvas.height = GH;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true, alpha: false });

    this.grey = new Float32Array(GW * GH);
    this.hist = new Uint32Array(256);
    this.prevGrey = null;
    this.refGrey = null;      // the frame we captured — used for page-turn detection
    this.armed = true;
    this.changeRun = 0;
    this.last = null;
    this.consecutiveGood = 0;
    this.goodNeeded = 2;      // two good frames in a row, so a lucky blur never wins
    this.capturedAt = 0;
  }

  /** Wall-clock cheap: one drawImage + one getImageData. */
  sample() {
    const v = this.video;
    if (!v || v.readyState < 2 || !v.videoWidth) return null;
    try {
      this.ctx.drawImage(v, 0, 0, GW, GH);
    } catch {
      return null; // tainted canvas cannot happen with getUserMedia, but never crash the loop
    }
    const d = this.ctx.getImageData(0, 0, GW, GH).data;

    const g = this.grey;
    let sum = 0;
    let glare = 0;
    const hist = this.hist;
    hist.fill(0);
    for (let i = 0, p = 0; i < g.length; i++, p += 4) {
      // Rec. 709 luma, integer-ish for speed
      const y = (d[p] * 54 + d[p + 1] * 183 + d[p + 2] * 19) >> 8;
      g[i] = y;
      sum += y;
      hist[y]++;
      if (y >= 250) glare++;
    }
    const bright = sum / g.length;
    const glareRatio = glare / g.length;

    /* Paper level: the 95th percentile of the frame. A page that is actually lit has white on it;
       the owner's two live books never exceeded 182, and every page of both read as noise. This is
       a hint, not a veto — a photograph of something dark is still a page somebody wants. */
    let acc = 0;
    let paper = 255;
    const five = g.length * 0.05;
    for (let v = 255; v >= 0; v--) {
      acc += hist[v];
      if (acc >= five) { paper = v; break; }
    }

    // Variance of the 4-neighbour Laplacian: the standard cheap focus measure.
    let lsum = 0;
    let lsq = 0;
    let n = 0;
    for (let y = 1; y < GH - 1; y++) {
      const row = y * GW;
      for (let x = 1; x < GW - 1; x++) {
        const i = row + x;
        const lap = (g[i - 1] + g[i + 1] + g[i - GW] + g[i + GW]) - 4 * g[i];
        lsum += lap;
        lsq += lap * lap;
        n++;
      }
    }
    const mean = lsum / n;
    const sharp = lsq / n - mean * mean;

    let stab = 999;
    if (this.prevGrey) {
      let dsum = 0;
      for (let i = 0; i < g.length; i++) dsum += Math.abs(g[i] - this.prevGrey[i]);
      stab = dsum / g.length;
    }

    if (!this.prevGrey) this.prevGrey = new Float32Array(GW * GH);
    this.prevGrey.set(g);

    const reasons = [];
    let ok = true;
    if (sharp < this.o.sharpMin) { ok = false; reasons.push('blurry'); }
    if (bright < this.o.brightMin) { ok = false; reasons.push('too dark'); }
    if (bright > this.o.brightMax) { ok = false; reasons.push('too bright'); }
    if (glareRatio > this.o.glareMax) { ok = false; reasons.push('glare'); }
    if (stab > this.o.stabMax) { ok = false; reasons.push('moving'); }

    this.last = { sharp, bright, glareRatio, stab, paper, ok, reasons };
    return this.last;
  }

  /** Returns true exactly once per stable, good frame pair. */
  shouldCapture() {
    const s = this.last;
    if (!s || !this.armed) return false;
    if (!s.ok) { this.consecutiveGood = 0; return false; }
    this.consecutiveGood++;
    if (this.consecutiveGood < this.goodNeeded) return false;
    this.consecutiveGood = 0;
    return true;
  }

  /** Remember what we just captured, and disarm until the page actually changes. */
  disarm() {
    this.armed = false;
    this.changeRun = 0;
    this.refGrey = this.prevGrey ? new Float32Array(this.prevGrey) : null;
    this.consecutiveGood = 0;
    this.capturedAt = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  }

  /**
   * Call every gate tick. Re-arms once the scene has clearly changed and settled,
   * which is what a page turn looks like.
   * @returns {boolean} true on the tick it re-arms
   */
  updateArm() {
    if (this.armed) return false;

    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (now - this.capturedAt < this.o.cooldownMs) return false;

    const g = this.grey;
    if (!this.prevGrey) return false;

    let diff = 0;
    if (this.refGrey) {
      for (let i = 0; i < g.length; i++) diff += Math.abs(g[i] - this.refGrey[i]);
      diff /= g.length;
    } else {
      diff = this.o.rearmDiff + 1;
    }

    // Frame is still settling (mid page-turn): hold.
    const stillMoving = this.last && this.last.stab > this.o.stabMax;

    if (diff >= this.o.rearmDiff && !stillMoving) {
      this.changeRun++;
      if (this.changeRun >= this.o.rearmFrames) {
        this.armed = true;
        this.changeRun = 0;
        this.refGrey = null;
        return true;
      }
    } else if (diff < this.o.rearmDiff) {
      this.changeRun = 0;
    }
    return false;
  }

  reset() {
    this.armed = true;
    this.changeRun = 0;
    this.refGrey = null;
    this.prevGrey = null;
    this.consecutiveGood = 0;
    this.last = null;
  }
}

/**
 * Human-readable guidance for the overlay. One short instruction, never a code.
 * @param {{ok:boolean, reasons:string[]}} s
 */
/* Measured: the pages that read (confidence 55+) sit at a paper level of 211–255; the 20 pages
   of the owner's two live books, none of which yielded a word, sat at 153–182. 190 is between
   the two populations, and the sentence it produces only asks for a light — it blocks nothing. */
export const DIM_PAPER = 190;

export function guidance(s) {
  if (!s) return 'Point the phone at the page';
  /* A frame can pass every threshold and still be too dim to read: mean 130 passed the 52 floor
     on 20 pages that carried no white at all. Say it plainly, and say what to do. */
  if (typeof s.paper === 'number' && s.paper < DIM_PAPER) {
    return 'The page is dark — add light, or turn the flash on';
  }
  if (s.ok) return 'Hold still';
  const r = s.reasons[0];
  if (r === 'blurry') return 'Move closer, then hold still';
  if (r === 'too dark') return 'Add more light';
  if (r === 'too bright') return 'Too much light — tilt away from the lamp';
  if (r === 'glare') return 'Tilt the phone to lose the glare';
  if (r === 'moving') return 'Hold still';
  return 'Point the phone at the page';
}
