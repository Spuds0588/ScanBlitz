/* ScanBlitz — vlm.js
   A vision model that runs *on this laptop, inside the page*: transformers.js and the
   SmolVLM ONNX weights, fetched once into the browser's cache and then executed with
   WASM. No server, no account, no key, and no request that carries a page anywhere.

   Two checkpoints, one loaded at a time. Measured on the typed bed
   (`testbed/report.md`, 2026-12-03), 256M describes a captioned plate in about 20 s
   and invents a name the sheet does not carry ("Elliott", 1872), while 500M reads the
   printed title ("The schooner Ann and Elizabeth") in about 2 minutes and still
   guesses the date. A bigger model is a trade, not a free win, so the organizer
   picks; quick is the default, thorough is for a page whose title matters.

   The model itself runs in `vlm-worker.js`, a module worker, so the host page keeps
   writing pages and acking phones while a picture is being described.

   Off by default (§4). Only `material === 'graphic'` pages are described, one at a
   time, after the ack. The prompt is strict: a caption that invents a name or a date is
   worse than no caption at all.
*/

export const MODELS = {
  '256m': {
    id: 'HuggingFaceTB/SmolVLM-256M-Instruct',
    label: 'SmolVLM-256M',
    mb: 267,
    pace: 'about 20–35 s a page',
    note: 'quickest; it invents a name where the printed title is small',
    timeout: 3 * 60 * 1000,
  },
  '500m': {
    id: 'HuggingFaceTB/SmolVLM-500M-Instruct',
    label: 'SmolVLM-500M',
    mb: 489,
    pace: 'about 1–2 min a page',
    note: 'reads the printed title; about six times the time, and it still guesses dates',
    timeout: 6 * 60 * 1000,
  },
};
export const DEFAULT_MODEL = '256m';

/** The table entry for a key, falling back to the default rather than failing. */
export function modelOf(key) {
  return MODELS[key] || MODELS[DEFAULT_MODEL];
}

/* A 256M model repeats a long instruction back at you (measured: it echoed
   "Reply with one or two plain sentences…" into the caption). The bench's own
   vision prompts are one line, so keep this one line and imperative. */
const SYSTEM = 'Describe this document sheet in one sentence, transcribing any legible'
  + ' caption or title exactly. Do not guess names, places or dates.';

let worker = null;
let seq = 0;
const jobs = new Map();

/* Which checkpoint is loaded in the worker right now, so the next page can say
   whether it needs a different model before asking for a caption. */
let readyKey = null;

/* The model is ~300–500 MB of q4 weights plus its WASM context, and none of it is needed
   between pages. A worker left alone is an abandoned renderer process per tab — the thing
   that makes a dev machine crawl. Unload after a quiet minute, and on close/freeze
   (bottom of this file). */
const IDLE_MS = 60 * 1000;
let idleTimer = null;
/* A model that never answers must cost one page, not the whole session: one job at a
   time, and a hard ceiling so the queue cannot sit on a page forever. */
const LOAD_TIMEOUT_MS = 10 * 60 * 1000;
/* The page is sent as stored (up to 2400 px on its long edge). A 768 px copy was tried and
   rejected on measurements: the processor resizes whatever it gets, so a photo took the
   same ~20 s, and the smaller copy made small type *more* legible — the model then
   transcribed and invented dates (1894, 1871) that are not on the sheet. The stored page
   keeps the sentence vague ("the text is written in a standard, cursive font") but true. */

function launch() {
  if (worker) return worker;
  if (typeof Worker === 'undefined') {
    throw new Error('this browser cannot run a worker, so the local model cannot start');
  }
  worker = new Worker(new URL('vlm-worker.js', import.meta.url), { type: 'module' });
  worker.addEventListener('message', (e) => {
    const d = e.data || {};
    if (d.type === 'progress') {
      const job = jobs.get(d.id);
      if (job && job.onProgress) job.onProgress({ pct: d.pct, mb: d.mb, file: d.file });
      return;
    }
    const job = jobs.get(d.id);
    if (!job) return;
    if (job.settled) {
      /* The waiter gave up already: free the queue, but do not report a caption
         nobody asked for any more. */
      jobs.delete(d.id);
      if (job.drain) job.drain();
      return;
    }
    jobs.delete(d.id);
    if (d.ok) job.resolve(d.text);
    else job.reject(new Error(d.error || 'the local model failed'));
  });
  worker.addEventListener('messageerror', () => {
    const err = new Error('the model worker could not pass the page back');
    for (const job of jobs.values()) job.reject(err);
    jobs.clear();
  });
  worker.addEventListener('error', (e) => {
    const err = new Error(`the model worker failed to start (${e && e.message ? e.message : 'no detail'})`);
    for (const job of jobs.values()) job.reject(err);
    jobs.clear();
    worker = null;
    readyKey = null;
    clearIdle();
  });
  return worker;
}

