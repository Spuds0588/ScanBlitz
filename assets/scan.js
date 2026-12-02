/* ScanBlitz — scan.js
   The volunteer's phone. Capture is hands-free: the gate watches the frame, captures when
   it is sharp and still, chimes "turn the page", and the page is on disk at the host a
   moment later. Nothing is ever lost: every frame lands in IndexedDB first. */

import {
  Logger, wireDrawer, applyStoredTheme, copyLogs, loadPeerJS, peerIdFor, sendBuffer,
  STUN_ONLY, openDB, idbPut, idbAll, idbDelete, toast, uid, isLaptop, wireShortcuts,
} from './core.js';
import { Gate, guidance } from './gate.js';
import { unlockAudio, cuePage, cueDoc, cueEnd, cueDuplicate, initMuteButton, isMuted } from './sound.js';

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
  dupes: 0,             // pages the host recognised as repeats
  collecting: false,
  sending: false,
  flushing: false,
  gate: null,
  loop: null,
  stiller: null,       // ImageCapture, when this browser can take a real still
  torch: false,
  wakeLock: null,
  db: null,
  acks: new Map(),      // pageId -> { resolve, reject, timer }
  lastHint: '',
  hintTone: '',
  /* link state: the phone is the side that dials, so it is also the side that retries */
  connState: 'idle',    // idle | connecting | connected | reconnecting
  everConnected: false,
  attempt: 0,
  reconnectTimer: null,
  heartbeat: null,
  lastPong: 0,
  /* Set when the volunteer leaves from the finish dialog: nothing may dial the host again. */
  left: false,
  /* Which video input is open. A laptop can have two — the lid and a document camera — and a
     volunteer should not have to unplug one to get the other. Empty until the first frame. */
  cameraId: '',
  camSwitching: false,
};

const RECONNECT_MS = [1000, 2000, 4000, 8000, 15000];
const HEARTBEAT_MS = 5000;
const PONG_TIMEOUT_MS = 14000;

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
  wireLaptopUi();

  /* Last visit's name, ready to go: nobody should have to retype it at every party. */
  const nameEl = $('#name-input');
  if (nameEl) nameEl.value = storedName();

  /* The link decides the job. This page scans; `check.html` checks pages; neither offers the
     other, because an organizer who hands out a QR has decided what that device is for. */
  const hostParam = new URL(location.href).searchParams.get('host');

  if (!window.isSecureContext) {
    fatal('This page must be opened over HTTPS (or localhost) for the camera to work.');
    return;
  }
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    fatal('This browser cannot open the camera. Try Safari on iOS or Chrome on Android.');
    return;
  }

  if (!hostParam) {
    $('#code-form').hidden = false;
    $('#steps').hidden = true;
    $('#start-note').textContent = 'Ask the host laptop for the session code.';
    $('#start-code').textContent = 'not set';
    return;
  }

  try {
    await connect(hostParam);
  } catch (e) {
    /* A scanned QR is a promise that a host exists; if the network hiccups on the way in,
       keep looking rather than dumping the volunteer back to a code form. */
    log.warn('first connect failed, will keep trying', e && e.message ? e.message : e);
    setConn('warn', 'Looking for the host…');
    scheduleReconnect('first connect failed');
  }

  const queued = await idbAll(S.db, 'queue');
  if (queued.length) log.info('queue has', queued.length, 'unsent page(s) from a previous visit');
}

