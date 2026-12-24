'use strict';
// Descargas del plugin reenviadas por el proxy de confianza: /api/visit con event=download.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { fakeStripe, listen, Client, tmpDir } = require('./helpers');

const SECRET = 'test-proxy-secret-1';
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';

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
  process.env.ADMIN_EMAILS = 'jefa-descarga@example.com';
  process.env.REGISTER_RATE_LIMIT = '1000';
  process.env.CHAT_IP_LIMIT = '1000';
  process.env.VISIT_IP_LIMIT = '3';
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
function headers(opts = {}) {
  const h = {
    'x-real-ip': opts.via || '198.51.100.10',
    'x-redsa-visitor-ip': opts.ip || '203.0.113.10',
  };
  if (opts.secret !== null) h['x-redsa-chat-proxy'] = opts.secret === undefined ? SECRET : opts.secret;
  if (opts.site !== null) h['x-redsa-site'] = opts.site === undefined ? 'www.redsaseo.com' : opts.site;
  if (opts.ua !== null) h['user-agent'] = opts.ua === undefined ? UA : opts.ua;
  if (opts.lang !== null) h['accept-language'] = opts.lang === undefined ? 'es-MX,es;q=0.9' : opts.lang;
  return h;
}
const visitCount = () => app.db.prepare('SELECT COUNT(*) c FROM site_visits').get().c;
const fakeSub = () => ({
  endpoint: 'https://push.example.test/send/' + crypto.randomBytes(20).toString('hex'),
  keys: { p256dh: crypto.randomBytes(32).toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') },
});

async function openSse(cookie) {
  const ac = new AbortController();
  const r = await fetch(base + '/api/admin/events', { headers: { cookie }, signal: ac.signal });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') || '', /text\/event-stream/);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  async function readUntil(match, waitMs) {
    const timer = setTimeout(() => ac.abort(), waitMs);
    try {
      while (!match(buf)) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
      }
      return buf;
    } catch (e) {
      if (e && e.name === 'AbortError') return buf;
      throw e;
    } finally { clearTimeout(timer); }
  }
  await readUntil((s) => /event: ready/.test(s), 2000);
  return { ac, readUntil, close() { ac.abort(); } };
}

test('una descarga del proxy se acepta, no la tapa una visita reciente a / y avisa como descarga del plugin', async () => {
  const a = await anon();
  const admin = await user('jefa-descarga@example.com');
  assert.equal((await admin.req('POST', '/api/admin/push/subscribe', { subscription: fakeSub() })).status, 201);
  sent.length = 0;
  const via = '198.51.100.50';
  const ip = '203.0.113.50';
  const vid = 'ab'.repeat(16);
  const before = visitCount();

  const home = await a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/', vid }, { noCsrf: true, headers: headers({ via, ip }) });
  assert.equal(home.status, 204);
  assert.equal(visitCount(), before + 1);
  await app.notifier.flushVisits();
  const visitPush = sent.find((x) => x.payload.kind === 'visit');
  assert.ok(visitPush, 'la visita a / sí avisa');

  sent.length = 0;
  const sse = await openSse(admin.cookieHeader());
  const dl = await a.req('POST', '/api/visit', {
    site: 'www.redsaseo.com',
    path: '/descargas/redsa-seo.zip',
    event: 'download',
    version: '2.7.3',
    title: 'Descarga REDSA SEO v2.7.3',
    vid,
  }, { noCsrf: true, headers: headers({ via, ip }) });
  assert.equal(dl.status, 204);
  assert.equal(visitCount(), before + 2, 'la descarga se guarda aunque la misma IP acaba de visitar /');

  const row = app.db.prepare('SELECT * FROM site_visits ORDER BY id DESC LIMIT 1').get();
  assert.equal(row.event, 'download');
  assert.equal(row.path, 'www.redsaseo.com/descargas/redsa-seo.zip');
  assert.equal(row.title, 'Descarga REDSA SEO v2.7.3');
  assert.equal(row.version, '2.7.3');
  assert.equal(row.host, 'www.redsaseo.com');
  assert.equal(row.ip, ip);
  assert.equal(row.visitor_id, vid);

  const listed = (await admin.req('GET', '/api/admin/visits')).data.visits.find((v) => v.event === 'download' && v.visitorId === vid);
  assert.ok(listed);
  assert.equal(listed.download, true);
  assert.equal(listed.title, 'Descarga REDSA SEO v2.7.3');
  assert.equal(listed.label, 'Descarga REDSA SEO v2.7.3');
  assert.equal(listed.path, 'www.redsaseo.com/descargas/redsa-seo.zip');

  const details = await admin.req('GET', '/api/admin/visitors/' + vid);
  assert.equal(details.status, 200, JSON.stringify(details.data));
  assert.ok(details.data.pageViews.some((p) => p.path === 'www.redsaseo.com/'));
  const page = details.data.pageViews.find((p) => p.path === 'www.redsaseo.com/descargas/redsa-seo.zip');
  assert.ok(page, JSON.stringify(details.data.pageViews));
  assert.equal(page.title, 'Descarga REDSA SEO v2.7.3');
  assert.equal(page.host, 'www.redsaseo.com');

  await new Promise((r) => setTimeout(r, 80));
  const push = sent.find((x) => x.payload.kind === 'download');
  assert.ok(push, JSON.stringify(sent.map((x) => x.payload)));
  assert.equal(push.payload.title, 'Descarga del plugin');
  assert.equal(push.payload.kind, 'download');
  assert.equal(push.payload.tag, 'download');
  assert.match(push.payload.body, /Descarga REDSA SEO v2\.7\.3 · www\.redsaseo\.com/);
  assert.match(push.payload.body, /IP 203\.0\.113\.50/);
  assert.equal(sent.some((x) => x.payload.kind === 'visit'), false, 'la descarga no se agrupa como visita normal');

  const sseBuf = await sse.readUntil((buf) => /event: download/.test(buf) && /Descarga REDSA SEO v2\.7\.3/.test(buf), 4000);
  sse.close();
  assert.match(sseBuf, /event: download/);
  assert.match(sseBuf, /"kind":"download"/);
  assert.match(sseBuf, /Descarga del plugin/);
});

