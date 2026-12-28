// 改版時把版本號加 1
const V = 'only-songs-v7';
const FILES = ['./', 'style.css', 'app.js', 'fonts/chenyuluoyan.woff2', 'fonts/iansui-rest.woff2', 'fonts/jimmy-extra.woff2', 'manifest.webmanifest', 'icons/note-180.png', 'icons/note-192.png', 'icons/note-512.png', 'icons/note-mask-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(V).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('only-songs-') && n !== V).map(n => caches.delete(n)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
