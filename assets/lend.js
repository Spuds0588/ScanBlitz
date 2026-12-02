/* ScanBlitz — lend.js
   The public half of "borrow a laptop": a stranger opens a link (or an iframe on somebody's page),
   presses one button, and lends their browser's spare cycles to a scanning party that has more
   pages than laptops.

   Two rules this page exists to keep:
     1. **Nothing happens before the tap.** No peer, no model download, no connection. The link
        carries a session code; the code is a suggestion until the person agrees.
     2. **The lender never sees a page.** Images arrive over the peer link, are read inside this
        tab, and are discarded. What comes back here is a count: pages, characters, time. No
        document id, no page id, no recognised text — not even in the log drawer.

   Protocol is the one worker.html already speaks, because the host needs no third kind of node:
     lend -> host  { t:'hello', role:'worker', mode:'ocr' }
     host -> lend  { t:'welcome', name }
     host -> lend  bin-begin/bin-end with meta { kind:'ocr', jobId, pageId, docId, seq }
     lend -> host  { t:'result', jobId, pageId, text, confidence, lines }
   The docId and seq in that meta are deliberately dropped on the floor here. */

import {
  Logger, wireDrawer, applyStoredTheme, copyLogs, initThemeButton, loadPeerJS, peerIdFor,
  BufferSink, STUN_ONLY, toast, isControlFrame,
} from './core.js';
import * as ocr from './ocr.js';

const $ = (s) => document.querySelector(s);
const log = new Logger('OCR');

/* The debug drawer is for whoever is looking after the party, but this one sits on a stranger's
   screen: BufferSink's routine `transfer start` line prints the page id, so it is dropped here.
   Faults still speak up — an id in a warning is the difference between fixing a lend and guessing
   at one, and it names nothing a person could read. */
const sinkLog = {
  debug() {},
  info: (...a) => log.info(...a),
  ok: (...a) => log.ok(...a),
  warn: (...a) => log.warn(...a),
  error: (...a) => log.error(...a),
};

const L = {
  code: '',
  peer: null,
  conn: null,
  state: 'idle',        // idle | connecting | lending
  name: '',
  pages: 0,
  chars: 0,
  ms: 0,
  startedAt: 0,
  tick: null,
  engine: 'not loaded',
  sink: new BufferSink(sinkLog),
};

applyStoredTheme();
initThemeButton($('#theme-btn'));
log.attach($('#drawer-body'));
wireDrawer({
  toggle: $('#logs-btn'),
  drawer: $('#drawer'),
  body: $('#drawer-body'),
  copyBtn: $('#copy-logs'),
  closeBtn: $('#drawer-close'),
});
$('#copy-logs').addEventListener('click', (e) => copyLogs(e.currentTarget));

/* A lend link carries the code so nobody has to type six characters. It only fills the box. */
const fromUrl = (new URL(location.href).searchParams.get('host') || '').toUpperCase().trim();
if (fromUrl) {
  $('#code').value = fromUrl;
  $('#consent-note').textContent = `Someone asked for help with session ${fromUrl}.`;
}

$('#lend-btn').addEventListener('click', () => {
  const code = ($('#code').value || '').trim().toUpperCase();
  if (code.length < 4) { toast('Enter the 6-character code'); return; }
  start(code);
});

$('#stop-btn').addEventListener('click', () => stop('Stopped. Thanks — close the tab whenever you like.'));

function setConn(text, tone = '') {
  const chip = $('#conn-chip');
  chip.textContent = text;
  chip.className = `pill${tone === 'ok' ? ' pill--ok' : tone === 'warn' ? ' pill--warn' : tone === 'err' ? ' pill--err' : ''}`;
}

function setWork(text, tone = '') {
  const pill = $('#work-pill');
  pill.textContent = text;
  pill.className = `pill${tone === 'ok' ? ' pill--ok' : tone === 'warn' ? ' pill--warn' : tone === 'err' ? ' pill--err' : ''}`;
}

async function start(code) {
  if (L.state !== 'idle') return;
  L.code = code;
  L.state = 'connecting';
  $('#lend-btn').disabled = true;
  $('#lend-btn').textContent = 'Connecting…';
  $('#consent-note').textContent = '';
  setConn('Connecting…', 'warn');
  log.info('lending to', code);

  try {
    const Peer = await loadPeerJS();
    const peer = new Peer(undefined, { debug: 0, config: { iceServers: STUN_ONLY } });
    L.peer = peer;

    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('the signalling server did not answer')), 15000);
      peer.once('open', () => { clearTimeout(t); resolve(); });
      peer.once('error', (e) => { clearTimeout(t); reject(e || new Error('signalling error')); });
    });

    const conn = peer.connect(peerIdFor(code), { reliable: true, serialization: 'binary' });
    L.conn = conn;

    await new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('the host did not answer')), 15000);
      conn.once('open', () => { clearTimeout(t); resolve(); });
      peer.on('error', (e) => {
        if (e && e.type === 'peer-unavailable') {
          clearTimeout(t);
          reject(new Error(`session ${code} is not open`));
        }
      });
    });

    conn.on('data', (data) => {
      L.sink.push(data, (meta, buffer) => {
        if (meta.kind === 'ocr') runJob(meta, buffer).catch((e) => log.error('job crash', e && e.message));
        /* A review job would put a page in front of this person. It is never sent here, and if it
           ever is, it is dropped: a lender agreed to spend cycles, not to read somebody's mail. */
      });
      if (isControlFrame(data) && data.t !== 'bin-begin' && data.t !== 'bin-end') onControl(data);
    });
    conn.on('close', () => {
      if (L.state !== 'lending') return;
      stop('The session closed. Thanks — this tab did its share.');
    });
    /* Say who we are before anything else: the host only sends pages to a station it has greeted,
       and this is the same frame a keyboard laptop sends. `mode:'ocr'` is not negotiable here —
       a review job would put somebody's page on this stranger's screen. */
    conn.send({ t: 'hello', role: 'worker', mode: 'ocr' });
    log.info('said hello as a lending laptop');

    L.state = 'lending';
    L.startedAt = Date.now();
    $('#consent-card').hidden = true;
    $('#live-card').hidden = false;
    $('#lend-btn').disabled = false;
    $('#lend-btn').textContent = 'Lend this computer';
    setConn('Lending', 'ok');
    setWork('Starting…', 'warn');
    paintStats();
    startTick();
    log.ok('connected; lending this computer');
    loadEngine();
  } catch (e) {
    log.warn('lend failed', e && e.message ? e.message : e);
    L.state = 'idle';
    L.peer = null;
    L.conn = null;
    $('#lend-btn').disabled = false;
    $('#lend-btn').textContent = 'Lend this computer';
    setConn('Not lending', 'err');
    $('#consent-note').textContent = e && e.message
      ? `Could not join: ${e.message}.`
      : 'Could not join that session.';
  }
}

