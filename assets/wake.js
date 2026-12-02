/* ScanBlitz — wake.js
   Keep the machine awake while a tab is doing work for the party.

   Two mechanisms, because the good one is not available everywhere:

   1. **A screen wake lock.** `navigator.wakeLock.request('screen')` stops the display dimming or
      locking *while the document is visible*. The platform releases it the moment the page is
      hidden, so this module re-acquires on `visibilitychange`. There is no wake lock type that keeps
      the machine awake with the screen off — `system` was removed from the spec and nobody
      implements it.

   2. **An inaudible tone, as the fallback.** Where the lock is refused (this Chromium on Linux
      refuses it with `NotAllowedError`), the page plays a continuous 21 kHz sine through WebAudio
      at −26 dBFS. `21 kHz` is above adult hearing and past the top of most laptop speakers; the
      amplitude is loud enough for the browser's audibility monitor, which is what matters, because
      Chromium only exempts a hidden tab from throttling — and only takes a power-save blocker —
      **when the tab is audible**. Silent media earns nothing: the Chrome team's own note says
      "silent audio streams do not grant exemptions".

   The owner's call (2026-12-02): the goal is that it *just works*, not that the person lending
   reconfigures their computer. So the fallback is automatic, it is inaudible, and it lives only
   while the page has work. §4's "no audio files, no `<audio>` tags, no looping" is about sound
   effects; this is a synthetic, silent-by-design, non-repeating oscillator, and it is recorded as
   an explicit exception in AGENTS §18.3.

   Where neither mechanism is available (a browser without WebAudio, or a page nobody has touched
   yet) the page carries a two-line note at the bottom with the OS setting that does work. */

const TONE_HZ = 21000;
const TONE_GAIN = 0.05; /* ≈ −26 dBFS: above Chromium's audibility threshold, far below anything a room hears */

/**
 * @param {object|null} log anything with info/warn
 * @returns {{start:Function, stop:Function, held:Function, toneing:Function}}
 */
export function holdAwake(log) {
  const state = {
    want: false,
    sentinel: null,
    onVis: null,
    ctx: null,
    osc: null,
    gain: null,
    tone: false,
    gate: null,
  };

  function unhookGate() {
    if (!state.gate) return;
    document.removeEventListener('pointerdown', state.gate, true);
    document.removeEventListener('keydown', state.gate, true);
    document.removeEventListener('touchstart', state.gate, true);
    state.gate = null;
  }

  /* An AudioContext created outside a gesture starts *suspended*; the first tap anywhere resumes it.
     That is the only reason this is not a single `resume()` call — the host auto-resumes a session
     on boot, where there is no gesture to be had. */
  function toneOn() {
    if (state.tone) return;
    state.tone = true;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) { log && log.warn('no WebAudio to keep this computer awake'); return; }
      if (!state.ctx) state.ctx = new Ctx();
      const ctx = state.ctx;
      /* A device running at 32 kHz cannot represent 21 kHz; stay 1 kHz under its own ceiling. */
      const hz = Math.min(TONE_HZ, Math.max(1000, ctx.sampleRate / 2 - 1000));
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = hz;
      gain.gain.value = TONE_GAIN;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      state.osc = osc;
      state.gain = gain;
      const running = () => {
        unhookGate();
        log && log.info('keep-awake tone running at', Math.round(hz), 'Hz');
      };
      if (ctx.state === 'running') running();
      else {
        ctx.resume().then(running).catch(() => { /* waits for the gate */ });
        state.gate = () => { ctx.resume().then(running).catch(() => {}); };
        document.addEventListener('pointerdown', state.gate, true);
        document.addEventListener('touchstart', state.gate, true);
        document.addEventListener('keydown', state.gate, true);
      }
    } catch (e) {
      log && log.warn('keep-awake tone failed', e && e.message ? e.message : e);
    }
  }

  function toneOff() {
    state.tone = false;
    unhookGate();
    const osc = state.osc;
    state.osc = null;
    if (state.gain) {
      try { state.gain.gain.setTargetAtTime(0, state.ctx.currentTime, 0.02); } catch { /* gone */ }
      state.gain = null;
    }
    if (osc) {
      try { osc.stop(state.ctx ? state.ctx.currentTime + 0.1 : 0); } catch { /* already stopped */ }
      try { osc.disconnect(); } catch { /* already gone */ }
    }
  }

  async function acquireLock() {
    if (!state.want || state.sentinel) return;
    if (!('wakeLock' in navigator) || !navigator.wakeLock) { toneOn(); return; }
    if (document.visibilityState !== 'visible') { toneOn(); return; }
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      state.sentinel = sentinel;
      sentinel.addEventListener('release', () => {
        if (state.sentinel === sentinel) state.sentinel = null;
      });
      toneOff();
      log && log.info('screen wake lock held');
    } catch (e) {
      /* Refused: the tone is the only lever left, and it is the one that just works. */
      log && log.warn('wake lock refused, tone on', e && e.message ? e.message : e);
      toneOn();
    }
  }

  return {
    start() {
      if (state.want) return;
      state.want = true;
      acquireLock();
      state.onVis = () => {
        if (!state.want) return;
        if (document.visibilityState === 'visible') acquireLock();
      };
      document.addEventListener('visibilitychange', state.onVis);
    },
    stop() {
      state.want = false;
      if (state.onVis) document.removeEventListener('visibilitychange', state.onVis);
      state.onVis = null;
      const sentinel = state.sentinel;
      state.sentinel = null;
      try { if (sentinel) sentinel.release(); } catch { /* already released */ }
      toneOff();
    },
    held: () => !!state.sentinel,
    toneing: () => !!state.tone,
  };
}