function wireUi() {
  /* Saved as soon as it changes, not only on start: a page refreshed mid-party still knows. */
  const nameEl = $('#name-input');
  if (nameEl) {
    nameEl.addEventListener('change', () => {
      S.name = nameField();
      rememberName(S.name);
      sendName();
    });
  }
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
  const light = $('#light-btn');
  if (light) {
    light.addEventListener('click', async () => {
      const on = await setTorch(!S.torch);
      if (!on) return;
      try { localStorage.setItem(TORCH_KEY, S.torch ? '1' : '0'); } catch { /* private mode */ }
    });
  }
  $('#finish-btn').addEventListener('click', finish);
  $('#done-close').addEventListener('click', finishAndLeave);
  $('#share-btn').addEventListener('click', shareImpact);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      keepAwake();
      const v = $('#cam');
      if (v && v.srcObject) v.play().catch(() => {});
      /* Phones freeze a backgrounded tab, so the link is assumed stale until proven. */
      if (S.code && !S.left && !(S.conn && S.conn.open)) {
        S.attempt = 0;
        clearReconnect();
        connect(S.code, { reconnect: true }).catch(() => scheduleReconnect('back to the foreground'));
      }
    } else if (S.wakeLock) {
      try { S.wakeLock.release(); } catch { /* already released */ }
      S.wakeLock = null;
    }
  });

  window.addEventListener('online', () => {
    log.info('network back');
    if (S.code && !S.left && !(S.conn && S.conn.open)) {
      S.attempt = 0;
      clearReconnect();
      connect(S.code, { reconnect: true }).catch(() => scheduleReconnect('network back'));
    }
  });

  window.addEventListener('offline', () => {
    log.warn('network gone — captures stay on this phone');
    setConn('err', 'Offline — pages stay on this phone');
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
/**
 * Opens the peer and dials the host.
 *
 * Direction matters: the phone is always the dialler and the host always listens on
 * `sb-CODE` for the life of a session. That is what makes a host reload recoverable — the
 * laptop comes back under the same id and every phone that is retrying simply finds it.
 * Nothing on the host ever dials a phone.
 */
async function connect(hostCode, opts = {}) {
  const reconnect = !!opts.reconnect;
  clearReconnect();
  S.code = String(hostCode).toUpperCase();
  S.connState = 'connecting';
  $('#start-code').textContent = S.code;
  $('#start-note').textContent = reconnect ? 'Reconnecting to the host…' : 'Connecting to the host…';
  setConn('warn', reconnect ? 'Reconnecting' : 'Connecting');

  const Peer = await loadPeerJS();
  const peer = new Peer(undefined, { debug: 0, config: { iceServers: STUN_ONLY } });
  S.peer = peer;

  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the signalling server did not answer')), 15000);
    peer.once('open', () => { clearTimeout(t); resolve(); });
    peer.once('error', (e) => { clearTimeout(t); reject(e || new Error('signalling error')); });
  });
  log.ok('peer open', reconnect ? '(reconnect)' : '');

  const conn = peer.connect(peerIdFor(S.code), { reliable: true, serialization: 'binary' });
  S.conn = conn;

  conn.on('open', () => {
    S.attempt = 0;
    S.everConnected = true;
    S.connState = 'connected';
    setConn('ok', 'Connected');
    log.ok('channel to host open', reconnect ? '(reconnected)' : '');
    const resume = S.docId || null;
    /* The name the volunteer typed, if any. Read from the field every time so a name entered
       between a failed connect and a retry still travels, and remembered for the next visit. */
    S.name = nameField();
    rememberName(S.name);
    conn.send({ t: 'hello', role: 'phone', name: S.name || null, resumeDocId: resume });
    startHeartbeat(conn);
    flushQueue();
  });

  conn.on('data', onHostMessage);

  conn.on('close', () => {
    if (S.conn !== conn) return;          // an old link finishing after we already moved on
    S.conn = null;
    S.connState = 'reconnecting';
    log.warn('channel to host closed');
    $('#start-note').textContent = 'Lost the host. Pages are kept on this phone; retrying.';
    scheduleReconnect('closed');
  });

  conn.on('error', (e) => log.error('channel error', e && e.message ? e.message : e));

  peer.on('disconnected', () => {
    if (S.connState !== 'connected') return;
    log.warn('signalling dropped, retrying the signalling socket');
    try { peer.reconnect(); } catch { /* destroyed */ }
  });

  peer.on('error', (e) => {
    const type = e && e.type ? e.type : String(e);
    log.error('peer error', type);
    if (type !== 'peer-unavailable') return;
    if (S.everConnected) {
      /* The host may just be reloading; keep the pages and keep trying rather than dying. */
      setConn('warn', 'Host away — pages saved here');
      scheduleReconnect('host unavailable');
    } else {
      fatal('That session is not open. Check the code with the host.');
    }
  });
}

/* -- link health ---------------------------------------------------- */
function startHeartbeat(conn) {
  stopHeartbeat();
  S.lastPong = Date.now();
  S.heartbeat = setInterval(() => {
    if (S.conn !== conn || !conn.open) return;
    if (document.visibilityState !== 'visible') return;   // no radio chatter on a hidden tab
    if (Date.now() - S.lastPong > PONG_TIMEOUT_MS) {
      dropConnection('the host stopped answering');
      return;
    }
    try { conn.send({ t: 'ping', at: Date.now() }); } catch { /* the close handler will run */ }
  }, HEARTBEAT_MS);
}

