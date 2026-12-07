// Offline cache for the app shell. Bump VERSION on every deploy.
const VERSION = 'kadr-v2';
const SHELL = ['./', 'index.html', 'css/app.css', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png',
  'js/app.js', 'js/db.js', 'js/model.js', 'js/media.js', 'js/player.js', 'js/render.js', 'js/music.js', 'js/export.js', 'js/demux.js', 'js/icons.js',
  'vendor/mp4-muxer.mjs', 'vendor/mp4box.all.mjs', 'vendor/styp-BbiO7KT1.mjs', 'vendor/rolldown-runtime-CNh9ExCG.mjs'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.location.origin)) return;
  // network first so updates arrive; cache as offline fallback
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
