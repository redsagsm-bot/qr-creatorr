'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { server } = require('../server.js');
const SEO = require('../lib/seo');

let base;
test.before(async () => { await new Promise((r) => server.listen(0, '127.0.0.1', r)); base = 'http://127.0.0.1:' + server.address().port; });
test.after(() => new Promise((r) => server.close(r)));

test('manifest PWA: nombre, español, standalone, colores e íconos 192/512/maskable servidos', async () => {
  const r = await fetch(base + '/manifest.webmanifest');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /application\/manifest\+json/);
  const m = await r.json();
  assert.equal(m.name, 'Generador QR');
  assert.ok(m.short_name && m.short_name.length <= 12);
  assert.equal(m.lang, 'es-MX');
  assert.equal(m.display, 'standalone');
  assert.equal(m.theme_color, '#0b5fff');
  assert.ok(m.start_url.startsWith('/'));
  for (const [size, purpose] of [['192x192', 'any'], ['512x512', 'any'], ['512x512', 'maskable']]) {
    const icon = m.icons.find((i) => i.sizes === size && i.purpose === purpose);
    assert.ok(icon, size + ' ' + purpose);
    const ir = await fetch(base + icon.src);
    assert.equal(ir.status, 200, icon.src);
    assert.equal(ir.headers.get('content-type'), 'image/png');
    const buf = Buffer.from(await ir.arrayBuffer());
    assert.equal(buf.readUInt32BE(16) + 'x' + buf.readUInt32BE(20), size, icon.src);
  }
});

test('service worker y página sin conexión', async () => {
  const r = await fetch(base + '/sw.js');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /javascript/);
  assert.equal(r.headers.get('cache-control'), 'no-cache');
  const sw = await r.text();
  // Solo navegaciones GET del mismo origen; nunca /api/ ni /r/
  assert.match(sw, /req\.mode !== 'navigate'/);
  assert.match(sw, /startsWith\('\/api\/'\)/);
  assert.match(sw, /startsWith\('\/r\/'\)/);
  const off = await fetch(base + '/offline.html');
  assert.equal(off.status, 200);
  assert.match(await off.text(), /noindex/);
});

test('assetlinks.json con el paquete y la huella de la llave de subida; huellas extra por ASSETLINKS_SHA256', async () => {
  let r = await fetch(base + '/.well-known/assetlinks.json');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /application\/json/);
  let j = await r.json();
  assert.equal(j[0].relation[0], 'delegate_permission/common.handle_all_urls');
  assert.equal(j[0].target.namespace, 'android_app');
  assert.equal(j[0].target.package_name, 'com.qrgenerador.app');
  assert.deepEqual(j[0].target.sha256_cert_fingerprints, ['B9:C8:95:CC:99:FE:DA:D4:03:E5:BD:09:46:0F:A7:72:D0:06:AE:C3:80:12:73:2D:50:50:8B:7C:9C:B6:9C:46']);
  const extra = 'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';
  process.env.ASSETLINKS_SHA256 = extra.toLowerCase() + ', basura';
  try {
    j = await (await fetch(base + '/.well-known/assetlinks.json')).json();
    assert.equal(j[0].target.sha256_cert_fingerprints.length, 2);
    assert.equal(j[0].target.sha256_cert_fingerprints[1], extra);
  } finally { delete process.env.ASSETLINKS_SHA256; }
});

test('todas las páginas cargan appmode.js en el <head> (sin defer) y enlazan el manifest', async () => {
  const paths = [...SEO.PAGES.map((p) => p.path), '/precios', '/terminos', '/privacidad', '/login', '/registro', '/panel', '/cuenta', '/recuperar', '/restablecer', '/no-existe'];
  for (const p of paths) {
    const html = await (await fetch(base + p)).text();
    const head = html.slice(0, html.indexOf('</head>'));
    assert.ok(head.includes('<script src="/js/appmode.js"></script>'), p);
    assert.ok(head.includes('<link rel="manifest" href="/manifest.webmanifest">'), p);
  }
});

