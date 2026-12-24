'use strict';
// www.redsaseo.com reenvía el chat (y, si quiere, las visitas) desde su servidor.
// La conexión llega siempre con la IP de ese servidor. La IP del visitante viaja en
// X-Redsa-Visitor-Ip y solo se usa si X-Redsa-Chat-Proxy coincide con SMART_CHAT_PROXY_SECRET
// y X-Redsa-Site es este sitio. Esas cabeceras no se consultan en /api/admin ni en /smartchat.
const crypto = require('node:crypto');
const net = require('node:net');
const GEO = require('./geo');

const SITE = 'www.redsaseo.com';
// Mismo criterio que el proxy de redsaseo: 16 a 200 caracteres imprimibles, sin espacios.
const SECRET_RE = /^[\x21-\x7e]{16,200}$/;
const VISIT_PATHS = new Set(['/', '/privacidad', '/privacidad.html', '/terminos', '/terminos.html']);
const DOWNLOAD_PATH_RE = /^\/descargas\/[A-Za-z0-9][A-Za-z0-9._-]{0,80}$/;
const VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,19}$/;
const TITLE_RE = /^[\p{L}\p{N} .,_+\-()]+$/u;

function header(req, name) {
  const v = req.headers[name];
  return typeof v === 'string' ? v : '';
}

function configuredSecret() {
  const s = String(process.env.SMART_CHAT_PROXY_SECRET || '');
  return SECRET_RE.test(s) ? s : '';
}

// Los digest tienen siempre 32 bytes, así la comparación no depende de la longitud del secreto.
function secretsMatch(provided, expected) {
  const ha = crypto.createHash('sha256').update(String(provided)).digest();
  const hb = crypto.createHash('sha256').update(String(expected)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function authorized(req) {
  const expected = configuredSecret();
  if (!expected) return false;
  return secretsMatch(header(req, 'x-redsa-chat-proxy'), expected);
}

function trustedSite(req) {
  return authorized(req) && header(req, 'x-redsa-site') === SITE;
}

function validIp(raw) {
  const s = GEO.normalizeIp(String(raw || '').trim());
  if (!s || s.length > 64) return '';
  return net.isIP(s) ? s : '';
}

// IP para límites y ubicación. Sin secreto, con secreto incorrecto o con IP inválida, se queda la IP de la conexión.
function limitIp(req, fallback) {
  if (!trustedSite(req)) return fallback;
  return validIp(header(req, 'x-redsa-visitor-ip')) || fallback;
}

// "www.redsaseo.com" + la ruta permitida. Vacío si la ruta no es de ese sitio.
function visitPath(raw) {
  let p = String(raw == null ? '' : raw);
  if (p.length > 1) p = p.replace(/\/+$/, '');
  if (!VISIT_PATHS.has(p)) return '';
  return SITE + p;
}

// Ruta de descarga del plugin, p. ej. "/descargas/redsa-seo.zip" → "www.redsaseo.com/descargas/redsa-seo.zip".
function downloadPath(raw) {
  let p = String(raw == null ? '' : raw);
  if (p.length > 1) p = p.replace(/\/+$/, '');
  if (!DOWNLOAD_PATH_RE.test(p)) return '';
  return SITE + p;
}

function cleanVersion(raw) {
  const v = String(raw == null ? '' : raw).trim();
  return VERSION_RE.test(v) ? v : '';
}

function cleanDownloadTitle(raw) {
  const t = String(raw == null ? '' : raw).replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!t || !TITLE_RE.test(t)) return '';
  return t;
}

function downloadTitle(title, version) {
  const t = cleanDownloadTitle(title);
  if (t) return t;
  const v = cleanVersion(version);
  if (v) return 'Descarga REDSA SEO v' + v;
  return 'Descarga del plugin';
}

module.exports = {
  SITE, VISIT_PATHS, DOWNLOAD_PATH_RE, header, configuredSecret, secretsMatch, authorized, trustedSite, validIp, limitIp, visitPath,
  downloadPath, cleanVersion, cleanDownloadTitle, downloadTitle,
};
