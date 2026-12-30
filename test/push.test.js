'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { fakeStripe, listen, Client, tmpDir } = require('./helpers');

const stripeFake = fakeStripe();
let base;
let app;
const sent = [];
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';

test.before(async () => {
  const stripeBase = await listen(stripeFake.srv);
  process.env.DATA_DIR = tmpDir();
  process.env.STRIPE_SECRET_KEY = 'sk_test_falso';
  process.env.STRIPE_API_BASE = stripeBase;
  process.env.STRIPE_PRICE_PRO_MONTHLY = 'price_month';
  process.env.ADMIN_EMAILS = 'jefa-push@example.com';
  process.env.REGISTER_RATE_LIMIT = '1000';
  process.env.VISIT_IP_LIMIT = '1000';
  process.env.CHAT_IP_LIMIT = '1000';
  process.env.GEO_LOOKUP = '0';
  app = require('../server.js');
  app.notifier.setSender(async (sub, payload, opts) => { sent.push({ sub, payload: JSON.parse(payload), opts }); });
  base = await listen(app.server);
});
test.after(() => { app.server.close(); stripeFake.srv.close(); });

async function anon() { const c = new Client(base); await c.getConfig(); return c; }
async function user(email) {
  const c = new Client(base);
  await c.getConfig();
  let r = await c.req('POST', '/api/auth/registro', { email, password: 'contrasena123' });
  if (r.status === 409) r = await c.req('POST', '/api/auth/login', { email, password: 'contrasena123' });
  assert.ok(r.status === 201 || r.status === 200, JSON.stringify(r.data));
  return c;
}
const fakeSub = (n = 1) => ({
  endpoint: 'https://push.example.test/send/' + 'abcdef0123456789'.repeat(3) + n,
  keys: { p256dh: crypto.randomBytes(65).toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') },
});
const visitCount = () => app.db.prepare('SELECT COUNT(*) c FROM site_visits').get().c;
const beacon = (c, body, headers = {}) => c.req('POST', '/api/visit', body, { noCsrf: true, headers: Object.assign({ 'user-agent': UA, 'accept-language': 'es-MX,es;q=0.9', 'x-real-ip': '203.0.113.10' }, headers) });

test('endpoints de push del admin: 401/404 sin sesión de administrador', async () => {
  const a = await anon();
  assert.equal((await a.req('GET', '/api/admin/push')).status, 401);
  assert.equal((await a.req('POST', '/api/admin/push/test', {})).status, 401);
  const n = await user('normal-push@example.com');
  for (const [m, p] of [['GET', '/api/admin/push'], ['POST', '/api/admin/push/subscribe'], ['POST', '/api/admin/push/unsubscribe'], ['POST', '/api/admin/push/settings'], ['POST', '/api/admin/push/test']]) {
    assert.equal((await n.req(m, p, m === 'POST' ? {} : undefined)).status, 404, p);
  }
});

test('las llaves VAPID se crean una vez, se guardan en la base y no se exponen (solo la pública)', async () => {
  const admin = await user('jefa-push@example.com');
  const r = await admin.req('GET', '/api/admin/push');
  assert.equal(r.status, 200);
  assert.match(r.data.publicKey, /^[A-Za-z0-9_-]{87}$/);
  assert.equal(r.data.publicKey, app.db.prepare("SELECT value FROM settings WHERE key = 'vapid_public'").get().value);
  assert.ok(!JSON.stringify(r.data).includes(app.db.prepare("SELECT value FROM settings WHERE key = 'vapid_private'").get().value));
  const PUSH = require('../lib/push');
  const { getSetting, setSetting } = require('../lib/db');
  const again = PUSH.createNotifier({ db: app.db, getSetting, setSetting });
  assert.equal(again.publicKey, r.data.publicKey);
  process.env.VAPID_PUBLIC_KEY = 'PUB'; process.env.VAPID_PRIVATE_KEY = 'PRIV';
  try { assert.equal(PUSH.createNotifier({ db: app.db, getSetting, setSetting }).publicKey, 'PUB'); } finally { delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY; }
});

test('suscribir, probar, ajustes y limpieza de suscripciones caducadas (410)', async () => {
  const admin = await user('jefa-push@example.com');
  assert.equal((await admin.req('POST', '/api/admin/push/subscribe', { subscription: { endpoint: 'http://inseguro', keys: {} } })).status, 400);
  assert.equal((await admin.req('POST', '/api/admin/push/test', {})).status, 400); // sin dispositivos
  const s1 = fakeSub(1), s2 = fakeSub(2);
  assert.equal((await admin.req('POST', '/api/admin/push/subscribe', { subscription: s1 })).status, 201);
  assert.equal((await admin.req('POST', '/api/admin/push/subscribe', { subscription: s2 })).status, 201);
  assert.equal((await admin.req('POST', '/api/admin/push/subscribe', { subscription: s2 })).data.devices, 2); // sin duplicar
  sent.length = 0;
  const t = await admin.req('POST', '/api/admin/push/test', {});
  assert.equal(t.data.sent, 2);
  assert.equal(sent[0].payload.title, 'Prueba de Smart Chat');
  assert.ok(sent[0].opts.vapidDetails.publicKey && sent[0].opts.vapidDetails.privateKey);
  // 410 en una de ellas: se elimina
  app.notifier.setSender(async (sub) => { if (sub.endpoint === s2.endpoint) throw Object.assign(new Error('gone'), { statusCode: 410 }); });
  const t2 = await admin.req('POST', '/api/admin/push/test', {});
  assert.deepEqual([t2.data.sent, t2.data.removed], [1, 1]);
  assert.equal(app.db.prepare('SELECT COUNT(*) c FROM push_subscriptions').get().c, 1);
  app.notifier.setSender(async (sub, payload, opts) => { sent.push({ sub, payload: JSON.parse(payload), opts }); });
  assert.equal((await admin.req('POST', '/api/admin/push/settings', { visits: false })).data.settings.visits, false);
  assert.equal((await admin.req('GET', '/api/admin/push')).data.settings.chat, true);
  await admin.req('POST', '/api/admin/push/settings', { visits: true });
  assert.equal((await admin.req('POST', '/api/admin/push/unsubscribe', { endpoint: s1.endpoint })).data.devices, 0);
});

test('baliza /api/visit: visita real cuenta; bots, rutas raras, sin idioma, tipo equivocado y admin se ignoran', async () => {
  const a = await anon();
  const before = visitCount();
  assert.equal((await beacon(a, { path: '/qr-wifi', vid: 'a'.repeat(32), app: 0, ref: 'www.google.com' })).status, 204);
  assert.equal(visitCount(), before + 1);
  const row = app.db.prepare('SELECT * FROM site_visits ORDER BY id DESC LIMIT 1').get();
  assert.equal(row.path, '/qr-wifi'); assert.equal(row.os, 'Android'); assert.equal(row.referrer, 'google.com');
  const ignored = [
    () => beacon(a, { path: '/' }, { 'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }),
    () => beacon(a, { path: '/' }, { 'user-agent': 'Mozilla/5.0 HeadlessChrome/126.0 Safari/537.36' }),
    () => beacon(a, { path: '/' }, { 'user-agent': 'python-requests/2.31' }),
    () => beacon(a, { path: '/' }, { 'user-agent': 'curl/8.0' }),
    () => beacon(a, { path: '/' }, { 'accept-language': '' }),
    () => beacon(a, { path: '/wp-login.php' }),
    () => beacon(a, { path: '/xmlrpc.php' }),
    () => beacon(a, { path: '/admin' }),
    () => beacon(a, { path: '/api/config' }),
    () => beacon(a, { path: '/../etc/passwd' }),
    () => beacon(a, { path: '/no-existe-esta-pagina' }),
    () => beacon(a, { path: '/' }, { origin: 'https://malo.example' }),
    () => a.req('POST', '/api/visit', 'path=/', { raw: true, noCsrf: true, headers: { 'content-type': 'text/plain', 'user-agent': UA, 'accept-language': 'es' } }),
  ];
  for (const f of ignored) assert.equal((await f()).status, 204);
  assert.equal(visitCount(), before + 1, 'ninguna de las ignoradas se guardó');
  // sesión de administrador: no cuenta (aunque venga de otra IP)
  const admin = await user('jefa-push@example.com');
  assert.equal((await beacon(admin, { path: '/precios' }, { 'x-real-ip': '203.0.113.11' })).status, 204);
  assert.equal(visitCount(), before + 1);
  // la IP desde la que el admin usó el panel también se descarta (aunque no lleve su cookie)
  await admin.req('GET', '/api/admin/push', undefined, { headers: { 'x-real-ip': '198.51.100.7' } });
  assert.equal((await beacon(a, { path: '/precios' }, { 'x-real-ip': '198.51.100.7' })).status, 204);
  assert.equal(visitCount(), before + 1);
  assert.equal((await beacon(a, { path: '/precios' }, { 'x-real-ip': '203.0.113.12' })).status, 204);
  assert.equal(visitCount(), before + 2);
});

test('notificaciones de visitas: una por visitante cada 30 min, tope global de 1 cada 2 min con agrupación; chat 1/min por conversación', async () => {
  const PUSH = require('../lib/push');
  const { openDb, getSetting, setSetting } = require('../lib/db');
  const db = openDb(tmpDir());
  PUSH.migrate(db);
  let t = 1e12; const out = [];
  const n = PUSH.createNotifier({ db, getSetting, setSetting, now: () => t, sender: async (sub, payload) => { out.push(JSON.parse(payload)); } });
  n.addSubscription(fakeSub(9), { userId: 1, ua: UA });
  const v = (p) => ({ path: p, country: 'MX', os: 'Android', app: 0, referrer: '' });
  assert.equal(n.notifyVisit(v('/qr-wifi'), ['v:1', 'i:1']), true);
  await n.flushVisits();
  assert.equal(out.length, 1);
  assert.equal(out[0].title, 'Nueva visita');
  assert.equal(out[0].body, 'Visita desde 🇲🇽 México · /qr-wifi · Directo · Android');
  // mismo visitante: se ignora; otro IP con mismo vid: también
  t += 60e3;
  assert.equal(n.notifyVisit(v('/'), ['v:1', 'i:5']), false);
  // tres visitantes nuevos dentro de los 2 minutos: se agrupan y no salen todavía
  assert.equal(n.notifyVisit(v('/a'), ['v:2', 'i:2']), true);
  assert.equal(n.notifyVisit(v('/b'), ['v:3', 'i:3']), true);
  assert.equal(n.notifyVisit(Object.assign(v('/precios'), { app: 1 }), ['v:4', 'i:4']), true);
  await n.flushVisits();
  assert.equal(out.length, 1);
  t += 61e3; // ya pasaron 2 min desde el último envío
  await n.flushVisits();
  assert.equal(out.length, 2);
  assert.equal(out[1].title, '3 visitas nuevas');
  assert.match(out[1].body, /^Última: Visita desde 🇲🇽 México · \/precios · Directo · app$/);
  clearTimeout(n.state.timer);
  // 30 min después el mismo visitante vuelve a contar
  t += 31 * 60e3;
  assert.equal(n.notifyVisit(v('/'), ['v:1', 'i:1']), true);
  clearTimeout(n.state.timer);
  // apagado desde ajustes
  n.saveSettings({ visits: false, chat: true });
  assert.equal(n.notifyVisit(v('/'), ['v:77']), false);
  // chat
  out.length = 0;
  assert.equal(await n.notifyChat({ id: 5, name: 'Ana', email: '' }, 'Hola, necesito ayuda'), true);
  assert.equal(out[0].title, 'Nuevo mensaje en el chat');
  assert.equal(out[0].body, 'Ana: Hola, necesito ayuda');
  assert.equal(out[0].url, '/smartchat/#chat=5');
  assert.equal(await n.notifyChat({ id: 5, name: 'Ana' }, 'otro'), false);
  assert.equal(await n.notifyChat({ id: 6, name: '', email: 'x@y.mx' }, 'otro'), true);
  t += 61e3;
  assert.equal(await n.notifyChat({ id: 5, name: 'Ana' }, 'otro más'), true);
});

test('mensaje del chat de un visitante dispara una notificación con enlace a la conversación', async () => {
  const admin = await user('jefa-push@example.com');
  await admin.req('POST', '/api/admin/push/subscribe', { subscription: fakeSub(3) });
  sent.length = 0;
  const v = await anon();
  const V = 'e5'.repeat(16);
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: V, text: 'Quiero un QR de WiFi', name: 'Luis' })).status, 201);
  await new Promise((r) => setTimeout(r, 50));
  const n = sent.find((x) => x.payload.kind === 'chat');
  assert.ok(n);
  assert.equal(n.payload.body, 'Luis: Quiero un QR de WiFi\nIP 127.0.0.1'); // en local la IP es la del propio equipo
  const id = app.db.prepare('SELECT id FROM chat_conversations WHERE visitor_id = ?').get(V).id;
  assert.equal(n.payload.url, '/smartchat/#chat=' + id);
  await admin.req('DELETE', '/api/admin/chat/' + id);
  await admin.req('POST', '/api/admin/push/unsubscribe', { endpoint: fakeSub(3).endpoint });
});

