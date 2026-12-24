'use strict';
// Smart Chat: pantalla Detalles (Información, Páginas vistas, Notas).
(function () {
  const $ = (s) => document.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of kids) if (c) e.append(c);
    return e;
  };
  const fmt = (ms) => (ms ? new Date(ms).toLocaleString('es-MX', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  let csrf = null;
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
    if (r.status === 401) { location.replace('/smartchat/login'); return { ok: false, status: 401, data: {} }; }
    let j = {}; try { j = await r.json(); } catch (e) { /* sin json */ }
    return { ok: r.ok, status: r.status, data: j };
  }

  let visitorId = '';
  let convId = null;
  let data = null;
  let tab = 'info';
  let timer = null;
  let onClose = null;
  let sheetMode = null;

  const ico = {
    agent: '👤',
    user: '🪪',
    pin: '📍',
    mail: '✉️',
    phone: '📞',
    browser: '💻',
    ip: '🌐',
    star: '⭐',
  };

  function row(icon, title, sub, click) {
    const tag = click ? 'button' : 'div';
    const attrs = { class: 'sc-drow' };
    if (click) attrs.type = 'button';
    const n = el(tag, attrs, el('span', { class: 'sc-dico', text: icon, 'aria-hidden': 'true' }), el('span', { class: 'sc-dtxt' }, el('b', { text: title }), sub ? el('small', { text: sub }) : null));
    if (click) n.addEventListener('click', click);
    return n;
  }
  function section(title, ...rows) {
    return el('section', { class: 'sc-dsec' }, el('h2', { text: title }), ...rows);
  }
  function stars(n) {
    const s = Math.max(0, Math.min(5, Number(n) || 0));
    return '★★★★★'.slice(0, s) + '☆☆☆☆☆'.slice(0, 5 - s);
  }
  function ratingText(r) {
    if (!r) return '';
    if (r.kind === 'thumbs') return (r.score ? '👍' : '👎') + (r.comment ? ' · ' + r.comment : '');
    return stars(r.score) + (r.comment ? ' · ' + r.comment : '');
  }
  function ratingNode(r) {
    if (!r) return null;
    if (r.kind === 'thumbs') return el('b', { text: ratingText(r) });
    return el('b', {}, el('span', { class: 'sc-stars', text: stars(r.score) }), r.comment ? document.createTextNode(' · ' + r.comment) : null);
  }

  function showTab(name) {
    tab = name;
    for (const b of document.querySelectorAll('.sc-details-tabs button')) {
      const on = b.dataset.dtab === name;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', String(on));
    }
    $('#d-info').hidden = name !== 'info';
    $('#d-pages').hidden = name !== 'pages';
    $('#d-notes').hidden = name !== 'notes';
  }

  function ratingRow(r) {
    const n = el('div', { class: 'sc-drow' },
      el('span', { class: 'sc-dico', text: ico.star, 'aria-hidden': 'true' }),
      el('span', { class: 'sc-dtxt' }, ratingNode(r), r.at ? el('small', { text: fmt(r.at) }) : null));
    return n;
  }

  function renderInfo() {
    const box = $('#d-info');
    box.replaceChildren();
    if (!data) { box.append(el('p', { class: 'sc-dempty', text: 'Cargando…' })); return; }
    const assigned = data.assignedAgent
      ? data.assignedAgent
      : 'Aún no hay ningún agente asignado a este visitante.';
    const display = data.displayName || data.shortId || '#----';
    const place = data.place ? ((data.flag ? data.flag + ' ' : '') + data.place) : 'Ubicación desconocida';
    box.append(
      section('INFORMACIÓN DE CONVERSACIÓN',
        row(ico.agent, assigned, data.assignedAgent ? 'Toca para cambiar o quitar la asignación' : 'Toca para asignar un agente', openAssign)),
      section('DATOS DEL CLIENTE',
        row(ico.user, display, data.displayName ? data.shortId : 'Toca para poner un nombre', () => openEdit('name', 'Nombre del cliente', data.displayName || '')),
        row(ico.pin, place, data.country || ''),
        row(ico.mail, data.email || 'Email...', data.email ? 'Toca para editar' : 'Toca para agregar un correo', () => openEdit('email', 'Email', data.email || '')),
        row(ico.phone, data.phone || 'Teléfono...', data.phone ? 'Toca para editar' : 'Toca para agregar un teléfono', () => openEdit('phone', 'Teléfono', data.phone || '')),
        row(ico.browser, data.browserOs || 'Navegador desconocido', data.userAgent ? '' : 'Se captura con las visitas y los mensajes'),
        row(ico.ip, data.ip || 'IP desconocida', 'Dirección IP del visitante')),
      section('CALIFICACIÓN DEL CHAT',
        data.rating
          ? ratingRow(data.rating)
          : row(ico.star, 'Aún no hay ninguna calificación de este visitante.', ''))
    );
  }

  function renderPages() {
    const box = $('#d-pages');
    box.replaceChildren();
    const pages = (data && data.pageViews) || [];
    if (!pages.length) { box.append(el('p', { class: 'sc-dempty', text: 'Aún no hay páginas vistas de este visitante.' })); return; }
    const ul = el('ul', { class: 'sc-pages' });
    for (const p of pages) {
      const url = p.url || p.path || '';
      const download = /descarga/i.test(p.title || '') || /\/descargas\//.test(p.path || url);
      const li = el('li', download ? { class: 'is-download' } : {}, el('strong', { text: p.title || url || 'Página' }));
      if (p.title && url) li.append(el('small', { text: url }));
      li.append(el('small', { text: [p.host, fmt(p.ts)].filter(Boolean).join(' · ') }));
      ul.append(li);
    }
    box.append(ul);
  }

  function renderNotes() {
    const box = $('#d-notes');
    box.replaceChildren();
    const form = el('form', { class: 'sc-note-form' });
    const ta = el('textarea', { maxlength: '2000', placeholder: 'Escribe una nota interna…', 'aria-label': 'Nueva nota' });
    const save = el('button', { type: 'submit', class: 'sc-btn', text: 'Agregar nota' });
    form.append(ta, save);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = ta.value.trim();
      if (!body || !visitorId) return;
      save.disabled = true;
      const r = await api('POST', '/api/admin/visitors/' + visitorId + '/notes', { body });
      save.disabled = false;
      if (!r.ok) { alert(r.data.error || 'No se pudo guardar la nota.'); return; }
      ta.value = '';
      if (data) data.notes = r.data.notes;
      renderNotes();
    });
    box.append(form);
    const notes = (data && data.notes) || [];
    if (!notes.length) { box.append(el('p', { class: 'sc-dempty', text: 'No hay notas internas. El visitante no las ve.' })); return; }
    const ul = el('ul', { class: 'sc-notes' });
    for (const n of notes) {
      const li = el('li', {}, el('p', { text: n.body }), el('small', { text: fmt(n.updatedAt || n.createdAt) + (n.updatedAt && n.createdAt && n.updatedAt !== n.createdAt ? ' · editada' : '') }));
      const actions = el('div', { class: 'sc-note-actions' });
      const edit = el('button', { type: 'button', class: 'sc-link', text: 'Editar' });
      const del = el('button', { type: 'button', class: 'sc-link danger', text: 'Eliminar' });
      edit.addEventListener('click', () => openEdit('note', 'Editar nota', n.body, n.id));
      del.addEventListener('click', async () => {
        if (!confirm('¿Eliminar esta nota?')) return;
        const r = await api('DELETE', '/api/admin/notes/' + n.id);
        if (r.ok && data) { data.notes = r.data.notes; renderNotes(); }
      });
      actions.append(edit, del);
      li.append(actions);
      ul.append(li);
    }
    box.append(ul);
  }

  function render() {
    renderInfo();
    renderPages();
    renderNotes();
  }

  function closeSheet() {
    sheetMode = null;
    $('#d-sheet').hidden = true;
    $('#d-sheet-body').replaceChildren();
  }
  function openSheet(title, body, mode, okLabel) {
    sheetMode = mode;
    $('#d-sheet-title').textContent = title;
    const host = $('#d-sheet-body');
    host.replaceChildren();
    host.append(body);
    $('#d-sheet-ok').textContent = okLabel || 'Guardar';
    $('#d-sheet-ok').hidden = mode && mode.kind === 'assign';
    $('#d-sheet').hidden = false;
  }
  function openEdit(kind, title, value, noteId) {
    const input = kind === 'note' ? el('textarea', { rows: '4', maxlength: '2000' }) : el('input', { type: kind === 'email' ? 'email' : 'text', maxlength: kind === 'phone' ? '25' : '120' });
    input.value = value || '';
    openSheet(title, input, { kind, noteId, input }, 'Guardar');
    setTimeout(() => input.focus(), 50);
  }
  function openAssign() {
    const wrap = el('div', { class: 'sc-assign' });
    const def = (data && data.defaultAgent) || '';
    if (def) {
      const q = el('button', { type: 'button', class: 'sc-btn', text: 'Asignar a ' + def });
      q.addEventListener('click', () => saveAssign(def));
      wrap.append(q);
    }
    const custom = el('input', { type: 'text', maxlength: '40', placeholder: 'Nombre de otro agente', 'aria-label': 'Nombre de otro agente' });
    const go = el('button', { type: 'button', class: 'sc-btn ghost', text: 'Asignar este nombre' });
    go.addEventListener('click', () => { if (custom.value.trim()) saveAssign(custom.value.trim()); });
    wrap.append(custom, go);
    if (data && data.assignedAgent) {
      const un = el('button', { type: 'button', class: 'sc-link danger', text: 'Quitar asignación' });
      un.addEventListener('click', () => saveAssign(''));
      wrap.append(un);
    }
    openSheet('Asignar agente', wrap, { kind: 'assign' });
  }
  async function saveAssign(name) {
    const r = await api('PATCH', '/api/admin/visitors/' + visitorId, { assignedAgent: name });
    if (!r.ok) { alert(r.data.error || 'No se pudo asignar.'); return; }
    data = r.data;
    closeSheet();
    render();
  }
  async function saveSheet() {
    if (!sheetMode || sheetMode.kind === 'assign') return;
    const value = sheetMode.input.value.trim();
    if (sheetMode.kind === 'note') {
      const r = await api('PATCH', '/api/admin/notes/' + sheetMode.noteId, { body: value });
      if (!r.ok) { alert(r.data.error || 'No se pudo guardar.'); return; }
      if (data) data.notes = r.data.notes;
      closeSheet();
      renderNotes();
      return;
    }
    const body = {};
    body[sheetMode.kind] = value;
    const r = await api('PATCH', '/api/admin/visitors/' + visitorId, body);
    if (!r.ok) { alert(r.data.error || 'No se pudo guardar.'); return; }
    data = r.data;
    closeSheet();
    render();
  }

  async function load() {
    if (!visitorId && convId == null) return;
    const url = visitorId ? '/api/admin/visitors/' + visitorId : '/api/admin/chat/' + convId + '/details';
    const r = await api('GET', url);
    if (!r.ok) { if (r.status === 404) close(); return; }
    data = r.data;
    visitorId = data.visitorId || visitorId;
    convId = data.conversationId || convId;
    render();
    clearTimeout(timer);
    if (!$('#details').hidden) timer = setTimeout(load, 4000);
  }

  async function open(opts) {
    opts = opts || {};
    visitorId = opts.visitorId || '';
    convId = opts.conversationId || null;
    onClose = opts.onClose || null;
    data = null;
    showTab(opts.tab || 'info');
    $('#details').hidden = false;
    closeSheet();
    render();
    await load();
  }
  function close() {
    clearTimeout(timer);
    $('#details').hidden = true;
    closeSheet();
    visitorId = ''; convId = null; data = null;
    if (onClose) onClose();
    onClose = null;
  }

  for (const b of document.querySelectorAll('.sc-details-tabs button')) b.addEventListener('click', () => showTab(b.dataset.dtab));
  $('#d-back').addEventListener('click', close);
  $('#d-sheet-cancel').addEventListener('click', closeSheet);
  $('#d-sheet-ok').addEventListener('click', saveSheet);
  $('#d-sheet').addEventListener('click', (e) => { if (e.target === $('#d-sheet')) closeSheet(); });

  window.SCDetails = { open, close, isOpen: () => !$('#details').hidden };
})();
