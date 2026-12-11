'use strict';
// Acortador de enlaces. Reutiliza la ruta /r/<código> de los QR dinámicos.
// - Tablas propias (links, link_clicks); los códigos nunca chocan con los de qr_codes.
// - Antiabuso: solo http/https, sin bucles hacia este dominio, sin acortadores encadenados ni phishing evidente,
//   y Google Safe Browsing solo si existe GOOGLE_SAFE_BROWSING_KEY.
const crypto = require('node:crypto');

const OWN_DOMAINS = ['qr-generador.com', 'generador-qr-production.up.railway.app'];

const SHORTENERS = ['bit.ly', 'bitly.com', 'tinyurl.com', 't.co', 'goo.gl', 'is.gd', 'v.gd', 'cutt.ly', 'rebrand.ly', 'ow.ly', 'buff.ly',
  'shorturl.at', 'tiny.cc', 'rb.gy', 't.ly', 'lnkd.in', 'bl.ink', 's.id', 'bit.do', 'adf.ly', 'ouo.io', 'clck.ru', 'shorte.st', 'zpr.io',
  'soo.gd', 'trib.al', 'dlvr.it', 'x.co', 'qrco.de', 'l.ead.me', 'shrtco.de', 'urlz.fr', 'tr.ee', 'cli.re', 'link.tl'];

// Marcas que suelen suplantarse: si aparecen en el dominio y el dominio no es el oficial, se bloquea.
const BRANDS_ALWAYS = {
  paypal: ['paypal.com', 'paypal.me'], bbva: ['bbva.mx', 'bbva.com', 'bbva.es'], banorte: ['banorte.com'],
  santander: ['santander.com.mx', 'santander.com'], banamex: ['banamex.com', 'citibanamex.com'], citibanamex: ['banamex.com', 'citibanamex.com'],
  hsbc: ['hsbc.com.mx', 'hsbc.com'], scotiabank: ['scotiabank.com.mx', 'scotiabank.com'], inbursa: ['inbursa.com'],
  bancoazteca: ['bancoazteca.com.mx'], mercadopago: ['mercadopago.com.mx', 'mercadopago.com', 'mercadolibre.com.mx'],
  appleid: ['apple.com'], icloud: ['icloud.com', 'apple.com'], binance: ['binance.com'], metamask: ['metamask.io'],
};
// Marcas que solo se bloquean si además hay palabras de "iniciar sesión / verificar" en la URL.
const BRANDS_WITH_CREDENTIAL_WORDS = {
  facebook: ['facebook.com', 'fb.com', 'fb.me'], instagram: ['instagram.com'], whatsapp: ['whatsapp.com', 'whatsapp.net', 'wa.me'],
  netflix: ['netflix.com'], amazon: ['amazon.com', 'amazon.com.mx', 'amazon.es', 'amzn.to', 'amzn.com'], microsoft: ['microsoft.com', 'live.com', 'office.com'],
  google: ['google.com', 'google.com.mx', 'googleusercontent.com', 'goo.gl', 'g.co'], telcel: ['telcel.com'], mercadolibre: ['mercadolibre.com.mx', 'mercadolibre.com'],
  tiktok: ['tiktok.com'], dhl: ['dhl.com'], fedex: ['fedex.com'], coinbase: ['coinbase.com'],
};
const CREDENTIAL_WORDS = /(log-?in|sign-?in|verif|secure|seguro|account|cuenta|update|actualiza|password|contrase|recover|recupera|unlock|desbloque|suspend|bloquead|validar|confirm)/;
const SCAM_WORDS = /(ganaste|you-?won|claim-?(your|reward)|airdrop|free-?robux|premio-?gratis|sorteo-?ganador|gift-?card-?free)/;
const SAT_GOB = /(^|[.-])(sat-?gob|satgob|sat-?mx|gob-?mx|imss-?gob|infonavit-?gob)/;

const RESERVED = new Set(['admin', 'api', 'login', 'registro', 'panel', 'cuenta', 'precios', 'terminos', 'privacidad', 'acortador', 'recuperar',
  'restablecer', 'r', 'www', 'app', 'static', 'qr', 'health', 'sitemap', 'robots', 'favicon', 'manifest', 'offline', 'null', 'undefined',
  'soporte', 'ayuda', 'support', 'help', 'pagos', 'pago', 'stripe', 'billing', 'checkout', 'webhook', 'webhooks', 'config', 'root', 'test',
  'about', 'contacto', 'contact', 'blog', 'mail', 'email', 'ftp', 'cdn', 'assets', 'img', 'css', 'js', 'vendor', 'well-known', 'sw', 'ops',
  'download', 'descargar', 'generador', 'generar', 'gratis', 'pro', 'premium', 'oficial', 'official', 'security', 'seguridad', 'staff',
  'esimgo', 'qrgenerador', 'qr-generador', 'www2', 'status', 'dashboard', 'home', 'index', 'new', 'nuevo', 'edit', 'delete', 'logout']);

