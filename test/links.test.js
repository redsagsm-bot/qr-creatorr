'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeStripe, listen, Client, tmpDir } = require('./helpers');

const stripeFake = fakeStripe();
let base;
let app;
const LK = require('../lib/links');

test.before(async () => {
  const stripeBase = await listen(stripeFake.srv);
  process.env.DATA_DIR = tmpDir();
  process.env.STRIPE_SECRET_KEY = 'sk_test_falso';
  process.env.STRIPE_API_BASE = stripeBase;
  process.env.STRIPE_PRICE_PRO_MONTHLY = 'price_month';
  process.env.ADMIN_EMAILS = 'jefa-links@example.com';
  process.env.REGISTER_RATE_LIMIT = '1000';
  process.env.LINK_RATE_LIMIT = '1000';
  process.env.LINK_ANON_IP_LIMIT = '1000';
  process.env.GEO_LOOKUP = '0';
  app = require('../server.js');
  base = await listen(app.server);
});
test.after(() => { app.server.close(); stripeFake.srv.close(); });

async function anon() { const c = new Client(base); await c.getConfig(); return c; }
async function user(email, pro = false) {
  const c = new Client(base);
  await c.getConfig();
  let r = await c.req('POST', '/api/auth/registro', { email, password: 'contrasena123' });
  if (r.status === 409) r = await c.req('POST', '/api/auth/login', { email, password: 'contrasena123' });
  assert.ok(r.status === 201 || r.status === 200, JSON.stringify(r.data));
  if (pro) app.db.prepare('UPDATE users SET manual_pro = 1 WHERE email = ?').run(email);
  return c;
}
const follow = (p, headers = {}) => fetch(base + p, { redirect: 'manual', headers: Object.assign({ 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Mobile Safari' }, headers) });

test('crear un enlace sin cuenta: link corto en /r/, redirección 302 sin indexar y clic contado', async () => {
  const c = await anon();
  const r = await c.req('POST', '/api/links', { url: 'https://example.com/una/ruta/larga?x=1' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.match(r.data.link.shortUrl, /\/r\/[a-z0-9]{6}$/);
  assert.equal(r.data.link.clicks, null); // sin cuenta no se ven estadísticas
  assert.ok(c.cookies.qr_anon);
  const code = r.data.link.code;
  const go = await follow('/r/' + code);
  assert.equal(go.status, 302);
  assert.equal(go.headers.get('location'), 'https://example.com/una/ruta/larga?x=1');
  assert.match(go.headers.get('x-robots-tag'), /noindex/);
  assert.match(go.headers.get('cache-control'), /no-store/);
  const row = app.db.prepare('SELECT id FROM links WHERE code = ?').get(code);
  assert.equal(app.db.prepare('SELECT COUNT(*) c FROM link_clicks WHERE link_id = ?').get(row.id).c, 1);
  const head = await fetch(base + '/r/' + code, { method: 'HEAD', redirect: 'manual' });
  assert.equal(head.status, 302);
  assert.equal(app.db.prepare('SELECT COUNT(*) c FROM link_clicks WHERE link_id = ?').get(row.id).c, 1); // HEAD no cuenta
  const list = await c.req('GET', '/api/links');
  assert.equal(list.data.links.length, 1);
  assert.equal(list.data.limit, 3);
  assert.equal(list.data.loggedIn, false);
});

test('límite gratis: 3 enlaces; el 4.º pide cuenta Pro; borrar libera un lugar', async () => {
  const c = await anon();
  const ids = [];
  for (let i = 0; i < 3; i++) { const r = await c.req('POST', '/api/links', { url: 'https://example.com/' + i }); assert.equal(r.status, 201); ids.push(r.data.link.id); }
  const over = await c.req('POST', '/api/links', { url: 'https://example.com/4' });
  assert.equal(over.status, 402);
  assert.equal(over.data.code, 'limite_enlaces');
  assert.equal(over.data.limit, 3);
  const del = await c.req('DELETE', '/api/links/' + ids[0]);
  assert.equal(del.status, 200);
  const again = await c.req('POST', '/api/links', { url: 'https://example.com/5' });
  assert.equal(again.status, 201);
  // cuenta gratis: mismo límite
  const u = await user('gratis-links@example.com');
  for (let i = 0; i < 3; i++) assert.equal((await u.req('POST', '/api/links', { url: 'https://example.com/g' + i })).status, 201);
  assert.equal((await u.req('POST', '/api/links', { url: 'https://example.com/g9' })).status, 402);
});

test('Pro: enlaces ilimitados (más de 3)', async () => {
  const p = await user('pro-ilimitado@example.com', true);
  for (let i = 0; i < 5; i++) assert.equal((await p.req('POST', '/api/links', { url: 'https://example.com/p' + i })).status, 201);
  const l = await p.req('GET', '/api/links');
  assert.equal(l.data.limit, null);
  assert.equal(l.data.pro, true);
});

test('destinos bloqueados: javascript:, data:, otros protocolos, este dominio, acortadores, phishing, IPs privadas', async () => {
  const c = await user('bloqueos@example.com', true);
  const bad = [
    ['javascript:alert(1)', 'protocol'], ['data:text/html,<script>1</script>', 'protocol'], ['ftp://example.com/a', 'protocol'], ['file:///etc/passwd', 'protocol'],
    ['https://www.qr-generador.com/r/abcdef', 'loop'], ['https://qr-generador.com/', 'loop'], ['https://generador-qr-production.up.railway.app/r/x', 'loop'],
    ['https://bit.ly/abc123', 'shortener'], ['https://tinyurl.com/x', 'shortener'],
    ['https://paypal-verify-account.example.net/login', 'phishing'], ['https://bbva-clientes.com/acceso', 'phishing'], ['https://facebook-login-secure.example.org/', 'phishing'],
    ['http://localhost:3000/', 'private'], ['http://127.0.0.1/', 'private'], ['http://192.168.1.10/x', 'private'],
    ['https://user:pass@example.com/', 'credentials'], ['no es una url', 'chars'], ['hola', 'invalid'], ['', 'empty'], ['https://example.com/' + 'a'.repeat(2100), 'long'],
  ];
  for (const [url, reason] of bad) {
    const r = await c.req('POST', '/api/links', { url });
    assert.equal(r.status, 400, url);
    assert.equal(r.data.reason, reason, url);
  }
  // los destinos normales sí pasan (también el sitio oficial de la marca)
  for (const url of ['https://www.facebook.com/login', 'https://www.paypal.com/mx', 'https://wa.me/525512345678']) {
    assert.equal((await c.req('POST', '/api/links', { url })).status, 201, url);
  }
});

test('nombre personalizado: solo Pro, valida a-z 0-9 y guion, 3-40, reservadas y únicas', async () => {
  const free = await user('slug-gratis@example.com');
  const nope = await free.req('POST', '/api/links', { url: 'https://example.com/', slug: 'mi-tienda' });
  assert.equal(nope.status, 402);
  assert.equal(nope.data.code, 'solo_pro');

  const p = await user('slug-pro@example.com', true);
  const ok = await p.req('POST', '/api/links', { url: 'https://example.com/tienda', slug: 'Mi-Tienda' });
  assert.equal(ok.status, 201, JSON.stringify(ok.data));
  assert.match(ok.data.link.shortUrl, /\/r\/mi-tienda$/);
  assert.equal(ok.data.link.custom, true);
  const go = await follow('/r/mi-tienda');
  assert.equal(go.status, 302);
  assert.equal(go.headers.get('location'), 'https://example.com/tienda');

  for (const slug of ['ab', 'x'.repeat(41), 'mi_tienda', 'mi tienda', 'ñandú', '-hola', 'hola-', 'ho--la', 'admin', 'api', 'precios', 'login', 'acortador']) {
    const r = await p.req('POST', '/api/links', { url: 'https://example.com/', slug });
    assert.equal(r.status, 400, slug);
    assert.equal(r.data.reason, 'slug', slug);
  }
  const dup = await p.req('POST', '/api/links', { url: 'https://example.com/otro', slug: 'mi-tienda' });
  assert.equal(dup.status, 409);
  const other = await user('slug-otro@example.com', true);
  assert.equal((await other.req('POST', '/api/links', { url: 'https://example.com/x', slug: 'mi-tienda' })).status, 409);
  // no puede chocar con el código de un QR dinámico existente
  const q = await p.req('POST', '/api/qr', { kind: 'dynamic', name: 'QR', destination: 'https://example.com/qr' });
  assert.equal(q.status, 201);
  const clash = await p.req('POST', '/api/links', { url: 'https://example.com/', slug: q.data.item.code });
  assert.equal(clash.status, 409);
});

test('los QR dinámicos y sus /r/ siguen funcionando igual', async () => {
  const p = await user('qr-regresion@example.com', true);
  const q = await p.req('POST', '/api/qr', { kind: 'dynamic', name: 'Menú', destination: 'https://example.com/menu' });
  assert.equal(q.status, 201);
  const go = await follow('/r/' + q.data.item.code);
  assert.equal(go.status, 302);
  assert.equal(go.headers.get('location'), 'https://example.com/menu');
  const none = await follow('/r/noexiste1');
  assert.equal(none.status, 404);
  const bad = await follow('/r/-mal');
  assert.equal(bad.status, 404);
});

test('estadísticas: sin cuenta no; cuenta gratis ve clics por día; Pro ve país, dispositivo y origen', async () => {
  const a = await anon();
  const created = await a.req('POST', '/api/links', { url: 'https://example.com/anon' });
  assert.equal((await a.req('GET', '/api/links/' + created.data.link.id + '/stats')).status, 401);

  const f = await user('stats-gratis@example.com');
  const lf = (await f.req('POST', '/api/links', { url: 'https://example.com/f' })).data.link;
  await follow('/r/' + lf.code);
  const sf = await f.req('GET', '/api/links/' + lf.id + '/stats?days=365');
  assert.equal(sf.status, 200);
  assert.equal(sf.data.total, 1);
  assert.equal(sf.data.days, 7);
  assert.equal(sf.data.series.length, 7);
  assert.equal(sf.data.full, false);
  assert.equal(sf.data.countries, undefined);
  assert.equal((await f.req('GET', '/api/links')).data.links[0].clicks, 1);

  const p = await user('stats-pro@example.com', true);
  const lp = (await p.req('POST', '/api/links', { url: 'https://example.com/p' })).data.link;
  await follow('/r/' + lp.code, { 'accept-language': 'es-MX,es;q=0.9', referer: 'https://www.instagram.com/perfil' });
  await follow('/r/' + lp.code, { 'cf-ipcountry': 'US', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120' });
  const bot = await follow('/r/' + lp.code, { 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' });
  assert.equal(bot.status, 302);
  const sp = await p.req('GET', '/api/links/' + lp.id + '/stats?days=30');
  assert.equal(sp.status, 200);
  assert.equal(sp.data.total, 2); // el bot no cuenta
  assert.equal(sp.data.days, 30);
  assert.equal(sp.data.full, true);
  const names = sp.data.countries.map((c) => c.name).join(',');
  assert.match(names, /México/);
  assert.match(names, /Estados Unidos/);
  assert.deepEqual(sp.data.devices.map((d) => d.name).sort(), ['Celular', 'Escritorio']);
  assert.deepEqual(sp.data.referrers.map((d) => d.name).sort(), ['Directo', 'instagram.com']);
  assert.equal(sp.data.series.reduce((n, d) => n + d.count, 0), 2);
  // otro usuario no puede ver ni tocar este enlace
  assert.equal((await f.req('GET', '/api/links/' + lp.id + '/stats')).status, 404);
  assert.equal((await f.req('DELETE', '/api/links/' + lp.id)).status, 404);
});

test('editar destino: solo Pro y solo del dueño; el mismo link lleva al nuevo destino', async () => {
  const f = await user('edit-gratis@example.com');
  const lf = (await f.req('POST', '/api/links', { url: 'https://example.com/a' })).data.link;
  const no = await f.req('PATCH', '/api/links/' + lf.id, { url: 'https://example.com/b' });
  assert.equal(no.status, 402);

  const p = await user('edit-pro@example.com', true);
  const lp = (await p.req('POST', '/api/links', { url: 'https://example.com/a' })).data.link;
  const bad = await p.req('PATCH', '/api/links/' + lp.id, { url: 'javascript:alert(1)' });
  assert.equal(bad.status, 400);
  const ok = await p.req('PATCH', '/api/links/' + lp.id, { url: 'https://example.com/nuevo' });
  assert.equal(ok.status, 200);
  assert.equal((await follow('/r/' + lp.code)).headers.get('location'), 'https://example.com/nuevo');
  assert.equal((await f.req('PATCH', '/api/links/' + lp.id, { url: 'https://example.com/x' })).status, 404);
});

test('borrar: el link deja de funcionar (404) y se borran sus clics', async () => {
  const p = await user('borrar@example.com', true);
  const l = (await p.req('POST', '/api/links', { url: 'https://example.com/d' })).data.link;
  await follow('/r/' + l.code);
  assert.equal((await p.req('DELETE', '/api/links/' + l.id)).status, 200);
  assert.equal((await follow('/r/' + l.code)).status, 404);
  assert.equal(app.db.prepare('SELECT COUNT(*) c FROM link_clicks WHERE link_id = ?').get(l.id).c, 0);
});

test('administración: listar y desactivar enlaces; el enlace desactivado muestra advertencia 410', async () => {
  const dueno = await user('dueno-link@example.com');
  const l = (await dueno.req('POST', '/api/links', { url: 'https://example.com/sospechoso' })).data.link;
  const normal = await user('no-admin-links@example.com');
  assert.equal((await normal.req('GET', '/api/admin/links')).status, 404);
  assert.equal((await normal.req('POST', '/api/admin/links/' + l.id, { disabled: true })).status, 404);

  const admin = await user('jefa-links@example.com');
  const list = await admin.req('GET', '/api/admin/links?q=dueno-link');
  assert.equal(list.status, 200);
  assert.equal(list.data.links.length, 1);
  assert.equal(list.data.links[0].owner, 'dueno-link@example.com');
  const off = await admin.req('POST', '/api/admin/links/' + l.id, { disabled: true, reason: 'Phishing' });
  assert.equal(off.status, 200);
  const warn = await follow('/r/' + l.code);
  assert.equal(warn.status, 410);
  assert.match(await warn.text(), /desactivado/i);
  assert.match(warn.headers.get('x-robots-tag'), /noindex/);
  assert.equal(warn.headers.get('location'), null);
  const mine = await dueno.req('GET', '/api/links');
  assert.equal(mine.data.links[0].disabled, true);
  const on = await admin.req('POST', '/api/admin/links/' + l.id, { disabled: false });
  assert.equal(on.status, 200);
  assert.equal((await follow('/r/' + l.code)).status, 302);
});

test('al iniciar sesión, los enlaces creados sin cuenta pasan a la cuenta', async () => {
  const c = await anon();
  const l = (await c.req('POST', '/api/links', { url: 'https://example.com/antes' })).data.link;
  let r = await c.req('POST', '/api/auth/registro', { email: 'carry-links@example.com', password: 'contrasena123' });
  assert.equal(r.status, 201);
  const list = await c.req('GET', '/api/links');
  assert.equal(list.data.loggedIn, true);
  assert.equal(list.data.links.length, 1);
  assert.equal(list.data.links[0].id, l.id);
  assert.equal(list.data.links[0].clicks, 0);
});

test('Google Safe Browsing: solo se consulta si hay llave y falla en abierto', async () => {
  delete process.env.GOOGLE_SAFE_BROWSING_KEY;
  let calls = 0;
  const stub = (match, boom) => async () => { calls++; if (boom) throw new Error('red'); return { json: async () => (match ? { matches: [{ threatType: 'MALWARE' }] } : {}) }; };
  assert.equal(await LK.safeBrowsingBlocked('https://example.com/', stub(true)), false);
  assert.equal(calls, 0);
  process.env.GOOGLE_SAFE_BROWSING_KEY = 'clave-falsa';
  try {
    assert.equal(await LK.safeBrowsingBlocked('https://example.com/', stub(true)), true);
    assert.equal(await LK.safeBrowsingBlocked('https://example.com/', stub(false)), false);
    assert.equal(await LK.safeBrowsingBlocked('https://example.com/', stub(true, true)), false);
    assert.equal(calls, 3);
  } finally { delete process.env.GOOGLE_SAFE_BROWSING_KEY; }
});

test('límite de enlaces anónimos por red (IP) aunque se borren las cookies', async () => {
  process.env.LINK_ANON_IP_LIMIT = '2';
  try {
    const before = app.db.prepare('SELECT COUNT(*) c FROM links WHERE user_id IS NULL').get().c;
    const limit = before + 2;
    process.env.LINK_ANON_IP_LIMIT = String(limit);
    let last;
    for (let i = 0; i < 3; i++) { const c = await anon(); last = await c.req('POST', '/api/links', { url: 'https://example.com/ip' + i }); if (last.status !== 201) break; }
    assert.equal(last.status, 402);
  } finally { process.env.LINK_ANON_IP_LIMIT = '1000'; }
});

const readHtml = async (p) => (await fetch(base + p)).text();
function visible(html, hide) {
  const strip = (s, attr) => { let prev; do { prev = s; s = s.replace(new RegExp('<(\\w+)[^>]*\\s' + attr + '(?=[\\s=>])[^>]*>[\\s\\S]*?</\\1>', 'g'), ''); } while (s !== prev); return s; };
  return strip(html, hide).replace(/<script[\s\S]*?<\/script>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

test('/acortador: SEO en español, canonical, sitemap y enlace en el menú; en modo app sin precios ni Pro', async () => {
  const html = await readHtml('/acortador');
  assert.match(html, /<title>Acortador de links gratis[^<]*\| Generador QR<\/title>/);
  assert.match(html, /<meta name="description" content="[^"]{80,200}"/);
  assert.match(html, /<h1>Acortador de links gratis<\/h1>/);
  assert.match(html, /<link rel="canonical" href="http:\/\/127\.0\.0\.1:\d+\/acortador">/);
  assert.match(html, /"@type":\s*"FAQPage"/);
  assert.match(html, /<summary>¿Es gratis el acortador de links\?<\/summary>/);
  assert.match(html, /<script src="\/js\/appmode\.js"><\/script>/);
  const sm = await readHtml('/sitemap.xml');
  assert.match(sm, /\/acortador<\/loc>/);
  assert.match(await readHtml('/'), /<a href="\/acortador">Acortador<\/a>/);
  assert.match(await readHtml('/precios'), /Acortador: links cortos/);
  assert.match(await readHtml('/precios'), /Acortador de links:<\/strong> links ilimitados, nombre personalizado/);
  const app_ = visible(html.replace(/<a\b[^>]*href="\/precios[^"]*"[^>]*>[\s\S]*?<\/a>/g, ''), 'data-web-only');
  assert.ok(!/stripe|\bprecios?\b|suscri|\bpagos?\b|checkout|\bMXN\b|\$\s?\d|plan pro|ver planes/i.test(app_), String(app_.match(/stripe|\bprecios?\b|suscri|\bpagos?\b|checkout|\bMXN\b|plan pro|ver planes/i)));
  const web = visible(html, 'data-app-only');
  assert.match(web, /Pro/);
});

test('panel y admin traen la sección de enlaces cortos; el generador acepta ?texto=', async () => {
  assert.match(await readHtml('/panel'), /id="links-list"/);
  assert.match(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'admin.html'), 'utf8'), /id="links-body"/);
  const js = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'js', 'app.js'), 'utf8');
  assert.match(js, /get\('texto'\)/);
  const l = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'public', 'js', 'links.js'), 'utf8');
  assert.match(l, /APP \? 'Llegaste al límite de enlaces gratis\. Si ya tienes cuenta Pro, inicia sesión\./);
});
