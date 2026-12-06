/* Minimal CDP client: one browser WebSocket, flat sessions, no dependencies.
   Run node with --experimental-websocket (Node 20) or plain node (22+). */

export async function connectBrowser(port) {
  const res = await fetch(`http://127.0.0.1:${port}/json/version`);
  const info = await res.json();
  const ws = new WebSocket(info.webSocketDebuggerUrl);
  await new Promise((ok, bad) => {
    ws.addEventListener('open', ok, { once: true });
    ws.addEventListener('error', () => bad(new Error('browser ws failed')), { once: true });
  });
  let seq = 0;
  const waiting = new Map();
  const events = [];
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && waiting.has(msg.id)) {
      const { ok, bad } = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (msg.error) bad(new Error(`${msg.error.message} (${msg.error.code})`));
      else ok(msg.result);
    } else if (msg.method) {
      events.push(msg);
    }
  });

  function call(method, params = {}, sessionId = undefined) {
    const id = ++seq;
    return new Promise((ok, bad) => {
      waiting.set(id, { ok, bad });
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }

  async function newPage(sessionUrl = 'about:blank') {
    const { targetId } = await call('Target.createTarget', { url: sessionUrl });
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    await call('Page.enable', {}, sessionId);
    await call('Runtime.enable', {}, sessionId);
    return {
      targetId,
      sessionId,
      call: (m, p) => call(m, p, sessionId),
      async eval(expression) {
        const r = await call('Runtime.evaluate',
          { expression, awaitPromise: true, returnByValue: true }, sessionId);
        if (r.exceptionDetails) {
          const d = r.exceptionDetails;
          throw new Error(d.exception ? d.exception.description : d.text);
        }
        return r.result.value;
      },
      async waitFor(expression, { timeout = 30000, every = 250 } = {}) {
        const end = Date.now() + timeout;
        let last;
        while (Date.now() < end) {
          try {
            last = await this.eval(expression);
            if (last) return last;
          } catch (e) { last = e.message; }
          await new Promise((r) => setTimeout(r, every));
        }
        throw new Error(`timed out: ${expression} (last ${JSON.stringify(last)})`);
      },
    };
  }

  return { ws, call, newPage, events };
}