function freeLimit() { const n = Number(process.env.LINK_FREE_LIMIT); return Number.isInteger(n) && n >= 0 ? n : 3; }
function proLimit() { const n = Number(process.env.LINK_PRO_LIMIT); return Number.isInteger(n) && n > 0 ? n : 10000; }
function anonIpLimit() { const n = Number(process.env.LINK_ANON_IP_LIMIT); return Number.isInteger(n) && n > 0 ? n : 6; }

const matchesDomain = (host, d) => host === d || host.endsWith('.' + d);

function isPrivateHost(h) {
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || h.endsWith('.lan') || h.endsWith('.home')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true; // cualquier IP literal
  if (h.includes(':') || /^\[/.test(h)) return true; // IPv6 literal
  if (/^0x[0-9a-f]+$/i.test(h) || /^\d+$/.test(h)) return true; // IP en hex/decimal
  return !h.includes('.');
}

// Devuelve { ok:true, url } o { ok:false, error, reason }.
function validateDestination(raw, ownHosts = []) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return { ok: false, error: 'Pega el enlace que quieres acortar.', reason: 'empty' };
  if (s.length > 2000) return { ok: false, error: 'El enlace es demasiado largo (máximo 2000 caracteres).', reason: 'long' };
  if (/[\u0000-\u0020\u007f]/.test(s)) return { ok: false, error: 'El enlace no puede tener espacios ni caracteres de control.', reason: 'chars' };
  if (/^(javascript|data|vbscript|file|blob|about|ftp|mailto|tel|sms):/i.test(s)) return { ok: false, error: 'Solo se permiten enlaces que empiecen con http:// o https://.', reason: 'protocol' };
  let u;
  try { u = new URL(s); } catch { return { ok: false, error: 'Escribe un enlace válido que empiece con https:// o http://', reason: 'invalid' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { ok: false, error: 'Solo se permiten enlaces que empiecen con http:// o https://.', reason: 'protocol' };
  if (u.username || u.password) return { ok: false, error: 'No se permiten enlaces con usuario y contraseña.', reason: 'credentials' };
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (isPrivateHost(host)) return { ok: false, error: 'Ese destino no es un sitio público de internet.', reason: 'private' };
  const own = [...OWN_DOMAINS, ...ownHosts].map((h) => String(h).toLowerCase().replace(/:\d+$/, '')).filter(Boolean);
  if (own.some((d) => matchesDomain(host, d))) return { ok: false, error: 'No se puede acortar un enlace de este mismo sitio.', reason: 'loop' };
  if (SHORTENERS.some((d) => matchesDomain(host, d))) return { ok: false, error: 'Ese enlace ya está acortado con otro servicio. Pega el enlace original.', reason: 'shortener' };
  const text = decodeURIComponentSafe(host + u.pathname + u.search).toLowerCase();
  for (const [brand, domains] of Object.entries(BRANDS_ALWAYS)) {
    if (host.includes(brand) && !domains.some((d) => matchesDomain(host, d))) return { ok: false, error: 'Este enlace parece suplantar a una marca o banco. No lo podemos acortar.', reason: 'phishing' };
  }
  if (SAT_GOB.test(host) && !host.endsWith('.gob.mx')) return { ok: false, error: 'Este enlace parece suplantar a una dependencia de gobierno. No lo podemos acortar.', reason: 'phishing' };
  if (CREDENTIAL_WORDS.test(text)) {
    for (const [brand, domains] of Object.entries(BRANDS_WITH_CREDENTIAL_WORDS)) {
      if (text.includes(brand) && !domains.some((d) => matchesDomain(host, d))) return { ok: false, error: 'Este enlace parece una página falsa de inicio de sesión. No lo podemos acortar.', reason: 'phishing' };
    }
  }
  if (SCAM_WORDS.test(text)) return { ok: false, error: 'Este enlace parece un fraude o sorteo falso. No lo podemos acortar.', reason: 'phishing' };
  return { ok: true, url: u.toString() };
}
function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch { return s; } }

function validateSlug(slug) {
  const s = String(slug == null ? '' : slug).trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(s)) return { ok: false, error: 'Usa solo letras minúsculas, números y guiones (a-z, 0-9, -).' };
  if (s.length < 3 || s.length > 40) return { ok: false, error: 'El nombre debe tener entre 3 y 40 caracteres.' };
  if (s.startsWith('-') || s.endsWith('-') || s.includes('--')) return { ok: false, error: 'No puede empezar ni terminar con guion, ni tener dos guiones seguidos.' };
  if (RESERVED.has(s)) return { ok: false, error: 'Ese nombre está reservado. Elige otro.' };
  return { ok: true, slug: s };
}

