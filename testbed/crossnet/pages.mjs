import { connectBrowser } from './cdp.mjs';
const b = await connectBrowser(9224);
const { targetInfos } = await b.call('Target.getTargets');
const page = targetInfos.find((t) => t.type === 'page' && /host\.html/.test(t.url));
const { sessionId } = await b.call('Target.attachToTarget', { targetId: page.targetId, flatten: true });
const r = await b.call('Runtime.evaluate', { expression: `(() => {
  const S = window.__SB;
  return {
    collection: { title: S.archive.collection.title, ocr: S.archive.collection.ocrEnabled, pii: S.archive.collection.piiEnabled, vlm: S.archive.collection.vlm },
    pages: S.archive.pages.slice(-4).map((p) => ({ docId: p.docId, seq: p.seq, bytes: p.bytes, ocr: p.ocrStatus, conf: p.ocrConf, material: p.material, text: (p.ocrText || '').slice(0, 40), dup: p.duplicates })),
    ocrLog: (window.__SB_LOGS || []).filter((l) => /ocr|worker|read/i.test(l.text)).slice(-10).map((l) => l.level + ': ' + l.text),
  };
})()`, returnByValue: true, awaitPromise: true }, sessionId);
console.log(JSON.stringify(r.result.value, null, 1));
b.ws.close();
