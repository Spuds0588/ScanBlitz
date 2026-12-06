/* Phone side of the accuracy lane, run on the second machine.
 *
 * The fake camera replays a clip built from real testbed pages. This drives the real
 * scan.html: it clicks New document when the source document changes, and captures once per
 * new frame the camera shows — a page turn, which is what the gate waits for — instead of on
 * a clock. A clock capture grabs whatever frame the video is still showing, and a frame
 * grabbed twice is an exact duplicate the host rightly keeps aside (that cost one run).
 *
 * Prints one JSON line: the pages captured, in order, with the time and the host's ack.
 */
import { readFileSync } from 'node:fs';

const PORT = Number(process.env.CDP_PORT || 9222);
const CODE = process.argv[2];
const SCHEDULE = process.argv[3] || '/tmp/sb-pages.json';
const ORIGIN = process.argv[4] || 'http://localhost:8158';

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
      async waitFor(expression, timeout = 60000) {
        const end = Date.now() + timeout;
        while (Date.now() < end) {
          try {
            const v = await own.eval(expression);
            if (v) return v;
          } catch { /* still booting */ }
          await new Promise((r) => setTimeout(r, 100));
        }
        throw new Error('timed out: ' + expression);
      },
    };
    return own;
  }
  return { ws, call, page };
}