const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function newCode(len = 6) {
  let s = '';
  const b = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[b[i] % CODE_ALPHABET.length];
  return s;
}

// Google Safe Browsing (solo si hay llave). Si el servicio falla, no se bloquea.
async function safeBrowsingBlocked(url, fetchFn = fetch) {
  const key = process.env.GOOGLE_SAFE_BROWSING_KEY;
  if (!key) return false;
  try {
    const r = await fetchFn('https://safebrowsing.googleapis.com/v4/threatMatches:find?key=' + encodeURIComponent(key), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(3000),
      body: JSON.stringify({
        client: { clientId: 'generador-qr', clientVersion: '1.0' },
        threatInfo: { threatTypes: ['MALWARE', 'SOCIAL_ENGINEERING', 'UNWANTED_SOFTWARE', 'POTENTIALLY_HARMFUL_APPLICATION'], platformTypes: ['ANY_PLATFORM'], threatEntryTypes: ['URL'], threatEntries: [{ url }] },
      }),
    });
    const j = await r.json();
    return !!(j && Array.isArray(j.matches) && j.matches.length);
  } catch { return false; }
}

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      anon_id TEXT,
      ip_hash TEXT,
      code TEXT NOT NULL UNIQUE,
      destination TEXT NOT NULL,
      custom INTEGER NOT NULL DEFAULT 0,
      disabled INTEGER NOT NULL DEFAULT 0,
      disabled_reason TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_links_user ON links(user_id);
    CREATE INDEX IF NOT EXISTS idx_links_anon ON links(anon_id);
    CREATE INDEX IF NOT EXISTS idx_links_ip ON links(ip_hash, created_at);
    CREATE TABLE IF NOT EXISTS link_clicks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      link_id INTEGER NOT NULL REFERENCES links(id) ON DELETE CASCADE,
      ts INTEGER NOT NULL,
      day TEXT NOT NULL,
      country TEXT,
      device TEXT,
      os TEXT,
      referrer TEXT,
      visitor_hash TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_clicks_link ON link_clicks(link_id, ts);
  `);
}

const ownerWhere = (o) => (o.userId ? ['user_id = ?', o.userId] : ['user_id IS NULL AND anon_id = ?', o.anonId || '-']);

function countOwned(db, o) {
  const [w, v] = ownerWhere(o);
  return db.prepare('SELECT COUNT(*) c FROM links WHERE ' + w).get(v).c;
}
function countAnonByIp(db, ipH) {
  return db.prepare('SELECT COUNT(*) c FROM links WHERE user_id IS NULL AND ip_hash = ? AND created_at >= ?').get(ipH, Date.now() - 30 * 864e5).c;
}
function codeTaken(db, code) {
  return !!db.prepare('SELECT 1 FROM links WHERE code = ?').get(code) || !!db.prepare('SELECT 1 FROM qr_codes WHERE code = ?').get(code);
}
function freshCode(db) {
  for (let i = 0; i < 12; i++) { const c = newCode(6); if (!codeTaken(db, c)) return c; }
  for (let i = 0; i < 12; i++) { const c = newCode(8); if (!codeTaken(db, c)) return c; }
  return null;
}
function insert(db, { userId, anonId, ipH, code, destination, custom }) {
  const now = Date.now();
  const r = db.prepare('INSERT INTO links (user_id, anon_id, ip_hash, code, destination, custom, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(userId || null, userId ? null : (anonId || null), ipH || null, code, destination, custom ? 1 : 0, now, now);
  return Number(r.lastInsertRowid);
}
function list(db, o) {
  const [w, v] = ownerWhere(o);
  return db.prepare('SELECT l.*, (SELECT COUNT(*) FROM link_clicks c WHERE c.link_id = l.id) AS clicks FROM links l WHERE ' + w.replace(/\b(user_id|anon_id)\b/g, 'l.$1') + ' ORDER BY l.created_at DESC, l.id DESC').all(v);
}
function getOwned(db, id, o) {
  const [w, v] = ownerWhere(o);
  return db.prepare('SELECT * FROM links WHERE id = ? AND ' + w).get(id, v);
}
// Al iniciar sesión o registrarse, los enlaces creados sin cuenta en este navegador pasan a la cuenta.
function carryOver(db, userId, anonId) {
  if (!anonId) return 0;
  return db.prepare('UPDATE links SET user_id = ?, anon_id = NULL WHERE user_id IS NULL AND anon_id = ?').run(userId, anonId).changes;
}

function countryFromHeaders(headers) {
  for (const h of ['cf-ipcountry', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-country-code']) {
    const v = String(headers[h] || '').trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(v) && v !== 'XX' && v !== 'T1') return v;
  }
  // Sin cabecera de país: se estima con la región del idioma del navegador (es-MX -> MX). Es aproximado.
  const m = /(?:^|,)\s*[a-z]{2,3}-([A-Za-z]{2})\b/.exec(String(headers['accept-language'] || ''));
  return m ? m[1].toUpperCase() : '';
}
function referrerHost(headers) {
  const r = String(headers.referer || headers.referrer || '');
  if (!r) return '';
  try { return new URL(r).hostname.toLowerCase().replace(/^www\./, '').slice(0, 80); } catch { return ''; }
}
function recordClick(db, linkId, { day, country, device, os, referrer, visitorHash }) {
  db.prepare('INSERT INTO link_clicks (link_id, ts, day, country, device, os, referrer, visitor_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(linkId, Date.now(), day, country || '', device || '', os || '', referrer || '', visitorHash || '');
}

function stats(db, linkId, { days, full, dayKey }) {
  const since = Date.now() - days * 864e5;
  const total = db.prepare('SELECT COUNT(*) c FROM link_clicks WHERE link_id = ?').get(linkId).c;
  const period = db.prepare('SELECT COUNT(*) c FROM link_clicks WHERE link_id = ? AND ts >= ?').get(linkId, since).c;
  const byDay = new Map(db.prepare('SELECT day, COUNT(*) c FROM link_clicks WHERE link_id = ? AND ts >= ? GROUP BY day').all(linkId, since).map((r) => [r.day, r.c]));
  const series = [];
  for (let i = days - 1; i >= 0; i--) { const d = dayKey(Date.now() - i * 864e5); series.push({ day: d, count: byDay.get(d) || 0 }); }
  const out = { total, period, days, series, full: !!full };
  if (full) {
    out.uniques = db.prepare('SELECT COUNT(DISTINCT visitor_hash) c FROM link_clicks WHERE link_id = ? AND ts >= ?').get(linkId, since).c;
    const top = (col, empty) => db.prepare(`SELECT COALESCE(NULLIF(${col}, ''), ?) AS name, COUNT(*) AS count FROM link_clicks WHERE link_id = ? AND ts >= ? GROUP BY 1 ORDER BY 2 DESC LIMIT 10`).all(empty, linkId, since);
    out.countries = top('country', 'Desconocido');
    out.devices = top('device', 'Desconocido');
    out.os = top('os', 'Desconocido');
    out.referrers = top('referrer', 'Directo');
  }
  return out;
}

function adminList(db, q) {
  const like = '%' + String(q || '').trim().toLowerCase().replace(/[%_]/g, '') + '%';
  return db.prepare(`SELECT l.id, l.code, l.destination, l.custom, l.disabled, l.disabled_reason, l.created_at, u.email,
      (SELECT COUNT(*) FROM link_clicks c WHERE c.link_id = l.id) AS clicks
    FROM links l LEFT JOIN users u ON u.id = l.user_id
    WHERE (? = '%%' OR lower(l.code) LIKE ? OR lower(l.destination) LIKE ? OR lower(COALESCE(u.email, '')) LIKE ?)
    ORDER BY l.created_at DESC, l.id DESC LIMIT 200`).all(like, like, like, like);
}

module.exports = {
  RESERVED, freeLimit, proLimit, anonIpLimit, validateDestination, validateSlug, newCode, safeBrowsingBlocked, migrate,
  countOwned, countAnonByIp, codeTaken, freshCode, insert, list, getOwned, carryOver, countryFromHeaders, referrerHost, recordClick, stats, adminList,
};
