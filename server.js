'use strict';
// Generador de códigos QR: sitio estático + cuentas, panel, QR dinámicos con estadísticas y suscripción Pro (Stripe).
// Sin dependencias npm: node:http, node:sqlite, fetch global.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');

const PUBLIC_DIR = path.join(__dirname, 'public');
require('./lib/binary-assets').writeBinaryAssets(__dirname);

const { openDb, appSecret, getSetting, setSetting } = require('./lib/db');
const A = require('./lib/auth');
const { createStripeClient, verifyWebhook, keyLooksValid } = require('./lib/stripe');
const billing = require('./lib/billing');
const AN = require('./lib/analytics');
const { sendMail, mailConfigured, redactSecrets } = require('./lib/mail');
const ADM = require('./lib/admin');
const FREE = require('./lib/free');
const SEO = require('./lib/seo');
const LK = require('./lib/links');
const CHAT = require('./lib/chat');
const CHATSET = require('./lib/chatsettings');
const PUSH = require('./lib/push');
const GEO = require('./lib/geo');
const REDSA = require('./lib/redsa-proxy');
const BOT = require('./lib/botfilter');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

// En pruebas usamos una base temporal aislada.
if (process.env.NODE_TEST_CONTEXT && !process.env.DATA_DIR) process.env.DATA_DIR = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'qr-test-'));
const db = openDb();
const SECRET = appSecret(db);
// Notificaciones push al celular del administrador (VAPID en la base si no hay variables de entorno).
const NOTIF = PUSH.createNotifier({ db, getSetting, setSetting, subject: (() => { const u = String(process.env.PUBLIC_URL || ''); return /^https:\/\//.test(u) ? u : 'mailto:admin@qr-generador.com'; })() });
FREE.migrate(db);
LK.migrate(db);
CHAT.migrate(db);
PUSH.migrate(db);
CHAT.backfillVisitors(db);
const stripe = keyLooksValid(process.env.STRIPE_SECRET_KEY) ? createStripeClient({ secretKey: process.env.STRIPE_SECRET_KEY, baseUrl: process.env.STRIPE_API_BASE || undefined }) : null;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
};

function baseUrl(req) {
  const p = billing.publicUrl();
  if (p) return p;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  return proto + '://' + host;
}

function stripeConfigured() { return !!stripe; }

const CSP = [
  "default-src 'self'",
  // Google AdSense (etiqueta en index.html, commit 3d3e22d): dominios según la guía de CSP de Google.
  "script-src 'self' https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.google.com https://*.googleadservices.com https://*.doubleclick.net https://*.gstatic.com https://adservice.google.com https://*.adtrafficquality.google https://fundingchoicesmessages.google.com",
  // 'unsafe-inline' solo en estilos (AdSense y algunos atributos style="" de las páginas). Los scripts en línea siguen prohibidos.
  "style-src 'self' 'unsafe-inline' https://*.googlesyndication.com https://fonts.googleapis.com",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://pagead2.googlesyndication.com https://*.googlesyndication.com https://*.google.com https://*.googleadservices.com https://*.doubleclick.net https://*.gstatic.com https://adservice.google.com https://*.adtrafficquality.google https://fundingchoicesmessages.google.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "media-src 'self' data:",
  "frame-src https://googleads.g.doubleclick.net https://tpc.googlesyndication.com https://*.google.com https://*.doubleclick.net https://*.googlesyndication.com https://*.adtrafficquality.google",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

function securityHeaders(res, { redirect = false } = {}) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // Solo scripts propios y de AdSense. El chat en vivo es propio (/js/chat.js). Los pagos ocurren en la página de Stripe (redirección).
  res.setHeader('Content-Security-Policy', CSP);
}

const COMPRESSIBLE = /^(text\/|application\/(json|javascript|xml|manifest\+json)|image\/svg\+xml)/;
function send(res, status, body, type, extra = {}) {
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const headers = { 'Content-Type': type, ...extra };
  // gzip para texto (HTML, JS, CSS, JSON, SVG): páginas más ligeras y rápidas en celular.
  const ae = String((res.req && res.req.headers['accept-encoding']) || '');
  if (buf.length > 1024 && COMPRESSIBLE.test(type) && /\bgzip\b/i.test(ae) && !res.getHeader('Content-Encoding')) {
    buf = zlib.gzipSync(buf, { level: 6 });
    headers['Content-Encoding'] = 'gzip';
  }
  if (COMPRESSIBLE.test(type)) headers.Vary = 'Accept-Encoding';
  headers['Content-Length'] = buf.length;
  res.writeHead(status, headers);
  res.end(buf);
}
function json(res, status, obj, extra = {}) {
  send(res, status, JSON.stringify(obj), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store', ...extra });
}
function redirect(res, location, status = 303, extra = {}) {
  res.writeHead(status, { Location: location, 'Cache-Control': 'no-store', ...extra });
  res.end();
}

function serveFile(res, rel, status = 200) {
  const file = path.join(PUBLIC_DIR, rel);
  if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, 'No encontrado', 'text/plain; charset=utf-8');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'No encontrado', 'text/plain; charset=utf-8');
    const ext = path.extname(file).toLowerCase();
    const cache = /\.(css|js|svg|png|ico)$/.test(ext) ? 'public, max-age=3600' : status === 200 ? 'public, max-age=300' : 'no-store';
    send(res, status, data, TYPES[ext] || 'application/octet-stream', { 'Cache-Control': cache });
  });
}

const PAGES = {
  '/precios': 'precios.html',
  '/registro': 'registro.html',
  '/login': 'login.html',
  '/panel': 'panel.html',
  '/cuenta': 'cuenta.html',
  '/terminos': 'terminos.html',
  '/privacidad': 'privacidad.html',
  '/recuperar': 'recuperar.html',
  '/restablecer': 'restablecer.html',
  '/acortador': 'acortador.html',
  '/contacto': 'contacto.html',
  '/acerca': 'acerca.html',
  '/guias': 'guias.html',
  '/guias/menus-restaurante': 'guias/menus-restaurante.html',
  '/guias/wifi-negocios': 'guias/wifi-negocios.html',
  '/guias/whatsapp-ventas': 'guias/whatsapp-ventas.html',
  '/guias/impresion-y-errores': 'guias/impresion-y-errores.html',
  '/guias/seguridad-qr': 'guias/seguridad-qr.html',
};

function serveHtml(req, res, file, status = 200, seoPage = null) {
  fs.readFile(path.join(PUBLIC_DIR, file), 'utf8', (err, html) => {
    if (err) return send(res, 500, 'Error', 'text/plain; charset=utf-8');
    const base = baseUrl(req);
    const canon = seoPage ? seoPage.path : file === 'index.html' ? '/' : '/' + file.replace(/\.html$/, '');
    if (seoPage) html = SEO.render(html, seoPage, base);
    html = html.replace(/<link rel="canonical" href="[^"]*">/, '<link rel="canonical" href="' + base + canon + '">');
    html = html.replace(/content="\/img\/og-image\.png"/g, 'content="' + base + '/img/og-image.png"');
    if (!html.includes('property="og:url"') && html.includes('<meta property="og:type" content="website">')) html = html.replace('<meta property="og:type" content="website">', '<meta property="og:type" content="website">\n<meta property="og:url" content="' + base + canon + '">');
    send(res, status, html, TYPES['.html'], { 'Cache-Control': status === 200 ? 'public, max-age=300' : 'no-store' });
  });
}

function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('too_large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJson(req, limit) {
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  try { const j = JSON.parse(buf.toString('utf8')); return j && typeof j === 'object' ? j : {}; } catch { throw Object.assign(new Error('json'), { status: 400 }); }
}

function setCookies(res, cookies) {
  if (!cookies.length) return;
  const prev = res.getHeader('Set-Cookie');
  const all = prev ? [].concat(prev) : [];
  res.setHeader('Set-Cookie', all.concat(cookies));
}
function sessionCookies(req, token) {
  // El token CSRF no cambia al iniciar sesión: así las demás pestañas abiertas siguen funcionando.
  const secure = A.isSecure(req);
  return [A.cookie(A.SESSION_COOKIE, token, { maxAge: A.SESSION_DAYS * 86400, secure })];
}
function clearSessionCookies(req) {
  const secure = A.isSecure(req);
  return [A.cookie(A.SESSION_COOKIE, '', { maxAge: 0, secure })];
}

// CSRF: el token de la cabecera X-CSRF-Token debe coincidir con la cookie qr_csrf y estar firmado.
// Además, si hay Origin, debe ser nuestro propio origen.
function csrfOk(req) {
  const origin = req.headers.origin;
  if (origin) {
    let o;
    try { o = new URL(origin).host; } catch { return false; }
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const pub = billing.publicUrl();
    const pubHost = pub ? new URL(pub).host : null;
    if (o !== host && o !== pubHost) return false;
  }
  const cookies = A.parseCookies(req);
  const header = String(req.headers['x-csrf-token'] || '');
  const c = cookies[A.CSRF_COOKIE];
  if (!header || !c || header !== c) return false;
  return A.csrfValid(SECRET, header);
}

const loginLimiter = A.createRateLimiter({ limit: 10, windowMs: 15 * 60e3 });
const registerLimiter = A.createRateLimiter({ limit: Number(process.env.REGISTER_RATE_LIMIT) || 8, windowMs: 60 * 60e3 });
const resetLimiter = A.createRateLimiter({ limit: 5, windowMs: 60 * 60e3 });

// Contexto del límite de códigos gratis: cuenta, cookie anónima firmada e IP con hash.
function freeCtx(req) {
  const user = A.sessionUser(db, req);
  return {
    user,
    userId: user ? user.id : null,
    anonId: FREE.readAnonId(SECRET, req),
    ipH: FREE.ipHash(SECRET, A.clientIp(req)),
    unlimited: FREE.unlimitedFor(user, ADM.isAdmin(user)),
  };
}
function freeLimitJson(limit) { return Number.isFinite(limit) ? limit : null; }

function publicUser(u) {
  if (!u) return null;
  return {
    email: u.email,
    pro: A.isPro(u),
    plan: A.isPro(u) ? 'pro' : 'gratis',
    subscription: {
      status: u.sub_status || 'none',
      interval: u.sub_interval || null,
      periodEnd: u.sub_period_end || null,
      cancelAtPeriodEnd: !!u.sub_cancel_at_period_end,
      manual: !!u.manual_pro,
    },
    hasCustomer: !!u.stripe_customer_id,
    admin: ADM.isAdmin(u),
  };
}

function dynamicLimit() {
  const n = Number(process.env.FREE_DYNAMIC_LIMIT);
  return Number.isInteger(n) && n >= 0 ? n : 0;
}
function proDynamicLimit() {
  const n = Number(process.env.PRO_DYNAMIC_LIMIT);
  return Number.isInteger(n) && n > 0 ? n : 500;
}

const CODE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
function newCode(len = 7) {
  let s = '';
  const b = crypto.randomBytes(len);
  for (let i = 0; i < len; i++) s += CODE_ALPHABET[b[i] % CODE_ALPHABET.length];
  return s;
}

function validDestination(d) {
  const s = String(d || '').trim();
  if (!s || s.length > 2000) return null;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  return u.toString();
}

function cleanText(s, max) { return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max); }

