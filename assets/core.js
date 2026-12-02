/* ScanBlitz — core.js
   Shared plumbing: theme, logger/debug drawer, ids, chunked DataChannel transfer, PeerJS setup.
   Zero dependencies. Everything here is used by at least two pages. */

export const LOG_PREFIX = '[SCANBLITZ]';

/* Confusable characters removed (no 0/O, 1/I/L, U/V). 32 symbols. */
export const CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const CODE_LEN = 6;

export const CHUNK = 32 * 1024;      // 32 KB — safe on iOS Safari SCTP
export const MAX_BUFFERED = 262144;  // 256 KB backpressure ceiling

export const STUN_ONLY = [{ urls: 'stun:stun.l.google.com:19302' }];

/* The organizer's short link: bit.ly/scanningparty → https://spuds0588.github.io/ScanBlitz/ .
   It is displayed only on the deployed origin, because a typed short link always resolves to the
   live site — on localhost it would send a tester to the live site carrying a local party's code.
   `?short=1` forces it, which is how the sign is checked without a deploy. A short link plus
   `#CODE` works because a redirect without its own fragment inherits the original one (AGENTS §11). */
export const SHORT_LINK = 'bit.ly/scanningparty';

/** `bit.ly/scanningparty` when a typed link makes sense here, otherwise null. */
export function shortLinkBase() {
  const forced = new URL(location.href).searchParams.get('short') === '1';
  if (forced || /(^|\.)github\.io$/.test(location.hostname)) return SHORT_LINK;
  return null;
}

/* The four jobs, one page each (AGENTS §15). The link a device opens decides which job it can do,
   and every link carries the session code. */
export const ROLE_PAGES = {
  scan: 'scan.html', check: 'check.html', upload: 'bulk.html', lend: 'lend.html',
};

/**
 * A job's join link, as the organizer types or texts it: `bit.ly/scanningparty` scans, and
 * `bit.ly/scanningparty/#check` (or `#upload`, `#lend`) reaches the other jobs.
 *
 * **The code is not in the link** (owner, 2026-12-02): the short link and the six characters are
 * two separate things on the sign, and a person who cannot scan the QR types the link, lands on
 * `index.html`, and enters the code there. Appending `#CODE` put the code twice on one sign and
 * made the link something nobody can read aloud.
 *
 * Locally there is no short link (it always resolves to production), so this returns the plain
 * page with the code already in it — a copied link in development has to land somewhere useful.
 */
export function roleLink(role, code) {
  const short = shortLinkBase();
  if (short) return role === 'scan' ? short : `${short}/#${role}`;
  const u = new URL(ROLE_PAGES[role] || ROLE_PAGES.scan, location.href);
  if (code) u.searchParams.set('host', code);
  return u.toString();
}

/* ------------------------------------------------------------------ *
 * ids
 * ------------------------------------------------------------------ */
export function randomCode(len = CODE_LEN) {
  const a = CODE_ALPHABET;
  const bytes = new Uint8Array(len);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < len; i++) out += a[bytes[i] % a.length];
  return out;
}