test('modal del límite: versión web con precios y versión app neutral solo con iniciar sesión', async () => {
  const html = await (await fetch(base + '/')).text();
  const modal = html.slice(html.indexOf('id="limit-modal"'));
  const app = /<p class="modal-lead" id="limit-lead-app" data-app-only>([^<]*)<\/p>\s*<div class="modal-actions" data-web-only>[\s\S]*?<div class="modal-actions" id="limit-actions-app" data-app-only>([\s\S]*?)<\/div>/.exec(modal);
  assert.ok(app, 'bloque de la app');
  assert.equal(app[1], 'Llegaste al límite de códigos gratis. Si ya tienes cuenta Pro, inicia sesión.');
  assert.match(app[2], /href="\/login\?next=\/"/);
  assert.ok(!/precio|suscri|\$|MXN|plan/i.test(app[1] + app[2]));
  for (const id of ['limit-prices', 'limit-lead', 'limit-login']) assert.match(modal, new RegExp('id="' + id + '"[^>]*data-web-only'));
  // el texto "Para más, elige un plan Pro" se oculta en la app
  assert.match(html, /<span data-web-only> Para más, elige un <a href="\/precios">plan Pro<\/a>\.<\/span>/);
});

test('CSS del modo app oculta precios, Pro, pagos y enlaces a /precios', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'styles.css'), 'utf8');
  for (const sel of ['html:not(.app-mode) [data-app-only]', 'html.app-mode [data-web-only]', 'html.app-mode a[href^="/precios"]', 'html.app-mode .pro-banner', 'html.app-mode #upsell', 'html.app-mode #a-upgrade', 'html.app-mode #a-portal', 'html.app-mode #save-panel:not([data-pro])']) {
    assert.ok(css.includes(sel), sel);
  }
});

// Ejecuta appmode.js con un DOM mínimo simulado.
function runAppMode({ url, referrer = '', stored = null }) {
  const u = new URL(url);
  const store = new Map(stored ? [['qr_app_mode', stored]] : []);
  const classes = new Set();
  const calls = { replace: null, replaceState: null };
  const removed = [];
  const mkLink = (href) => ({ href, nextSibling: { nodeType: 3, nodeValue: ' · ', parentNode: { removeChild: (n) => removed.push('sep') } }, previousSibling: null, parentNode: { removeChild: () => removed.push(href) } });
  const links = [mkLink('/precios'), mkLink('/registro?next=/precios')];
  const ctx = {
    URLSearchParams,
    location: { search: u.search, pathname: u.pathname, hash: '', replace: (to) => { calls.replace = to; } },
    history: { state: null, replaceState: (s, t, to) => { calls.replaceState = to; } },
    sessionStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: {
      referrer,
      readyState: 'complete',
      documentElement: { classList: { add: (c) => classes.add(c) } },
      querySelectorAll: () => links,
      addEventListener: () => {},
    },
  };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'appmode.js'), 'utf8'), ctx);
  return { on: ctx.QR_APP_MODE, appClass: classes.has('app-mode'), store, calls, removed };
}

test('appmode.js: ?app=android activa el modo app, lo guarda en sessionStorage y limpia la URL', () => {
  const r = runAppMode({ url: 'https://www.qr-generador.com/?app=android' });
  assert.equal(r.on, true);
  assert.equal(r.appClass, true);
  assert.equal(r.store.get('qr_app_mode'), '1');
  assert.equal(r.calls.replaceState, '/');
  assert.ok(r.removed.includes('/precios') && r.removed.includes('/registro?next=/precios') && r.removed.includes('sep'));
});

test('appmode.js: referrer android-app:// también activa; el indicador sigue en otras páginas de la misma pestaña', () => {
  assert.equal(runAppMode({ url: 'https://www.qr-generador.com/', referrer: 'android-app://com.qrgenerador.app/' }).on, true);
  const r = runAppMode({ url: 'https://www.qr-generador.com/login', stored: '1' });
  assert.equal(r.on, true);
  assert.equal(r.appClass, true);
});

