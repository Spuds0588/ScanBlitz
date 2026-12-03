/* ScanBlitz — vlm-bench-worker.js
   Dev-only model bench. Runs *one* vision model chosen by the page, so a bigger
   checkpoint can be measured against the shipped SmolVLM-256M with the same prompt,
   the same call shape and the same page bytes.

   This is not `assets/vlm.js`. That file names one model and ships; this one takes
   the model in the message so the ladder can be walked without touching the app.

   Messages in:  {id, type: 'load', model, device}
                 {id, type: 'caption'|'classify', model, device, buffer, mime}
                 {id, type: 'unload'}
   Messages out: {type: 'progress', id, file, pct, mb}
                 {id, ok: true, text} | {id, ok: false, error}
*/

const CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.1';
const MAX_TEXT = 600;

const TASK = {
  /* Verbatim the shipped system prompt: the numbers must be comparable. */
  caption: {
    system: 'Describe this document sheet in one sentence, transcribing any legible'
      + ' caption or title exactly. Do not guess names, places or dates.',
    ask: 'Describe this sheet.',
    max: 140,
  },
  /* The other question the model could answer for the app: what kind of sheet is it?
     One word, so a small model is not asked for a sentence it cannot write. */
  classify: {
    system: 'Answer with exactly one word: text if the sheet carries typed or printed'
      + ' writing, graphic if it is a picture, drawing, map or photograph, blank if it'
      + ' is an empty sheet.',
    ask: 'Which is it: text, graphic or blank?',
    max: 8,
  },
};

let tf = null;
let current = null;
let activeId = null;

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

function tidy(raw) {
  const text = String(raw || '')
    .replace(/assistant\s*$/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s"'`]+|[\s"'`]+$/g, '')
    .trim();
  return text.slice(0, MAX_TEXT);
}

async function unload() {
  const old = current;
  current = null;
  if (!old) return;
  if (old.lm && old.lm.dispose) {
    try { old.lm.dispose(); } catch { /* already gone */ }
  }
}

async function load(model, device) {
  const key = `${model}|${device || 'wasm'}`;
  if (current && current.key === key) return;
  await unload();
  const t = await getTf();
  const processor = await t.AutoProcessor.from_pretrained(model, { progress_callback: report });
  const lm = await t.AutoModelForImageTextToText.from_pretrained(model, {
    dtype: 'q4',
    device: device || 'wasm',
    progress_callback: report,
  });
  current = { key, model, processor, lm };
}

async function run({ model, device, type, buffer, mime, max }) {
  const spec = TASK[type];
  if (!spec) throw new Error(`unknown task ${type}`);
  /* A page may cap the answer shorter than the task allows, so a model too slow for
     a full caption can still be measured on one short answer. It can never ask for
     more than the task's own budget. */
  const budget = Math.max(4, Math.min(spec.max, Number(max) || spec.max));
  await load(model, device);
  const t = await getTf();
  const { processor, lm } = current;

  const blob = new Blob([buffer], { type: mime || 'image/jpeg' });
  const image = await t.RawImage.fromBlob(blob);
  const messages = [
    { role: 'system', content: spec.system },
    { role: 'user', content: [{ type: 'image' }, { type: 'text', text: spec.ask }] },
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
      return `${spec.system}\nuser\n<image>${spec.ask}\nassistant\n`;
    }
  });

  const opts = { add_special_tokens: false, do_image_splitting: false };
  const inputs = await stage('processor', async () => {
    try {
      return await processor(prompt, image, opts);
    } catch (first) {
      try { return await processor(image, prompt, opts); }
      catch { throw first; }
    }
  });

  /* The shipped page's streamer, so the bench measures what production measures:
     `skip_prompt` is what keeps the rendered prompt out of the caption. Without it,
     `batch_decode` on the whole sequence starts with "System: Describe this document
     sheet…", which is the prompt being counted as a caption. */
  let streamed = '';
  const streamer = new t.TextStreamer(processor.tokenizer, {
    skip_prompt: true,
    skip_special_tokens: true,
    callback_function: (chunk) => { streamed += chunk; },
  });
  const out = await stage('generate', () => lm.generate({
    ...inputs,
    max_new_tokens: budget,
    do_sample: false,
    repetition_penalty: 1.1,
    no_repeat_ngram_size: 4,
    streamer,
  }));

  let raw = streamed;
  if (!raw) {
    raw = await stage('decode', () => {
      try { return (processor.batch_decode(out, { skip_special_tokens: true })[0]) || ''; }
      catch { return ''; }
    });
  }
  /* A decode of the whole sequence carries the prompt too; the caption is what comes
     after the assistant marker. */
  const marker = raw.lastIndexOf('Assistant:');
  if (marker >= 0) raw = raw.slice(marker + 'Assistant:'.length);
  const text = tidy(raw);
  if (!text) throw new Error('the model returned no text');
  /* What the model was actually fed, so an echoed prompt can be told from a caption.
     `apply_chat_template` returns token ids unless asked for text, and that is the
     difference this bench exists to see. */
  const shown = typeof prompt === 'string' ? prompt : JSON.stringify(prompt).slice(0, 400);
  return { text, prompt: shown.slice(0, 400) };
}

self.addEventListener('message', async (e) => {
  const d = e.data || {};
  if (!d.id) return;
  activeId = d.id;
  try {
    if (d.type === 'unload') {
      await unload();
      self.postMessage({ id: d.id, ok: true });
      return;
    }
    if (d.type === 'load') {
      await load(d.model, d.device);
      self.postMessage({ id: d.id, ok: true });
      return;
    }
    const res = await run(d);
    self.postMessage({ id: d.id, ok: true, text: res.text, prompt: res.prompt, task: d.type });
  } catch (err) {
    self.postMessage({ id: d.id, ok: false, error: err && err.message ? err.message : String(err) });
  } finally {
    activeId = null;
  }
});
