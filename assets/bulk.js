/* ScanBlitz — bulk.js
   Already-scanned files, on a laptop, into a running session.

   The phone scanner makes pages with a camera; this page makes them from files an organizer
   already has — JPEGs, PDFs, or a ZIP of images — and sends them over the same peer-to-peer link
   and the same frames a phone uses. The host still mints every document id and page sequence, and
   it still writes the bytes: this page reads files and never keeps an archive.

   Joining is a gate in front of the wizard, not a step in it: there is nothing to decide at a code
   box. After that there are two steps, because the one thing somebody can get wrong here is the
   shape of the batch — and that answer decides where the pages land. Step 2 is a workbench: the
   drop zone keeps its place and its height, the table of files grows underneath it, and Send sits
   above the table, so a stack is drop → send → drop again without the page moving under the hand.

   Two shapes only, because the host cannot be told anything finer than this:
     - one document, every file another page of it;
     - one document per file (a ZIP's images count as files, a PDF stays one document).
   Anything like "files 1-2 are one book and file 3 is another" is two batches. See bulk.html. */

import {
  Logger, wireDrawer, applyStoredTheme, copyLogs, initThemeButton, loadPeerJS, peerIdFor,
  STUN_ONLY, sendBuffer, toast, isControlFrame, escapeHtml, wireShortcuts,
} from './core.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const log = new Logger('UI');

const MAX_EDGE = 2400;             // the same long edge the phone targets
const JPEG_Q = 0.86;
const ACK_MS = 45000;
const PDF_CDN = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
const PDF_WORKER = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
const SPEED_KEY = 'sb-bulk-speed';

/* What the keys do on each step, printed under the wizard. Above the boot calls on purpose: a
   `const` reached from a function that runs at the top of the module is a dead-zone ReferenceError
   (measured twice on this page now — goStep read KEYS_HELP before it was initialised). */
const KEYS_HELP = {
  gate: '<kbd>Enter</kbd> joins once the code is typed',
  1: '<kbd>1</kbd> one document &nbsp;·&nbsp; <kbd>2</kbd> one document per file',
  2: '<kbd>A</kbd> choose files &nbsp;·&nbsp; <kbd>S</kbd> send &nbsp;·&nbsp; <kbd>C</kbd> clear the batch',
};

const B = {
  code: '',
  peer: null,
  conn: null,
  state: 'idle',           // idle | connecting | connected
  station: '',
  step: 1,                 // 1 what this batch is · 2 files and send (joining is not a step)
  seen: new Set(),         // steps visited, for the rail
  joinError: '',
  sentNote: '',
  items: [],               // {id, name, kind, state, pages[], sent, error, progress, skipped, dups}
  mode: 'separate',        // 'one' | 'separate'
  speed: true,
  sending: false,
  sentPages: 0,
  totalPages: 0,
  dupPages: 0,             // pages the host already had (exact repeats go to duplicates/)
  acks: new Map(),         // pageId -> {resolve, reject}
  docWaiters: [],          // resolved when the host mints a document
  seqByDoc: new Map(),     // docId -> last seq, so a retry continues the same document
  clearArmed: false,
  clearTimer: null,
};

/* ------------------------------------------------------------------ *
 * boot
 * ------------------------------------------------------------------ */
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

try { B.speed = localStorage.getItem(SPEED_KEY) !== 'off'; } catch { /* private mode */ }

wireUi();
wireKeys();
showGate({ focus: false });
paint();

/* ------------------------------------------------------------------ *
 * connection — the same dialler the phone uses (the host only listens)
 * ------------------------------------------------------------------ */
let attemptSeq = 0;

function superseded() {
  const e = new Error('superseded');
  e.superseded = true;
  return e;
}

function online() {
  return !!(B.conn && B.conn.open);
}

