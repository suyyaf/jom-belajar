const CACHE = 'jom-belajar-v0.6.1';
const ASSETS = [
  './',
  './index.html',
  './css/app.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './js/app.js',
  './js/store.js',
  './js/scheduler.js',
  './js/quiz.js',
  './js/trace.js',
  './js/strokes.js',
  './js/speech.js',
  './js/reading.js',
  './js/progress.js',
  './js/review.js',
  './data/curriculum/t1-bm.json',
  './data/curriculum/t1-math.json',
  './data/curriculum/t1-bi.json',
  './data/curriculum/t1-adm.json',
  './data/items/t1-bm.json',
  './data/items/t1-math.json',
  './data/items/t1-bi.json',
  './data/items/t1-adm.json',
  './data/reading/t1-bm.json',
  './data/reading/t1-bi.json',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Same-origin GETs only; nothing cross-origin is ever cached.
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;

  // Cache the response before handing it to the page — a fire-and-forget put can
  // lose the write when the worker is shut down between fetches.
  const put = async (res) => {
    if (res.ok && res.type === 'basic') {
      try {
        const c = await caches.open(CACHE);
        await c.put(req, res.clone());
      } catch { /* quota or a torn-down cache: serve the response anyway */ }
    }
    return res;
  };

  // Offline fallback: a page navigation (or the root path) gets the cached app
  // shell; any other uncached request — a script, a data file — is a real network
  // error, never index.html under a JSON or JavaScript content type.
  const offline = () => (req.mode === 'navigate'
    ? caches.match('./index.html').then((hit) => hit || Response.error())
    : Response.error());

  // The app fetches the question banks with `cache: 'no-cache'` — it wants fresh
  // data, so go to the network first and use the cached copy only when offline.
  if (req.cache === 'no-cache') {
    e.respondWith(
      fetch(req).then(put).catch(() => caches.match(req).then((hit) => hit || offline())),
    );
    return;
  }

  e.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then(put).catch(offline);
    }),
  );
});