function sanitizeDesign(d) {
  if (!d || typeof d !== 'object') return {};
  const out = {};
  const hex = (v) => (/^#[0-9a-fA-F]{6}$/.test(String(v || '')) ? String(v).toLowerCase() : undefined);
  const one = (v, list) => (list.includes(v) ? v : undefined);
  out.fg = hex(d.fg); out.bg = hex(d.bg);
  out.dots = one(d.dots, ['square', 'rounded', 'dots', 'classy', 'classy-rounded', 'extra-rounded']);
  out.cornerSquare = one(d.cornerSquare, ['square', 'extra-rounded', 'dot']);
  out.cornerDot = one(d.cornerDot, ['square', 'dot']);
  out.ecl = one(d.ecl, ['L', 'M', 'Q', 'H']);
  if (Number.isInteger(Number(d.margin)) && d.margin >= 0 && d.margin <= 4) out.margin = Number(d.margin);
  if (typeof d.logo === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(d.logo) && d.logo.length <= 400 * 1024) out.logo = d.logo;
  if (typeof d.logoSize === 'number' && d.logoSize >= 0.1 && d.logoSize <= 0.5) out.logoSize = d.logoSize;
  if (typeof d.logoHideDots === 'boolean') out.logoHideDots = d.logoHideDots;
  for (const k of Object.keys(out)) if (out[k] === undefined) delete out[k];
  return out;
}

function qrRow(r, base) {
  let design = {};
  try { design = JSON.parse(r.design || '{}'); } catch { /* vacío */ }
  return {
    id: r.id,
    kind: r.kind,
    name: r.name,
    folder: r.folder,
    code: r.code,
    shortUrl: r.code ? base + '/r/' + r.code : null,
    destination: r.destination,
    content: r.content,
    design,
    paused: !!r.paused,
    scans: r.scans || 0,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ---------------------------------------------------------------- Stripe: sincronizar suscripción en la BD
function applySubscription(sub, customerHint) {
  if (!sub || !sub.id) return;
  const customer = typeof sub.customer === 'string' ? sub.customer : (sub.customer && sub.customer.id) || customerHint;
  const item = sub.items && sub.items.data && sub.items.data[0];
  const price = item && item.price;
  const interval = price && price.recurring ? billing.planFromRecurring(price.recurring) : null;
  const periodEnd = sub.current_period_end || (item && item.current_period_end) || null;
  let user = db.prepare('SELECT * FROM users WHERE stripe_customer_id = ?').get(customer);
  if (!user && sub.metadata && sub.metadata.user_id) user = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(sub.metadata.user_id));
  if (!user) return;
  // Solo consideramos suscripciones de NUESTROS precios, para no mezclar con otras suscripciones de la cuenta.
  const prices = billing.pricesFromEnvOrDb(db);
  const ours = billing.PLAN_KEYS.map((k) => prices[k]).filter(Boolean);
  if (ours.length && price && price.id && !ours.includes(price.id) && !(price.metadata && price.metadata.app === billing.APP)) return;
  db.prepare(`UPDATE users SET stripe_customer_id = COALESCE(stripe_customer_id, ?), sub_id = ?, sub_status = ?, sub_price_id = ?, sub_interval = ?, sub_period_end = ?, sub_cancel_at_period_end = ? WHERE id = ?`)
    .run(customer || null, sub.id, sub.status || 'none', price ? price.id : null, interval, periodEnd, sub.cancel_at_period_end ? 1 : 0, user.id);
}

async function handleStripeEvent(event) {
  const obj = event.data && event.data.object;
  if (!obj) return;
  switch (event.type) {
    case 'checkout.session.completed': {
      if (obj.mode !== 'subscription') return;
      const userId = Number(obj.client_reference_id || (obj.metadata && obj.metadata.user_id));
      const customer = typeof obj.customer === 'string' ? obj.customer : obj.customer && obj.customer.id;
      if (userId && customer) db.prepare('UPDATE users SET stripe_customer_id = ? WHERE id = ? AND (stripe_customer_id IS NULL OR stripe_customer_id = ?)').run(customer, userId, customer);
      const subId = typeof obj.subscription === 'string' ? obj.subscription : obj.subscription && obj.subscription.id;
      if (subId && stripe) {
        try { applySubscription(await stripe.retrieveSubscription(subId), customer); } catch (e) { console.error('[stripe] no se pudo leer la suscripción:', e.message); }
      }
      return;
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
      applySubscription(obj);
      return;
    case 'customer.subscription.deleted':
      applySubscription(Object.assign({}, obj, { status: 'canceled' }));
      return;
    case 'invoice.payment_failed': {
      const subId = typeof obj.subscription === 'string' ? obj.subscription : obj.subscription && obj.subscription.id;
      if (subId) db.prepare("UPDATE users SET sub_status = 'past_due' WHERE sub_id = ? AND sub_status IN ('active','trialing')").run(subId);
      else if (obj.customer) db.prepare("UPDATE users SET sub_status = 'past_due' WHERE stripe_customer_id = ? AND sub_status IN ('active','trialing')").run(String(obj.customer));
      ADM.recordInvoice(db, obj, 'failed');
      return;
    }
    case 'invoice.paid':
      ADM.recordInvoice(db, obj, 'paid');
      return;
    default:
  }
}


// ---------------------------------------------------------------- Acortador de enlaces
const linkLimiter = A.createRateLimiter({ limit: Number(process.env.LINK_RATE_LIMIT) || 10, windowMs: 60 * 60e3 });

function ownLinkHosts(req) {
  const hosts = new Set([...LEGACY_HOSTS, ...APEX_REDIRECTS]);
  for (const h of [...hosts]) hosts.add('www.' + h);
  try { const p = billing.publicUrl(); if (p) hosts.add(new URL(p).host.toLowerCase()); } catch { /* sin PUBLIC_URL */ }
  try { hosts.add(new URL(baseUrl(req)).host.toLowerCase()); } catch { /* sin host */ }
  return [...hosts];
}
function linkOwner(req) {
  const user = A.sessionUser(db, req);
  return { user, userId: user ? user.id : null, anonId: FREE.readAnonId(SECRET, req) };
}
function linkJson(r, base, showClicks) {
  return { id: r.id, code: r.code, shortUrl: base + '/r/' + r.code, destination: r.destination, custom: !!r.custom, disabled: !!r.disabled, clicks: showClicks ? (r.clicks || 0) : null, createdAt: r.created_at };
}
const COUNTRY_NAMES = (() => { try { return new Intl.DisplayNames(['es'], { type: 'region' }); } catch { return null; } })();
function countryName(code) { if (!code || code === 'Desconocido') return 'Desconocido'; try { return (COUNTRY_NAMES && COUNTRY_NAMES.of(code)) || code; } catch { return code; } }

async function linksApi(req, res, pathname, url, method) {
  const base = baseUrl(req);
  const o = linkOwner(req);
  const pro = !!(o.user && A.isPro(o.user));
  const limit = pro ? null : LK.freeLimit();

  if (pathname === '/api/links' && method === 'GET') {
    const rows = o.userId || o.anonId ? LK.list(db, o) : [];
    return json(res, 200, { links: rows.map((r) => linkJson(r, base, !!o.userId)), used: rows.length, limit, pro, loggedIn: !!o.userId });
  }

  if (pathname === '/api/links' && method === 'POST') {
    const ip = A.clientIp(req);
    if (!linkLimiter.check('link:' + ip)) return json(res, 429, { error: 'Demasiados enlaces en poco tiempo. Espera un rato e inténtalo de nuevo.' });
    linkLimiter.hit('link:' + ip);
    const b = await readJson(req, 8192);
    const v = LK.validateDestination(b.url, ownLinkHosts(req));
    if (!v.ok) return json(res, 400, { error: v.error, reason: v.reason });
    let slug = null;
    if (b.slug !== undefined && String(b.slug).trim() !== '') {
      if (!pro) return json(res, 402, { error: 'Los nombres personalizados son para cuentas Pro.', code: 'solo_pro', upgrade: true });
      const sv = LK.validateSlug(b.slug);
      if (!sv.ok) return json(res, 400, { error: sv.error, reason: 'slug' });
      if (LK.codeTaken(db, sv.slug)) return json(res, 409, { error: 'Ese nombre ya está en uso. Elige otro.', reason: 'slug_taken' });
      slug = sv.slug;
    }
    const extra = {};
    const ipH = FREE.ipHash(SECRET, ip);
    if (!o.userId && !o.anonId) {
      const cookieValue = FREE.newAnonCookie(SECRET);
      o.anonId = cookieValue.split('.')[0];
      extra['Set-Cookie'] = FREE.anonCookieHeader(cookieValue, A.isSecure(req));
    }
    const used = LK.countOwned(db, o);
    if (!pro) {
      if (used >= limit || (!o.userId && LK.countAnonByIp(db, ipH) >= LK.anonIpLimit())) {
        return json(res, 402, { error: 'Llegaste al límite de enlaces gratis (' + limit + ').', code: 'limite_enlaces', upgrade: true, limit, used, loggedIn: !!o.userId }, extra);
      }
    } else if (used >= LK.proLimit()) {
      return json(res, 402, { error: 'Llegaste al límite de enlaces de tu cuenta.', code: 'limite_enlaces', limit: LK.proLimit(), used }, extra);
    }
    if (await LK.safeBrowsingBlocked(v.url)) return json(res, 400, { error: 'Google Safe Browsing marca ese destino como peligroso. No lo podemos acortar.', reason: 'safe_browsing' }, extra);
    let code = slug;
    if (!code) { code = LK.freshCode(db); if (!code) return json(res, 500, { error: 'No se pudo generar el enlace. Inténtalo de nuevo.' }, extra); }
    let id;
    try { id = LK.insert(db, { userId: o.userId, anonId: o.anonId, ipH, code, destination: v.url, custom: !!slug }); } catch { return json(res, 409, { error: 'Ese nombre ya está en uso. Elige otro.', reason: 'slug_taken' }, extra); }
    const row = LK.getOwned(db, id, o);
    return json(res, 201, { link: linkJson(row, base, !!o.userId), used: used + 1, limit }, extra);
  }

  const m = /^\/api\/links\/(\d+)(\/stats)?$/.exec(pathname);
  if (!m) return json(res, 404, { error: 'No encontrado' });
  if (m[2] === '/stats' && method === 'GET' && !o.userId) return json(res, 401, { error: 'Crea una cuenta gratis o inicia sesión para ver las estadísticas.', code: 'requiere_cuenta' });
  const row = LK.getOwned(db, Number(m[1]), o);
  if (!row) return json(res, 404, { error: 'No encontramos ese enlace.' });

  if (m[2] === '/stats' && method === 'GET') {
    const days = pro ? Math.min(Math.max(Number(url.searchParams.get('days')) || 30, 1), 365) : 7;
    const st = LK.stats(db, row.id, { days, full: pro, dayKey: AN.dayKey });
    if (st.countries) st.countries = st.countries.map((c) => ({ name: countryName(c.name), count: c.count }));
    return json(res, 200, st);
  }
  if (method === 'PATCH' || method === 'PUT') {
    if (!pro) return json(res, 402, { error: 'Cambiar el destino de un enlace es una función Pro.', code: 'solo_pro', upgrade: true });
    if (row.disabled) return json(res, 403, { error: 'Este enlace fue desactivado y no se puede editar.' });
    const b = await readJson(req, 8192);
    const v = LK.validateDestination(b.url, ownLinkHosts(req));
    if (!v.ok) return json(res, 400, { error: v.error, reason: v.reason });
    if (await LK.safeBrowsingBlocked(v.url)) return json(res, 400, { error: 'Google Safe Browsing marca ese destino como peligroso.', reason: 'safe_browsing' });
    db.prepare('UPDATE links SET destination = ?, updated_at = ? WHERE id = ?').run(v.url, Date.now(), row.id);
    return json(res, 200, { link: linkJson(LK.getOwned(db, row.id, o), base, true) });
  }
  if (method === 'DELETE') {
    db.prepare('DELETE FROM links WHERE id = ?').run(row.id);
    return json(res, 200, { ok: true });
  }
  return json(res, 405, { error: 'Método no permitido' });
}

// ---------------------------------------------------------------- Chat en vivo propio
const chatMsgLimiter = A.createRateLimiter({ limit: Number(process.env.CHAT_MSG_LIMIT) || 15, windowMs: 10 * 60e3 }); // por visitante
const chatIpLimiter = A.createRateLimiter({ limit: Number(process.env.CHAT_IP_LIMIT) || 40, windowMs: 60 * 60e3 });   // por IP
const chatNewLimiter = A.createRateLimiter({ limit: Number(process.env.CHAT_NEW_LIMIT) || 8, windowMs: 60 * 60e3 }); // conversaciones nuevas por IP
const chatPollLimiter = A.createRateLimiter({ limit: 1500, windowMs: 10 * 60e3 });
const chatPageLimiter = A.createRateLimiter({ limit: 80, windowMs: 10 * 60e3 });
const chatRateLimiter = A.createRateLimiter({ limit: 8, windowMs: 60 * 60e3 });
const chatset = CHATSET.create(db, getSetting, setSetting);
// Estado que ven los visitantes: el interruptor "Estado actual" de Ajustes en Smart Chat (antes dependía de si el panel estaba abierto).
const chatOnline = () => chatset.online();
const chatInfo = () => chatset.publicInfo();

async function chatApi(req, res, pathname, url, method) {
  // Con el secreto del proxy, los límites y la ubicación usan la IP del visitante, no la del servidor de redsaseo.com.
  const ip = REDSA.limitIp(req, A.clientIp(req));
  if (pathname === '/api/chat/messages' && method === 'GET') {
    if (!chatPollLimiter.check('cp:' + ip)) return json(res, 429, { error: 'Demasiadas consultas.' });
    chatPollLimiter.hit('cp:' + ip);
    const visitor = url.searchParams.get('visitor');
    if (!CHAT.validVisitor(visitor)) return json(res, 400, { error: 'Solicitud inválida.' });
    const conv = CHAT.getByVisitor(db, visitor);
    if (!conv) return json(res, 200, Object.assign({ messages: [], unread: 0, started: false }, chatInfo()));
    const after = Number(url.searchParams.get('after')) || 0;
    const msgs = CHAT.messages(db, conv.id, after);
    const unread = conv.unread_visitor || 0;
    if (url.searchParams.get('open') === '1' && unread) db.prepare('UPDATE chat_conversations SET unread_visitor = 0 WHERE id = ?').run(conv.id);
    db.prepare('UPDATE chat_conversations SET last_seen = ? WHERE id = ?').run(Date.now(), conv.id);
    const vis = CHAT.getVisitor(db, visitor);
    const rating = CHAT.ratingOf(vis) || CHAT.ratingOf(conv);
    return json(res, 200, Object.assign({ messages: msgs, unread: url.searchParams.get('open') === '1' ? 0 : unread, started: true, name: conv.name || '', email: conv.email || '', whatsapp: conv.whatsapp || '', rated: !!rating }, chatInfo()));
  }
  if (pathname === '/api/chat/message' && method === 'POST') {
    const b = await readJson(req, 8192);
    if (!CHAT.validVisitor(b.visitor)) return json(res, 400, { error: 'Solicitud inválida.' });
    if (!chatIpLimiter.check('ci:' + ip) || !chatMsgLimiter.check('cv:' + b.visitor)) return json(res, 429, { error: 'Enviaste muchos mensajes seguidos. Espera unos minutos e inténtalo de nuevo.' });
    const text = CHAT.cleanText(b.text);
    if (!text) return json(res, 400, { error: 'Escribe un mensaje.' });
    if (text.length > CHAT.MAX_LEN) return json(res, 400, { error: 'El mensaje es demasiado largo (máximo ' + CHAT.MAX_LEN + ' caracteres).' });
    for (const u of text.match(/https?:\/\/[^\s<>"']+/gi) || []) {
      const v = LK.validateDestination(u, ownLinkHosts(req));
      if (!v.ok && (v.reason === 'shortener' || v.reason === 'phishing' || v.reason === 'protocol')) return json(res, 400, { error: 'No se permiten enlaces acortados ni sospechosos en el chat.' });
    }
    const existing = CHAT.getByVisitor(db, b.visitor);
    if (!existing && !chatNewLimiter.check('cn:' + ip)) return json(res, 429, { error: 'Demasiadas conversaciones nuevas desde tu red. Inténtalo más tarde.' });
    const user = A.sessionUser(db, req);
    // Desconectado: modo "deja tu mensaje". Hace falta el nombre y un correo o WhatsApp para poder responderle.
    if (!chatOnline()) {
      const hasName = !!(CHAT.cleanName(b.name) || (existing && existing.name));
      const hasContact = !!(CHAT.cleanEmail(b.email) || CHAT.cleanWhatsapp(b.whatsapp) || (existing && (existing.email || existing.whatsapp)));
      if (!hasName || !hasContact) return json(res, 400, { error: 'Ahora estamos desconectados. Escribe tu nombre y tu correo o WhatsApp para dejarnos tu mensaje.', needContact: true, online: false });
    }
    const conv = CHAT.touch(db, { visitor: b.visitor, name: b.name, email: b.email, whatsapp: b.whatsapp, page: b.page, ua: req.headers['user-agent'], ipH: FREE.ipHash(SECRET, ip), userId: user ? user.id : null });
    if (CHAT.countMessages(db, conv.id) >= CHAT.MAX_MESSAGES_PER_CONV) return json(res, 400, { error: 'Esta conversación llegó a su límite de mensajes.' });
    if (!existing) chatNewLimiter.hit('cn:' + ip);
    chatIpLimiter.hit('ci:' + ip); chatMsgLimiter.hit('cv:' + b.visitor);
    const msg = CHAT.addMessage(db, conv, 'visitor', text);
    NOTIF.noteChatOrigin(conv.id, GEO.normalizeIp(ip));
    const cipMsg = GEO.normalizeIp(ip);
    const geoMsg = GEO.lookup(cipMsg) || {};
    CHAT.recordPageView(db, { visitor: b.visitor, path: b.page, url: b.url, title: b.title, host: b.host, ua: req.headers['user-agent'], ip: GEO.isPublicIp(cipMsg) || /^[\da-f.:]+$/i.test(cipMsg) ? cipMsg.slice(0, 64) : null, city: geoMsg.city, region: geoMsg.region, cc: geoMsg.country });
    CHAT.syncVisitorFromConv(db, CHAT.getForAdmin(db, conv.id) || conv);
    const fresh = CHAT.getForAdmin(db, conv.id) || conv;
    NOTIF.notifyChat(Object.assign({}, conv, { origin: NOTIF.chatOrigin(fresh) }), text).catch(() => {});
    return json(res, 201, Object.assign({ message: msg }, chatInfo()));
  }
  if (pathname === '/api/chat/profile' && method === 'POST') {
    const b = await readJson(req, 4096);
    if (!CHAT.validVisitor(b.visitor)) return json(res, 400, { error: 'Solicitud inválida.' });
    if (!chatIpLimiter.check('ci:' + ip)) return json(res, 429, { error: 'Demasiadas solicitudes.' });
    chatIpLimiter.hit('ci:' + ip);
    if (b.email && !CHAT.cleanEmail(b.email)) return json(res, 400, { error: 'Escribe un correo válido.' });
    if (!CHAT.getByVisitor(db, b.visitor)) return json(res, 404, { error: 'Primero envía un mensaje.' });
    const user = A.sessionUser(db, req);
    if (b.whatsapp && !CHAT.cleanWhatsapp(b.whatsapp)) return json(res, 400, { error: 'Escribe un número de WhatsApp válido.' });
    CHAT.touch(db, { visitor: b.visitor, name: b.name, email: b.email, whatsapp: b.whatsapp, page: b.page, ua: req.headers['user-agent'], userId: user ? user.id : null });
    return json(res, 200, { ok: true });
  }
  if (pathname === '/api/chat/page' && method === 'POST') {
    const b = await readJson(req, 4096);
    if (!CHAT.validVisitor(b.visitor)) return json(res, 400, { error: 'Solicitud inválida.' });
    if (!chatPageLimiter.check('cg:' + b.visitor)) return json(res, 429, { error: 'Demasiadas solicitudes.' });
    chatPageLimiter.hit('cg:' + b.visitor);
    const cip = GEO.normalizeIp(ip);
    const geo = GEO.lookup(cip) || {};
    CHAT.recordPageView(db, { visitor: b.visitor, path: b.path || b.page, url: b.url, title: b.title, host: b.host, ua: req.headers['user-agent'], ip: GEO.isPublicIp(cip) || /^[\da-f.:]+$/i.test(cip) ? cip.slice(0, 64) : null, city: geo.city, region: geo.region, cc: geo.country });
    return json(res, 200, { ok: true });
  }
  if (pathname === '/api/chat/rating' && method === 'POST') {
    const b = await readJson(req, 2048);
    if (!CHAT.validVisitor(b.visitor)) return json(res, 400, { error: 'Solicitud inválida.' });
    if (!chatRateLimiter.check('cr:' + b.visitor)) return json(res, 429, { error: 'Demasiadas solicitudes.' });
    chatRateLimiter.hit('cr:' + b.visitor);
    if (!CHAT.getByVisitor(db, b.visitor) && !CHAT.getVisitor(db, b.visitor)) return json(res, 404, { error: 'Primero envía un mensaje.' });
    const out = CHAT.saveRating(db, b.visitor, { kind: b.kind, score: b.score, comment: b.comment });
    if (out.error) return json(res, 400, { error: out.error });
    return json(res, 200, out);
  }
  return json(res, 404, { error: 'No encontrado' });
}

// ---------------------------------------------------------------- Visitas (aviso al administrador)
const visitIpLimiter = A.createRateLimiter({ limit: Number(process.env.VISIT_IP_LIMIT) || 60, windowMs: 60 * 60e3 });
const DOWNLOAD_DEDUPE_MS = 10e3;
const downloadSeen = new Map(); // IP + ruta de descarga -> última vez aceptada
const sseClients = new Set();
const KNOWN_PUBLIC_PATHS = () => new Set(['/', ...Object.keys(PAGES).filter((p) => !['/panel', '/cuenta', '/restablecer'].includes(p)), ...SEO.BY_PATH.keys()]);
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  let o; try { o = new URL(origin).host; } catch { return false; }
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const pub = billing.publicUrl();
  let pubHost = null; try { pubHost = pub ? new URL(pub).host : null; } catch { /* sin PUBLIC_URL */ }
  return o === host || o === pubHost;
}
function pruneDownloadSeen(now) {
  if (downloadSeen.size < 500) return;
  for (const [k, t] of downloadSeen) if (now - t > DOWNLOAD_DEDUPE_MS) downloadSeen.delete(k);
}
function livePayload(v) {
  const download = PUSH.isDownload(v);
  return {
    kind: download ? 'download' : 'visit',
    event: download ? 'download' : '',
    path: v.path,
    title: v.title || (download ? 'Descarga del plugin' : ''),
    version: v.version || '',
    host: v.host || '',
    ip: v.ip || '',
    city: v.city || '',
    region: v.region || '',
    cc: v.cc || '',
    visitorId: v.visitorId || '',
    isBot: !!v.isBot,
    label: download ? (v.title || 'Descarga del plugin') : v.path,
    alertTitle: download ? 'Descarga del plugin' : 'Nueva visita',
    body: download ? PUSH.downloadBody(v) : PUSH.visitBody(v),
    ts: Date.now(),
  };
}
function sseBroadcast(event, data) {
  const payload = 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n';
  for (const client of sseClients) {
    try { client.write(payload); } catch { sseClients.delete(client); }
  }
}
function sseAttach(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.write('event: ready\ndata: {"ok":true}\n\n');
  sseClients.add(res);
  const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* cerrado */ } }, 25000);
  if (ping.unref) ping.unref();
  const drop = () => { clearInterval(ping); sseClients.delete(res); };
  req.on('close', drop);
  res.on('close', drop);
}
// Baliza que manda el JavaScript de cada página (/js/appmode.js). Los bots casi nunca ejecutan JS; además se filtran por
// User-Agent, idioma, ruta y sesión de administrador. Siempre responde 204 para no dar pistas.
async function visitApi(req, res) {
  const done = () => { res.writeHead(204, { 'Cache-Control': 'no-store' }); res.end(); };
  const skip = (why) => { NOTIF.noteSkip(why); return done(); };
  if (!/^application\/json/i.test(String(req.headers['content-type'] || '')) || !sameOrigin(req)) return done();
  NOTIF.noteBeacon();
  // Sin secreto válido se ignora X-Redsa-Visitor-Ip y el tope sigue siendo por la IP de la conexión.
  const ip = REDSA.limitIp(req, A.clientIp(req));
  let b; try { b = await readJson(req, 2048); } catch { return done(); }
  const isDownload = String(b.event || '') === 'download';
  // Las descargas no usan el tope horario de visitas: un clic en Descargar llega segundos después de abrir /.
  if (!isDownload) {
    if (!visitIpLimiter.check('v:' + ip)) return skip('demasiadas visitas desde la misma IP');
    visitIpLimiter.hit('v:' + ip);
  }
  const ua = String(req.headers['user-agent'] || '');
  if (PUSH.isBotUa(ua) || !req.headers['accept-language']) return skip('parece un bot (no cuenta)');
  const fromRedsa = String(b.site || '') === REDSA.SITE;
  const trusted = REDSA.trustedSite(req);
  let p;
  let title = '';
  let version = '';
  if (isDownload) {
    // Solo el proxy de confianza puede avisar de una descarga del plugin.
    if (!fromRedsa || !trusted) return skip('proxy no autorizado');
    p = REDSA.downloadPath(b.path);
    if (!p) return skip('ruta no válida');
    version = REDSA.cleanVersion(b.version);
    title = REDSA.downloadTitle(b.title, version);
    const key = ip + '|' + p;
    const now = Date.now();
    const prev = downloadSeen.get(key);
    if (prev && now - prev < DOWNLOAD_DEDUPE_MS) return skip('descarga repetida hace menos de 10 s');
    downloadSeen.set(key, now);
    pruneDownloadSeen(now);
  } else if (fromRedsa || trusted) {
    // Un aviso de redsaseo.com nunca se guarda como visita del generador: o lleva sitio y secreto, o se descarta.
    if (!fromRedsa || !trusted) return skip('proxy no autorizado');
    p = REDSA.visitPath(b.path);
    if (!p) return skip('ruta no válida');
  } else {
    p = String(b.path || '');
    if (p.length > 1) p = p.replace(/\/+$/, '');
    if (!/^\/[A-Za-z0-9\-_/.]{0,99}$/.test(p) || PUSH.NOISE_PATH.test(p) || !KNOWN_PUBLIC_PATHS().has(p)) return skip('ruta no válida');
  }
  const user = A.sessionUser(db, req);
  if (user && ADM.isAdmin(user)) return skip('visita tuya (sesión de administrador)');
  const ipH = FREE.ipHash(SECRET, ip);
  if (NOTIF.isAdminIp(ipH)) return skip('visita desde tu propia red (IP del administrador)');
  let ref = ''; try { ref = String(b.ref || '').toLowerCase().replace(/^www\./, '').slice(0, 80); if (!/^[a-z0-9.-]*$/.test(ref)) ref = ''; } catch { ref = ''; }
  if (ref && ref.endsWith('qr-generador.com')) ref = '';
  if (fromRedsa && (ref === 'redsaseo.com' || ref.endsWith('.redsaseo.com'))) ref = '';
  const vidRaw = /^[a-f0-9]{32}$/.test(String(b.vid || '')) ? String(b.vid) : '';
  if (!isDownload && fromRedsa && vidRaw) {
    if (!visitIpLimiter.check('vid:' + vidRaw)) return skip('demasiadas visitas del mismo visitante');
    visitIpLimiter.hit('vid:' + vidRaw);
  }
  // IP real detrás del proxy de Railway (X-Real-IP / X-Forwarded-For) y ubicación aproximada con la base local.
  const cip = GEO.normalizeIp(ip);
  const geo = GEO.lookup(cip) || {};
  const v = { path: p, country: PUSH.countryFromHeaders(req.headers), os: PUSH.osFromUa(ua), app: b.app ? 1 : 0, referrer: ref,
    ip: GEO.isPublicIp(cip) || /^[\da-f.:]+$/i.test(cip) ? cip.slice(0, 64) : null, city: geo.city || null, region: geo.region || null, cc: geo.country || null,
    visitorId: vidRaw || null, event: isDownload ? 'download' : '', title: isDownload ? title : (b.title ? String(b.title).slice(0, 160) : ''),
    version: isDownload ? version : '', host: fromRedsa ? REDSA.SITE : '' };
  // Centros de datos (Tencent, AWS, etc.): se guardan marcados, pero no cuentan ni avisan salvo que el admin active «Mostrar robots».
  const botProvider = BOT.datacenterProvider(cip);
  v.isBot = !!botProvider;
  NOTIF.recordVisit(v);
  if (vidRaw) {
    let host = fromRedsa ? REDSA.SITE : '';
    if (!host) { try { host = new URL(billing.publicUrl() || '').host; } catch { host = ''; } }
    if (!host) host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().split(':')[0];
    const url = fromRedsa ? ('https://' + p) : ((host ? 'https://' + host : '') + p);
    CHAT.recordPageView(db, { visitor: vidRaw, path: p, url, title: isDownload ? title : b.title, host, ua, ip: v.ip, city: v.city, region: v.region, cc: v.cc, dedupeMs: isDownload ? DOWNLOAD_DEDUPE_MS : undefined });
  }
  if (v.isBot) {
    NOTIF.noteSkip('centro de datos / robot (no cuenta)');
    if (chatset.showBots()) sseBroadcast(isDownload ? 'download' : 'visit', livePayload(v));
    return done();
  }
  const live = livePayload(v);
  sseBroadcast(isDownload ? 'download' : 'visit', live);
  if (isDownload) {
    NOTIF.notifyDownload(v);
  } else {
    const vid = vidRaw ? 'v:' + vidRaw : null;
    NOTIF.notifyVisit(v, [vid, 'i:' + ipH].filter(Boolean));
  }
  return done();
}

// ---------------------------------------------------------------- API
function requireUser(req, res) {
  const u = A.sessionUser(db, req);
  if (!u) { json(res, 401, { error: 'Inicia sesión para continuar.' }); return null; }
  return u;
}

async function api(req, res, pathname, url) {
  const method = req.method;
  const mutating = method !== 'GET' && method !== 'HEAD';

  if (pathname === '/api/stripe/webhook' && method === 'POST') {
    const raw = await readBody(req, 1024 * 1024);
    const secret = billing.webhookSecret(db);
    if (!verifyWebhook(raw, req.headers['stripe-signature'], secret)) return json(res, 400, { error: 'Firma inválida' });
    let event;
    try { event = JSON.parse(raw.toString('utf8')); } catch { return json(res, 400, { error: 'JSON inválido' }); }
    if (event && event.id) {
      const seen = db.prepare('SELECT 1 FROM stripe_events WHERE id = ?').get(event.id);
      if (seen) return json(res, 200, { received: true, duplicate: true });
      db.prepare('INSERT INTO stripe_events (id, received_at) VALUES (?, ?)').run(event.id, Date.now());
    }
    try { await handleStripeEvent(event); } catch (e) { console.error('[stripe] error procesando evento:', e.message); }
    return json(res, 200, { received: true });
  }

  if (pathname === '/api/visit' && method === 'POST') return visitApi(req, res);

  if (mutating && pathname !== '/api/ops' && !csrfOk(req)) return json(res, 403, { error: 'Token de seguridad inválido. Recarga la página e inténtalo de nuevo.' });

  if (pathname === '/api/config' && method === 'GET') {
    const prices = billing.pricesFromEnvOrDb(db);
    const amt = billing.amounts();
    const cookies = A.parseCookies(req);
    let csrf = cookies[A.CSRF_COOKIE];
    if (!csrf || !A.csrfValid(SECRET, csrf)) {
      csrf = A.newCsrf(SECRET);
      setCookies(res, [A.cookie(A.CSRF_COOKIE, csrf, { httpOnly: false, maxAge: A.SESSION_DAYS * 86400, secure: A.isSecure(req) })]);
    }
    return json(res, 200, {
      csrf,
      stripe: stripeConfigured() && !!(prices.month || prices.quarter || prices.year),
      monthly: amt.month / 100,
      quarterly: amt.quarter / 100,
      annual: amt.year / 100,
      amounts: { month: amt.month, quarter: amt.quarter, year: amt.year },
      plans: Object.fromEntries(billing.PLAN_KEYS.map((k) => [k, { available: !!prices[k], amount: amt[k] }])),
      resetAvailable: mailConfigured(),
      freeDynamicLimit: dynamicLimit(),
      freeQrLimit: freeLimitJson(FREE.freeLimit()),
      baseUrl: baseUrl(req),
    });
  }

  if (pathname === '/api/me' && method === 'GET') {
    return json(res, 200, { user: publicUser(A.sessionUser(db, req)) });
  }

  if (pathname === '/api/auth/registro' && method === 'POST') {
    const ip = A.clientIp(req);
    if (!registerLimiter.check('reg:' + ip)) return json(res, 429, { error: 'Demasiados intentos. Espera un rato e inténtalo de nuevo.' });
    registerLimiter.hit('reg:' + ip);
    const b = await readJson(req);
    const email = A.normalizeEmail(b.email);
    if (!email) return json(res, 400, { error: 'Escribe un correo válido.' });
    const pp = A.passwordProblem(b.password);
    if (pp) return json(res, 400, { error: pp });
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return json(res, 409, { error: 'Ya existe una cuenta con ese correo. Inicia sesión.' });
    const r = db.prepare('INSERT INTO users (email, pass_hash, created_at) VALUES (?, ?, ?)').run(email, A.hashPassword(b.password), Date.now());
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), Number(r.lastInsertRowid));
    FREE.carryOver(db, Number(r.lastInsertRowid), { anonId: FREE.readAnonId(SECRET, req), ipH: FREE.ipHash(SECRET, A.clientIp(req)) });
    LK.carryOver(db, Number(r.lastInsertRowid), FREE.readAnonId(SECRET, req));
    const token = A.createSession(db, Number(r.lastInsertRowid));
    const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(r.lastInsertRowid));
    return json(res, 201, { user: publicUser(u) }, { 'Set-Cookie': sessionCookies(req, token) });
  }

  if (pathname === '/api/auth/login' && method === 'POST') {
    const b = await readJson(req);
    const email = A.normalizeEmail(b.email) || String(b.email || '').trim().toLowerCase().slice(0, 254);
    const ipKey = 'ip:' + A.clientIp(req);
    const emKey = 'em:' + email;
    if (!loginLimiter.check(ipKey) || !loginLimiter.check(emKey)) return json(res, 429, { error: 'Demasiados intentos. Espera 15 minutos e inténtalo de nuevo.' });
    const u = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const ok = A.verifyPassword(String(b.password || ''), u ? u.pass_hash : A.DUMMY_HASH) && !!u;
    if (!ok) {
      loginLimiter.hit(ipKey); loginLimiter.hit(emKey);
      return json(res, 401, { error: 'Correo o contraseña incorrectos.' });
    }
    loginLimiter.reset(emKey);
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(Date.now(), u.id);
    FREE.carryOver(db, u.id, { anonId: FREE.readAnonId(SECRET, req), ipH: FREE.ipHash(SECRET, A.clientIp(req)) });
    LK.carryOver(db, u.id, FREE.readAnonId(SECRET, req));
    const token = A.createSession(db, u.id);
    return json(res, 200, { user: publicUser(u) }, { 'Set-Cookie': sessionCookies(req, token) });
  }

  if (pathname === '/api/auth/logout' && method === 'POST') {
    A.destroySession(db, req);
    return json(res, 200, { ok: true }, { 'Set-Cookie': clearSessionCookies(req) });
  }

  if (pathname === '/api/auth/cambiar-contrasena' && method === 'POST') {
    const u = requireUser(req, res); if (!u) return;
    const b = await readJson(req);
    if (!A.verifyPassword(String(b.actual || ''), u.pass_hash)) return json(res, 401, { error: 'La contraseña actual no es correcta.' });
    const pp = A.passwordProblem(b.nueva);
    if (pp) return json(res, 400, { error: pp });
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(A.hashPassword(b.nueva), u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    const token = A.createSession(db, u.id);
    return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookies(req, token) });
  }

  if (pathname === '/api/auth/recuperar' && method === 'POST') {
    if (!mailConfigured()) return json(res, 503, { error: 'La recuperación de contraseña no está disponible por ahora.' });
    const b = await readJson(req);
    const email = A.normalizeEmail(b.email);
    const key = 'rst:' + A.clientIp(req);
    if (!resetLimiter.check(key)) return json(res, 429, { error: 'Demasiados intentos. Espera un rato.' });
    resetLimiter.hit(key);
    const u = email && db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (u) {
      const token = A.randomToken(32);
      db.prepare('INSERT INTO password_resets (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(A.sha256(token), u.id, Date.now(), Date.now() + 3600e3);
      const link = baseUrl(req) + '/restablecer?token=' + token;
      sendMail(
        { to: u.email, subject: 'Restablece tu contraseña de Generador QR', text: `Hola:\n\nRecibimos una solicitud para restablecer tu contraseña en Generador QR.\n\nAbre este enlace (válido por 1 hora):\n${link}\n\nSi no fuiste tú, ignora este correo.\n` },
      ).catch((e) => console.error('[mail] no se pudo enviar el correo de recuperación de contraseña:', redactSecrets(e && e.message)));
    }
    return json(res, 200, { ok: true, message: 'Si existe una cuenta con ese correo, te enviamos un enlace para restablecer tu contraseña.' });
  }

  if (pathname === '/api/auth/restablecer' && method === 'POST') {
    const b = await readJson(req);
    const token = String(b.token || '');
    const row = token && token.length < 100 ? db.prepare('SELECT * FROM password_resets WHERE token_hash = ?').get(A.sha256(token)) : null;
    if (!row || row.used_at || row.expires_at < Date.now()) return json(res, 400, { error: 'El enlace no es válido o ya caducó. Pide uno nuevo.' });
    const pp = A.passwordProblem(b.password);
    if (pp) return json(res, 400, { error: pp });
    db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(A.hashPassword(b.password), row.user_id);
    db.prepare('UPDATE password_resets SET used_at = ? WHERE token_hash = ?').run(Date.now(), row.token_hash);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
    return json(res, 200, { ok: true });
  }

  // ---- QR guardados
  // ---- Límite de códigos QR gratis
  if (pathname === '/api/free' && method === 'GET') {
    return json(res, 200, FREE.status(db, freeCtx(req)));
  }
  if (pathname === '/api/free/descargar' && method === 'POST') {
    const b = await readJson(req, 4096);
    if (!FREE.validFp(b.fp)) return json(res, 400, { error: 'Solicitud inválida.' });
    const ctx = freeCtx(req);
    const extra = {};
    if (!ctx.anonId) {
      // Primera visita: se emite la cookie firmada y ya se usa para este conteo.
      const cookieValue = FREE.newAnonCookie(SECRET);
      ctx.anonId = cookieValue.split('.')[0];
      extra['Set-Cookie'] = FREE.anonCookieHeader(cookieValue, A.isSecure(req));
    }
    const out = FREE.authorize(db, SECRET, ctx, b.fp);
    if (!out.ok) {
      return json(res, 402, Object.assign({ error: 'Ya usaste tus ' + out.limit + ' códigos gratis. Suscríbete para generar más.', code: 'limite_gratis', upgrade: true }, out), extra);
    }
    return json(res, 200, out, extra);
  }

  if (pathname === '/api/links' || pathname.startsWith('/api/links/')) return linksApi(req, res, pathname, url, method);
  if (pathname.startsWith('/api/chat/')) return chatApi(req, res, pathname, url, method);

  if (pathname === '/api/qr' && method === 'GET') {
    const u = requireUser(req, res); if (!u) return;
    const rows = db.prepare(`SELECT q.*, (SELECT COUNT(*) FROM scans s WHERE s.qr_id = q.id) AS scans FROM qr_codes q WHERE q.user_id = ? ORDER BY q.updated_at DESC`).all(u.id);
    const base = baseUrl(req);
    return json(res, 200, { items: rows.map((r) => qrRow(r, base)), pro: A.isPro(u) });
  }

  if (pathname === '/api/qr' && method === 'POST') {
    const u = requireUser(req, res); if (!u) return;
    const b = await readJson(req, 1024 * 1024);
    const kind = b.kind === 'dynamic' ? 'dynamic' : 'static';
    const pro = A.isPro(u);
    const name = cleanText(b.name, 80) || (kind === 'dynamic' ? 'QR dinámico' : 'QR guardado');
    const folder = cleanText(b.folder, 40);
    const design = JSON.stringify(sanitizeDesign(b.design));
    const now = Date.now();
    if (kind === 'dynamic') {
      const count = db.prepare("SELECT COUNT(*) c FROM qr_codes WHERE user_id = ? AND kind = 'dynamic'").get(u.id).c;
      const limit = pro ? proDynamicLimit() : dynamicLimit();
      if (count >= limit) {
        return json(res, 402, { error: pro ? 'Llegaste al límite de códigos dinámicos.' : 'Los códigos QR dinámicos son parte del plan Pro.', upgrade: !pro });
      }
      const dest = validDestination(b.destination);
      if (!dest) return json(res, 400, { error: 'Escribe un destino válido que empiece con https:// o http://' });
      let code;
      for (let i = 0; i < 10; i++) { const c = newCode(); if (!LK.codeTaken(db, c)) { code = c; break; } }
      if (!code) return json(res, 500, { error: 'No se pudo generar el código. Inténtalo de nuevo.' });
      const r = db.prepare("INSERT INTO qr_codes (user_id, kind, name, folder, code, destination, design, created_at, updated_at) VALUES (?, 'dynamic', ?, ?, ?, ?, ?, ?, ?)").run(u.id, name, folder, code, dest, design, now, now);
      const row = db.prepare('SELECT *, 0 AS scans FROM qr_codes WHERE id = ?').get(Number(r.lastInsertRowid));
      return json(res, 201, { item: qrRow(row, baseUrl(req)) });
    }
    if (!pro) return json(res, 402, { error: 'Guardar códigos QR en tu panel es parte del plan Pro.', upgrade: true });
    const content = String(b.content || '').slice(0, 3000);
    if (!content) return json(res, 400, { error: 'Falta el contenido del código QR.' });
    const r = db.prepare("INSERT INTO qr_codes (user_id, kind, name, folder, content, design, created_at, updated_at) VALUES (?, 'static', ?, ?, ?, ?, ?, ?)").run(u.id, name, folder, content, design, now, now);
    const row = db.prepare('SELECT *, 0 AS scans FROM qr_codes WHERE id = ?').get(Number(r.lastInsertRowid));
    return json(res, 201, { item: qrRow(row, baseUrl(req)) });
  }

  const mQr = /^\/api\/qr\/(\d+)(\/stats)?$/.exec(pathname);
  if (mQr) {
    const u = requireUser(req, res); if (!u) return;
    const row = db.prepare('SELECT * FROM qr_codes WHERE id = ? AND user_id = ?').get(Number(mQr[1]), u.id);
    if (!row) return json(res, 404, { error: 'No encontramos ese código QR.' });
    if (mQr[2] === '/stats' && method === 'GET') {
      const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 30, 1), 365);
      const since = Date.now() - days * 864e5;
      const total = db.prepare('SELECT COUNT(*) c FROM scans WHERE qr_id = ?').get(row.id).c;
      const period = db.prepare('SELECT COUNT(*) c FROM scans WHERE qr_id = ? AND ts >= ?').get(row.id, since).c;
      const uniques = db.prepare('SELECT COUNT(DISTINCT visitor_hash) c FROM scans WHERE qr_id = ? AND ts >= ?').get(row.id, since).c;
      const byDay = new Map(db.prepare('SELECT day, COUNT(*) c FROM scans WHERE qr_id = ? AND ts >= ? GROUP BY day').all(row.id, since).map((r) => [r.day, r.c]));
      const series = [];
      for (let i = days - 1; i >= 0; i--) { const d = AN.dayKey(Date.now() - i * 864e5); series.push({ day: d, count: byDay.get(d) || 0 }); }
      const top = (col) => db.prepare(`SELECT COALESCE(NULLIF(${col}, ''), 'Desconocido') AS name, COUNT(*) AS count FROM scans WHERE qr_id = ? AND ts >= ? GROUP BY 1 ORDER BY 2 DESC LIMIT 10`).all(row.id, since);
      return json(res, 200, { total, period, uniques, days, series, countries: top('country'), cities: top('city'), devices: top('device'), os: top('os') });
    }
    if (method === 'PATCH' || method === 'PUT') {
      const b = await readJson(req, 1024 * 1024);
      const upd = { name: row.name, folder: row.folder, destination: row.destination, design: row.design, paused: row.paused, content: row.content };
      if (b.name !== undefined) upd.name = cleanText(b.name, 80) || row.name;
      if (b.folder !== undefined) upd.folder = cleanText(b.folder, 40);
      if (b.design !== undefined) upd.design = JSON.stringify(sanitizeDesign(b.design));
      if (b.paused !== undefined) upd.paused = b.paused ? 1 : 0;
      if (b.destination !== undefined) {
        if (row.kind !== 'dynamic') return json(res, 400, { error: 'Solo los códigos dinámicos tienen destino editable.' });
        if (!A.isPro(u)) return json(res, 402, { error: 'Editar el destino de un QR dinámico requiere el plan Pro.', upgrade: true });
        const dest = validDestination(b.destination);
        if (!dest) return json(res, 400, { error: 'Escribe un destino válido que empiece con https:// o http://' });
        upd.destination = dest;
      }
      db.prepare('UPDATE qr_codes SET name = ?, folder = ?, destination = ?, design = ?, paused = ?, updated_at = ? WHERE id = ?').run(upd.name, upd.folder, upd.destination, upd.design, upd.paused, Date.now(), row.id);
      const fresh = db.prepare('SELECT q.*, (SELECT COUNT(*) FROM scans s WHERE s.qr_id = q.id) AS scans FROM qr_codes q WHERE q.id = ?').get(row.id);
      return json(res, 200, { item: qrRow(fresh, baseUrl(req)) });
    }
    if (method === 'DELETE') {
      db.prepare('DELETE FROM qr_codes WHERE id = ?').run(row.id);
      return json(res, 200, { ok: true });
    }
  }

  // ---- Facturación
  if (pathname === '/api/billing/checkout' && method === 'POST') {
    const u = requireUser(req, res); if (!u) return;
    if (!stripe) return json(res, 503, { error: 'Los pagos no están disponibles por ahora. Inténtalo más tarde.' });
    const b = await readJson(req);
    const interval = ['month', 'quarter', 'year'].includes(b.interval) ? b.interval : 'month';
    const prices = billing.pricesFromEnvOrDb(db);
    const price = prices[interval];
    if (!price) return json(res, 503, { error: 'Los pagos no están disponibles por ahora. Inténtalo más tarde.' });
    if (A.isPro(u) && u.sub_id) return json(res, 409, { error: 'Ya tienes una suscripción Pro activa. Adminístrala desde tu cuenta.' });
    const base = baseUrl(req);
    const params = {
      mode: 'subscription',
      line_items: [{ price, quantity: 1 }],
      success_url: base + '/cuenta?pago=ok&session_id={CHECKOUT_SESSION_ID}',
      cancel_url: base + '/precios?pago=cancelado',
      client_reference_id: String(u.id),
      locale: 'es-419',
      metadata: { user_id: String(u.id), app: billing.APP },
      subscription_data: { metadata: { user_id: String(u.id), app: billing.APP } },
      allow_promotion_codes: true,
    };
    if (u.stripe_customer_id) params.customer = u.stripe_customer_id;
    else params.customer_email = u.email;
    try {
      const s = await stripe.createCheckoutSession(params);
      return json(res, 200, { url: s.url });
    } catch (e) {
      console.error('[stripe] checkout:', e.message);
      return json(res, 502, { error: 'No pudimos abrir el pago. Inténtalo de nuevo en unos minutos.' });
    }
  }

  if (pathname === '/api/billing/portal' && method === 'POST') {
    const u = requireUser(req, res); if (!u) return;
    if (!stripe) return json(res, 503, { error: 'El portal de pagos no está disponible por ahora.' });
    if (!u.stripe_customer_id) return json(res, 400, { error: 'Todavía no tienes pagos registrados.' });
    const params = { customer: u.stripe_customer_id, return_url: baseUrl(req) + '/cuenta', locale: 'es-419' };
    const cfg = getSetting(db, 'stripe_portal_config');
    if (cfg) params.configuration = cfg;
    try {
      const s = await stripe.createPortalSession(params);
      return json(res, 200, { url: s.url });
    } catch (e) {
      console.error('[stripe] portal:', e.message);
      return json(res, 502, { error: 'No pudimos abrir el portal de pagos. Inténtalo más tarde.' });
    }
  }

  if (pathname === '/api/billing/sync' && method === 'POST') {
    // Al volver de Stripe Checkout: confirma la sesión directamente con Stripe (por si el webhook tarda).
    const u = requireUser(req, res); if (!u) return;
    const b = await readJson(req);
    const sid = String(b.session_id || '');
    if (!stripe || !/^cs_(test_|live_)?[A-Za-z0-9]+$/.test(sid)) return json(res, 200, { user: publicUser(u) });
    try {
      const s = await stripe.retrieveCheckoutSession(sid);
      const owner = Number(s.client_reference_id || (s.metadata && s.metadata.user_id));
      if (owner === u.id && s.mode === 'subscription') {
        const customer = typeof s.customer === 'string' ? s.customer : s.customer && s.customer.id;
        if (customer) db.prepare('UPDATE users SET stripe_customer_id = COALESCE(stripe_customer_id, ?) WHERE id = ?').run(customer, u.id);
        const subId = typeof s.subscription === 'string' ? s.subscription : s.subscription && s.subscription.id;
        if (subId) applySubscription(await stripe.retrieveSubscription(subId), customer);
      }
    } catch (e) { console.error('[stripe] sync:', e.message); }
    return json(res, 200, { user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(u.id)) });
  }

  // Operaciones de administración (solo si OPS_TOKEN está configurado): dar/quitar Pro de prueba y borrar cuentas de prueba.
  // ---- Panel de administración (solo correos en ADMIN_EMAILS)
  if (pathname === '/api/admin' || pathname.startsWith('/api/admin/')) {
    const admin = A.sessionUser(db, req);
    if (!admin) return json(res, 401, { error: 'Inicia sesión.' });
    if (!ADM.isAdmin(admin)) return json(res, 404, { error: 'No encontrado' });

    // La IP del administrador es la de la conexión. X-Redsa-Visitor-Ip no se usa en /api/admin ni en /smartchat.
    NOTIF.noteAdminIp(FREE.ipHash(SECRET, A.clientIp(req)));
    if (pathname === '/api/admin/push' && method === 'GET') {
      return json(res, 200, { supported: NOTIF.available(), publicKey: NOTIF.publicKey, devices: NOTIF.countSubscriptions(), deviceList: NOTIF.deviceList(), settings: NOTIF.settings(), stats: NOTIF.visitStats(), visitDiag: NOTIF.visitDiag() });
    }
    if (pathname === '/api/admin/visits' && method === 'GET') return json(res, 200, { stats: NOTIF.visitStats(), visits: NOTIF.recentVisits(100), showBots: chatset.showBots() });
    if (pathname === '/api/admin/events' && method === 'GET') return sseAttach(req, res);
    if (pathname === '/api/admin/push/subscribe' && method === 'POST') {
      const b = await readJson(req, 4096);
      if (!NOTIF.addSubscription(b.subscription, { userId: admin.id, ua: req.headers['user-agent'] })) return json(res, 400, { error: 'Suscripción inválida.' });
      return json(res, 201, { ok: true, devices: NOTIF.countSubscriptions() });
    }
    if (pathname === '/api/admin/push/unsubscribe' && method === 'POST') {
      const b = await readJson(req, 2048);
      NOTIF.removeSubscription(b.endpoint);
      return json(res, 200, { ok: true, devices: NOTIF.countSubscriptions() });
    }
    if (pathname === '/api/admin/push/settings' && method === 'POST') {
      const b = await readJson(req, 1024);
      const cur = NOTIF.settings();
      NOTIF.saveSettings({ visits: b.visits === undefined ? cur.visits : !!b.visits, chat: b.chat === undefined ? cur.chat : !!b.chat });
      return json(res, 200, { ok: true, settings: NOTIF.settings() });
    }
    if (pathname === '/api/admin/push/test' && method === 'POST') {
      if (!NOTIF.countSubscriptions()) return json(res, 400, { error: 'Primero activa las notificaciones en este dispositivo.' });
      const r = await NOTIF.sendTest();
      return json(res, 200, r);
    }
    // Ajustes del chat (pestaña Ajustes de Smart Chat)
    if (pathname === '/api/admin/chat-settings' && method === 'GET') {
      return json(res, 200, Object.assign(chatset.adminInfo(), { email: admin.email, push: NOTIF.settings(), project: 'www.qr-generador.com' }));
    }
    if (pathname === '/api/admin/chat-settings' && (method === 'POST' || method === 'PUT')) {
      const b = await readJson(req, 400 * 1024);
      const err = chatset.update(b);
      if (err) return json(res, 400, { error: err });
      return json(res, 200, Object.assign(chatset.adminInfo(), { email: admin.email, push: NOTIF.settings(), project: 'www.qr-generador.com' }));
    }
    if (pathname === '/api/admin/summary' && method === 'GET') return json(res, 200, ADM.summary(db));
    if (pathname === '/api/admin/users' && method === 'GET') return json(res, 200, { users: ADM.listUsers(db, url.searchParams.get('q') || '') });
    if (pathname === '/api/admin/payments' && method === 'GET') return json(res, 200, await ADM.recentPayments(db, stripe));
    if (pathname === '/api/admin/chat' && method === 'GET') {
      setSetting(db, 'chat_admin_seen', Date.now());
      return json(res, 200, Object.assign(CHAT.list(db), { adminOnline: true }));
    }
    function visitorDetailsPayload(visitor) {
      const originConv = CHAT.getByVisitor(db, visitor);
      const origin = originConv ? NOTIF.chatOrigin(originConv) : null;
      const vis = CHAT.getVisitor(db, visitor);
      const cc = (vis && vis.cc) || (origin && origin.cc) || '';
      const place = origin && origin.place ? origin.place : (cc ? GEO.placeText({ city: vis && vis.city, region: vis && vis.region, country: cc }) : '');
      const d = CHAT.details(db, visitor, place);
      if (!d) return null;
      d.flag = (origin && origin.flag) || GEO.flagEmoji(cc);
      d.country = (origin && origin.country) || (cc ? GEO.countryName(cc) : '');
      d.defaultAgent = chatset.name();
      if (!d.ip && origin && origin.ip) d.ip = origin.ip;
      return d;
    }
    const mDet = /^\/api\/admin\/chat\/(\d+)\/details$/.exec(pathname);
    if (mDet && method === 'GET') {
      const visitor = CHAT.visitorIdForConv(db, Number(mDet[1]));
      if (!visitor) return json(res, 404, { error: 'No encontramos esa conversación.' });
      const d = visitorDetailsPayload(visitor);
      if (!d) return json(res, 404, { error: 'No encontramos ese visitante.' });
      return json(res, 200, d);
    }
    const mVis = /^\/api\/admin\/visitors\/([a-f0-9]{32})$/.exec(pathname);
    if (mVis) {
      const visitor = mVis[1];
      if (method === 'GET') {
        const d = visitorDetailsPayload(visitor);
        if (!d) return json(res, 404, { error: 'No encontramos ese visitante.' });
        return json(res, 200, d);
      }
      if (method === 'PATCH' || method === 'POST') {
        const b = await readJson(req, 4096);
        if (!CHAT.getVisitor(db, visitor) && !CHAT.getByVisitor(db, visitor)) CHAT.upsertVisitor(db, visitor, {});
        const out = CHAT.updateVisitorAdmin(db, visitor, b);
        if (out.error) return json(res, 400, { error: out.error });
        return json(res, 200, visitorDetailsPayload(visitor));
      }
    }
    const mNotes = /^\/api\/admin\/visitors\/([a-f0-9]{32})\/notes$/.exec(pathname);
    if (mNotes && method === 'POST') {
      const b = await readJson(req, 4096);
      const note = CHAT.addNote(db, mNotes[1], b.body);
      if (!note) return json(res, 400, { error: 'Escribe una nota.' });
      return json(res, 201, { note, notes: CHAT.notes(db, mNotes[1]) });
    }
    const mNote = /^\/api\/admin\/notes\/(\d+)$/.exec(pathname);
    if (mNote) {
      const note = CHAT.getNote(db, Number(mNote[1]));
      if (!note) return json(res, 404, { error: 'No encontramos esa nota.' });
      if (method === 'PATCH' || method === 'POST') {
        const b = await readJson(req, 4096);
        const upd = CHAT.updateNote(db, note.id, b.body);
        if (!upd) return json(res, 400, { error: 'Escribe una nota.' });
        return json(res, 200, { note: upd, notes: CHAT.notes(db, note.visitor_id) });
      }
      if (method === 'DELETE') {
        CHAT.deleteNote(db, note.id);
        return json(res, 200, { ok: true, notes: CHAT.notes(db, note.visitor_id) });
      }
    }
    const mC = /^\/api\/admin\/chat\/(\d+)(\/reply)?$/.exec(pathname);
    if (mC) {
      setSetting(db, 'chat_admin_seen', Date.now());
      const conv = CHAT.getForAdmin(db, Number(mC[1]));
      if (!conv) return json(res, 404, { error: 'No encontramos esa conversación.' });
      if (!mC[2] && method === 'GET') {
        const after = Number(url.searchParams.get('after')) || 0;
        if (conv.unread_admin) db.prepare('UPDATE chat_conversations SET unread_admin = 0 WHERE id = ?').run(conv.id);
        return json(res, 200, { conversation: Object.assign(CHAT.adminRow(conv), { origin: NOTIF.chatOrigin(conv) }), messages: CHAT.messages(db, conv.id, after) });
      }
      if (mC[2] && method === 'POST') {
        const b = await readJson(req, 8192);
        const text = CHAT.cleanText(b.text);
        if (!text) return json(res, 400, { error: 'Escribe una respuesta.' });
        if (text.length > 4000) return json(res, 400, { error: 'La respuesta es demasiado larga.' });
        const msg = CHAT.addMessage(db, conv, 'admin', text);
        db.prepare('UPDATE chat_conversations SET unread_admin = 0 WHERE id = ?').run(conv.id);
        return json(res, 201, { message: msg });
      }
      if (!mC[2] && (method === 'PATCH' || method === 'POST')) {
        const b = await readJson(req, 4096);
        db.prepare('UPDATE chat_conversations SET closed = ? WHERE id = ?').run(b.closed ? 1 : 0, conv.id);
        return json(res, 200, { ok: true, closed: !!b.closed });
      }
      if (!mC[2] && method === 'DELETE') { db.prepare('DELETE FROM chat_conversations WHERE id = ?').run(conv.id); return json(res, 200, { ok: true }); }
    }
    if (pathname === '/api/admin/links' && method === 'GET') return json(res, 200, { links: LK.adminList(db, url.searchParams.get('q') || '').map((r) => ({ id: r.id, code: r.code, shortUrl: baseUrl(req) + '/r/' + r.code, destination: r.destination, custom: !!r.custom, disabled: !!r.disabled, reason: r.disabled_reason || '', owner: r.email || '(sin cuenta)', clicks: r.clicks, createdAt: r.created_at })) });
    const mL = /^\/api\/admin\/links\/(\d+)$/.exec(pathname);
    if (mL) {
      const lrow = db.prepare('SELECT * FROM links WHERE id = ?').get(Number(mL[1]));
      if (!lrow) return json(res, 404, { error: 'No encontramos ese enlace.' });
      if (method === 'POST') {
        const b = await readJson(req, 4096);
        const dis = b.disabled ? 1 : 0;
        db.prepare('UPDATE links SET disabled = ?, disabled_reason = ?, updated_at = ? WHERE id = ?').run(dis, dis ? cleanText(b.reason, 200) || 'Desactivado por el administrador' : null, Date.now(), lrow.id);
        return json(res, 200, { ok: true, disabled: !!dis });
      }
      if (method === 'DELETE') { db.prepare('DELETE FROM links WHERE id = ?').run(lrow.id); return json(res, 200, { ok: true }); }
    }

    const mU = /^\/api\/admin\/users\/(\d+)(\/pro)?$/.exec(pathname);
    if (mU) {
      const target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(mU[1]));
      if (!target) return json(res, 404, { error: 'No encontramos ese usuario.' });
      if (mU[2] === '/pro' && method === 'POST') {
        const b = await readJson(req);
        db.prepare('UPDATE users SET manual_pro = ? WHERE id = ?').run(b.manual ? 1 : 0, target.id);
        return json(res, 200, { ok: true, users: ADM.listUsers(db, target.email) });
      }
      if (!mU[2] && method === 'DELETE') {
        if (target.id === admin.id) return json(res, 400, { error: 'No puedes eliminar tu propia cuenta de administrador desde aquí.' });
        const b = await readJson(req);
        if (String(b.confirm_email || '').trim().toLowerCase() !== target.email) return json(res, 400, { error: 'La confirmación no coincide con el correo del usuario.' });
        let canceled = false;
        const activeSub = target.sub_id && ['active', 'trialing', 'past_due', 'unpaid', 'incomplete'].includes(target.sub_status);
        if (activeSub) {
          if (!stripe) return json(res, 502, { error: 'El usuario tiene una suscripción activa pero Stripe no está configurado. No se eliminó.' });
          try {
            await stripe.call('DELETE', '/v1/subscriptions/' + encodeURIComponent(target.sub_id));
            canceled = true;
          } catch (e) {
            if (e.status !== 404) {
              console.error('[admin] no se pudo cancelar la suscripción:', e.message);
              return json(res, 502, { error: 'No se pudo cancelar la suscripción en Stripe, así que no se eliminó el usuario. ' + e.message });
            }
          }
        }
        db.prepare('UPDATE payments SET user_id = NULL, email = COALESCE(email, ?) WHERE user_id = ?').run(target.email, target.id);
        db.prepare('DELETE FROM users WHERE id = ?').run(target.id); // cascada: sesiones, QR y escaneos
        return json(res, 200, { ok: true, canceledSubscription: canceled });
      }
    }
    return json(res, 404, { error: 'No encontrado' });
  }

  if (pathname === '/api/ops' && method === 'POST') {
    const tok = process.env.OPS_TOKEN || '';
    const given = String(req.headers['x-ops-token'] || '');
    if (tok.length < 24 || given.length !== tok.length || !crypto.timingSafeEqual(Buffer.from(given), Buffer.from(tok))) return json(res, 404, { error: 'No encontrado' });
    const b = await readJson(req);
    const email = String(b.email || '').trim().toLowerCase();
    if (b.action === 'list') {
      return json(res, 200, { users: db.prepare('SELECT id, email, sub_status, manual_pro, stripe_customer_id FROM users ORDER BY id').all(), settings: db.prepare("SELECT key, value FROM settings WHERE key <> 'app_secret' AND key <> 'stripe_webhook_secret'").all(), billing: require.main === module ? billingInfo : null });
    }
    if (b.action === 'grant-pro' || b.action === 'revoke-pro') {
      const r = db.prepare('UPDATE users SET manual_pro = ? WHERE email = ?').run(b.action === 'grant-pro' ? 1 : 0, email);
      return json(res, 200, { changed: r.changes });
    }
    if (b.action === 'purge-free') {
      const r = db.prepare('DELETE FROM free_usage WHERE ts >= ?').run(Number(b.since) || 0);
      return json(res, 200, { changed: r.changes });
    }
    if (b.action === 'free-count') {
      return json(res, 200, db.prepare('SELECT COUNT(*) AS total, MIN(ts) AS first, MAX(ts) AS last FROM free_usage').get());
    }
    if (b.action === 'delete-user') {
      const r = db.prepare('DELETE FROM users WHERE email = ?').run(email);
      return json(res, 200, { changed: r.changes });
    }
    return json(res, 400, { error: 'Acción desconocida' });
  }

  return json(res, 404, { error: 'No encontrado' });
}

