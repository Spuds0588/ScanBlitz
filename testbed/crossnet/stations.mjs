import { connectBrowser } from './cdp.mjs';
const b = await connectBrowser(9224);
const { targetInfos } = await b.call('Target.getTargets');
const page = targetInfos.find((t) => t.type === 'page' && /host\.html/.test(t.url));
const { sessionId } = await b.call('Target.attachToTarget', { targetId: page.targetId, flatten: true });
const r = await b.call('Runtime.evaluate', { expression: `(() => {
  const S = window.__SB;
  return {
    stations: [...S.stationsByPeer.values()].map((st) => ({ name: st.name, role: st.role, mode: st.mode, state: st.state, pages: st.pages, lastJob: st.lastJob || 0, open: !!(st.conn && st.conn.open) })),
    jobLogs: (window.__SB_LOGS || []).filter((l) => /job|worker laptop|falling back|lease/i.test(l.text)).slice(-14).map((l) => l.level + ': ' + l.text),
    pageOcr: S.archive.pages.map((p) => p.docId + '#' + p.seq + ':' + p.ocrStatus).join(' '),
  };
})()`, returnByValue: true, awaitPromise: true }, sessionId);
console.log(JSON.stringify(r.result.value, null, 1));
b.ws.close();