export function uid(n = 8) {
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function peerIdFor(code) {
  return `sb-${code}`;
}

export function codeFromPeerId(id) {
  return String(id || '').replace(/^sb-/, '');
}

/* Host-assigned, zero-typing volunteer name. Adjective + animal + 2 digits. */
const ADJ = ['Swift', 'Quiet', 'Bright', 'Steady', 'Amber', 'Clever', 'Bold', 'Kind',
  'Warm', 'Sharp', 'Calm', 'Lucky', 'Noble', 'Rapid', 'True', 'Grand'];
const ANIMAL = ['Owl', 'Fox', 'Heron', 'Otter', 'Finch', 'Lynx', 'Crane', 'Badger',
  'Wren', 'Hare', 'Ibis', 'Marten', 'Plover', 'Stork', 'Vole', 'Gecko'];

export function volunteerName(seed) {
  const b = new Uint8Array(2);
  if (seed != null) { b[0] = seed & 255; b[1] = (seed >> 8) & 255; }
  else crypto.getRandomValues(b);
  const n = String(1 + (b[1] % 40)).padStart(2, '0');
  return `${ADJ[b[0] % ADJ.length]}-${ANIMAL[(b[0] >> 3) % ANIMAL.length]}-${n}`;
}

export function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/* ------------------------------------------------------------------ *
 * theme — automatic dark mode + manual override, remembered
 * ------------------------------------------------------------------ */
const THEME_KEY = 'sb.theme';

export function applyStoredTheme() {
  let v = null;
  try { v = localStorage.getItem(THEME_KEY); } catch { /* private mode */ }
  if (v === 'light' || v === 'dark') document.documentElement.dataset.theme = v;
}

/** Cycles auto -> light -> dark -> auto. Returns the new mode label. */
/* The control is a quiet icon in the header corner: sun, moon, or a half-filled
   circle for "follow the system". The 56px hit area from .btn stays, so it is
   still easy to tap; only the paint is subtle. */
const THEME_ICON = {
  auto: '<circle cx="12" cy="12" r="8.2"/><path d="M12 3.8a8.2 8.2 0 0 0 0 16.4z" fill="currentColor" stroke="none"/>',
  light: '<circle cx="12" cy="12" r="4.1"/><path d="M12 2.7v2.1M12 19.2v2.1M4.7 4.7l1.5 1.5M17.8 17.8l1.5 1.5M2.7 12h2.1M19.2 12h2.1M4.7 19.3l1.5-1.5M17.8 6.2l1.5-1.5"/>',
  dark: '<path d="M20 14.5A8.6 8.6 0 0 1 9.5 4a8.6 8.6 0 1 0 10.5 10.5z"/>',
};
const THEME_LABEL = { auto: 'automatic', light: 'light', dark: 'dark' };

function paintThemeButton(btn, mode) {
  btn.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"'
    + ' stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">'
    + THEME_ICON[mode] + '</svg>';
  const label = `Colour scheme: ${THEME_LABEL[mode]}. Tap to change.`;
  btn.setAttribute('aria-label', label);
  btn.title = label;
  btn.dataset.mode = mode;
}

export function cycleTheme(btn) {
  let cur = 'auto';
  try { cur = localStorage.getItem(THEME_KEY) || 'auto'; } catch { /* ignore */ }
  const next = cur === 'auto' ? 'light' : cur === 'light' ? 'dark' : 'auto';
  try {
    if (next === 'auto') localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, next);
  } catch { /* ignore */ }
  if (next === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
  if (btn) paintThemeButton(btn, next);
  return next;
}

export function initThemeButton(btn) {
  if (!btn) return;
  let cur = 'auto';
  try { cur = localStorage.getItem(THEME_KEY) || 'auto'; } catch { /* ignore */ }
  paintThemeButton(btn, cur);
  btn.addEventListener('click', () => cycleTheme(btn));
}

/* ------------------------------------------------------------------ *
 * logger — console + on-screen drawer, never both missing
 * ------------------------------------------------------------------ */
const LOG_CAP = 500;

export class Logger {
  constructor(module) {
    this.module = module;
    this.lines = [];
    this.el = null;
    this.enabled = true;
    window.__SB_LOGS = window.__SB_LOGS || [];
  }

  attach(root) {
    this.el = root;
    this.lines.forEach((l) => this._paint(l));
    return this;
  }

  _paint(line) {
    if (!this.el) return;
    const d = document.createElement('div');
    d.className = line.level === 'error' ? 'log--error'
      : line.level === 'warn' ? 'log--warn'
        : line.level === 'ok' ? 'log--ok' : '';
    d.textContent = `${line.t} ${line.text}`;
    this.el.appendChild(d);
    this.el.scrollTop = this.el.scrollHeight;
  }

  /** level: 'debug' | 'info' | 'ok' | 'warn' | 'error' */
  write(level, ...parts) {
    if (!this.enabled) return;
    const text = parts.map((p) => {
      if (p instanceof Error) return `${p.name}: ${p.message}`;
      if (typeof p === 'object' && p !== null) {
        try { return JSON.stringify(p); } catch { return String(p); }
      }
      return String(p);
    }).join(' ');

    const t = new Date().toISOString().slice(11, 23);
    const line = { t, level, text: `${LOG_PREFIX}[${this.module}] ${text}` };
    this.lines.push(line);
    if (this.lines.length > LOG_CAP) this.lines.shift();
    window.__SB_LOGS.push(line);

    const fn = level === 'error' ? console.error
      : level === 'warn' ? console.warn
        : level === 'ok' ? console.log : console.log;
    fn.call(console, line.text);
    this._paint(line);
    return this;
  }

  debug(...a) { return this.write('debug', ...a); }
  info(...a) { return this.write('info', ...a); }
  ok(...a) { return this.write('ok', ...a); }
  warn(...a) { return this.write('warn', ...a); }
  error(...a) { return this.write('error', ...a); }

  dump() {
    return this.lines.map((l) => `${l.t} ${l.text}`).join('\n');
  }
}

export function allLogs() {
  return (window.__SB_LOGS || []).map((l) => `${l.t} ${l.text}`).join('\n');
}

export async function copyLogs(btn) {
  const text = allLogs();
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } catch { /* last resort */ }
    ta.remove();
  }
  if (btn) {
    const old = btn.textContent;
    btn.textContent = 'Copied';
    setTimeout(() => { btn.textContent = old; }, 1400);
  }
}

