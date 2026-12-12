'use strict';
// Service worker de la app de administración (/admin): recibe notificaciones push y abre la sección correcta al tocarlas.
// Tiene su propio alcance (/admin), así que no choca con /sw.js del sitio público.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { title: 'QR Admin', body: event.data ? event.data.text() : '' }; }
  const title = String(d.title || 'QR Admin').slice(0, 100);
  event.waitUntil(self.registration.showNotification(title, {
    body: String(d.body || '').slice(0, 300),
    icon: '/img/admin-192.png',
    tag: d.tag || 'qr-admin',
    renotify: true,
    data: { url: typeof d.url === 'string' && d.url.charAt(0) === '/' ? d.url : '/admin' },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || '/admin', self.location.origin);
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (new URL(c.url).pathname === '/admin') {
        await c.focus();
        c.postMessage({ type: 'open', hash: target.hash });
        return;
      }
    }
    await self.clients.openWindow(target.href);
  })());
});