test('appmode.js: en la web normal no cambia nada', () => {
  const r = runAppMode({ url: 'https://www.qr-generador.com/precios?plan=month' });
  assert.equal(r.on, false);
  assert.equal(r.appClass, false);
  assert.equal(r.calls.replace, null);
  assert.deepEqual(r.removed, []);
  const w = runAppMode({ url: 'https://www.qr-generador.com/?app=web', stored: '1' });
  assert.equal(w.on, false);
});

test('appmode.js: en la app, /precios redirige al generador', () => {
  const r = runAppMode({ url: 'https://www.qr-generador.com/precios', stored: '1' });
  assert.equal(r.calls.replace, '/');
});

// ---- Textos legales y cuenta en modo app (sin pagos) ----
const readPub = (f) => fs.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
function variants(html) {
  const strip = (s, attr) => {
    // quita bloques <div attr>...</div> y elementos con attr (sin anidamiento del mismo tag)
    let prev;
    do { prev = s; s = s.replace(new RegExp('<(\\w+)[^>]*\\s' + attr + '(?=[\\s=>])[^>]*>[\\s\\S]*?</\\1>', 'g'), ''); } while (s !== prev);
    return s;
  };
  const text = (s) => s.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  // appmode.js quita del DOM los enlaces a /precios en modo app (comprobado aparte y en Chrome).
  const noPriceLinks = (x) => x.replace(/<a\b[^>]*href="\/precios[^"]*"[^>]*>[\s\S]*?<\/a>/g, '');
  return { app: text(noPriceLinks(strip(html, 'data-web-only'))), web: text(strip(html, 'data-app-only')) };
}
const PAY = /stripe|\bprecios?\b|suscri|\bpagos?\b|checkout|\bMXN\b|\$\s?\d|renovaci|comprar|se cobra/i;

test('términos: en modo app sin pagos/Stripe/precios; la web conserva la sección de pagos', async () => {
  const html = await (await fetch(base + '/terminos')).text();
  const v = variants(html);
  assert.ok(!PAY.test(v.app), 'app: ' + (v.app.match(PAY) || [])[0]);
  assert.match(v.app, /3\. Cuentas Pro/);
  assert.match(v.app, /disponibles para usuarios con una cuenta Pro/);
  assert.match(v.web, /3\. Plan Pro y pagos/);
  assert.match(v.web, /a través de Stripe/);
  assert.doesNotMatch(v.web, /3\. Cuentas Pro/);
});

test('privacidad: en modo app sin Stripe ni pagos; la web conserva la sección de pagos', async () => {
  const html = await (await fetch(base + '/privacidad')).text();
  const v = variants(html);
  assert.ok(!PAY.test(v.app), 'app: ' + (v.app.match(PAY) || [])[0]);
  assert.match(v.app, /Plan de tu cuenta/);
  assert.match(v.web, /Los pagos los procesa Stripe/);
});

test('cuenta: en modo app se ocultan periodo, renovación y el texto de Stripe', () => {
  const html = readPub('cuenta.html');
  assert.match(html, /<div class="kv" data-web-only><span>Periodo<\/span>/);
  assert.match(html, /<div class="kv" data-web-only><span id="a-renew-label">/);
  assert.match(html, /<span data-app-only>Estado del plan<\/span>/);
  const js = readPub('js/cuenta.js');
  assert.match(js, /window\.QR_APP_MODE \? \(user\.pro \? 'Pro' : 'Gratis'\)/);
  assert.match(js, /s\.cancelAtPeriodEnd && !window\.QR_APP_MODE/);
});

