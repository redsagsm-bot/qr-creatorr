'use strict';
// Chat en vivo propio: burbuja flotante abajo a la derecha. Las respuestas del administrador llegan por consulta periódica.
// No se carga en el modo app de Android (TWA): Google Play exige que la app no muestre nada que lleve a pagar fuera de ella.
// El modo app lo detecta /js/appmode.js (window.QR_APP_MODE), que se carga antes en el <head>. Tampoco se incluye en /admin.
(function () {
  if (window.QR_APP_MODE || document.documentElement.classList.contains('app-mode')) return;
  if (window.__qrChat) return;
  window.__qrChat = true;

  var LS = { visitor: 'qr_chat_visitor', name: 'qr_chat_name', email: 'qr_chat_email', last: 'qr_chat_last' };
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function newId() {
    var a = new Uint8Array(16);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  var visitor = store(LS.visitor);
  if (!/^[a-f0-9]{32}$/.test(visitor || '')) { visitor = newId(); store(LS.visitor, visitor); }

  var state = { open: false, started: false, lastId: 0, unread: 0, adminOnline: false, sending: false, csrf: null, timer: null };

  function el(tag, attrs) {
    var e = document.createElement(tag);
    attrs = attrs || {};
    for (var k in attrs) {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'text') e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) if (arguments[i]) e.append(arguments[i]);
    return e;
  }

  // ---- Interfaz
  var bubble = el('button', { class: 'qc-bubble', type: 'button', 'aria-label': 'Abrir chat', 'aria-expanded': 'false' });
  bubble.innerHTML = '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path fill="currentColor" d="M4 4h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/></svg>';
  var badge = el('span', { class: 'qc-badge', 'aria-live': 'polite' });
  badge.hidden = true;
  bubble.append(badge);

  var panel = el('section', { class: 'qc-panel', role: 'dialog', 'aria-label': 'Chat con soporte' });
  panel.hidden = true;
  var closeBtn = el('button', { class: 'qc-close', type: 'button', 'aria-label': 'Cerrar chat', text: '×' });
  var head = el('header', { class: 'qc-head' }, el('div', {}, el('strong', { text: 'Chat de Generador QR' }), el('span', { class: 'qc-sub', id: 'qc-status', text: 'Escríbenos, te respondemos aquí' })), closeBtn);
  var list = el('div', { class: 'qc-list', role: 'log', 'aria-live': 'polite' });
  var note = el('p', { class: 'qc-note' });
  note.hidden = true;
  var emailRow = el('form', { class: 'qc-contact' });
  var nameIn = el('input', { type: 'text', placeholder: 'Tu nombre (opcional)', maxlength: '60', autocomplete: 'name', 'aria-label': 'Tu nombre (opcional)' });
  var emailIn = el('input', { type: 'email', placeholder: 'Tu correo (opcional)', maxlength: '120', autocomplete: 'email', 'aria-label': 'Tu correo (opcional)' });
  emailRow.append(nameIn, emailIn);
  nameIn.value = store(LS.name) || '';
  emailIn.value = store(LS.email) || '';
  var err = el('p', { class: 'qc-err', role: 'alert' });
  err.hidden = true;
  var input = el('textarea', { rows: '1', maxlength: '1000', placeholder: 'Escribe tu mensaje…', 'aria-label': 'Mensaje' });
  var send = el('button', { class: 'qc-send', type: 'submit', text: 'Enviar' });
  var form = el('form', { class: 'qc-form' }, input, send);
  panel.append(head, list, note, err, emailRow, form);
  document.body.append(bubble, panel);

  function addMsg(m) {
    var b = el('div', { class: 'qc-msg ' + (m.sender === 'admin' ? 'qc-them' : 'qc-me'), id: 'qc-m' + m.id });
    b.append(el('span', { text: m.body }));
    var t = new Date(m.ts);
    b.append(el('time', { text: t.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) }));
    list.append(b);
  }
  function greeting() {
    var g = el('div', { class: 'qc-msg qc-them' });
    g.append(el('span', { text: '¡Hola! ¿En qué te ayudo?' }));
    list.append(g);
  }
  function scrollDown() { list.scrollTop = list.scrollHeight; }
  function setBadge(n) {
    state.unread = n;
    badge.hidden = !n;
    badge.textContent = n > 9 ? '9+' : String(n);
    bubble.setAttribute('aria-label', n ? 'Abrir chat (' + n + ' mensajes nuevos)' : 'Abrir chat');
  }
  function updateStatus() {
    var s = $q('#qc-status');
    s.textContent = state.adminOnline ? 'En línea' : 'Fuera de línea';
    note.hidden = state.adminOnline;
    note.textContent = state.adminOnline ? '' : 'Ahora no estamos en línea. Te respondemos lo antes posible: deja tu correo para poder escribirte.';
    emailRow.hidden = state.started && !!(emailIn.value || '').trim();
  }
  function $q(s) { return panel.querySelector(s); }

  function showErr(t) { err.textContent = t || ''; err.hidden = !t; }

  // ---- Red
  function getConfig() {
    if (state.csrf) return Promise.resolve(state.csrf);
    return fetch('/api/config', { credentials: 'same-origin' }).then(function (r) { return r.json(); }).then(function (c) { state.csrf = c.csrf; return c.csrf; });
  }
  function post(path, body) {
    return getConfig().then(function (csrf) {
      return fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf }, body: JSON.stringify(body) });
    }).then(function (r) { return r.json().then(function (j) { return { ok: r.ok, status: r.status, data: j }; }); });
  }
  function poll() {
    if (document.hidden && !state.open) return schedule();
    var url = '/api/chat/messages?visitor=' + visitor + '&after=' + state.lastId + (state.open ? '&open=1' : '');
    fetch(url, { credentials: 'same-origin' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
      if (!d) return;
      state.adminOnline = !!d.adminOnline;
      if (d.started) state.started = true;
      if (d.name && !nameIn.value) nameIn.value = d.name;
      if (d.email && !emailIn.value) emailIn.value = d.email;
      if (d.messages && d.messages.length) {
        for (var i = 0; i < d.messages.length; i++) { var m = d.messages[i]; if (m.id > state.lastId) { state.lastId = m.id; if (!document.getElementById('qc-m' + m.id)) addMsg(m); } }
        if (state.open) scrollDown();
      }
      setBadge(state.open ? 0 : d.unread || 0);
      updateStatus();
    }).catch(function () { /* sin conexión: se reintenta */ }).then(schedule);
  }
  function schedule() {
    clearTimeout(state.timer);
    if (!state.started && !state.open) { state.timer = setTimeout(poll, 30000); return; }
    state.timer = setTimeout(poll, state.open ? 3000 : 12000);
  }

  function open(v) {
    state.open = v;
    panel.hidden = !v;
    bubble.setAttribute('aria-expanded', String(v));
    bubble.classList.toggle('is-open', v);
    if (v) { setBadge(0); scrollDown(); input.focus(); poll(); }
  }
  bubble.addEventListener('click', function () { open(!state.open); });
  closeBtn.addEventListener('click', function () { open(false); bubble.focus(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && state.open) open(false); });
  input.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  input.addEventListener('input', function () { input.style.height = 'auto'; input.style.height = Math.min(input.scrollHeight, 96) + 'px'; });

  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (state.sending) return;
    var text = input.value.trim();
    if (!text) return;
    var name = nameIn.value.trim(), email = emailIn.value.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { showErr('Revisa tu correo: parece que no es válido.'); emailIn.focus(); return; }
    showErr('');
    state.sending = true; send.disabled = true;
    store(LS.name, name); store(LS.email, email);
    post('/api/chat/message', { visitor: visitor, text: text, name: name, email: email, page: location.pathname }).then(function (r) {
      state.sending = false; send.disabled = false;
      if (!r.ok) { showErr(r.data.error || 'No se pudo enviar. Inténtalo de nuevo.'); return; }
      input.value = ''; input.style.height = 'auto';
      var m = r.data.message;
      if (m.id > state.lastId) state.lastId = m.id;
      addMsg(m);
      state.started = true; state.adminOnline = !!r.data.adminOnline;
      updateStatus(); scrollDown(); schedule();
    }).catch(function () { state.sending = false; send.disabled = false; showErr('Sin conexión. Inténtalo de nuevo.'); });
  });
  emailRow.addEventListener('submit', function (e) { e.preventDefault(); });
  emailIn.addEventListener('change', function () {
    var email = emailIn.value.trim();
    store(LS.email, email); store(LS.name, nameIn.value.trim());
    if (state.started && email) post('/api/chat/profile', { visitor: visitor, name: nameIn.value.trim(), email: email, page: location.pathname }).then(function (r) { if (!r.ok) showErr(r.data.error || ''); else { showErr(''); updateStatus(); } });
  });

  greeting();
  updateStatus();
  // Si ya había una conversación, se recupera (y se muestra el aviso de mensajes nuevos en la burbuja).
  poll();
})();
