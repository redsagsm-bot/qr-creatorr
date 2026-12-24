'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { fakeStripe, listen, Client, tmpDir } = require('./helpers');

const SECRET = 'test-proxy-secret-1'; // 20 caracteres imprimibles; no es un secreto real
const UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
const REDSA = require('../lib/redsa-proxy');

const stripeFake = fakeStripe();
let base;
let app;
const sent = [];
let seq = 0;
const visitor = () => (seq++).toString(16).padStart(32, '0');

test.before(async () => {
  const stripeBase = await listen(stripeFake.srv);
  process.env.DATA_DIR = tmpDir();
  process.env.STRIPE_SECRET_KEY = 'sk_test_falso';
  process.env.STRIPE_API_BASE = stripeBase;
  process.env.STRIPE_PRICE_PRO_MONTHLY = 'price_month';
  process.env.ADMIN_EMAILS = 'jefa-proxy@example.com';
  process.env.REGISTER_RATE_LIMIT = '1000';
  process.env.CHAT_IP_LIMIT = '4';
  process.env.CHAT_NEW_LIMIT = '2';
  process.env.CHAT_MSG_LIMIT = '50';
  process.env.VISIT_IP_LIMIT = '3';
  process.env.SMART_CHAT_PROXY_SECRET = SECRET;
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
  if (opts.origin) h.origin = opts.origin;
  return h;
}
const visitCount = () => app.db.prepare('SELECT COUNT(*) c FROM site_visits').get().c;
const convIp = (id) => app.db.prepare('SELECT ip FROM chat_conversations WHERE visitor_id = ?').get(id).ip;

test('el secreto se compara en tiempo constante y no vale si falta, es corto o no coincide', () => {
  assert.equal(REDSA.secretsMatch(SECRET, SECRET), true);
  assert.equal(REDSA.secretsMatch(SECRET, SECRET + 'x'), false);
  assert.equal(REDSA.secretsMatch('corto', SECRET), false);
  assert.equal(REDSA.secretsMatch('', SECRET), false);
  const req = (value, site = 'www.redsaseo.com') => ({ headers: { 'x-redsa-chat-proxy': value, 'x-redsa-site': site, 'x-redsa-visitor-ip': '203.0.113.9' } });
  assert.equal(REDSA.authorized(req(SECRET)), true);
  assert.equal(REDSA.trustedSite(req(SECRET)), true);
  assert.equal(REDSA.limitIp(req(SECRET), '198.51.100.1'), '203.0.113.9');
  assert.equal(REDSA.authorized(req('otro-secreto-distinto')), false);
  assert.equal(REDSA.limitIp(req('otro-secreto-distinto'), '198.51.100.1'), '198.51.100.1');
  assert.equal(REDSA.limitIp({ headers: { 'x-redsa-site': 'www.redsaseo.com', 'x-redsa-visitor-ip': '203.0.113.9' } }, '198.51.100.1'), '198.51.100.1');
  assert.equal(REDSA.limitIp(req(SECRET, 'otro.ejemplo'), '198.51.100.1'), '198.51.100.1');
  assert.equal(REDSA.limitIp({ headers: { 'x-redsa-chat-proxy': SECRET, 'x-redsa-site': 'www.redsaseo.com', 'x-redsa-visitor-ip': 'no-es-ip' } }, '198.51.100.1'), '198.51.100.1');
  assert.equal(REDSA.visitPath('/terminos.html'), 'www.redsaseo.com/terminos.html');
  assert.equal(REDSA.visitPath('/'), 'www.redsaseo.com/');
  assert.equal(REDSA.visitPath('/precios'), '');
  assert.equal(REDSA.downloadPath('/descargas/redsa-seo.zip'), 'www.redsaseo.com/descargas/redsa-seo.zip');
  assert.equal(REDSA.downloadPath('/descargas/../secreto.zip'), '');
  assert.equal(REDSA.downloadPath('/precios'), '');
  assert.equal(REDSA.cleanVersion('2.7.3'), '2.7.3');
  assert.equal(REDSA.cleanVersion('2.7.3; DROP'), '');
  assert.equal(REDSA.downloadTitle('Descarga REDSA SEO v2.7.3', '2.7.3'), 'Descarga REDSA SEO v2.7.3');
  assert.equal(REDSA.downloadTitle('', '2.7.3'), 'Descarga REDSA SEO v2.7.3');
  assert.equal(REDSA.downloadTitle('<script>', ''), 'Descarga del plugin');
  const prev = process.env.SMART_CHAT_PROXY_SECRET;
  try {
    delete process.env.SMART_CHAT_PROXY_SECRET;
    assert.equal(REDSA.authorized(req(SECRET)), false);
    process.env.SMART_CHAT_PROXY_SECRET = 'corto';
    assert.equal(REDSA.configuredSecret(), '');
    assert.equal(REDSA.authorized(req('corto')), false);
  } finally { process.env.SMART_CHAT_PROXY_SECRET = prev; }
});

test('con secreto válido, el límite de conversaciones nuevas y la ubicación usan la IP del visitante', async () => {
  const v = await anon();
  const via = '198.51.100.11';
  const ipA = '190.0.0.1';
  const ids = [visitor(), visitor(), visitor()];
  const first = await v.req('POST', '/api/chat/message', { visitor: ids[0], text: 'Quiero el plan Personal', name: 'Ana · www.redsaseo.com', page: '/www.redsaseo.com/privacidad.html' }, { headers: headers({ via, ip: ipA }) });
  assert.equal(first.status, 201, JSON.stringify(first.data));
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: ids[1], text: 'Segunda' }, { headers: headers({ via, ip: ipA }) })).status, 201);
  const blocked = await v.req('POST', '/api/chat/message', { visitor: ids[2], text: 'Tercera' }, { headers: headers({ via, ip: ipA }) });
  assert.equal(blocked.status, 429);
  assert.match(blocked.data.error, /conversaciones nuevas/);
  const ipB = '8.8.8.8';
  const other = visitor();
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: other, text: 'Desde otra red' }, { headers: headers({ via, ip: ipB }) })).status, 201);
  assert.equal(convIp(ids[0]), ipA);
  assert.equal(convIp(other), ipB);
  assert.notEqual(convIp(ids[0]), via);

  const admin = await user('jefa-proxy@example.com');
  const list = await admin.req('GET', '/api/admin/chat');
  const row = list.data.conversations.find((c) => c.name === 'Ana · www.redsaseo.com');
  assert.ok(row);
  assert.equal(row.page, '/www.redsaseo.com/privacidad.html');
  const detail = await admin.req('GET', '/api/admin/chat/' + row.id);
  assert.equal(detail.data.conversation.origin.ip, ipA);
  assert.equal(detail.data.conversation.origin.place, 'Medellín, ANT, Colombia');
  const reply = await admin.req('POST', '/api/admin/chat/' + row.id + '/reply', { text: 'Hola Ana' });
  assert.equal(reply.status, 201);
  const poll = await v.req('GET', '/api/chat/messages?visitor=' + ids[0] + '&after=' + first.data.message.id, undefined, { headers: headers({ via, ip: ipA }) });
  assert.equal(poll.status, 200);
  assert.equal(poll.data.messages[0].sender, 'admin');
  assert.equal(poll.data.messages[0].body, 'Hola Ana');
});

