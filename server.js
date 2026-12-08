'use strict';
// Servidor estático mínimo (sin dependencias) para el generador de códigos QR.
// No recibe ni guarda datos: los códigos se generan en el navegador del visitante.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC_DIR = path.join(__dirname, 'public');
require('./lib/binary-assets').writeBinaryAssets(__dirname);
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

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
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  return proto + '://' + host;
}

function securityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  // Sin scripts de terceros: todo el JS y CSS es propio.
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors 'none'");
}

function send(res, status, body, type, extra = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': buf.length, ...extra });
  res.end(buf);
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

function serveIndex(req, res) {
  fs.readFile(path.join(PUBLIC_DIR, 'index.html'), 'utf8', (err, html) => {
    if (err) return send(res, 500, 'Error', 'text/plain; charset=utf-8');
    const base = baseUrl(req);
    html = html.replace('<link rel="canonical" href="/">', '<link rel="canonical" href="' + base + '/">');
    html = html.replace('content="/img/og-image.png"', 'content="' + base + '/img/og-image.png"');
    if (!html.includes('property="og:url"')) html = html.replace('<meta property="og:type" content="website">', '<meta property="og:type" content="website">\n<meta property="og:url" content="' + base + '/">');
    send(res, 200, html, TYPES['.html'], { 'Cache-Control': 'public, max-age=300' });
  });
}

const server = http.createServer((req, res) => {
  securityHeaders(res);
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Método no permitido', 'text/plain; charset=utf-8', { Allow: 'GET, HEAD' });
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname); } catch { return send(res, 400, 'Solicitud inválida', 'text/plain; charset=utf-8'); }
  if (pathname.includes('\0') || pathname.split('/').includes('..')) return send(res, 404, 'No encontrado', 'text/plain; charset=utf-8');

  if (pathname === '/health') return send(res, 200, JSON.stringify({ ok: true }), 'application/json; charset=utf-8', { 'Cache-Control': 'no-store' });
  if (pathname === '/index.html') { res.writeHead(301, { Location: '/' }); return res.end(); }
  if (pathname === '/') return serveIndex(req, res);
  if (pathname === '/robots.txt') {
    return send(res, 200, 'User-agent: *\nAllow: /\n\nSitemap: ' + baseUrl(req) + '/sitemap.xml\n', 'text/plain; charset=utf-8');
  }
  if (pathname === '/sitemap.xml') {
    const base = baseUrl(req);
    const xml = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url>\n    <loc>' + base + '/</loc>\n    <changefreq>monthly</changefreq>\n    <priority>1.0</priority>\n  </url>\n</urlset>\n';
    return send(res, 200, xml, 'application/xml; charset=utf-8');
  }
  const rel = pathname.replace(/^\/+/, '');
  const file = path.join(PUBLIC_DIR, rel);
  if (file.startsWith(PUBLIC_DIR + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return serveFile(res, rel);
  return serveFile(res, '404.html', 404);
});

if (require.main === module) {
  server.listen(PORT, HOST, () => console.log(`[generador-qr] escuchando en http://${HOST}:${PORT}`));
}
module.exports = { server, baseUrl };
