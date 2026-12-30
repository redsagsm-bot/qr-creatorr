'use strict';
// Pestaña "Ajustes" de Smart Chat: perfil del agente, estado en línea/desconectado, notificaciones, bienvenida y respuestas rápidas.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeStripe, listen, Client, tmpDir } = require('./helpers');

const stripeFake = fakeStripe();
let base;
let app;
const sent = [];
const PNG = 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63fcffff3f0300050001', 'hex').toString('base64');

test.before(async () => {
  const stripeBase = await listen(stripeFake.srv);
  process.env.DATA_DIR = tmpDir();
  process.env.STRIPE_SECRET_KEY = 'sk_test_falso';
  process.env.STRIPE_API_BASE = stripeBase;
  process.env.STRIPE_PRICE_PRO_MONTHLY = 'price_month';
  process.env.ADMIN_EMAILS = 'jefa-ajustes@example.com';
  process.env.REGISTER_RATE_LIMIT = '1000';
  process.env.CHAT_IP_LIMIT = '1000';
  process.env.CHAT_NEW_LIMIT = '1000';
  process.env.VISIT_IP_LIMIT = '1000';
  process.env.GEO_LOOKUP = '0';
  app = require('../server.js');
  app.notifier.setSender(async (sub, payload) => { sent.push(JSON.parse(payload)); });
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
const V = (n) => ('c' + n).padEnd(32, 'd').slice(0, 32);

test('Ajustes: solo el administrador puede leerlos y cambiarlos', async () => {
  const a = await anon();
  assert.equal((await a.req('GET', '/api/admin/chat-settings')).status, 401);
  const n = await user('normal-ajustes@example.com');
  assert.equal((await n.req('GET', '/api/admin/chat-settings')).status, 404);
  assert.equal((await n.req('POST', '/api/admin/chat-settings', { online: false })).status, 404);
  const admin = await user('jefa-ajustes@example.com');
  const r = await admin.req('GET', '/api/admin/chat-settings');
  assert.equal(r.status, 200);
  assert.equal(r.data.online, true);
  assert.equal(r.data.email, 'jefa-ajustes@example.com');
  assert.equal(r.data.project, 'www.qr-generador.com');
});

test('Ajustes: nombre, foto, bienvenida, respuestas rápidas y sonido; el widget recibe nombre, foto y bienvenida', async () => {
  const admin = await user('jefa-ajustes@example.com');
  let r = await admin.req('POST', '/api/admin/chat-settings', { name: '  Marcos  Soporte ', welcome: '¡Hola! Soy Marcos, ¿en qué te ayudo?', quickReplies: ['Gracias por escribirnos', '  ', 'Te comparto los precios: /precios'], sound: false });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.agentName, 'Marcos Soporte');
  assert.deepEqual(r.data.quickReplies, ['Gracias por escribirnos', 'Te comparto los precios: /precios']);
  assert.equal(r.data.sound, false);
  assert.equal((await admin.req('POST', '/api/admin/chat-settings', { name: '   ' })).status, 400);
  assert.equal((await admin.req('POST', '/api/admin/chat-settings', { avatar: 'data:image/svg+xml;base64,PHN2Zz4=' })).status, 400);
  assert.equal((await admin.req('POST', '/api/admin/chat-settings', { avatar: 'data:image/png;base64,' + Buffer.from('no es png').toString('base64') })).status, 400);
  assert.equal((await fetch(base + '/chat/avatar')).status, 404);
  r = await admin.req('POST', '/api/admin/chat-settings', { avatar: PNG });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.agentAvatar, /^\/chat\/avatar\?v=\d+$/);
  const av = await fetch(base + r.data.agentAvatar);
  assert.equal(av.status, 200);
  assert.equal(av.headers.get('content-type'), 'image/png');

  const v = await anon();
  const p = await v.req('GET', '/api/chat/messages?visitor=' + V(1));
  assert.equal(p.data.agentName, 'Marcos Soporte');
  assert.equal(p.data.agentAvatar, r.data.agentAvatar);
  assert.equal(p.data.welcome, '¡Hola! Soy Marcos, ¿en qué te ayudo?');
  assert.equal(p.data.online, true);

  r = await admin.req('POST', '/api/admin/chat-settings', { avatar: null });
  assert.equal(r.data.agentAvatar, '');
  assert.equal((await fetch(base + '/chat/avatar')).status, 404);
});

