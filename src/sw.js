/* Gym Tracker Offline-First Service Worker */
const CACHE_NAME = '__BUILD_CACHE_VERSION__';

const PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './catalog.json',
  './icons/favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './img/exercises/elliptical.webp',
  './img/exercises/rowing-machine.webp',
  './img/exercises/incline-db-row.webp',
  './img/exercises/cable-lat-pulldown.webp',
  './img/exercises/cable-face-pull.webp',
  './img/exercises/db-bench-press.webp',
  './img/exercises/incline-db-curl.webp',
  './img/exercises/cable-triceps-pushdown.webp',
  './img/exercises/single-leg-step-down.webp',
  './img/exercises/lunge-med-ball-twist.webp',
  './img/exercises/rdl.webp',
  './img/exercises/single-leg-rdl-kb.webp',
  './img/exercises/glute-bridges.webp',
  './img/exercises/cable-leg-raise.webp',
  './img/exercises/plank.webp',
  './img/exercises/dynamic-plank.webp',
  './img/exercises/side-plank.webp',
  './img/exercises/side-plank-leg-raise.webp',
  './img/exercises/superman.webp',
  './img/exercises/bird-dog.webp',
  './img/exercises/cobra-child-pose.webp',
  './img/exercises/in-corner-stretch.webp'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Stale-while-revalidate: instant <20ms offline/flaky-gym-Wi-Fi response + background update
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(event.request, { ignoreSearch: true });
      const networkFetch = fetch(event.request)
        .then((response) => {
          if (response && response.status === 200) {
            cache.put(event.request, response.clone());
          }
          return response;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
