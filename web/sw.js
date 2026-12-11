// Hält die App-Oberfläche im Funkloch verfügbar. Daten laufen nie über diesen Cache.
const C = 'foremat-1';
const SHELL = ['./', 'static/app.js', 'static/live.js', 'static/tournament.js', 'static/account.js', 'static/print.js', 'static/import.js', 'static/facility.js', 'static/qrcode.js', 'static/theme.js', 'static/style.css', 'static/logo.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(SHELL)).catch(() => {}).then(() => skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.endsWith('/api.php')) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const k = r.clone(); caches.open(C).then(c => c.put(e.request, k)); }
    return r;
  }).catch(() => caches.match(e.request)));
});
// Push-Nachrichten (lib/push.php): anzeigen und beim Antippen die passende Seite öffnen
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data.json(); } catch { /* leere Nachricht */ }
  e.waitUntil(registration.showNotification(d.title || 'Foremat', { body: d.body || '', icon: 'static/icon-192.png', badge: 'static/icon-192.png', data: d.url || '#/' }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(registration.scope);
  url.hash = e.notification.data;
  e.waitUntil(clients.matchAll({ type: 'window' }).then(async list => {
    const c = list.find(c => new URL(c.url).pathname.startsWith(url.pathname));
    if (!c) return clients.openWindow(url.href);
    await c.focus().catch(() => {});
    c.postMessage({ open: url.hash });
  }));
});
