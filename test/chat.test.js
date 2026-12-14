'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeStripe, listen, Client, tmpDir } = require('./helpers');

const stripeFake = fakeStripe();
let base;
let app;
const vid = (n) => String(n).padStart(32, 'a').slice(-32).replace(/[^a-f0-9]/g, 'b');

test.before(async () => {
  const stripeBase = await listen(stripeFake.srv);
  process.env.DATA_DIR = tmpDir();
  process.env.STRIPE_SECRET_KEY = 'sk_test_falso';
  process.env.STRIPE_API_BASE = stripeBase;
  process.env.STRIPE_PRICE_PRO_MONTHLY = 'price_month';
  process.env.ADMIN_EMAILS = 'jefa-chat@example.com';
  process.env.REGISTER_RATE_LIMIT = '1000';
  process.env.CHAT_IP_LIMIT = '1000';
  process.env.CHAT_NEW_LIMIT = '1000';
  process.env.GEO_LOOKUP = '0';
  app = require('../server.js');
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

test('el visitante envía un mensaje y el administrador lo ve, responde y el visitante recibe la respuesta', async () => {
  const v = await anon();
  const V = 'a1'.repeat(16);
  const poll0 = await v.req('GET', '/api/chat/messages?visitor=' + V);
  assert.equal(poll0.status, 200);
  assert.equal(poll0.data.started, false);
  assert.equal(poll0.data.adminOnline, true); // estado por defecto: En línea (interruptor de Ajustes)
  const s = await v.req('POST', '/api/chat/message', { visitor: V, text: '  Hola, necesito ayuda  ', name: 'Ana', email: 'Ana@Example.com', page: '/precios' });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  assert.equal(s.data.message.body, 'Hola, necesito ayuda');
  assert.equal(s.data.adminOnline, true);

  const admin = await user('jefa-chat@example.com');
  const list = await admin.req('GET', '/api/admin/chat');
  assert.equal(list.status, 200);
  assert.equal(list.data.totalUnread, 1);
  const c = list.data.conversations.find((x) => x.name === 'Ana');
  assert.ok(c);
  assert.equal(c.email, 'ana@example.com');
  assert.equal(c.page, '/precios');
  assert.equal(c.unread, 1);
  assert.equal(c.preview, 'Hola, necesito ayuda');

  // el estado ya no depende de si el panel está abierto
  assert.equal((await v.req('GET', '/api/chat/messages?visitor=' + V)).data.adminOnline, true);

  const th = await admin.req('GET', '/api/admin/chat/' + c.id);
  assert.equal(th.data.messages.length, 1);
  assert.equal((await admin.req('GET', '/api/admin/chat')).data.totalUnread, 0);

  const rep = await admin.req('POST', '/api/admin/chat/' + c.id + '/reply', { text: '¡Claro! ¿Qué pasó?' });
  assert.equal(rep.status, 201);
  const p1 = await v.req('GET', '/api/chat/messages?visitor=' + V + '&after=' + s.data.message.id);
  assert.equal(p1.data.messages.length, 1);
  assert.equal(p1.data.messages[0].sender, 'admin');
  assert.equal(p1.data.unread, 1); // insignia en la burbuja mientras el panel está cerrado
  const p2 = await v.req('GET', '/api/chat/messages?visitor=' + V + '&after=' + s.data.message.id + '&open=1');
  assert.equal(p2.data.unread, 0);
  assert.equal((await v.req('GET', '/api/chat/messages?visitor=' + V + '&after=' + rep.data.message.id)).data.unread, 0);

  // cerrar, el visitante reabre al escribir, y eliminar
  assert.equal((await admin.req('PATCH', '/api/admin/chat/' + c.id, { closed: true })).status, 200);
  assert.equal((await admin.req('GET', '/api/admin/chat')).data.conversations.find((x) => x.id === c.id).closed, true);
  await v.req('POST', '/api/chat/message', { visitor: V, text: 'Sigo aquí' });
  assert.equal((await admin.req('GET', '/api/admin/chat')).data.conversations.find((x) => x.id === c.id).closed, false);
  assert.equal((await admin.req('DELETE', '/api/admin/chat/' + c.id)).status, 200);
  assert.equal((await admin.req('GET', '/api/admin/chat/' + c.id)).status, 404);
  assert.equal(app.db.prepare('SELECT COUNT(*) c FROM chat_messages').get().c, 0);
});

test('las rutas de administración del chat exigen sesión de administrador (404 / 401 sin ella)', async () => {
  const a = await anon();
  assert.ok([401, 404].includes((await a.req('GET', '/api/admin/chat')).status));
  const n = await user('normal-chat@example.com');
  assert.equal((await n.req('GET', '/api/admin/chat')).status, 404);
  assert.equal((await n.req('POST', '/api/admin/chat/1/reply', { text: 'x' })).status, 404);
  assert.equal((await n.req('DELETE', '/api/admin/chat/1')).status, 404);
});

test('validaciones: id de visitante, longitud, texto vacío, correo, CSRF y enlaces peligrosos', async () => {
  const v = await anon();
  const V = 'b2'.repeat(16);
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: 'corto', text: 'hola' })).status, 400);
  assert.equal((await v.req('GET', '/api/chat/messages?visitor=zzz')).status, 400);
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: V, text: '   ' })).status, 400);
  const long = await v.req('POST', '/api/chat/message', { visitor: V, text: 'x'.repeat(1001) });
  assert.equal(long.status, 400);
  assert.match(long.data.error, /1000/);
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: V, text: 'x'.repeat(1000) })).status, 201);
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: V, text: 'hola' }, { noCsrf: true })).status, 403);
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: V, text: 'mira https://bit.ly/abc123' })).status, 400);
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: V, text: 'mira https://example.com/ayuda' })).status, 201);
  assert.equal((await v.req('POST', '/api/chat/profile', { visitor: V, email: 'no-es-correo' })).status, 400);
  assert.equal((await v.req('POST', '/api/chat/profile', { visitor: V, email: 'ok@example.com', name: 'Beto' })).status, 200);
  assert.equal(app.db.prepare('SELECT email FROM chat_conversations WHERE visitor_id = ?').get(V).email, 'ok@example.com');
});

