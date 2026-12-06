import { connectBrowser } from './cdp.mjs';
const b = await connectBrowser(9224);
const { targetInfos } = await b.call('Target.getTargets');
const page = targetInfos.find((t) => t.type === 'page' && /host\.html/.test(t.url));
const { sessionId } = await b.call('Target.attachToTarget', { targetId: page.targetId, flatten: true });
const r = await b.call('Runtime.evaluate', { expression: `(() => {
  const S = window.__SB;
  const stations = [...S.stationsByPeer.values()].map((st) => ({ id: st.id, name: st.name, role: st.role, mode: st.mode, state: st.state, open: !!(st.conn && st.conn.open), pages: st.pages, lastJob: st.lastJob || 0 }));
  const pending = S.archive.pages.filter((p) => p.ocrStatus === 'pending').length;
  return { live: S.liveWorkers().length, stations, pending, ocrOn: !!S.archive.collection.ocrEnabled,
    logs: (window.__SB_LOGS || []).slice(-12).map((l) => l.level + ': ' + l.text) };
})()`, returnByValue: true, awaitPromise: true }, sessionId);
console.log(JSON.stringify(r.result.value, null, 1));
b.ws.close();
