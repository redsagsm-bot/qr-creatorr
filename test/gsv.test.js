'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { server } = require('../server.js');
const SEO = require('../lib/seo');

const TAG = '<meta name="google-site-verification" content="DX_Ks2KCBn0yDeANL4KUP21V_7mAkaKlkVgqYsp3ap0" />';
let base;
test.before(async () => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port; });
test.after(() => new Promise((r) => server.close(r)));

test('meta de verificación de Google Search Console en el <head> de todas las páginas', async () => {
  const paths = [...SEO.PAGES.map((p) => p.path), '/precios', '/terminos', '/privacidad', '/login', '/registro', '/panel', '/cuenta', '/no-existe'];
  for (const p of paths) {
    for (const ua of ['Mozilla/5.0', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)']) {
      const r = await fetch(base + p, { headers: { 'user-agent': ua } });
      const html = await r.text();
      const head = html.slice(0, html.indexOf('</head>'));
      assert.equal(head.split(TAG).length - 1, 1, p + ' ' + ua);
    }
  }
});