const sched = JSON.parse(readFileSync(SCHEDULE, 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const b = await browser();
const { targetInfos } = await b.call('Target.getTargets');
for (const t of targetInfos) {
  if (t.type === 'page') await b.call('Target.closeTarget', { targetId: t.targetId });
}

/* A lender first, waited for until its reader is ready: the pages have to arrive after that,
   or the host reads every one itself and the lend link is never exercised. */
const lender = await b.page(`${ORIGIN}/lend.html?host=${CODE}`);
await lender.navigate();
await lender.waitFor(`document.readyState === 'complete' && !!document.querySelector('#lend-btn')`, 60000);
await lender.eval(`document.querySelector('#lend-btn').click()`);
await lender.waitFor(
  `(window.__SB_LOGS || []).some((l) => /text reader ready/.test(l.text))`, 240000).catch(() => {});
const lenderReady = await lender.eval(`window.__SB ? window.__SB.L.engine : '?'`).catch(() => '?');

const phone = await b.page(`${ORIGIN}/scan.html?host=${CODE}`);
await phone.navigate();
await phone.waitFor(`window.__SB && window.__SB.S.connState === 'connected'`, 90000);
/* The start screen only enables Start once the host has welcomed this phone; a click that
   lands before that does nothing and the camera never opens (which cost a whole run). */
await phone.waitFor(`(() => { const b = document.querySelector('#start-btn'); return !!b && !b.disabled; })()`, 30000)
  .catch(() => {});
await new Promise((r) => setTimeout(r, 500));
const startState = await phone.eval(`(() => {
  const b = document.querySelector('#start-btn');
  return b ? { hidden: b.hidden, disabled: b.disabled, text: b.textContent.trim() } : null;
})()`);
let camReady = false;
for (let i = 0; i < 4 && !camReady; i++) {
  await phone.eval(`(() => { const b = document.querySelector('#start-btn'); if (b && !b.hidden) b.click(); return true; })()`);
  camReady = await phone.waitFor(
    `(() => { const v = document.querySelector('#cam'); return !!v && v.readyState >= 2 && v.videoWidth > 0; })()`,
    20000).catch(() => false);
}
if (!camReady) {
  const logs = await phone.eval(`(window.__SB_LOGS || []).map((l) => l.level + ': ' + l.text)`).catch(() => []);
  console.log(JSON.stringify({ code: CODE, camReady, startState, logs }, null, 1));
  process.exit(2);
}

const camTime = () => phone.eval(
  `(() => { const v = document.querySelector('#cam'); return v ? v.currentTime : -1; })()`);
const ackCount = () => phone.eval(
  `(window.__SB_LOGS || []).filter((l) => /page acknowledged by host/.test(l.text)).length`);
const lastAck = () => phone.eval(
  `(() => { const a = (window.__SB_LOGS || []).filter((l) => /page acknowledged by host/.test(l.text));`
  + ` return a.length ? a[a.length - 1].text : ''; })()`);
const busy = () => phone.eval(`window.__SB ? !!window.__SB.S.sending : true`);
const phoneDoc = () => phone.eval(`window.__SB ? window.__SB.S.docId : ''`);
const capturedCount = () => phone.eval(
  `(window.__SB_LOGS || []).filter((l) => /captured page/.test(l.text)).length`);
const docCount = () => phone.eval(`window.__SB ? window.__SB.S.docId : ''`);
/* The frame as the camera shows it now: coarse, deterministic, and different for every page. */
const frameSig = () => phone.eval(`(() => {
  const v = document.querySelector('#cam');
  if (!v || v.readyState < 2 || !v.videoWidth) return 0;
  const c = document.createElement('canvas');
  c.width = 48; c.height = 64;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(v, 0, 0, 48, 64);
  const d = g.getImageData(0, 0, 48, 64).data;
  let h = 2166136261;
  for (let i = 0; i < d.length; i += 8) {
    h = (h ^ d[i]) * 16777619 >>> 0;
    h = (h ^ d[i + 1]) * 16777619 >>> 0;
    h = (h ^ d[i + 2]) * 16777619 >>> 0;
  }
  return h;
})()`);

/* Only a click may capture a page here. The gate re-arms itself on every scene change, and
   an auto-capture would add a page the schedule has no row for. */
const disarm = setInterval(() => {
  phone.eval(`(() => { const S = window.__SB; if (S && S.S && S.S.gate) S.S.gate.disarm(); return true; })()`)
    .catch(() => {});
}, 120);

const captures = [];
const seen = new Set();
let lead = 0;                 // the dark lead-in is a frame, and it is not a page
let lastSig = 0;
let docId = '';
const deadline = Date.now() + 240000 + sched.pages.length * 4000;

while (captures.length < sched.pages.length && Date.now() < deadline) {
  const sig = await frameSig();
  if (!sig) { await sleep(100); continue; }
  if (sig === lastSig) { await sleep(100); continue; }
  lastSig = sig;
  if (seen.has(sig)) { await sleep(100); continue; }
  seen.add(sig);
  if (!lead) { lead = 1; continue; }

  const want = sched.pages[captures.length];

  /* A new document is a new document on the host too: the phone's New document button is
     what mints the docId the folder, the PDF and the CSV are named by. */
  if (want.docId !== docId) {
    /* Wait for the phone's own document to change, not for a clock: the page that
       follows the click is only in the new document once the host has opened it, and
       the host's own doc id is what the folder and the PDF are named after. */
    const before = await phoneDoc();
    await phone.eval(`document.querySelector('#new-doc').click()`);
    const until = Date.now() + 15000;
    while (Date.now() < until) {
      if ((await phoneDoc()) !== before) break;
      await sleep(120);
    }
    docId = want.docId;
    await sleep(400);
  }

  const before = await capturedCount();
  let got = before;
  const until = Date.now() + 10000;
  while (Date.now() < until) {
    if (!(await busy())) {
      await phone.eval(`document.querySelector('#capture').click()`);
      const wait = Date.now() + 4000;
      while (Date.now() < wait) {
        got = await capturedCount();
        if (got > before) break;
        await sleep(60);
      }
      if (got > before) break;
    }
    await sleep(150);
  }
  /* One page, one ack: a second capture before the host has answered is a duplicate of the
     page already in flight, which the host rightly keeps aside and the next page never lands. */
  let ackText = '';
  if (got > before) {
    const ackUntil = Date.now() + 10000;
    while (Date.now() < ackUntil) {
      ackText = await lastAck();
      if (ackText) break;
      await sleep(100);
    }
  }
  captures.push({
    sig, tSec: +(await camTime()).toFixed(2), pageId: want.pageId, docId: want.docId,
    sent: got > before, ack: ackText,
  });
}

clearInterval(disarm);
const result = {
  code: CODE,
  lenderReady,
  lenderPages: await lender.eval(`window.__SB ? window.__SB.L.pages : 0`).catch(() => 0),
  lenderMs: await lender.eval(`window.__SB ? window.__SB.L.ms : 0`).catch(() => 0),
  captures,
  leadSec: sched.leadSec,
  startState,
  schedule: sched.pages.map((p) => ({ pageId: p.pageId, docId: p.docId })),
  docIds: await phone.eval(`(() => {
    const S = window.__SB && window.__SB.S;
    return S ? { docId: S.docId, seq: S.seq, pages: S.pagesCaptured } : null;
  })()`).catch(() => null),
  errors: await phone.eval(
    `(window.__SB_LOGS || []).filter((l) => l.level === 'error').map((l) => l.text)`).catch(() => []),
  phoneLogs: await phone.eval(`(window.__SB_LOGS || []).map((l) => l.level + ': ' + l.text)`).catch(() => []),
};
console.log(JSON.stringify(result, null, 1));
b.ws.close();
