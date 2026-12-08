'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeStripe, fakeGeo, listen, Client, tmpDir } = require('./helpers');

const stripeFake = fakeStripe();
const geoFake = fakeGeo();
let base;
let app;

test.before(async () => {
  const stripeBase = await listen(stripeFake.srv);
  const geoBase = await listen(geoFake);
  process.env.DATA_DIR = tmpDir();
  process.env.STRIPE_SECRET_KEY = 'sk_test_falso';
  process.env.STRIPE_API_BASE = stripeBase;
  process.env.STRIPE_PRICE_PRO_MONTHLY = 'price_month';
  process.env.STRIPE_PRICE_PRO_ANNUAL = 'price_year';
  process.env.ADMIN_EMAILS = 'jefa@example.com';
  process.env.REGISTER_RATE_LIMIT = '1000';
  process.env.GEO_API_BASE = geoBase;
  delete process.env.FREE_QR_LIMIT;
  app = require('../server.js');
  base = await listen(app.server);
});
test.after(() => { app.server.close(); stripeFake.srv.close(); geoFake.close(); });

const fp = (n) => String(n).padStart(64, '0').replace(/[^0-9a-f]/g, 'a'); // huellas válidas (64 hex)
const F1 = fp(1), F2 = fp(2), F3 = fp(3), F4 = fp(4);

async function visitor() { const c = new Client(base); await c.getConfig(); return c; }
const ipHeaders = (ip) => ({ headers: { 'x-real-ip': ip } });
const descargar = (c, ip, f) => c.req('POST', '/api/free/descargar', { fp: f }, ipHeaders(ip));
const estado = (c, ip) => c.req('GET', '/api/free', undefined, ipHeaders(ip));

async function register(c, ip, email) {
  const r = await c.req('POST', '/api/auth/registro', { email, password: 'contrasena123' }, ipHeaders(ip));
  assert.equal(r.status, 201, JSON.stringify(r.data));
}
async function login(c, ip, email) {
  const r = await c.req('POST', '/api/auth/login', { email, password: 'contrasena123' }, ipHeaders(ip));
  assert.equal(r.status, 200, JSON.stringify(r.data));
}

test('configuración pública: límite por defecto 2', async () => {
  const c = await visitor();
  const cfg = await c.getConfig();
  assert.equal(cfg.freeQrLimit, 2);
});

test('anónimo: 2 descargas gratis y la 3ª se bloquea con 402', async () => {
  const c = await visitor();
  const ip = '203.0.113.10';
  let r = await estado(c, ip);
  assert.deepEqual([r.data.limit, r.data.used, r.data.remaining, r.data.unlimited], [2, 0, 2, false]);

  r = await descargar(c, ip, F1);
  assert.equal(r.status, 200);
  assert.equal(r.data.remaining, 1);
  assert.ok(c.cookies.qr_anon, 'se entrega la cookie firmada');

  // El mismo QR (por ejemplo PNG y luego SVG) no gasta otro código.
  r = await descargar(c, ip, F1);
  assert.equal(r.status, 200);
  assert.equal(r.data.remaining, 1);
  assert.equal(r.data.counted, false);

  r = await descargar(c, ip, F2);
  assert.equal(r.status, 200);
  assert.equal(r.data.remaining, 0);

  r = await descargar(c, ip, F3);
  assert.equal(r.status, 402);
  assert.equal(r.data.code, 'limite_gratis');
  assert.equal(r.data.limit, 2);
  assert.equal(r.data.upgrade, true);
  assert.match(r.data.error, /Ya usaste tus 2 códigos gratis/);

  // Los códigos ya contados se pueden volver a bajar.
  assert.equal((await descargar(c, ip, F2)).status, 200);
});

