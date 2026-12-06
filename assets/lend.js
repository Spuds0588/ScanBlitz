/* ScanBlitz — lend.js
   The public half of "borrow a laptop": a stranger opens a link (or an iframe on somebody's page),
   agrees, and lends their browser's spare cycles to a scanning party with more pages than laptops.

   Two screens, and that is the whole page:
     1. approve — what it costs (a busy CPU and RAM, a slower computer while it runs) and one button;
     2. contribute — pages read, processing time, and Stop.

   Three rules this page exists to keep:
     - **Nothing happens before the tap.** No peer, no model download, no connection.
     - **The lender never sees a page.** Images arrive over the peer link, are read inside this tab,
       and are discarded. No document id, no page id, no recognised text — not even in the log.
     - **The numbers are theirs.** Pages they read, time their computer spent reading them. Nothing
       about the session, the queue, or anybody else's work.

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
import { holdWork, instanceBusy } from './instance.js';
import { holdAwake } from './wake.js';

const $ = (s) => document.querySelector(s);
const log = new Logger('OCR');
/* The screen stays on while this tab is lending: a sleeping display is the first thing that stops an
   afternoon of borrowed cycles. Only while visible — the spec releases it the moment the tab hides. */
const wake = holdAwake(log);

/* The debug drawer is for whoever looks after the party, but this one sits on a stranger's screen:
   BufferSink's routine `transfer start` line prints the page id, so it is dropped here. Faults
   still speak up — an id in a warning names nothing a person could read. */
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
  pages: 0,
  ms: 0,
  /* off | loading | ready | failed — the picture model, announced to the host as `capable`. */
  caption: 'off',
  captions: 0,
  engine: 'not loaded',
  /* The last frame from the Host. The Host pings every 5 s, so 20 s of silence is a Host that
     is not there, whether or not the link ever says so. */
  lastHeard: Date.now(),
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

/* One tab lending per browser — an iframe on somebody's page counts as one too. Two copies of the
   text reader and the picture model on one processor is the crash this guard exists to stop. */
const own = await holdWork({ role: 'lend', code: (new URL(location.href).searchParams.get('host') || '').toUpperCase() });
if (!own.ok) {
  const other = own.other && own.other.role === 'host'
    ? 'Another tab in this browser is hosting the scanning party.'
    : 'Another tab in this browser is lending the same computer to a scanning party.';
  instanceBusy({
    title: 'This computer is already working',
    body: `${other} A second tab would run another copy of every model at once — the reader and the `
      + 'picture model — on the same processor, which is how the machine crawls.',
  });
  $('#lend-btn').disabled = true;
}

/* A lend link carries the code, so the person who came from one has nothing to type and nothing to
   read but the warning and the button. A direct visit still gets the box. */
const fromUrl = (new URL(location.href).searchParams.get('host') || '').toUpperCase().trim();
if (fromUrl) {
  $('#code').value = fromUrl;
  $('#code-field').hidden = true;
}

$('#lend-btn').addEventListener('click', () => {
  const code = ($('#code').value || '').trim().toUpperCase();
  if (code.length < 4) { toast('Enter the 6-character code'); return; }
  start(code);
});

$('#stop-btn').addEventListener('click', () => stop('Stopped. Thanks — close the tab whenever you like.'));