/* ------------------------------------------------------------------ *
 * debug drawer wiring
 * ------------------------------------------------------------------ */
export function wireDrawer({ toggle, drawer, body, copyBtn, closeBtn }) {
  const set = (open) => {
    drawer.dataset.open = open ? '1' : '0';
    if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  };
  if (toggle) toggle.addEventListener('click', () => set(drawer.dataset.open !== '1'));
  if (closeBtn) closeBtn.addEventListener('click', () => set(false));
  if (copyBtn) copyBtn.addEventListener('click', () => copyLogs(copyBtn));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drawer.dataset.open === '1') set(false);
  });
  return { open: () => set(true), close: () => set(false) };
}

/* ------------------------------------------------------------------ *
 * chunked transfer (phone -> host, host -> worker)
 * ------------------------------------------------------------------ */
/**
 * Sends `buf` (ArrayBuffer) as 32 KB slices, framed by bin-begin / bin-end so the
 * receiver knows exactly how many bytes to expect.
 * meta is merged into both frames and must contain `id` (the transfer id).
 */
export async function sendBuffer(conn, buf, meta = {}, onProgress = null, isCancelled = () => false) {
  const total = buf.byteLength;
  conn.send({ t: 'bin-begin', id: meta.id, bytes: total, ...meta });

  const dc = conn.dataChannel;
  for (let off = 0; off < total; off += CHUNK) {
    if (isCancelled()) throw new Error('transfer cancelled');
    let guard = 0;
    while (dc && dc.bufferedAmount > MAX_BUFFERED) {
      await sleep(20);
      if (++guard > 1500) throw new Error('transfer stalled: bufferedAmount never drained');
    }
    const end = Math.min(off + CHUNK, total);
    // Send a Uint8Array VIEW, not an ArrayBuffer: PeerJS's BinaryPack keeps typed
    // arrays intact but re-serialises a bare ArrayBuffer into a plain object, which
    // silently truncates the transfer at the far end.
    conn.send(new Uint8Array(buf, off, end - off));
    if (onProgress) onProgress(end / total);
    // Yield so the encoder and the UI can breathe on a phone.
    if ((off / CHUNK) % 8 === 7) await sleep(0);
  }

  conn.send({ t: 'bin-end', id: meta.id, bytes: total, ...meta });
}

/** True for a control frame (has a string `t`), false for anything binary-ish. */
export function isControlFrame(data) {
  return !!data && typeof data === 'object' && typeof data.t === 'string'
    && !(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)
    && !(typeof Blob !== 'undefined' && data instanceof Blob);
}

