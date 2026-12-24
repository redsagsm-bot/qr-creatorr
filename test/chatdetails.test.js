'use strict';
// Detalles de Smart Chat: datos del visitante, agente, notas, páginas vistas, calificación y User-Agent.
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeStripe, listen, Client, tmpDir } = require('./helpers');
const CHAT = require('../lib/chat');

const stripeFake = fakeStripe();
let base;
let app;
const UA_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36';
const UA_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

test.before(async () => {
  const stripeBase = await listen(stripeFake.srv);
  process.env.DATA_DIR = tmpDir();
  process.env.STRIPE_SECRET_KEY = 'sk_test_falso';
  process.env.STRIPE_API_BASE = stripeBase;
  process.env.STRIPE_PRICE_PRO_MONTHLY = 'price_month';
  process.env.ADMIN_EMAILS = 'jefa-detalles@example.com';
  process.env.REGISTER_RATE_LIMIT = '1000';
  process.env.CHAT_IP_LIMIT = '1000';
  process.env.CHAT_NEW_LIMIT = '1000';
  process.env.VISIT_IP_LIMIT = '1000';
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
const beacon = (c, body, headers = {}) => c.req('POST', '/api/visit', body, { noCsrf: true, headers: Object.assign({ 'user-agent': UA_CHROME, 'accept-language': 'es-MX,es;q=0.9', 'x-real-ip': '203.0.113.40' }, headers) });

test('parseBrowserOs reconoce Chrome/Windows y Safari/iOS', () => {
  assert.equal(CHAT.parseBrowserOs(UA_CHROME).label, 'Chrome 156, Windows');
  assert.equal(CHAT.parseBrowserOs(UA_SAFARI).label, 'Safari 18, iOS');
  assert.equal(CHAT.parseBrowserOs('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0.0.0 Mobile Safari/537.36').label, 'Chrome 126, Android');
  assert.equal(CHAT.parseBrowserOs('').label, '');
});

test('migración compatible: visitantes antiguos quedan en Detalles', () => {
  const { openDb } = require('../lib/db');
  const db = openDb(tmpDir());
  db.exec(`CREATE TABLE chat_conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT, visitor_id TEXT NOT NULL UNIQUE, name TEXT, email TEXT, user_id INTEGER,
    page TEXT, user_agent TEXT, ip_hash TEXT, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL,
    last_msg_at INTEGER NOT NULL, last_msg_preview TEXT, unread_admin INTEGER NOT NULL DEFAULT 0,
    unread_visitor INTEGER NOT NULL DEFAULT 0, closed INTEGER NOT NULL DEFAULT 0
  )`);
  db.prepare('INSERT INTO chat_conversations (visitor_id, name, email, page, user_agent, first_seen, last_seen, last_msg_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run('aa'.repeat(16), 'Luis', 'luis@example.com', '/precios', UA_CHROME, 1, 2, 2);
  CHAT.migrate(db);
  CHAT.migrate(db);
  const v = CHAT.getVisitor(db, 'aa'.repeat(16));
  assert.ok(v);
  assert.equal(v.display_name, 'Luis');
  assert.equal(v.email, 'luis@example.com');
  const d = CHAT.details(db, 'aa'.repeat(16));
  assert.equal(d.displayName, 'Luis');
  assert.equal(d.browserOs, 'Chrome 156, Windows');
  assert.equal(d.pageViews.length, 1);
  assert.equal(d.pageViews[0].path, '/precios');
});

test('editar visitante, asignar agente, notas, páginas vistas y calificación', async () => {
  const v = await anon();
  const V = 'e5'.repeat(16);
  const admin = await user('jefa-detalles@example.com');
  await admin.req('POST', '/api/admin/chat-settings', { name: 'Generador QR' });

  const sent = await v.req('POST', '/api/chat/message', { visitor: V, text: 'Hola, quiero un QR', name: 'Ana', email: 'ana@example.com', page: '/precios', title: 'Precios', host: 'www.qr-generador.com', url: 'https://www.qr-generador.com/precios' }, { headers: { 'user-agent': UA_CHROME, 'x-real-ip': '203.0.113.41' } });
  assert.equal(sent.status, 201, JSON.stringify(sent.data));
  const conv = (await admin.req('GET', '/api/admin/chat')).data.conversations.find((x) => x.visitorId === V);
  assert.ok(conv);

  let d = await admin.req('GET', '/api/admin/chat/' + conv.id + '/details');
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.equal(d.data.visitorId, V);
  assert.equal(d.data.shortId, '#e5e5');
  assert.equal(d.data.displayName, 'Ana');
  assert.equal(d.data.email, 'ana@example.com');
  assert.equal(d.data.assignedAgent, '');
  assert.equal(d.data.defaultAgent, 'Generador QR');
  assert.equal(d.data.browserOs, 'Chrome 156, Windows');
  assert.equal(d.data.rating, null);
  assert.ok(d.data.pageViews.length >= 1);
  assert.equal(d.data.pageViews[0].path, '/precios');

  const named = await admin.req('PATCH', '/api/admin/visitors/' + V, { name: 'Ana Pérez', email: 'ana.perez@example.com', phone: '81 1234 5678' });
  assert.equal(named.status, 200, JSON.stringify(named.data));
  assert.equal(named.data.displayName, 'Ana Pérez');
  assert.equal(named.data.email, 'ana.perez@example.com');
  assert.equal(named.data.phone, '81 1234 5678');
  assert.equal((await admin.req('PATCH', '/api/admin/visitors/' + V, { email: 'no-es-correo' })).status, 400);

  const assigned = await admin.req('PATCH', '/api/admin/visitors/' + V, { assignedAgent: 'Generador QR' });
  assert.equal(assigned.data.assignedAgent, 'Generador QR');
  const custom = await admin.req('PATCH', '/api/admin/visitors/' + V, { assignedAgent: 'Sofía' });
  assert.equal(custom.data.assignedAgent, 'Sofía');
  const unassigned = await admin.req('PATCH', '/api/admin/visitors/' + V, { assignedAgent: '' });
  assert.equal(unassigned.data.assignedAgent, '');

  const note = await admin.req('POST', '/api/admin/visitors/' + V + '/notes', { body: 'Pidió factura' });
  assert.equal(note.status, 201, JSON.stringify(note.data));
  assert.equal(note.data.note.body, 'Pidió factura');
  const edited = await admin.req('PATCH', '/api/admin/notes/' + note.data.note.id, { body: 'Pidió factura a nombre de Ana' });
  assert.equal(edited.status, 200);
  assert.equal(edited.data.note.body, 'Pidió factura a nombre de Ana');
  d = await admin.req('GET', '/api/admin/visitors/' + V);
  assert.equal(d.data.notes.length, 1);
  assert.equal((await admin.req('DELETE', '/api/admin/notes/' + note.data.note.id)).status, 200);
  d = await admin.req('GET', '/api/admin/visitors/' + V);
  assert.equal(d.data.notes.length, 0);

  const page = await v.req('POST', '/api/chat/page', { visitor: V, path: '/contacto', title: 'Contacto', host: 'www.qr-generador.com', url: 'https://www.qr-generador.com/contacto' }, { headers: { 'user-agent': UA_SAFARI } });
  assert.equal(page.status, 200);
  d = await admin.req('GET', '/api/admin/visitors/' + V);
  assert.equal(d.data.pageViews[0].path, '/contacto');
  assert.equal(d.data.pageViews[0].title, 'Contacto');
  assert.ok(d.data.pageViews.some((p) => p.path === '/precios'));

  assert.equal((await v.req('POST', '/api/chat/rating', { visitor: V, kind: 'stars', score: 9 })).status, 400);
  const rate = await v.req('POST', '/api/chat/rating', { visitor: V, kind: 'stars', score: 5, comment: 'Muy rápidos' });
  assert.equal(rate.status, 200, JSON.stringify(rate.data));
  d = await admin.req('GET', '/api/admin/chat/' + conv.id + '/details');
  assert.equal(d.data.rating.kind, 'stars');
  assert.equal(d.data.rating.score, 5);
  assert.equal(d.data.rating.comment, 'Muy rápidos');
  const poll = await v.req('GET', '/api/chat/messages?visitor=' + V);
  assert.equal(poll.data.rated, true);

  const thumbsV = 'f6'.repeat(16);
  assert.equal((await v.req('POST', '/api/chat/message', { visitor: thumbsV, text: 'otra' })).status, 201);
  assert.equal((await v.req('POST', '/api/chat/rating', { visitor: thumbsV, kind: 'thumbs', score: 1, comment: 'ok' })).status, 200);
  const td = await admin.req('GET', '/api/admin/visitors/' + thumbsV);
  assert.equal(td.data.rating.kind, 'thumbs');
  assert.equal(td.data.rating.score, 1);
});

test('las visitas del widget y las notas no son visibles sin administrador; el visitante no ve las notas', async () => {
  const a = await anon();
  const V = 'a7'.repeat(16);
  assert.equal((await beacon(a, { path: '/qr-wifi', vid: V, title: 'QR WiFi' })).status, 204);
  const admin = await user('jefa-detalles@example.com');
  const d = await admin.req('GET', '/api/admin/visitors/' + V);
  assert.equal(d.status, 200, JSON.stringify(d.data));
  assert.equal(d.data.conversationId, null);
  assert.ok(d.data.pageViews.some((p) => p.path === '/qr-wifi' && p.title === 'QR WiFi'));
  assert.equal(d.data.browserOs, 'Chrome 156, Windows');
  const listed = (await admin.req('GET', '/api/admin/visits')).data.visits.find((x) => x.visitorId === V);
  assert.ok(listed);

  const n = await user('normal-detalles@example.com');
  assert.equal((await n.req('GET', '/api/admin/visitors/' + V)).status, 404);
  assert.equal((await a.req('GET', '/api/admin/visitors/' + V)).status, 401);
  assert.equal((await a.req('POST', '/api/admin/visitors/' + V + '/notes', { body: 'secreto' })).status, 401);
  const pub = await a.req('GET', '/api/chat/messages?visitor=' + V);
  assert.equal(pub.status, 200);
  assert.equal(pub.data.notes, undefined);
  assert.ok(!JSON.stringify(pub.data).includes('secreto'));
});