test('web-push: el mensaje cifrado se descifra con las llaves del receptor y la cabecera VAPID es válida', async () => {
  let webpush, ece;
  try { webpush = require('web-push'); ece = require('http_ece'); } catch { return; }
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  const sub = { endpoint: 'https://fcm.example.test/fcm/send/xyz', keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: auth.toString('base64url') } };
  const { publicKey, privateKey } = require('../lib/push').generateVapid();
  const d = webpush.generateRequestDetails(sub, JSON.stringify({ title: 'Nueva visita', body: '/qr-wifi' }), { vapidDetails: { subject: 'mailto:a@b.mx', publicKey, privateKey }, TTL: 60 });
  const plain = ece.decrypt(d.body, { version: 'aes128gcm', privateKey: ecdh, authSecret: auth.toString('base64url') });
  assert.equal(JSON.parse(plain.toString()).title, 'Nueva visita');
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(d.headers.Authorization);
  assert.ok(m);
  assert.equal(m[2], publicKey);
  const [h, p, sig] = m[1].split('.');
  assert.equal(JSON.parse(Buffer.from(p, 'base64url')).aud, 'https://fcm.example.test');
  const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: Buffer.from(publicKey, 'base64url').subarray(1, 33).toString('base64url'), y: Buffer.from(publicKey, 'base64url').subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(h + '.' + p), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
});

