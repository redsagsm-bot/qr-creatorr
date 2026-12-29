'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_prueba';
  process.env.GEO_API_BASE = geoBase;
  delete process.env.SMTP_HOST;
  delete process.env.RESEND_API_KEY;
  process.env.REGISTER_RATE_LIMIT = '1000';
  app = require('../server.js');
  base = await listen(app.server);
});
test.after(() => { app.server.close(); stripeFake.srv.close(); geoFake.close(); });

async function newClient() { const c = new Client(base); await c.getConfig(); return c; }
async function register(c, email, password = 'contrasena123') { return c.req('POST', '/api/auth/registro', { email, password }); }

test('páginas nuevas responden', async () => {
  for (const p of ['/precios', '/registro', '/login', '/panel', '/cuenta', '/terminos', '/privacidad', '/recuperar', '/restablecer']) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.match(await r.text(), /lang="es-MX"/);
  }
  const r = await fetch(base + '/precios.html', { redirect: 'manual' });
  assert.equal(r.status, 301);
});

test('registro: crea cuenta, cookie httpOnly y sesión', async () => {
  const c = await newClient();
  const r = await register(c, 'ana@example.com');
  assert.equal(r.status, 201);
  assert.equal(r.data.user.email, 'ana@example.com');
  assert.equal(r.data.user.pro, false);
  const setCookie = r.headers.getSetCookie().find((x) => x.startsWith('qr_sesion='));
  assert.ok(setCookie);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /SameSite=Lax/);
  const me = await c.req('GET', '/api/me');
  assert.equal(me.data.user.email, 'ana@example.com');
  // La contraseña se guarda con scrypt, nunca en texto.
  const row = app.db.prepare('SELECT pass_hash FROM users WHERE email = ?').get('ana@example.com');
  assert.match(row.pass_hash, /^scrypt\$/);
  assert.ok(!row.pass_hash.includes('contrasena123'));
});

test('registro: valida correo, contraseña y duplicados', async () => {
  const c = await newClient();
  assert.equal((await register(c, 'no-es-correo')).status, 400);
  assert.equal((await register(c, 'corta@example.com', '123')).status, 400);
  await register(c, 'dup@example.com');
  assert.equal((await register(c, 'DUP@example.com')).status, 409);
});

test('CSRF: peticiones POST sin token o con token falso se rechazan', async () => {
  const c = await newClient();
  const r = await c.req('POST', '/api/auth/registro', { email: 'csrf@example.com', password: 'contrasena123' }, { noCsrf: true });
  assert.equal(r.status, 403);
  const r2 = await c.req('POST', '/api/auth/login', { email: 'x@example.com', password: 'y' }, { headers: { 'x-csrf-token': 'falso.falso' } });
  assert.equal(r2.status, 403);
  const r3 = await c.req('POST', '/api/auth/login', { email: 'x@example.com', password: 'y' }, { headers: { origin: 'https://malo.example' } });
  assert.equal(r3.status, 403);
});

test('login: correcto, incorrecto y cierre de sesión', async () => {
  const c = await newClient();
  await register(c, 'beto@example.com');
  await c.req('POST', '/api/auth/logout', {});
  assert.equal((await c.req('GET', '/api/me')).data.user, null);
  assert.equal((await c.req('POST', '/api/auth/login', { email: 'beto@example.com', password: 'mala' })).status, 401);
  const ok = await c.req('POST', '/api/auth/login', { email: 'BETO@example.com', password: 'contrasena123' });
  assert.equal(ok.status, 200);
  assert.equal((await c.req('GET', '/api/me')).data.user.email, 'beto@example.com');
  await c.req('POST', '/api/auth/logout', {});
  assert.equal((await c.req('GET', '/api/me')).data.user, null);
});

test('login: límite de intentos', async () => {
  const c = await newClient();
  await register(c, 'limite@example.com');
  let last;
  for (let i = 0; i < 11; i++) last = await c.req('POST', '/api/auth/login', { email: 'limite@example.com', password: 'incorrecta' });
  assert.equal(last.status, 429);
});

test('sin sesión no hay acceso al panel de datos', async () => {
  const c = await newClient();
  assert.equal((await c.req('GET', '/api/qr')).status, 401);
  assert.equal((await c.req('POST', '/api/qr', { kind: 'dynamic', destination: 'https://a.mx' })).status, 401);
});

test('plan gratis: no puede crear QR dinámicos ni guardar QR', async () => {
  const c = await newClient();
  await register(c, 'gratis@example.com');
  const d = await c.req('POST', '/api/qr', { kind: 'dynamic', destination: 'https://ejemplo.mx' });
  assert.equal(d.status, 402);
  assert.equal(d.data.upgrade, true);
  const s = await c.req('POST', '/api/qr', { kind: 'static', content: 'hola' });
  assert.equal(s.status, 402);
});