async function connect(code) {
  B.code = String(code || B.code || '').toUpperCase().trim();
  if (!B.code) throw new Error('no session code');
  if (B.state === 'connecting' || online()) return;

  const mine = ++attemptSeq;
  B.state = 'connecting';
  B.joinError = '';
  setConn('Connecting…', 'warn');
  paint();

  const Peer = await loadPeerJS();
  if (mine !== attemptSeq) throw superseded();
  try { if (B.peer) B.peer.destroy(); } catch { /* already gone */ }

  const peer = new Peer(undefined, { debug: 0, config: { iceServers: STUN_ONLY } });
  B.peer = peer;

  await new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('the signalling server did not answer')), 15000);
    peer.once('open', () => { clearTimeout(t); resolve(); });
    peer.once('error', (e) => { clearTimeout(t); reject(e || new Error('signalling error')); });
  });
  if (mine !== attemptSeq) throw superseded();

  const conn = peer.connect(peerIdFor(B.code), { reliable: true, serialization: 'binary' });
  B.conn = conn;

  conn.on('open', () => {
    if (B.conn !== conn) return;
    B.state = 'connected';
    B.joinError = '';
    setConn(`Connected · ${B.code}`, 'ok');
    /* The same hello a phone sends: the host answers with the document to append to. */
    conn.send({ t: 'hello', role: 'phone', name: 'Bulk upload', resumeDocId: null });
    log.ok('joined session', B.code);
    /* The shape question is the first thing this page asks; a batch left over from a dropped link
       reopens on the workbench instead, because its pages are still read and waiting. */
    showWork(totalPages() ? 2 : 1);
  });
  conn.on('data', (data) => onData(conn, data));
  conn.on('close', () => {
    if (B.conn !== conn) return;
    B.conn = null;
    B.state = 'idle';
    setConn('Link closed', 'err');
    /* Never strand somebody on a send screen with nowhere to send: back to the gate, files intact. */
    B.joinError = 'The link to the host closed.';
    showGate();
  });
  peer.on('error', (e) => log.warn('peer error', e && e.type ? e.type : e));
  peer.on('disconnected', () => {
    log.warn('signalling disconnected, retrying');
    try { peer.reconnect(); } catch { /* will retry on its own */ }
  });
}

function onData(conn, data) {
  if (!isControlFrame(data)) return;
  switch (data.t) {
    case 'welcome':
      B.station = data.name || '';
      log.info('station', B.station, 'document', data.docId || '');
      break;
    case 'doc': {
      const waiters = B.docWaiters.splice(0);
      for (const fn of waiters) fn(data.docId);
      break;
    }
    case 'ack': {
      const w = B.acks.get(data.pageId);
      if (w) { B.acks.delete(data.pageId); w.resolve(data); }
      break;
    }
    case 'nack': {
      const w = B.acks.get(data.pageId);
      if (w) { B.acks.delete(data.pageId); w.reject(new Error(data.reason || 'the host refused that page')); }
      break;
    }
    default:
      break;
  }
}

/** Ask the host for a document id. It mints them; this page never invents one (§2.4). */
function newDoc() {
  if (!online()) return Promise.reject(new Error('not connected'));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      B.docWaiters = B.docWaiters.filter((f) => f !== done);
      reject(new Error('the host did not answer'));
    }, 15000);
    const done = (docId) => { clearTimeout(timer); resolve(docId); };
    B.docWaiters.push(done);
    B.conn.send({ t: 'new-doc' });
  });
}

function waitAck(pageId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      B.acks.delete(pageId);
      reject(new Error('the host did not acknowledge that page'));
    }, ACK_MS);
    B.acks.set(pageId, {
      resolve: (v) => { clearTimeout(timer); resolve(v); },
      reject: (e) => { clearTimeout(timer); reject(e); },
    });
  });
}

function failedJoin(e) {
  if (e && e.superseded) return;
  const msg = e && e.message ? e.message : 'could not join';
  log.warn('join failed', msg);
  setConn('Not connected', 'err');
  B.joinError = `Could not join: ${msg}`;
  toast(msg);
  paint();
}