test('assetlinks incluye la app de administración; manifest y service worker de /admin', async () => {
  const j = await (await fetch(base + '/.well-known/assetlinks.json')).json();
  assert.equal(j.length, 2);
  assert.equal(j[0].target.package_name, 'com.qrgenerador.app');
  assert.equal(j[1].target.package_name, 'com.smartchat.panel');
  assert.equal(j[1].target.sha256_cert_fingerprints[0], j[0].target.sha256_cert_fingerprints[0]);
  const m = await (await fetch(base + '/admin.webmanifest')).json();
  assert.equal(m.name, 'QR Admin'); assert.equal(m.start_url, '/admin'); assert.equal(m.scope, '/admin');
  for (const i of m.icons) assert.equal((await fetch(base + i.src)).status, 200);
  const sw = await fetch(base + '/admin-sw.js');
  assert.equal(sw.status, 200);
  assert.equal(sw.headers.get('service-worker-allowed'), '/admin');
  assert.match(sw.headers.get('cache-control'), /no-cache/);
  const t = await sw.text();
  assert.match(t, /addEventListener\('push'/); assert.match(t, /notificationclick/);
  const fs = require('node:fs'), path = require('node:path');
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'admin.html'), 'utf8');
  assert.match(html, /rel="manifest" href="\/admin\.webmanifest"/);
  assert.match(html, /<script src="\/js\/admin-push\.js" defer><\/script>/);
  const home = await (await fetch(base + '/')).text();
  assert.ok(!/admin-sw|admin\.webmanifest/.test(home));
});

