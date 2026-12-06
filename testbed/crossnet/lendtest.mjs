/* Lending test, run on the second machine: one tab lends its CPU to the host, another tab is
   the phone that gives the host a page to read. Prints what the lender actually read. */
const PORT = Number(process.env.CDP_PORT || 9222);
const CODE = process.argv[2];
const ORIGIN = process.argv[3] || 'http://localhost:8158';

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

  async function page(url) {
    const { targetId } = await call('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    const c = (m, p) => call(m, p, sessionId);
    await c('Page.enable');
    await c('Runtime.enable');
    await c('Emulation.setDeviceMetricsOverride',
      { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    const own = {
      async eval(expression) {
        const r = await c('Runtime.evaluate',
          { expression, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
        return r.result.value;
      },
      async navigate() { await c('Page.navigate', { url }); },
      async waitFor(expression, timeout = 30000) {
        const end = Date.now() + timeout;
        while (Date.now() < end) {
          try {
            const v = await own.eval(expression);
            if (v) return v;
          } catch { /* page is still booting */ }
          await new Promise((r) => setTimeout(r, 500));
        }
        throw new Error('timed out: ' + expression);
      },
    };
    return own;
  }
  return { ws, call, page };
}

const b = await browser();
const { targetInfos } = await b.call('Target.getTargets');
for (const t of targetInfos) {
  if (t.type === 'page') await b.call('Target.closeTarget', { targetId: t.targetId });
}

const lender = await b.page(`${ORIGIN}/lend.html?host=${CODE}`);
await lender.navigate();
await lender.waitFor(`document.readyState === 'complete' && !!document.querySelector('#lend-btn')`);
await lender.eval(`document.querySelector('#lend-btn').click()`);
const lent = await lender.waitFor(
  `(() => { const s = window.__SB && window.__SB.L;
     return s && (s.state === 'lending' || s.state === 'connecting') ? s.state : ''; })()`,
  60000).catch(() => '');

/* The lender has to be reading-ready before a page exists, or the host reads it itself and
   the queue this test exists for never forms. */
await lender.waitFor(
  `(window.__SB_LOGS || []).some((l) => /text reader ready/.test(l.text))`, 240000)
  .catch(() => {});
const lenderReady = await lender.eval(`window.__SB ? window.__SB.L.engine : '?'`).catch(() => '?');

const phone = await b.page(`${ORIGIN}/scan.html?host=${CODE}`);
await phone.navigate();
const connected = await phone.waitFor(
  `(() => { const s = window.__SB && window.__SB.S;
     return s && s.connState === 'connected'; })()`, 60000).catch(() => false);

let captured = false;
if (connected) {
  await phone.eval(`document.querySelector('#start-btn').click()`);
  await new Promise((r) => setTimeout(r, 5000));
  await phone.eval(`document.querySelector('#capture').click()`);
  captured = await phone.waitFor(
    `(window.__SB_LOGS || []).some((l) => /acknowledged by host/.test(l.text))`, 45000)
    .catch(() => false);
}

/* The lender is warm now: pages have to arrive after it said it was ready, which is the
   case the host's job routing exists for. */
for (let i = 0; i < 4; i++) {
  await phone.eval(`document.querySelector('#capture').click()`);
  await new Promise((r) => setTimeout(r, 2000));
}

/* Auto-capture keeps feeding the host while the lender sits waiting: a queue is what a
   second reader is for, and a page that arrives after the host is busy is the real case. */
const scanMs = Number(process.env.SCAN_MS || 90000);
const scanEnd = Date.now() + scanMs;
let jobs = 0;
while (Date.now() < scanEnd) {
  jobs = await lender.eval(`window.__SB ? window.__SB.L.pages : 0`).catch(() => 0);
  if (jobs >= 1) break;
  await new Promise((r) => setTimeout(r, 2000));
}

const result = {
  code: CODE,
  lenderState: await lender.eval(`window.__SB ? window.__SB.L.state : 'boot'`).catch(() => 'err'),
  engine: await lender.eval(`window.__SB ? window.__SB.L.engine : '?'`).catch(() => '?'),
  pages: await lender.eval(`window.__SB ? window.__SB.L.pages : 0`).catch(() => 0),
  ms: await lender.eval(`window.__SB ? window.__SB.L.ms : 0`).catch(() => 0),
  lent, lenderReady, connected, captured, jobs,
  lenderLogs: await lender.eval(
    `(window.__SB_LOGS || []).map((l) => l.level + ': ' + l.text)`).catch(() => []),
  phoneLogs: await phone.eval(
    `(window.__SB_LOGS || []).slice(-5).map((l) => l.level + ': ' + l.text)`).catch(() => []),
};
console.log(JSON.stringify(result, null, 1));
b.ws.close();
