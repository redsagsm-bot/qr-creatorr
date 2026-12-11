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

test('GET / sirve la página principal con SEO básico', async () => {
  const r = await fetch(base + '/');
  const html = await r.text();
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/html/);
  assert.match(html, /lang="es-MX"/);
  assert.match(html, /<title>Generador de códigos QR gratis/);
  assert.match(html, /<meta name="description"/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /"@type": "WebApplication"/);
  assert.match(html, /\/vendor\/qr-code-styling\.js/);
  assert.match(html, /Hecho por <a href="https:\/\/www\.esimgo\.mx"/);
  assert.match(html, /id="ad-slot-top"[^>]*hidden/);
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>(?!\s*\{)[\s\S]*?<\/script>/.test(html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, '')), 'sin scripts inline');
  const csp = r.headers.get('content-security-policy') || '';
  assert.match(csp, /script-src 'self'/);
  assert.ok(!/unsafe-inline/.test((/script-src[^;]*/.exec(csp) || [''])[0]), 'sin scripts en línea');
  assert.match(csp, /script-src[^;]*https:\/\/\*\.smartsuppchat\.com/);
  assert.match(csp, /connect-src[^;]*wss:\/\/\*\.smartsuppchat\.com/);
});

test('/index.html redirige a /', async () => {
  const r = await fetch(base + '/index.html', { redirect: 'manual' });
  assert.equal(r.status, 301);
  assert.equal(r.headers.get('location'), '/');
});

test('robots.txt y sitemap.xml usan la URL pública', async () => {
  const robots = await (await fetch(base + '/robots.txt')).text();
  assert.match(robots, /Sitemap: http:\/\/127\.0\.0\.1:\d+\/sitemap\.xml/);
  const sm = await fetch(base + '/sitemap.xml');
  assert.match(sm.headers.get('content-type'), /xml/);
  assert.match(await sm.text(), /<loc>http:\/\/127\.0\.0\.1:\d+\/<\/loc>/);
});

test('recursos estáticos: CSS, JS propio y librería local', async () => {
  for (const [p, type] of [['/css/styles.css', /css/], ['/js/app.js', /javascript/], ['/js/payload.js', /javascript/], ['/vendor/qr-code-styling.js', /javascript/], ['/favicon.svg', /svg/]]) {
    const r = await fetch(base + p);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-type'), type, p);
  }
});

test('404 real para rutas inexistentes y path traversal bloqueado', async () => {
  const r = await fetch(base + '/no-existe');
  assert.equal(r.status, 404);
  assert.match(await r.text(), /Página no encontrada/);
  for (const bad of ['/../server.js', '/%2e%2e/server.js', '/..%2fpackage.json']) {
    const rr = await fetch(base + bad);
    assert.equal(rr.status, 404, bad);
    assert.ok(!(await rr.text()).includes('Servidor estático'), bad);
  }
});

test('POST no permitido', async () => {
  const r = await fetch(base + '/', { method: 'POST', body: 'x' });
  assert.equal(r.status, 405);
});

test('/health responde ok', async () => {
  const r = await fetch(base + '/health');
  assert.deepEqual(await r.json(), { ok: true });
});
