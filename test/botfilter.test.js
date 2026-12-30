'use strict';
// Robots de centros de datos: se guardan marcados, pero no inflan visitas, descargas ni avisos.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { fakeStripe, listen, Client, tmpDir } = require('./helpers');

const SECRET = 'test-proxy-secret-1';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';
const UA_MX = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';

const stripeFake = fakeStripe();
let base;
let app;
const sent = [];

test.before(async () => {
  const stripeBase = await listen(stripeFake.srv);
  process.env.DATA_DIR = tmpDir();
  process.env.STRIPE_SECRET_KEY = 'sk_test_falso';
  process.env.STRIPE_API_BASE = stripeBase;
  process.env.STRIPE_PRICE_PRO_MONTHLY = 'price_month';
  process.env.ADMIN_EMAILS = 'jefa-bots@example.com';
  process.env.REGISTER_RATE_LIMIT = '1000';
  process.env.VISIT_IP_LIMIT = '1000';
  process.env.CHAT_IP_LIMIT = '1000';
  process.env.SMART_CHAT_PROXY_SECRET = SECRET;
  process.env.GEO_LOOKUP = '0';
  app = require('../server.js');
  app.notifier.setSender(async (sub, payload) => { sent.push({ sub, payload: JSON.parse(payload) }); });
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
const beacon = (c, body, headers = {}) => c.req('POST', '/api/visit', body, { noCsrf: true, headers: Object.assign({ 'user-agent': UA, 'accept-language': 'es-MX,es;q=0.9' }, headers) });
const fakeSub = () => ({
  endpoint: 'https://push.example.test/send/' + crypto.randomBytes(20).toString('hex'),
  keys: { p256dh: crypto.randomBytes(32).toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') },
});

test('el clasificador marca nubes conocidas y deja pasar ISPs residenciales de México', () => {
  const BOT = require('../lib/botfilter');
  for (const ip of ['43.173.180.164', '43.173.181.39', '43.173.178.56', '43.173.180.141', '43.129.251.61', '43.166.134.47']) {
    assert.equal(BOT.datacenterProvider(ip), 'tencent', ip);
  }
  assert.equal(BOT.datacenterProvider('54.70.53.60'), 'aws');
  assert.equal(BOT.isDatacenterIp('8.8.8.8'), true);
  for (const ip of ['187.190.1.1', '187.189.145.9', '200.68.148.96', '189.203.150.48', '201.141.105.160', '203.0.113.10', '198.51.100.20']) {
    assert.equal(BOT.datacenterProvider(ip), '', ip);
  }
});

test('una visita de Tencent o AWS se guarda como robot, no entra al feed ni a los contadores y no avisa', async () => {
  const admin = await user('jefa-bots@example.com');
  await admin.req('POST', '/api/admin/push/subscribe', { subscription: fakeSub() });
  const a = await anon();
  const before = (await admin.req('GET', '/api/admin/visits')).data;
  sent.length = 0;

  assert.equal((await beacon(a, { path: '/', vid: 'aa'.repeat(16) }, { 'x-real-ip': '43.173.180.164' })).status, 204);
  const row = app.db.prepare('SELECT * FROM site_visits ORDER BY id DESC LIMIT 1').get();
  assert.equal(row.ip, '43.173.180.164');
  assert.equal(row.is_bot, 1);

  const hidden = (await admin.req('GET', '/api/admin/visits')).data;
  assert.equal(hidden.showBots, false);
  assert.equal(hidden.stats.day, before.stats.day);
  assert.equal(hidden.stats.week, before.stats.week);
  assert.equal(hidden.visits.some((v) => v.ip === '43.173.180.164'), false);
  await app.notifier.flushVisits();
  assert.equal(sent.filter((x) => x.payload.kind === 'visit' || x.payload.kind === 'download').length, 0);

  assert.equal((await beacon(a, { path: '/qr-wifi', vid: 'bb'.repeat(16) }, { 'x-real-ip': '54.70.53.60', 'user-agent': UA })).status, 204);
  assert.equal(app.db.prepare('SELECT is_bot FROM site_visits WHERE ip = ?').get('54.70.53.60').is_bot, 1);

  // Un visitante real de Telmex sí cuenta.
  assert.equal((await beacon(a, { path: '/precios', vid: 'cc'.repeat(16) }, { 'x-real-ip': '187.190.1.1', 'user-agent': UA_MX })).status, 204);
  const real = app.db.prepare('SELECT * FROM site_visits WHERE ip = ?').get('187.190.1.1');
  assert.equal(real.is_bot, 0);
  const after = (await admin.req('GET', '/api/admin/visits')).data;
  assert.equal(after.stats.day, before.stats.day + 1);
  assert.equal(after.visits[0].ip, '187.190.1.1');
  assert.equal(after.visits[0].isBot, false);

  // El sitio público sigue abierto para esas IPs.
  assert.equal((await fetch(base + '/', { headers: { 'x-real-ip': '43.173.180.164', 'user-agent': UA } })).status, 200);
});

test('Mostrar robots enseña las visitas marcadas; al apagarlo vuelven a ocultarse', async () => {
  const admin = await user('jefa-bots@example.com');
  assert.equal((await admin.req('GET', '/api/admin/chat-settings')).data.showBots, false);
  const on = await admin.req('POST', '/api/admin/chat-settings', { showBots: true });
  assert.equal(on.status, 200);
  assert.equal(on.data.showBots, true);
  const shown = (await admin.req('GET', '/api/admin/visits')).data;
  assert.equal(shown.showBots, true);
  assert.ok(shown.visits.some((v) => v.ip === '43.173.180.164' && v.isBot));
  assert.ok(shown.stats.week >= 2);
  await admin.req('POST', '/api/admin/chat-settings', { showBots: false });
  const hidden = (await admin.req('GET', '/api/admin/visits')).data;
  assert.equal(hidden.visits.some((v) => v.ip === '43.173.180.164'), false);
});

test('una descarga reenviada desde una IP de Tencent se guarda como robot y no suma al listado', async () => {
  const admin = await user('jefa-bots@example.com');
  const a = await anon();
  const before = (await admin.req('GET', '/api/admin/visits')).data.stats.week;
  const r = await a.req('POST', '/api/visit', {
    site: 'www.redsaseo.com', path: '/descargas/redsa-seo.zip', event: 'download', version: '2.7.3', title: 'Descarga REDSA SEO v2.7.3', vid: 'dd'.repeat(16),
  }, { noCsrf: true, headers: {
    'x-real-ip': '198.51.100.10', 'x-redsa-visitor-ip': '43.129.251.61', 'x-redsa-chat-proxy': SECRET, 'x-redsa-site': 'www.redsaseo.com',
    'user-agent': UA, 'accept-language': 'es-MX,es;q=0.9',
  } });
  assert.equal(r.status, 204);
  const row = app.db.prepare('SELECT * FROM site_visits WHERE ip = ? AND event = ?').get('43.129.251.61', 'download');
  assert.ok(row);
  assert.equal(row.is_bot, 1);
  const listed = (await admin.req('GET', '/api/admin/visits')).data;
  assert.equal(listed.stats.week, before);
  assert.equal(listed.visits.some((v) => v.ip === '43.129.251.61'), false);
});

test('la migración marca visitas viejas de centros de datos sin tocar las de Telmex', () => {
  const { openDb } = require('../lib/db');
  const PUSH = require('../lib/push');
  const db = openDb(tmpDir());
  db.exec('CREATE TABLE site_visits (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, path TEXT NOT NULL, country TEXT, os TEXT, app INTEGER NOT NULL DEFAULT 0, referrer TEXT, ip TEXT)');
  const now = Date.now();
  db.prepare('INSERT INTO site_visits (ts, path, ip) VALUES (?, ?, ?)').run(now, '/', '43.173.180.164');
  db.prepare('INSERT INTO site_visits (ts, path, ip) VALUES (?, ?, ?)').run(now, '/', '54.70.53.60');
  db.prepare('INSERT INTO site_visits (ts, path, ip) VALUES (?, ?, ?)').run(now, '/', '187.190.1.1');
  db.prepare('INSERT INTO site_visits (ts, path, ip) VALUES (?, ?, ?)').run(now, '/', '200.68.148.96');
  PUSH.migrate(db);
  const rows = db.prepare('SELECT ip, is_bot FROM site_visits ORDER BY id').all();
  assert.equal(rows.find((r) => r.ip === '43.173.180.164').is_bot, 1);
  assert.equal(rows.find((r) => r.ip === '54.70.53.60').is_bot, 1);
  assert.equal(rows.find((r) => r.ip === '187.190.1.1').is_bot, 0);
  assert.equal(rows.find((r) => r.ip === '200.68.148.96').is_bot, 0);
});