test('limite de mensajes por visitante y HTML guardado como texto (sin XSS en la API)', async () => {
  const v = await anon();
  const V = 'c3'.repeat(16);
  let last;
  for (let i = 0; i < 16; i++) last = await v.req('POST', '/api/chat/message', { visitor: V, text: i === 0 ? '<img src=x onerror=alert(1)>' : 'm' + i });
  assert.equal(last.status, 429);
  const msgs = (await v.req('GET', '/api/chat/messages?visitor=' + V)).data.messages;
  assert.equal(msgs.length, 15);
  assert.equal(msgs[0].body, '<img src=x onerror=alert(1)>'); // se devuelve como texto; el widget solo usa textContent
});

test('la conversación se asocia a la cuenta si el visitante inició sesión', async () => {
  const u = await user('cliente-chat@example.com');
  const V = 'd4'.repeat(16);
  assert.equal((await u.req('POST', '/api/chat/message', { visitor: V, text: 'Soy cliente' })).status, 201);
  const admin = await user('jefa-chat@example.com');
  const c = (await admin.req('GET', '/api/admin/chat')).data.conversations.find((x) => x.accountEmail === 'cliente-chat@example.com');
  assert.ok(c);
  await admin.req('DELETE', '/api/admin/chat/' + c.id);
});

test('el widget y la bandeja de admin existen; el CSP ya no incluye Smartsupp', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const pub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
  const html = pub('admin.html');
  assert.match(html, /id="mensajes"/);
  assert.match(html, /<script src="\/js\/admin-chat\.js" defer><\/script>/);
  const js = pub('js/admin-chat.js');
  assert.ok(!/innerHTML/.test(js), 'el admin no usa innerHTML');
  assert.match(js, /Notification/);
  const csp = (await fetch(base + '/')).headers.get('content-security-policy');
  assert.ok(!/smartsupp/i.test(csp));
});
