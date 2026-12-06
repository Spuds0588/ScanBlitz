/* Phone side of the cross-network test, run on the second machine.
   The real scan.html on this machine's clone, driven over CDP, with every ICE candidate and
   state change recorded. Prints one JSON line: what happened and how long it took. */

const PORT = Number(process.env.CDP_PORT || 9222);
const CODE = process.argv[2];
const MODE = process.argv[3] || 'connect';
const APP = process.argv[4] || `http://localhost:8158/scan.html?host=${CODE}`;

async function browser() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/version`);
  const info = await res.json();
  const ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((ok, bad) => {
    ws.addEventListener('open', ok, { once: true });
    ws.addEventListener('error', () => bad(new Error('browser ws failed')), { once: true });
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
  const call = (method, params = {}, sessionId = undefined) => {
    const id = ++seq;
    return new Promise((ok, bad) => {
      waiting.set(id, { ok, bad });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  };
  return { ws, call };
}

/* Installed before any app module runs: candidate types are the whole story of whether two
   networks can meet without a relay, and the page never records them itself. */
const ICE_PROBE = `
window.__ICE = { local: [], remote: [], errors: 0, states: [] };
(() => {
  const Orig = window.RTCPeerConnection;
  const parse = (line) => {
    const m = / typ (\\w+)/.exec(line || '');
    return m ? m[1] : 'unknown';
  };
  window.RTCPeerConnection = function (...args) {
    const pc = new Orig(...args);
    pc.addEventListener('icecandidate', (e) => {
      if (e.candidate) window.__ICE.local.push(parse(e.candidate.candidate));
    });
    pc.addEventListener('icecandidateerror', () => { window.__ICE.errors++; });
    pc.addEventListener('iceconnectionstatechange', () => {
      window.__ICE.states.push([Date.now(), pc.iceConnectionState]);
    });
    return pc;
  };
  window.RTCPeerConnection.prototype = Orig.prototype;
  Object.setPrototypeOf(window.RTCPeerConnection, Orig);
})();
`;

const b = await browser();
const { targetInfos } = await b.call('Target.getTargets');
for (const t of targetInfos) {
  if (t.type === 'page') await b.call('Target.closeTarget', { targetId: t.targetId });
}
const { targetId } = await b.call('Target.createTarget', { url: 'about:blank' });
const { sessionId } = await b.call('Target.attachToTarget', { targetId, flatten: true });
const call = (m, p) => b.call(m, p, sessionId);
await call('Page.enable');
await call('Runtime.enable');
await call('Page.addScriptToEvaluateOnNewDocument', { source: ICE_PROBE });
await call('Emulation.setDeviceMetricsOverride',
  { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
await call('Emulation.setUserAgentOverride', {
  userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Mobile Safari/537.36',
});

const eval_ = async (expression) => {
  const r = await call('Runtime.evaluate',
    { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
  return r.result.value;
};

const started = Date.now();
await call('Page.navigate', { url: APP });

const state = async () => ({
  t: Date.now() - started,
  conn: await eval_(`window.__SB ? window.__SB.S.connState : 'boot'`).catch(() => 'err'),
  ever: await eval_(`window.__SB ? !!window.__SB.S.everConnected : false`).catch(() => false),
  attempt: await eval_(`window.__SB ? window.__SB.S.attempt : -1`).catch(() => -1),
  note: await eval_(`(document.querySelector('#start-note')||{}).textContent || ''`).catch(() => ''),
  ice: await eval_(`window.__ICE || null`).catch(() => null),
  logs: await eval_(`(window.__SB_LOGS||[]).slice(-6).map(l => l.level + ': ' + l.text)`)
    .catch(() => []),
});

let connected = false;
const deadline = Date.now() + 75000;
let last = null;
while (Date.now() < deadline) {
  last = await state();
  if (last.conn === 'connected') { connected = true; break; }
  await new Promise((r) => setTimeout(r, 1000));
}

const result = { mode: MODE, code: CODE, connected, at: last };

if (connected && MODE === 'capture') {
  const before = await eval_(`(window.__SB_LOGS||[]).length`);
  await eval_(`document.querySelector('#start-btn').click()`);
  await new Promise((r) => setTimeout(r, 6000));
  await eval_(`document.querySelector('#capture').click()`);
  const end = Date.now() + 60000;
  let saved = false;
  while (Date.now() < end) {
    const logs = await eval_(
      `(window.__SB_LOGS||[]).slice(${before}).map(l => l.level + ': ' + l.text)`);
    if (logs.some((l) => /ack/i.test(l) && l.startsWith('ok'))) { saved = true; break; }
    await new Promise((r) => setTimeout(r, 1000));
  }
  result.capture = {
    saved,
    logs: await eval_(`(window.__SB_LOGS||[]).slice(${before}).map(l => l.level + ': ' + l.text)`),
    conn: await eval_(`window.__SB.S.connState`),
  };
}

console.log(JSON.stringify(result));
b.ws.close();
