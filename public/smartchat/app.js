'use strict';
// Smart Chat: mensajes del chat, visitas y avisos push. Usa las API de administración existentes.
(function () {
  const $ = (s) => document.querySelector(s);
  let csrf = null;
  const SW_URL = '/smartchat/sw.js';

  function el(tag, attrs = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children) if (c) e.append(c);
    return e;
  }
  const fmt = (ms) => (ms ? new Date(ms).toLocaleString('es-MX', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  function ago(ms) {
    if (!ms) return 'nunca';
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return 'hace ' + s + ' s';
    if (s < 3600) return 'hace ' + Math.round(s / 60) + ' min';
    if (s < 86400) return 'hace ' + Math.round(s / 3600) + ' h';
    return 'hace ' + Math.round(s / 86400) + ' d';
  }

  async function api(method, url, body) {
    const headers = {};
    const opts = { method, credentials: 'same-origin', headers };
    if (method !== 'GET') {
      if (!csrf) csrf = (await (await fetch('/api/config', { credentials: 'same-origin' })).json()).csrf;
      headers['X-CSRF-Token'] = csrf;
      if (body !== undefined) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    }
    let r;
    try { r = await fetch(url, opts); } catch (e) { return { ok: false, status: 0, data: {} }; }
    if (r.status === 401) { location.replace('/smartchat/login'); return { ok: false, status: 401, data: {} }; }
    let j = {}; try { j = await r.json(); } catch (e) { /* sin json */ }
    return { ok: r.ok, status: r.status, data: j };
  }

  // ---- Pestañas
  let tab = 'chat';
  function showTab(name) {
    tab = name;
    for (const b of document.querySelectorAll('.sc-tabs button')) b.classList.toggle('is-active', b.dataset.tab === name);
    $('#view-chat').hidden = name !== 'chat';
    $('#view-visits').hidden = name !== 'visits';
    $('#view-alerts').hidden = name !== 'alerts';
    $('#view-settings').hidden = name !== 'settings';
    if (name === 'visits') { setVisitBadge(0); loadVisits(); }
    if (name === 'alerts') refreshPush();
    if (name === 'settings' && window.SCSettings) window.SCSettings.show();
  }
  for (const b of document.querySelectorAll('.sc-tabs button')) b.addEventListener('click', () => { if (window.SCDetails) window.SCDetails.close(); closeThread(); showTab(b.dataset.tab); });

  // ---- Sonido y contador
  let audioCtx = null;
  function beep() {
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.25, audioCtx.currentTime + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.45);
      o.connect(g); g.connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + 0.45);
    } catch (e) { /* sin audio */ }
  }
  function setUnread(n) {
    const b = $('#b-chat'); b.hidden = !n; b.textContent = String(n);
    document.title = (n ? '(' + n + ') ' : '') + 'Smart Chat';
    try { if ('setAppBadge' in navigator) { n ? navigator.setAppBadge(n) : navigator.clearAppBadge(); } } catch (e) { /* sin insignia */ }
  }
  let visitBadge = 0;
  function setVisitBadge(n) {
    visitBadge = Math.max(0, Number(n) || 0);
    const b = $('#b-visits');
    if (!b) return;
    b.hidden = !visitBadge;
    b.textContent = visitBadge > 9 ? '9+' : String(visitBadge);
  }
  let toastTimer = null;
  function showToast(title, body) {
    const box = $('#sc-toast');
    if (!box) return;
    box.replaceChildren();
    box.append(el('b', { text: title }), body ? el('small', { text: body }) : null);
    box.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { box.hidden = true; }, 6000);
  }
  function soundOn() { return !(window.SC_SETTINGS && window.SC_SETTINGS.sound === false); }

  // ---- Mensajes
  let convs = [], active = null, lastMsgId = 0, knownLatest = null, timerList = null, timerThread = null;
  const label = (c) => c.name || c.email || c.accountEmail || 'Visitante ' + c.id;

  function renderList() {
    const box = $('#conv-list');
    box.replaceChildren();
    $('#chat-empty').hidden = convs.length > 0;
    for (const c of convs) {
      const b = el('button', { type: 'button', class: 'sc-conv' + (c.closed ? ' is-closed' : '') },
        el('b', {}, el('span', { text: label(c) }), c.unread ? el('span', { class: 'sc-pill', text: String(c.unread) }) : null),
        el('small', { text: c.preview || '' }),
        el('small', { text: fmt(c.lastMsgAt) + (c.closed ? ' · cerrada' : '') + (c.accountEmail ? ' · con cuenta' : '') }));
      b.addEventListener('click', () => openConv(c.id));
      const info = el('button', { type: 'button', class: 'sc-conv-info', 'aria-label': 'Detalles de ' + label(c), text: 'ⓘ' });
      info.addEventListener('click', (e) => { e.stopPropagation(); openDetails({ conversationId: c.id, visitorId: c.visitorId }); });
      box.append(el('div', { class: 'sc-conv-wrap' }, b, info));
    }
  }
  async function loadList() {
    const r = await api('GET', '/api/admin/chat');
    if (r.ok) {
      convs = r.data.conversations;
      if (knownLatest !== null && r.data.latestVisitorMsgId > knownLatest && !document.hidden && soundOn()) beep();
      knownLatest = r.data.latestVisitorMsgId;
      setUnread(convs.reduce((n, c) => n + (c.id === active && !document.hidden ? 0 : c.unread), 0));
      if (active == null) renderList();
    }
    clearTimeout(timerList);
    timerList = setTimeout(loadList, 4000);
  }
  const loadListSoon = () => { clearTimeout(timerList); timerList = setTimeout(loadList, 300); };

  function addMsg(m) {
    $('#t-msgs').append(el('div', { class: 'sc-msg ' + (m.sender === 'admin' ? 'me' : 'them') }, el('span', { text: m.body }), el('time', { text: fmt(m.ts) })));
  }
  function renderInfo(c) {
    $('#t-name').textContent = label(c);
    $('#t-sub').textContent = c.page ? 'Página: ' + c.page : '';
    const o = c.origin || {};
    const from = [o.place ? ((o.flag ? o.flag + ' ' : '') + o.place) : '', o.ip ? 'IP ' + o.ip : ''].join(' · ').replace(/^( · )|( · )$/g, '');
    $('#t-info').textContent = [from ? 'Desde: ' + from : '', c.email || '', c.whatsapp ? 'WhatsApp ' + c.whatsapp : '', c.accountEmail ? 'Cuenta: ' + c.accountEmail : 'Sin cuenta', 'Primera visita: ' + fmt(c.firstSeen), 'Última actividad: ' + fmt(c.lastSeen)].filter(Boolean).join(' · ');
    const mail = $('#t-mail');
    mail.hidden = !c.email; if (c.email) mail.href = 'mailto:' + c.email;
    $('#t-close').textContent = c.closed ? 'Reabrir conversación' : 'Cerrar conversación';
    $('#t-close').dataset.closed = c.closed ? '1' : '';
  }
  async function loadThread(initial) {
    if (active == null) return;
    const r = await api('GET', '/api/admin/chat/' + active + '?after=' + (initial ? 0 : lastMsgId));
    if (!r.ok) { if (r.status === 404) closeThread(); return; }
    renderInfo(r.data.conversation);
    const box = $('#t-msgs');
    const stick = initial || box.scrollTop + box.clientHeight >= box.scrollHeight - 60;
    if (initial) box.replaceChildren();
    for (const m of r.data.messages) if (m.id > lastMsgId) { lastMsgId = m.id; addMsg(m); }
    if (stick) box.scrollTop = box.scrollHeight;
    clearTimeout(timerThread);
    timerThread = setTimeout(() => loadThread(false), 3000);
  }
  async function openConv(id) {
    showTab('chat');
    active = id; lastMsgId = 0;
    $('#thread').hidden = false; $('#t-menu').hidden = true; toggleQuick(false);
    await loadThread(true);
    loadListSoon();
  }
  function closeThread() {
    active = null; clearTimeout(timerThread);
    $('#thread').hidden = true;
    renderList();
  }
  function openDetails(opts) {
    if (!window.SCDetails) return;
    window.SCDetails.open(opts || {});
  }
  $('#back').addEventListener('click', () => { closeThread(); loadListSoon(); });
  $('#t-details').addEventListener('click', () => { if (active != null) openDetails({ conversationId: active }); });
  $('#t-details-menu').addEventListener('click', () => { $('#t-menu').hidden = true; if (active != null) openDetails({ conversationId: active }); });

  // Respuestas rápidas (se guardan en Ajustes)
  function renderQuick() {
    const box = $('#t-quick');
    const q = (window.SC_SETTINGS && window.SC_SETTINGS.quickReplies) || [];
    box.replaceChildren();
    if (!q.length) box.append(el('p', { class: 'sc-muted', text: 'No tienes respuestas rápidas. Agrégalas en Ajustes › Respuestas rápidas.' }));
    for (const text of q) {
      const b = el('button', { type: 'button', class: 'sc-quick-item', text });
      b.addEventListener('click', () => {
        const t = $('#t-text');
        t.value = t.value.trim() ? t.value.replace(/\s+$/, '') + '\n' + text : text;
        t.dispatchEvent(new Event('input'));
        toggleQuick(false);
        t.focus();
      });
      box.append(b);
    }
  }
  function toggleQuick(open) {
    const box = $('#t-quick');
    const show = open === undefined ? box.hidden : open;
    if (show) renderQuick();
    box.hidden = !show;
    $('#t-quick-btn').setAttribute('aria-expanded', String(show));
  }
  $('#t-quick-btn').addEventListener('click', async () => { if (window.SCSettings && !window.SC_SETTINGS) await window.SCSettings.load(); toggleQuick(); });
  $('#t-more').addEventListener('click', () => { const m = $('#t-menu'); m.hidden = !m.hidden; $('#t-more').setAttribute('aria-expanded', String(!m.hidden)); });
  $('#t-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = $('#t-text').value.trim();
    if (!t || active == null) return;
    $('#t-send').disabled = true;
    const r = await api('POST', '/api/admin/chat/' + active + '/reply', { text: t });
    $('#t-send').disabled = false;
    if (r.ok) { $('#t-text').value = ''; $('#t-text').style.height = 'auto'; await loadThread(false); loadListSoon(); }
    else alert(r.data.error || 'No se pudo enviar.');
  });
  $('#t-text').addEventListener('input', () => { const t = $('#t-text'); t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 120) + 'px'; });
  $('#t-close').addEventListener('click', async () => {
    if (active == null) return;
    await api('PATCH', '/api/admin/chat/' + active, { closed: !$('#t-close').dataset.closed });
    await loadThread(false); loadListSoon();
  });
  $('#t-del').addEventListener('click', async () => {
    if (active == null || !confirm('¿Eliminar esta conversación y todos sus mensajes? No se puede deshacer.')) return;
    const r = await api('DELETE', '/api/admin/chat/' + active);
    if (r.ok) { closeThread(); loadListSoon(); }
  });

  // ---- Visitas
  let timerVisits = null;
  async function loadVisits() {
    const r = await api('GET', '/api/admin/visits');
    if (r.ok) {
      $('#st-day').textContent = r.data.stats.day;
      $('#st-week').textContent = r.data.stats.week;
      const showBots = $('#show-bots');
      if (showBots) showBots.checked = !!r.data.showBots;
      const ul = $('#visit-list');
      ul.replaceChildren();
      $('#visits-empty').hidden = r.data.visits.length > 0;
      for (const v of r.data.visits) {
        const download = v.download || v.event === 'download';
        const place = v.place ? ((v.flag ? v.flag + ' ' : '') + v.place) : '';
        const meta = [v.isBot ? 'Robot' : '', v.app ? 'app' : v.os, v.place ? '' : v.country, v.source ? 'desde ' + v.source : (v.referrer ? 'desde ' + v.referrer : 'desde Directo')].filter(Boolean).join(' · ');
        const heading = download ? (v.title || v.label || 'Descarga del plugin') : v.path;
        const cls = [v.visitorId ? 'is-link' : '', download ? 'is-download' : '', v.isBot ? 'is-bot' : ''].filter(Boolean).join(' ');
        const li = el('li', Object.assign(cls ? { class: cls } : {}, v.visitorId ? { role: 'button', tabindex: '0' } : {}), el('strong', { text: heading }));
        if (download) li.append(el('small', { text: [v.path, v.host].filter(Boolean).join(' · ') }));
        if (place) li.append(el('small', { class: 'sc-place', text: place }));
        if (v.ip) li.append(el('small', { class: 'sc-ip', text: 'IP ' + v.ip }));
        li.append(el('small', { text: fmt(v.ts) + (meta ? ' · ' + meta : '') + (v.visitorId ? ' · Detalles' : '') }));
        if (v.visitorId) {
          const openV = () => openDetails({ visitorId: v.visitorId });
          li.addEventListener('click', openV);
          li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openV(); } });
        }
        ul.append(li);
      }
    }
    clearTimeout(timerVisits);
    if (tab === 'visits') timerVisits = setTimeout(loadVisits, 15000);
  }
  $('#show-bots').addEventListener('change', async () => {
    const r = await api('POST', '/api/admin/chat-settings', { showBots: $('#show-bots').checked });
    if (!r.ok) $('#show-bots').checked = !$('#show-bots').checked;
    if (window.SCSettings && r.ok) window.SCSettings.load();
    loadVisits();
  });

  // ---- Avisos (push)
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  let publicKey = '';
  function b64ToBytes(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }
  const result = (t, kind) => { const p = $('#push-result'); p.textContent = t || ''; p.hidden = !t; p.className = 'sc-result' + (kind ? ' ' + kind : ''); };
  const registration = () => navigator.serviceWorker.register(SW_URL, { scope: '/smartchat/' }).then(() => navigator.serviceWorker.ready);
  async function lastPush() {
    try { const c = await caches.open('sc-diag'); const r = await c.match('/__push'); return r ? await r.json() : null; } catch (e) { return null; }
  }
  function diagLine(k, v) { return el('li', {}, el('b', { text: k + ': ' }), document.createTextNode(v)); }

  async function refreshPush() {
    const r = await api('GET', '/api/admin/push');
    if (!r.ok) return;
    const d = r.data;
    publicKey = d.publicKey;
    $('#push-chat').checked = d.settings.chat;
    $('#push-visits').checked = d.settings.visits;
    let sub = null, perm = supported ? Notification.permission : 'no disponible';
    if (supported) { try { sub = await (await registration()).pushManager.getSubscription(); } catch (e) { /* sin SW */ } }
    const on = !!sub && perm === 'granted';
    $('#push-status').textContent = !supported ? 'Este navegador no admite avisos push.' : perm === 'denied' ? 'Los avisos están bloqueados para Smart Chat en Android.' : on ? 'Avisos activados en este celular.' : 'Avisos desactivados en este celular.';
    $('#push-enable').hidden = on || !supported;
    $('#push-test').hidden = !on;
    $('#push-disable').hidden = !on;
    const lp = await lastPush();
    const ul = $('#diag'); ul.replaceChildren();
    ul.append(
      diagLine('Permiso de notificaciones', { granted: 'concedido', denied: 'bloqueado', default: 'sin decidir' }[perm] || perm),
      diagLine('Suscripción de este celular', sub ? 'sí' : 'no'),
      diagLine('Celulares registrados en el servidor', String(d.devices)),
      diagLine('Último aviso recibido por este celular', lp ? ago(lp.ts) + (lp.shown === false ? ' (no se pudo mostrar: ' + (lp.err || 'error') + ')' : ' (mostrado)') : 'ninguno todavía'),
      diagLine('Servicio push aceptó el último envío', d.deviceList.length && d.deviceList[0].lastOk ? ago(d.deviceList[0].lastOk) : 'nunca'));
    const vd = d.visitDiag;
    if (vd) {
      const la = vd.lastAlert;
      const skips = Object.entries(vd.skips || {}).map(([k, n]) => n + '× ' + k).join('; ');
      ul.append(
        diagLine('Último aviso de visita enviado', la ? ago(la.ts) + ' → ' + la.sent + ' celular(es) aceptaron' + (la.failed ? ', ' + la.failed + ' fallaron' : '') + (la.removed ? ', ' + la.removed + ' dados de baja' : '') : 'ninguno todavía'),
        diagLine('Visitas recibidas desde el último reinicio del servidor', vd.beacons + ' (' + vd.counted + ' contaron)'),
        diagLine('Última visita que contó', vd.lastCounted ? ago(vd.lastCounted.ts) + ' (' + vd.lastCounted.path + ')' : 'ninguna'),
        diagLine('Visitas que no avisaron', skips || 'ninguna'));
    }
  }
  async function enable() {
    result('');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { result('Necesitas permitir las notificaciones de Smart Chat en Android para recibir avisos.', 'bad'); return refreshPush(); }
      const reg = await registration();
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
      const r = await api('POST', '/api/admin/push/subscribe', { subscription: sub.toJSON() });
      result(r.ok ? 'Avisos activados. Toca «Enviar notificación de prueba» para comprobar.' : (r.data.error || 'No se pudo guardar la suscripción.'), r.ok ? 'ok' : 'bad');
    } catch (e) { result('No se pudo activar: ' + (e && e.message ? e.message : e), 'bad'); }
    refreshPush();
  }
  async function disable() {
    try {
      const sub = await (await registration()).pushManager.getSubscription();
      if (sub) { await api('POST', '/api/admin/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
      result('Avisos desactivados en este celular.');
    } catch (e) { result('No se pudo desactivar.', 'bad'); }
    refreshPush();
  }
  async function test() {
    result('Enviando…');
    $('#push-test').disabled = true;
    const before = (await lastPush()) || { ts: 0 };
    const r = await api('POST', '/api/admin/push/test');
    $('#push-test').disabled = false;
    if (!r.ok) { result(r.data.error || 'No se pudo enviar la prueba.', 'bad'); return refreshPush(); }
    const d = r.data;
    let txt = 'Servidor: enviadas ' + d.sent + ' · fallidas ' + d.failed + ' · quitadas ' + d.removed + '.';
    if (!d.sent) { result(txt + '\nEl servicio push no aceptó el envío. Desactiva y vuelve a activar los avisos.', 'bad'); return refreshPush(); }
    // Espera a que el celular confirme que recibió el aviso (lo registra el service worker).
    let got = null;
    for (let i = 0; i < 25 && !got; i++) {
      await new Promise((ok) => setTimeout(ok, 1000));
      const lp = await lastPush();
      if (lp && lp.ts > before.ts) got = lp;
    }
    if (got && got.shown) result(txt + '\nEl celular recibió el aviso y lo mostró. ✔', 'ok');
    else if (got) result(txt + '\nEl celular recibió el aviso pero Android no dejó mostrarlo (' + (got.err || 'sin detalle') + '). Revisa Ajustes > Apps > Smart Chat > Notificaciones.', 'bad');
    else result(txt + '\nEl servidor lo envió pero este celular no lo recibió en 25 segundos. Si no aparece, revisa que Smart Chat tenga las notificaciones permitidas y sin ahorro de batería.', 'bad');
    refreshPush();
  }
  async function saveSettings() {
    const r = await api('POST', '/api/admin/push/settings', { visits: $('#push-visits').checked, chat: $('#push-chat').checked });
    if (!r.ok) result('No se pudo guardar.', 'bad');
  }
  $('#push-enable').addEventListener('click', enable);
  $('#push-disable').addEventListener('click', disable);
  $('#push-test').addEventListener('click', test);
  $('#push-chat').addEventListener('change', saveSettings);
  $('#push-visits').addEventListener('change', saveSettings);

  // ---- Enlaces desde notificaciones: /smartchat/#chat=ID, #visitas, #avisos
  function openFromHash(hash) {
    const h = String(hash || '');
    const m = /chat=(\d+)/.exec(h);
    if (m) openConv(Number(m[1]));
    else if (/visitas/.test(h)) { closeThread(); showTab('visits'); }
    else if (/avisos/.test(h)) { closeThread(); showTab('alerts'); }
    else if (/ajustes/.test(h)) { closeThread(); showTab('settings'); }
  }
  window.addEventListener('hashchange', () => openFromHash(location.hash));
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'open') openFromHash(e.data.hash); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { loadListSoon(); if (tab === 'visits') loadVisits(); } });

  function onLiveDownload(data) {
    const title = (data && data.alertTitle) || 'Descarga del plugin';
    const body = (data && (data.body || data.label || data.title)) || 'Descarga del plugin';
    showToast(title, body);
    if (!document.hidden && soundOn()) beep();
    if (tab !== 'visits') setVisitBadge(visitBadge + 1);
    if (tab === 'visits') loadVisits();
    if (window.SCDetails && window.SCDetails.isOpen()) { /* Detalles recarga solo cada 4 s */ }
  }
  function connectLive() {
    if (!window.EventSource) return;
    try {
      const es = new EventSource('/api/admin/events');
      es.addEventListener('download', (e) => {
        let data = {};
        try { data = JSON.parse(e.data); } catch (err) { data = {}; }
        onLiveDownload(data);
      });
      es.addEventListener('visit', () => { if (tab === 'visits') loadVisits(); });
    } catch (e) { /* sin SSE: la lista de visitas sigue actualizándose al abrir la pestaña */ }
  }

  (async () => {
    const me = await fetch('/api/me', { credentials: 'same-origin' }).then((r) => r.json()).catch(() => ({}));
    if (!me.user) { location.replace('/smartchat/login'); return; }
    if (!me.user.admin) { location.replace('/smartchat/login?e=1'); return; }
    $('#who').textContent = me.user.email;
    if (supported) registration().catch(() => {});
    loadList();
    connectLive();
    openFromHash(location.hash);
  })();
})();
