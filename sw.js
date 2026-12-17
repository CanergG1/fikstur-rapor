// Ağ öncelikli, çevrimdışıyken önbellekten. Dosya ekleyince CACHE sürümünü artırın.
const CACHE = 'fikstur-v3';
const SHELL = ['./', 'index.html', 'editor.html', 'css/app.css', 'js/app.js', 'js/db.js',
  'js/drawing.js', 'js/parts.js', 'js/tol.js', 'js/sheets.js', 'js/editor.js', 'parts/index.json'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks =>
  Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then(r => {
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request)));
});
