/* ScanBlitz — vlm.js
   A local vision model writes one sentence about the sheets a text reader cannot read:
   art prints, maps, diagrams, blueprints. `classifyPage` says *graphic*; this says what the
   graphic shows, and transcribes any caption or legend it can actually see.

   It is an adapter over any OpenAI-compatible server on this machine — Ollama, LM Studio,
   llama.cpp-server — exactly like the filing classifier would be. Nothing leaves the laptop,
   no account and no key. Off by default, and only ever used for `material === 'graphic'`
   (§4: never load a model for a feature that is off).

   The prompt is deliberately strict: a caption that invents a name or a date is worse than no
   caption. It describes and transcribes; it does not interpret. The model name is stored with
   the text so a re-run with another model is explainable.

   Local endpoint gotcha: Ollama only accepts a browser origin that `OLLAMA_ORIGINS` allows,
   so a CORS refusal here is not a bug in the archive — the error says so.
*/

const MAX_EDGE = 1024;
const QUALITY = 0.8;
const TIMEOUT_MS = 90000;
const MAX_TEXT = 600;

const SYSTEM = [
  'You describe a photograph of a document for an archive catalogue.',
  'Reply with one or two plain sentences: what the sheet is and what it shows.',
  'Transcribe any legible caption, title, legend, plate number or scale bar exactly as printed.',
  'Never guess a name of a person or a place, a date, or a number that is not legible.',
  'If there is no legible text, describe what the image shows and say that no text is legible.',
  'No preamble, no bullet points, no markdown.',
].join(' ');

async function toArrayBuffer(blob) {
  if (blob instanceof ArrayBuffer) return blob;
  if (blob.arrayBuffer) return blob.arrayBuffer();
  return await new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result);
    fr.onerror = () => rej(fr.error);
    fr.readAsArrayBuffer(blob);
  });
}

/** A page downscaled and base64-encoded as a data URL, sized for a vision model. */
export async function imageDataUrl(blob, { maxEdge = MAX_EDGE, quality = QUALITY } = {}) {
  const bmp = await createImageBitmap(blob);
  const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * scale));
  c.height = Math.max(1, Math.round(bmp.height * scale));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  if (bmp.close) bmp.close();
  const jpeg = await new Promise((r) => c.toBlob(r, 'image/jpeg', quality));
  const bytes = new Uint8Array(await toArrayBuffer(jpeg));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return `data:image/jpeg;base64,${btoa(bin)}`;
}

/**
 * One description for one page image.
 * @param {Blob} blob the page JPEG, as stored on disk
 * @param {{baseUrl:string, model:string, brief?:string, signal?:AbortSignal}} opts
 * @returns {Promise<string>} one or two sentences, plain text
 */
export async function captionBlob(blob, { baseUrl, model, brief = '', signal } = {}) {
  if (!baseUrl || !model) throw new Error('No local vision model is configured.');
  const base = String(baseUrl).trim().replace(/\/+$/, '');
  const system = brief ? `${SYSTEM} This collection is: ${String(brief).slice(0, 200)}.` : SYSTEM;

  const dataUrl = await imageDataUrl(blob);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);

  let res;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      signal: signal || ctrl.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        temperature: 0.1,
        max_tokens: 220,
        messages: [
          { role: 'system', content: system },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Describe this sheet.' },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          },
        ],
      }),
    });
  } catch (e) {
    clearTimeout(timer);
    if (e && e.name === 'AbortError') {
      throw new Error(`The local model did not answer within ${Math.round(TIMEOUT_MS / 1000)} s.`);
    }
    throw new Error(`No local model answered at ${base} — is it running, and does it allow this origin (OLLAMA_ORIGINS)? (${e && e.message})`);
  }
  clearTimeout(timer);

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`The local model refused: ${res.status} ${String(body).slice(0, 160)}`);
  }

  const data = await res.json().catch(() => null);
  const raw = data && data.choices && data.choices[0]
    && data.choices[0].message && data.choices[0].message.content;
  const text = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  if (!text) throw new Error('The local model returned no description.');
  return text;
}