// ---------------------------------------------------------------- QR dinámico: /r/<code>
function redirectPage(title, msg) {
  return `<!DOCTYPE html><html lang="es-MX"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${title} | Generador QR</title><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="stylesheet" href="/css/styles.css"></head><body><main class="wrap notfound"><h1>${title}</h1><p>${msg}</p><p><a class="btn primary" href="/">Ir al generador de códigos QR</a></p></main></body></html>`;
}

function handleShortLink(req, res, code) {
  if (!/^[a-z0-9][a-z0-9-]{2,39}$/.test(code)) return serveFile(res, '404.html', 404);
  const row = /^[a-z0-9]{4,32}$/.test(code)
    ? db.prepare(`SELECT q.*, u.manual_pro, u.sub_status, u.sub_period_end FROM qr_codes q JOIN users u ON u.id = q.user_id WHERE q.code = ? AND q.kind = 'dynamic'`).get(code)
    : null;
  if (!row) return handleShortenedLink(req, res, code);
  if (row.paused || !A.isPro(row)) {
    return send(res, 410, redirectPage('Código QR pausado', 'Este código QR dinámico está pausado por su propietario.'), TYPES['.html'], { 'Cache-Control': 'no-store' });
  }
  const dest = validDestination(row.destination);
  if (!dest) return send(res, 404, redirectPage('Sin destino', 'Este código QR no tiene un destino configurado.'), TYPES['.html'], { 'Cache-Control': 'no-store' });
  // Registrar el escaneo sin retrasar la redirección y sin guardar la IP.
  const ip = A.clientIp(req);
  const ua = String(req.headers['user-agent'] || '');
  const parsed = AN.parseUA(ua);
  if (req.method === 'GET' && !parsed.bot) {
    const day = AN.dayKey();
    const vh = AN.visitorHash(SECRET, ip, ua, day);
    AN.lookupGeo(ip).then((geo) => {
      try {
        db.prepare('INSERT INTO scans (qr_id, ts, day, country, city, device, os, visitor_hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(row.id, Date.now(), day, geo.country, geo.city, parsed.device, parsed.os, vh);
      } catch { /* el QR pudo borrarse */ }
    });
  }
  res.writeHead(302, { Location: dest, 'Cache-Control': 'no-store, private', 'X-Robots-Tag': 'noindex' });
  res.end();
}

// Enlaces del acortador (/r/<código o nombre personalizado>). 302 para poder editar el destino; nunca se indexan.
function handleShortenedLink(req, res, code) {
  const nf = () => send(res, 404, redirectPage('Enlace no encontrado', 'Este enlace no existe o fue eliminado.'), TYPES['.html'], { 'Cache-Control': 'no-store' });
  const lk = db.prepare('SELECT * FROM links WHERE code = ?').get(code);
  if (!lk) return nf();
  const warn = () => send(res, 410, redirectPage('Enlace desactivado', 'Este enlace fue desactivado por posible abuso o por incumplir las reglas del servicio. No continúes hacia el destino. Si crees que es un error, escríbenos desde esimgo.mx.'), TYPES['.html'], { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' });
  if (lk.disabled) return warn();
  const v = LK.validateDestination(lk.destination, ownLinkHosts(req));
  if (!v.ok) return warn();
  const ua = String(req.headers['user-agent'] || '');
  const parsed = AN.parseUA(ua);
  if (req.method === 'GET' && !parsed.bot) {
    try {
      const day = AN.dayKey();
      LK.recordClick(db, lk.id, { day, country: LK.countryFromHeaders(req.headers), device: parsed.device, os: parsed.os, referrer: LK.referrerHost(req.headers), visitorHash: AN.visitorHash(SECRET, A.clientIp(req), ua, day) });
    } catch { /* el enlace pudo borrarse */ }
  }
  res.writeHead(302, { Location: v.url, 'Cache-Control': 'no-store, private', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' });
  res.end();
}

// ---------------------------------------------------------------- Servidor
const LEGACY_HOSTS = new Set(String(process.env.LEGACY_REDIRECT_HOSTS || 'generador-qr-production.up.railway.app').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean));
const ANDROID_PACKAGE = process.env.ANDROID_PACKAGE || 'com.qrgenerador.app';
const ADMIN_ANDROID_PACKAGE = process.env.ADMIN_ANDROID_PACKAGE || 'com.smartchat.panel'; // app Smart Chat (solo APK directo)
// Huella SHA-256 de la llave de subida (upload key) de la app Android. La de Google Play App Signing va en ASSETLINKS_SHA256.
const ANDROID_UPLOAD_SHA256 = 'B9:C8:95:CC:99:FE:DA:D4:03:E5:BD:09:46:0F:A7:72:D0:06:AE:C3:80:12:73:2D:50:50:8B:7C:9C:B6:9C:46';
function assetLinks() {
  const clean = (list) => list.map((f) => f.trim().toUpperCase()).filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f));
  const fps = clean([ANDROID_UPLOAD_SHA256, ...String(process.env.ASSETLINKS_SHA256 || '').split(',')]);
  // App Smart Chat (solo instalación directa del APK, firmada con la misma llave de subida).
  const adminFps = clean([ANDROID_UPLOAD_SHA256, ...String(process.env.ADMIN_ASSETLINKS_SHA256 || '').split(',')]);
  return [
    { relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: ANDROID_PACKAGE, sha256_cert_fingerprints: [...new Set(fps)] } },
    { relation: ['delegate_permission/common.handle_all_urls'], target: { namespace: 'android_app', package_name: ADMIN_ANDROID_PACKAGE, sha256_cert_fingerprints: [...new Set(adminFps)] } },
  ];
}
const APEX_REDIRECTS = new Set(String(process.env.APEX_REDIRECT_HOSTS || 'qr-generador.com').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean));