test('Pro: QR dinámico, redirección, edición de destino y estadísticas', async () => {
  const c = await newClient();
  await register(c, 'pro@example.com');
  app.db.prepare("UPDATE users SET manual_pro = 1 WHERE email = 'pro@example.com'").run();
  assert.equal((await c.req('GET', '/api/me')).data.user.pro, true);

  const bad = await c.req('POST', '/api/qr', { kind: 'dynamic', destination: 'javascript:alert(1)' });
  assert.equal(bad.status, 400);

  const created = await c.req('POST', '/api/qr', { kind: 'dynamic', name: 'Menú', destination: 'https://ejemplo.mx/menu', design: { fg: '#ff0000', dots: 'rounded' } });
  assert.equal(created.status, 201);
  const item = created.data.item;
  assert.match(item.code, /^[a-z0-9]{7}$/);
  assert.ok(item.shortUrl.endsWith('/r/' + item.code));
  assert.equal(item.design.fg, '#ff0000');

  const scan = await fetch(base + '/r/' + item.code, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile', 'x-real-ip': '8.8.8.8' } });
  assert.equal(scan.status, 302);
  assert.equal(scan.headers.get('location'), 'https://ejemplo.mx/menu');
  await fetch(base + '/r/' + item.code, { redirect: 'manual', headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile', 'x-real-ip': '8.8.4.4' } });

  // Cambiar destino: el mismo código ahora lleva a otro lugar.
  const upd = await c.req('PATCH', '/api/qr/' + item.id, { destination: 'https://otro.mx/nuevo' });
  assert.equal(upd.status, 200);
  const scan2 = await fetch(base + '/r/' + item.code, { redirect: 'manual' });
  assert.equal(scan2.headers.get('location'), 'https://otro.mx/nuevo');

  await new Promise((r) => setTimeout(r, 300));
  const stats = await c.req('GET', '/api/qr/' + item.id + '/stats?days=30');
  assert.equal(stats.status, 200);
  assert.equal(stats.data.total, 3);
  assert.equal(stats.data.series.length, 30);
  const countries = stats.data.countries.map((x) => x.name);
  assert.ok(countries.includes('Mexico'));
  const os = stats.data.os.map((x) => x.name);
  assert.ok(os.includes('Android') && os.includes('iOS'));
  // No se guarda la IP en claro.
  const rows = app.db.prepare('SELECT * FROM scans').all();
  assert.ok(rows.length >= 3);
  for (const row of rows) assert.ok(!JSON.stringify(row).includes('8.8.8.8'));
});

test('otro usuario no puede ver ni editar QR ajenos', async () => {
  const a = await newClient();
  await register(a, 'dueno@example.com');
  app.db.prepare("UPDATE users SET manual_pro = 1 WHERE email = 'dueno@example.com'").run();
  const created = await a.req('POST', '/api/qr', { kind: 'dynamic', destination: 'https://a.mx' });
  const id = created.data.item.id;
  const b = await newClient();
  await register(b, 'intruso@example.com');
  assert.equal((await b.req('PATCH', '/api/qr/' + id, { name: 'hack' })).status, 404);
  assert.equal((await b.req('DELETE', '/api/qr/' + id)).status, 404);
  assert.equal((await b.req('GET', '/api/qr/' + id + '/stats')).status, 404);
});

test('QR dinámico pausado o sin Pro muestra aviso 410', async () => {
  const c = await newClient();
  await register(c, 'pausa@example.com');
  app.db.prepare("UPDATE users SET manual_pro = 1 WHERE email = 'pausa@example.com'").run();
  const created = await c.req('POST', '/api/qr', { kind: 'dynamic', destination: 'https://a.mx' });
  const { id, code } = created.data.item;
  await c.req('PATCH', '/api/qr/' + id, { paused: true });
  assert.equal((await fetch(base + '/r/' + code, { redirect: 'manual' })).status, 410);
  await c.req('PATCH', '/api/qr/' + id, { paused: false });
  app.db.prepare("UPDATE users SET manual_pro = 0 WHERE email = 'pausa@example.com'").run();
  const r = await fetch(base + '/r/' + code, { redirect: 'manual' });
  assert.equal(r.status, 410);
  assert.match(await r.text(), /pausado/);
  assert.equal((await fetch(base + '/r/noexiste1', { redirect: 'manual' })).status, 404);
});

test('checkout: crea sesión de suscripción y devuelve URL de Stripe', async () => {
  const c = await newClient();
  await register(c, 'compra@example.com');
  const r = await c.req('POST', '/api/billing/checkout', { interval: 'year' });
  assert.equal(r.status, 200);
  assert.match(r.data.url, /^https:\/\/checkout\.stripe\.com\//);
  const call = stripeFake.calls.filter((x) => x.url === '/v1/checkout/sessions' && x.method === 'POST').pop();
  const params = new URLSearchParams(call.body);
  assert.equal(params.get('mode'), 'subscription');
  assert.equal(params.get('line_items[0][price]'), 'price_year');
});

function sign(payload, secret, t = Math.floor(Date.now() / 1000)) {
  const v1 = crypto.createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex');
  return `t=${t},v1=${v1}`;
}

test('webhook: rechaza firma inválida, vieja o ausente', async () => {
  const payload = JSON.stringify({ id: 'evt_bad', type: 'customer.subscription.updated', data: { object: {} } });
  const post = (sig) => fetch(base + '/api/stripe/webhook', { method: 'POST', headers: sig ? { 'stripe-signature': sig } : {}, body: payload });
  assert.equal((await post()).status, 400);
  assert.equal((await post(sign(payload, 'whsec_otro'))).status, 400);
  assert.equal((await post(sign(payload, 'whsec_prueba', Math.floor(Date.now() / 1000) - 3600))).status, 400);
  assert.equal((await post('t=abc,v1=zz')).status, 400);
});

test('webhook: checkout.session.completed activa Pro; deleted lo quita; duplicados se ignoran', async () => {
  const c = await newClient();
  const reg = await register(c, 'webhook@example.com');
  const userId = app.db.prepare("SELECT id FROM users WHERE email = 'webhook@example.com'").get().id;
  stripeFake.srv.userId = String(userId);
  const payload = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed', data: { object: { mode: 'subscription', client_reference_id: String(userId), customer: 'cus_test1', subscription: 'sub_test1' } } });
  const r = await fetch(base + '/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': sign(payload, 'whsec_prueba'), 'content-type': 'application/json' }, body: payload });
  assert.equal(r.status, 200);
  let me = await c.req('GET', '/api/me');
  assert.equal(me.data.user.pro, true);
  assert.equal(me.data.user.subscription.interval, 'month');
  assert.equal(reg.status, 201);

  const dup = await fetch(base + '/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': sign(payload, 'whsec_prueba') }, body: payload });
  assert.equal((await dup.json()).duplicate, true);

  const del = JSON.stringify({ id: 'evt_2', type: 'customer.subscription.deleted', data: { object: { id: 'sub_test1', status: 'canceled', customer: 'cus_test1', items: { data: [{ price: { id: 'price_month', recurring: { interval: 'month' } } }] } } } });
  await fetch(base + '/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': sign(del, 'whsec_prueba') }, body: del });
  me = await c.req('GET', '/api/me');
  assert.equal(me.data.user.pro, false);
  assert.equal(me.data.user.subscription.status, 'canceled');
});