function stopHeartbeat() {
  if (S.heartbeat) clearInterval(S.heartbeat);
  S.heartbeat = null;
}

function clearReconnect() {
  if (S.reconnectTimer) clearTimeout(S.reconnectTimer);
  S.reconnectTimer = null;
}

function dropConnection(reason) {
  log.warn('dropping the link:', reason);
  stopHeartbeat();
  const conn = S.conn;
  const peer = S.peer;
  S.conn = null;
  S.peer = null;
  try { if (conn) conn.close(); } catch { /* already gone */ }
  try { if (peer) peer.destroy(); } catch { /* already gone */ }
  scheduleReconnect(reason);
}

function scheduleReconnect(reason) {
  if (!S.code) return;
  if (!navigator.onLine) {
    setConn('err', 'Offline — pages stay on this phone');
    log.info('offline; waiting for the network');
    return;
  }
  if (document.visibilityState === 'hidden') {
    setConn('warn', 'Paused in the background');
    return;
  }
  clearReconnect();
  const base = RECONNECT_MS[Math.min(S.attempt, RECONNECT_MS.length - 1)];
  const wait = base + Math.floor(Math.random() * 400);   // jitter: a room of phones must not sync
  S.attempt += 1;
  setConn('warn', `Reconnecting in ${Math.max(1, Math.round(wait / 1000))}s`);
  log.info('reconnect attempt', S.attempt, 'in', wait, 'ms —', reason);
  S.reconnectTimer = setTimeout(() => {
    S.reconnectTimer = null;
    connect(S.code, { reconnect: true }).catch((e) => {
      log.warn('reconnect failed', e && e.message ? e.message : e);
      scheduleReconnect('retry failed');
    });
  }, wait);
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
      /* The host already has this page. Say so with a different cue, so the volunteer
         knows the page counted once rather than walking away thinking it vanished. */
      if (data.duplicate) {
        S.dupes += 1;
        setHint('That page was already saved — on to the next one', 'warn');
        log.info('host already had that page', data.pageId, 'repeats', data.of);
        cueDuplicate();
        vibrate(25);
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
      S.lastPong = Date.now();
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
 * camera choice — the laptop half of this page
 * ------------------------------------------------------------------ */
const CAM_KEY = 'sb-camera';
/* The volunteer's name, remembered on this phone. Optional by design: AGENTS §5 says nobody is
   made to type on a phone, so a blank name still gets a host-assigned one. */
const NAME_KEY = 'sb-name';
const NAME_MAX = 24;

function storedName() {
  try {
    return (localStorage.getItem(NAME_KEY) || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  } catch { return ''; }
}

function rememberName(v) {
  try {
    if (v) localStorage.setItem(NAME_KEY, v);
    else localStorage.removeItem(NAME_KEY);
  } catch { /* private mode */ }
}

/**
 * Tell the host the name now.
 *
 * The `hello` is sent the moment the channel opens, which on a scanned QR is before anyone has
 * typed anything — measured on the owner's first text-book run: the phone joined as
 * `Volunteer-01`, the name arrived later, and the host had already given the station its own
 * name (a reconnect then opened a *second* station with the typed name and zero pages). So the
 * name travels on its own, as a rename, and never as a new station.
 */
function sendName() {
  if (!S.conn || !S.conn.open) return;
  try { S.conn.send({ t: 'name', name: S.name || null }); } catch { /* closing */ }
}

/**
 * The lens's flash, for a page on a table in a dim room.
 *
 * The owner's two live books were photographed at a frame mean of 124–134 and measured a paper
 * level (95th percentile) of 182 — no white anywhere in the frame — and no page read. A light
 * on the page is the difference between a readable page and noise. It is offered only when the
 * lens reports the capability, remembered between visits, and switched on by default because
 * the failure it prevents is silent.
 */
const TORCH_KEY = 'sb-torch';

function videoTrack() {
  const v = $('#cam');
  const s = v && v.srcObject;
  return s && s.getVideoTracks ? s.getVideoTracks()[0] : null;
}

function canTorch(track = videoTrack()) {
  const caps = track && track.getCapabilities ? track.getCapabilities() : null;
  if (!caps) return false;
  return caps.torch === true || (Array.isArray(caps.torch) && caps.torch.length > 0);
}

function torchStored() {
  try { return localStorage.getItem(TORCH_KEY); } catch { return null; }
}

/** Show the light button only where it can do something, and say which state it is in. */
function paintTorch() {
  const b = $('#light-btn');
  if (!b) return;
  const able = canTorch();
  b.hidden = !able;
  if (!able) return;
  b.setAttribute('aria-pressed', S.torch ? 'true' : 'false');
  const label = $('#light-label');
  if (label) label.textContent = S.torch ? 'Light on' : 'Light off';
}

async function setTorch(on) {
  const t = videoTrack();
  if (!t || !t.applyConstraints) return false;
  try {
    await t.applyConstraints({ advanced: [{ torch: !!on }] });
    S.torch = !!on;
    paintTorch();
    log.info('light', S.torch ? 'on' : 'off');
    return true;
  } catch (e) {
    log.warn('the lens refused the light', e && e.name ? e.name : e);
    return false;
  }
}

/** A still-photo taker for this track, when the browser has one. */
function makeStiller(track) {
  if (!track || typeof window.ImageCapture !== 'function') return null;
  try {
    const ic = new window.ImageCapture(track);
    if (ic && typeof ic.takePhoto === 'function') return ic;
  } catch { /* this lens has no still capture */ }
  return null;
}

/** What is in the field right now, trimmed and bounded. */
function nameField() {
  const el = $('#name-input');
  return el ? (el.value || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) : storedName();
}

/**
 * Open a camera. A phone asks for the rear lens because that is the one pointed at the page;
 * a laptop passes the device it was told to use, and a device that has gone away falls back to
 * whatever the browser offers rather than failing the whole start.
 */
async function openCamera(deviceId) {
  /* Ask for the biggest still the lens will offer, in the sensor's own 4:3.
     Measured on the owner's two live books: the old request (2560×1440) came back as
     1440×2560 — a *video* frame, since the stored pages are 1350×2400 — and not one page of
     either book read at any confidence. A 12 MP still is three times the pixels across a line
     of type, and the camera's still pipeline is sharper than its video encoder. */
  const size = { width: { ideal: 4032 }, height: { ideal: 3024 } };
  const want = deviceId
    ? { deviceId: { exact: deviceId }, ...size }
    : { facingMode: { ideal: 'environment' }, ...size };
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: false, video: want });
  } catch (e) {
    log.warn('preferred camera refused, asking for any camera', e && e.name);
    return navigator.mediaDevices.getUserMedia({
      audio: false,
      video: deviceId ? { deviceId: { exact: deviceId } } : true,
    });
  }
}