async function start(code) {
  if (L.state !== 'idle' || !own.ok) return;
  L.code = code;
  L.state = 'connecting';
  $('#lend-btn').disabled = true;
  $('#lend-btn').textContent = 'Connecting…';
  $('#consent-note').textContent = '';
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
      L.lastHeard = Date.now();
      L.sink.push(data, (meta, buffer) => {
        if (meta.kind === 'ocr') runJob(meta, buffer).catch((e) => log.error('job crash', e && e.message));
        else if (meta.kind === 'caption') runCaption(meta, buffer).catch((e) => log.error('caption crash', e && e.message));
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
       and this is the same frame a keyboard laptop sends. `mode:'ocr'` is not negotiable here. */
    conn.send({ t: 'hello', role: 'worker', mode: 'ocr' });
    log.info('said hello as a lending laptop');
    /* A second lend from the same tab already has the picture model in the browser cache. */
    if (L.caption === 'ready') announceCaption('ready');

    L.state = 'lending';
    L.lastHeard = Date.now();
    $('#consent-card').hidden = true;
    $('#pitch').hidden = true;
    $('#live-card').hidden = false;
    wake.start();
    $('#lend-btn').disabled = false;
    $('#lend-btn').textContent = 'Lend this computer';
    paintStats();
    log.ok('connected; lending this computer');
    /* One acceptance covers the whole job: text first, so pages are read straight away, then the
       picture model. There is no menu here on purpose — lending the computer lends all of it. */
    loadEngine().then(() => { if (L.state === 'lending') startPictures(); });
  } catch (e) {
    log.warn('lend failed', e && e.message ? e.message : e);
    L.state = 'idle';
    L.peer = null;
    L.conn = null;
    $('#lend-btn').disabled = false;
    $('#lend-btn').textContent = 'Lend this computer';
    $('#consent-note').textContent = e && e.message
      ? `Could not join: ${e.message}.`
      : 'Could not join that session.';
  }
}

function onControl(data) {
  if (data.t === 'ping') {
    try { L.conn.send({ t: 'pong', at: data.at }); } catch { /* gone */ }
  }
}

async function loadEngine() {
  if (L.engine === 'loading' || L.engine === 'ready') return;
  L.engine = 'loading';
  try {
    await ocr.init(log, 'eng');
    L.engine = 'ready';
    log.ok('text reader ready');
  } catch (e) {
    L.engine = 'failed';
    log.error('text reader failed', e && e.message ? e.message : e);
  }
}

async function runJob(meta, buffer) {
  const t0 = performance.now();
  try {
    if (L.engine !== 'ready') await loadEngine();
    if (L.engine !== 'ready') throw new Error('text reader unavailable');

    const blob = new Blob([buffer], { type: 'image/jpeg' });
    const res = await ocr.recognize(blob, log);

    L.pages += 1;
    L.ms += Math.round(performance.now() - t0);
    paintStats();

    L.conn.send({
      t: 'result',
      jobId: meta.jobId,
      pageId: meta.pageId,
      text: res.text,
      confidence: res.confidence,
      blurPx: res.blurPx,
      lines: res.lines,
    });
    /* No docId, no pageId, no text: the lender sees a count, and nothing that could identify the
       document on their screen, in a log, or in a screenshot of it. */
    log.ok('read a page —', res.text.length, 'characters');
  } catch (e) {
    log.error('page failed', e && e.message ? e.message : e);
    try {
      L.conn.send({
        t: 'result', jobId: meta.jobId, pageId: meta.pageId, text: '', confidence: 0, lines: [],
      });
    } catch { /* host gone */ }
  }
}

function stop(note) {
  /* A stopped lend is not a paused one: the link is gone, so the work is for nobody. Kill a page
     in the reader and a description that is mid-generation instead of letting it finish, and give
     the engines' memory back; lending again reloads both from the browser's cache. A closed tab
     needs none of this — the browser takes the workers with the page. */
  ocr.dispose({ force: true }).catch(() => {});
  if (vlmMod) vlmMod.dispose();
  L.engine = 'not loaded';
  L.caption = 'off';
  captionLoad = null;
  /* Half-received pages are for nobody too: drop the buffers instead of holding them. */
  L.sink.pending.clear();
  try { if (L.conn) L.conn.close(); } catch { /* already closed */ }
  try { if (L.peer) L.peer.destroy(); } catch { /* already gone */ }
  L.conn = null;
  L.peer = null;
  L.state = 'idle';
  wake.stop();
  $('#stop-btn').hidden = true;
  $('#consent-card').hidden = false;
  $('#pitch').hidden = false;
  $('#lend-btn').disabled = false;
  $('#lend-btn').textContent = L.pages ? 'Lend this computer again' : 'Lend this computer';
  $('#consent-note').textContent = note || '';
  paintStats();
  log.info('stopped lending after', L.pages, 'pages');
}

/** "0.4s", "38s", "4m 12s" — a number a person can read, not milliseconds. Under ten seconds it
    keeps one decimal, because a first page that reads "0s" looks like nothing happened. */
function clockText(ms) {
  if (ms <= 0) return '0s';
  if (ms < 10000) return `${(ms / 1000).toFixed(1)}s`;
  const secs = Math.round(ms / 1000);
  if (secs < 60) return `${secs}s`;
  return `${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, '0')}s`;
}

function paintStats() {
  $('#s-pages').textContent = L.pages + L.captions;
  const label = $('#s-pages-l');
  if (label) label.textContent = L.captions ? 'Pages handled' : 'Pages read';
  $('#s-time').textContent = clockText(L.ms);
}

/* ------------------------------------------------------------------ *
 * describing pictures — the job that costs a computer minutes a page
 *
 * The host asks only after this tab says the model is loaded, so the download never parks its
 * queue. The page arrives as stored, one sentence goes back, and the image is dropped here.
 * ------------------------------------------------------------------ */
let vlmMod = null;
let captionLoad = null;

function announceCaption(state) {
  if (!L.conn || !L.conn.open) return;
  try { L.conn.send({ t: 'capable', caption: state }); } catch { /* link gone */ }
}

function startPictures(model) {
  if (L.caption === 'ready') return Promise.resolve();
  if (captionLoad) return captionLoad;
  L.caption = 'loading';
  announceCaption('loading');
  captionLoad = (async () => {
    try {
      if (!vlmMod) vlmMod = await import('./vlm.js');
      /* The Host sends the checkpoint with the job, so a lent laptop reads with the
         model the organizer chose rather than this tab's own default. */
      await vlmMod.loadModel(null, model);
      L.caption = 'ready';
      announceCaption('ready');
      log.ok('picture model ready');
    } catch (e) {
      L.caption = 'failed';
      announceCaption('failed');
      log.error('picture model failed', e && e.message ? e.message : e);
      toast('The picture model could not load. Reading pages still works.');
    }
  })();
  return captionLoad;
}

async function runCaption(meta, buffer) {
  const t0 = performance.now();
  try {
    if (L.caption !== 'ready') await startPictures(meta.model);
    if (L.caption !== 'ready') throw new Error('picture model unavailable');
    const blob = new Blob([buffer], { type: 'image/jpeg' });
    /* A description is the one job long enough (20–33 s a page) to outlive the link that asked
       for it, and a dead link is not always announced. The Host pings every 5 s; 20 s of silence
       means nobody is waiting, so the model is stopped mid-generation. */
    const quiet = setInterval(() => {
      if (Date.now() - L.lastHeard < 20000) return;
      clearInterval(quiet);
      log.warn('the host went quiet; stopping this description');
      if (vlmMod) vlmMod.dispose();
    }, 5000);
    const text = await vlmMod.captionBlob(blob, { model: meta.model }).finally(() => clearInterval(quiet));
    L.captions += 1;
    L.ms += Math.round(performance.now() - t0);
    paintStats();
    L.conn.send({ t: 'result', jobId: meta.jobId, pageId: meta.pageId, caption: text || '' });
    log.ok('described a picture');
  } catch (e) {
    log.error('describe failed', e && e.message ? e.message : e);
    try {
      L.conn.send({ t: 'result', jobId: meta.jobId, pageId: meta.pageId, caption: '' });
    } catch { /* host gone */ }
  }
}

/* Handles for the headed harness. Nothing here can show a page. */
window.__SB = { L, start, stop, paintStats };
