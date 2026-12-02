/* ScanBlitz — worker.js
   An extra computer joins the session as compute. The Host pushes page images over the peer-to-peer
   link; this page returns plain text, or one sentence describing a picture. Images are never stored
   or uploaded.

   **There is no choice to make here.** The person agrees to lend the computer, and everything the
   party can do on a borrowed machine is fair game: reading the text off pages, describing pictures,
   whatever the Host needs next. Choosing a role is a different act entirely — a *scanner* is
   `scan.html` and a *manual classifier* is `check.html`, where a person is going to look at pages.
   Nothing on this page puts a page in front of anybody.

   Protocol (all over the same DataConnection):
     worker -> host   { t:'hello', role:'worker', mode:'ocr' }
     host   -> worker { t:'welcome', name }
     host   -> worker bin-begin/bin-end with meta { kind:'ocr'|'caption', jobId, pageId, docId, seq }
     worker -> host   { t:'result', jobId, pageId, text, confidence, lines }   (ocr)
     worker -> host   { t:'result', jobId, pageId, caption }                  (caption)
     worker -> host   { t:'capable', caption:'loading'|'ready'|'failed' }
*/

import {
  Logger, wireDrawer, applyStoredTheme, copyLogs, initThemeButton, loadPeerJS,
  peerIdFor, BufferSink, STUN_ONLY, toast, isControlFrame, escapeHtml,
} from './core.js';
import * as ocr from './ocr.js';
import { holdWork, instanceBusy } from './instance.js';

/* The picture model is ~265 MB. It comes down after the text engine is ready, because reading pages
   is what the party needs first and this download must not delay it. */
let vlmMod = null;
let captionLoad = null;

const $ = (s) => document.querySelector(s);
const log = new Logger('OCR');

const W = {
  peer: null,
  conn: null,
  sink: new BufferSink(log),
  jobs: 0,
  chars: 0,
  ms: 0,
  engine: 'not loaded',
  /* off | loading | ready | failed — the picture model, announced to the Host as `capable`. */
  caption: 'off',
  captions: 0,
  /* What THIS laptop did, newest first: {page, what, took, kind}. The Host owns the party's
     dashboard; this is the lending laptop's own tally, which is the only way the person who lent
     it can see it was worth lending. */
  history: [],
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

/* One tab lending per browser. A second one would hold a second text reader and a second 265 MB
   picture model, on the same processor, for the same party — the machine that is being lent is the
   one that pays. Taken before anything can load; a refused tab downloads and connects to nothing. */
const own = await holdWork({ role: 'lend' });
if (!own.ok) {
  const other = own.other && own.other.role === 'host'
    ? 'Another tab in this browser is hosting the scanning party.'
    : 'Another tab in this browser is lending the same computer to a scanning party.';
  instanceBusy({
    title: 'This computer is already working',
    body: `${other} A second tab would run another copy of every model at once — the reader and the `
      + 'picture model — on the same processor, which is how the machine crawls.',
  });
  $('#join-form').hidden = true;
  $('#join-btn').disabled = true;
}

$('#join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!own.ok) return;
  const code = ($('#code').value || '').trim().toUpperCase();
  if (code.length < 4) { toast('Enter the 6-character code from the Host'); return; }
  $('#join-btn').disabled = true;
  try {
    await join(code);
  } catch (err) {
    log.error('join failed', err);
    toast(err && err.message ? err.message : 'Could not join that session.');
    $('#join-btn').disabled = false;
  }
});

$('#leave-btn').addEventListener('click', () => {
  try { if (W.conn) W.conn.close(); } catch { /* already closed */ }
  try { if (W.peer) W.peer.destroy(); } catch { /* already gone */ }
  W.conn = null;
  W.peer = null;
  W.history = [];
  $('#status-card').hidden = true;
  $('#dash-card').hidden = true;
  paintStats();
  paintDash();
  $('#join-form').hidden = false;
  $('#join-btn').disabled = false;
  log.info('left session');
});

