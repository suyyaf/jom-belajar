const CACHE = 'jom-belajar-v0.5.0';
const ASSETS = [
  './',
  './index.html',
  './css/app.css',
  './manifest.webmanifest',
  './icons/icon.svg',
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

  const put = (res) => {
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(req, copy));
    }
    return res;
  };

  // The app fetches the question banks with `cache: 'no-cache'` — it wants fresh
  // data, so go to the network first and use the cached copy only when offline.
  if (req.cache === 'no-cache') {
    e.respondWith(
      fetch(req).then(put).catch(() => caches.match(req).then((hit) => hit || caches.match('./index.html'))),
    );
    return;
  }

  e.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then(put).catch(() => caches.match('./index.html'));
    }),
  );
});
