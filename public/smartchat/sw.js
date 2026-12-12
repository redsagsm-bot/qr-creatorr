'use strict';
// Service worker de Smart Chat (alcance /smartchat/): recibe los avisos push, SIEMPRE muestra una notificación
// y guarda el resultado en un registro de diagnóstico que la pantalla "Avisos" puede leer.
const DIAG = 'sc-diag';
async function logPush(entry) {
  try {
    const c = await caches.open(DIAG);
    const prev = await c.match('/__push');
    const old = prev ? await prev.json() : { count: 0 };
    await c.put('/__push', new Response(JSON.stringify(Object.assign({ count: (old.count || 0) + 1 }, entry))));
  } catch (e) { /* sin caché: no pasa nada */ }
}

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = { title: 'Smart Chat', body: event.data ? event.data.text() : '' }; }
  const title = String(d.title || 'Smart Chat').slice(0, 100);
  const url = typeof d.url === 'string' && d.url.indexOf('/smartchat') === 0 ? d.url : '/smartchat/';
  event.waitUntil((async () => {
    const entry = { ts: Date.now(), title, kind: d.kind || '' };
    try {
      await self.registration.showNotification(title, {
        body: String(d.body || '').slice(0, 300),
        icon: '/img/sc-192.png',
        badge: '/img/sc-badge-96.png',
        tag: d.tag || 'smartchat',
        renotify: true,
        data: { url },
      });
      entry.shown = true;
    } catch (e) {
      entry.shown = false; entry.err = String(e && e.message || e).slice(0, 200);
      // Último recurso: una notificación mínima sin imágenes ni opciones especiales.
      try { await self.registration.showNotification(title, { body: String(d.body || '').slice(0, 300), data: { url } }); entry.shown = true; entry.fallback = true; } catch (e2) { /* sin permiso */ }
    }
    await logPush(entry);
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || '/smartchat/', self.location.origin);
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (new URL(c.url).pathname.indexOf('/smartchat') === 0 && new URL(c.url).pathname !== '/smartchat/login') {
        await c.focus();
        c.postMessage({ type: 'open', hash: target.hash });
        return;
      }
    }
    await self.clients.openWindow(target.href);
  })());
});
