/* Host side of the cross-network test: the real host.html, a folder shimmed onto OPFS,
   one session started through the page's own buttons. Prints the join code the phone needs. */
import { connectBrowser } from './cdp.mjs';

const PORT = Number(process.argv[2] || 9223);
const APP = process.argv[3] || 'http://127.0.0.1:8156/host.html';
const TITLE = process.env.SB_TITLE || 'Cross-network test';
const FOLDER = process.env.SB_FOLDER || 'sb-archive';

/* Installed synchronously: a lied-about picker here would open Chrome's own folder dialog,
   which nobody can drive. The handle is a real OPFS directory, so it clones into IndexedDB. */
const FOLDER_SHIM = `
Object.defineProperty(window, 'showDirectoryPicker', {
  configurable: true, writable: true,
  value: async () => {
    const root = await navigator.storage.getDirectory();
    return root.getDirectoryHandle('${FOLDER}', { create: true });
  },
});
`;

const browser = await connectBrowser(PORT);
/* The host is one per browser ("this browser is already working"): every other page
   would hold that lock, so they are closed before a fresh host page is created. */
const { targetInfos } = await browser.call('Target.getTargets');
for (const t of targetInfos) {
  if (t.type === 'page') await browser.call('Target.closeTarget', { targetId: t.targetId });
}
const page = await browser.newPage('about:blank');
await page.call('Page.addScriptToEvaluateOnNewDocument', { source: FOLDER_SHIM });
await page.call('Emulation.setDeviceMetricsOverride',
  { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
await page.call('Page.navigate', { url: APP });
await page.waitFor(`document.readyState === 'complete' && !!document.querySelector('#pick-folder')`);

await page.eval(`document.querySelector('#pick-folder').click()`);
await new Promise((r) => setTimeout(r, 1500));

/* A collection title is required, and a rights statement is a choice of buttons. */
await page.eval(`(() => {
  const t = document.querySelector('#col-title');
  t.value = ${JSON.stringify(TITLE)};
  t.dispatchEvent(new Event('input', { bubbles: true }));
  t.dispatchEvent(new Event('change', { bubbles: true }));
  const s = document.querySelector('#col-source');
  if (s) { s.value = 'Second machine'; s.dispatchEvent(new Event('change', { bubbles: true })); }
  const pick = document.querySelector('.choice__btn[aria-pressed="false"]');
  if (pick) pick.click();
  /* Reading is what a lending laptop is for: a session with it off queues nothing at all. */
  const ocrBox = document.querySelector('#opt-ocr');
  if (ocrBox) { ocrBox.checked = true; ocrBox.dispatchEvent(new Event('change', { bubbles: true })); }
  return true;
})()`);
await new Promise((r) => setTimeout(r, 500));

await page.waitFor(`!document.querySelector('#start-session').disabled`, { timeout: 15000 })
  .catch(async () => {
    const why = await page.eval(`document.querySelector('#start-hint').textContent`);
    throw new Error(`start stayed disabled after the form: ${why}`);
  });

await page.eval(`document.querySelector('#start-session').click()`);
const code = await page.waitFor(
  `(() => { const t = (document.querySelector('#join-code').textContent || '').trim();
    return /^[0-9A-Z]{6}$/.test(t) ? t : ''; })()`, { timeout: 30000 });

const state = await page.eval(`({
  folder: (window.__SB.archive.dir || {}).name || '',
  pagesAtStart: window.__SB.archive.pages.length,
  code: document.querySelector('#join-code').textContent.trim(),
  link: document.querySelector('#join-link').textContent.trim(),
  hint: document.querySelector('#start-hint').textContent.trim(),
  errors: (window.__SB_LOGS || []).filter((l) => l.level === 'error').map((l) => l.text),
})`);
console.log(JSON.stringify({ ok: true, code, ...state }));
browser.ws.close();