function storedCamera() {
  try { return localStorage.getItem(CAM_KEY) || ''; } catch { return ''; }
}

/** Buttons for every video input — only on a laptop, and only when there is a choice. */
async function paintCamPicker() {
  const bar = $('#cam-bar');
  const box = $('#cam-picker');
  if (!bar || !box) return;
  if (!isLaptop() || !navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
    bar.hidden = true;
    return;
  }
  let devices = [];
  try {
    devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
  } catch (e) {
    log.warn('could not list cameras', e && e.name);
  }
  if (devices.length < 2) { bar.hidden = true; box.textContent = ''; return; }

  box.textContent = '';
  for (const [i, d] of devices.entries()) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn btn--quiet';
    b.textContent = d.label || `Camera ${i + 1}`;
    b.dataset.cam = d.deviceId;
    b.setAttribute('aria-pressed', d.deviceId === S.cameraId ? 'true' : 'false');
    b.addEventListener('click', () => switchCamera(d.deviceId));
    /* The number key that picks it: two buttons, two keys. */
    const chip = document.createElement('kbd');
    chip.className = 'kbd';
    chip.textContent = String(i + 1);
    b.append(chip);
    box.append(b);
  }
  bar.hidden = false;
}

async function switchCamera(deviceId) {
  if (!deviceId || deviceId === S.cameraId || S.camSwitching) return;
  const v = $('#cam');
  S.camSwitching = true;
  try {
    const stream = await openCamera(deviceId);
    const old = v.srcObject;
    v.srcObject = stream;
    await v.play().catch(() => {});
    if (old) old.getTracks().forEach((tr) => tr.stop());
    /* A new camera is a new picture: the gate must not compare it with the last camera's frame. */
    S.gate = new Gate(v);
    /* Trust the id that was asked for: a browser may hand back a hashed id in the track's own
       settings, and the picker compares against what `enumerateDevices` listed. */
    S.cameraId = deviceId;
    const track = stream.getVideoTracks()[0];
    S.stiller = makeStiller(track);
    if (S.torch && canTorch(track)) await setTorch(true); else paintTorch();
    try { localStorage.setItem(CAM_KEY, S.cameraId); } catch { /* private mode */ }
    log.info('camera switched to', track && track.label ? track.label : S.cameraId);
    setHint('Camera changed — hold the page still', '');
    paintCamPicker();
  } catch (e) {
    log.warn('camera switch failed', e && e.name ? e.name : e);
    toast('That camera would not open.');
  } finally {
    S.camSwitching = false;
  }
}

