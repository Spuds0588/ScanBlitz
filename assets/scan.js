/* ScanBlitz — scan.js
   The volunteer's phone. Capture is hands-free: the gate watches the frame, captures when
   it is sharp and still, chimes "turn the page", and the page is on disk at the host a
   moment later. Nothing is ever lost: every frame lands in IndexedDB first. */

import {
  Logger, wireDrawer, applyStoredTheme, copyLogs, loadPeerJS, peerIdFor, sendBuffer,
  STUN_ONLY, openDB, idbPut, idbAll, idbDelete, toast, uid,
} from './core.js';
import { Gate, guidance } from './gate.js';
import { unlockAudio, cuePage, cueDoc, cueEnd, initMuteButton, isMuted } from './sound.js';

const $ = (s) => document.querySelector(s);
const log = new Logger('SCAN');

const DB_NAME = 'scanblitz-phone';
const DB_VER = 1;
const MAX_LONG_EDGE = 2400;   // plenty for OCR, half the bytes of a 48 MP frame
const JPEG_Q = 0.86;
const GATE_MS = 200;          // ~5 fps: the battery budget from AGENTS.md

const S = {
  code: null,
  peer: null,
  conn: null,
  stationId: null,
  name: null,
  collectionTitle: '',
  nextEventUrl: '',
  docId: null,
  seq: 0,
  docsStarted: 0,
  pagesCaptured: 0,
  collecting: false,
  sending: false,
  flushing: false,
  gate: null,
  loop: null,
  wakeLock: null,
  db: null,
  acks: new Map(),      // pageId -> { resolve, reject, timer }
  lastHint: '',
  hintTone: '',
};

/* ------------------------------------------------------------------ *
 * boot
 * ------------------------------------------------------------------ */
applyStoredTheme();
initMuteButton($('#mute'));
log.attach($('#drawer-body'));
wireDrawer({
  toggle: $('#logs-btn'),
  drawer: $('#drawer'),
  body: $('#drawer-body'),
  copyBtn: $('#copy-logs'),
  closeBtn: $('#drawer-close'),
});
$('#copy-logs').addEventListener('click', (e) => copyLogs(e.currentTarget));

boot().catch((e) => {
  log.error('boot failed', e);
  fatal('ScanBlitz could not start on this phone.');
});

async function boot() {
  S.db = await openDB(DB_NAME, DB_VER, (db) => {
    if (!db.objectStoreNames.contains('queue')) db.createObjectStore('queue', { keyPath: 'pageId' });
    if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
  });

  wireUi();

  if (!window.isSecureContext) {
    fatal('This page must be opened over HTTPS (or localhost) for the camera to work.');
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    fatal('This browser cannot open the camera. Try Safari on iOS or Chrome on Android.');
    return;
  }

  const hostParam = new URL(location.href).searchParams.get('host');
  if (!hostParam) {
    $('#code-form').hidden = false;
    $('#steps').hidden = true;
    $('#start-note').textContent = 'Ask the host laptop for the session code.';
    $('#start-code').textContent = 'not set';
    return;
  }

  await connect(hostParam);

  const queued = await idbAll(S.db, 'queue');
  if (queued.length) log.info('queue has', queued.length, 'unsent page(s) from a previous visit');
}

function wireUi() {
  $('#code-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = ($('#code-input').value || '').trim().toUpperCase();
    if (v.length < 4) { toast('Enter the 6-character code'); return; }
    $('#code-form').hidden = true;
    $('#start-note').textContent = 'Connecting…';
    await connect(v).catch((err) => {
      log.error('join failed', err);
      fatal('Could not reach that session. Check the code and the Wi-Fi.');
    });
  });

  $('#start-btn').addEventListener('click', () => {
    startScanning().catch((e) => {
      log.error('start failed', e);
      toast(e && e.message ? e.message : 'Camera could not start.');
    });
  });

  $('#new-doc').addEventListener('click', newDocument);
  $('#capture').addEventListener('click', () => capture('manual'));
  $('#finish-btn').addEventListener('click', finish);
  $('#done-close').addEventListener('click', () => $('#done-dialog').close());
  $('#share-btn').addEventListener('click', shareImpact);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      keepAwake();
      const v = $('#cam');
      if (v && v.srcObject) v.play().catch(() => {});
    } else if (S.wakeLock) {
      try { S.wakeLock.release(); } catch { /* already released */ }
      S.wakeLock = null;
    }
  });
}

function fatal(msg) {
  const el = $('#start-error');
  el.hidden = false;
  el.textContent = msg;
  $('#start-btn').disabled = true;
  $('#start-note').textContent = '';
}

/* ------------------------------------------------------------------ *
 * connection
 * ------------------------------------------------------------------ */