test('el límite de mensajes por IP también separa a los visitantes del proxy', async () => {
  const v = await anon();
  const via = '198.51.100.21';
  const ipA = '203.0.113.21';
  const id = visitor();
  for (let i = 0; i < 4; i++) {
    const r = await v.req('POST', '/api/chat/message', { visitor: id, text: 'm' + i }, { headers: headers({ via, ip: ipA }) });
    assert.equal(r.status, 201, i + ' ' + JSON.stringify(r.data));
  }
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: id, text: 'de más' }, { headers: headers({ via, ip: ipA }) })).status, 429);
  const ipB = '203.0.113.22';
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: visitor(), text: 'otra persona' }, { headers: headers({ via, ip: ipB }) })).status, 201);
});

test('secreto incorrecto, ausente o desactivado: se mantiene la IP de la conexión', async () => {
  const v = await anon();
  async function burst(via, headerOpts) {
    const ids = [visitor(), visitor(), visitor()];
    const statuses = [];
    for (const id of ids) {
      const r = await v.req('POST', '/api/chat/message', { visitor: id, text: 'hola' }, { headers: headers(Object.assign({ via, ip: '203.0.113.' + (40 + statuses.length) }, headerOpts)) });
      statuses.push(r.status);
    }
    return { ids, statuses };
  }
  const wrong = await burst('198.51.100.31', { secret: 'secreto-equivocado-1' });
  assert.deepEqual(wrong.statuses, [201, 201, 429]);
  assert.equal(convIp(wrong.ids[0]), '198.51.100.31');
  const missing = await burst('198.51.100.32', { secret: null });
  assert.deepEqual(missing.statuses, [201, 201, 429]);
  assert.equal(convIp(missing.ids[0]), '198.51.100.32');
  const badSite = await burst('198.51.100.33', { site: 'evil.example' });
  assert.deepEqual(badSite.statuses, [201, 201, 429]);
  assert.equal(convIp(badSite.ids[0]), '198.51.100.33');
  const badIp = await burst('198.51.100.34', { ip: 'no-es-una-ip' });
  assert.deepEqual(badIp.statuses, [201, 201, 429]);
  assert.equal(convIp(badIp.ids[0]), '198.51.100.34');

  const prev = process.env.SMART_CHAT_PROXY_SECRET;
  delete process.env.SMART_CHAT_PROXY_SECRET;
  try {
    const off = await burst('198.51.100.35', {});
    assert.deepEqual(off.statuses, [201, 201, 429]);
    assert.equal(convIp(off.ids[0]), '198.51.100.35');
  } finally { process.env.SMART_CHAT_PROXY_SECRET = prev; }
});