async function join(code) {
  if (!own.ok) return;
  const Peer = await loadPeerJS();
  const peer = new Peer(undefined, { debug: 0, config: { iceServers: STUN_ONLY } });
  W.peer = peer;

  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the signalling server did not answer')), 15000);
    peer.once('open', () => { clearTimeout(t); resolve(); });
    peer.once('error', (e) => { clearTimeout(t); reject(e || new Error('signalling error')); });
  });

  const conn = peer.connect(peerIdFor(code), { reliable: true, serialization: 'binary' });
  W.conn = conn;

  conn.on('open', () => {
    log.ok('connected to host', code);
    conn.send({ t: 'hello', role: 'worker', mode: 'ocr' });
    $('#join-form').hidden = true;
    $('#status-card').hidden = false;
    $('#dash-card').hidden = false;
    paintStats();
    paintDash();
    setConn('ok', 'Connected');
    /* Everything, in the order it is useful: text first so pages are read straight away, pictures
       when that engine is up. The person agreed to lend the computer, not to pick a job. */
    loadEngine().then(() => startCaptions());
  });

  conn.on('data', (data) => {
    W.sink.push(data, (meta, buffer) => {
      if (meta.kind === 'ocr') runJob(meta, buffer).catch((e) => log.error('job crash', e));
      else if (meta.kind === 'caption') runCaption(meta, buffer).catch((e) => log.error('caption crash', e));
    });
    if (isControlFrame(data) && data.t !== 'bin-begin' && data.t !== 'bin-end') onControl(data);
  });
  conn.on('close', () => setConn('err', 'Host left'));
  conn.on('error', (e) => log.error('channel error', e && e.message ? e.message : e));

  peer.on('error', (e) => {
    log.error('peer error', e && e.type ? e.type : e);
    if (e && e.type === 'peer-unavailable') {
      setConn('err', 'No such session');
      toast('That session is not open. Check the code.');
    }
  });
}

async function loadEngine() {
  W.engine = 'loading';
  paintEngine();
  try {
    await ocr.init(log, 'eng', (p, msg) => {
      W.engine = `loading ${Math.round(p * 100)}% ${msg}`.trim();
      paintEngine();
    });
    W.engine = 'ready';
    log.ok('text engine ready');
  } catch (e) {
    W.engine = 'failed';
    log.error('text engine failed', e);
  }
  paintEngine();
}

function onControl(data) {
  if (data.t === 'welcome') {
    log.ok('recognised by host as', data.name);
    $('#last-line').textContent = `Joined as ${data.name}`;
    return;
  }
  if (data.t === 'ping') {
    try { W.conn.send({ t: 'pong', at: data.at }); } catch { /* gone */ }
  }
}

async function runJob(meta, buffer) {
  const t0 = performance.now();
  setConn('busy', 'Reading a page…');
  try {
    if (W.engine !== 'ready') await loadEngine();
    if (W.engine !== 'ready') throw new Error('text engine unavailable');

    const blob = new Blob([buffer], { type: 'image/jpeg' });
    const res = await ocr.recognize(blob, log);

    const ms = Math.round(performance.now() - t0);
    W.jobs += 1;
    W.chars += res.text.length;
    W.ms += ms;
    pushHistory({
      page: `${meta.docId || ''} p${meta.seq || ''}`.trim(),
      what: `Read ${res.text.length} characters`,
      took: ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`,
      kind: 'read',
    });

    W.conn.send({
      t: 'result',
      jobId: meta.jobId,
      pageId: meta.pageId,
      text: res.text,
      confidence: res.confidence,
      lines: res.lines,
    });
    log.ok('job done', meta.pageId, res.text.length, 'chars in', ms, 'ms');
    $('#last-line').textContent = `${meta.docId || ''} page ${meta.seq || ''} · ${res.text.length} characters · ${ms} ms`;
    setConn('ok', 'Connected');
  } catch (e) {
    log.error('job failed', meta.jobId, e);
    try {
      W.conn.send({
        t: 'result', jobId: meta.jobId, pageId: meta.pageId, text: '', confidence: 0, lines: [],
      });
    } catch { /* host gone */ }
    setConn('err', 'Error on last page');
  }
}

/* ------------------------------------------------------------------ *
 * describing pictures — the job that costs a computer minutes a page
 *
 * The Host asks only after this laptop says the model is loaded, so a download never parks its
 * queue. The page arrives as stored, one sentence goes back, and the image is dropped here.
 * ------------------------------------------------------------------ */
function announceCaption(state) {
  if (!W.conn || !W.conn.open) return;
  try { W.conn.send({ t: 'capable', caption: state }); } catch { /* link gone */ }
}

function startCaptions() {
  if (W.caption === 'ready') return Promise.resolve();
  if (captionLoad) return captionLoad;
  W.caption = 'loading';
  announceCaption('loading');
  paintPicLine('downloading', 0);
  captionLoad = (async () => {
    try {
      if (!vlmMod) vlmMod = await import('./vlm.js');
      await vlmMod.loadModel((p) => paintPicLine('downloading', p && p.pct));
      W.caption = 'ready';
      announceCaption('ready');
      paintPicLine('ready');
      log.ok('picture model ready on this laptop');
    } catch (e) {
      W.caption = 'failed';
      announceCaption('failed');
      paintPicLine('failed');
      log.error('picture model failed', e && e.message ? e.message : e);
      toast('The picture model could not load. Reading pages still works.');
    }
  })();
  return captionLoad;
}

function paintPicLine(state, pct) {
  const el = $('#pic-line');
  if (!el) return;
  el.textContent = state === 'downloading'
    ? `Pictures: downloading the model${pct != null ? ` · ${pct}%` : ''}`
    : state === 'ready'
      ? 'Pictures: describing them, about 20–30 s each'
      : state === 'failed'
        ? 'Pictures: the model could not load'
        : '';
}

async function runCaption(meta, buffer) {
  const t0 = performance.now();
  setConn('busy', 'Describing a picture…');
  try {
    if (W.caption !== 'ready') await startCaptions();
    if (W.caption !== 'ready') throw new Error('picture model unavailable');
    const blob = new Blob([buffer], { type: 'image/jpeg' });
    const text = await vlmMod.captionBlob(blob);
    const ms = Math.round(performance.now() - t0);
    W.captions += 1;
    W.ms += ms;
    pushHistory({
      page: `${meta.docId || ''} p${meta.seq || ''}`.trim(),
      what: 'Described a picture',
      took: ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`,
      kind: 'describe',
    });
    W.conn.send({ t: 'result', jobId: meta.jobId, pageId: meta.pageId, caption: text || '' });
    log.ok('described a picture', meta.pageId, text ? text.slice(0, 50) : '(nothing)');
    $('#last-line').textContent = `${meta.docId || ''} page ${meta.seq || ''} · described · ${Math.round(ms / 1000)} s`;
    setConn('ok', 'Connected');
  } catch (e) {
    log.error('describe failed', meta.jobId, e && e.message ? e.message : e);
    try {
      W.conn.send({ t: 'result', jobId: meta.jobId, pageId: meta.pageId, caption: '' });
    } catch { /* host gone */ }
    setConn('err', 'Error on last picture');
  }
}