async function handler(req, res) {
  securityHeaders(res);
  let url, pathname;
  try { url = new URL(req.url, 'http://x'); pathname = decodeURIComponent(url.pathname); } catch { return send(res, 400, 'Solicitud inválida', 'text/plain; charset=utf-8'); }
  if (pathname.includes('\0') || pathname.split('/').includes('..')) return send(res, 404, 'No encontrado', 'text/plain; charset=utf-8');

  // Los endpoints (/api/*) y los enlaces cortos (/r/*) nunca deben indexarse.
  if (pathname.startsWith('/api/') || pathname.startsWith('/r/')) res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  // Dominio antiguo (railway.app): las páginas hacen 301 al dominio público para no duplicar contenido en Google.
  // NO se redirige /api/* (el webhook de Stripe apunta aquí), /r/* (QR ya impresos) ni /health (healthcheck).
  if ((req.method === 'GET' || req.method === 'HEAD') && !pathname.startsWith('/api/') && !pathname.startsWith('/r/') && pathname !== '/health') {
    const reqHost0 = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
    const pub = billing.publicUrl();
    if (pub && LEGACY_HOSTS.has(reqHost0)) {
      let pubHost = '';
      try { pubHost = new URL(pub).host.toLowerCase(); } catch { /* PUBLIC_URL inválida: no redirigir */ }
      if (pubHost && pubHost !== reqHost0) return redirect(res, pub + (req.url || '/'), 301);
    }
  }

  // Dominio raíz qr-generador.com -> www.qr-generador.com (301). El dominio railway.app NO se redirige:
  // ahí viven el webhook de Stripe y los QR dinámicos ya impresos.
  if (req.method === 'GET' || req.method === 'HEAD') {
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase().replace(/:\d+$/, '');
    if (APEX_REDIRECTS.has(reqHost)) return redirect(res, 'https://www.' + reqHost + (req.url || '/'), 301);
  }

  // Foto del agente del chat (Ajustes de Smart Chat), visible para los visitantes en el widget.
  if (pathname === '/chat/avatar' && (req.method === 'GET' || req.method === 'HEAD')) {
    const av = chatset.avatar();
    if (!av) return send(res, 404, 'Sin foto', 'text/plain; charset=utf-8');
    return send(res, 200, av.buf, av.type, { 'Cache-Control': 'public, max-age=300' });
  }

  if (pathname.startsWith('/api/')) {
    if (!['GET', 'HEAD', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method)) return json(res, 405, { error: 'Método no permitido' });
    try { return await api(req, res, pathname, url); } catch (e) {
      if (e && e.status) return json(res, e.status, { error: e.status === 413 ? 'La solicitud es demasiado grande.' : 'Solicitud inválida.' });
      console.error('[api] error:', e && e.message);
      return json(res, 500, { error: 'Error interno.' });
    }
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Método no permitido', 'text/plain; charset=utf-8', { Allow: 'GET, HEAD' });

  // Digital Asset Links: permite que la app Android (Trusted Web Activity) abra el sitio sin barra de URL.
  // ASSETLINKS_SHA256 agrega huellas extra separadas por coma (p. ej. la llave de firma de Google Play).
  if (pathname === '/.well-known/assetlinks.json') {
    return send(res, 200, JSON.stringify(assetLinks(), null, 2) + '\n', 'application/json; charset=utf-8', { 'Cache-Control': 'public, max-age=300', 'Access-Control-Allow-Origin': '*' });
  }
  if (pathname === '/sw.js') {
    return fs.readFile(path.join(PUBLIC_DIR, 'sw.js'), (err, data) => {
      if (err) return send(res, 404, 'No encontrado', 'text/plain; charset=utf-8');
      send(res, 200, data, TYPES['.js'], { 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' });
    });
  }
  // ---- Smart Chat: app independiente del administrador (mensajes, visitas y avisos). Rutas propias, sin la marca del generador.
  if (pathname === '/smartchat' || pathname === '/smartchat/') {
    const u = A.sessionUser(db, req);
    if (!u) return redirect(res, '/smartchat/login', 302);
    if (!ADM.isAdmin(u)) return redirect(res, '/smartchat/login?e=1', 302);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('Cache-Control', 'no-store');
    return serveFile(res, 'smartchat/app.html');
  }
  if (pathname === '/smartchat/login') {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return serveFile(res, 'smartchat/login.html');
  }
  if (pathname === '/smartchat/app.html' || pathname === '/smartchat/login.html') return redirect(res, '/smartchat/', 301);
  if (pathname === '/smartchat/sw.js') {
    return fs.readFile(path.join(PUBLIC_DIR, 'smartchat', 'sw.js'), (err, data) => {
      if (err) return send(res, 404, 'No encontrado', 'text/plain; charset=utf-8');
      send(res, 200, data, TYPES['.js'], { 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/smartchat/' });
    });
  }
  if (pathname === '/admin-sw.js') {
    return fs.readFile(path.join(PUBLIC_DIR, 'admin-sw.js'), (err, data) => {
      if (err) return send(res, 404, 'No encontrado', 'text/plain; charset=utf-8');
      send(res, 200, data, TYPES['.js'], { 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/admin' });
    });
  }
  if (pathname === '/health') return send(res, 200, JSON.stringify({ ok: true }), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store' });
  const mR = /^\/r\/([^/]+)\/?$/.exec(pathname);
  if (mR) return handleShortLink(req, res, mR[1]);
  if (pathname === '/index.html') return redirect(res, '/', 301);
  if (SEO.BY_PATH.has(pathname)) return serveHtml(req, res, 'index.html', 200, SEO.BY_PATH.get(pathname));
  if (pathname === '/admin' || pathname === '/admin.html') {
    const u = A.sessionUser(db, req);
    if (!u) return redirect(res, '/login?next=/admin', 302);
    if (!ADM.isAdmin(u)) return serveFile(res, '404.html', 404);
    if (pathname === '/admin.html') return redirect(res, '/admin', 301);
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    return serveFile(res, 'admin.html');
  }
  if (PAGES[pathname]) return serveHtml(req, res, PAGES[pathname]);
  if (pathname.length > 1 && pathname.endsWith('/')) {
    const trimmed = pathname.replace(/\/+$/, '');
    if (PAGES[trimmed] || SEO.BY_PATH.has(trimmed)) return redirect(res, trimmed, 301);
  }
  if (pathname.endsWith('.html')) {
    const clean = pathname.slice(0, -5);
    if (PAGES[clean]) return redirect(res, clean, 301);
  }
  if (pathname === '/robots.txt') {
    return send(res, 200, 'User-agent: *\nAllow: /\nDisallow: /panel\nDisallow: /cuenta\nDisallow: /admin\nDisallow: /smartchat\nDisallow: /r/\nDisallow: /api/\n\nSitemap: ' + baseUrl(req) + '/sitemap.xml\n', 'text/plain; charset=utf-8');
  }
  if (pathname === '/sitemap.xml') {
    const base = baseUrl(req);
    const urls = [['/', '1.0'], ...SEO.LANDINGS.map((l) => [l.path, '0.8']), ['/acortador', '0.8'], ['/precios', '0.8'], ['/guias', '0.7'], ['/guias/menus-restaurante', '0.6'], ['/guias/wifi-negocios', '0.6'], ['/guias/whatsapp-ventas', '0.6'], ['/guias/impresion-y-errores', '0.6'], ['/guias/seguridad-qr', '0.6'], ['/contacto', '0.4'], ['/acerca', '0.4'], ['/terminos', '0.3'], ['/privacidad', '0.3']];
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + urls.map(([p, pr]) => `  <url>\n    <loc>${base}${p}</loc>\n    <changefreq>monthly</changefreq>\n    <priority>${pr}</priority>\n  </url>`).join('\n') + '\n</urlset>\n';
    return send(res, 200, xml, 'application/xml; charset=utf-8');
  }
  const rel = pathname.replace(/^\/+/, '');
  const file = path.join(PUBLIC_DIR, rel);
  if (file.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return serveFile(res, rel);
  return serveFile(res, '404.html', 404);
}

const server = http.createServer((req, res) => { handler(req, res).catch(() => { try { res.writeHead(500); res.end(); } catch { /* cerrado */ } }); });
server.on('close', () => {
  for (const client of sseClients) { try { client.end(); } catch { /* ya cerrado */ } }
  sseClients.clear();
});

let billingInfo = null;
if (require.main === module) {
  server.listen(PORT, HOST, () => console.log(`[generador-qr] escuchando en http://${HOST}:${PORT}`));
  billing.setupBilling(db).then((info) => { billingInfo = info; }).catch((e) => console.error('[stripe] configuración:', e.message));
  setInterval(() => {
    const now = Date.now();
    try {
      db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
      db.prepare('DELETE FROM password_resets WHERE expires_at < ?').run(now - 864e5);
      db.prepare('DELETE FROM stripe_events WHERE received_at < ?').run(now - 30 * 864e5);
    } catch { /* ignorar */ }
  }, 3600e3).unref();
}
module.exports = { server, baseUrl, db, notifier: NOTIF, getBillingInfo: () => billingInfo };