/**
 * Receiver side. PeerJS may hand binary data over as ArrayBuffer, Uint8Array, Blob or a
 * BinaryPack `{type:'Buffer', data:[…]}` envelope, so every shape is normalised here.
 * Chunks are ingested through one promise chain, which preserves ordering when a Blob
 * has to be read asynchronously.
 */
export class BufferSink {
  constructor(log = null) {
    this.log = log;
    this.pending = new Map();
    this.activeId = null;
    this._chain = Promise.resolve();
    this._probed = false;
  }

  /**
   * Push a received message. `done(meta, arrayBuffer)` fires once a transfer completes.
   * Returns the internal chain so callers can await quiescence if they need to.
   */
  push(data, done) {
    this._chain = this._chain.then(() => this._accept(data, done)).catch((e) => {
      if (this.log) this.log.warn('buffer sink error', e && e.message ? e.message : e);
    });
    return this._chain;
  }

  async _accept(data, done) {
    if (isControlFrame(data)) {
      if (data.t === 'bin-begin') {
        this.pending.set(data.id, { meta: data, bytes: data.bytes, parts: [], got: 0 });
        this.activeId = data.id;
        if (this.log) this.log.debug('transfer start', data.id, data.bytes, 'bytes');
        return;
      }
      if (data.t === 'bin-end') {
        const s = this.pending.get(data.id);
        if (!s) { if (this.log) this.log.warn('bin-end for unknown transfer', data.id); return; }
        this.pending.delete(data.id);
        if (this.activeId === data.id) this.activeId = null;

        const out = new Uint8Array(s.got);
        let off = 0;
        for (const p of s.parts) { out.set(p, off); off += p.byteLength; }
        if (s.got !== s.bytes && this.log) {
          this.log.warn('transfer size mismatch', data.id, s.got, '!=', s.bytes);
        }
        if (typeof done === 'function') done(s.meta, out.buffer);
      }
      return;
    }

    const u8 = await this._bytes(data);
    if (!u8) {
      if (this.log) this.log.warn('unreadable binary frame', Object.prototype.toString.call(data));
      return;
    }

    if (!this._probed) {
      this._probed = true;
      if (this.log) {
        this.log.debug('binary chunk shape',
          Object.prototype.toString.call(data),
          (data && data.constructor && data.constructor.name) || typeof data);
      }
    }

    const s = this.activeId ? this.pending.get(this.activeId) : null;
    if (!s) {
      if (this.log) this.log.warn('binary chunk with no open transfer');
      return;
    }
    if (s.got >= s.bytes) {
      if (this.log) this.log.warn('extra chunk ignored', s.meta.id, s.got, s.bytes);
      return;
    }
    s.parts.push(u8);
    s.got += u8.byteLength;
  }

  async _bytes(data) {
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (ArrayBuffer.isView(data)) return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    if (typeof Blob !== 'undefined' && data instanceof Blob) return new Uint8Array(await data.arrayBuffer());
    if (data && data.type === 'Buffer' && Array.isArray(data.data)) return new Uint8Array(data.data);
    if (data && data.data && typeof data.data === 'object') return this._bytes(data.data);
    return null;
  }

  cancel(id) { this.pending.delete(id); if (this.activeId === id) this.activeId = null; }
  depth() { return this.pending.size; }
}

/* ------------------------------------------------------------------ *
 * peerjs loader (CDN, cached promise)
 * ------------------------------------------------------------------ */
const PEER_CDN = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.5/dist/peerjs.min.js';
let peerLib = null;

export async function loadPeerJS() {
  if (window.Peer) return window.Peer;
  if (peerLib) return peerLib;
  peerLib = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = PEER_CDN;
    s.async = true;
    s.onload = () => (window.Peer ? resolve(window.Peer) : reject(new Error('PeerJS loaded but window.Peer missing')));
    s.onerror = () => reject(new Error('Failed to load PeerJS from CDN'));
    document.head.appendChild(s);
  });
  return peerLib;
}

/**
 * Opens a peer with a stable session id. Retries with fresh codes on
 * 'unavailable-id' so two organizers can never fight over the same room code.
 */
