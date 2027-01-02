// StormSentinel service worker: keeps the app shell and the last /data reply
// so the dashboard opens offline with the last weather it had.
const VERSION = 'stormsentinel-v1';
const SHELL = ['/', '/logo.svg', '/manifest.json'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(VERSION)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Weather API: network first, keep the last good reply for offline use
  if (url.pathname === '/data') {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put('/data', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('/data')),
    );
    return;
  }

  // other origins (tiles, HDRI, APIs) pass straight through
  if (url.origin !== self.location.origin) return;

  // page loads: network first, fall back to the cached shell
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(() => caches.match('/')));
    return;
  }

  // static assets: cache first, then network
  e.respondWith(
    caches.match(req).then((hit) =>
      hit ||
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => hit),
    ),
  );
});