test('la misma IP y ruta de descarga se ignoran durante 10 s; otra ruta o IP sí cuenta', async () => {
  const a = await anon();
  const via = '198.51.100.51';
  const ip = '203.0.113.51';
  const body = { site: 'www.redsaseo.com', path: '/descargas/redsa-seo.zip', event: 'download', version: '2.7.3', vid: 'cd'.repeat(16) };
  const before = visitCount();
  assert.equal((await a.req('POST', '/api/visit', body, { noCsrf: true, headers: headers({ via, ip }) })).status, 204);
  assert.equal(visitCount(), before + 1);
  assert.equal((await a.req('POST', '/api/visit', body, { noCsrf: true, headers: headers({ via, ip }) })).status, 204);
  assert.equal(visitCount(), before + 1, 'duplicado inmediato de la misma IP y ruta');
  assert.equal((await a.req('POST', '/api/visit', Object.assign({}, body, { path: '/descargas/otro.zip' }), { noCsrf: true, headers: headers({ via, ip }) })).status, 204);
  assert.equal(visitCount(), before + 2);
  assert.equal((await a.req('POST', '/api/visit', body, { noCsrf: true, headers: headers({ via, ip: '203.0.113.52' }) })).status, 204);
  assert.equal(visitCount(), before + 3);
});

test('una descarga no gasta el tope horario de visitas de la misma IP', async () => {
  const a = await anon();
  const via = '198.51.100.53';
  const ip = '203.0.113.53';
  const before = visitCount();
  for (let i = 0; i < 3; i++) {
    assert.equal((await a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/', vid: (i + 1).toString(16).padStart(32, '0') }, { noCsrf: true, headers: headers({ via, ip }) })).status, 204);
  }
  assert.equal(visitCount(), before + 3);
  assert.equal((await a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/', vid: 'aa'.repeat(16) }, { noCsrf: true, headers: headers({ via, ip }) })).status, 204);
  assert.equal(visitCount(), before + 3, 'la cuarta visita de página sí se topa');
  assert.equal((await a.req('POST', '/api/visit', {
    site: 'www.redsaseo.com', path: '/descargas/redsa-seo.zip', event: 'download', version: '2.7.3', title: 'Descarga REDSA SEO v2.7.3', vid: 'bb'.repeat(16),
  }, { noCsrf: true, headers: headers({ via, ip }) })).status, 204);
  assert.equal(visitCount(), before + 4, 'la descarga entra aunque la IP ya llegó al tope de visitas');
});

test('sin secreto, con ruta rara o sin event download no se guarda como descarga', async () => {
  const a = await anon();
  const via = '198.51.100.54';
  const before = visitCount();
  const ignored = [
    () => a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/descargas/redsa-seo.zip', event: 'download' }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.54', secret: null }) }),
    () => a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/descargas/redsa-seo.zip', event: 'download' }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.55', secret: 'secreto-equivocado-1' }) }),
    () => a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/descargas/redsa-seo.zip' }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.56' }) }),
    () => a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/precios', event: 'download' }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.57' }) }),
    () => a.req('POST', '/api/visit', { path: '/descargas/redsa-seo.zip', event: 'download' }, { noCsrf: true, headers: { 'user-agent': UA, 'accept-language': 'es', 'x-real-ip': '203.0.113.58' } }),
  ];
  for (const f of ignored) assert.equal((await f()).status, 204);
  assert.equal(visitCount(), before);
  const admin = await user('jefa-descarga@example.com');
  const live = await openSse(admin.cookieHeader());
  live.close();
  const stranger = await fetch(base + '/api/admin/events');
  assert.equal(stranger.status, 401);
});

test('las visitas normales del generador y de redsaseo siguen igual', async () => {
  const a = await anon();
  const before = visitCount();
  assert.equal((await a.req('POST', '/api/visit', { path: '/qr-wifi', vid: '11'.repeat(16) }, { noCsrf: true, headers: { 'user-agent': UA, 'accept-language': 'es-MX', 'x-real-ip': '203.0.113.60' } })).status, 204);
  assert.equal(app.db.prepare('SELECT path, event FROM site_visits ORDER BY id DESC LIMIT 1').get().path, '/qr-wifi');
  assert.equal((await a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/terminos.html', vid: '22'.repeat(16) }, { noCsrf: true, headers: headers({ via: '198.51.100.60', ip: '203.0.113.61' }) })).status, 204);
  const row = app.db.prepare('SELECT path, event FROM site_visits ORDER BY id DESC LIMIT 1').get();
  assert.equal(row.path, 'www.redsaseo.com/terminos.html');
  assert.equal(row.event, null);
  assert.equal(visitCount(), before + 2);
});
