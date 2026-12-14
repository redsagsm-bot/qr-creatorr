'use strict';
// Chat en vivo propio (sin servicios de terceros). Los visitantes escriben desde el widget (/js/chat.js)
// y el administrador responde desde /admin. Todo se guarda en la misma base SQLite (volumen persistente).
const MAX_LEN = 1000;
const ADMIN_ONLINE_MS = 3 * 60e3; // el panel de admin consulta cada pocos segundos mientras está abierto
const MAX_MESSAGES_PER_CONV = 300;

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS chat_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      visitor_id TEXT NOT NULL UNIQUE,
      name TEXT,
      email TEXT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      page TEXT,
      user_agent TEXT,
      ip_hash TEXT,
      first_seen INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      last_msg_at INTEGER NOT NULL,
      last_msg_preview TEXT,
      unread_admin INTEGER NOT NULL DEFAULT 0,
      unread_visitor INTEGER NOT NULL DEFAULT 0,
      closed INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_chat_last ON chat_conversations(last_msg_at);
    CREATE TABLE IF NOT EXISTS chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conv_id INTEGER NOT NULL REFERENCES chat_conversations(id) ON DELETE CASCADE,
      sender TEXT NOT NULL CHECK (sender IN ('visitor','admin')),
      body TEXT NOT NULL,
      ts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_msgs ON chat_messages(conv_id, id);
  `);
  // WhatsApp del visitante (modo "deja tu mensaje" cuando el agente está desconectado).
  const cols = db.prepare('PRAGMA table_info(chat_conversations)').all().map((c) => c.name);
  if (!cols.includes('whatsapp')) db.exec('ALTER TABLE chat_conversations ADD COLUMN whatsapp TEXT');
}

function cleanWhatsapp(s) {
  const w = String(s == null ? '' : s).replace(/[^\d+\s()-]/g, '').trim().slice(0, 25);
  const digits = w.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? w.replace(/\s+/g, ' ') : '';
}

const validVisitor = (v) => typeof v === 'string' && /^[a-f0-9]{32}$/.test(v);
const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
function cleanName(s) { return clean(s, 60).replace(/\s+/g, ' '); }
function cleanEmail(s) {
  const e = clean(s, 120).toLowerCase();
  return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']{2,}$/.test(e) ? e : '';
}
function cleanPage(s) { const p = clean(s, 200); return p.startsWith('/') ? p : ''; }
function cleanText(s) { return String(s == null ? '' : s).replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim(); }

function getByVisitor(db, visitor) { return db.prepare('SELECT * FROM chat_conversations WHERE visitor_id = ?').get(visitor); }

function adminOnline(getSetting, db) {
  const seen = Number(getSetting(db, 'chat_admin_seen')) || 0;
  return Date.now() - seen < ADMIN_ONLINE_MS;
}

// Crea o actualiza la conversación de un visitante (datos de contacto, página y cuenta).
function touch(db, { visitor, name, email, whatsapp, page, ua, ipH, userId }) {
  const now = Date.now();
  let c = getByVisitor(db, visitor);
  if (!c) {
    const r = db.prepare('INSERT INTO chat_conversations (visitor_id, name, email, user_id, page, user_agent, ip_hash, first_seen, last_seen, last_msg_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(visitor, cleanName(name) || null, cleanEmail(email) || null, userId || null, cleanPage(page) || null, clean(ua, 200) || null, ipH || null, now, now, now);
    const id = Number(r.lastInsertRowid);
    if (cleanWhatsapp(whatsapp)) db.prepare('UPDATE chat_conversations SET whatsapp = ? WHERE id = ?').run(cleanWhatsapp(whatsapp), id);
    return db.prepare('SELECT * FROM chat_conversations WHERE id = ?').get(id);
  }
  db.prepare('UPDATE chat_conversations SET whatsapp = COALESCE(?, whatsapp), name = COALESCE(?, name), email = COALESCE(?, email), user_id = COALESCE(?, user_id), page = COALESCE(?, page), last_seen = ? WHERE id = ?')
    .run(cleanWhatsapp(whatsapp) || null, cleanName(name) || null, cleanEmail(email) || null, userId || null, cleanPage(page) || null, now, c.id);
  return db.prepare('SELECT * FROM chat_conversations WHERE id = ?').get(c.id);
}

function addMessage(db, conv, sender, body) {
  const now = Date.now();
  const r = db.prepare('INSERT INTO chat_messages (conv_id, sender, body, ts) VALUES (?, ?, ?, ?)').run(conv.id, sender, body, now);
  const preview = body.replace(/\s+/g, ' ').slice(0, 120);
  if (sender === 'visitor') db.prepare('UPDATE chat_conversations SET last_msg_at = ?, last_msg_preview = ?, unread_admin = unread_admin + 1, closed = 0, last_seen = ? WHERE id = ?').run(now, preview, now, conv.id);
  else db.prepare('UPDATE chat_conversations SET last_msg_at = ?, last_msg_preview = ?, unread_visitor = unread_visitor + 1 WHERE id = ?').run(now, preview, conv.id);
  return { id: Number(r.lastInsertRowid), sender, body, ts: now };
}
const countMessages = (db, convId) => db.prepare('SELECT COUNT(*) c FROM chat_messages WHERE conv_id = ?').get(convId).c;
function messages(db, convId, after = 0) {
  return db.prepare('SELECT id, sender, body, ts FROM chat_messages WHERE conv_id = ? AND id > ? ORDER BY id LIMIT 300').all(convId, Number(after) || 0);
}

function list(db) {
  const rows = db.prepare(`SELECT c.*, u.email AS account_email FROM chat_conversations c LEFT JOIN users u ON u.id = c.user_id ORDER BY c.last_msg_at DESC LIMIT 200`).all();
  const totalUnread = rows.reduce((n, r) => n + (r.unread_admin || 0), 0);
  const latest = db.prepare("SELECT COALESCE(MAX(id), 0) AS id FROM chat_messages WHERE sender = 'visitor'").get().id;
  return { conversations: rows.map(adminRow), totalUnread, latestVisitorMsgId: latest };
}
function adminRow(r) {
  return { id: r.id, name: r.name || '', email: r.email || '', whatsapp: r.whatsapp || '', accountEmail: r.account_email || '', page: r.page || '', userAgent: r.user_agent || '',
    firstSeen: r.first_seen, lastSeen: r.last_seen, lastMsgAt: r.last_msg_at, preview: r.last_msg_preview || '', unread: r.unread_admin || 0, closed: !!r.closed };
}
function getForAdmin(db, id) {
  return db.prepare('SELECT c.*, u.email AS account_email FROM chat_conversations c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = ?').get(id);
}

module.exports = { MAX_LEN, MAX_MESSAGES_PER_CONV, migrate, validVisitor, cleanWhatsapp, cleanName, cleanEmail, cleanPage, cleanText, getByVisitor, adminOnline, touch, addMessage, countMessages, messages, list, adminRow, getForAdmin };