test('borrar la cookie no reinicia el conteo (cuenta la IP); otra IP sin cookie sí es un visitante nuevo', async () => {
  const ip = '203.0.113.20';
  const a = await visitor();
  await descargar(a, ip, F1);
  await descargar(a, ip, F2);
  assert.equal((await descargar(a, ip, F3)).status, 402);

  const sinCookie = await visitor(); // navegador limpio, misma IP
  assert.equal(sinCookie.cookies.qr_anon, undefined);
  assert.equal((await estado(sinCookie, ip)).data.remaining, 0);
  assert.equal((await descargar(sinCookie, ip, F3)).status, 402);

  // La cookie sola también basta: otra IP con la misma cookie sigue bloqueada.
  const otraIp = await visitor();
  otraIp.cookies.qr_anon = a.cookies.qr_anon;
  assert.equal((await descargar(otraIp, '198.51.100.77', F3)).status, 402);

  // Una cookie falsificada se ignora: desde una IP nueva es un visitante nuevo.
  const falsa = await visitor();
  falsa.cookies.qr_anon = a.cookies.qr_anon.split('.')[0] + '.' + 'f'.repeat(32);
  const r = await descargar(falsa, '198.51.100.88', F3);
  assert.equal(r.status, 200);
});

test('IPv6: el prefijo /64 cuenta como el mismo visitante', async () => {
  const a = await visitor();
  await descargar(a, '2001:db8:1:2:aaaa:bbbb:cccc:1', F1);
  await descargar(a, '2001:db8:1:2:aaaa:bbbb:cccc:1', F2);
  const b = await visitor();
  assert.equal((await descargar(b, '2001:db8:1:2:1111:2222:3333:4444', F3)).status, 402);
});

test('validación y CSRF del endpoint', async () => {
  const c = await visitor();
  assert.equal((await descargar(c, '203.0.113.30', 'no-es-una-huella')).status, 400);
  assert.equal((await descargar(c, '203.0.113.30', undefined)).status, 400);
  const sinCsrf = await c.req('POST', '/api/free/descargar', { fp: F1 }, { noCsrf: true, headers: { 'x-real-ip': '203.0.113.30' } });
  assert.equal(sinCsrf.status, 403);
  assert.equal((await estado(c, '203.0.113.30')).data.used, 0);
});

test('cuenta gratis: conteo por usuario y el uso anónimo se transfiere al registrarse', async () => {
  const ip = '203.0.113.40';
  const c = await visitor();
  await descargar(c, ip, F1);
  await descargar(c, ip, F2);
  assert.equal((await descargar(c, ip, F3)).status, 402);

  // Se registra con la misma cookie y desde otra IP: sigue en 0 códigos restantes.
  await register(c, '198.51.100.50', 'gratis1@example.com');
  let r = await estado(c, '198.51.100.50');
  assert.deepEqual([r.data.used, r.data.remaining, r.data.loggedIn], [2, 0, true]);
  r = await descargar(c, '198.51.100.50', F3);
  assert.equal(r.status, 402);
  assert.equal(r.data.loggedIn, true);

  // Otra cuenta nueva en la misma IP, con el navegador limpio: también hereda el uso por IP.
  const d = await visitor();
  await register(d, ip, 'gratis2@example.com');
  assert.equal((await estado(d, ip)).data.remaining, 0);

  // Una cuenta nueva desde una IP distinta empieza con sus 2 códigos.
  const e = await visitor();
  await register(e, '198.51.100.60', 'gratis3@example.com');
  assert.equal((await descargar(e, '198.51.100.60', F1)).status, 200);
  assert.equal((await descargar(e, '198.51.100.60', F2)).status, 200);
  assert.equal((await descargar(e, '198.51.100.60', F3)).status, 402);

  // El conteo de una cuenta es suyo: iniciar sesión en otro navegador lo conserva.
  const e2 = await visitor();
  await login(e2, '198.51.100.61', 'gratis3@example.com');
  assert.equal((await estado(e2, '198.51.100.61')).data.remaining, 0);
});

test('iniciar sesión también transfiere el uso anónimo del navegador', async () => {
  const viejo = await visitor();
  await register(viejo, '198.51.100.70', 'existente@example.com');
  const c = await visitor();
  await descargar(c, '203.0.113.50', F1);
  await descargar(c, '203.0.113.50', F2);
  await login(c, '203.0.113.50', 'existente@example.com');
  assert.equal((await estado(c, '203.0.113.50')).data.remaining, 0);
  assert.equal((await descargar(c, '203.0.113.50', F3)).status, 402);
});

