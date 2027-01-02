/* FoodGuardian AI Service Worker - Static Asset Caching Only */
const CACHE_NAME = 'fgai-static-v3-29';
const PRECACHE_URLS = [
  '/static/fonts/fraunces-latin.woff2',
  '/static/fonts/manrope-latin.woff2',
  '/static/css/main.css',
  '/static/css/enhancements.css',
  '/static/css/auth-stage.css',
  '/static/css/motion-apple.css',
  '/static/js/i18n.js',
  '/static/js/security.js',
  '/static/js/theme.js',
  '/static/js/stream.js',
  '/static/js/charts.js',
  '/static/js/pwa.js',
  '/static/js/fridge.js',
  '/static/js/voice.js',
  '/static/js/auth-stage.js',
  '/static/js/auth.js',
  '/static/js/motion-apple.js',
  '/static/js/app.js',
  '/static/icons/brand-logo.svg',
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

  // Network-first for static assets & locale files.
  // 旧版本用 stale-while-revalidate（缓存优先）会把部署前的旧 app.js/i18n 一直喂给回访用户，
  // 与新 HTML 不匹配时会卡在启动遮罩。改为网络优先：始终先拿最新代码，仅在离线时回退缓存。
  if (url.pathname.startsWith('/static/') || url.pathname.startsWith('/locales/')) {
    event.respondWith(
      fetch(request)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return resp;
        })
        .catch(async () => (await caches.match(request)) || Response.error())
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
