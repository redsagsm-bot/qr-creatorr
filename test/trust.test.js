'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('../server.js');

let base;
test.before(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => new Promise((r) => server.close(r)));

const NEW_PAGES = [
  '/contacto', '/acerca', '/guias',
  '/guias/menus-restaurante', '/guias/wifi-negocios', '/guias/whatsapp-ventas',
  '/guias/impresion-y-errores', '/guias/seguridad-qr',
];
const CONTENT_PAGES = ['/', '/acortador', '/precios', '/terminos', '/privacidad', ...NEW_PAGES];
const NO_ADS = ['/login', '/registro', '/cuenta', '/panel', '/recuperar', '/restablecer', '/no-existe'];

test('páginas de confianza, guías y legales responden 200 con marca, pie y AdSense de cuenta', async () => {
  for (const p of [...NEW_PAGES, '/terminos', '/privacidad']) {
    const r = await fetch(base + p);
    const html = await r.text();
    assert.equal(r.status, 200, p);
    assert.match(html, /<html lang="es-MX">/, p);
    assert.match(html, /<h1[ >]/, p);
    assert.match(html, /google-adsense-account" content="ca-pub-9999537323613489"/, p);
    assert.match(html, /href="\/contacto"/, p);
    assert.match(html, /href="\/acerca"/, p);
    assert.match(html, /href="\/guias"/, p);
    assert.match(html, /href="\/privacidad"/, p);
    assert.ok(!html.includes('ca-pub-XXXXXXXXXXXXXXXX'), p);
  }
});

test('contacto y acerca publican canales reales de eSIMGO.MX, sin correos inventados', async () => {
  const contact = await (await fetch(base + '/contacto')).text();
  assert.match(contact, /ventas@esimgo\.mx/);
  assert.match(contact, /\+52 33 1414 3995/);
  assert.match(contact, /wa\.me\/523314143995/);
  assert.match(contact, /esimgo\.mx\/contacto\.html/);
  assert.match(contact, /id="contact-form"/);
  const about = await (await fetch(base + '/acerca')).text();
  assert.match(about, /eSIMGO\.MX/);
  assert.match(about, /México/);
  assert.match(about, /ventas@esimgo\.mx/);
});

test('privacidad declara AdSense y cookies de terceros; términos sin numeración duplicada', async () => {
  const priv = await (await fetch(base + '/privacidad')).text();
  assert.match(priv, /Google AdSense/);
  assert.match(priv, /https:\/\/policies\.google\.com\/technologies\/partner-sites/);
  assert.match(priv, /https:\/\/adssettings\.google\.com\//);
  assert.ok(!/No usamos cookies de rastreo propias/.test(priv));
  const terms = await (await fetch(base + '/terminos')).text();
  const webTerms = terms.replace(/<div data-app-only>[\s\S]*?<\/div>/g, '');
  const nums = [...webTerms.matchAll(/<h2>(\d+)\./g)].map((m) => m[1]);
  assert.deepEqual(nums, ['1', '2', '3', '4', '5', '6', '7']);
  assert.equal((terms.match(/<h2>3\./g) || []).length, 2);
  assert.match(terms, /<div data-web-only>\s*<h2>3\. Plan Pro y pagos<\/h2>/);
  assert.match(terms, /<div data-app-only>\s*<h2>3\. Cuentas Pro<\/h2>/);
  assert.equal((terms.match(/Los códigos QR dinámicos usan un enlace corto/g) || []).length, 1);
});

test('AdSense se carga en páginas de contenido y no en login, cuenta, panel ni 404', async () => {
  for (const p of CONTENT_PAGES) {
    const html = await (await fetch(base + p)).text();
    assert.match(html, /src="\/js\/ads\.js"/, p);
  }
  for (const p of NO_ADS) {
    const r = await fetch(base + p);
    const html = await r.text();
    if (p === '/no-existe') assert.equal(r.status, 404);
    else assert.equal(r.status, 200, p);
    assert.ok(!html.includes('/js/ads.js'), p);
  }
});

test('landings de tipo QR tienen texto propio, ejemplos y FAQ ampliado', async () => {
  const seen = new Set();
  for (const p of ['/qr-whatsapp', '/qr-wifi', '/qr-menu-restaurante', '/qr-para-link', '/qr-tarjeta-contacto', '/qr-ubicacion']) {
    const html = await (await fetch(base + p)).text();
    assert.match(html, /class="wrap article-block"/, p);
    assert.match(html, /Ejemplos/, p);
    const article = (/<section class="wrap article-block"[\s\S]*?<\/section>/.exec(html) || [''])[0];
    assert.ok(article.length > 200, p);
    assert.ok(!seen.has(article), 'artículo único ' + p);
    seen.add(article);
    const faqs = [...html.matchAll(/<details><summary>/g)];
    assert.ok(faqs.length >= 7, p);
  }
});

test('ads.txt y el editor de AdSense se conservan', async () => {
  const a = await fetch(base + '/ads.txt');
  assert.equal(a.status, 200);
  assert.equal((await a.text()).trim(), 'google.com, pub-9999537323613489, DIRECT, f08c47fec0942fa0');
});
