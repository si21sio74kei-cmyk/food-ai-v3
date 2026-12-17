/* FoodGuardian AI Service Worker - Static Asset Caching Only */
const CACHE_NAME = 'fgai-static-v3-2';
const PRECACHE_URLS = [
  '/static/css/main.css',
  '/static/css/enhancements.css',
  '/static/js/i18n.js',
  '/static/js/security.js',
  '/static/js/theme.js',
  '/static/js/stream.js',
  '/static/js/charts.js',
  '/static/js/pwa.js',
  '/static/js/fridge.js',
  '/static/js/voice.js',
  '/static/js/auth.js',
  '/static/js/app.js',
  '/static/icons/icon-192.png',
  '/locales/zh-CN.json',
  '/locales/en-US.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  // Never intercept API or SSE calls
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) {
    return;
  }

  // Stale-while-revalidate for static assets & locale files
  if (url.pathname.startsWith('/static/') || url.pathname.startsWith('/locales/')) {
    event.respondWith(
      caches.open(CACHE_NAME).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then((resp) => {
            if (resp && resp.ok) {
              cache.put(request, resp.clone());
            }
            return resp;
          })
          .catch(() => cached);
        return cached || networkPromise;
      })
    );
    return;
  }

  // Network-first for HTML navigation
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/'))
    );
  }
});
