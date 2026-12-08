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
  process.env.STRIPE_PRICE_PRO_QUARTERLY = 'price_quarter';
  process.env.STRIPE_PRICE_PRO_ANNUAL = 'price_year';
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_prueba';
  process.env.GEO_API_BASE = geoBase;
  process.env.REGISTER_RATE_LIMIT = '1000';
  for (const k of ['PRO_MONTHLY_CENTAVOS', 'PRO_QUARTERLY_CENTAVOS', 'PRO_ANNUAL_CENTAVOS']) delete process.env[k];
  app = require('../server.js');
  base = await listen(app.server);
});
test.after(() => { app.server.close(); stripeFake.srv.close(); geoFake.close(); });

async function register(email) {
  const c = new Client(base);
  await c.getConfig();
  const r = await c.req('POST', '/api/auth/registro', { email, password: 'contrasena123' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return c;
}
function sign(payload, secret = 'whsec_prueba') {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex')}`;
}

test('precios por defecto: 14900 / 34900 / 99000 centavos', async () => {
  const billing = require('../lib/billing');
  assert.deepEqual(billing.amounts(), { month: 14900, quarter: 34900, year: 99000 });
  const c = new Client(base);
  const cfg = await c.getConfig();
  assert.equal(cfg.monthly, 149);
  assert.equal(cfg.quarterly, 349);
  assert.equal(cfg.annual, 990);
  assert.deepEqual(cfg.amounts, { month: 14900, quarter: 34900, year: 99000 });
  // Ahorros calculados
  assert.equal(Math.round((cfg.quarterly / 3) * 100) / 100, 116.33);
  assert.equal(cfg.annual / 12, 82.5);
  assert.equal(cfg.monthly * 12 - cfg.annual, 798);
});

test('planFromRecurring distingue mensual, trimestral y anual', () => {
  const { planFromRecurring } = require('../lib/billing');
  assert.equal(planFromRecurring({ interval: 'month', interval_count: 1 }), 'month');
  assert.equal(planFromRecurring({ interval: 'month' }), 'month');
  assert.equal(planFromRecurring({ interval: 'month', interval_count: 3 }), 'quarter');
  assert.equal(planFromRecurring({ interval: 'year', interval_count: 1 }), 'year');
  assert.equal(planFromRecurring({ interval: 'month', interval_count: 6 }), null);
});

test('checkout: usa el precio de cada plan (mensual, trimestral, anual)', async () => {
  const c = await register('planes@example.com');
  for (const [interval, price] of [['month', 'price_month'], ['quarter', 'price_quarter'], ['year', 'price_year']]) {
    const r = await c.req('POST', '/api/billing/checkout', { interval });
    assert.equal(r.status, 200, interval);
    const call = stripeFake.calls.filter((x) => x.url === '/v1/checkout/sessions' && x.method === 'POST').pop();
    const params = new URLSearchParams(call.body);
    assert.equal(params.get('line_items[0][price]'), price, interval);
    assert.equal(params.get('mode'), 'subscription');
  }
  // Un plan desconocido cae en mensual
  await c.req('POST', '/api/billing/checkout', { interval: 'semana' });
  const call = stripeFake.calls.filter((x) => x.url === '/v1/checkout/sessions' && x.method === 'POST').pop();
  assert.equal(new URLSearchParams(call.body).get('line_items[0][price]'), 'price_month');
});

test('webhook: suscripción trimestral se guarda como quarter', async () => {
  const c = await register('trimestral@example.com');
  const userId = app.db.prepare("SELECT id FROM users WHERE email = 'trimestral@example.com'").get().id;
  const payload = JSON.stringify({ id: 'evt_q1', type: 'customer.subscription.created', data: { object: {
    id: 'sub_q1', status: 'active', customer: 'cus_q1', current_period_end: 1800000000, metadata: { user_id: String(userId) },
    items: { data: [{ price: { id: 'price_quarter', recurring: { interval: 'month', interval_count: 3 }, metadata: { app: 'generador-qr' } } }] },
  } } });
  const r = await fetch(base + '/api/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': sign(payload) }, body: payload });
  assert.equal(r.status, 200);
  const me = await c.req('GET', '/api/me');
  assert.equal(me.data.user.pro, true);
  assert.equal(me.data.user.subscription.interval, 'quarter');
});

test('admin: MRR con trimestral / 3 y anual / 12', async () => {
  process.env.ADMIN_EMAILS = 'admin-precios@example.com';
  const admin = await register('admin-precios@example.com');
  const ins = app.db.prepare("INSERT INTO users (email, pass_hash, created_at, sub_status, sub_interval) VALUES (?, 'x', ?, 'active', ?)");
  ins.run('m@example.com', Date.now(), 'month');
  ins.run('q@example.com', Date.now(), 'quarter');
  ins.run('y@example.com', Date.now(), 'year');
  const s = await admin.req('GET', '/api/admin/summary');
  assert.equal(s.status, 200);
  assert.equal(s.data.proMonthly, 1);
  assert.equal(s.data.proQuarterly, 2); // q@ + trimestral@ (del webhook)
  assert.equal(s.data.proAnnual, 1);
  assert.equal(s.data.mrrMxn, Math.round((149 + 2 * (349 / 3) + 990 / 12) * 100) / 100);
});
