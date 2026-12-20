// Primero intenta internet (así siempre llega la última versión); si no hay señal, usa lo guardado.
// Solo guarda los archivos de la app y su tipografía, no las imágenes buscadas en internet.
const CACHE = 'catalogo';
const BASE = ['./', './index.html', './app.js', './voz-worker.js', './lexico.js', './manifest.json', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)));
  self.skipWaiting();
});
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);
  const mine = u.origin === self.location.origin, font = /fonts\.(googleapis|gstatic)\.com$/.test(u.hostname);
  if (!mine && !font) return;
  e.respondWith(
    fetch(r).then(res => {
      if (res.ok || res.type === 'opaque') { const cp = res.clone(); caches.open(CACHE).then(c => c.put(r, cp)); }
      return res;
    }).catch(() => caches.match(r, {ignoreSearch: mine}).then(m => m || (r.mode === 'navigate' ? caches.match('./index.html') : undefined)))
  );
});