test('panel: aviso de guardar pendiente neutral en modo app', () => {
  const js = readPub('js/panel.js');
  assert.match(js, /window\.QR_APP_MODE \? 'Guardar códigos QR en tu panel está disponible para cuentas Pro\./);
});

test('chat propio: /js/chat.js en las páginas públicas (no en /admin ni offline), sin Smartsupp, y no se carga en modo app', async () => {
  const fs2 = require('node:fs');
  for (const p of ['/', '/qr-wifi', '/acortador', '/precios', '/login', '/registro', '/panel', '/cuenta', '/terminos', '/privacidad', '/recuperar', '/restablecer', '/no-existe']) {
    const html = await (await fetch(base + p)).text();
    assert.match(html, /<script src="\/js\/chat\.js" defer><\/script>/, p);
    assert.ok(html.indexOf('/js/appmode.js') < html.indexOf('/js/chat.js'), p);
    assert.ok(!/smartsupp/i.test(html), p);
  }
  const pub = (f) => fs2.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
  assert.ok(!/\/js\/chat\.js|smartsupp/i.test(pub('admin.html')));
  assert.ok(!/chat\.js|smartsupp/i.test(pub('offline.html')));
  const js = pub('js/chat.js');
  assert.match(js, /if \(window\.QR_APP_MODE \|\| document\.documentElement\.classList\.contains\('app-mode'\)\) return;/);
  assert.ok(!/smartsupp|innerHTML\s*=\s*[^'<]/i.test(js.replace(/bubble\.innerHTML = '<svg[^']*';/, '')), 'sin Smartsupp ni innerHTML con datos');
  const r = await fetch(base + '/js/chat.js');
  assert.equal(r.status, 200);
});

function runAds({ appMode = false, appClass = false } = {}) {
  const appended = [];
  const ctx = {
    QR_APP_MODE: appMode,
    document: {
      readyState: 'complete',
      documentElement: { classList: { contains: (c) => appClass && c === 'app-mode' } },
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: (tag) => ({ tag, async: false, src: '', crossOrigin: '' }),
      head: { appendChild: (el) => appended.push(el) },
      addEventListener: () => {},
    },
  };
  ctx.window = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'ads.js'), 'utf8'), ctx);
  return appended;
}

test('AdSense: la etiqueta sale de index.html a /js/ads.js, que no la carga en modo app; meta google-adsense-account en las páginas públicas', async () => {
  const fs2 = require('node:fs');
  const pub = (f) => fs2.readFileSync(path.join(__dirname, '..', 'public', f), 'utf8');
  const home = await (await fetch(base + '/')).text();
  assert.ok(!/adsbygoogle\.js/.test(home), 'index.html ya no carga adsbygoogle.js directamente');
  assert.match(home, /<script src="\/js\/ads\.js" defer><\/script>/);
  assert.ok(home.indexOf('/js/appmode.js') < home.indexOf('/js/ads.js'));
  const js = pub('js/ads.js');
  assert.match(js, /if \(appMode\)/);
  assert.match(js, /window\.QR_APP_MODE \|\| document\.documentElement\.classList\.contains\('app-mode'\)/);
  assert.match(js, /adsbygoogle\.js\?client=ca-pub-9999537323613489/);
  assert.match(js, /s\.async = true/);
  assert.match(js, /s\.crossOrigin = 'anonymous'/);
  assert.equal((await fetch(base + '/js/ads.js')).status, 200);
  const web = runAds();
  assert.equal(web.length, 1);
  assert.equal(web[0].async, true);
  assert.equal(web[0].crossOrigin, 'anonymous');
  assert.equal(web[0].src, 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-9999537323613489');
  assert.equal(runAds({ appMode: true }).length, 0);
  assert.equal(runAds({ appClass: true }).length, 0);
  for (const p of [...SEO.PAGES.map((x) => x.path), '/acortador', '/precios', '/login', '/registro', '/terminos', '/privacidad', '/cuenta', '/panel', '/recuperar', '/restablecer', '/contacto', '/acerca', '/guias', '/no-existe']) {
    assert.match(await (await fetch(base + p)).text(), /<meta name="google-adsense-account" content="ca-pub-9999537323613489">/, p);
  }
  assert.match(pub('css/styles.css'), /html\.app-mode ins\.adsbygoogle/);
});
