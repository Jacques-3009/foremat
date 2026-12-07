// Hält die App-Oberfläche im Funkloch verfügbar. Daten laufen nie über diesen Cache.
const C = 'foremat-1';
const SHELL = ['./', 'static/app.js', 'static/live.js', 'static/tournament.js', 'static/account.js', 'static/print.js', 'static/import.js', 'static/qrcode.js', 'static/theme.js', 'static/style.css', 'static/logo.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(SHELL)).then(() => skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.endsWith('/api.php')) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)); }
    return r;
  }).catch(() => caches.match(e.request)));
});
