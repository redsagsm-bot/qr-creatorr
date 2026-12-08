'use strict';
// Límite de códigos QR gratis: visitantes anónimos y cuentas gratuitas (FREE_QR_LIMIT, por defecto 2).
// Un "código" es un QR distinto que se descargó (PNG/SVG) o se copió. La vista previa no cuenta.
// El navegador manda una huella (SHA-256 del contenido y diseño, sin tamaño ni formato) y nunca el contenido:
// así bajar el mismo QR en PNG y en SVG cuenta como un solo código.
const crypto = require('node:crypto');
const A = require('./auth');

const ANON_COOKIE = 'qr_anon';
const IP_WINDOW_MS = 30 * 864e5; // la IP solo cuenta los últimos 30 días (redes compartidas)
const COOKIE_MAX_AGE = 400 * 86400; // máximo que aceptan los navegadores

function freeLimit() {
  const raw = String(process.env.FREE_QR_LIMIT === undefined ? '' : process.env.FREE_QR_LIMIT).trim();
  if (raw === '') return 2;
  const n = Number(raw);
  if (!Number.isInteger(n)) return 2;
  return n < 0 ? Infinity : n; // -1 = sin límite
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS free_usage (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fp TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      anon_id TEXT,
      ip_hash TEXT,
      ts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_free_user ON free_usage(user_id);
    CREATE INDEX IF NOT EXISTS idx_free_anon ON free_usage(anon_id);
    CREATE INDEX IF NOT EXISTS idx_free_ip ON free_usage(ip_hash, ts);
  `);
}

function hmac(secret, label, value) {
  return crypto.createHmac('sha256', secret).update(label + ':' + value).digest('hex').slice(0, 32);
}

// IPv6: usamos el prefijo /64 para que las direcciones temporales de un mismo dispositivo cuenten igual.
function ipKey(ip) {
  let s = String(ip || 'unknown').trim().toLowerCase();
  const m4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (m4) return m4[1];
  if (s.includes(':')) {
    const [head, tail] = s.split('::');
    const h = head ? head.split(':') : [];
    const t = tail !== undefined && tail ? tail.split(':') : [];
    const fill = tail === undefined ? [] : new Array(Math.max(0, 8 - h.length - t.length)).fill('0');
    const full = h.concat(fill, t).map((g) => g.padStart(4, '0'));
    s = full.slice(0, 4).join(':');
  }
  return s;
}
function ipHash(secret, ip) { return hmac(secret, 'free-ip', ipKey(ip)); }
function fpHash(secret, fp) { return hmac(secret, 'free-fp', fp); }

function validFp(fp) { return typeof fp === 'string' && /^[0-9a-f]{64}$/.test(fp); }

// Cookie firmada y de larga duración que identifica al navegador anónimo.
function newAnonCookie(secret) {
  const id = crypto.randomBytes(16).toString('hex');
  return id + '.' + hmac(secret, 'free-anon', id);
}
function readAnonId(secret, req) {
  const v = A.parseCookies(req)[ANON_COOKIE];
  if (!v || typeof v !== 'string') return null;
  const [id, sig] = v.split('.');
  if (!/^[0-9a-f]{32}$/.test(id || '') || !sig) return null;
  const good = hmac(secret, 'free-anon', id);
  if (sig.length !== good.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good))) return null;
  return id;
}
function anonCookieHeader(value, secure) {
  return A.cookie(ANON_COOKIE, value, { maxAge: COOKIE_MAX_AGE, secure });
}

function unlimitedFor(user, isAdmin) {
  return freeLimit() === Infinity || (!!user && (A.isPro(user) || !!isAdmin));
}

// Huellas ya contadas para este visitante o cuenta.
function usedSet(db, { userId, anonId, ipH }) {
  if (userId) {
    return { set: new Set(db.prepare('SELECT DISTINCT fp FROM free_usage WHERE user_id = ?').all(userId).map((r) => r.fp)), used: null };
  }
  const byAnon = new Set(anonId ? db.prepare('SELECT DISTINCT fp FROM free_usage WHERE anon_id = ?').all(anonId).map((r) => r.fp) : []);
  const byIp = new Set(ipH ? db.prepare('SELECT DISTINCT fp FROM free_usage WHERE ip_hash = ? AND ts >= ?').all(ipH, Date.now() - IP_WINDOW_MS).map((r) => r.fp) : []);
  return { set: new Set([...byAnon, ...byIp]), used: Math.max(byAnon.size, byIp.size) };
}

function status(db, ctx) {
  const limit = freeLimit();
  if (ctx.unlimited) return { unlimited: true, limit: null, used: 0, remaining: null, loggedIn: !!ctx.userId };
  const u = usedSet(db, ctx);
  const used = u.used === null ? u.set.size : u.used;
  return { unlimited: false, limit, used, remaining: Math.max(0, limit - used), loggedIn: !!ctx.userId };
}

// Autoriza (y registra) la descarga de un código. Repetir el mismo QR no gasta otro código.
function authorize(db, secret, ctx, fp) {
  const limit = freeLimit();
  if (ctx.unlimited) return { ok: true, unlimited: true, limit: null, used: 0, remaining: null, loggedIn: !!ctx.userId };
  const f = fpHash(secret, fp);
  const u = usedSet(db, ctx);
  const used = u.used === null ? u.set.size : u.used;
  if (u.set.has(f)) return { ok: true, counted: false, unlimited: false, limit, used, remaining: Math.max(0, limit - used), loggedIn: !!ctx.userId };
  if (used >= limit) return { ok: false, unlimited: false, limit, used, remaining: 0, loggedIn: !!ctx.userId };
  db.prepare('INSERT INTO free_usage (fp, user_id, anon_id, ip_hash, ts) VALUES (?, ?, ?, ?, ?)').run(f, ctx.userId || null, ctx.anonId || null, ctx.ipH || null, Date.now());
  return { ok: true, counted: true, unlimited: false, limit, used: used + 1, remaining: Math.max(0, limit - used - 1), loggedIn: !!ctx.userId };
}

// Al registrarse o iniciar sesión, el uso del navegador (misma cookie) o de la red (misma IP) se copia a la cuenta.
// Se copia en lugar de mover: otra cuenta nueva desde el mismo navegador o IP hereda el mismo uso.
function carryOver(db, userId, { anonId, ipH }) {
  const conds = [];
  const args = [];
  if (anonId) { conds.push('anon_id = ?'); args.push(anonId); }
  if (ipH) { conds.push('(ip_hash = ? AND ts >= ?)'); args.push(ipH, Date.now() - IP_WINDOW_MS); }
  if (!conds.length) return 0;
  const rows = db.prepare('SELECT fp, MIN(ts) AS ts FROM free_usage WHERE (' + conds.join(' OR ') + ') GROUP BY fp').all(...args);
  const owned = new Set(db.prepare('SELECT DISTINCT fp FROM free_usage WHERE user_id = ?').all(userId).map((r) => r.fp));
  const ins = db.prepare('INSERT INTO free_usage (fp, user_id, anon_id, ip_hash, ts) VALUES (?, ?, ?, ?, ?)');
  let n = 0;
  for (const r of rows) {
    if (owned.has(r.fp)) continue;
    ins.run(r.fp, userId, anonId || null, ipH || null, r.ts);
    n++;
  }
  return n;
}

function userUsed(db, userId) {
  return db.prepare('SELECT COUNT(DISTINCT fp) c FROM free_usage WHERE user_id = ?').get(userId).c;
}

module.exports = { ANON_COOKIE, freeLimit, migrate, ipHash, fpHash, validFp, newAnonCookie, readAnonId, anonCookieHeader, unlimitedFor, status, authorize, carryOver, userUsed };
