'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { server } = require('../server.js');
const SEO = require('../lib/seo');

let port;
test.before(async () => {
  process.env.PUBLIC_URL = 'https://www.qr-generador.com';
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
test.after(() => new Promise((r) => server.close(r)));

function raw(method, path, host, headers = {}) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const r = http.request({ host: '127.0.0.1', port, path, method, headers: { host, ...headers } }, (res) => {
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    r.end(method === 'POST' ? '{}' : undefined);
  });
}
const WWW = 'www.qr-generador.com';
const LEGACY = 'generador-qr-production.up.railway.app';
const get = (path, host = WWW, headers) => raw('GET', path, host, headers);
const tag = (html, re) => (re.exec(html) || [])[1];

test('cada página SEO tiene título, descripción, canonical a www, H1 único, FAQ y datos estructurados', async () => {
  const titles = new Set(); const descs = new Set(); const h1s = new Set();
  for (const p of SEO.PAGES) {
    const r = await get(p.path);
    assert.equal(r.status, 200, p.path);
    const html = r.body;
    assert.match(html, /<html lang="es-MX">/);
    assert.match(html, /<meta name="viewport"/);
    assert.match(html, /<meta name="robots" content="index, follow">/);
    assert.equal(tag(html, /<link rel="canonical" href="([^"]*)"/), 'https://www.qr-generador.com' + p.path);
    assert.equal(tag(html, /<meta property="og:url" content="([^"]*)"/), 'https://www.qr-generador.com' + p.path);
    assert.match(tag(html, /<meta property="og:image" content="([^"]*)"/), /^https:\/\/www\.qr-generador\.com\/img\/og-image\.png$/);
    const title = tag(html, /<title>([^<]*)<\/title>/); const desc = tag(html, /<meta name="description" content="([^"]*)"/);
    assert.ok(title && title.length >= 30 && title.length <= 80, 'título ' + p.path + ': ' + title);
    assert.ok(desc && desc.length >= 80 && desc.length <= 200, 'descripción ' + p.path + ' (' + (desc || '').length + ')');
    assert.ok(!titles.has(title) && !descs.has(desc), 'título y descripción únicos ' + p.path);
    titles.add(title); descs.add(desc);
    const h1 = [...html.matchAll(/<h1[ >][^]*?<\/h1>/g)];
    assert.equal(h1.length, 1, 'un solo H1 en ' + p.path);
    assert.ok(!h1s.has(h1[0][0])); h1s.add(h1[0][0]);
    assert.match(html, /<h2>/);
    assert.match(html, new RegExp('<body data-qr-type="' + p.type + '">'));
    // JSON-LD válido: WebApplication + FAQPage, y el FAQ del JSON coincide con el visible
    const lds = [...html.matchAll(/<script type="application\/ld\+json">([^]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
    assert.ok(lds.some((o) => o['@type'] === 'WebApplication' && o.url === 'https://www.qr-generador.com' + p.path));
    const faq = lds.find((o) => o['@type'] === 'FAQPage');
    assert.ok(faq && faq.mainEntity.length >= 5);
    const visible = [...html.matchAll(/<details><summary>([^<]*)<\/summary>/g)].map((m) => m[1].replace(/&amp;/g, '&'));
    assert.deepEqual(faq.mainEntity.map((q) => q.name), visible);
    if (p.path === '/') assert.ok(JSON.stringify(lds).includes('"Organization"'));
    // el generador sigue ahí
    for (const id of ['id="tabs"', 'id="fields"', 'id="dl-png"', 'id="limit-modal"', 'src="/js/app.js"']) assert.ok(html.includes(id), id + ' en ' + p.path);
    // sin scripts inline ejecutables (CSP)
    assert.ok(!/<script(?![^>]*\bsrc=)(?![^>]*ld\+json)[^>]*>/.test(html));
  }
  assert.ok(SEO.LANDINGS.length >= 4);
});

test('sitemap incluye home, landings y páginas legales con URLs de www; robots apunta al sitemap', async () => {
  const sm = (await get('/sitemap.xml')).body;
  for (const p of ['/', ...SEO.LANDINGS.map((l) => l.path), '/precios', '/terminos', '/privacidad', '/contacto', '/acerca', '/guias', '/guias/menus-restaurante', '/guias/wifi-negocios', '/guias/whatsapp-ventas', '/guias/impresion-y-errores', '/guias/seguridad-qr']) {
    assert.ok(sm.includes('<loc>https://www.qr-generador.com' + p + '</loc>'), p);
  }
  assert.ok(!sm.includes('/panel') && !sm.includes('/admin') && !sm.includes('/login'));
  const robots = (await get('/robots.txt')).body;
  assert.match(robots, /Sitemap: https:\/\/www\.qr-generador\.com\/sitemap\.xml/);
  for (const d of ['/panel', '/cuenta', '/admin', '/r/', '/api/']) assert.ok(robots.includes('Disallow: ' + d), d);
});

test('páginas privadas: noindex; 404 real; /api y /r con X-Robots-Tag noindex', async () => {
  for (const p of ['/panel', '/cuenta', '/login', '/registro']) assert.match((await get(p)).body, /<meta name="robots" content="noindex/, p);
  const nf = await get('/no-existe');
  assert.equal(nf.status, 404);
  assert.match(nf.body, /noindex/);
  assert.match((await get('/api/config')).headers['x-robots-tag'] || '', /noindex/);
  assert.match((await get('/r/zzzzzz')).headers['x-robots-tag'] || '', /noindex/);
  for (const p of ['/terminos', '/privacidad', '/contacto', '/acerca', '/guias']) assert.match((await get(p)).body, /<meta name="description" content="[^"]{60,}/, p);
});

test('railway.app: las páginas hacen 301 al dominio público; /api, /r y /health no', async () => {
  for (const p of ['/', '/precios?x=1', '/qr-wifi', '/robots.txt', '/sitemap.xml', '/css/styles.css']) {
    const r = await get(p, LEGACY);
    assert.equal(r.status, 301, p);
    assert.equal(r.headers.location, 'https://www.qr-generador.com' + p);
  }
  const head = await raw('HEAD', '/precios', LEGACY);
  assert.equal(head.status, 301);
  // webhook de Stripe: POST sin firma => 400 (no 301)
  const wh = await raw('POST', '/api/stripe/webhook', LEGACY, { 'content-type': 'application/json' });
  assert.equal(wh.status, 400);
  // GET de la API tampoco se redirige
  const cfg = await get('/api/config', LEGACY);
  assert.equal(cfg.status, 200);
  // enlace corto: sin redirección de dominio (un código inexistente da 404, no 301)
  const sl = await get('/r/zzzzzz', LEGACY);
  assert.equal(sl.status, 404);
  assert.equal((await get('/health', LEGACY)).status, 200);
  // el dominio público no se redirige
  assert.equal((await get('/', WWW)).status, 200);
});

test('railway.app no redirige si no hay PUBLIC_URL (desarrollo) ni si PUBLIC_URL es el mismo host', async () => {
  const old = process.env.PUBLIC_URL;
  try {
    delete process.env.PUBLIC_URL;
    assert.equal((await get('/', LEGACY)).status, 200);
    process.env.PUBLIC_URL = 'https://' + LEGACY;
    assert.equal((await get('/', LEGACY)).status, 200);
  } finally { process.env.PUBLIC_URL = old; }
});

test('gzip cuando el cliente lo acepta, con Vary', async () => {
  const r = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: '/', headers: { host: WWW, 'accept-encoding': 'gzip' } }, (res) => {
      const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => resolve({ res, buf: Buffer.concat(chunks) }));
    }).on('error', reject);
  });
  assert.equal(r.res.headers['content-encoding'], 'gzip');
  assert.match(r.res.headers.vary || '', /Accept-Encoding/);
  assert.match(require('node:zlib').gunzipSync(r.buf).toString('utf8'), /<h1>Generador de códigos QR gratis<\/h1>/);
});