test('un visitante normal, sin cabeceras del proxy, sigue limitado y ubicado por su IP', async () => {
  const v = await anon();
  const id = visitor();
  const r = await v.req('POST', '/api/chat/message', { visitor: id, text: 'Desde el generador', page: '/precios' }, { headers: { 'x-real-ip': '190.0.0.2' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(convIp(id), '190.0.0.2');
  assert.equal(app.db.prepare('SELECT page FROM chat_conversations WHERE visitor_id = ?').get(id).page, '/precios');
});

test('el CSRF sigue siendo obligatorio y el origen de redsaseo.com no abre CORS', async () => {
  const v = await anon();
  const id = visitor();
  const noCsrf = await v.req('POST', '/api/chat/message', { visitor: id, text: 'sin token' }, { noCsrf: true, headers: headers({ via: '198.51.100.41', ip: '203.0.113.41' }) });
  assert.equal(noCsrf.status, 403);
  assert.equal(app.db.prepare('SELECT id FROM chat_conversations WHERE visitor_id = ?').get(id), undefined);
  const foreign = await v.req('POST', '/api/chat/message', { visitor: visitor(), text: 'desde el navegador' }, { headers: headers({ via: '198.51.100.42', ip: '203.0.113.42', origin: 'https://www.redsaseo.com' }) });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.headers.get('access-control-allow-origin'), null);
  const ok = await v.req('POST', '/api/chat/message', { visitor: visitor(), text: 'por el proxy' }, { headers: headers({ via: '198.51.100.43', ip: '203.0.113.43' }) });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.equal(ok.headers.get('access-control-allow-origin'), null);
});

test('las rutas de administración y /smartchat ignoran la IP reenviada', async () => {
  const a = await anon();
  const h = headers({ via: '198.51.100.81', ip: '203.0.113.81' });
  assert.equal((await a.req('GET', '/api/admin/chat', undefined, { headers: h })).status, 401);
  assert.equal((await a.req('GET', '/api/admin/visits', undefined, { headers: h })).status, 401);
  assert.equal((await a.req('POST', '/api/admin/chat/1/reply', { text: 'no' }, { headers: h })).status, 401);
  const page = await a.req('GET', '/smartchat', undefined, { headers: h });
  assert.equal(page.status, 302);
  assert.match(page.headers.get('location') || '', /\/smartchat\/login/);

  const admin = await user('jefa-proxy@example.com');
  assert.equal((await admin.req('GET', '/api/admin/visits', undefined, { headers: h })).status, 200);
  const before = visitCount();
  const beacon = (ip) => a.req('POST', '/api/visit', { path: '/qr-wifi' }, { noCsrf: true, headers: { 'user-agent': UA, 'accept-language': 'es-MX', 'x-real-ip': ip } });
  assert.equal((await beacon('203.0.113.81')).status, 204);
  assert.equal(visitCount(), before + 1, 'la IP anunciada en la cabecera no quedó marcada como IP de administrador');
  assert.equal((await beacon('198.51.100.81')).status, 204);
  assert.equal(visitCount(), before + 1, 'la IP real del administrador sigue sin contar');
});

test('una visita de redsaseo.com se guarda como el sitio más la página, y no como visita del generador', async () => {
  const a = await anon();
  const admin = await user('jefa-proxy@example.com');
  const sub = { endpoint: 'https://push.example.test/send/' + crypto.randomBytes(20).toString('hex'), keys: { p256dh: crypto.randomBytes(32).toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') } };
  assert.equal((await admin.req('POST', '/api/admin/push/subscribe', { subscription: sub })).status, 201);
  sent.length = 0;
  const before = visitCount();
  const via = '198.51.100.90';
  const ip = '203.0.113.90';
  const body = { site: 'www.redsaseo.com', path: '/terminos.html', ref: 'www.google.com', vid: 'ab'.repeat(16) };
  assert.equal((await a.req('POST', '/api/visit', body, { noCsrf: true, headers: headers({ via, ip }) })).status, 204);
  assert.equal(visitCount(), before + 1);
  const row = app.db.prepare('SELECT * FROM site_visits ORDER BY id DESC LIMIT 1').get();
  assert.equal(row.path, 'www.redsaseo.com/terminos.html');
  assert.equal(row.ip, ip);
  assert.equal(row.referrer, 'google.com');
  assert.notEqual(row.path, '/');
  assert.notEqual(row.path, '/terminos.html');
  await new Promise((r) => setTimeout(r, 50));
  const push = sent.find((x) => x.payload.kind === 'visit');
  assert.ok(push);
  assert.match(push.payload.body, /www\.redsaseo\.com\/terminos\.html/);
  const listed = (await admin.req('GET', '/api/admin/visits')).data.visits.find((v) => v.path === 'www.redsaseo.com/terminos.html');
  assert.ok(listed);
  assert.equal(listed.ip, ip);
  assert.equal(listed.visitorId, 'ab'.repeat(16));
  const details = await admin.req('GET', '/api/admin/visitors/' + 'ab'.repeat(16));
  assert.equal(details.status, 200, JSON.stringify(details.data));
  assert.ok(details.data.pageViews.some((p) => p.path === 'www.redsaseo.com/terminos.html' && p.host === 'www.redsaseo.com'));

  const home = await a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/', vid: 'cd'.repeat(16) }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.91' }) });
  assert.equal(home.status, 204);
  assert.equal(app.db.prepare('SELECT path FROM site_visits ORDER BY id DESC LIMIT 1').get().path, 'www.redsaseo.com/');
  const priv = await a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/privacidad/', vid: 'ef'.repeat(16) }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.92' }) });
  assert.equal(priv.status, 204);
  assert.equal(app.db.prepare('SELECT path FROM site_visits ORDER BY id DESC LIMIT 1').get().path, 'www.redsaseo.com/privacidad');

  const ignored = [
    () => a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/precios' }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.93' }) }),
    () => a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/' }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.94', secret: 'secreto-equivocado-1' }) }),
    () => a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/' }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.95', secret: null }) }),
    () => a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/terminos.html' }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.96', ua: 'curl/8.0' }) }),
    () => a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/terminos.html' }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.97', lang: '' }) }),
    () => a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/terminos.html' }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.98', origin: 'https://www.redsaseo.com' }) }),
    () => a.req('POST', '/api/visit', { path: '/qr-wifi' }, { noCsrf: true, headers: headers({ via, ip: '203.0.113.89' }) }),
  ];
  for (const f of ignored) assert.equal((await f()).status, 204);
  assert.equal(visitCount(), before + 3, 'ruta ajena, secreto mal, bot, sin idioma u origen extranjero no se mezclan con las visitas');

  const qr = await a.req('POST', '/api/visit', { path: '/terminos', vid: '11'.repeat(16) }, { noCsrf: true, headers: { 'user-agent': UA, 'accept-language': 'es', 'x-real-ip': '203.0.113.99', 'x-redsa-visitor-ip': '8.8.8.8', 'x-redsa-site': 'www.redsaseo.com' } });
  assert.equal(qr.status, 204);
  const qrRow = app.db.prepare('SELECT path, ip FROM site_visits ORDER BY id DESC LIMIT 1').get();
  assert.equal(qrRow.path, '/terminos');
  assert.equal(qrRow.ip, '203.0.113.99');
});

