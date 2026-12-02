/* ScanBlitz — wake.js
   Keep the screen on while a tab is doing work for the party.

   What this can and cannot do, per the Screen Wake Lock spec, because the difference matters:

     - `screen` keeps the display from dimming or locking **while the document is visible**. It is
       released the moment the page is hidden, minimised or switched away from, and it does not come
       back on its own — so this module re-acquires it on `visibilitychange`.
     - There is **no web API that keeps the machine itself awake with the screen off.** A `system`
       wake lock type existed in an early draft and was removed from the specification; nobody
       implements it. So when somebody closes a laptop lid, the browser stops — which is exactly why
       every page of this app writes to disk before it acks and why the session can resume.

   No silent looping video, no silent audio, no hidden tab tricks: a muted `<video>` burns GPU and
   battery to simulate a signal the platform already offers properly, and it cannot touch the OS sleep
   timer anyway (§4 bans decoration that exists to keep a browser awake).

   Browsers without the API, or a device in power-save, get a warning in the log and normal service
   otherwise: the work does not depend on the screen being on. */

/**
 * @param {object|null} log a Logger (anything with info/warn)
 * @returns {{start:Function, stop:Function, held:Function, visible:Function}}
 */
export function holdAwake(log) {
  const state = { want: false, sentinel: null, onVis: null };

  async function acquire() {
    if (!state.want || state.sentinel) return;
    if (!('wakeLock' in navigator) || !navigator.wakeLock) return;
    /* A hidden document can neither hold nor request a screen wake lock; asking anyway throws
       NotAllowedError and fills the log with noise. */
    if (document.visibilityState !== 'visible') return;
    try {
      const sentinel = await navigator.wakeLock.request('screen');
      state.sentinel = sentinel;
      sentinel.addEventListener('release', () => {
        if (state.sentinel === sentinel) state.sentinel = null;
      });
      log && log.info('screen wake lock held');
    } catch (e) {
      log && log.warn('wake lock refused', e && e.message ? e.message : e);
    }
  }

  return {
    start() {
      if (state.want) return;
      state.want = true;
      acquire();
      state.onVis = () => {
        if (state.want && document.visibilityState === 'visible') acquire();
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
    },
    held: () => !!state.sentinel,
    visible: () => document.visibilityState === 'visible',
  };
}
