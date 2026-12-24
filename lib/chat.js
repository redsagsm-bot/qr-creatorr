'use strict';
// Chat en vivo propio (sin servicios de terceros). Los visitantes escriben desde el widget (/js/chat.js)
// y el administrador responde desde /admin. Todo se guarda en la misma base SQLite (volumen persistente).
const MAX_LEN = 1000;
const ADMIN_ONLINE_MS = 3 * 60e3; // el panel de admin consulta cada pocos segundos mientras está abierto
const MAX_MESSAGES_PER_CONV = 300;
const MAX_NOTE_LEN = 2000;
const MAX_PAGE_VIEWS = 200;
const PAGE_DEDUPE_MS = 30e3;

function tableCols(db, table) {
  try { return db.prepare('PRAGMA table_info(' + table + ')').all().map((c) => c.name); } catch { return []; }
}
function addCol(db, table, col, type) {
  const cols = tableCols(db, table);
  if (cols.length && !cols.includes(col)) db.exec('ALTER TABLE ' + table + ' ADD COLUMN ' + col + ' ' + type);
}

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
    CREATE TABLE IF NOT EXISTS chat_visitors (
      visitor_id TEXT PRIMARY KEY,
      display_name TEXT,
      email TEXT,
      phone TEXT,
      assigned_agent TEXT,
      user_agent TEXT,
      ip TEXT,
      city TEXT,
      region TEXT,
      cc TEXT,
      first_seen INTEGER NOT NULL,
      last_seen INTEGER NOT NULL,
      rating_kind TEXT,
      rating_score INTEGER,
      rating_comment TEXT,
      rating_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS chat_page_views (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      visitor_id TEXT NOT NULL,
      url TEXT,
      path TEXT,
      title TEXT,
      host TEXT,
      ts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_pages ON chat_page_views(visitor_id, ts DESC);
    CREATE TABLE IF NOT EXISTS chat_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      visitor_id TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_chat_notes ON chat_notes(visitor_id, id DESC);
  `);
  // WhatsApp del visitante (modo "deja tu mensaje" cuando el agente está desconectado).
  addCol(db, 'chat_conversations', 'whatsapp', 'TEXT');
  addCol(db, 'chat_conversations', 'assigned_agent', 'TEXT');
  addCol(db, 'chat_conversations', 'phone', 'TEXT');
  addCol(db, 'chat_conversations', 'rating_kind', 'TEXT');
  addCol(db, 'chat_conversations', 'rating_score', 'INTEGER');
  addCol(db, 'chat_conversations', 'rating_comment', 'TEXT');
  addCol(db, 'chat_conversations', 'rating_at', 'INTEGER');
  backfillVisitors(db);
}

function backfillVisitors(db) {
  const cols = tableCols(db, 'chat_conversations');
  if (!cols.length) return;
  const has = (c) => cols.includes(c);
  const rows = db.prepare('SELECT * FROM chat_conversations').all();
  const ins = db.prepare(`INSERT OR IGNORE INTO chat_visitors
    (visitor_id, display_name, email, phone, assigned_agent, user_agent, ip, city, region, cc, first_seen, last_seen, rating_kind, rating_score, rating_comment, rating_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const pages = db.prepare('SELECT COUNT(*) c FROM chat_page_views WHERE visitor_id = ?');
  for (const r of rows) {
    ins.run(
      r.visitor_id,
      r.name || null,
      r.email || null,
      (has('phone') && r.phone) || r.whatsapp || null,
      has('assigned_agent') ? (r.assigned_agent || null) : null,
      r.user_agent || null,
      has('ip') ? (r.ip || null) : null,
      has('city') ? (r.city || null) : null,
      has('region') ? (r.region || null) : null,
      has('cc') ? (r.cc || null) : null,
      r.first_seen,
      r.last_seen,
      has('rating_kind') ? (r.rating_kind || null) : null,
      has('rating_score') ? (r.rating_score || null) : null,
      has('rating_comment') ? (r.rating_comment || null) : null,
      has('rating_at') ? (r.rating_at || null) : null
    );
    if (r.page && pages.get(r.visitor_id).c === 0) {
      db.prepare('INSERT INTO chat_page_views (visitor_id, url, path, title, host, ts) VALUES (?, ?, ?, ?, ?, ?)')
        .run(r.visitor_id, r.page, r.page, null, null, r.last_seen || r.first_seen);
    }
  }
}

function cleanWhatsapp(s) {
  const w = String(s == null ? '' : s).replace(/[^\d+\s()-]/g, '').trim().slice(0, 25);
  const digits = w.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? w.replace(/\s+/g, ' ') : '';
}
function cleanPhone(s) {
  const w = String(s == null ? '' : s).replace(/[^\d+\s()-]/g, '').trim().slice(0, 25);
  const digits = w.replace(/\D/g, '');
  if (!digits) return '';
  return digits.length >= 7 && digits.length <= 15 ? w.replace(/\s+/g, ' ') : '';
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
function cleanAgent(s) { return clean(s, 40).replace(/\s+/g, ' '); }
function cleanTitle(s) { return clean(s, 160); }
function cleanHost(s) {
  const h = clean(s, 80).toLowerCase();
  return /^[a-z0-9.-]+$/.test(h) ? h : '';
}
function cleanUrl(s) {
  const u = clean(s, 400);
  if (!u) return '';
  if (u.startsWith('/')) return u.slice(0, 200);
  try {
    const x = new URL(u);
    if (x.protocol !== 'http:' && x.protocol !== 'https:') return '';
    return (x.origin + x.pathname + x.search).slice(0, 400);
  } catch { return ''; }
}
function shortId(visitor) {
  const v = String(visitor || '');
  return v ? '#' + v.slice(-4) : '#----';
}

function parseBrowserOs(ua) {
  const s = String(ua || '');
  let os = '';
  if (/android/i.test(s)) os = 'Android';
  else if (/iphone|ipad|ipod/i.test(s)) os = 'iOS';
  else if (/windows/i.test(s)) os = 'Windows';
  else if (/mac os x|macintosh/i.test(s)) os = 'macOS';
  else if (/cros/i.test(s)) os = 'Chrome OS';
  else if (/linux/i.test(s)) os = 'Linux';
  const pick = (re) => { const m = re.exec(s); return m ? String(m[1]).split('.')[0] : ''; };
  let browser = '';
  let version = '';
  if (/Edg(?:e|A|iOS)?\//i.test(s)) { browser = 'Edge'; version = pick(/Edg(?:e|A|iOS)?\/(\d+)/i); }
  else if (/OPR\/|Opera/i.test(s)) { browser = 'Opera'; version = pick(/(?:OPR|Opera)\/(\d+)/i); }
  else if (/SamsungBrowser\//i.test(s)) { browser = 'Samsung Internet'; version = pick(/SamsungBrowser\/(\d+)/i); }
  else if (/Firefox\/|FxiOS\//i.test(s)) { browser = 'Firefox'; version = pick(/(?:Firefox|FxiOS)\/(\d+)/i); }
  else if (/CriOS\//i.test(s)) { browser = 'Chrome'; version = pick(/CriOS\/(\d+)/i); }
  else if (/Chrome\//i.test(s) && !/Chromium/i.test(s)) { browser = 'Chrome'; version = pick(/Chrome\/(\d+)/i); }
  else if (/Version\/\d+.*Safari/i.test(s) || (/Safari\//i.test(s) && !/Chrome|Chromium|Android/i.test(s))) { browser = 'Safari'; version = pick(/Version\/(\d+)/i); }
  const name = browser ? (version ? browser + ' ' + version : browser) : '';
  const label = [name, os].filter(Boolean).join(', ');
  return { browser, version, os, label };
}

function getByVisitor(db, visitor) { return db.prepare('SELECT * FROM chat_conversations WHERE visitor_id = ?').get(visitor); }
function getVisitor(db, visitor) { return db.prepare('SELECT * FROM chat_visitors WHERE visitor_id = ?').get(visitor); }

function adminOnline(getSetting, db) {
  const seen = Number(getSetting(db, 'chat_admin_seen')) || 0;
  return Date.now() - seen < ADMIN_ONLINE_MS;
}

function upsertVisitor(db, visitor, patch = {}) {
  if (!validVisitor(visitor)) return null;
  const now = Date.now();
  let row = getVisitor(db, visitor);
  if (!row) {
    db.prepare(`INSERT INTO chat_visitors (visitor_id, display_name, email, phone, assigned_agent, user_agent, ip, city, region, cc, first_seen, last_seen)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(visitor, patch.displayName || null, patch.email || null, patch.phone || null, patch.assignedAgent || null,
        patch.ua || null, patch.ip || null, patch.city || null, patch.region || null, patch.cc || null, now, now);
    return getVisitor(db, visitor);
  }
  db.prepare(`UPDATE chat_visitors SET
      display_name = COALESCE(?, display_name),
      email = COALESCE(?, email),
      phone = COALESCE(?, phone),
      user_agent = COALESCE(?, user_agent),
      ip = COALESCE(?, ip),
      city = COALESCE(?, city),
      region = COALESCE(?, region),
      cc = COALESCE(?, cc),
      last_seen = ?
    WHERE visitor_id = ?`)
    .run(patch.displayName || null, patch.email || null, patch.phone || null, patch.ua || null, patch.ip || null,
      patch.city || null, patch.region || null, patch.cc || null, now, visitor);
  return getVisitor(db, visitor);
}

function syncVisitorFromConv(db, conv) {
  if (!conv || !validVisitor(conv.visitor_id)) return;
  upsertVisitor(db, conv.visitor_id, {
    displayName: conv.name || null,
    email: conv.email || null,
    phone: conv.phone || conv.whatsapp || null,
    ua: conv.user_agent || null,
    ip: conv.ip || null,
    city: conv.city || null,
    region: conv.region || null,
    cc: conv.cc || null,
  });
}

// Crea o actualiza la conversación de un visitante (datos de contacto, página y cuenta).
function touch(db, { visitor, name, email, whatsapp, page, ua, ipH, userId }) {
  const now = Date.now();
  let c = getByVisitor(db, visitor);
  const uaClean = clean(ua, 200) || null;
  if (!c) {
    const r = db.prepare('INSERT INTO chat_conversations (visitor_id, name, email, user_id, page, user_agent, ip_hash, first_seen, last_seen, last_msg_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(visitor, cleanName(name) || null, cleanEmail(email) || null, userId || null, cleanPage(page) || null, uaClean, ipH || null, now, now, now);
    const id = Number(r.lastInsertRowid);
    if (cleanWhatsapp(whatsapp)) db.prepare('UPDATE chat_conversations SET whatsapp = ? WHERE id = ?').run(cleanWhatsapp(whatsapp), id);
    c = db.prepare('SELECT * FROM chat_conversations WHERE id = ?').get(id);
    upsertVisitor(db, visitor, { displayName: c.name, email: c.email, phone: c.whatsapp, ua: uaClean });
    return c;
  }
  db.prepare('UPDATE chat_conversations SET whatsapp = COALESCE(?, whatsapp), name = COALESCE(?, name), email = COALESCE(?, email), user_id = COALESCE(?, user_id), page = COALESCE(?, page), user_agent = COALESCE(?, user_agent), last_seen = ? WHERE id = ?')
    .run(cleanWhatsapp(whatsapp) || null, cleanName(name) || null, cleanEmail(email) || null, userId || null, cleanPage(page) || null, uaClean, now, c.id);
  c = db.prepare('SELECT * FROM chat_conversations WHERE id = ?').get(c.id);
  upsertVisitor(db, visitor, { displayName: cleanName(name) || null, email: cleanEmail(email) || null, phone: cleanWhatsapp(whatsapp) || null, ua: uaClean });
  return c;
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
  return { id: r.id, visitorId: r.visitor_id || '', name: r.name || '', email: r.email || '', whatsapp: r.whatsapp || '', accountEmail: r.account_email || '', page: r.page || '', userAgent: r.user_agent || '',
    firstSeen: r.first_seen, lastSeen: r.last_seen, lastMsgAt: r.last_msg_at, preview: r.last_msg_preview || '', unread: r.unread_admin || 0, closed: !!r.closed };
}
function getForAdmin(db, id) {
  return db.prepare('SELECT c.*, u.email AS account_email FROM chat_conversations c LEFT JOIN users u ON u.id = c.user_id WHERE c.id = ?').get(id);
}

function recordPageView(db, { visitor, path, url, title, host, ua, ip, city, region, cc, dedupeMs }) {
  if (!validVisitor(visitor)) return false;
  const now = Date.now();
  const p = clean(path, 200);
  const h = cleanHost(host) || (p.indexOf('.') > 0 && p.indexOf('/') > 0 ? cleanHost(p.split('/')[0]) : '');
  const u = cleanUrl(url) || p;
  if (!p && !u) return false;
  upsertVisitor(db, visitor, { ua: clean(ua, 200) || null, ip: ip || null, city: city || null, region: region || null, cc: cc || null });
  const last = db.prepare('SELECT path, url, ts FROM chat_page_views WHERE visitor_id = ? ORDER BY id DESC LIMIT 1').get(visitor);
  const windowMs = Number.isFinite(Number(dedupeMs)) ? Math.max(0, Number(dedupeMs)) : PAGE_DEDUPE_MS;
  if (last && now - last.ts < windowMs && (last.path === p || last.url === u)) return false;
  db.prepare('INSERT INTO chat_page_views (visitor_id, url, path, title, host, ts) VALUES (?, ?, ?, ?, ?, ?)')
    .run(visitor, u || null, p || null, cleanTitle(title) || null, h || null, now);
  db.prepare(`DELETE FROM chat_page_views WHERE visitor_id = ? AND id NOT IN (
    SELECT id FROM chat_page_views WHERE visitor_id = ? ORDER BY id DESC LIMIT ?
  )`).run(visitor, visitor, MAX_PAGE_VIEWS);
  const conv = getByVisitor(db, visitor);
  if (conv && p && p.startsWith('/')) db.prepare('UPDATE chat_conversations SET page = COALESCE(?, page), last_seen = ? WHERE id = ?').run(cleanPage(p) || null, now, conv.id);
  return true;
}

function pageViews(db, visitor, limit = 100) {
  return db.prepare('SELECT id, url, path, title, host, ts FROM chat_page_views WHERE visitor_id = ? ORDER BY ts DESC, id DESC LIMIT ?')
    .all(visitor, Math.min(Number(limit) || 100, MAX_PAGE_VIEWS))
    .map((r) => ({ id: r.id, url: r.url || r.path || '', path: r.path || '', title: r.title || '', host: r.host || '', ts: r.ts }));
}

function notes(db, visitor) {
  return db.prepare('SELECT id, body, created_at, updated_at FROM chat_notes WHERE visitor_id = ? ORDER BY id DESC').all(visitor)
    .map((n) => ({ id: n.id, body: n.body, createdAt: n.created_at, updatedAt: n.updated_at }));
}
function addNote(db, visitor, body) {
  const text = cleanText(body).slice(0, MAX_NOTE_LEN);
  if (!validVisitor(visitor) || !text) return null;
  upsertVisitor(db, visitor, {});
  const now = Date.now();
  const r = db.prepare('INSERT INTO chat_notes (visitor_id, body, created_at, updated_at) VALUES (?, ?, ?, ?)').run(visitor, text, now, now);
  return { id: Number(r.lastInsertRowid), body: text, createdAt: now, updatedAt: now };
}
function getNote(db, id) { return db.prepare('SELECT * FROM chat_notes WHERE id = ?').get(id); }
function updateNote(db, id, body) {
  const text = cleanText(body).slice(0, MAX_NOTE_LEN);
  if (!text) return null;
  const now = Date.now();
  const r = db.prepare('UPDATE chat_notes SET body = ?, updated_at = ? WHERE id = ?').run(text, now, id);
  if (!r.changes) return null;
  const n = getNote(db, id);
  return { id: n.id, body: n.body, createdAt: n.created_at, updatedAt: n.updated_at };
}
function deleteNote(db, id) {
  return db.prepare('DELETE FROM chat_notes WHERE id = ?').run(id).changes > 0;
}

function saveRating(db, visitor, { kind, score, comment }) {
  if (!validVisitor(visitor)) return { error: 'Solicitud inválida.' };
  let k = kind === 'thumbs' ? 'thumbs' : 'stars';
  let n = Number(score);
  if (k === 'thumbs') {
    if (n !== 0 && n !== 1) return { error: 'Calificación inválida.' };
  } else if (!(n >= 1 && n <= 5 && Number.isInteger(n))) return { error: 'Calificación inválida.' };
  const cmt = cleanText(comment).slice(0, 300);
  upsertVisitor(db, visitor, {});
  const now = Date.now();
  db.prepare('UPDATE chat_visitors SET rating_kind = ?, rating_score = ?, rating_comment = ?, rating_at = ? WHERE visitor_id = ?').run(k, n, cmt || null, now, visitor);
  const conv = getByVisitor(db, visitor);
  if (conv) db.prepare('UPDATE chat_conversations SET rating_kind = ?, rating_score = ?, rating_comment = ?, rating_at = ? WHERE id = ?').run(k, n, cmt || null, now, conv.id);
  return { ok: true, rating: { kind: k, score: n, comment: cmt, at: now } };
}

function ratingOf(row) {
  if (!row || row.rating_at == null || row.rating_score == null) return null;
  return { kind: row.rating_kind || 'stars', score: row.rating_score, comment: row.rating_comment || '', at: row.rating_at };
}

function updateVisitorAdmin(db, visitor, b) {
  if (!validVisitor(visitor)) return { error: 'Visitante inválido.' };
  let v = getVisitor(db, visitor);
  const conv = getByVisitor(db, visitor);
  if (!v && conv) { syncVisitorFromConv(db, conv); v = getVisitor(db, visitor); }
  if (!v) upsertVisitor(db, visitor, {});
  if (b.name !== undefined) {
    const n = cleanName(b.name);
    db.prepare('UPDATE chat_visitors SET display_name = ? WHERE visitor_id = ?').run(n || null, visitor);
    if (conv) db.prepare('UPDATE chat_conversations SET name = ? WHERE id = ?').run(n || null, conv.id);
  }
  if (b.email !== undefined) {
    const raw = String(b.email == null ? '' : b.email).trim();
    if (raw && !cleanEmail(raw)) return { error: 'Escribe un correo válido.' };
    const e = raw ? cleanEmail(raw) : null;
    db.prepare('UPDATE chat_visitors SET email = ? WHERE visitor_id = ?').run(e, visitor);
    if (conv) db.prepare('UPDATE chat_conversations SET email = ? WHERE id = ?').run(e, conv.id);
  }
  if (b.phone !== undefined) {
    const raw = String(b.phone == null ? '' : b.phone).trim();
    if (raw && !cleanPhone(raw)) return { error: 'Escribe un teléfono válido.' };
    const p = raw ? cleanPhone(raw) : null;
    db.prepare('UPDATE chat_visitors SET phone = ? WHERE visitor_id = ?').run(p, visitor);
    if (conv) db.prepare('UPDATE chat_conversations SET phone = ? WHERE id = ?').run(p, conv.id);
  }
  if (b.assignedAgent !== undefined) {
    const a = b.assignedAgent == null || b.assignedAgent === '' ? null : cleanAgent(b.assignedAgent);
    if (b.assignedAgent && !a) return { error: 'Escribe un nombre de agente.' };
    db.prepare('UPDATE chat_visitors SET assigned_agent = ? WHERE visitor_id = ?').run(a, visitor);
    if (conv) db.prepare('UPDATE chat_conversations SET assigned_agent = ? WHERE id = ?').run(a, conv.id);
  }
  return { ok: true };
}

function details(db, visitor, geoPlace) {
  if (!validVisitor(visitor)) return null;
  let v = getVisitor(db, visitor);
  const conv = getByVisitor(db, visitor);
  if (!v && conv) { syncVisitorFromConv(db, conv); v = getVisitor(db, visitor); }
  if (!v && !conv) return null;
  if (!v) v = getVisitor(db, visitor);
  const ua = (v && v.user_agent) || (conv && conv.user_agent) || '';
  const parsed = parseBrowserOs(ua);
  const ip = (v && v.ip) || (conv && conv.ip) || '';
  const city = (v && v.city) || (conv && conv.city) || '';
  const region = (v && v.region) || (conv && conv.region) || '';
  const cc = (v && v.cc) || (conv && conv.cc) || '';
  const name = (v && v.display_name) || (conv && conv.name) || '';
  const email = (v && v.email) || (conv && conv.email) || '';
  const phone = (v && v.phone) || (conv && (conv.phone || conv.whatsapp)) || '';
  const assigned = (v && v.assigned_agent) || (conv && conv.assigned_agent) || '';
  const rating = ratingOf(v) || ratingOf(conv);
  return {
    visitorId: visitor,
    shortId: shortId(visitor),
    conversationId: conv ? conv.id : null,
    displayName: name,
    email,
    phone,
    whatsapp: (conv && conv.whatsapp) || '',
    assignedAgent: assigned,
    userAgent: ua,
    browserOs: parsed.label,
    browser: parsed.browser,
    os: parsed.os,
    ip,
    city, region, cc,
    place: geoPlace || '',
    firstSeen: (v && v.first_seen) || (conv && conv.first_seen) || null,
    lastSeen: (v && v.last_seen) || (conv && conv.last_seen) || null,
    rating,
    pageViews: pageViews(db, visitor),
    notes: notes(db, visitor),
  };
}

function visitorIdForConv(db, convId) {
  const c = db.prepare('SELECT visitor_id FROM chat_conversations WHERE id = ?').get(convId);
  return c ? c.visitor_id : '';
}

module.exports = {
  MAX_LEN, MAX_MESSAGES_PER_CONV, MAX_NOTE_LEN, migrate, backfillVisitors, validVisitor, cleanWhatsapp, cleanPhone, cleanName, cleanEmail, cleanPage, cleanText, cleanAgent,
  parseBrowserOs, shortId, getByVisitor, getVisitor, adminOnline, touch, upsertVisitor, addMessage, countMessages, messages, list, adminRow, getForAdmin,
  recordPageView, pageViews, notes, addNote, getNote, updateNote, deleteNote, saveRating, ratingOf, updateVisitorAdmin, details, visitorIdForConv, syncVisitorFromConv,
};