/* ------------------------------------------------------------------ */
function setConn(kind, text) {
  const pill = $('#conn-pill');
  pill.className = `pill ${kind === 'ok' ? 'pill--ok' : kind === 'err' ? 'pill--err' : 'pill--warn'}`;
  $('#conn-text').textContent = text;
}

function paintStats() {
  /* One tally for everything this computer was asked to do, so a laptop that spent an afternoon on
     pictures does not show a zero because it read no text. */
  $('#stat-jobs').textContent = W.jobs + W.captions;
  const jobsLabel = $('#stat-jobs-label');
  if (jobsLabel) jobsLabel.textContent = W.captions ? 'Pages handled' : 'Pages read';
  $('#stat-chars').textContent = W.chars >= 1000 ? `${(W.chars / 1000).toFixed(1)}k` : W.chars;
  $('#stat-time').textContent = `${(W.ms / 1000).toFixed(0)}s`;
  const count = $('#dash-count');
  if (count) count.textContent = `${W.history.length} page${W.history.length === 1 ? '' : 's'}`;
}

/** One row per page this laptop handled, newest first. Capped: a long party is not a log file. */
function pushHistory(entry) {
  W.history.unshift({ at: Date.now(), ...entry });
  if (W.history.length > 40) W.history.length = 40;
  paintDash();
  paintStats();
}

function paintDash() {
  const rows = $('#dash-rows');
  if (!rows) return;
  rows.innerHTML = W.history.map((h) => `<tr data-kind="${escapeHtml(h.kind)}">`
    + `<td title="${escapeHtml(h.page)}">${escapeHtml(h.page)}</td>`
    + `<td>${escapeHtml(h.what)}</td>`
    + `<td>${escapeHtml(h.took)}</td></tr>`).join('');
  const table = $('#dash-table');
  if (table) table.hidden = W.history.length === 0;
  const empty = $('#dash-empty');
  if (empty) empty.hidden = W.history.length > 0;
}

function paintEngine() {
  const caps = ocr.capabilities();
  $('#engine-line').textContent = `Text engine: ${W.engine} · WebGPU ${caps.webgpu ? 'available' : 'not available'} · ${caps.cores || '?'} cores`;
}

paintEngine();
paintStats();
paintDash();
window.__SB = { W, log, paintDash, pushHistory };