function setConn(text, tone = '') {
  const chip = $('#conn-chip');
  chip.textContent = text;
  chip.className = `pill${tone === 'ok' ? ' pill--ok' : tone === 'warn' ? ' pill--warn' : ''}`;
  if (tone === 'err') chip.style.color = 'var(--err)';
  else chip.style.removeProperty('color');
}

/* ------------------------------------------------------------------ *
 * the wizard
 * ------------------------------------------------------------------ */
/** The gate in front of the wizard. Joining is not a step, so it has no chip and no number. */
function showGate(opts = {}) {
  for (const el of $$('.step')) el.hidden = true;
  $('#workbench').hidden = true;
  $('#gate').hidden = false;
  $('#keys').hidden = !B.speed;
  $('#keys-line').innerHTML = KEYS_HELP.gate;
  paint();
  if (opts.focus === false) return;
  $('#code').focus({ preventScroll: true });
}

/** In the wizard. Step 1 asks the shape; step 2 is the workbench that never moves. */
function showWork(step) {
  $('#gate').hidden = true;
  $('#workbench').hidden = false;
  goStep(step, { focus: false });
}

function goStep(n, opts = {}) {
  const step = Math.min(2, Math.max(1, Math.round(Number(n) || 1)));
  B.step = step;
  B.seen.add(step);

  for (const el of $$('.step')) el.hidden = Number(el.dataset.step) !== step;
  for (const chip of $$('.stepchip')) {
    const num = Number(chip.dataset.step);
    if (num === step) {
      chip.setAttribute('aria-current', 'step');
      delete chip.dataset.done;
    } else {
      chip.removeAttribute('aria-current');
      if (B.seen.has(num)) chip.dataset.done = '1';
      else delete chip.dataset.done;
    }
  }

  $('#keys-line').innerHTML = KEYS_HELP[step] || '';
  paint();

  if (opts.focus === false) return;
  const head = $(`#step-${step} h2`);
  if (head) head.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'auto' });
}

/** Picking a shape is the answer to step 1, so it moves the wizard on to the workbench. */
function pickMode(mode) {
  if (mode !== 'one' && mode !== 'separate') return false;
  B.mode = mode;
  log.info('batch shape', mode);
  paint();
  goStep(2);
  return true;
}

/* ------------------------------------------------------------------ *
 * reading files into pages
 * ------------------------------------------------------------------ */
function kindOf(file) {
  const name = (file.name || '').toLowerCase();
  const type = (file.type || '').toLowerCase();
  if (type === 'application/pdf' || name.endsWith('.pdf')) return 'pdf';
  if (type === 'application/zip' || type === 'application/x-zip-compressed' || name.endsWith('.zip')) return 'zip';
  if (type.startsWith('image/') || /\.(jpe?g|png|webp|gif|bmp)$/.test(name)) return 'image';
  return 'other';
}

function totalPages() {
  return B.items.reduce((n, it) => n + it.pages.length, 0);
}

async function addFiles(list) {
  const files = [...(list || [])];
  if (!files.length) return;
  log.info('added', files.length, 'file(s)');
  B.sentNote = '';                       // a new batch is under way; the last send's note can go
  for (const f of files) {
    const item = {
      id: `it-${B.items.length + 1}-${Date.now().toString(36)}`,
      name: f.name || 'unnamed',
      kind: kindOf(f),
      state: 'reading',
      pages: [],
      sent: 0,
      error: '',
      progress: '',
      skipped: 0,
      dups: 0,
      docId: '',
    };
    B.items.push(item);
    paint();
    /* One file at a time on purpose: a batch of PDFs decoded together is a memory spike. */
    await readFile(f, item);
  }
  /* No navigation: the zone stays where it is and the rows appear under it, so a stack is
     drop → send → drop again with the pointer never losing its place. */
  paint();
}

