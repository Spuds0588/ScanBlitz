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
  peerIdFor, BufferSink, STUN_ONLY, toast, isControlFrame, escapeHtml, wireShortcuts,
} from './core.js';
import * as ocr from './ocr.js';
import { MATERIALS, REASONS, materialLabel, verdictSentence, lookDetail } from './audit.js';

/* The picture model is ~265 MB and only loaded if the person ticks "Also describe pictures": it is
   the heaviest thing this laptop can be asked to do, so it is never a surprise download. */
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
  busy: false,
  engine: 'not loaded',
  /* off | loading | ready | failed — the picture model, announced to the Host as `capable`. */
  caption: 'off',
  captions: 0,
  /* 'ocr' reads pages; 'review' puts them in front of the person at this laptop. */
  mode: 'ocr',
  job: null,
  url: null,
  checked: false,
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
  clearReview();
  W.conn = null;
  W.peer = null;
  W.history = [];
  $('#status-card').hidden = true;
  $('#work-card').hidden = true;
  $('#dash-card').hidden = true;
  paintStats();
  paintDash();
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
    conn.send({ t: 'hello', role: 'worker', mode: W.mode });
    $('#join-form').hidden = true;
    $('#status-card').hidden = false;
    $('#work-card').hidden = false;
    $('#dash-card').hidden = false;
    paintStats();
    paintDash();
    setConn('ok', 'Connected');
    if (W.mode === 'ocr') loadEngine();
    if ($('#cap-opt') && $('#cap-opt').checked) startCaptions();
  });

  conn.on('data', (data) => {
    W.sink.push(data, (meta, buffer) => {
      if (meta.kind === 'ocr') runJob(meta, buffer).catch((e) => log.error('job crash', e));
      else if (meta.kind === 'caption') runCaption(meta, buffer).catch((e) => log.error('caption crash', e));
      else if (meta.kind === 'review') showReview(meta, buffer);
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
 * describing pictures — the one job that costs the Host minutes a page
 *
 * The Host asks only after this laptop says the model is loaded, so a download never parks its
 * queue. The page arrives as stored, the sentence goes back, and the image is dropped here.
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
  /* The first card counts whatever this laptop is doing now: reads in Read text mode, verdicts in
     Check pages mode. One tally, two labels — never a number that claims work nobody did. */
  const checked = W.history.filter((h) => h.kind === 'check' || h.kind === 'skip').length;
  const review = W.mode === 'review';
  $('#stat-jobs').textContent = review ? checked : W.jobs + W.captions;
  const jobsLabel = $('#stat-jobs-label');
  if (jobsLabel) {
    jobsLabel.textContent = review
      ? 'Pages checked'
      : W.captions ? 'Pages handled' : 'Pages read';
  }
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

/* ------------------------------------------------------------------ *
 * manual review — a person at this laptop says what the sheet is
 *
 * The Host sends the page as stored plus what it thinks and why it is unsure: the reason,
 * the recognised words and confidence, and any private text it found. Nothing here reads
 * the image; the answer goes back as `{ t:'verdict' }` and the Host writes it to the
 * archive with this laptop's name on it.
 * ------------------------------------------------------------------ */
function setMode(mode) {
  W.mode = mode === 'review' ? 'review' : 'ocr';
  for (const sel of ['#mode-ocr', '#mode-review']) {
    const b = $(sel);
    if (b) b.setAttribute('aria-pressed', String(b.dataset.mode === W.mode));
  }
  const line = $('#mode-line');
  if (line) {
    line.textContent = W.mode === 'review'
      ? 'Showing pages to you. Nothing is read automatically — you say what each sheet is.'
      : 'Reading the text off each page the Host sends.';
  }
  if (W.conn && W.conn.open) {
    try { W.conn.send({ t: 'worker', mode: W.mode }); } catch { /* link gone */ }
  }
  const capRow = $('#cap-row');
  if (capRow) capRow.hidden = W.mode === 'review';
  if (W.mode === 'ocr' && W.engine !== 'ready') loadEngine();
  if (W.mode === 'review') clearReview();
  paintEngine();
  paintStats();
}

function showReview(meta, buffer) {
  clearReview();
  W.job = meta;
  W.checked = false;
  const blob = new Blob([buffer], { type: 'image/jpeg' });
  W.url = URL.createObjectURL(blob);

  $('#review-img').src = W.url;
  $('#review-img').alt = `Page ${meta.seq || '?'} of ${meta.docId || 'the document'}`;
  $('#review-why').textContent = REASONS[meta.reason] || 'A person should look at this page';
  $('#review-meta').textContent = `${meta.docId || ''} · page ${meta.seq || '?'}`
    + ` · ${meta.words || 0} words · confidence ${meta.conf || 0}`;
  $('#review-flags').innerHTML = (meta.flags || []).length
    ? meta.flags.map((f) => `<div class="review__flag"><strong class="small">${escapeHtml(f.label)}</strong>`
      + `<span class="small dimmer">${escapeHtml(f.excerpt || '')}</span></div>`).join('')
    : '';
  const look = meta.look || {};
  $('#review-auto').textContent = verdictSentence({
    material: meta.material, words: meta.words || 0, conf: meta.conf || 0,
  }) + (look.manual ? ' Already set by hand; this page only needs the privacy check.' : '');
  if ($('#review-nums')) $('#review-nums').textContent = lookDetail(look);
  const read = (meta.text || '').trim();
  const textWrap = $('#review-text-wrap');
  if (textWrap) {
    textWrap.hidden = !read;
    if (!textWrap.hidden) $('#review-text').textContent = read;
  }
  const wrap = $('#review-imgwrap');
  if (wrap && !wrap.dataset.zoomWired) {
    wrap.dataset.zoomWired = '1';
    wrap.addEventListener('click', () => wrap.classList.toggle('review__img--zoom'));
  }
  /* The number on the card is the key that presses it. */
  $('#review-mats').innerHTML = MATERIALS.map((m, i) => `<button type="button" class="btn review__mat has-key"`
    + ` data-mat="${m.id}" aria-pressed="${meta.material === m.id}">`
    + `<kbd class="kbd kbd--corner">${i + 1}</kbd>`
    + `<strong>${escapeHtml(m.label)}</strong>`
    + `<span class="small dimmer">${escapeHtml(m.hint)}</span></button>`).join('');
  $('#review-checked').hidden = !(meta.flags || []).length;
  $('#review-skip').hidden = false;
  $('#review-card').hidden = false;
  setConn('busy', 'A page is waiting for you');
  log.info('review job arrived', meta.pageId, meta.reason || '');
}

function clearReview() {
  if (W.url) { URL.revokeObjectURL(W.url); W.url = null; }
  W.job = null;
  W.checked = false;
  const card = $('#review-card');
  if (card) card.hidden = true;
  const img = $('#review-img');
  if (img) img.removeAttribute('src');
  const why = $('#review-why');
  if (why) why.textContent = 'Needs a look';
}

function hitButton(btn) {
  if (!btn || btn.disabled || btn.hidden) return false;
  btn.click();
  return true;
}

/** The Nth answer card, if the wizard is showing one. */
function cardKey(index) {
  return hitButton([...document.querySelectorAll('#review-mats [data-mat]')][index]);
}

function answerReview(material = '', { skip = false, checked = W.checked } = {}) {
  const job = W.job;
  if (!job) return;
  try {
    W.conn.send({
      t: 'verdict',
      jobId: job.jobId,
      pageId: job.pageId,
      material,
      checked: !!checked,
      skip: !!skip,
    });
  } catch { /* host gone; the answer is lost either way */ }
  log.ok('answered', job.pageId, skip ? 'skipped' : (material || 'checked only'));
  pushHistory({
    page: `${job.docId || ''} p${job.seq || ''}`.trim(),
    what: skip ? 'Skipped — left for the Host'
      : material ? `Marked ${materialLabel(material).toLowerCase()}`
        : checked ? 'Private text cleared' : 'Answered',
    took: '—',
    kind: skip ? 'skip' : 'check',
  });
  clearReview();
  setConn('ok', 'Connected');
}

function wireReview() {
  const ocrBtn = $('#mode-ocr');
  const revBtn = $('#mode-review');
  if (ocrBtn) ocrBtn.addEventListener('click', () => setMode('ocr'));
  if (revBtn) revBtn.addEventListener('click', () => setMode('review'));
  const mats = $('#review-mats');
  if (mats) {
    mats.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-mat]');
      if (btn) answerReview(btn.dataset.mat);
    });
  }
  const checked = $('#review-checked');
  if (checked) checked.addEventListener('click', () => answerReview('', { checked: true }));
  const skip = $('#review-skip');
  if (skip) skip.addEventListener('click', () => answerReview('', { skip: true }));

  /* The checking laptop is a keyboard job too: 1–4 the sheet, Y the privacy flag, S to skip.
     One binding for the whole page; the handlers look the buttons up when the key is pressed. */
  wireShortcuts({
    1: () => cardKey(0),
    2: () => cardKey(1),
    3: () => cardKey(2),
    4: () => cardKey(3),
    y: () => hitButton($('#review-checked')),
    s: () => hitButton(skip),
  });
}
wireReview();

$('#cap-opt').addEventListener('change', (e) => {
  if (e.currentTarget.checked) {
    startCaptions();
  } else {
    /* The model stays loaded (it is already cached); we just stop offering the work. */
    if (W.caption === 'ready') { W.caption = 'off'; announceCaption('off'); }
    paintPicLine('');
  }
});

paintEngine();
paintStats();
paintDash();
window.__SB = { W, log, setMode, showReview, answerReview, paintDash, pushHistory };
