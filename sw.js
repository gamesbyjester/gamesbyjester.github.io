const CACHE_NAME = 'botc-grim-v5';
const ICON_CACHE = 'botc-icons-v1';

const APP_SHELL = [
  './',
  './index.html',
  './tests.html',
  './manifest.json',
  './css/base.css',
  './css/grim.css',
  './css/phases.css',
  './js/app.js',
  './js/state.js',
  './js/storage.js',
  './js/icons.js',
  './js/scriptLoader.js',
  './js/engine.js',
  './js/nightLogic.js',
  './js/bagLogic.js',
  './js/revealGenerator.js',
  './js/stats.js',
  './js/hardware.js',
  './js/tests.js',
  './js/data/characters.js',
  './js/data/nightsheet.js',
  './js/data/jinxes.js',
  './js/data/scripts.js',
  './js/ui/router.js',
  './js/ui/menuAndStats.js',
  './js/ui/grimCanvas.js',
  './js/ui/bagUI.js',
  './js/ui/nightUI.js',
  './js/ui/dayAndVoteUI.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL).catch(() => {}))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== ICON_CACHE)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.includes('/assets/icons/')) {
    event.respondWith(
      caches.open(ICON_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const fetchPromise = fetch(request)
          .then((res) => {
            if (res && res.ok) cache.put(request, res.clone());
            return res;
          })
          .catch(() => cached);
        return cached || fetchPromise;
      })
    );
    return;
  }

  // Bypass browser HTTP cache (GitHub Pages 10m max-age) when online; fall back to SW cache offline
  event.respondWith(
    fetch(new Request(request, { cache: 'no-cache' }))
      .then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(request, clone));
        }
        return res;
      })
      .catch(() => caches.match(request))
  );
});