'use strict';
// Service worker mínimo: solo muestra una página sin conexión cuando falla la navegación.
// No guarda en caché la API, los enlaces cortos (/r/), Stripe ni el generador; todo lo demás va a la red.
const CACHE = 'qr-offline-v1';
const OFFLINE = '/offline.html';
const PRECACHE = [OFFLINE, '/css/styles.css', '/favicon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.mode !== 'navigate') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/r/')) return;
  event.respondWith(fetch(req).catch(() => caches.match(OFFLINE)));
});
