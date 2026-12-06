/* Reads the live host page's own state: pages, folder contents, archive.jsonl. */
const PORT = Number(process.argv[2] || 9224);

const res = await fetch(`http://127.0.0.1:${PORT}/json/list`);
const targets = await res.json();
const hostPage = targets.find((t) => t.type === 'page' && /host\.html/.test(t.url));
if (!hostPage) {
  console.log(JSON.stringify({ ok: false, why: 'no host page', urls: targets.map((t) => t.url) }));
  process.exit(0);
}

const ws = new WebSocket(hostPage.webSocketDebuggerUrl);
await new Promise((ok, bad) => {
  ws.addEventListener('open', ok, { once: true });
  ws.addEventListener('error', () => bad(new Error('ws failed')), { once: true });
});
let seq = 0;
const waiting = new Map();
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && waiting.has(msg.id)) {
    const { ok, bad } = waiting.get(msg.id);
    waiting.delete(msg.id);
    if (msg.error) bad(new Error(msg.error.message));
    else ok(msg.result);
  }
});
const call = (method, params = {}) => {
  const id = ++seq;
  return new Promise((ok, bad) => {
    waiting.set(id, { ok, bad });
    ws.send(JSON.stringify({ id, method, params }));
  });
};

const { result } = await call('Runtime.evaluate', {
  expression: `(async () => {
    const a = window.__SB.archive;
    const pages = a.pages.map((p) => ({
      docId: p.docId, seq: p.seq, bytes: p.bytes, ocr: p.ocrStatus,
      material: p.material, docTitle: (a.collection && a.collection.title) || null,
    }));
    const files = [];
    const walk = async (dir, prefix) => {
      for await (const [name, handle] of dir.entries()) {
        files.push(prefix + name + (handle.kind === 'directory' ? '/' : ''));
        if (handle.kind === 'directory' && files.length < 40) await walk(handle, prefix + name + '/');
      }
    };
    await walk(a.dir, '');
    let jsonl = '';
    try {
      const fh = await a.dir.getFileHandle('archive.jsonl');
      jsonl = await (await fh.getFile()).text();
    } catch (e) { jsonl = 'MISSING: ' + e.message; }
    const stations = [...document.querySelectorAll('.station')].map((s) => s.textContent.trim());
    return {
      writable: a.writable,
      pages, files, stations: stations.slice(0, 6),
      jsonlLines: jsonl.split('\\n').filter(Boolean),
      errors: (window.__SB_LOGS || []).filter((l) => l.level === 'error').map((l) => l.text),
    };
  })()`,
  awaitPromise: true,
  returnByValue: true,
});
console.log(JSON.stringify(result.value, null, 1));
ws.close();