test('las visitas del proxy se topan por la IP del visitante y por vid, no por la IP del servidor', async () => {
  const a = await anon();
  const via = '198.51.100.70';
  const before = visitCount();
  const ipA = '203.0.113.70';
  for (let i = 0; i < 3; i++) {
    const r = await a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/privacidad.html', vid: visitor() }, { noCsrf: true, headers: headers({ via, ip: ipA }) });
    assert.equal(r.status, 204);
  }
  assert.equal(visitCount(), before + 3);
  await a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/privacidad.html', vid: visitor() }, { noCsrf: true, headers: headers({ via, ip: ipA }) });
  assert.equal(visitCount(), before + 3);
  const ipB = '203.0.113.71';
  await a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/', vid: visitor() }, { noCsrf: true, headers: headers({ via, ip: ipB }) });
  assert.equal(visitCount(), before + 4);

  const shared = 'aa'.repeat(16);
  const ips = ['203.0.113.72', '203.0.113.73', '203.0.113.74', '203.0.113.75'];
  for (let i = 0; i < 3; i++) {
    await a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/terminos', vid: shared }, { noCsrf: true, headers: headers({ via, ip: ips[i] }) });
  }
  const afterVid = visitCount();
  await a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/terminos', vid: shared }, { noCsrf: true, headers: headers({ via, ip: ips[3] }) });
  assert.equal(visitCount(), afterVid, 'el mismo vid no sigue contando al rotar la IP');
  await a.req('POST', '/api/visit', { site: 'www.redsaseo.com', path: '/terminos', vid: visitor() }, { noCsrf: true, headers: headers({ via, ip: ips[3] }) });
  assert.equal(visitCount(), afterVid + 1);
});
