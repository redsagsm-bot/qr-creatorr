'use strict';
// Estadísticas de escaneos respetuosas con la privacidad:
// - nunca guardamos la IP; solo un hash HMAC diario (para contar visitantes únicos aproximados)
// - país/ciudad vía ipwho.is (la IP se consulta y se descarta)
const crypto = require('node:crypto');

function dayKey(ts = Date.now()) {
  // Día en hora de Ciudad de México (UTC-6).
  return new Date(ts - 6 * 3600e3).toISOString().slice(0, 10);
}

function visitorHash(secret, ip, ua, day) {
  return crypto.createHmac('sha256', secret).update(`${day}|${ip}|${ua}`).digest('hex').slice(0, 24);
}

function parseUA(ua) {
  const s = String(ua || '');
  let os = 'Otro';
  if (/android/i.test(s)) os = 'Android';
  else if (/iphone|ipad|ipod/i.test(s)) os = 'iOS';
  else if (/windows/i.test(s)) os = 'Windows';
  else if (/mac os x|macintosh/i.test(s)) os = 'macOS';
  else if (/linux|cros/i.test(s)) os = 'Linux';
  let device = 'Escritorio';
  if (/ipad|tablet/i.test(s) || (/android/i.test(s) && !/mobile/i.test(s))) device = 'Tableta';
  else if (/mobile|iphone|ipod|android/i.test(s)) device = 'Celular';
  const bot = /bot|crawler|spider|preview|facebookexternalhit|whatsapp|telegram|curl|wget|python-requests/i.test(s);
  return { os, device, bot };
}

function isPublicIp(ip) {
  const s = String(ip || '').replace(/^::ffff:/, '');
  if (!s || s === 'unknown') return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(s)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(s)) return false;
  if (/^(::1|fc|fd|fe80)/i.test(s)) return false;
  return /^[\da-f.:]+$/i.test(s);
}

const geoCache = new Map();
async function lookupGeo(ip) {
  if (process.env.GEO_LOOKUP === '0' || !isPublicIp(ip)) return { country: null, city: null };
  if (geoCache.has(ip)) return geoCache.get(ip);
  let out = { country: null, city: null };
  try {
    const base = process.env.GEO_API_BASE || 'https://ipwho.is';
    const r = await fetch(`${base}/${encodeURIComponent(ip)}?fields=success,country,city`, { signal: AbortSignal.timeout(4000) });
    const j = await r.json();
    if (j && j.success !== false) out = { country: j.country || null, city: j.city || null };
  } catch { /* sin geo */ }
  if (geoCache.size > 2000) geoCache.clear();
  geoCache.set(ip, out);
  return out;
}

module.exports = { dayKey, visitorHash, parseUA, isPublicIp, lookupGeo };
