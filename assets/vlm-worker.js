/* ScanBlitz — vlm-worker.js
   SmolVLM runs here, in a module worker, so the host page keeps writing pages and
   acking phones while a picture is described. transformers.js is imported from a CDN
   (no build step) and the ONNX weights land in the browser's cache once.

   Messages in:  {id, type: 'load'} | {id, type: 'caption', buffer, mime, system}
   Messages out: {type: 'progress', id, pct, mb, file}
                 {id, ok: true, text} | {id, ok: false, error}
*/
const MODEL_ID = 'HuggingFaceTB/SmolVLM-256M-Instruct';
const CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.1';
const MAX_NEW_TOKENS = 140;
const MAX_TEXT = 600;

let lib = null;
let processor = null;
let model = null;
let loading = null;
let activeId = null;

async function library() {
  if (!lib) lib = await import(/* @vite-ignore */ CDN);
  return lib;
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

function loadOnce() {
  if (model) return Promise.resolve();
  if (loading) return loading;
  loading = (async () => {
    const tf = await library();
    processor = await tf.AutoProcessor.from_pretrained(MODEL_ID, { progress_callback: report });
    const opts = { dtype: 'q4', progress_callback: report };
    let device = 'wasm';
    if (self.navigator && self.navigator.gpu) {
      try {
        const adapter = await self.navigator.gpu.requestAdapter();
        if (adapter) device = 'webgpu';
      } catch { /* stay on wasm */ }
    }
    try {
      model = await tf.AutoModelForVision2Seq.from_pretrained(MODEL_ID, { ...opts, device });
    } catch (e) {
      if (device === 'wasm') throw e;
      /* Cached files, so this is not a second download. */
      model = await tf.AutoModelForVision2Seq.from_pretrained(MODEL_ID, { ...opts, device: 'wasm' });
    }
  })().catch((e) => {
    processor = null;
    model = null;
    loading = null;
    throw e;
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

async function caption({ buffer, mime, system }) {
  const tf = await library();
  await loadOnce();

  const image = await tf.RawImage.fromBlob(new Blob([buffer], { type: mime || 'image/jpeg' }));
  const prompt = `${system}\n\nDescribe this sheet.`;
  const messages = [{
    role: 'user',
    content: [{ type: 'image' }, { type: 'text', text: prompt }],
  }];

  const text = processor.apply_chat_template(messages, { add_generation_prompt: true });
  const inputs = await processor(text, [image]);
  const out = await model.generate({
    ...inputs,
    max_new_tokens: MAX_NEW_TOKENS,
    do_sample: false,
    repetition_penalty: 1.1,
    return_dict_in_generate: true,
  });

  /* Decode only the new tokens: the prompt is not a caption. */
  const promptLen = inputs.input_ids.dims[1];
  const fresh = out.sequences.slice(null, [promptLen, null]);
  const decoded = processor.batch_decode(fresh, { skip_special_tokens: true });
  const textOut = tidy(decoded && decoded[0]);
  if (!textOut) throw new Error('the model returned no description');
  return textOut;
}

self.addEventListener('message', async (e) => {
  const { id, type, buffer, mime, system } = e.data || {};
  if (!id) return;
  activeId = id;
  try {
    if (type === 'load') {
      await loadOnce();
      self.postMessage({ id, ok: true });
      return;
    }
    if (type === 'caption') {
      const text = await caption({ buffer, mime, system });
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