async function readFile(file, item) {
  try {
    if (item.kind === 'image') {
      item.pages = [{ name: item.name, blob: await imageToJpeg(file) }];
    } else if (item.kind === 'pdf') {
      item.pages = await pdfToPages(file, item);
    } else if (item.kind === 'zip') {
      item.pages = await zipToPages(file, item);
    } else {
      throw new Error(`not an image, PDF or ZIP (${file.type || 'unknown type'})`);
    }
    if (!item.pages.length) throw new Error('no pages found inside');
    item.state = 'ready';
    item.progress = '';
    log.ok('read', item.name, item.pages.length, 'page(s)');
  } catch (e) {
    item.state = 'error';
    item.error = e && e.message ? e.message : String(e);
    log.warn('could not read', item.name, item.error);
  }
}

function fitCanvas(width, height) {
  const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d', { alpha: false });
  /* Fill white first: a PNG with transparency would otherwise encode its clear pixels black. */
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, ctx };
}

function canvasToJpeg(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('could not encode that page'))),
      'image/jpeg',
      JPEG_Q,
    );
  });
}

async function imageToJpeg(blob) {
  let bmp;
  try {
    bmp = await createImageBitmap(blob);
  } catch {
    throw new Error('that image could not be opened');
  }
  const { canvas, ctx } = fitCanvas(bmp.width, bmp.height);
  ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
  if (bmp.close) bmp.close();
  return canvasToJpeg(canvas);
}

/* ---- PDF ------------------------------------------------------------------------------- */
let pdfjsReady = null;

function loadPdfjs() {
  if (!pdfjsReady) {
    pdfjsReady = import(PDF_CDN)
      .then((mod) => {
        mod.GlobalWorkerOptions.workerSrc = PDF_WORKER;
        log.info('pdf reader loaded');
        return mod;
      })
      .catch((e) => {
        pdfjsReady = null;
        throw new Error(`the PDF reader could not load (${e && e.message ? e.message : 'offline'})`);
      });
  }
  return pdfjsReady;
}

async function pdfToPages(file, item) {
  const pdfjs = await loadPdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false }).promise;
  try {
    if (doc.numPages > 400) throw new Error(`that PDF has ${doc.numPages} pages — split it into smaller files`);
    const out = [];
    for (let n = 1; n <= doc.numPages; n += 1) {
      item.progress = `page ${n} of ${doc.numPages}`;
      paintStatus();
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(4, MAX_EDGE / Math.max(base.width, base.height));
      const view = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(view.width));
      canvas.height = Math.max(1, Math.round(view.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: view }).promise;
      page.cleanup();
      out.push({ name: `${item.name} p${n}`, blob: await canvasToJpeg(canvas) });
    }
    return out;
  } finally {
    try { await doc.destroy(); } catch { /* already gone */ }
  }
}

/* ---- ZIP -------------------------------------------------------------------------------
   A minimal reader: the central directory says what is inside, `DecompressionStream` runs the
   deflate. No library for a file format that has not changed since 1993. */
function readZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  const floor = Math.max(0, bytes.length - 22 - 0xffff);
  for (let i = bytes.length - 22; i >= floor; i -= 1) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('that file is not a readable ZIP');
  const count = dv.getUint16(eocd + 10, true);
  const cdSize = dv.getUint32(eocd + 12, true);
  const cdOffset = dv.getUint32(eocd + 16, true);
  if (cdOffset + cdSize > bytes.length) throw new Error('that ZIP is truncated');

  const entries = [];
  let p = cdOffset;
  for (let i = 0; i < count; i += 1) {
    if (p + 46 > bytes.length || dv.getUint32(p, true) !== 0x02014b50) break;
    const flags = dv.getUint16(p + 8, true);
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const size = dv.getUint32(p + 24, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (flags & 1) throw new Error('that ZIP is password-protected');
    entries.push({ name, method, compSize, size, local });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function unzipEntry(bytes, entry) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = entry.local;
  if (at + 30 > bytes.length || dv.getUint32(at, true) !== 0x04034b50) {
    throw new Error(`bad ZIP entry: ${entry.name}`);
  }
  const nameLen = dv.getUint16(at + 26, true);
  const extraLen = dv.getUint16(at + 28, true);
  const start = at + 30 + nameLen + extraLen;
  if (!entry.compSize && entry.size) throw new Error(`ZIP entry has no stored size: ${entry.name}`);
  const raw = bytes.subarray(start, start + entry.compSize);
  if (entry.method === 0) return raw;
  if (entry.method !== 8) throw new Error(`unsupported ZIP compression (${entry.method}): ${entry.name}`);
  if (typeof DecompressionStream !== 'function') throw new Error('this browser cannot unzip files');
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function zipToPages(file, item) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const entries = readZip(bytes);
  const images = entries.filter((e) => !e.name.endsWith('/')
    && !e.name.startsWith('__MACOSX/')
    && /\.(jpe?g|png|webp)$/i.test(e.name));
  if (!images.length) throw new Error('no images inside that ZIP');
  item.skipped = entries.filter((e) => !images.includes(e)).length;
  const out = [];
  for (const [i, entry] of images.entries()) {
    item.progress = `image ${i + 1} of ${images.length}`;
    paintStatus();
    const raw = await unzipEntry(bytes, entry);
    out.push({ name: entry.name.split('/').pop(), blob: await imageToJpeg(new Blob([raw])) });
  }
  return out;
}

/* ------------------------------------------------------------------ *
 * sending
 * ------------------------------------------------------------------ */
function pendingPages() {
  return B.items.reduce((n, it) => n + Math.max(0, it.pages.length - it.sent), 0);
}

function readyItems() {
  return B.items.filter((it) => it.pages.length && it.sent < it.pages.length);
}

function pageId() {
  return `bulk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

async function sendBatch() {
  if (B.sending) return;
  if (!online()) { toast('Join the session first.'); showGate(); return; }
  const queue = readyItems();
  if (!queue.length) { toast('Nothing waiting to send.'); return; }

  B.sending = true;
  B.totalPages = pendingPages();
  B.sentPages = 0;
  B.dupPages = 0;
  $('#bar').hidden = false;
  paint();

  try {
    for (const item of queue) {
      if (!online()) throw new Error('the link closed');
      /* One document per file: mint a document for this item (and keep it, so a retry after a
         dropped link lands in the same document instead of a new one). */
      if (B.mode === 'separate') item.docId = item.docId || await newDoc();
      else B.batchDocId = B.batchDocId || await newDoc();
      const docId = B.mode === 'separate' ? item.docId : B.batchDocId;

      for (let i = item.sent; i < item.pages.length; i += 1) {
        if (!online()) throw new Error('the link closed');
        const page = item.pages[i];
        const seq = (B.seqByDoc.get(docId) || 0) + 1;
        const id = pageId();
        const buf = await page.blob.arrayBuffer();
        await sendBuffer(B.conn, buf, {
          id,
          kind: 'page',
          docId,
          seq,
          capturedAt: new Date().toISOString(),
          quality: JPEG_Q,
        });
        const ack = await waitAck(id);
        B.seqByDoc.set(docId, seq);
        item.sent = i + 1;
        B.sentPages += 1;
        /* The host recognises a page it already has and keeps the new copy aside rather than
           duplicating it in the document. Say so — "landed" and "landed as a repeat" differ. */
        if (ack && ack.duplicate) {
          item.dups = (item.dups || 0) + 1;
          B.dupPages += 1;
          log.warn('host already had that page', item.name, 'page', i + 1, '→', ack.path || 'duplicates/');
        }
        paintStatus();
      }
      item.state = item.sent >= item.pages.length ? 'sent' : 'ready';
      item.progress = '';
      log.ok('sent', item.name, item.sent, 'page(s)', 'to', docId);
      paint();
    }

    B.sending = false;
    const docs = B.mode === 'separate'
      ? new Set(queue.filter((it) => it.docId).map((it) => it.docId)).size
      : 1;
    B.sentNote = `${B.totalPages} page${B.totalPages === 1 ? '' : 's'} sent`
      + `${docs ? ` in ${docs} document${docs === 1 ? '' : 's'}` : ''}.`
      + (B.dupPages
        ? ` ${B.dupPages} of them the host already had — kept in duplicates/, nothing was thrown away.`
        : '')
      + ' Drop the next batch, or close this tab.';
    log.ok('batch sent', B.totalPages, 'page(s)');
    /* The batch is on the host and this page stays exactly where it is: the zone has not moved,
       so the next stack goes straight in. The shape is still the answer given a moment ago, and
       "Change what this batch is" is one button away when it is not. */
    clearBatch({ keepNote: true });
    paint();
  } catch (e) {
    const left = pendingPages();
    log.warn('send stopped', e && e.message ? e.message : e);
    $('#status').textContent = `Stopped: ${e && e.message ? e.message : 'the link failed'}.`
      + ` ${left} page${left === 1 ? '' : 's'} still to send — press Send to try again.`;
    toast('Send stopped — the pages are still here.');
    B.sending = false;
    paint();
  }
}

/* ------------------------------------------------------------------ *
 * clearing
 * ------------------------------------------------------------------ */
function clearBatch(opts = {}) {
  B.items = [];
  B.sentPages = 0;
  B.totalPages = 0;
  B.dupPages = 0;
  B.batchDocId = '';
  B.seqByDoc.clear();
  B.clearArmed = false;
  clearTimeout(B.clearTimer);
  $('#bar').hidden = true;
  $('#bar-fill').style.width = '0%';
  $('#status').textContent = '';
  if (!opts.keepNote) B.sentNote = '';
  log.info('batch cleared');
  paint();
}

/** Clear is one press once everything is sent, two presses when pages would be lost. */
function clearPress() {
  if (B.sending) return false;
  if (pendingPages() === 0 || B.clearArmed) {
    clearBatch();
    return true;
  }
  B.clearArmed = true;
  clearTimeout(B.clearTimer);
  B.clearTimer = setTimeout(() => { B.clearArmed = false; paint(); }, 5000);
  paint();
  return true;
}

/* ------------------------------------------------------------------ *
 * wiring
 * ------------------------------------------------------------------ */
function wireUi() {
  $('#join-card').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = ($('#code').value || '').trim().toUpperCase();
    if (code.length < 4) { toast('Enter the 6-character code'); return; }
    try { await connect(code); } catch (err) { failedJoin(err); }
  });

  $('#mode-one').addEventListener('click', () => pickMode('one'));
  $('#mode-separate').addEventListener('click', () => pickMode('separate'));

  $('#speed').addEventListener('change', (e) => {
    B.speed = !!e.currentTarget.checked;
    try { localStorage.setItem(SPEED_KEY, B.speed ? 'on' : 'off'); } catch { /* private mode */ }
    paint();
  });

  $('#pick-btn').addEventListener('click', () => $('#file-input').click());
  $('#file-input').addEventListener('change', (e) => {
    const files = e.currentTarget.files;
    addFiles(files).catch((err) => log.warn('add failed', err && err.message));
    e.currentTarget.value = '';
  });

  const drop = $('#drop');
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.dataset.over = '1'; });
  drop.addEventListener('dragleave', () => { delete drop.dataset.over; });
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    delete drop.dataset.over;
    addFiles(e.dataTransfer && e.dataTransfer.files).catch((err) => log.warn('drop failed', err && err.message));
  });
  /* A file dropped an inch off the zone must not navigate the page away from the batch. */
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => e.preventDefault());

  $('#back-2').addEventListener('click', () => goStep(1));
  $('#send-btn').addEventListener('click', () => sendBatch());
  $('#clear-btn').addEventListener('click', () => clearPress());

  /* Losing a dropped batch to a stray Ctrl+W would be a bad afternoon. */
  window.addEventListener('beforeunload', (e) => {
    if (B.sending || pendingPages() > 0) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
}

/**
 * Speed mode is the whole point of this page: A adds, S moves on, C clears, 1/2 answer step 2.
 * Each key means the one obvious thing on the step in front of you, and nothing at all elsewhere.
 */
function wireKeys() {
  wireShortcuts({
    a: () => {
      if (B.step !== 2 || $('#workbench').hidden) return false;
      $('#file-input').click();
      return true;
    },
    s: () => {
      if (B.step !== 2 || $('#send-btn').disabled) return false;
      sendBatch();
      return true;
    },
    c: () => {
      if (B.step !== 2 || $('#clear-btn').disabled) return false;
      return clearPress();
    },
    1: () => (B.step === 2 ? pickMode('one') : false),
    2: () => (B.step === 2 ? pickMode('separate') : false),
  }, { allow: () => B.speed && !document.querySelector('dialog[open]') });
}

/* ------------------------------------------------------------------ *
 * paint
 * ------------------------------------------------------------------ */
function paint() {
  document.body.classList.toggle('no-speed', !B.speed);
  const speedBox = $('#speed');
  if (speedBox && speedBox.checked !== B.speed) speedBox.checked = B.speed;
  $('#keys').hidden = !B.speed;

  $('#mode-one').setAttribute('aria-pressed', B.mode === 'one' ? 'true' : 'false');
  $('#mode-separate').setAttribute('aria-pressed', B.mode === 'separate' ? 'true' : 'false');
  $('#shape-note').textContent = B.mode === 'one'
    ? 'One document — every file you add is another page of it, in the order listed.'
    : 'One document per file — each file starts its own document at page 1.';

  paintFiles();
  paintStatus();

  const pages = totalPages();
  const bad = B.items.filter((it) => it.state === 'error').length;
  const reading = B.items.some((it) => it.state === 'reading');
  $('#total-pill').textContent = `${pages} page${pages === 1 ? '' : 's'}`;
  $('#empty-note').hidden = B.items.length > 0;

  const docs = B.mode === 'separate'
    ? B.items.filter((it) => it.pages.length).length
    : (pages ? 1 : 0);
  $('#plan').textContent = pages
    ? `${docs} document${docs === 1 ? '' : 's'} · ${pages} page${pages === 1 ? '' : 's'}`
    : 'Nothing to send yet';

  setNote($('#sent-note'), B.sentNote);
  const waiting = [];
  if (B.joinError) waiting.push(B.joinError);
  if (pages) {
    waiting.push(`${pages} page${pages === 1 ? '' : 's'} ${pages === 1 ? 'is' : 'are'} still in this browser`
      + ' — join again and they can be sent.');
  } else if (bad) {
    waiting.push(`${bad} file${bad === 1 ? '' : 's'} could not be read.`);
  }
  setNote($('#gate-note'), waiting.join(' '));
  const gatePill = $('#gate-pill');
  if (gatePill) {
    gatePill.textContent = B.state === 'connecting' ? 'Joining…' : B.state === 'connected' ? 'Joined' : 'Not joined';
    gatePill.className = `pill${B.state === 'connected' ? ' pill--ok' : B.state === 'connecting' ? ' pill--warn' : ''}`;
  }

  const wait = pendingPages();
  /* Send waits for the reader: a batch half-decoded must never be sent as "whatever is ready". */
  $('#send-btn').disabled = !online() || B.sending || wait === 0 || reading;
  $('#send-btn').firstChild.textContent = B.sending ? 'Sending… ' : 'Send to the host';
  $('#clear-btn').disabled = B.sending || B.items.length === 0;
  $('#clear-btn').firstChild.textContent = B.clearArmed
    ? `Press again to clear ${wait} unsent page${wait === 1 ? '' : 's'} `
    : 'Clear this batch';
  $('#clear-btn').classList.toggle('btn--danger', B.clearArmed);
}

function setNote(el, text) {
  if (!el) return;
  el.textContent = text || '';
  el.hidden = !text;
}

function paintFiles() {
  const box = $('#files');
  const table = $('#ftable');
  if (table) table.hidden = B.items.length === 0;
  box.innerHTML = B.items.map((it) => {
    const total = it.pages.length;
    const state = it.state;
    const label = state === 'reading' ? (it.progress || 'reading…')
      : state === 'ready' ? `${total} page${total === 1 ? '' : 's'} ready`
        : state === 'sent' ? `${it.sent} of ${total} sent${it.dups ? ` · ${it.dups} repeat${it.dups === 1 ? '' : 's'}` : ''}`
          : state === 'error' ? 'could not read'
            : state === 'sending' ? `${it.sent} of ${total} sent`
              : `${total} page${total === 1 ? '' : 's'}`;
    const kind = it.kind === 'pdf' ? 'PDF' : it.kind === 'zip' ? 'ZIP' : it.kind === 'image' ? 'image' : 'file';
    return `<tr data-state="${escapeHtml(state)}">
      <td title="${escapeHtml(it.name)}">${escapeHtml(it.name)} <span class="ftable__kind">${kind}</span></td>
      <td>${escapeHtml(label)}</td>
      <td><span class="pill${state === 'sent' ? ' pill--ok' : state === 'error' ? ' pill--warn' : ''}">${escapeHtml(state)}</span></td>
    </tr>`
      + (it.error ? `<tr class="ftable__err"><td colspan="3">${escapeHtml(it.error)}</td></tr>` : '')
      + (it.skipped ? `<tr class="ftable__err"><td colspan="3" class="dimmer">${it.skipped} other file(s) in the ZIP were ignored</td></tr>` : '');
  }).join('');
}

function paintStatus() {
  const done = B.sentPages;
  const total = B.totalPages || pendingPages();
  const pct = total ? Math.round((done / total) * 100) : 0;
  $('#bar-fill').style.width = `${pct}%`;
  $('#bar').setAttribute('aria-valuenow', String(pct));

  const reading = B.items.find((it) => it.state === 'reading');
  const bad = B.items.filter((it) => it.state === 'error').length;
  const pages = totalPages();
  let three = '';
  if (reading) three = `Reading ${reading.name} — ${reading.progress || 'working'}`;
  else if (pages) {
    three = `${pages} page${pages === 1 ? '' : 's'} read from ${B.items.filter((it) => it.pages.length).length}`
      + ` file${B.items.filter((it) => it.pages.length).length === 1 ? '' : 's'}`
      + `${bad ? ` · ${bad} file${bad === 1 ? '' : 's'} skipped` : ''}.`;
  } else if (bad) three = `${bad} file${bad === 1 ? '' : 's'} could not be read — the reason is on its row.`;

  /* the table is repainting itself as the reader works through the files */
  if ($('#read-status')) $('#read-status').textContent = three;
  if (B.sending) $('#status').textContent = `Sending ${done} of ${total} page${total === 1 ? '' : 's'}…`;
}

/* A `?host=CODE` link from the host joins by itself. This sits at the bottom on purpose: the
   connection helpers are `const`/`let` declarations, and calling one from the top of the module
   hit the temporal dead zone (measured: "Cannot access 'attemptSeq' before initialization"). */
const hostParam = new URL(location.href).searchParams.get('host');
if (hostParam) {
  $('#code').value = hostParam.toUpperCase();
  connect(hostParam).catch((e) => failedJoin(e));
}

/* handles for the headed test harness */
window.__SB = {
  B, addFiles, sendBatch, clearBatch, connect, readZip, unzipEntry, goStep, pickMode,
  setMode: pickMode, totalPages, pendingPages, showGate, showWork,
};