/** Press a button by id, if it is actually available; false means "nothing happened". */
function pressButton(id) {
  const btn = document.getElementById(id);
  if (!btn || btn.disabled || btn.hidden) return false;
  btn.click();
  return true;
}

/** Pick the Nth camera on the list, when the list is showing. */
function pressCamera(n) {
  const bar = $('#cam-bar');
  if (!bar || bar.hidden) return false;
  const btn = [...document.querySelectorAll('#cam-picker [data-cam]')][n - 1];
  if (!btn) return false;
  btn.click();
  return true;
}

/**
 * On a laptop the keyboard is the fastest way through a stack: Space captures, N starts a
 * document, M is the chime, F finishes, 1–9 pick a camera. Bound only while the scanner is on
 * screen — the start screen, a dialog and the log drawer keep the keyboard to themselves.
 */
function wireScanKeys() {
  wireShortcuts({
    ' ': () => pressButton('capture'),
    n: () => pressButton('new-doc'),
    m: () => pressButton('mute'),
    f: () => pressButton('finish-btn'),
    1: () => pressCamera(1),
    2: () => pressCamera(2),
    3: () => pressCamera(3),
    4: () => pressCamera(4),
  }, {
    allow: () => !$('#app').hidden && !document.querySelector('dialog[open]'),
  });
}

/** On a laptop nobody props a phone against a cup, so say what the camera is doing instead. */
function wireLaptopUi() {
  if (!isLaptop()) return;
  wireScanKeys();
  const steps = $('#steps');
  if (steps) {
    steps.innerHTML = '<li><b>1</b><span>Aim the camera at the page. A document camera on a stand gives the sharpest pages.</span></li>'
      + '<li><b>2</b><span>Hold the page still. It captures on its own and chimes.</span></li>'
      + '<li><b>3</b><span>Turn the page. For a new document, tap New document.</span></li>';
  }
  log.info('laptop scan layout: camera preview left, controls right');
}

/* ------------------------------------------------------------------ *
 * start scanning
 * ------------------------------------------------------------------ */
async function startScanning() {
  unlockAudio();             // must happen inside this tap for iOS

  /* Anything typed on the start screen goes to the host before the first page does. */
  S.name = nameField();
  rememberName(S.name);
  sendName();

  /* A phone with one camera, or an odd driver, must still be able to join (openCamera falls
     back to whatever the browser offers). */
  const stream = await openCamera();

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
    const settings = track.getSettings ? track.getSettings() : {};
    S.cameraFacing = settings.facingMode || '';
    S.cameraId = settings.deviceId || '';
    log.info('camera', JSON.stringify(settings));
    S.stiller = makeStiller(track);
    /* Lit by default: an unlit page is the failure that reads as "the app cannot read anything". */
    if (canTorch(track)) {
      const stored = torchStored();
      if (stored === null || stored === '1') await setTorch(true);
    }
    paintTorch();
  }

  S.gate = new Gate(v);
  S.collecting = true;

  $('#start').hidden = true;
  $('#app').hidden = false;

  keepAwake();
  paintMeta();
  setHint('Hold the page still — it will capture on its own', '');
  if (S.cameraFacing && S.cameraFacing !== 'environment') {
    /* Pointing the wrong way: name it, do not silently produce blurry pages. */
    setHint('That is the front camera — turn the phone round for sharp pages', 'warn');
  }
  startLoop();
  log.ok('scanning started');

  /* A laptop that chose its document camera last time starts on it again. */
  paintCamPicker();
  const remembered = storedCamera();
  if (remembered && remembered !== S.cameraId) switchCamera(remembered).catch(() => {});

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
/**
 * The page, as a JPEG at most `MAX_LONG_EDGE` on its long side.
 *
 * A real still comes first when the browser has `ImageCapture`: the preview we watch is a video
 * frame, and on a 1080p/1440p stream a line of book type is a few pixels tall. A lens that
 * refuses (dim light, no autofocus lock) falls back to the preview for that page and the next,
 * rather than failing the capture.
 */