function onControl(data) {
  if (data.t === 'welcome') {
    L.name = data.name || '';
    paintStats();
    return;
  }
  if (data.t === 'ping') {
    try { L.conn.send({ t: 'pong', at: data.at }); } catch { /* gone */ }
  }
}

async function loadEngine() {
  L.engine = 'loading';
  setWork('Getting the reader…', 'warn');
  try {
    await ocr.init(log, 'eng', (p, msg) => {
      setWork(`Downloading ${Math.round(p * 100)}%`, 'warn');
      if (msg) log.debug('reader', msg);
    });
    L.engine = 'ready';
    setWork('Ready', 'ok');
    log.ok('text reader ready');
  } catch (e) {
    L.engine = 'failed';
    setWork('Reader failed', 'err');
    log.error('text reader failed', e && e.message ? e.message : e);
  }
  paintLiveNote();
}

async function runJob(meta, buffer) {
  const t0 = performance.now();
  setWork('Reading a page…', 'warn');
  try {
    if (L.engine !== 'ready') await loadEngine();
    if (L.engine !== 'ready') throw new Error('text reader unavailable');

    const blob = new Blob([buffer], { type: 'image/jpeg' });
    const res = await ocr.recognize(blob, log);

    const ms = Math.round(performance.now() - t0);
    L.pages += 1;
    L.chars += res.text.length;
    L.ms += ms;
    paintStats();

    L.conn.send({
      t: 'result',
      jobId: meta.jobId,
      pageId: meta.pageId,
      text: res.text,
      confidence: res.confidence,
      lines: res.lines,
    });
    /* No docId, no pageId, no text: the lender sees a page number they contributed and nothing
       that could identify the document on their screen, in a log, or in a screenshot of it. */
    log.ok('read a page —', res.text.length, 'characters in', ms, 'ms');
    setWork('Ready', 'ok');
  } catch (e) {
    log.error('page failed', e && e.message ? e.message : e);
    try {
      L.conn.send({
        t: 'result', jobId: meta.jobId, pageId: meta.pageId, text: '', confidence: 0, lines: [],
      });
    } catch { /* host gone */ }
    setWork('One page failed', 'err');
  }
  paintLiveNote();
}

function stop(note) {
  clearInterval(L.tick);
  L.tick = null;
  try { if (L.conn) L.conn.close(); } catch { /* already closed */ }
  try { if (L.peer) L.peer.destroy(); } catch { /* already gone */ }
  L.conn = null;
  L.peer = null;
  L.state = 'idle';
  setConn('Not lending');
  setWork(L.pages ? `${L.pages} page${L.pages === 1 ? '' : 's'} read` : 'Nothing read', L.pages ? 'ok' : '');
  $('#stop-btn').hidden = true;
  $('#consent-card').hidden = false;
  $('#lend-btn').disabled = false;
  $('#lend-btn').textContent = L.pages ? 'Lend this computer again' : 'Lend this computer';
  $('#consent-note').textContent = note || '';
  paintLiveNote();
}

function startTick() {
  clearInterval(L.tick);
  $('#stop-btn').hidden = false;
  L.tick = setInterval(() => {
    if (!L.startedAt) return;
    const secs = Math.round((Date.now() - L.startedAt) / 1000);
    const elapsed = secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)} min ${String(secs % 60).padStart(2, '0')} s`;
    paintLiveNote(elapsed);
  }, 1000);
}

function paintStats() {
  $('#s-pages').textContent = L.pages;
  $('#s-chars').textContent = L.chars >= 1000 ? `${(L.chars / 1000).toFixed(1)}k` : L.chars;
  $('#s-time').textContent = L.ms >= 1000 ? `${Math.round(L.ms / 1000)}s` : `${L.ms}ms`;
  paintLiveNote();
}

function paintLiveNote(elapsed) {
  const bits = [];
  if (L.name) bits.push(`Lending as ${L.name}`);
  if (elapsed) bits.push(`for ${elapsed}`);
  if (L.engine === 'loading') bits.push('loading the reader');
  else if (L.engine === 'ready') bits.push('reader ready');
  else if (L.engine === 'failed') bits.push('reader could not load');
  $('#live-note').textContent = bits.join(' · ');
}

/* Handles for the headed harness. Nothing here can show a page. */
window.__SB = {
  L, start, stop, paintStats,
  engine: () => L.engine,
};