test('webhook: invoice.payment_failed marca past_due', async () => {
  const c = await newClient();
  await register(c, 'fallo@example.com');
  app.db.prepare("UPDATE users SET stripe_customer_id = 'cus_fail', sub_id = 'sub_fail', sub_status = 'active' WHERE email = 'fallo@example.com'").run();
  const p = JSON.stringify({ id: 'evt_3', type: 'invoice.payment_failed', data: { object: { subscription: 'sub_fail', customer: 'cus_fail' } } });
  const r = await fetch(base + '/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': sign(p, 'whsec_prueba') }, body: p });
  assert.equal(r.status, 200);
  const me = await c.req('GET', '/api/me');
  assert.equal(me.data.user.subscription.status, 'past_due');
  assert.equal(me.data.user.pro, false);
});

test('portal: requiere cliente de Stripe', async () => {
  const c = await newClient();
  await register(c, 'portal@example.com');
  assert.equal((await c.req('POST', '/api/billing/portal', {})).status, 400);
  app.db.prepare("UPDATE users SET stripe_customer_id = 'cus_p' WHERE email = 'portal@example.com'").run();
  const r = await c.req('POST', '/api/billing/portal', {});
  assert.equal(r.status, 200);
  assert.match(r.data.url, /billing\.stripe\.com/);
});

test('recuperación de contraseña no disponible sin SMTP ni Resend', async () => {
  const c = await newClient();
  const cfg = await c.getConfig();
  assert.equal(cfg.resetAvailable, false);
  assert.equal((await c.req('POST', '/api/auth/recuperar', { email: 'ana@example.com' })).status, 503);
});
