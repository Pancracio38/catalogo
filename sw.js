// Primero intenta internet (así siempre llega la última versión); si no hay señal, usa lo guardado.
// Guarda los archivos de la app, su tipografía, la lista de fotos de los supermercados y las fotos ya vistas.
const CACHE = 'catalogo';
const BASE = ['./', './index.html', './app.js', './etiquetas.js', './imagenes.json', './manifest.json', './icon-192.png', './icon-512.png', './apple-touch-icon.png'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)));
  self.skipWaiting();
});
self.addEventListener('activate', e => e.waitUntil(caches.open(CACHE).then(c => Promise.all(['./voz-worker.js', './lexico.js'].map(f => c.delete(f)))).then(() => self.clients.claim())));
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
