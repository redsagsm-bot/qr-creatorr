'use strict';
// Cuentas: contraseñas con scrypt, sesiones en cookie httpOnly, CSRF firmado y límite de intentos.
const crypto = require('node:crypto');

const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SESSION_DAYS = 30;
const SESSION_COOKIE = 'qr_sesion';
const CSRF_COOKIE = 'qr_csrf';

function hashPassword(p) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${crypto.scryptSync(String(p), salt, 64, SCRYPT).toString('hex')}`;
}
function verifyPassword(p, stored) {
  const [alg, s, h] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !s || !h) return false;
  const kb = Buffer.from(h, 'hex');
  const calc = crypto.scryptSync(String(p), Buffer.from(s, 'hex'), kb.length, SCRYPT);
  return kb.length === calc.length && crypto.timingSafeEqual(calc, kb);
}
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));

function randomToken(bytes = 32) { return crypto.randomBytes(bytes).toString('base64url'); }
function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function hmac(secret, s) { return crypto.createHmac('sha256', secret).update(String(s)).digest('base64url'); }

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* cookie mal formada */ }
  }
  return out;
}
function isSecure(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return proto === 'https' || !!process.env.RAILWAY_PUBLIC_DOMAIN;
}
function cookie(name, value, { maxAge, httpOnly = true, secure = true } = {}) {
  let c = `${name}=${encodeURIComponent(value)}; Path=/; SameSite=Lax`;
  if (httpOnly) c += '; HttpOnly';
  if (secure) c += '; Secure';
  if (maxAge !== undefined) c += `; Max-Age=${maxAge}`;
  return c;
}

// Token CSRF = aleatorio + firma HMAC con el secreto de la app (patrón "signed double submit").
function newCsrf(secret) {
  const r = randomToken(24);
  return r + '.' + hmac(secret, 'csrf:' + r);
}
function csrfValid(secret, token) {
  const [r, sig] = String(token || '').split('.');
  if (!r || !sig) return false;
  const exp = hmac(secret, 'csrf:' + r);
  const a = Buffer.from(sig), b = Buffer.from(exp);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Límite de intentos por clave (IP o correo) en memoria.
function createRateLimiter({ limit, windowMs }) {
  const hits = new Map();
  function prune(now) {
    for (const [k, arr] of hits) {
      const keep = arr.filter((t) => now - t < windowMs);
      if (keep.length) hits.set(k, keep); else hits.delete(k);
    }
  }
  return {
    check(key) {
      const now = Date.now();
      if (hits.size > 5000) prune(now);
      const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
      return arr.length < limit;
    },
    hit(key) {
      const now = Date.now();
      const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
      arr.push(now);
      hits.set(key, arr);
    },
    reset(key) { hits.delete(key); },
  };
}

function clientIp(req) {
  // Railway agrega la IP real del cliente en X-Real-IP; si no, usamos el primer X-Forwarded-For.
  const real = req.headers['x-real-ip'];
  if (real) return String(real).trim();
  const xf = req.headers['x-forwarded-for'];
  if (xf) return String(xf).split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function normalizeEmail(e) {
  const s = String(e || '').trim().toLowerCase();
  if (s.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) return null;
  return s;
}
function passwordProblem(p) {
  const s = String(p || '');
  if (s.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (s.length > 200) return 'La contraseña es demasiado larga.';
  return null;
}

function createSession(db, userId) {
  const token = randomToken(32);
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(sha256(token), userId, now, now + SESSION_DAYS * 864e5);
  return token;
}
function sessionUser(db, req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token || token.length > 100) return null;
  const row = db.prepare(`SELECT u.*, s.expires_at AS sess_exp FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`).get(sha256(token));
  if (!row) return null;
  if (row.sess_exp < Date.now()) { db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token)); return null; }
  return row;
}
function destroySession(db, req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
}

const PRO_STATUSES = new Set(['active', 'trialing']);
function isPro(user) {
  if (!user) return false;
  if (user.manual_pro) return true;
  if (!PRO_STATUSES.has(user.sub_status)) return false;
  // Margen de 1 día por si el webhook de renovación llega tarde.
  if (user.sub_period_end && user.sub_period_end * 1000 + 864e5 < Date.now()) return false;
  return true;
}

module.exports = {
  hashPassword, verifyPassword, DUMMY_HASH, randomToken, sha256, hmac,
  parseCookies, isSecure, cookie, newCsrf, csrfValid, createRateLimiter, clientIp,
  normalizeEmail, passwordProblem, createSession, sessionUser, destroySession, isPro,
  SESSION_COOKIE, CSRF_COOKIE, SESSION_DAYS,
};
