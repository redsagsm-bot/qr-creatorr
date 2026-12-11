'use strict';
// Acortador de enlaces: formulario (en /acortador) y lista de enlaces (en /acortador y en /panel).
(function () {
  const C = window.QRCommon;
  const $ = (s) => document.querySelector(s);
  const APP = !!window.QR_APP_MODE;
  const list = $('#links-list');
  if (!list) return;
  let state = { links: [], used: 0, limit: 3, pro: false, loggedIn: false };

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
  const qrHref = (shortUrl) => '/?texto=' + encodeURIComponent(shortUrl);
  async function copy(text, btn) {
    try { await navigator.clipboard.writeText(text); } catch {
      const t = el('textarea', { style: 'position:fixed;opacity:0' }); t.value = text; document.body.append(t); t.select();
      try { document.execCommand('copy'); } catch { /* sin permiso */ } t.remove();
    }
    if (btn) { const old = btn.textContent; btn.textContent = '¡Copiado!'; setTimeout(() => { btn.textContent = old; }, 1600); }
  }
  const shortHost = () => location.host;

  function limitMessage() {
    // En la app no se mencionan planes ni pagos.
    return APP ? 'Llegaste al límite de enlaces gratis. Si ya tienes cuenta Pro, inicia sesión.' : 'Llegaste al límite de enlaces gratis (' + state.limit + '). Con Pro tienes enlaces ilimitados.';
  }
  function showMsg(text, kind, withLinks) {
    const m = $('#link-msg') || $('#page-msg');
    if (!m) return;
    C.showNotice(m, text, kind || 'err');
    if (withLinks) {
      if (!state.loggedIn) m.append(' ', el('a', { href: '/login?next=/acortador', text: 'Iniciar sesión' }));
      else if (!APP) m.append(' ', el('a', { href: '/precios', text: 'Ver planes' }));
    }
  }

  function renderQuota() {
    const q = $('#link-quota');
    if (!q) return;
    q.textContent = state.pro ? 'Cuenta Pro: enlaces ilimitados.' : 'Llevas ' + state.used + ' de ' + state.limit + ' enlaces gratis.';
    const slug = $('#slug-field'); if (slug) slug.hidden = !state.pro;
    const hint = $('#pro-hint'); if (hint) hint.hidden = state.pro;
    const mine = $('#mine'); if (mine) mine.hidden = state.links.length === 0;
    const ah = $('#anon-hint'); if (ah) ah.hidden = state.loggedIn || state.links.length === 0;
    document.querySelectorAll('[data-short-host]').forEach((s) => { s.textContent = shortHost(); });
  }

  function statsBox(l, box) {
    box.replaceChildren(el('p', { class: 'hint', text: 'Cargando…' }));
    C.api('GET', '/api/links/' + l.id + '/stats' + (state.pro ? '?days=30' : '')).then((r) => {
      if (!r.ok) { box.replaceChildren(el('p', { class: 'notice err', text: r.data.error || 'No se pudieron cargar las estadísticas.' })); return; }
      const d = r.data;
      const max = Math.max(1, ...d.series.map((x) => x.count));
      const bars = el('div', { class: 'bars', role: 'img', 'aria-label': 'Clics por día' });
      for (const x of d.series) bars.append(el('span', { class: 'bar', style: 'height:' + Math.max(4, Math.round(x.count / max * 100)) + '%', title: x.day + ': ' + x.count }));
      const kids = [
        el('p', {}, el('strong', { text: String(d.total) }), ' clics en total · ', el('strong', { text: String(d.period) }), ' en los últimos ' + d.days + ' días' + (d.uniques !== undefined ? ' · ' + d.uniques + ' visitantes aprox.' : '')),
        bars,
      ];
      if (d.full) {
        const block = (title, arr) => el('div', { class: 'stat-col' }, el('h4', { text: title }), ...(arr.length ? arr.map((x) => el('p', { class: 'hint', text: x.name + ': ' + x.count })) : [el('p', { class: 'hint', text: 'Sin datos todavía' })]));
        kids.push(el('div', { class: 'stat-cols' }, block('Países (aprox.)', d.countries), block('Dispositivos', d.devices), block('Sistemas', d.os), block('Origen del clic', d.referrers)));
      } else if (!APP) {
        kids.push(el('p', { class: 'hint' }, 'Con Pro ves 30 a 365 días, país, dispositivo y de dónde llegan los clics. ', el('a', { href: '/precios', text: 'Ver planes' })));
      }
      box.replaceChildren(...kids);
    });
  }

  function row(l) {
    const url = el('a', { href: l.shortUrl, target: '_blank', rel: 'noopener', text: l.shortUrl.replace(/^https?:\/\//, '') });
    const dest = el('p', { class: 'hint link-dest', text: '→ ' + l.destination.slice(0, 90) + (l.destination.length > 90 ? '…' : ''), title: l.destination });
    const clicks = l.clicks === null ? 'Crea una cuenta gratis para ver los clics' : l.clicks + (l.clicks === 1 ? ' clic' : ' clics');
    const box = el('div', { class: 'link-stats', hidden: true });
    const actions = el('div', { class: 'row-btns' });
    const bCopy = el('button', { type: 'button', class: 'btn sm', text: 'Copiar' });
    bCopy.addEventListener('click', () => copy(l.shortUrl, bCopy));
    actions.append(bCopy, el('a', { class: 'btn sm', href: qrHref(l.shortUrl), text: 'Crear QR' }));
    if (state.loggedIn && !l.disabled) {
      const b = el('button', { type: 'button', class: 'btn sm', text: 'Estadísticas' });
      b.addEventListener('click', () => { box.hidden = !box.hidden; if (!box.hidden) statsBox(l, box); });
      actions.append(b);
    }
    if (state.pro && !l.disabled) {
      const b = el('button', { type: 'button', class: 'btn sm', text: 'Editar destino' });
      b.addEventListener('click', async () => {
        const next = prompt('Nuevo destino (empieza con https://)', l.destination);
        if (!next || next === l.destination) return;
        const r = await C.api('PATCH', '/api/links/' + l.id, { url: next });
        if (!r.ok) { showMsg(r.data.error || 'No se pudo cambiar el destino.'); return; }
        showMsg('Destino actualizado.', 'ok'); load();
      });
      actions.append(b);
    }
    const bDel = el('button', { type: 'button', class: 'btn sm danger', text: 'Eliminar' });
    bDel.addEventListener('click', async () => {
      if (!confirm('¿Eliminar este link? Dejará de funcionar y sus estadísticas se borrarán.')) return;
      const r = await C.api('DELETE', '/api/links/' + l.id);
      if (!r.ok) { showMsg(r.data.error || 'No se pudo eliminar.'); return; }
      load();
    });
    actions.append(bDel);
    return el('article', { class: 'link-row' + (l.disabled ? ' is-disabled' : '') },
      el('div', { class: 'link-main' }, url, l.custom ? el('span', { class: 'status-pill on', text: 'Personalizado' }) : null, l.disabled ? el('span', { class: 'status-pill warn', text: 'Desactivado' }) : null),
      dest, el('p', { class: 'hint', text: clicks }), actions, box);
  }

  function render() {
    list.replaceChildren(...state.links.map(row));
    renderQuota();
  }
  async function load() {
    const r = await C.api('GET', '/api/links');
    if (r.ok) { state = r.data; render(); }
  }

  const form = $('#link-form');
  if (form) {
    const prefill = new URLSearchParams(location.search).get('url');
    if (prefill) $('#link-url').value = prefill;
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const msg = $('#link-msg'); msg.hidden = true;
      const url = $('#link-url').value.trim();
      const slug = state.pro ? $('#link-slug').value.trim() : '';
      if (!url) { showMsg('Pega el enlace que quieres acortar.'); return; }
      const btn = $('#link-submit'); btn.disabled = true;
      const r = await C.api('POST', '/api/links', { url, slug });
      btn.disabled = false;
      if (!r.ok) {
        if (r.data.code === 'limite_enlaces') { state.limit = r.data.limit; state.loggedIn = !!r.data.loggedIn; showMsg(limitMessage(), 'err', true); await load(); return; }
        if (r.data.code === 'solo_pro') { showMsg(APP ? 'Esta opción no está disponible en tu cuenta.' : r.data.error, 'err', true); return; }
        showMsg(r.data.error || 'No se pudo acortar el enlace.'); return;
      }
      const l = r.data.link;
      $('#result-url').textContent = l.shortUrl.replace(/^https?:\/\//, '');
      $('#result-url').href = l.shortUrl;
      $('#result-qr').href = qrHref(l.shortUrl);
      $('#link-result').hidden = false;
      $('#result-copy').onclick = () => copy(l.shortUrl, $('#result-copy'));
      $('#link-url').value = ''; if ($('#link-slug')) $('#link-slug').value = '';
      await load();
    });
  }
  load();
})();
