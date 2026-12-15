const CACHE_NAME = 'sach-tinh-hoa-drxh-v2026.12.15c';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css?v=20261215b',
  './app.js?v=20261215b',
  './books-library.json',
  './manifest.json',
  './assets/icon.svg',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

function networkFirstWithFastCacheFallback(request, timeoutMs = 1200) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (res) => {
      if (!settled && res) {
        settled = true;
        resolve(res);
      }
    };

    const timer = setTimeout(() => {
      caches.match(request).then((cached) => {
        if (cached) finish(cached);
      });
    }, timeoutMs);

    fetch(request)
      .then((response) => {
        clearTimeout(timer);
        if (response && response.status === 200) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        finish(response);
      })
      .catch(() => {
        clearTimeout(timer);
        caches.match(request).then((cached) => {
          if (cached) finish(cached);
          else resolve(new Response('Offline', { status: 503 }));
        });
      });
  });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Static images/icons: cache-first for zero-latency paint
  if (/\.(svg|png|ico|webp)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) =>
        cached || fetch(request).then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, copy));
          }
          return res;
        })
      )
    );
    return;
  }

  // Core app code & JSON: network-first with 1.2s fallback to cache (fresh online, instant on Slow 4G/Offline)
  event.respondWith(networkFirstWithFastCacheFallback(request, 1200));
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