async function connect(hostCode) {
  S.code = String(hostCode).toUpperCase();
  $('#start-code').textContent = S.code;
  $('#start-note').textContent = 'Connecting to the host…';

  const Peer = await loadPeerJS();
  const peer = new Peer(undefined, { debug: 0, config: { iceServers: STUN_ONLY } });
  S.peer = peer;

  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the signalling server did not answer')), 15000);
    peer.once('open', () => { clearTimeout(t); resolve(); });
    peer.once('error', (e) => { clearTimeout(t); reject(e || new Error('signalling error')); });
  });
  log.ok('peer open');

  const conn = peer.connect(peerIdFor(S.code), { reliable: true, serialization: 'binary' });
  S.conn = conn;
  setConn('warn', 'Connecting');

  conn.on('open', () => {
    log.ok('channel to host open');
    setConn('ok', 'Connected');
    const resume = S.docId || null;
    conn.send({ t: 'hello', role: 'phone', name: null, resumeDocId: resume });
    flushQueue();
  });

  conn.on('data', onHostMessage);

  conn.on('close', () => {
    setConn('err', 'Disconnected');
    log.warn('channel to host closed');
    $('#start-note').textContent = 'Lost the host. Pages are kept on this phone.';
  });

  conn.on('error', (e) => log.error('channel error', e && e.message ? e.message : e));

  peer.on('disconnected', () => {
    log.warn('signalling dropped, retrying');
    setConn('warn', 'Reconnecting');
    try { peer.reconnect(); } catch { /* gone */ }
  });

  peer.on('error', (e) => {
    log.error('peer error', e && e.type ? e.type : e);
    if (e && e.type === 'peer-unavailable') {
      fatal('That session is not open. Check the code with the host.');
    }
  });
}

function onHostMessage(data) {
  if (!data || typeof data !== 'object' || data instanceof ArrayBuffer) return;

  switch (data.t) {
    case 'welcome': {
      S.stationId = data.stationId;
      S.name = data.name;
      S.docId = data.docId || S.docId;
      S.seq = 0;
      S.collectionTitle = data.collectionTitle || '';
      S.nextEventUrl = data.nextEventUrl || '';
      paintMeta();
      setConn('ok', 'Connected');
      $('#start-btn').disabled = false;
      $('#start-note').textContent = `You are ${S.name}. The host is ready.`;
      log.ok('welcomed as', S.name, 'doc', S.docId);
      flushQueue();
      break;
    }

    case 'doc': {
      S.docId = data.docId;
      S.seq = 0;
      S.docsStarted += 1;
      paintMeta();
      setHint(`New document ${data.docId}. Place the first page.`, 'ok');
      log.info('new document', data.docId);
      break;
    }

    case 'ack': {
      const w = S.acks.get(data.pageId);
      if (w) {
        clearTimeout(w.timer);
        S.acks.delete(data.pageId);
        w.resolve(data);
      } else {
        log.debug('ack for unknown page', data.pageId);
      }
      break;
    }

    case 'nack': {
      const w = S.acks.get(data.pageId);
      if (w) {
        clearTimeout(w.timer);
        S.acks.delete(data.pageId);
        w.reject(new Error(data.reason || 'host rejected the page'));
      }
      break;
    }

    case 'pong':
      break;

    default:
      log.debug('unhandled host message', data.t);
  }
}

function waitAck(pageId, ms = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      S.acks.delete(pageId);
      reject(new Error('timed out waiting for the host to save it'));
    }, ms);
    S.acks.set(pageId, { resolve, reject, timer });
  });
}

/* ------------------------------------------------------------------ *
 * start scanning
 * ------------------------------------------------------------------ */
async function startScanning() {
  unlockAudio();             // must happen inside this tap for iOS

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: 'environment' },
      width: { ideal: 2560 },
      height: { ideal: 1440 },
    },
  });

  const v = $('#cam');
  v.srcObject = stream;
  await v.play().catch(() => {});

  const track = stream.getVideoTracks()[0];
  if (track) {
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    const adv = [];
    if (caps.focusMode && caps.focusMode.includes('continuous')) adv.push({ focusMode: 'continuous' });
    if (caps.exposureMode && caps.exposureMode.includes('continuous')) adv.push({ exposureMode: 'continuous' });
    if (adv.length) await track.applyConstraints({ advanced: adv }).catch(() => {});
    log.info('camera', track.getSettings ? JSON.stringify(track.getSettings()) : 'started');
  }

  S.gate = new Gate(v);
  S.collecting = true;

  $('#start').hidden = true;
  $('#app').hidden = false;

  keepAwake();
  paintMeta();
  setHint('Hold the page still — it will capture on its own', '');
  startLoop();
  log.ok('scanning started');

  flushQueue();
}

function startLoop() {
  if (S.loop) return;
  S.loop = setInterval(tick, GATE_MS);
}

