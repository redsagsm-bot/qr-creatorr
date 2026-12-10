'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { server } = require('../server.js');
const billing = require('../lib/billing');
const { openDb } = require('../lib/db');
const { tmpDir } = require('./helpers');

let base;
test.before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => new Promise((r) => server.close(r)));

function withEnv(vars, fn) {
  const old = {};
  for (const k of Object.keys(vars)) { old[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try { return fn(); } finally {
    for (const k of Object.keys(old)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; }
  }
}

test('webhookBaseUrl: ignora PUBLIC_URL y usa STRIPE_WEBHOOK_BASE, luego RAILWAY_PUBLIC_DOMAIN, luego el dominio railway.app fijo', () => {
  withEnv({ PUBLIC_URL: 'https://www.qr-generador.com', STRIPE_WEBHOOK_BASE: undefined, RAILWAY_PUBLIC_DOMAIN: undefined }, () => {
    assert.equal(billing.webhookBaseUrl(), 'https://generador-qr-production.up.railway.app');
    assert.equal(billing.publicUrl(), 'https://www.qr-generador.com');
  });
  withEnv({ PUBLIC_URL: 'https://www.qr-generador.com', STRIPE_WEBHOOK_BASE: undefined, RAILWAY_PUBLIC_DOMAIN: 'generador-qr-production.up.railway.app' }, () => {
    assert.equal(billing.webhookBaseUrl(), 'https://generador-qr-production.up.railway.app');
  });
  withEnv({ PUBLIC_URL: 'https://www.qr-generador.com', STRIPE_WEBHOOK_BASE: 'https://otro.example/', RAILWAY_PUBLIC_DOMAIN: 'x.up.railway.app' }, () => {
    assert.equal(billing.webhookBaseUrl(), 'https://otro.example');
  });
});

test('webhookBaseUrl ignora RAILWAY_PUBLIC_DOMAIN si ahora es el dominio propio', () => {
  withEnv({ PUBLIC_URL: 'https://www.qr-generador.com', STRIPE_WEBHOOK_BASE: undefined, RAILWAY_PUBLIC_DOMAIN: 'qr-generador.com' }, () => {
    assert.equal(billing.webhookBaseUrl(), 'https://generador-qr-production.up.railway.app');
  });
});

test('setupBilling con PUBLIC_URL nuevo conserva el webhook existente y no sobrescribe el whsec', async () => {
  const calls = [];
  const fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url });
      const send = (o) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); };
      if (req.url.startsWith('/v1/products')) return send({ data: [{ id: 'prod_x', name: 'Generador QR Pro', metadata: { app: 'generador-qr' } }], has_more: false });
      if (req.url.startsWith('/v1/prices') && req.method === 'GET') {
        const u = new URL(req.url, 'http://x');
        const lk = u.searchParams.get('lookup_keys[]');
        const map = {
          generador_qr_pro_mensual_mxn: { id: 'price_m', unit_amount: 14900, recurring: { interval: 'month', interval_count: 1 } },
          generador_qr_pro_trimestral_mxn: { id: 'price_q', unit_amount: 34900, recurring: { interval: 'month', interval_count: 3 } },
          generador_qr_pro_anual_mxn: { id: 'price_y', unit_amount: 99000, recurring: { interval: 'year', interval_count: 1 } },
        };
        return send({ data: lk && map[lk] ? [{ ...map[lk], active: true, currency: 'mxn', metadata: { app: 'generador-qr' } }] : [] });
      }
      if (req.url.startsWith('/v1/webhook_endpoints') && req.method === 'GET') {
        return send({ data: [{ id: 'we_existente', url: 'https://generador-qr-production.up.railway.app/api/stripe/webhook', status: 'enabled', enabled_events: billing.WEBHOOK_EVENTS }] });
      }
      if (req.url === '/v1/webhook_endpoints' && req.method === 'POST') return send({ id: 'we_nuevo', secret: 'whsec_nuevo' });
      if (req.url.startsWith('/v1/billing_portal/configurations')) return send({ data: [{ id: 'bpc_x', metadata: { app: 'generador-qr' }, features: { subscription_update: { enabled: true, products: [{ product: 'prod_x', prices: ['price_m', 'price_q', 'price_y'] }] } } }] });
      send({});
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const db = openDb(tmpDir());
  db.prepare("INSERT INTO settings (key, value) VALUES ('stripe_webhook_secret', 'whsec_original')").run();
  const saved = {};
  const vars = { PUBLIC_URL: 'https://www.qr-generador.com', STRIPE_WEBHOOK_BASE: undefined, RAILWAY_PUBLIC_DOMAIN: 'generador-qr-production.up.railway.app', STRIPE_SECRET_KEY: 'sk_test_falso', STRIPE_API_BASE: 'http://127.0.0.1:' + fake.address().port, STRIPE_PRICE_PRO_MONTHLY: undefined, STRIPE_PRICE_PRO_QUARTERLY: undefined, STRIPE_PRICE_PRO_ANNUAL: undefined };
  for (const k of Object.keys(vars)) { saved[k] = process.env[k]; if (vars[k] === undefined) delete process.env[k]; else process.env[k] = vars[k]; }
  try {
    const info = await billing.setupBilling(db, () => {});
    assert.equal(info.webhook && info.webhook.id, 'we_existente');
    assert.equal(info.webhook.created, false);
    assert.equal(calls.filter((c) => c.url === '/v1/webhook_endpoints' && c.method === 'POST').length, 0, 'no crea webhook nuevo');
    assert.equal(billing.webhookSecret(db), 'whsec_original');
  } finally {
    for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    fake.close();
  }
});

function rawGet(path, host) {
  return new Promise((resolve, reject) => {
    const u = new URL(base);
    const r = http.request({ host: u.hostname, port: u.port, path, method: 'GET', headers: { host } }, (res) => {
      res.resume();
      res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location }));
    });
    r.on('error', reject);
    r.end();
  });
}

test('dominio raíz qr-generador.com redirige 301 a www; railway.app y www no se redirigen', async () => {
  let r = await rawGet('/precios?x=1', 'qr-generador.com');
  assert.equal(r.status, 301);
  assert.equal(r.location, 'https://www.qr-generador.com/precios?x=1');
  r = await rawGet('/', 'generador-qr-production.up.railway.app');
  assert.equal(r.status, 200);
  r = await rawGet('/', 'www.qr-generador.com');
  assert.equal(r.status, 200);
});
