/* ScanBlitz — instance.js
   One tab doing the heavy work per browser.

   A laptop that is hosting holds an archive writer and the text reader; a laptop that is lending
   holds the reader and a picture model (267 or 489 MB). Two tabs of either is not "a bit more
   work": it is
   two copies of every model, two connections, two writers on one folder, and a machine that stops
   answering. Browsers give us exactly the right primitive for this — the Web Locks API — because a
   lock is released when the tab goes away, including when it crashes or is force-closed. There is
   no stale lock to clean up and no heartbeat to maintain.

   The lock is **one per browser, not one per role**: the host's laptop lending its own cycles in a
   second tab is the same processor doing the same work twice. So "host" and "lend" share a lock, and
   the message names which one is already open (via BroadcastChannel, same origin).

   Pages that only read a file or hold a camera (bulk.html, scan.html) are not guarded: they load no
   model, and the host actively invites them to open beside it. */

const LOCK = 'sb-one-worker';
const CHANNEL = 'sb-one-tab';

function supported() {
  return !!(navigator.locks && typeof navigator.locks.request === 'function');
}

/** Take the browser's work lock if it is free. Resolves `{ ok, release }` and never rejects. */
function takeLock() {
  return new Promise((resolve) => {
    if (!supported()) { resolve({ ok: true, release() {} }); return; }
    let release = () => {};
    navigator.locks.request(LOCK, { ifAvailable: true }, (lock) => {
      if (!lock) { resolve({ ok: false }); return undefined; }
      const held = new Promise((r) => { release = r; });
      resolve({ ok: true, release });
      return held;
    }).catch(() => resolve({ ok: false }));
  });
}

/** Ask whatever holds the lock what it is doing. Answers within ~700 ms or not at all. */
function askWho() {
  if (typeof BroadcastChannel === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    let ch;
    try { ch = new BroadcastChannel(CHANNEL); } catch { resolve(null); return; }
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      try { ch.close(); } catch { /* already closed */ }
      resolve(value);
    };
    ch.onmessage = (e) => {
      const d = e.data || {};
      if (d.t === 'here') finish({ role: d.role || '', code: d.code || '' });
    };
    try { ch.postMessage({ t: 'who' }); } catch { finish(null); return; }
    setTimeout(() => finish(null), 700);
  });
}

/**
 * Hold the one-tab lock for this page.
 * @param {{role:'host'|'lend', code?:string}} opts
 * @returns {Promise<{ok:boolean, other:{role:string, code:string}|null, release:Function}>}
 */
export async function holdWork({ role, code = '' } = {}) {
  const own = await takeLock();
  if (!own.ok) {
    const other = await askWho();
    return { ok: false, other, release() {} };
  }

  /* While this tab holds the lock it answers "who" from any tab that was just refused, so the
     message can say *which* page is already open instead of guessing. */
  let ch = null;
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      ch = new BroadcastChannel(CHANNEL);
      ch.onmessage = (e) => {
        if (e.data && e.data.t === 'who') {
          try { ch.postMessage({ t: 'here', role, code }); } catch { /* closed */ }
        }
      };
    } catch { ch = null; }
  }
  return {
    ok: true,
    other: null,
    release() {
      try { if (ch) ch.close(); } catch { /* closed */ }
      own.release();
    },
  };
}

/**
 * The blocking screen a second tab gets. It is deliberately the whole page: this tab must not sit
 * in the background loading anything, and a person needs to know why the page they opened is not
 * working.
 */
export function instanceBusy({ title, body }) {
  const wrap = document.createElement('div');
  wrap.className = 'busy';
  wrap.setAttribute('role', 'alertdialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.innerHTML = '<div class="card busy__card">'
    + '<p class="eyebrow">One tab per computer</p>'
    + '<h1 class="busy__h">' + title + '</h1>'
    + '<p class="muted">' + body + '</p>'
    + '<p class="small dimmer">Nothing is running in this tab: no reader, no model, no connection.'
    + ' Closing the other tab frees this one.</p>'
    + '<div class="row" style="margin-top:16px;gap:8px;flex-wrap:wrap">'
    + '<button class="btn btn--primary" id="busy-retry" type="button">Try again</button>'
    + '</div>'
    + '</div>';
  document.body.appendChild(wrap);
  document.body.style.overflow = 'hidden';
  const btn = wrap.querySelector('#busy-retry');
  if (btn) {
    btn.addEventListener('click', () => location.reload());
    btn.focus();
  }
  return wrap;
}
