// Keeps a copy of the app on the phone so it opens on weak course signal.
// It always tries for the newest version first, and never stores scores.
const CACHE = 'btc-trial-10';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'config.js', 'rules.js', 'settings.js', 'courses.js', 'engine.js', 'field.js', 'handler.js', 'replay.js', 'practice.js', 'manifest.webmanifest',
  'fonts/inter-400.woff2', 'fonts/inter-600.woff2', 'fonts/inter-700.woff2', 'fonts/barlow-500.woff2', 'fonts/barlow-600.woff2', 'fonts/barlow-700.woff2', 'icons/icon-192.png', 'icons/qr.svg'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((ks) => Promise.all(ks.filter((k) => k.startsWith('btc-trial-') && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const saved = await caches.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request).then(async (r) => { if (r.ok) (await caches.open(CACHE)).put(u.origin + u.pathname, r.clone()); return r; });
    if (!saved) return fresh;
    fresh.catch(() => {});
    return Promise.race([fresh.catch(() => saved), new Promise((ok) => setTimeout(() => ok(saved), 3000))]);
  })());
});