test('Pro manual y administradores no tienen límite', async () => {
  const admin = await visitor();
  await register(admin, '198.51.100.80', 'jefa@example.com');
  // Admin: ilimitado
  for (const f of [F1, F2, F3, F4]) assert.equal((await descargar(admin, '198.51.100.80', f)).status, 200);
  assert.equal((await estado(admin, '198.51.100.80')).data.unlimited, true);

  // Usuario con Pro manual (comp): ilimitado
  const u = await visitor();
  await register(u, '198.51.100.81', 'comp@example.com');
  assert.equal((await descargar(u, '198.51.100.81', F1)).status, 200);
  assert.equal((await descargar(u, '198.51.100.81', F2)).status, 200);
  assert.equal((await descargar(u, '198.51.100.81', F3)).status, 402);
  const users = (await admin.req('GET', '/api/admin/users?q=comp@')).data.users;
  const comp = users.find((x) => x.email === 'comp@example.com');
  assert.equal(comp.freeUsed, 2);
  assert.equal(comp.freeLimit, 2);
  const pro = await admin.req('POST', '/api/admin/users/' + comp.id + '/pro', { manual: true });
  assert.equal(pro.status, 200);
  assert.equal((await descargar(u, '198.51.100.81', F3)).status, 200);
  assert.equal((await descargar(u, '198.51.100.81', F4)).status, 200);
  const st = (await estado(u, '198.51.100.81')).data;
  assert.equal(st.unlimited, true);
  // Un invitado en la misma IP no se beneficia del Pro de otro.
  const anon = await visitor();
  assert.equal((await descargar(anon, '198.51.100.99', F1)).status, 200);
});

test('el panel de admin muestra el uso gratis por usuario', async () => {
  const admin = await visitor();
  await login(admin, '198.51.100.82', 'jefa@example.com');
  const users = (await admin.req('GET', '/api/admin/users')).data.users;
  const g1 = users.find((x) => x.email === 'gratis1@example.com');
  assert.equal(g1.freeUsed, 2);
  assert.equal(g1.freeLimit, 2);
});

test('los QR dinámicos siguen siendo solo Pro', async () => {
  const c = await visitor();
  await register(c, '198.51.100.90', 'dinamico@example.com');
  const r = await c.req('POST', '/api/qr', { kind: 'dynamic', destination: 'https://example.com', name: 'x' }, ipHeaders('198.51.100.90'));
  assert.equal(r.status, 402);
  const s = await c.req('POST', '/api/qr', { kind: 'static', content: 'https://example.com', name: 'x' }, ipHeaders('198.51.100.90'));
  assert.equal(s.status, 402);
});

test('unidad: FREE_QR_LIMIT configurable, IPv6 y límites', () => {
  const FREE = require('../lib/free');
  const old = process.env.FREE_QR_LIMIT;
  try {
    delete process.env.FREE_QR_LIMIT; assert.equal(FREE.freeLimit(), 2);
    process.env.FREE_QR_LIMIT = ''; assert.equal(FREE.freeLimit(), 2);
    process.env.FREE_QR_LIMIT = '5'; assert.equal(FREE.freeLimit(), 5);
    process.env.FREE_QR_LIMIT = '0'; assert.equal(FREE.freeLimit(), 0);
    process.env.FREE_QR_LIMIT = 'abc'; assert.equal(FREE.freeLimit(), 2);
    process.env.FREE_QR_LIMIT = '-1'; assert.equal(FREE.freeLimit(), Infinity);
    // Con 3 códigos permitidos, el 4º se bloquea
    process.env.FREE_QR_LIMIT = '3';
    const { openDb } = require('../lib/db');
    const db = openDb(tmpDir());
    FREE.migrate(db);
    const ctx = { userId: null, anonId: 'a'.repeat(32), ipH: 'ip1', unlimited: false };
    for (const f of [F1, F2, F3]) assert.equal(FREE.authorize(db, 'secreto', ctx, f).ok, true);
    assert.equal(FREE.authorize(db, 'secreto', ctx, F4).ok, false);
    assert.equal(FREE.authorize(db, 'secreto', { ...ctx, unlimited: true }, F4).ok, true);
    // Con límite 0 nadie gratis descarga
    process.env.FREE_QR_LIMIT = '0';
    assert.equal(FREE.authorize(db, 'secreto', { userId: null, anonId: 'b'.repeat(32), ipH: 'ip2', unlimited: false }, F1).ok, false);
    // Sin límite
    process.env.FREE_QR_LIMIT = '-1';
    assert.equal(FREE.unlimitedFor(null, false), true);
  } finally {
    if (old === undefined) delete process.env.FREE_QR_LIMIT; else process.env.FREE_QR_LIMIT = old;
  }
});