async function grabJpeg() {
  const v = $('#cam');
  let src = null;
  if (S.stiller) {
    try {
      const photo = await S.stiller.takePhoto();
      if (photo && photo.size) src = await createImageBitmap(photo);
    } catch (e) {
      log.debug('still photo refused, using the preview frame', e && e.name ? e.name : e);
      S.stiller = null;
    }
  }
  const vw = src ? src.width : v.videoWidth;
  const vh = src ? src.height : v.videoHeight;
  if (!vw || !vh) return null;

  try {
    const scale = Math.min(1, MAX_LONG_EDGE / Math.max(vw, vh));
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);

    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { alpha: false, willReadFrequently: false });
    ctx.drawImage(src || v, 0, 0, w, h);

    return await new Promise((res) => c.toBlob((b) => res(b), 'image/jpeg', JPEG_Q));
  } finally {
    if (src && src.close) src.close();
  }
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
    const live = S.conn && S.conn.open;
    if (live) {
      if (n > 0) {
        setConn('warn', `${n} waiting`);
        try { S.conn.send({ t: 'queue', pending: n }); } catch { /* closing */ }
      } else {
        setConn('ok', 'Connected');
      }
      return;
    }
    if (n > 0) setConn('err', `${n} saved on this phone`);
    else if (S.connState === 'reconnecting') setConn('warn', 'Reconnecting');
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
    ${S.dupes
      ? `<p class="small" style="margin-top:10px">
           ${S.dupes} repeat page${S.dupes === 1 ? ' was' : 's were'} recognised by the host and kept aside — nothing counted twice.
         </p>`
      : ''}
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

/**
 * Done on the finish dialog used to leave the phone on a dead scanner: the camera was stopped
 * but the tab still believed it was in the session, so nothing ended — not the retries, not the
 * heartbeat, not the screen. Done now leaves properly: `finish()` has already told the host
 * (`bye`), and this tears the link down, cancels every retry, and brings the start screen back
 * so the volunteer can close the tab or check pages instead.
 */
function finishAndLeave() {
  const was = S.code;
  const pages = S.pagesCaptured;

  if ($('#done-dialog').open) $('#done-dialog').close();

  S.left = true;
  clearReconnect();
  if (S.heartbeat) { clearInterval(S.heartbeat); S.heartbeat = null; }
  try { if (S.conn) S.conn.close(); } catch { /* already gone */ }
  S.conn = null;
  try { if (S.peer) S.peer.destroy(); } catch { /* already gone */ }
  S.peer = null;
  S.connState = 'idle';
  setConn('ok', 'Finished');

  $('#app').hidden = true;
  $('#start').hidden = false;
  $('#start-code').textContent = was || '—';
  const note = $('#start-note');
  if (note) {
    note.textContent = pages
      ? `Finished — ${pages} page${pages === 1 ? '' : 's'} sent from this phone. It is safe to close this tab.`
      : 'Finished. It is safe to close this tab.';
  }
  /* The link is gone, so scanning again would have nothing to send to; reloading the page (or
     the host's QR) is the way back in. */
  const start = $('#start-btn');
  if (start) start.disabled = true;

  log.ok('left the session from the finish dialog ·', pages, 'pages');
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

/* Keep-alive: push the queue when connected, otherwise make sure a retry is pending. */
setInterval(() => {
  if (S.left) return;
  if (document.visibilityState !== 'visible') return;
  if (S.conn && S.conn.open) { flushQueue(); return; }
  if (S.code && !S.reconnectTimer) scheduleReconnect('keep-alive');
}, 8000);

/* handles for the headed test harness */
window.__SB = { S, log, finishAndLeave };
