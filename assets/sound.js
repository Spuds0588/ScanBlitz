/* ScanBlitz — sound.js
   Synthesized cues only: no audio files, no loops, no autoplay. Every cue is a couple of
   short oscillator bursts with a fast envelope, which costs almost nothing on battery.

   Cues:
     page  — an accepted page. Two rising tones: "saved, turn the page."
     doc   — a new document was minted. Three rising tones: "new document started."
     nudge — the gate wants a better shot (only ever on a manual capture).
*/

const MUTE_KEY = 'sb.muted';

let ctx = null;
let muted = false;

try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch { /* private mode */ }

export function isMuted() { return muted; }

export function setMuted(v) {
  muted = !!v;
  try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* ignore */ }
  return muted;
}

export function toggleMuted() { return setMuted(!muted); }

/**
 * Must be called from inside a real user gesture (the Start tap). Safari will not
 * start an AudioContext that was created outside one.
 */
export function unlockAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!ctx) {
    try { ctx = new AC({ latencyHint: 'interactive' }); } catch { return null; }
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

/** Play one note. Kept short and clean, not quiet: the page cue is the one sound a room of
    volunteers acts on, and the owner asked for it to carry across a table. */
function note(freq, at, dur, peak = 0.16, type = 'sine') {
  if (!ctx) return;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, at);

  // 8 ms attack, exponential release: reads as a soft chime, not a beep.
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(peak, at + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);

  osc.connect(g).connect(ctx.destination);
  osc.start(at);
  osc.stop(at + dur + 0.02);
}

function play(seq, type = 'sine') {
  if (muted) return;
  if (!ctx) unlockAudio();
  if (!ctx) return;
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  const t0 = ctx.currentTime + 0.01;
  for (const [freq, offset, dur, peak] of seq) note(freq, t0 + offset, dur, peak, type);
}

/** Accepted page — "turn the page or bring the next document." The loudest cue in the app:
    it plays on a phone lying on a table, sometimes a room away from the person who set it up,
    and it is the only signal that the page is safely on disk. */
export function cuePage() {
  play([
    [880.0, 0.0, 0.13, 0.46],
    [1174.7, 0.095, 0.19, 0.40],
    [1760.0, 0.25, 0.10, 0.16],
  ]);
}

/** New document minted — a slightly longer, brighter shape so it is distinguishable. */
export function cueDoc() {
  play([
    [659.3, 0.0, 0.11, 0.34],
    [880.0, 0.085, 0.11, 0.34],
    [1318.5, 0.17, 0.16, 0.30],
  ]);
}

/** Quality nudge — low, short, clearly "not yet". */
export function cueNudge() {
  play([[220.0, 0.0, 0.11, 0.12]], 'triangle');
}

/** Repeat page — two falling low tones: "seen it, next one". */
export function cueDuplicate() {
  play([
    [523.3, 0.0, 0.09, 0.12],
    [392.0, 0.085, 0.12, 0.11],
  ], 'triangle');
}

/** Session ended — a calm downward pair. */
export function cueEnd() {
  play([
    [784.0, 0.0, 0.11, 0.13],
    [523.3, 0.1, 0.18, 0.12],
  ]);
}

/** Wiring helper for a mute button. */
export function initMuteButton(btn) {
  if (!btn) return;
  /* The word goes into its own span where the button has one, so a keyboard hint beside it
     survives the repaint. */
  const label = btn.querySelector('[data-mute-label]') || btn;
  const paint = () => {
    label.textContent = muted ? 'Sound off' : 'Sound on';
    btn.setAttribute('aria-pressed', muted ? 'false' : 'true');
  };
  paint();
  btn.addEventListener('click', () => {
    const nowMuted = toggleMuted();
    paint();
    if (!nowMuted) { unlockAudio(); cuePage(); }
  });
}
