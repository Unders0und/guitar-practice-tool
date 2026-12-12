const CACHE = 'gpt-v4';
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'manifest.json',
  'icon-192.png',
  'icon-512.png',
  'js/app.js',
  'js/store.js',
  'js/today.js',
  'js/library.js',
  'js/practice.js',
  'js/audio-store.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  // Media streaming uses Range requests; Cache API can't store 206s.
  if (e.request.headers.has('range')) return;
  e.respondWith(
    caches.match(e.request).then((hit) => hit || fetch(e.request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(e.request, copy));
      return res;
    }).catch(() => caches.match('index.html')))
  );
});
