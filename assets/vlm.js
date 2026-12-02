/* ScanBlitz — vlm.js
   A vision model that runs *on this laptop, inside the page*: transformers.js and the
   SmolVLM-256M-Instruct ONNX weights (q4), fetched once into the browser's cache and
   then executed with WebGPU, or WASM where there is no adapter. No server, no account,
   no key, and no request that carries a page anywhere.

   The model itself runs in `vlm-worker.js`, a module worker, so the host page keeps
   writing pages and acking phones while a picture is being described.

   Off by default (§4). Only `material === 'graphic'` pages are described, one at a
   time, after the ack. The prompt is strict: a caption that invents a name or a date is
   worse than no caption at all.
*/

export const MODEL_ID = 'HuggingFaceTB/SmolVLM-256M-Instruct';
export const MODEL_LABEL = 'SmolVLM-256M';

const SYSTEM = [
  'You describe a photograph of a document for an archive catalogue.',
  'Reply with one or two plain sentences: what the sheet is and what it shows.',
  'Transcribe any legible caption, title, legend, plate number or scale bar exactly as printed.',
  'Never guess a name of a person or a place, a date, or a number that is not legible.',
  'If there is no legible text, describe what the image shows and say that no text is legible.',
  'No preamble, no bullet points, no markdown.',
].join(' ');

let worker = null;
let seq = 0;
const jobs = new Map();
/* A model that never answers must cost one page, not the whole session: one job at a
   time, and a hard ceiling so the queue cannot sit on a page forever. */
const LOAD_TIMEOUT_MS = 10 * 60 * 1000;
const CAPTION_TIMEOUT_MS = 3 * 60 * 1000;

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
  });
  return worker;
}

function request(msg, transfer, onProgress, timeoutMs) {
  const w = launch();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      jobs.delete(id);
      /* The worker may still be inside the call; this only frees the queue. */
      reject(new Error(msg.type === 'load'
        ? 'the local model did not finish loading in time'
        : 'the local model did not answer in time'));
    }, timeoutMs);
    const settle = (fn) => (value) => { clearTimeout(timer); fn(value); };
    jobs.set(id, { resolve: settle(resolve), reject: settle(reject), onProgress });
    w.postMessage({ id, ...msg }, transfer);
  });
}

/** Load the model into the worker once. Progress is reported in bytes, not a guess. */
export function loadModel(onProgress) {
  return request({ type: 'load' }, [], onProgress, LOAD_TIMEOUT_MS);
}

/**
 * One description for one page image, on this machine.
 * @param {Blob} blob the page JPEG, as stored on disk
 * @param {{brief?:string, onProgress?:Function}} opts
 * @returns {Promise<string>} one or two sentences, plain text
 */
export async function captionBlob(blob, { brief = '', onProgress } = {}) {
  const system = brief
    ? `${SYSTEM} This collection is: ${String(brief).slice(0, 200)}.`
    : SYSTEM;
  const buffer = await blob.arrayBuffer();
  return request({ type: 'caption', buffer, mime: 'image/jpeg', system }, [buffer], onProgress, CAPTION_TIMEOUT_MS);
}
