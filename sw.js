/* ScanBlitz — sw.js
   Offline shell for the installed app. Deliberately shallow:

   - Same-origin GETs only. PeerJS, Tesseract and the STUN/TURN-less signalling all live on
     other origins; caching or intercepting them would break the P2P path, so they are left
     alone entirely.
   - Network first, cache second. This site deploys straight from `main`, so a phone that
     opened it yesterday must not keep serving yesterday's HTML. The cache exists to give an
     offline shell, not to win races.
   - No `skipWaiting` prompts, no background sync, no push. Nothing here runs while idle.
*/

const CACHE = 'sb-shell-v16';

const SHELL = [
  './',
  './index.html',
  './host.html',
  './scan.html',
  './check.html',
  './worker.html',
  './join.html',
  './joincode.html',
  './bulk.html',
  './lend.html',
  './how.html',
  './manifest.json',
  './assets/lend.js',
  './assets/joincode.js',
  './assets/worker.js',
  './assets/wake.js',
  './assets/instance.js',
  './assets/theme.css',
  './assets/core.js',
  './assets/icon.svg',
  './assets/icon-180.png',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/fonts/caveat-600.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // CDNs, PeerJS, OCR weights: untouched
  if (url.pathname.endsWith('/sw.js')) return;       // never serve the worker from cache

  event.respondWith((async () => {
    try {
      const res = await fetch(req);
      if (res && res.ok && res.type === 'basic') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => { /* quota */ });
      }
      return res;
    } catch {
      const hit = await caches.match(req, { ignoreSearch: true });
      if (hit) return hit;
      if (req.mode === 'navigate') {
        const shell = await caches.match('./index.html');
        if (shell) return shell;
      }
      return new Response('Offline, and this page is not cached yet.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }
  })());
});