function stopLoop() {
  clearInterval(S.loop);
  S.loop = null;
}

/* ------------------------------------------------------------------ *
 * the gate loop
 * ------------------------------------------------------------------ */
function tick() {
  if (!S.collecting || !S.gate) return;
  if (document.visibilityState !== 'visible') return;
  if (S.sending) return;

  const s = S.gate.sample();
  if (!s) return;

  $('#guide').classList.toggle('guide--ok', !!s.ok);

  if (!S.gate.armed) {
    const rearmed = S.gate.updateArm();
    if (rearmed) setHint('Ready — hold the page steady', '');
    else setHint('Turn the page, or tap New document', '');
    return;
  }

  if (S.gate.shouldCapture()) {
    capture('auto');
    return;
  }
  setHint(guidance(s), s.ok ? 'ok' : '');
}

function setHint(text, tone = '') {
  if (text === S.lastHint && tone === S.hintTone) return;
  S.lastHint = text;
  S.hintTone = tone;
  const el = $('#hint');
  el.textContent = text;
  el.dataset.tone = tone;
}

function setConn(kind, text) {
  const chip = $('#conn-chip');
  chip.className = `chip chip--${kind}`;
  $('#conn-text').textContent = text;
}

/* ------------------------------------------------------------------ *
 * capture
 * ------------------------------------------------------------------ */
async function grabJpeg() {
  const v = $('#cam');
  const vw = v.videoWidth;
  const vh = v.videoHeight;
  if (!vw || !vh) return null;

  const scale = Math.min(1, MAX_LONG_EDGE / Math.max(vw, vh));
  const w = Math.round(vw * scale);
  const h = Math.round(vh * scale);

  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { alpha: false, willReadFrequently: false });
  ctx.drawImage(v, 0, 0, w, h);

  return await new Promise((res) => c.toBlob((b) => res(b), 'image/jpeg', JPEG_Q));
}

async function capture(source) {
  if (!S.collecting || S.sending) return;
  if (!S.docId) {
    setHint('Waiting for the host to open a document…', 'warn');
    return;
  }
  S.sending = true;

  try {
    const blob = await grabJpeg();
    if (!blob) throw new Error('no camera frame yet');

    const s = S.gate ? S.gate.last : null;
    if (source === 'auto' && s && !s.ok) {
      log.debug('gate said no', s.reasons.join(','));
      return;
    }

    S.seq += 1;
    const rec = {
      pageId: uid(6),
      docId: S.docId,
      seq: S.seq,
      capturedAt: new Date().toISOString(),
      quality: s ? { sharp: Math.round(s.sharp), bright: Math.round(s.bright), glare: +s.glareRatio.toFixed(3) } : null,
      blob,
      attempts: 0,
    };

    // Durable on this phone before anything else happens. This is the whole promise.
    await idbPut(S.db, 'queue', rec);

    if (S.gate) S.gate.disarm();
    S.pagesCaptured += 1;
    paintMeta();
    flash();

    /* The cue: "captured — turn the page." Fires the instant the page is safely stored. */
    cuePage();
    vibrate(55);
    setHint(`Page ${rec.seq} saved. Turn the page.`, 'ok');

    log.ok('captured page', rec.docId, rec.seq, blob.size, 'bytes');

    if (source === 'manual' && s && !s.ok) {
      log.info('manual capture overrode gate', s.reasons.join(','));
    }

    updatePendingChip();
    flushQueue();
  } catch (e) {
    log.error('capture failed', e);
    setHint('Capture failed — try again', 'err');
  } finally {
    S.sending = false;
  }
}

function flash() {
  const f = $('#flash');
  f.dataset.on = '1';
  setTimeout(() => { f.dataset.on = '0'; }, 260);
}

function vibrate(ms) {
  try { if (navigator.vibrate) navigator.vibrate(ms); } catch { /* unsupported */ }
}

/* ------------------------------------------------------------------ *
 * upload queue
 * ------------------------------------------------------------------ */
async function flushQueue() {
  if (S.flushing) return;
  if (!S.conn || !S.conn.open) return;
  S.flushing = true;

  try {
    const items = await idbAll(S.db, 'queue');
    items.sort((a, b) => String(a.capturedAt).localeCompare(String(b.capturedAt)));

    for (const it of items) {
      if (!S.conn || !S.conn.open) break;
      try {
        const buf = await it.blob.arrayBuffer();
        await sendBuffer(S.conn, buf, {
          id: it.pageId,
          kind: 'page',
          docId: it.docId,
          seq: it.seq,
          capturedAt: it.capturedAt,
          quality: it.quality,
        });
        await waitAck(it.pageId, 30000);
        await idbDelete(S.db, 'queue', it.pageId);
        setConn('ok', 'Connected');
        log.ok('page acknowledged by host', it.pageId);
      } catch (e) {
        log.warn('upload failed, page stays queued', it.pageId, e && e.message ? e.message : e);
        setConn('warn', 'Saved on phone');
        break;  // stop; retried on the next interval so we never spin
      }
      updatePendingChip();
    }
  } finally {
    S.flushing = false;
    updatePendingChip();
  }
}