test('Ajustes: desconectado exige nombre y correo o WhatsApp (modo «deja tu mensaje»)', async () => {
  const admin = await user('jefa-ajustes@example.com');
  assert.equal((await admin.req('POST', '/api/admin/chat-settings', { online: false })).data.online, false);
  const v = await anon();
  assert.equal((await v.req('GET', '/api/chat/messages?visitor=' + V(2))).data.online, false);
  let r = await v.req('POST', '/api/chat/message', { visitor: V(2), text: 'Hola' });
  assert.equal(r.status, 400);
  assert.equal(r.data.needContact, true);
  r = await v.req('POST', '/api/chat/message', { visitor: V(2), text: 'Hola', name: 'Luis' });
  assert.equal(r.status, 400);
  r = await v.req('POST', '/api/chat/message', { visitor: V(2), text: 'Hola', name: 'Luis', whatsapp: '123' });
  assert.equal(r.status, 400);
  r = await v.req('POST', '/api/chat/message', { visitor: V(2), text: 'Hola', name: 'Luis', whatsapp: '+52 33 1234 5678' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // Ya dejó sus datos: puede seguir escribiendo sin repetirlos.
  r = await v.req('POST', '/api/chat/message', { visitor: V(2), text: 'Otra cosa' });
  assert.equal(r.status, 201);
  const list = await admin.req('GET', '/api/admin/chat');
  const c = list.data.conversations.find((x) => x.name === 'Luis');
  assert.equal(c.whatsapp, '+52 33 1234 5678');
  r = await v.req('POST', '/api/chat/message', { visitor: V(3), text: 'Hola', name: 'Eva', email: 'eva@example.com' });
  assert.equal(r.status, 201);

  assert.equal((await admin.req('POST', '/api/admin/chat-settings', { online: true })).data.online, true);
  r = await v.req('POST', '/api/chat/message', { visitor: V(4), text: 'Sin datos, en línea' });
  assert.equal(r.status, 201);
});

test('Ajustes: los interruptores de notificaciones se aplican en el servidor al enviar push', async () => {
  const admin = await user('jefa-ajustes@example.com');
  const sub = { endpoint: 'https://fcm.googleapis.com/fcm/send/ajustes1', keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } };
  assert.equal((await admin.req('POST', '/api/admin/push/subscribe', { subscription: sub })).status, 201);
  const v = await anon();
  await admin.req('POST', '/api/admin/push/settings', { chat: false, visits: true });
  sent.length = 0;
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: V(5), text: 'sin aviso' })).status, 201);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(sent.filter((p) => /mensaje/i.test(p.title)).length, 0, 'push de chat apagado');
  await admin.req('POST', '/api/admin/push/settings', { chat: true, visits: false });
  sent.length = 0;
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: V(6), text: 'con aviso' })).status, 201);
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(sent.filter((p) => /mensaje/i.test(p.title)).length, 1, 'push de chat encendido');
  assert.equal(app.notifier.notifyVisit({ path: '/', ts: Date.now() }, ['k-ajustes']), false, 'push de visitas apagado');
  await admin.req('POST', '/api/admin/push/settings', { visits: true });
});

test('Smart Chat: la pestaña Ajustes y las respuestas rápidas están en la pantalla', async () => {
  const admin = await user('jefa-ajustes@example.com');
  const html = await (await fetch(base + '/smartchat/', { headers: { cookie: admin.cookieHeader() } })).text();
  assert.match(html, /data-tab="settings">Ajustes</);
  assert.match(html, /Estado actual: En línea/);
  assert.match(html, /Visita qr-generador\.com/);
  assert.match(html, /Cerrar sesión/);
  assert.match(html, /id="t-quick-btn"/);
  assert.match(html, /\/smartchat\/settings\.js/);
  assert.match(html, /Mostrar robots/);
  assert.match(html, /id="st-show-bots"/);
  assert.match(html, /id="show-bots"/);
});
