'use strict';
// Notificaciones push (Web Push + VAPID) para el administrador: visitas al sitio y mensajes nuevos del chat.
// Las llaves VAPID se generan una vez y se guardan en la base (volumen persistente); VAPID_PUBLIC_KEY /
// VAPID_PRIVATE_KEY en el entorno tienen prioridad si existen. No se usan servicios de pago de terceros:
// el aviso viaja por el servicio push del propio navegador (en Android, el de Chrome).
const crypto = require('node:crypto');
const GEO = require('./geo');
const BOT = require('./botfilter');

let webpush = null;
try { webpush = require('web-push'); } catch { /* sin la dependencia: el push queda desactivado, el resto del sitio sigue */ }

const VISIT_THROTTLE_MS = 30 * 60e3;   // una notificación por visitante cada 30 min
const VISIT_GLOBAL_MS = 2 * 60e3;      // como máximo una notificación de visitas cada 2 min (se agrupan)
const CHAT_CONV_MS = 60e3;             // una notificación por conversación de chat cada minuto
const ADMIN_IP_DAYS = 30;

function migrate(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      endpoint TEXT NOT NULL UNIQUE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_id INTEGER,
      user_agent TEXT,
      created_at INTEGER NOT NULL,
      last_ok INTEGER
    );
    CREATE TABLE IF NOT EXISTS site_visits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      path TEXT NOT NULL,
      country TEXT,
      os TEXT,
      app INTEGER NOT NULL DEFAULT 0,
      referrer TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_site_visits_ts ON site_visits(ts);
  `);
  // Ubicación aproximada e IP de cada visita (solo las ve el administrador en Smart Chat).
  const cols = db.prepare('PRAGMA table_info(site_visits)').all().map((c) => c.name);
  for (const [c, t] of [['ip', 'TEXT'], ['city', 'TEXT'], ['region', 'TEXT'], ['cc', 'TEXT'], ['visitor_id', 'TEXT'], ['event', 'TEXT'], ['title', 'TEXT'], ['version', 'TEXT'], ['host', 'TEXT'], ['is_bot', 'INTEGER NOT NULL DEFAULT 0']]) if (!cols.includes(c)) db.exec(`ALTER TABLE site_visits ADD COLUMN ${c} ${t}`);
  backfillBots(db);
  db.prepare('DELETE FROM site_visits WHERE ts < ?').run(Date.now() - 90 * 86400e3);
  // Conversaciones del chat: de dónde escribe el visitante (IP y ubicación aproximada).
  const ccols = db.prepare('PRAGMA table_info(chat_conversations)').all().map((c) => c.name);
  if (ccols.length) for (const [c, t] of [['ip', 'TEXT'], ['city', 'TEXT'], ['region', 'TEXT'], ['cc', 'TEXT']]) if (!ccols.includes(c)) db.exec(`ALTER TABLE chat_conversations ADD COLUMN ${c} ${t}`);
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');

function generateVapid() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const pub = publicKey.export({ format: 'jwk' });
  const prv = privateKey.export({ format: 'jwk' });
  return {
    publicKey: b64u(Buffer.concat([Buffer.from([4]), Buffer.from(pub.x, 'base64url'), Buffer.from(pub.y, 'base64url')])),
    privateKey: prv.d,
  };
}

function vapidKeys(db, getSetting, setSetting) {
  const ep = process.env.VAPID_PUBLIC_KEY, er = process.env.VAPID_PRIVATE_KEY;
  if (ep && er) return { publicKey: ep.trim(), privateKey: er.trim(), source: 'env' };
  let publicKey = getSetting(db, 'vapid_public'), privateKey = getSetting(db, 'vapid_private');
  if (!publicKey || !privateKey) {
    ({ publicKey, privateKey } = generateVapid());
    setSetting(db, 'vapid_public', publicKey);
    setSetting(db, 'vapid_private', privateKey);
  }
  return { publicKey, privateKey, source: 'db' };
}

const BOT_UA = /bot|crawl|spider|slurp|compatible|headless|python|curl|wget|httpclient|http-client|java\/|go-http|node-fetch|undici|axios|okhttp|scrapy|preview|facebookexternalhit|whatsapp|telegram|lighthouse|pagespeed|pingdom|uptime|monitor|phantom|selenium|puppeteer|playwright|libwww|apache-http|postman|insomnia|reqwest|aiohttp|feed|validator|scan|check/i;
const NOISE_PATH = /wp-|xmlrpc|\.php|\.env|\.git|phpmyadmin|cgi-bin|\.aspx?$/i;
function isBotUa(ua) { return !ua || BOT_UA.test(ua); }

// Marca visitas ya guardadas cuya IP cae en un rango de centro de datos.
function backfillBots(db) {
  const cols = db.prepare('PRAGMA table_info(site_visits)').all().map((c) => c.name);
  if (!cols.includes('is_bot') || !cols.includes('ip')) return 0;
  const rows = db.prepare('SELECT id, ip FROM site_visits WHERE IFNULL(is_bot, 0) = 0 AND ip IS NOT NULL AND ip != \'\'').all();
  if (!rows.length) return 0;
  const upd = db.prepare('UPDATE site_visits SET is_bot = 1 WHERE id = ?');
  let n = 0;
  for (const r of rows) {
    if (BOT.isDatacenterIp(r.ip)) { upd.run(r.id); n++; }
  }
  return n;
}

function osFromUa(ua) {
  if (/android/i.test(ua)) return 'Android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'iPhone';
  if (/windows/i.test(ua)) return 'Windows';
  if (/mac os x|macintosh/i.test(ua)) return 'Mac';
  if (/cros/i.test(ua)) return 'ChromeOS';
  if (/linux/i.test(ua)) return 'Linux';
  return '';
}
// País solo si la plataforma lo da en cabeceras (Cloudflare, etc.); no se consulta ningún servicio externo.
function countryFromHeaders(h) {
  for (const k of ['cf-ipcountry', 'x-vercel-ip-country', 'cloudfront-viewer-country', 'x-country-code']) {
    const v = String(h[k] || '').trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(v) && v !== 'XX' && v !== 'T1') return v;
  }
  return '';
}
function countryName(code) {
  if (!code) return '';
  try { return new Intl.DisplayNames(['es'], { type: 'region' }).of(code) || code; } catch { return code; }
}
// Origen del tráfico a partir del dominio que refirió la visita.
const SOURCES = [
  [/(^|\.)google\./, 'Google'], [/(^|\.)(facebook\.com|fb\.com|fb\.me)$/, 'Facebook'], [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)(bing\.com)$/, 'Bing'], [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'X'], [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'], [/(^|\.)(whatsapp\.com|wa\.me)$/, 'WhatsApp'], [/(^|\.)linkedin\.com$/, 'LinkedIn'],
  [/(^|\.)(duckduckgo\.com)$/, 'DuckDuckGo'], [/(^|\.)yahoo\./, 'Yahoo'], [/(^|\.)pinterest\./, 'Pinterest'], [/(^|\.)reddit\.com$/, 'Reddit'],
  [/(^|\.)threads\.net$/, 'Threads'], [/(^|\.)telegram\.org$|(^|\.)t\.me$/, 'Telegram'], [/^android-app:/, 'app Android'],
];
function sourceName(ref) {
  const r = String(ref || '').toLowerCase().replace(/^www\./, '');
  if (!r) return 'Directo';
  for (const [re, name] of SOURCES) if (re.test(r)) return name;
  return r;
}
// "🇲🇽 Monterrey, NL, México" (o el país de las cabeceras si la base local no lo sabe)
function placeOf(v, opts) {
  const cc = v.cc || v.country || '';
  if (!cc) return '';
  const text = GEO.placeText({ city: v.city, region: v.region, country: cc }, opts);
  return (GEO.flagEmoji(cc) + ' ' + text).trim();
}
// "🇲🇽 Monterrey, NL, México · IP 1.2.3.4 · /qr-wifi · Google · Android"
function visitBody(v) {
  const place = placeOf(v);
  return [place ? 'Visita desde ' + place : v.path, v.ip ? 'IP ' + v.ip : '', place ? v.path : '', sourceName(v.referrer), v.app ? 'app' : v.os].filter(Boolean).join(' · ');
}
function isDownload(v) {
  return !!(v && (v.event === 'download' || v.kind === 'download'));
}
// "Descarga REDSA SEO v2.7.3 · www.redsaseo.com · 🇲🇽 Monterrey, NL, México · IP 1.2.3.4"
function downloadBody(v) {
  const label = String((v && (v.title || v.label)) || 'Descarga del plugin').slice(0, 80);
  const host = String((v && v.host) || 'www.redsaseo.com').slice(0, 80);
  const place = placeOf(v || {});
  return [label + ' · ' + host, place, v && v.ip ? 'IP ' + v.ip : ''].filter(Boolean).join(' · ');
}
function downloadPayload(v) {
  return { title: 'Descarga del plugin', body: downloadBody(v), url: '/smartchat/#visitas', tag: 'download', kind: 'download' };
}
// Texto corto para el chat: "🇨🇴 Medellín, ANT · IP 1.2.3.4"
function originText(v) {
  if (!v) return '';
  const place = placeOf(v, { short: true });
  return [place, v.ip ? 'IP ' + v.ip : ''].filter(Boolean).join(' · ');
}

function createNotifier({ db, getSetting, setSetting, sender, now = () => Date.now(), subject }) {
  const keys = vapidKeys(db, getSetting, setSetting);
  const vapid = { subject: subject || 'mailto:admin@example.com', publicKey: keys.publicKey, privateKey: keys.privateKey };
  const state = {
    sender: sender || (webpush ? (sub, payload, opts) => webpush.sendNotification(sub, payload, opts) : null),
    visitSeen: new Map(),   // clave de visitante -> última notificación
    chatSeen: new Map(),    // conversación -> última notificación
    pending: [],            // visitas por avisar (agrupadas)
    lastVisitSent: 0,
    timer: null,
    diag: { since: Date.now(), beacons: 0, counted: 0, lastCounted: null, skips: {}, lastSkip: null, lastAlert: null },
  };
  try { const saved = JSON.parse(getSetting(db, 'visit_alert_diag') || 'null'); if (saved && saved.ts) state.diag.lastAlert = saved; } catch { /* sin histórico */ }
  // Diagnóstico de avisos de visitas: por qué una visita no avisó y qué pasó con el último aviso.
  function noteBeacon() { state.diag.beacons++; }
  function noteSkip(reason) {
    const d = state.diag; d.skips[reason] = (d.skips[reason] || 0) + 1; d.lastSkip = { ts: now(), reason };
  }
  function noteAlert(a) {
    state.diag.lastAlert = a;
    try { setSetting(db, 'visit_alert_diag', JSON.stringify(a)); } catch { /* sin guardar */ }
  }
  const visitDiag = () => ({ since: state.diag.since, beacons: state.diag.beacons, counted: state.diag.counted, lastCounted: state.diag.lastCounted, skips: state.diag.skips, lastSkip: state.diag.lastSkip, lastAlert: state.diag.lastAlert });

  const settings = () => {
    let s = {};
    try { s = JSON.parse(getSetting(db, 'push_settings') || '{}'); } catch { /* por defecto */ }
    return { visits: s.visits !== false, chat: s.chat !== false };
  };
  const saveSettings = (s) => setSetting(db, 'push_settings', JSON.stringify({ visits: !!s.visits, chat: !!s.chat }));

  function addSubscription(sub, { userId, ua }) {
    const e = String((sub && sub.endpoint) || ''), p = String((sub && sub.keys && sub.keys.p256dh) || ''), a = String((sub && sub.keys && sub.keys.auth) || '');
    if (!/^https:\/\/[^\s]{8,600}$/.test(e) || !/^[A-Za-z0-9_-]{20,200}$/.test(p) || !/^[A-Za-z0-9_-]{10,100}$/.test(a)) return false;
    db.prepare('INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_id, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth, user_id = excluded.user_id, user_agent = excluded.user_agent')
      .run(e, p, a, userId || null, String(ua || '').slice(0, 200), now());
    return true;
  }
  const removeSubscription = (endpoint) => db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').run(String(endpoint || '')).changes > 0;
  const countSubscriptions = () => db.prepare('SELECT COUNT(*) c FROM push_subscriptions').get().c;

  // Envía a todos los dispositivos del administrador. Quita los que el servicio push ya no reconoce (404/410).
  async function sendAll(payload) {
    const res = { sent: 0, failed: 0, removed: 0 };
    if (!state.sender) { res.failed = countSubscriptions(); res.unavailable = true; return res; }
    const subs = db.prepare('SELECT * FROM push_subscriptions').all();
    const body = JSON.stringify(payload);
    await Promise.all(subs.map(async (s) => {
      try {
        await state.sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { vapidDetails: vapid, TTL: 3600, urgency: 'high', timeout: 10000 });
        res.sent++;
        db.prepare('UPDATE push_subscriptions SET last_ok = ? WHERE id = ?').run(now(), s.id);
      } catch (e) {
        const code = e && e.statusCode;
        if (code === 404 || code === 410) { db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(s.id); res.removed++; }
        else { res.failed++; console.error('[push] error', code || (e && e.message)); }
      }
    }));
    console.log('[push] ' + (payload.kind || 'aviso') + ': enviadas=' + res.sent + ' fallidas=' + res.failed + ' quitadas=' + res.removed);
    return res;
  }

  function prune() {
    const t = now();
    for (const m of [state.visitSeen, state.chatSeen]) {
      if (m.size > 2000) for (const [k, v] of m) if (t - v > VISIT_THROTTLE_MS) m.delete(k);
    }
  }

  function flushVisits() {
    clearTimeout(state.timer); state.timer = null;
    if (!state.pending.length) return Promise.resolve();
    const t = now();
    const wait = state.lastVisitSent + VISIT_GLOBAL_MS - t;
    if (wait > 0) { state.timer = setTimeout(flushVisits, wait); if (state.timer.unref) state.timer.unref(); return Promise.resolve(); }
    const batch = state.pending; state.pending = [];
    state.lastVisitSent = t;
    const last = batch[batch.length - 1];
    const payload = batch.length === 1
      ? { title: 'Nueva visita', body: visitBody(last), url: '/smartchat/#visitas', tag: 'visit', kind: 'visit' }
      : { title: batch.length + ' visitas nuevas', body: 'Última: ' + visitBody(last), url: '/smartchat/#visitas', tag: 'visit', kind: 'visit' };
    return sendAll(payload).then((r) => {
      noteAlert({ ts: t, body: payload.body, count: batch.length, sent: r.sent, failed: r.failed, removed: r.removed, unavailable: !!r.unavailable });
      return r;
    });
  }

  // Una visita real (ya filtrada). Máximo una notificación por visitante cada 30 min y una cada 2 min en total.
  function notifyVisit(v, keysSeen) {
    state.diag.counted++; state.diag.lastCounted = { ts: now(), path: v.path };
    if (!settings().visits) { noteSkip('avisos de visitas apagados en Smart Chat'); return false; }
    if (!countSubscriptions()) { noteSkip('ningún celular registrado'); return false; }
    const t = now();
    for (const k of keysSeen) { const prev = state.visitSeen.get(k); if (prev && t - prev < VISIT_THROTTLE_MS) { noteSkip('mismo visitante avisado hace menos de 30 min'); return false; } }
    for (const k of keysSeen) state.visitSeen.set(k, t);
    prune();
    state.pending.push(v);
    flushVisits();
    return true;
  }

  // Descarga del plugin: aviso inmediato, sin el tope de 30 min por visitante ni la agrupación de 2 min.
  function notifyDownload(v) {
    state.diag.counted++; state.diag.lastCounted = { ts: now(), path: v.path };
    if (!settings().visits) { noteSkip('avisos de visitas apagados en Smart Chat'); return Promise.resolve(false); }
    if (!countSubscriptions()) { noteSkip('ningún celular registrado'); return Promise.resolve(false); }
    const payload = downloadPayload(v);
    return sendAll(payload).then((r) => {
      noteAlert({ ts: now(), body: payload.body, count: 1, sent: r.sent, failed: r.failed, removed: r.removed, unavailable: !!r.unavailable });
      return true;
    });
  }

  // Mensaje nuevo de un visitante en el chat: siempre avisa, máximo una vez por minuto por conversación.
  function notifyChat(conv, text) {
    if (!settings().chat || !countSubscriptions()) return Promise.resolve(false);
    const t = now();
    const prev = state.chatSeen.get(conv.id);
    if (prev && t - prev < CHAT_CONV_MS) return Promise.resolve(false);
    state.chatSeen.set(conv.id, t);
    prune();
    const who = conv.name || conv.email || 'Visitante';
    const origin = originText(conv.origin);
    return sendAll({ title: 'Nuevo mensaje en el chat', body: who + ': ' + String(text).replace(/\s+/g, ' ').slice(0, 120) + (origin ? '\n' + origin : ''), url: '/smartchat/#chat=' + conv.id, tag: 'chat-' + conv.id, kind: 'chat' }).then(() => true);
  }

  const sendTest = () => sendAll({ title: 'Prueba de Smart Chat', body: 'Las notificaciones funcionan en este dispositivo.', url: '/smartchat/#avisos', tag: 'test', kind: 'test' });

  function recordVisit(v) {
    db.prepare('INSERT INTO site_visits (ts, path, country, os, app, referrer, ip, city, region, cc, visitor_id, event, title, version, host, is_bot) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(now(), v.path, v.country || v.cc || null, v.os || null, v.app ? 1 : 0, v.referrer || null, v.ip || null, v.city || null, v.region || null, v.cc || null, v.visitorId || null,
        isDownload(v) ? 'download' : (v.event || null), v.title || null, v.version || null, v.host || null, v.isBot ? 1 : 0);
  }
  const showBots = () => getSetting(db, 'chatset_show_bots') === '1';
  function recentVisits(limit = 100, includeBots) {
    const bots = includeBots === undefined ? showBots() : !!includeBots;
    const sql = bots
      ? 'SELECT ts, path, country, os, app, referrer, ip, city, region, cc, visitor_id, event, title, version, host, is_bot FROM site_visits WHERE ts >= ? ORDER BY id DESC LIMIT ?'
      : 'SELECT ts, path, country, os, app, referrer, ip, city, region, cc, visitor_id, event, title, version, host, is_bot FROM site_visits WHERE ts >= ? AND IFNULL(is_bot, 0) = 0 ORDER BY id DESC LIMIT ?';
    const rows = db.prepare(sql).all(now() - 7 * 86400e3, limit);
    return rows.map((r) => {
      const cc = r.cc || r.country || '';
      const download = r.event === 'download';
      return { ts: r.ts, path: r.path, country: countryName(cc), os: r.os || '', app: !!r.app, referrer: r.referrer || '',
        ip: r.ip || '', city: GEO.cleanCity(r.city), region: GEO.regionName(cc, r.region), flag: GEO.flagEmoji(cc),
        place: cc ? GEO.placeText({ city: r.city, region: r.region, country: cc }) : '', source: sourceName(r.referrer),
        visitorId: r.visitor_id || '', event: r.event || '', title: r.title || '', version: r.version || '', host: r.host || '',
        download, isBot: !!r.is_bot, label: download ? (r.title || 'Descarga del plugin') : r.path };
    });
  }
  // Guarda IP y ubicación aproximada de quien escribe en el chat (solo lo ve el administrador).
  function noteChatOrigin(convId, ip) {
    if (!convId || !ip) return;
    const g = GEO.lookup(ip) || {};
    try { db.prepare('UPDATE chat_conversations SET ip = ?, city = ?, region = ?, cc = ? WHERE id = ?').run(String(ip).slice(0, 64), g.city || null, g.region || null, g.country || null, convId); } catch { /* columnas no disponibles */ }
  }
  function chatOrigin(conv) {
    if (!conv) return null;
    const cc = conv.cc || '';
    return { ip: conv.ip || '', cc, city: GEO.cleanCity(conv.city), region: GEO.regionName(cc, conv.region), country: countryName(cc), flag: GEO.flagEmoji(cc),
      place: cc ? GEO.placeText({ city: conv.city, region: conv.region, country: cc }) : '' };
  }
  function deviceList() {
    return db.prepare('SELECT id, endpoint, user_agent, created_at, last_ok FROM push_subscriptions ORDER BY id DESC LIMIT 20').all().map((d) => {
      let host = ''; try { host = new URL(d.endpoint).host; } catch { /* inválido */ }
      return { id: d.id, host, userAgent: (d.user_agent || '').slice(0, 120), createdAt: d.created_at, lastOk: d.last_ok };
    });
  }
  function visitStats(includeBots) {
    const t = now();
    const bots = includeBots === undefined ? showBots() : !!includeBots;
    const q = bots
      ? db.prepare('SELECT COUNT(*) c FROM site_visits WHERE ts >= ?')
      : db.prepare('SELECT COUNT(*) c FROM site_visits WHERE ts >= ? AND IFNULL(is_bot, 0) = 0');
    const startToday = new Date(t - 6 * 3600e3); startToday.setUTCHours(0, 0, 0, 0);
    return { today: q.get(startToday.getTime() + 6 * 3600e3).c, day: q.get(t - 86400e3).c, week: q.get(t - 7 * 86400e3).c, showBots: bots };
  }

  // IP (con hash) desde la que el administrador entró hace poco: sus propias visitas no cuentan.
  function noteAdminIp(ipH) {
    if (!ipH) return;
    let m = {};
    try { m = JSON.parse(getSetting(db, 'admin_ips') || '{}'); } catch { m = {}; }
    const t = now();
    m[ipH] = t;
    for (const k of Object.keys(m)) if (t - m[k] > ADMIN_IP_DAYS * 86400e3) delete m[k];
    setSetting(db, 'admin_ips', JSON.stringify(m));
  }
  function isAdminIp(ipH) {
    try { const m = JSON.parse(getSetting(db, 'admin_ips') || '{}'); return !!(m[ipH] && now() - m[ipH] < ADMIN_IP_DAYS * 86400e3); } catch { return false; }
  }

  return { vapid, publicKey: keys.publicKey, keySource: keys.source, available: () => !!state.sender, setSender(fn) { state.sender = fn; }, state,
    settings, saveSettings, addSubscription, removeSubscription, countSubscriptions, sendAll, sendTest, notifyVisit, notifyDownload, notifyChat, flushVisits, recordVisit, visitStats, recentVisits, showBots, noteBeacon, noteSkip, visitDiag, noteChatOrigin, chatOrigin, deviceList, noteAdminIp, isAdminIp };
}

module.exports = { sourceName, placeOf, originText, migrate, backfillBots, createNotifier, generateVapid, isBotUa, osFromUa, countryFromHeaders, countryName, visitBody, downloadBody, downloadPayload, isDownload, NOISE_PATH, VISIT_THROTTLE_MS, VISIT_GLOBAL_MS, CHAT_CONV_MS };
