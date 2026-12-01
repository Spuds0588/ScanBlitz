/* ScanBlitz — worker.js
   An extra laptop joins the session as a compute node. The Host pushes page images over the
   peer-to-peer link; this page returns plain text. Images are never stored or uploaded.

   Protocol (all over the same DataConnection):
     worker -> host   { t:'hello', role:'worker' }
     host   -> worker { t:'welcome', name }
     host   -> worker bin-begin/bin-end with meta { kind:'ocr', jobId, pageId, docId, seq }
     worker -> host   { t:'result', jobId, pageId, text, confidence, lines }
*/

import {
  Logger, wireDrawer, applyStoredTheme, copyLogs, initThemeButton, loadPeerJS,
  peerIdFor, BufferSink, STUN_ONLY, toast, isControlFrame,
} from './core.js';
import * as ocr from './ocr.js';

const $ = (s) => document.querySelector(s);
const log = new Logger('OCR');

const W = {
  peer: null,
  conn: null,
  sink: new BufferSink(log),
  jobs: 0,
  chars: 0,
  ms: 0,
  busy: false,
  engine: 'not loaded',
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

$('#join-form').addEventListener('submit', async (e) => {
  e.preventDefault();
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
  $('#status-card').hidden = true;
  $('#join-form').hidden = false;
  $('#join-btn').disabled = false;
  log.info('left session');
});

async function join(code) {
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
    conn.send({ t: 'hello', role: 'worker' });
    $('#join-form').hidden = true;
    $('#status-card').hidden = false;
    setConn('ok', 'Connected');
    loadEngine();
  });

  conn.on('data', (data) => {
    W.sink.push(data, (meta, buffer) => {
      if (meta.kind === 'ocr') runJob(meta, buffer).catch((e) => log.error('job crash', e));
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
    paintStats();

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

/* ------------------------------------------------------------------ */
function setConn(kind, text) {
  const pill = $('#conn-pill');
  pill.className = `pill ${kind === 'ok' ? 'pill--ok' : kind === 'err' ? 'pill--err' : 'pill--warn'}`;
  $('#conn-text').textContent = text;
}

function paintStats() {
  $('#stat-jobs').textContent = W.jobs;
  $('#stat-chars').textContent = W.chars >= 1000 ? `${(W.chars / 1000).toFixed(1)}k` : W.chars;
  $('#stat-time').textContent = `${(W.ms / 1000).toFixed(0)}s`;
}

function paintEngine() {
  const caps = ocr.capabilities();
  $('#engine-line').textContent = `Text engine: ${W.engine} · WebGPU ${caps.webgpu ? 'available' : 'not available'} · ${caps.cores || '?'} cores`;
}

paintEngine();
window.__SB = { W, log };
