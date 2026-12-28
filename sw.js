/**
 * TradeLens Service Worker — offline shell caching.
 * - API calls (`/api/*`, `/health`): network-only (never cache private AI/stale quotes in SW)
 * - Static app shell: stale-while-revalidate for fast offline-resilient loads
 */

const CACHE_NAME = 'tradelens-shell-v15';
const APP_SHELL = [
  './',
  './index.html',
  './favicon.svg',
  './manifest.webmanifest',
  './assets/logo.svg',
  './sample-statement.csv',
  './css/variables.css',
  './css/layout.css',
  './css/components.css',
  './css/pages.css',
  './js/config.js',
  './js/i18n.js',
  './js/utils.js',
  './js/csv.js',
  './js/engine.js',
  './js/charts.js',
  './js/pdf.js',
  './js/app.js',
  './js/services/ai.js',
  './js/services/marketData.js',
  './js/ui/dropdown.js',
  './js/ui/modal.js',
  './js/ui/render.js',
  './js/ui/toast.js',
  './js/pages/habits.js',
  './js/pages/notes.js',
  './js/pages/ledger.js',
  './js/pages/profile.js',
  './js/pages/savings.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()).catch(() => {})
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;
  const signalsBase = new URL('./signals/', self.registration.scope).pathname;
  const signalsNoSlash = signalsBase.slice(0, -1);
  if (url.pathname === signalsNoSlash || url.pathname.startsWith(signalsBase)) return;

  event.respondWith(
    caches.match(req).then((cached) => {
      const fetchPromise = fetch(req)
        .then((res) => {
          if (res && res.ok && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => cached);
      return cached || fetchPromise;
    })
  );
});
