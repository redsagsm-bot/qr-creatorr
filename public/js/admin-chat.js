'use strict';
// Bandeja de mensajes del chat en vivo (solo /admin). Consulta cada pocos segundos mientras la página está abierta.
(function () {
  const C = window.QRCommon;
  const $ = (s) => document.querySelector(s);
  const baseTitle = document.title;
  let active = null;       // id de la conversación abierta
  let lastMsgId = 0;
  let knownLatest = null;  // último mensaje de visitante visto (para avisar solo de los nuevos)
  let convs = [];
  let timerList = null, timerThread = null;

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
  const label = (c) => c.name || c.email || c.accountEmail || 'Visitante ' + c.id;

  // ---- Avisos
  let audioCtx = null;
  function beep() {
    if (!$('#chat-sound').checked) return;
    try {
      audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine'; o.frequency.value = 880;
      g.gain.setValueAtTime(0.0001, audioCtx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.25, audioCtx.currentTime + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.5);
      o.connect(g); g.connect(audioCtx.destination);
      o.start(); o.stop(audioCtx.currentTime + 0.5);
    } catch (e) { /* el navegador puede bloquear el audio hasta que haya un clic */ }
  }
  function notify(c) {
    beep();
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        const n = new Notification('Nuevo mensaje: ' + label(c), { body: c.preview, tag: 'qr-chat' });
        n.onclick = () => { window.focus(); openConv(c.id); n.close(); };
      } catch (e) { /* ignorado */ }
    }
  }
  function setUnread(total) {
    const nb = $('#nav-unread'), ct = $('#chat-total');
    nb.hidden = ct.hidden = !total;
    nb.textContent = ct.textContent = String(total);
    document.title = (total ? '(' + total + ') ' : '') + baseTitle;
  }
  function setupNotifyButton() {
    const b = $('#chat-notify');
    if (!('Notification' in window)) { b.hidden = true; return; }
    const sync = () => { b.textContent = Notification.permission === 'granted' ? 'Avisos del navegador activados' : 'Activar avisos del navegador'; b.disabled = Notification.permission === 'granted' || Notification.permission === 'denied'; if (Notification.permission === 'denied') b.textContent = 'Avisos bloqueados en el navegador'; };
    b.addEventListener('click', async () => { await Notification.requestPermission(); sync(); beep(); });
    sync();
  }

  // ---- Lista
  function renderList() {
    const box = $('#chat-list');
    box.replaceChildren();
    $('#chat-empty').hidden = convs.length > 0;
    box.hidden = !convs.length;
    for (const c of convs) {
      const b = el('button', { type: 'button', class: 'chat-conv' + (c.id === active ? ' is-active' : '') + (c.closed ? ' is-closed' : '') },
        el('b', {}, el('span', { text: label(c) }), c.unread ? el('span', { class: 'chat-unread', text: String(c.unread) }) : null),
        el('small', { text: c.preview || '' }),
        el('small', { text: fmt(c.lastMsgAt) + (c.closed ? ' · cerrada' : '') + (c.accountEmail ? ' · con cuenta' : '') }));
      b.addEventListener('click', () => openConv(c.id));
      box.append(b);
    }
  }
  async function loadList() {
    const r = await C.api('GET', '/api/admin/chat');
    if (r.ok) {
      const d = r.data;
      convs = d.conversations;
      if (knownLatest !== null && d.latestVisitorMsgId > knownLatest) {
        const fresh = convs.filter((c) => c.unread).sort((a, b) => b.lastMsgAt - a.lastMsgAt)[0];
        if (fresh && !(fresh.id === active && !document.hidden)) notify(fresh);
      }
      knownLatest = d.latestVisitorMsgId;
      // si la conversación abierta recibió mensajes, el hilo los marca como leídos
      const total = convs.reduce((n, c) => n + (c.id === active && !document.hidden ? 0 : c.unread), 0);
      setUnread(total);
      renderList();
    }
    clearTimeout(timerList);
    timerList = setTimeout(loadList, 4000);
  }

  // ---- Hilo
  function addMsg(m) {
    const b = el('div', { class: 'qc-msg ' + (m.sender === 'admin' ? 'qc-me' : 'qc-them'), 'data-id': String(m.id) },
      el('span', { text: m.body }), el('time', { text: fmt(m.ts) }));
    $('#chat-msgs').append(b);
  }
  function renderInfo(c) {
    const info = $('#chat-info');
    info.replaceChildren(
      el('strong', { text: label(c) }),
      el('p', { class: 'hint', text: [c.name && c.email ? c.email : '', c.accountEmail ? 'Cuenta: ' + c.accountEmail : 'Sin cuenta'].filter(Boolean).join(' · ') }),
      el('p', { class: 'hint', text: 'Página: ' + (c.page || '—') + ' · Primera visita: ' + fmt(c.firstSeen) + ' · Última actividad: ' + fmt(c.lastSeen) }));
    if (c.email) info.append(el('p', { class: 'hint' }, el('a', { href: 'mailto:' + c.email, text: 'Escribir por correo' })));
    $('#chat-close').textContent = c.closed ? 'Reabrir' : 'Cerrar conversación';
    $('#chat-close').dataset.closed = c.closed ? '1' : '';
  }
  async function loadThread(initial) {
    if (active == null) return;
    const r = await C.api('GET', '/api/admin/chat/' + active + '?after=' + (initial ? 0 : lastMsgId));
    if (!r.ok) { if (r.status === 404) { active = null; $('#chat-thread').hidden = true; } return; }
    renderInfo(r.data.conversation);
    const box = $('#chat-msgs');
    const stick = initial || box.scrollTop + box.clientHeight >= box.scrollHeight - 40;
    if (initial) box.replaceChildren();
    for (const m of r.data.messages) { if (m.id > lastMsgId) { lastMsgId = m.id; addMsg(m); } }
    if (stick) box.scrollTop = box.scrollHeight;
    clearTimeout(timerThread);
    timerThread = setTimeout(() => loadThread(false), 3000);
  }
  async function openConv(id) {
    active = id; lastMsgId = 0;
    $('#chat-thread').hidden = false;
    $('#chat-text').focus();
    renderList();
    await loadThread(true);
    loadListSoon();
  }
  function loadListSoon() { clearTimeout(timerList); timerList = setTimeout(loadList, 300); }

  $('#chat-reply').addEventListener('submit', async (e) => {
    e.preventDefault();
    const t = $('#chat-text').value.trim();
    if (!t || active == null) return;
    const r = await C.api('POST', '/api/admin/chat/' + active + '/reply', { text: t });
    if (r.ok) { $('#chat-text').value = ''; await loadThread(false); loadListSoon(); }
    else C.showNotice($('#page-msg'), r.data.error || 'No se pudo enviar.', 'err');
  });
  $('#chat-text').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#chat-reply').requestSubmit(); } });
  $('#chat-close').addEventListener('click', async () => {
    if (active == null) return;
    const closed = !$('#chat-close').dataset.closed;
    await C.api('PATCH', '/api/admin/chat/' + active, { closed });
    await loadThread(false); loadListSoon();
  });
  $('#chat-del').addEventListener('click', async () => {
    if (active == null || !confirm('¿Eliminar esta conversación y todos sus mensajes? No se puede deshacer.')) return;
    const r = await C.api('DELETE', '/api/admin/chat/' + active);
    if (r.ok) { active = null; clearTimeout(timerThread); $('#chat-thread').hidden = true; loadListSoon(); }
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadListSoon(); });

  // Abrir una conversación desde una notificación push: /admin#chat=ID
  function openFromHash(hash) {
    const m = /chat=(\d+)/.exec(hash || '');
    if (m) { openConv(Number(m[1])); $('#mensajes').scrollIntoView(); }
  }
  window.addEventListener('hashchange', () => openFromHash(location.hash));
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.type === 'open') openFromHash(e.data.hash); });

  (async () => {
    const user = await C.me();
    if (!user) return;
    setupNotifyButton();
    loadList();
    openFromHash(location.hash);
  })();
})();
