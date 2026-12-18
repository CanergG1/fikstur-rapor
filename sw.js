// Ağ öncelikli, çevrimdışıyken önbellekten. Dosya ekleyince CACHE sürümünü artırın.
const CACHE = 'fikstur-v21';
const SHELL = ['./', 'index.html', 'editor.html', 'css/app.css', 'js/app.js', 'js/db.js',
  'js/drawing.js', 'js/parts.js', 'js/tol.js', 'js/shifts.js', 'js/sync.js', 'js/editor.js', 'js/trace.js', 'js/loupe.js', 'js/config.js', 'parts/index.json',
  'manifest.webmanifest', 'icons/icon-180.png', 'icons/icon-192.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks =>
  Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return; // Google istekleri dokunulmadan geçer
  e.respondWith(fetch(e.request).then(r => {
    const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r;
  }).catch(() => caches.match(e.request)));
});