export async function openPeer({ code, log, attempts = 5, holdCode = false }) {
  const Peer = await loadPeerJS();
  for (let i = 0; i < attempts; i++) {
    const id = peerIdFor(code);
    const peer = new Peer(id, {
      debug: 0,
      config: { iceServers: STUN_ONLY },   // Privacy invariant: never add turn:
    });
    const outcome = await new Promise((resolve) => {
      const t = setTimeout(() => resolve({ ok: false, reason: 'timeout' }), 12000);
      peer.once('open', () => { clearTimeout(t); resolve({ ok: true, peer, code }); });
      peer.once('error', (err) => {
        clearTimeout(t);
        resolve({ ok: false, reason: err && err.type ? err.type : 'error', error: err });
      });
    });
    if (outcome.ok) {
      log.ok('peer open as', id);
      return outcome;
    }
    try { peer.destroy(); } catch { /* already gone */ }
    log.warn('peer open failed', id, outcome.reason);
    if (outcome.reason !== 'unavailable-id' && outcome.reason !== 'timeout') break;
    /* A refresh, a crashed tab or a lid closed mid-party leaves the signalling server holding
       this id for a little while. Waiting for it is the whole point of resuming: the same code
       comes back, so every phone that is already retrying finds this laptop again without a
       rescan. Only when the wait runs out does a new code get minted. */
    if (holdCode && outcome.reason === 'unavailable-id' && i < attempts - 1) {
      log.info('code still held by the page before this one; waiting 2.5 s for it', code);
      await new Promise((r) => setTimeout(r, 2500));
      continue;
    }
    code = randomCode();
    log.info('retrying with new code', code);
  }
  throw new Error('Could not open a PeerJS session. Check the network, then reload.');
}

/* ------------------------------------------------------------------ *
 * formats
 * ------------------------------------------------------------------ */
export function fmtBytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function fmtTime(iso) {
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch { return ''; }
}

/**
 * A laptop or desktop: a wide screen and a pointing device, so it is not a hand-held phone.
 * Used both to choose a layout and to decide whether showing a keyboard shortcut makes sense.
 */
export function isLaptop() {
  return window.innerWidth >= 900 && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

/**
 * Bind keyboard shortcuts. `map` is keyed by the character a person presses (`'1'`, `'y'`, `' '`)
 * and each value is a function; returning `false` means "not handled, let the browser have it".
 *
 * Deliberately ignored: modified keys (browser and OS shortcuts keep working), auto-repeat (one
 * press is one action), keys typed into a field, and Space on a focused button — the browser
 * already presses that button, and pressing it twice would capture a page twice.
 */
export function wireShortcuts(map, opts = {}) {
  const allow = opts.allow || (() => true);
  const onKey = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    const t = e.target;
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
    if (e.key === ' ' && t && t.tagName === 'BUTTON') return;
    const run = map[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!run || !allow()) return;
    if (run(e) === false) return;
    e.preventDefault();
  };
  document.addEventListener('keydown', onKey);
  return () => document.removeEventListener('keydown', onKey);
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  ));
}

/* ------------------------------------------------------------------ *
 * IndexedDB — tiny promise wrapper, one store per name
 * ------------------------------------------------------------------ */
export function openDB(name, version, upgrade) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, version);
    req.onupgradeneeded = (e) => upgrade && upgrade(req.result, e.oldVersion);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function idbPut(db, store, value, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite');
    const req = key === undefined ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function idbGet(db, store, key) {
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function idbAll(db, store) {
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export function idbDelete(db, store, key) {
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readwrite').objectStore(store).delete(key);
    req.onsuccess = () => resolve(undefined);
    req.onerror = () => reject(req.error);
  });
}

export function idbClear(db, store) {
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readwrite').objectStore(store).clear();
    req.onsuccess = () => resolve(undefined);
    req.onerror = () => reject(req.error);
  });
}

/* ------------------------------------------------------------------ *
 * toast
 * ------------------------------------------------------------------ */
let toastTimer = null;
export function toast(msg, ms = 2600) {
  let el = document.getElementById('sb-toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'sb-toast';
    el.className = 'toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}
