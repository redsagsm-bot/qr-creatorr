'use strict';
// Chat en vivo propio: burbuja flotante abajo a la derecha. Las respuestas del administrador llegan por consulta periódica.
// No se carga en el modo app de Android (TWA): Google Play exige que la app no muestre nada que lleve a pagar fuera de ella.
// El modo app lo detecta /js/appmode.js (window.QR_APP_MODE), que se carga antes en el <head>. Tampoco se incluye en /admin.
(function () {
  if (window.QR_APP_MODE || document.documentElement.classList.contains('app-mode')) return;
  if (window.__qrChat) return;
  window.__qrChat = true;

  var LS = { visitor: 'qr_chat_visitor', name: 'qr_chat_name', email: 'qr_chat_email', wa: 'qr_chat_whatsapp', last: 'qr_chat_last' };
  function store(k, v) { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { return null; } }
  function newId() {
    var a = new Uint8Array(16);
    (window.crypto || window.msCrypto).getRandomValues(a);
    return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }
  var visitor = store(LS.visitor);
  var vidAlt = null;
  try { vidAlt = localStorage.getItem('qr_vid'); } catch (e) { vidAlt = null; }
  if (!/^[a-f0-9]{32}$/.test(visitor || '') && /^[a-f0-9]{32}$/.test(vidAlt || '')) visitor = vidAlt;
  if (!/^[a-f0-9]{32}$/.test(visitor || '')) visitor = newId();
  store(LS.visitor, visitor);
  try { localStorage.setItem('qr_vid', visitor); } catch (e) { /* sin almacenamiento */ }

  var state = { open: false, started: false, lastId: 0, unread: 0, adminOnline: true, sending: false, csrf: null, timer: null, known: false, agentName: '', agentAvatar: '', welcome: '', hasAdmin: false, rated: false };
  var DEFAULT_WELCOME = '¡Hola! ¿En qué te ayudo?';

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
  var avatar = el('span', { class: 'qc-avatar', 'aria-hidden': 'true' });
  avatar.hidden = true;
  var dot = el('i', { class: 'qc-dot', 'aria-hidden': 'true' });
  var title = el('strong', { id: 'qc-title', text: 'Chat de Generador QR' });
  var status = el('span', { class: 'qc-sub', id: 'qc-status' }, dot, el('span', { class: 'qc-status-txt', text: '' }));
  var head = el('header', { class: 'qc-head' }, avatar, el('div', { class: 'qc-head-txt' }, title, status), closeBtn);
  var list = el('div', { class: 'qc-list', role: 'log', 'aria-live': 'polite' });
  var note = el('p', { class: 'qc-note' });
  note.hidden = true;
  var emailRow = el('form', { class: 'qc-contact' });
  var nameIn = el('input', { type: 'text', placeholder: 'Tu nombre (opcional)', maxlength: '60', autocomplete: 'name', 'aria-label': 'Tu nombre (opcional)' });
  var emailIn = el('input', { type: 'email', placeholder: 'Tu correo (opcional)', maxlength: '120', autocomplete: 'email', 'aria-label': 'Tu correo (opcional)' });
  var waIn = el('input', { type: 'tel', placeholder: 'Tu WhatsApp', maxlength: '25', autocomplete: 'tel', 'aria-label': 'Tu WhatsApp' });
  waIn.hidden = true;
  var leaveHint = el('p', { class: 'qc-leave', text: 'Déjanos tu mensaje: escribe tu nombre y tu correo o WhatsApp para poder responderte.' });
  leaveHint.hidden = true;
  emailRow.append(leaveHint, nameIn, emailIn, waIn);
  nameIn.value = store(LS.name) || '';
  emailIn.value = store(LS.email) || '';
  waIn.value = store(LS.wa) || '';
  var err = el('p', { class: 'qc-err', role: 'alert' });
  err.hidden = true;
  var input = el('textarea', { rows: '1', maxlength: '1000', placeholder: 'Escribe tu mensaje…', 'aria-label': 'Mensaje' });
  var send = el('button', { class: 'qc-send', type: 'submit', text: 'Enviar' });
  var form = el('form', { class: 'qc-form' }, input, send);
  var rateBox = el('div', { class: 'qc-rate' });
  rateBox.hidden = true;
  var rateAsk = el('p', { class: 'qc-rate-ask', text: '¿Cómo calificas este chat?' });
  var rateStars = el('div', { class: 'qc-rate-stars', role: 'group', 'aria-label': 'Calificación de 1 a 5 estrellas' });
  var rateScore = 0;
  var starBtns = [];
  for (var si = 1; si <= 5; si++) {
    (function (n) {
      var b = el('button', { type: 'button', class: 'qc-star', 'aria-label': n + (n === 1 ? ' estrella' : ' estrellas'), text: '★' });
      b.addEventListener('click', function () { setStars(n); });
      starBtns.push(b);
      rateStars.append(b);
    })(si);
  }
  var rateComment = el('input', { type: 'text', class: 'qc-rate-cmt', maxlength: '300', placeholder: 'Comentario (opcional)', 'aria-label': 'Comentario de la calificación (opcional)' });
  var rateSend = el('button', { type: 'button', class: 'qc-rate-send', text: 'Enviar calificación' });
  var rateSkip = el('button', { type: 'button', class: 'qc-rate-skip', text: 'Ahora no' });
  var rateDone = el('p', { class: 'qc-rate-done', text: 'Gracias por tu calificación.' });
  rateDone.hidden = true;
  rateBox.append(rateAsk, rateStars, rateComment, el('div', { class: 'qc-rate-actions' }, rateSend, rateSkip), rateDone);
  panel.append(head, list, note, err, emailRow, rateBox, form);
  document.body.append(bubble, panel);

  function setStars(n) {
    rateScore = n;
    for (var i = 0; i < starBtns.length; i++) starBtns[i].classList.toggle('is-on', i < n);
  }
  function hideRate() { rateBox.hidden = true; }
  function showRate() {
    if (store('qr_chat_rated') === '1' || store('qr_chat_rate_skip') === visitor) { hideRate(); return; }
    if (!state.started || !state.hasAdmin) { hideRate(); return; }
    rateBox.hidden = false;
  }
  rateSkip.addEventListener('click', function () { store('qr_chat_rate_skip', visitor); hideRate(); });
  rateSend.addEventListener('click', function () {
    if (!rateScore) { showErr('Elige de 1 a 5 estrellas.'); return; }
    rateSend.disabled = true;
    post('/api/chat/rating', { visitor: visitor, kind: 'stars', score: rateScore, comment: rateComment.value.trim() }).then(function (r) {
      rateSend.disabled = false;
      if (!r.ok) { showErr(r.data.error || 'No se pudo enviar la calificación.'); return; }
      store('qr_chat_rated', '1');
      rateAsk.hidden = true; rateStars.hidden = true; rateComment.hidden = true;
      rateBox.querySelector('.qc-rate-actions').hidden = true;
      rateDone.hidden = false;
      setTimeout(hideRate, 2200);
    }).catch(function () { rateSend.disabled = false; showErr('Sin conexión. Inténtalo de nuevo.'); });
  });
  function sendPage() {
    post('/api/chat/page', { visitor: visitor, path: location.pathname, url: location.href, title: document.title, host: location.hostname }).catch(function () { /* sin conexión */ });
  }

  function addMsg(m) {
    var b = el('div', { class: 'qc-msg ' + (m.sender === 'admin' ? 'qc-them' : 'qc-me'), id: 'qc-m' + m.id });
    b.append(el('span', { text: m.body }));
    var t = new Date(m.ts);
    b.append(el('time', { text: t.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit' }) }));
    list.append(b);
  }
  function greeting() {
    var g = el('div', { class: 'qc-msg qc-them' });
    g.id = 'qc-greeting';
    g.append(el('span', { text: state.welcome || DEFAULT_WELCOME }));
    list.append(g);
  }
  function applyAgent() {
    var g = document.getElementById('qc-greeting');
    if (g && state.welcome) g.firstChild.textContent = state.welcome;
    title.textContent = state.agentName ? state.agentName : 'Chat de Generador QR';
    if (state.agentAvatar) {
      var img = avatar.querySelector('img');
      if (!img || img.getAttribute('src') !== state.agentAvatar) { avatar.replaceChildren(el('img', { src: state.agentAvatar, alt: '' })); }
      avatar.hidden = false;
    } else { avatar.hidden = true; avatar.replaceChildren(); }
  }
  function readInfo(d) {
    if (typeof d.online === 'boolean') state.adminOnline = d.online; else if (typeof d.adminOnline === 'boolean') state.adminOnline = d.adminOnline;
    if (typeof d.agentName === 'string') state.agentName = d.agentName;
    if (typeof d.agentAvatar === 'string') state.agentAvatar = d.agentAvatar;
    if (typeof d.welcome === 'string') state.welcome = d.welcome;
    state.known = true;
    applyAgent();
  }
  function scrollDown() { list.scrollTop = list.scrollHeight; }
  function setBadge(n) {
    state.unread = n;
    badge.hidden = !n;
    badge.textContent = n > 9 ? '9+' : String(n);
    bubble.setAttribute('aria-label', n ? 'Abrir chat (' + n + ' mensajes nuevos)' : 'Abrir chat');
  }
  function hasContact() {
    return !!(emailIn.value || '').trim() || waDigits(waIn.value) || !!(store(LS.email) || '') || waDigits(store(LS.wa));
  }
  function waDigits(v) { var d = String(v || '').replace(/\D/g, ''); return d.length >= 8 && d.length <= 15; }
  function leaveMode() { return state.known && !state.adminOnline; }
  function updateStatus() {
    var s = $q('#qc-status');
    var txt = s.querySelector('.qc-status-txt');
    txt.textContent = !state.known ? '' : state.adminOnline ? 'En línea' : 'Desconectado';
    s.classList.toggle('is-online', state.known && state.adminOnline);
    s.classList.toggle('is-offline', leaveMode());
    var leave = leaveMode();
    note.hidden = !leave || hasContact();
    note.textContent = leave ? 'Ahora estamos desconectados. Déjanos tu mensaje y te responderemos lo antes posible.' : '';
    leaveHint.hidden = !leave;
    waIn.hidden = !leave;
    if (leave) {
      nameIn.placeholder = 'Tu nombre'; nameIn.setAttribute('aria-label', 'Tu nombre');
      emailIn.placeholder = 'Tu correo'; emailIn.setAttribute('aria-label', 'Tu correo');
      // Si ya dejó sus datos, no se le vuelven a pedir.
      emailRow.hidden = !!(store('qr_chat_left')) && hasContact();
    } else {
      nameIn.placeholder = 'Tu nombre (opcional)'; nameIn.setAttribute('aria-label', 'Tu nombre (opcional)');
      emailIn.placeholder = 'Tu correo (opcional)'; emailIn.setAttribute('aria-label', 'Tu correo (opcional)');
      emailRow.hidden = state.started && !!(emailIn.value || '').trim();
    }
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
      readInfo(d);
      if (d.started) state.started = true;
      if (d.rated) { state.rated = true; store('qr_chat_rated', '1'); }
      if (d.name && !nameIn.value) nameIn.value = d.name;
      if (d.email && !emailIn.value) emailIn.value = d.email;
      if (d.whatsapp && !waIn.value) waIn.value = d.whatsapp;
      if (d.messages && d.messages.length) {
        for (var i = 0; i < d.messages.length; i++) { var m = d.messages[i]; if (m.sender === 'admin') state.hasAdmin = true; if (m.id > state.lastId) { state.lastId = m.id; if (!document.getElementById('qc-m' + m.id)) addMsg(m); } }
        if (state.open) scrollDown();
      }
      setBadge(state.open ? 0 : d.unread || 0);
      updateStatus();
      if (state.open) showRate();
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
    if (v) { setBadge(0); scrollDown(); input.focus(); poll(); showRate(); }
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
    var name = nameIn.value.trim(), email = emailIn.value.trim(), wa = waIn.value.trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { showErr('Revisa tu correo: parece que no es válido.'); emailRow.hidden = false; emailIn.focus(); return; }
    if (wa && !waDigits(wa)) { showErr('Revisa tu WhatsApp: escribe el número con lada.'); emailRow.hidden = false; waIn.focus(); return; }
    if (leaveMode()) {
      var savedName = name || store(LS.name) || '';
      var contact = email || waDigits(wa) || (store(LS.email) || '') || waDigits(store(LS.wa));
      if (!savedName || !contact) {
        emailRow.hidden = false; store('qr_chat_left', '');
        showErr('Ahora estamos desconectados. Escribe tu nombre y tu correo o WhatsApp para dejarnos tu mensaje.');
        (!savedName ? nameIn : !email ? emailIn : waIn).focus();
        return;
      }
    }
    showErr('');
    state.sending = true; send.disabled = true;
    if (name) store(LS.name, name); if (email) store(LS.email, email); if (wa) store(LS.wa, wa);
    post('/api/chat/message', { visitor: visitor, text: text, name: name, email: email, whatsapp: wa, page: location.pathname, url: location.href, title: document.title, host: location.hostname }).then(function (r) {
      if (!r.ok && r.data && r.data.needContact) { state.adminOnline = false; state.known = true; store('qr_chat_left', ''); emailRow.hidden = false; updateStatus(); }
      state.sending = false; send.disabled = false;
      if (!r.ok) { showErr(r.data.error || 'No se pudo enviar. Inténtalo de nuevo.'); return; }
      input.value = ''; input.style.height = 'auto';
      var m = r.data.message;
      if (m.id > state.lastId) state.lastId = m.id;
      addMsg(m);
      state.started = true; readInfo(r.data);
      if (leaveMode() && hasContact()) store('qr_chat_left', '1');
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
  sendPage();
  // Si ya había una conversación, se recupera (y se muestra el aviso de mensajes nuevos en la burbuja).
  poll();
})();
