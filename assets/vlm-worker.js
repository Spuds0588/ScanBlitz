/* ScanBlitz — vlm-worker.js
   SmolVLM runs here, in a module worker, so the host page keeps writing pages
   and acking phones while a picture is described.

   Two checkpoints, named by the page in every message (`model`). One at a time: a
   different model disposes the previous one before its weights are read, because two
   q4 checkpoints plus their WASM contexts do not fit in an ordinary laptop's tab.

   The call shape is the one proven in Local-AI-Test-Bench's vision adapter
   (`adapterVision`): `AutoProcessor` + `AutoModelForImageTextToText`, the declared
   `text-image` processor argument order with a fallback, a `TextStreamer`, and
   `add_special_tokens: false`. SmolVLM-256M is in that bench's CPU class, so it
   runs on WASM here (§4: this is the host laptop's work, not the phones').

   Messages in:  {id, type: 'load', model}
                 {id, type: 'caption', model, buffer, mime}
   Messages out: {type: 'progress', id, pct, mb, file}
                 {id, ok: true, text} | {id, ok: false, error}
*/
const DEFAULT_MODEL = 'HuggingFaceTB/SmolVLM-256M-Instruct';
const CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.1';
const MAX_NEW_TOKENS = 140;
const MAX_TEXT = 600;

/* A 256M model repeats a long instruction back at you (measured: it echoed
   "Reply with one or two plain sentences…" into the caption). The bench's own
   vision prompts are one line, so keep this one line and imperative. */
const SYSTEM = 'Describe this document sheet in one sentence, transcribing any legible'
  + ' caption or title exactly. Do not guess names, places or dates.';

let tf = null;
/* The loaded checkpoint: {id, processor, lm}. Null when nothing is loaded. */
let model = null;
/* A load in flight, and whose it is, so two callers never load two models at once. */
let loading = null;
let loadingId = null;
let activeId = null;
let stopping = null;

async function getTf() {
  if (!tf) tf = await import(/* @vite-ignore */ CDN);
  return tf;
}

function report(x) {
  if (!x || !activeId) return;
  if (x.status === 'progress' && x.total) {
    self.postMessage({
      type: 'progress',
      id: activeId,
      file: x.file,
      pct: Math.max(0, Math.min(100, Math.round((100 * x.loaded) / x.total))),
      mb: x.total / 1e6,
    });
  } else if (x.status === 'initiate' && x.file) {
    self.postMessage({ type: 'progress', id: activeId, file: x.file, pct: 0, mb: 0 });
  }
}

function loadOnce(modelId) {
  const id = modelId || DEFAULT_MODEL;
  if (model && model.id === id) return Promise.resolve();
  if (loading) return loading.then(() => loadOnce(id), () => loadOnce(id));
  loadingId = id;
  loading = (async () => {
    const t = await getTf();
    /* Give the previous checkpoint back before reading the next one: one model at a
       time is the whole reason this is a worker with an explicit unload. */
    const old = model;
    model = null;
    if (old && old.lm && old.lm.dispose) {
      try { old.lm.dispose(); } catch { /* already gone */ }
    }
    const processor = await t.AutoProcessor.from_pretrained(id, { progress_callback: report });
    /* Local-AI-Test-Bench verified SmolVLM-256M on CPU/WASM ("✅ runs on CPU"),
       and a software WebGPU adapter is slower than WASM for this size. Stay on the
       verified path; WASM runs in this worker, so the dashboard still acks pages. */
    const lm = await t.AutoModelForImageTextToText.from_pretrained(id, {
      dtype: 'q4',
      device: 'wasm',
      progress_callback: report,
    });
    model = { id, processor, lm };
  })().catch((e) => {
    model = null;
    throw e;
  }).finally(() => {
    loading = null;
    loadingId = null;
  });
  return loading;
}

function tidy(raw) {
  const text = String(raw || '')
    .replace(/assistant\s*$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'`]+|[\s"'`]+$/g, '')
    .trim();
  return text.slice(0, MAX_TEXT);
}

async function caption({ buffer, mime, model: modelId }) {
  const t = await getTf();
  await loadOnce(modelId);
  const processor = model.processor;
  const lm = model.lm;

  /* The image processor reads `image.size` as [width, height]: that is a RawImage,
     not a Blob (a Blob's size is its byte count). */
  const blob = new Blob([buffer], { type: mime || 'image/jpeg' });
  const image = await t.RawImage.fromBlob(blob);
  /* No collection brief here: measured on this checkpoint, a brief in the prompt
     came back as a title ("titled Travis County deeds and plat maps") that was
     nowhere on the sheet. The description must come from the image alone. */
  const messages = [
    { role: 'system', content: SYSTEM },
    { role: 'user', content: [{ type: 'image' }, { type: 'text', text: 'Describe this sheet.' }] },
  ];

  const stage = async (name, fn) => {
    try { return await fn(); }
    catch (e) {
      const where = String((e && e.stack) || '').split('\n').slice(1, 4)
        .map((s) => s.trim()).join(' | ');
      throw new Error(`${name}: ${e && e.message ? e.message : e} — ${where}`);
    }
  };

  const prompt = await stage('chat template', () => {
    try {
      return processor.apply_chat_template(messages, { add_generation_prompt: true });
    } catch {
      /* No chat template (older repos): build the SmolVLM prompt by hand. */
      return `${SYSTEM}\nuser\n<image>Describe this sheet.\nassistant\n`;
    }
  });

  /* One sheet at a time: splitting a single page into patches costs minutes
     for no benefit here (the bench's own note says it is for memory, not text). */
  const opts = { add_special_tokens: false, do_image_splitting: false };
  const inputs = await stage('processor', async () => {
    try {
      return await processor(prompt, image, opts);
    } catch (first) {
      try { return await processor(image, prompt, opts); }
      catch { throw first; }
    }
  });

  let streamed = '';
  stopping = new t.InterruptableStoppingCriteria();
  const out = await stage('generate', () => {
    const streamer = new t.TextStreamer(processor.tokenizer, {
      skip_prompt: true,
      skip_special_tokens: true,
      callback_function: (text) => { streamed += text; },
    });
    return lm.generate({
      ...inputs,
      max_new_tokens: MAX_NEW_TOKENS,
      do_sample: false,
      /* Measured: greedy decoding looped "a deed, a deed…" on a typed page, and
         the bench's own runs carry a mild repetition penalty. */
      repetition_penalty: 1.1,
      no_repeat_ngram_size: 4,
      streamer,
      stopping_criteria: stopping,
    });
  }).finally(() => { stopping = null; });

  let text = streamed;
  if (!text) {
    text = await stage('decode', () => {
      try { return (processor.batch_decode(out, { skip_special_tokens: true })[0]) || ''; }
      catch { return ''; }
    });
  }
  const clean = tidy(text);
  if (!clean) throw new Error('the model returned no description');
  return clean;
}

self.addEventListener('message', async (e) => {
  const { id, type, buffer, mime, model: modelId } = e.data || {};
  if (type === 'cancel') {
    /* A page asked the host to stop waiting. Interrupt at the next token so the
       session is free for the next page instead of being stuck "already started". */
    if (stopping) stopping.interrupt();
    return;
  }
  if (!id) return;
  activeId = id;
  try {
    if (type === 'load') {
      await loadOnce(modelId);
      self.postMessage({ id, ok: true });
      return;
    }
    if (type === 'caption') {
      const text = await caption({ buffer, mime, model: modelId });
      self.postMessage({ id, ok: true, text });
      return;
    }
    throw new Error(`unknown message ${type}`);
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  } finally {
    activeId = null;
  }
});
