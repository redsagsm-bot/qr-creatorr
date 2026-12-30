'use strict';
// Smart Chat: pestaña "Ajustes" (perfil del agente, estado en línea, cuenta, notificaciones, bienvenida, respuestas rápidas).
(function () {
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) { if (v === null || v === undefined || v === false) continue; if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else e.setAttribute(k, v === true ? '' : String(v)); }
    for (const c of kids) if (c) e.append(c);
    return e;
  };
  let csrf = null, data = null, loading = null;

  async function api(method, url, body) {
    const headers = {};
    const opts = { method, credentials: 'same-origin', headers };
    if (method !== 'GET') {
      if (!csrf) csrf = (await (await fetch('/api/config', { credentials: 'same-origin' })).json()).csrf;
      headers['X-CSRF-Token'] = csrf;
      if (body !== undefined) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    }
    let r;
    try { r = await fetch(url, opts); } catch (e) { return { ok: false, status: 0, data: { error: 'Sin conexión.' } }; }
    // 401 de cambiar-contrasena = contraseña actual incorrecta (no sesión vencida).
    if (r.status === 401 && url !== '/api/auth/cambiar-contrasena') { location.replace('/smartchat/login'); return { ok: false, status: 401, data: {} }; }
    let j = {}; try { j = await r.json(); } catch (e) { /* sin json */ }
    return { ok: r.ok, status: r.status, data: j };
  }
  function msg(sel, text, kind) { const p = $(sel); p.textContent = text || ''; p.hidden = !text; p.className = 'st-msg' + (kind ? ' ' + kind : ''); }

  function render() {
    if (!data) return;
    $('#st-name').textContent = data.agentName || '';
    $('#st-email').textContent = data.email || '';
    $('#st-project').textContent = data.project || 'www.qr-generador.com';
    const img = $('#st-avatar-img'), ini = $('#st-avatar-initial');
    if (data.agentAvatar) { img.src = data.agentAvatar; img.hidden = false; ini.hidden = true; }
    else { img.hidden = true; img.removeAttribute('src'); ini.hidden = false; ini.textContent = (data.agentName || 'G').trim().charAt(0).toUpperCase() || 'G'; }
    $('#st-online').checked = !!data.online;
    $('#st-status-label').textContent = 'Estado actual: ' + (data.online ? 'En línea' : 'Desconectado');
    $('#st-status-sub').textContent = data.online ? 'Los visitantes ven el punto verde «En línea».' : 'Los visitantes ven «Desconectado» y deben dejar su nombre y correo o WhatsApp.';
    $('#st-name-in').value = data.agentName || '';
    $('#st-email-in').value = data.email || '';
    $('#st-push-chat').checked = !!(data.push && data.push.chat);
    $('#st-push-visits').checked = !!(data.push && data.push.visits);
    $('#st-sound').checked = data.sound !== false;
    const bots = $('#st-show-bots');
    if (bots) bots.checked = !!data.showBots;
    const visitsToggle = $('#show-bots');
    if (visitsToggle) visitsToggle.checked = !!data.showBots;
    const w = data.welcome || '';
    $('#st-welcome-preview').textContent = w;
    if (document.activeElement !== $('#st-welcome-in')) $('#st-welcome-in').value = w;
    const q = data.quickReplies || [];
    $('#st-quick-count').textContent = q.length ? q.length + (q.length === 1 ? ' guardada' : ' guardadas') : 'Ninguna todavía';
    const ul = $('#st-quick-list'); ul.replaceChildren();
    q.forEach((text, i) => {
      const del = el('button', { type: 'button', class: 'st-del', 'aria-label': 'Eliminar respuesta rápida', text: 'Eliminar' });
      del.addEventListener('click', async () => {
        const next = q.filter((_, j) => j !== i);
        const r = await save({ quickReplies: next });
        msg('#st-quick-msg', r.ok ? 'Respuesta eliminada.' : (r.data.error || 'No se pudo eliminar.'), r.ok ? 'ok' : 'bad');
      });
      ul.append(el('li', {}, el('span', { text }), del));
    });
  }
  async function load() {
    if (loading) return loading;
    loading = (async () => {
      const r = await api('GET', '/api/admin/chat-settings');
      if (r.ok) { data = r.data; render(); window.SC_SETTINGS = data; }
    })().finally(() => { loading = null; });
    return loading;
  }
  async function save(patch) {
    const r = await api('POST', '/api/admin/chat-settings', patch);
    if (r.ok) { data = r.data; render(); window.SC_SETTINGS = data; }
    return r;
  }

  // Subpantallas
  const subs = ['account', 'notif', 'welcome', 'quick'];
  function showSub(name) {
    $('#st-main').hidden = !!name;
    for (const s of subs) $('#st-' + s).hidden = s !== name;
    window.scrollTo(0, 0);
  }
  for (const b of document.querySelectorAll('[data-st]')) b.addEventListener('click', () => showSub(b.dataset.st));
  for (const b of document.querySelectorAll('[data-st-back]')) b.addEventListener('click', () => showSub(''));

  // Foto de perfil: se recorta cuadrada y se reduce a 256 px antes de subirla.
  $('#st-avatar-btn').addEventListener('click', () => $('#st-avatar-file').click());
  $('#st-avatar-file').addEventListener('change', async () => {
    const f = $('#st-avatar-file').files && $('#st-avatar-file').files[0];
    $('#st-avatar-file').value = '';
    if (!f) return;
    if (!/^image\/(png|jpeg|webp)$/.test(f.type)) { msg('#st-avatar-msg', 'Elige una imagen PNG, JPG o WebP.', 'bad'); return; }
    msg('#st-avatar-msg', 'Subiendo foto…');
    try {
      const bmp = await createImageBitmap(f);
      const side = Math.min(bmp.width, bmp.height), size = Math.min(256, side);
      const c = document.createElement('canvas'); c.width = size; c.height = size;
      c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
      const r = await save({ avatar: c.toDataURL('image/jpeg', 0.88) });
      msg('#st-avatar-msg', r.ok ? 'Foto actualizada.' : (r.data.error || 'No se pudo guardar la foto.'), r.ok ? 'ok' : 'bad');
    } catch (e) { msg('#st-avatar-msg', 'No se pudo leer la imagen.', 'bad'); }
  });

  $('#st-online').addEventListener('change', async () => {
    const want = $('#st-online').checked;
    const r = await save({ online: want });
    if (!r.ok) { $('#st-online').checked = !want; alert(r.data.error || 'No se pudo cambiar el estado.'); }
  });

  $('#st-name-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await save({ name: $('#st-name-in').value });
    msg('#st-name-msg', r.ok ? 'Nombre guardado.' : (r.data.error || 'No se pudo guardar.'), r.ok ? 'ok' : 'bad');
  });
  $('#st-pass-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const cur = $('#st-pass-cur').value, nw = $('#st-pass-new').value, nw2 = $('#st-pass-new2').value;
    if (!cur || !nw) { msg('#st-pass-msg', 'Escribe la contraseña actual y la nueva.', 'bad'); return; }
    if (nw !== nw2) { msg('#st-pass-msg', 'Las contraseñas nuevas no coinciden.', 'bad'); return; }
    const r = await api('POST', '/api/auth/cambiar-contrasena', { actual: cur, nueva: nw });
    if (r.ok) { $('#st-pass-form').reset(); msg('#st-pass-msg', 'Contraseña cambiada.', 'ok'); }
    else msg('#st-pass-msg', r.data.error || 'No se pudo cambiar la contraseña.', 'bad');
  });

  async function savePush() {
    const r = await api('POST', '/api/admin/push/settings', { chat: $('#st-push-chat').checked, visits: $('#st-push-visits').checked });
    if (r.ok) { if (data) data.push = r.data.settings; const pc = $('#push-chat'), pv = $('#push-visits'); if (pc) pc.checked = r.data.settings.chat; if (pv) pv.checked = r.data.settings.visits; }
    return r;
  }
  for (const id of ['#st-push-chat', '#st-push-visits']) $(id).addEventListener('change', async () => {
    const r = await savePush();
    msg('#st-notif-msg', r.ok ? 'Guardado.' : 'No se pudo guardar.', r.ok ? 'ok' : 'bad');
  });
  $('#st-sound').addEventListener('change', async () => {
    const r = await save({ sound: $('#st-sound').checked });
    msg('#st-notif-msg', r.ok ? 'Guardado.' : 'No se pudo guardar.', r.ok ? 'ok' : 'bad');
  });
  const showBotsSw = $('#st-show-bots');
  if (showBotsSw) showBotsSw.addEventListener('change', async () => {
    const r = await save({ showBots: showBotsSw.checked });
    msg('#st-notif-msg', r.ok ? 'Guardado.' : 'No se pudo guardar.', r.ok ? 'ok' : 'bad');
  });

  $('#st-welcome-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await save({ welcome: $('#st-welcome-in').value });
    msg('#st-welcome-msg', r.ok ? 'Mensaje guardado.' : (r.data.error || 'No se pudo guardar.'), r.ok ? 'ok' : 'bad');
  });
  $('#st-quick-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = $('#st-quick-in').value.trim();
    if (!t) return;
    const r = await save({ quickReplies: ((data && data.quickReplies) || []).concat([t]) });
    if (r.ok) $('#st-quick-in').value = '';
    msg('#st-quick-msg', r.ok ? 'Respuesta guardada.' : (r.data.error || 'No se pudo guardar.'), r.ok ? 'ok' : 'bad');
  });

  $('#st-logout').addEventListener('click', async () => {
    await api('POST', '/api/auth/logout');
    location.replace('/smartchat/login');
  });

  window.SCSettings = { load, show: () => { showSub(''); load(); }, get data() { return data; } };
  load();
})();
