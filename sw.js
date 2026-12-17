const CACHE = 'gpt-v202';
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
  'js/library-ui.js',
  'js/song-card.js',
  'js/section-blocks.js',
  'js/chord-chips.js',
  'js/chord-analyzer.js',
  'js/search.js',
  'js/practice.js',
  'js/practice-state.js',
  'js/practice-engine.js',
  'js/practice-view.js',
  'js/notes.js',
  'js/spotify.js',
  'js/week.js',
  'js/audio-store.js',
  'js/player.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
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
  // Network-first for the app shell so updates land immediately;
  // cache is the offline fallback.
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then((res) => {
      if (res.ok && new URL(e.request.url).origin === self.location.origin) {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(e.request, copy));
      }
      return res;
    }).catch(() => caches.match(e.request).then((hit) => hit || caches.match('index.html')))
  );
});