async function updatePendingChip() {
  try {
    const items = await idbAll(S.db, 'queue');
    const n = items.length;
    if (n > 0) {
      setConn('warn', `${n} waiting`);
      if (S.conn && S.conn.open) S.conn.send({ t: 'queue', pending: n });
    } else if (S.conn && S.conn.open) {
      setConn('ok', 'Connected');
    }
  } catch { /* ignore */ }
}

/* ------------------------------------------------------------------ *
 * new document
 * ------------------------------------------------------------------ */
function newDocument() {
  if (!S.conn || !S.conn.open) {
    setHint('Not connected — the page count keeps going on this phone', 'err');
    return;
  }
  cueDoc();
  vibrate(30);
  S.conn.send({ t: 'new-doc' });
  setHint('Starting a new document…', '');
}

/* ------------------------------------------------------------------ *
 * paint
 * ------------------------------------------------------------------ */
function paintMeta() {
  $('#doc-id').textContent = S.docId || '—';
  const n = S.pagesCaptured;
  $('#page-pill').textContent = `${n} page${n === 1 ? '' : 's'}`;
}

/* ------------------------------------------------------------------ *
 * finish
 * ------------------------------------------------------------------ */
async function finish() {
  let pending = 0;
  try { pending = (await idbAll(S.db, 'queue')).length; } catch { /* ignore */ }

  cueEnd();
  stopLoop();
  S.collecting = false;

  if (S.wakeLock) {
    try { S.wakeLock.release(); } catch { /* already released */ }
    S.wakeLock = null;
  }

  const stream = $('#cam').srcObject;
  if (stream) stream.getTracks().forEach((t) => t.stop());

  try { if (S.conn && S.conn.open) S.conn.send({ t: 'bye' }); } catch { /* host gone */ }

  const pages = S.pagesCaptured;
  $('#done-h').textContent = pages
    ? `${pages} page${pages === 1 ? '' : 's'} captured`
    : 'Session finished';

  $('#done-body').innerHTML = `
    <div class="statgrid">
      <div class="stat"><span class="stat__v num">${pages}</span><span class="stat__l">Pages</span></div>
      <div class="stat"><span class="stat__v num">${Math.max(1, S.docsStarted + (pages ? 1 : 0))}</span><span class="stat__l">Documents</span></div>
    </div>
    ${pending
      ? `<p class="small" style="margin-top:14px;color:var(--warn)">
           ${pending} page${pending === 1 ? ' is' : 's are'} still waiting to reach the host laptop. They are safe on this
           phone — reopen this page on the same Wi-Fi and they will finish uploading.
         </p>`
      : `<p class="small muted" style="margin-top:14px">Everything reached the host. It is safe to close this tab.</p>`}
    ${S.nextEventUrl ? `<p class="small" style="margin-top:14px"><a href="${S.nextEventUrl}" rel="noopener">Next scan day →</a></p>` : ''}
  `;

  $('#done-dialog').showModal();
  log.ok('session finished', pages, 'pages,', pending, 'pending');
}

async function shareImpact() {
  const pages = S.pagesCaptured;
  const text = `I just digitized ${pages} historical page${pages === 1 ? '' : 's'} with ScanBlitz!`;
  const url = S.nextEventUrl || location.origin;
  try {
    if (navigator.share) { await navigator.share({ title: 'ScanBlitz', text, url }); return; }
    await navigator.clipboard.writeText(`${text} ${url}`);
    toast('Copied — paste it anywhere');
  } catch (e) {
    if (e && e.name === 'AbortError') return;
    toast(text, 5000);
  }
}

/* ------------------------------------------------------------------ *
 * wake lock
 * ------------------------------------------------------------------ */
async function keepAwake() {
  if (!('wakeLock' in navigator)) {
    log.warn('Screen Wake Lock unavailable; the open camera preview keeps most devices on');
    return;
  }
  try {
    S.wakeLock = await navigator.wakeLock.request('screen');
    S.wakeLock.addEventListener('release', () => { S.wakeLock = null; });
    log.info('wake lock held');
  } catch (e) {
    log.warn('wake lock refused', e && e.message ? e.message : e);
  }
}

/* retry the queue periodically while the tab is alive */
setInterval(() => {
  if (document.visibilityState === 'visible' && S.conn && S.conn.open) flushQueue();
}, 8000);

/* handles for the headed test harness */
window.__SB = { S, log };
