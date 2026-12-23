/* Gym Tracker Offline-First Service Worker */
const CACHE_NAME = '__BUILD_CACHE_VERSION__';

const FRESH_PRECACHE_URLS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './catalog.json'
];

const STATIC_PRECACHE_URLS = [
  './icons/favicon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './img/exercises/elliptical.webp',
  './img/exercises/rowing-machine.webp',
  './img/exercises/low-row-machine.webp',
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
  './img/exercises/pallof-press.webp',
  './img/exercises/cable-chops.webp',
  './img/exercises/dead-bugs.webp',
  './img/exercises/superman.webp',
  './img/exercises/bird-dog.webp',
  './img/exercises/cobra-child-pose.webp',
  './img/exercises/in-corner-stretch.webp'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then(async (cache) => {
        // Bypass GitHub Pages 10-minute HTTP cache for app shell & catalog on install
        await Promise.all(
          FRESH_PRECACHE_URLS.map(async (url) => {
            const resp = await fetch(new Request(url, { cache: 'reload' }));
            if (resp && resp.ok) {
              await cache.put(url, resp);
            }
          })
        );
        await cache.addAll(STATIC_PRECACHE_URLS);
      })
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

function isFreshFirstPath(request, pathname) {
  return (
    request.mode === 'navigate' ||
    pathname === '/' ||
    pathname.endsWith('/index.html') ||
    pathname.endsWith('/catalog.json') ||
    pathname.endsWith('/manifest.webmanifest')
  );
}

async function networkFirstWithTimeout(request, cache, timeoutMs = 2000) {
  const cached = await cache.match(request, { ignoreSearch: true });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(new Request(request, { cache: 'no-cache' }), {
      signal: controller.signal
    });
    clearTimeout(timer);
    if (response && response.status === 200) {
      cache.put(request, response.clone());
      return response;
    }
    return cached || response;
  } catch {
    clearTimeout(timer);
    if (cached) return cached;
    if (request.mode === 'navigate') {
      const rootCached = (await cache.match('./index.html')) || (await cache.match('./'));
      if (rootCached) return rootCached;
    }
    throw new Error('Offline and resource not cached');
  }
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  if (isFreshFirstPath(event.request, url.pathname)) {
    // Network-first (bypassing max-age=600) with fast 2s fallback to offline cache
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) => networkFirstWithTimeout(event.request, cache, 2000))
    );
    return;
  }

  // Cache-first for WebP diagrams and static icons
  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(event.request, { ignoreSearch: true });
      if (cached) return cached;
      const response = await fetch(event.request);
      if (response && response.status === 200) {
        cache.put(event.request, response.clone());
      }
      return response;
    })
  );
});
