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
  process.env.ADMIN_EMAILS = ' Jefa@Example.com , otro-admin@example.com ';
  process.env.REGISTER_RATE_LIMIT = '1000';
  process.env.GEO_API_BASE = geoBase;
  app = require('../server.js');
  base = await listen(app.server);
});
test.after(() => { app.server.close(); stripeFake.srv.close(); geoFake.close(); });

async function user(email) {
  const c = new Client(base);
  await c.getConfig();
  let r = await c.req('POST', '/api/auth/registro', { email, password: 'contrasena123' });
  if (r.status === 409) r = await c.req('POST', '/api/auth/login', { email, password: 'contrasena123' });
  assert.ok(r.status === 201 || r.status === 200, JSON.stringify(r.data));
  return c;
}

test('/admin: anónimo se redirige a login; usuario normal recibe 404; admin ve el panel', async () => {
  const anon = await fetch(base + '/admin', { redirect: 'manual' });
  assert.equal(anon.status, 302);
  assert.equal(anon.headers.get('location'), '/login?next=/admin');

  const normal = await user('normal@example.com');
  const r1 = await normal.req('GET', '/admin');
  assert.equal(r1.status, 404);
  assert.match(String(r1.data), /Página no encontrada/);

  const admin = await user('jefa@example.com'); // mayúsculas en ADMIN_EMAILS
  const r2 = await admin.req('GET', '/admin');
  assert.equal(r2.status, 200);
  assert.match(String(r2.data), /Administración/);
  assert.match(r2.headers.get('x-robots-tag') || '', /noindex/);
});

test('/api/admin/* protegido en el servidor', async () => {
  const anon = new Client(base);
  await anon.getConfig();
  assert.equal((await anon.req('GET', '/api/admin/summary')).status, 401);
  const normal = await user('normal2@example.com');
  for (const p of ['/api/admin/summary', '/api/admin/users', '/api/admin/payments']) assert.equal((await normal.req('GET', p)).status, 404, p);
  assert.equal((await normal.req('POST', '/api/admin/users/1/pro', { manual: true })).status, 404);
  const me = await normal.req('GET', '/api/me');
  assert.equal(me.data.user.admin, false);
  const admin = await user('otro-admin@example.com');
  assert.equal((await admin.req('GET', '/api/me')).data.user.admin, true);
});

test('admin: resumen, búsqueda, Pro manual y CSRF', async () => {
  const admin = await user('JEFA@example.com'.toLowerCase() + '');
  const s = await admin.req('GET', '/api/admin/summary');
  assert.equal(s.status, 200);
  assert.ok(s.data.totalUsers >= 3);
  const list = await admin.req('GET', '/api/admin/users?q=normal2');
  assert.equal(list.data.users.length, 1);
  const target = list.data.users[0];
  const noCsrf = await admin.req('POST', '/api/admin/users/' + target.id + '/pro', { manual: true }, { noCsrf: true });
  assert.equal(noCsrf.status, 403);
  const ok = await admin.req('POST', '/api/admin/users/' + target.id + '/pro', { manual: true });
  assert.equal(ok.status, 200);
  assert.equal(app.db.prepare('SELECT manual_pro FROM users WHERE id = ?').get(target.id).manual_pro, 1);
  const sum = await admin.req('GET', '/api/admin/summary');
  assert.equal(sum.data.proManualOnly >= 1, true);
  await admin.req('POST', '/api/admin/users/' + target.id + '/pro', { manual: false });
  assert.equal(app.db.prepare('SELECT manual_pro FROM users WHERE id = ?').get(target.id).manual_pro, 0);
});

test('admin: eliminar usuario exige confirmación, cancela suscripción en Stripe y borra sus QR', async () => {
  const admin = await user('jefa@example.com');
  const victim = await user('borrar@example.com');
  app.db.prepare("UPDATE users SET manual_pro = 1, stripe_customer_id = 'cus_del', sub_id = 'sub_del', sub_status = 'active', sub_interval = 'month' WHERE email = 'borrar@example.com'").run();
  const qr = await victim.req('POST', '/api/qr', { kind: 'dynamic', destination: 'https://a.mx' });
  assert.equal(qr.status, 201);
  const id = app.db.prepare("SELECT id FROM users WHERE email = 'borrar@example.com'").get().id;

  const bad = await admin.req('DELETE', '/api/admin/users/' + id, { confirm_email: 'otro@example.com' });
  assert.equal(bad.status, 400);
  const before = stripeFake.calls.length;
  const ok = await admin.req('DELETE', '/api/admin/users/' + id, { confirm_email: 'Borrar@example.com' });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.canceledSubscription, true);
  assert.ok(stripeFake.calls.slice(before).some((c) => c.method === 'DELETE' && c.url === '/v1/subscriptions/sub_del'));
  assert.equal(app.db.prepare('SELECT COUNT(*) c FROM users WHERE id = ?').get(id).c, 0);
  assert.equal(app.db.prepare('SELECT COUNT(*) c FROM qr_codes WHERE user_id = ?').get(id).c, 0);

  const self = app.db.prepare("SELECT id FROM users WHERE email = 'jefa@example.com'").get().id;
  assert.equal((await admin.req('DELETE', '/api/admin/users/' + self, { confirm_email: 'jefa@example.com' })).status, 400);
});

test('último acceso se registra al iniciar sesión', async () => {
  const row = app.db.prepare("SELECT last_login_at FROM users WHERE email = 'normal@example.com'").get();
  assert.ok(row.last_login_at > 0);
});