test('Smart Chat: /smartchat exige sesión de administrador, redirige a su propio login y no lleva marca del generador', async () => {
  const fs = require('node:fs'), path = require('node:path');
  const r = await fetch(base + '/smartchat', { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/smartchat/login');
  assert.equal((await fetch(base + '/smartchat/', { redirect: 'manual' })).status, 302);
  const n = await user('normal-sc@example.com');
  const rn = await n.req('GET', '/smartchat/', undefined, { redirect: 'manual' }).catch(() => null);
  const admin = await user('jefa-push@example.com');
  const ra = await fetch(base + '/smartchat/', { headers: { cookie: admin.cookieHeader() } });
  assert.equal(ra.status, 200);
  const html = await ra.text();
  assert.match(html, /<title>Smart Chat<\/title>/);
  assert.match(html, /manifest" href="\/smartchat\/manifest\.webmanifest"/);
  // Ajustes muestra a propósito el proyecto (www.qr-generador.com) y el enlace «Visita qr-generador.com», como pidió Marcos.
  const sinProyecto = html.replace(/\/img\/sc-/g, '').replace(/www\.qr-generador\.com/g, '').replace(/Visita qr-generador\.com/g, '').replace(/https:\/\/www\.qr-generador\.com\//g, '');
  assert.ok(!/QR|generador|qr-generador/i.test(sinProyecto), 'sin marca del generador en la pantalla');
  const nonAdmin = await fetch(base + '/smartchat/', { redirect: 'manual', headers: { cookie: n.cookieHeader() } });
  assert.equal(nonAdmin.status, 302);
  assert.equal(nonAdmin.headers.get('location'), '/smartchat/login?e=1');
  void rn;
  const login = await (await fetch(base + '/smartchat/login')).text();
  assert.match(login, /Smart Chat/);
  assert.ok(!/QR|generador/i.test(login.replace(/\/img\/sc-/g, '')));
  assert.equal((await fetch(base + '/smartchat/app.html', { redirect: 'manual' })).status, 301);
  const m = await (await fetch(base + '/smartchat/manifest.webmanifest')).json();
  assert.equal(m.name, 'Smart Chat'); assert.equal(m.start_url, '/smartchat/'); assert.equal(m.scope, '/smartchat/');
  assert.ok(!/qr/i.test(JSON.stringify(m)) || !/QR|generador/i.test(JSON.stringify(m)));
  for (const i of m.icons) assert.equal((await fetch(base + i.src)).status, 200, i.src);
  assert.equal((await fetch(base + '/img/sc-badge-96.png')).status, 200);
  const sw = await fetch(base + '/smartchat/sw.js');
  assert.equal(sw.headers.get('service-worker-allowed'), '/smartchat/');
  const swt = await sw.text();
  assert.match(swt, /showNotification/); assert.match(swt, /event\.waitUntil/); assert.ok(!/QR|generador/i.test(swt));
  const js = fs.readFileSync(path.join(__dirname, '..', 'public', 'smartchat', 'app.js'), 'utf8');
  assert.ok(!/innerHTML/.test(js));
  assert.match((await (await fetch(base + '/robots.txt')).text()), /Disallow: \/smartchat/);
});

test('API de visitas del admin y diagnóstico de dispositivos', async () => {
  const a = await anon();
  assert.equal((await a.req('GET', '/api/admin/visits')).status, 401);
  const admin = await user('jefa-push@example.com');
  const c = await anon();
  await beacon(c, { path: '/precios', vid: 'f6'.repeat(16), app: 1 }, { 'x-real-ip': '203.0.113.77' });
  const r = await admin.req('GET', '/api/admin/visits');
  assert.equal(r.status, 200);
  assert.ok(r.data.stats.week >= 1 && r.data.stats.day >= 1);
  assert.equal(r.data.visits[0].path, '/precios');
  assert.equal(r.data.visits[0].app, true);
  await admin.req('POST', '/api/admin/push/subscribe', { subscription: fakeSub(8) });
  const p = await admin.req('GET', '/api/admin/push');
  assert.equal(p.data.deviceList[0].host, 'push.example.test');
  assert.ok(!JSON.stringify(p.data.deviceList).includes('abcdef0123'));
  await admin.req('POST', '/api/admin/push/unsubscribe', { endpoint: fakeSub(8).endpoint });
});

test('ubicación aproximada e IP: base local geoip-lite, textos en español y origen del tráfico', () => {
  const GEO = require('../lib/geo');
  const PUSH = require('../lib/push');
  assert.equal(GEO.available(), true, 'geoip-lite instalado');
  const mty = GEO.lookup('2806:103e::1');
  assert.equal(mty.country, 'MX');
  assert.equal(GEO.flagEmoji('MX'), '🇲🇽');
  assert.equal(GEO.normalizeIp('::ffff:8.8.8.8'), '8.8.8.8');
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.0.5', '::1', '100.64.0.1', '']) assert.equal(GEO.lookup(ip), null, ip);
  assert.equal(GEO.placeText({ city: 'Monterrey', region: 'NLE', country: 'MX' }), 'Monterrey, NL, México');
  assert.equal(GEO.placeText({ city: 'San Luis Potosí City', region: 'SLP', country: 'MX' }), 'San Luis Potosí, SLP, México');
  assert.equal(GEO.placeText({ city: 'Mexico City', region: 'CMX', country: 'MX' }), 'Ciudad de México, CDMX, México');
  assert.equal(GEO.placeText({ city: '', region: '', country: 'US' }), 'Estados Unidos');
  assert.equal(PUSH.sourceName(''), 'Directo');
  assert.equal(PUSH.sourceName('www.google.com.mx'), 'Google');
  assert.equal(PUSH.sourceName('l.facebook.com'), 'Facebook');
  assert.equal(PUSH.sourceName('m.instagram.com'), 'Instagram');
  assert.equal(PUSH.sourceName('ejemplo.org'), 'ejemplo.org');
  assert.equal(PUSH.visitBody({ path: '/qr-wifi', cc: 'MX', region: 'NLE', city: 'Monterrey', ip: '1.2.3.4', referrer: 'google.com', os: 'Android' }),
    'Visita desde 🇲🇽 Monterrey, NL, México · IP 1.2.3.4 · /qr-wifi · Google · Android');
  assert.equal(PUSH.originText({ cc: 'CO', region: 'ANT', city: 'Medellín', ip: '190.0.0.1' }), '🇨🇴 Medellín, ANT · IP 190.0.0.1');
  assert.equal(PUSH.downloadBody({ title: 'Descarga REDSA SEO v2.7.3', host: 'www.redsaseo.com', cc: 'MX', region: 'NLE', city: 'Monterrey', ip: '1.2.3.4' }),
    'Descarga REDSA SEO v2.7.3 · www.redsaseo.com · 🇲🇽 Monterrey, NL, México · IP 1.2.3.4');
  assert.equal(PUSH.downloadPayload({ title: 'Descarga REDSA SEO v2.7.3', host: 'www.redsaseo.com' }).title, 'Descarga del plugin');
  assert.equal(PUSH.downloadPayload({ title: 'Descarga REDSA SEO v2.7.3', host: 'www.redsaseo.com' }).kind, 'download');
});

test('la baliza guarda IP real (proxy) y ubicación; la API de visitas del admin las devuelve; el chat guarda su origen', async () => {
  const a = await anon();
  const before = visitCount();
  assert.equal((await beacon(a, { path: '/qr-wifi', vid: 'c3'.repeat(16), ref: 'www.google.com' }, { 'x-real-ip': '2806:103e::1' })).status, 204);
  assert.equal(visitCount(), before + 1);
  const row = app.db.prepare('SELECT * FROM site_visits ORDER BY id DESC LIMIT 1').get();
  assert.equal(row.ip, '2806:103e::1');
  assert.equal(row.cc, 'MX');
  assert.equal(row.city, 'Aguascalientes');
  const admin = await user('jefa-push@example.com');
  const r = await admin.req('GET', '/api/admin/visits');
  const v = r.data.visits[0];
  assert.equal(v.ip, '2806:103e::1');
  assert.equal(v.place, 'Aguascalientes, Ags., México');
  assert.equal(v.flag, '🇲🇽');
  assert.equal(v.source, 'Google');
  // sin sesión de admin no se ven IP ni ubicación
  assert.equal((await a.req('GET', '/api/admin/visits')).status, 401);
  // la IP del administrador sigue sin contar
  await admin.req('GET', '/api/admin/visits', undefined, { headers: { 'x-real-ip': '198.51.100.99' } });
  assert.equal((await beacon(a, { path: '/' }, { 'x-real-ip': '198.51.100.99' })).status, 204);
  assert.equal(visitCount(), before + 1);
  // chat: origen de la conversación visible en el detalle para el admin y en la notificación
  await admin.req('POST', '/api/admin/push/subscribe', { subscription: fakeSub(11) });
  sent.length = 0;
  const V = 'd4'.repeat(16);
  assert.equal((await a.req('POST', '/api/chat/message', { visitor: V, text: 'Hola', name: 'Rosa' }, { headers: { 'x-real-ip': '190.0.0.1' } })).status, 201);
  await new Promise((res) => setTimeout(res, 80));
  const n = sent.find((x) => x.payload.kind === 'chat');
  assert.ok(n);
  assert.equal(n.payload.body, 'Rosa: Hola\n🇨🇴 Medellín, ANT · IP 190.0.0.1');
  const id = app.db.prepare('SELECT id FROM chat_conversations WHERE visitor_id = ?').get(V).id;
  const d = await admin.req('GET', '/api/admin/chat/' + id);
  assert.equal(d.data.conversation.origin.ip, '190.0.0.1');
  assert.equal(d.data.conversation.origin.place, 'Medellín, ANT, Colombia');
  await admin.req('DELETE', '/api/admin/chat/' + id);
  await admin.req('POST', '/api/admin/push/unsubscribe', { endpoint: fakeSub(11).endpoint });
});

test('la migración agrega columnas de ubicación a una base anterior sin perder visitas', () => {
  const { openDb } = require('../lib/db');
  const PUSH = require('../lib/push');
  const db = openDb(tmpDir());
  db.exec('CREATE TABLE site_visits (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, path TEXT NOT NULL, country TEXT, os TEXT, app INTEGER NOT NULL DEFAULT 0, referrer TEXT)');
  db.prepare('INSERT INTO site_visits (ts, path) VALUES (?, ?)').run(Date.now(), '/');
  PUSH.migrate(db);
  PUSH.migrate(db); // idempotente
  const cols = db.prepare('PRAGMA table_info(site_visits)').all().map((c) => c.name);
  for (const c of ['ip', 'city', 'region', 'cc', 'visitor_id', 'event', 'title', 'version', 'host', 'is_bot']) assert.ok(cols.includes(c), c);
  assert.equal(db.prepare('SELECT COUNT(*) c FROM site_visits').get().c, 1);
});

test('diagnóstico de avisos de visitas: motivos de descarte y resultado del último aviso, solo para el admin', async () => {
  const admin = await user('jefa-push@example.com');
  await admin.req('POST', '/api/admin/push/subscribe', { subscription: fakeSub(21) });
  sent.length = 0;
  const a = await anon();
  const d0 = (await admin.req('GET', '/api/admin/push')).data.visitDiag;
  await beacon(a, { path: '/' }, { 'user-agent': 'curl/8.0', 'x-real-ip': '203.0.113.201' });
  await beacon(a, { path: '/no-existe-xyz' }, { 'x-real-ip': '203.0.113.202' });
  await admin.req('GET', '/api/admin/push', undefined, { headers: { 'x-real-ip': '198.51.100.201' } });
  await beacon(a, { path: '/' }, { 'x-real-ip': '198.51.100.201' });
  await beacon(a, { path: '/qr-wifi', vid: 'ab'.repeat(16) }, { 'x-real-ip': '203.0.113.203' });
  await app.notifier.flushVisits();
  const d = (await admin.req('GET', '/api/admin/push')).data.visitDiag;
  assert.equal(d.beacons - d0.beacons, 4);
  assert.ok(d.skips['parece un bot (no cuenta)'] >= 1);
  assert.ok(d.skips['ruta no válida'] >= 1);
  assert.ok(d.skips['visita desde tu propia red (IP del administrador)'] >= 1);
  assert.equal(d.counted - d0.counted, 1);
  if (d.lastAlert) assert.equal(d.lastAlert.sent, 1); // el envío falso acepta
  assert.equal((await a.req('GET', '/api/admin/push')).status, 401);
  await admin.req('POST', '/api/admin/push/unsubscribe', { endpoint: fakeSub(21).endpoint });
  clearTimeout(app.notifier.state.timer);
});