function clearIdle() {
  clearTimeout(idleTimer);
  idleTimer = null;
}

function idleLater() {
  clearIdle();
  if (!worker) return;
  idleTimer = setTimeout(() => { dispose(); }, IDLE_MS);
}

/**
 * Unload the model now. Queued pages are rejected rather than left waiting for a worker that no
 * longer exists, and the next page loads the model again (the weights come from the browser cache).
 */
export function dispose() {
  clearIdle();
  const w = worker;
  worker = null;
  readyKey = null;
  if (!w) return;
  const err = new Error('the local model was unloaded');
  for (const job of jobs.values()) job.reject(err);
  jobs.clear();
  try { w.postMessage({ type: 'shutdown' }); } catch { /* already gone */ }
  try { w.terminate(); } catch { /* already gone */ }
}

function request(msg, transfer, onProgress, timeoutMs) {
  const w = launch();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const job = { onProgress, settled: false, drain: null, timer: null };
    /* Every answer, a caption or a failure, is the end of a burst of work: the idle clock starts
       again from it, so a model that is still in use is never unloaded under a page. The timeout
       goes with the answer, or a finished load would leave a 10-minute timer armed by itself. */
    job.resolve = (value) => {
      if (job.settled) return;
      job.settled = true;
      clearTimeout(job.timer);
      idleLater();
      resolve(value);
    };
    job.reject = (err) => {
      if (job.settled) return;
      job.settled = true;
      clearTimeout(job.timer);
      idleLater();
      reject(err);
    };
    jobs.set(id, job);
    job.timer = setTimeout(() => {
      job.reject(new Error(msg.type === 'load'
        ? 'the local model did not finish loading in time'
        : 'the local model did not answer in time'));
      /* A generation keeps running in the worker after we give up on it. Ask it to
         stop and hold the queue until it answers, or the next page hits "session
         already started" while the old one still owns the model. */
      if (msg.type === 'caption') {
        try { w.postMessage({ type: 'cancel' }); } catch { /* worker gone */ }
        const settled = new Promise((r) => { job.drain = r; });
        Promise.race([settled, new Promise((r) => setTimeout(r, 30000))])
          .finally(() => { jobs.delete(id); });
        return;
      }
      jobs.delete(id);
    }, timeoutMs);
    w.postMessage({ id, ...msg }, transfer);
  });
}

/**
 * Load a checkpoint into the worker once. Progress is reported in bytes, not a guess.
 * @param {Function|null} onProgress
 * @param {string} key '256m' or '500m'
 */
export function loadModel(onProgress, key = DEFAULT_MODEL) {
  const spec = modelOf(key);
  return request({ type: 'load', model: spec.id }, [], onProgress, LOAD_TIMEOUT_MS)
    .then((res) => { readyKey = MODELS[key] ? key : DEFAULT_MODEL; return res; });
}

/**
 * One description for one page image, on this machine.
 * @param {Blob} blob the page JPEG, as stored on disk
 * @param {{onProgress?:Function, model?:string}} opts
 * @returns {Promise<string>} one or two sentences, plain text
 */
export async function captionBlob(blob, { onProgress, model = DEFAULT_MODEL } = {}) {
  const key = MODELS[model] ? model : DEFAULT_MODEL;
  const spec = MODELS[key];
  const buffer = await blob.arrayBuffer();
  /* An unloaded model leaves a fresh worker with nothing in it, so the page loads it first rather
     than asking a stranger for a caption. Cached weights, so this is a few seconds, not 489 MB. */
  if (readyKey !== key) await loadModel(null, key);
  return request({ type: 'caption', model: spec.id, buffer, mime: 'image/jpeg' },
    [buffer], onProgress, spec.timeout);
}

/* A closed, frozen or discarded tab must take the model with it: `pagehide` fires on close and on
   bfcache, `freeze` when the browser discards the tab. Nothing here may outlive the page. */
if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => dispose());
  document.addEventListener('freeze', () => dispose());
}
