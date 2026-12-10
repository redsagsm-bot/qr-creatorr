'use strict';
(function () {
  const C = window.QRCommon;
  const $ = (s) => document.querySelector(s);
  let user = null;
  let items = [];
  let selected = null;
  let logoData = '';
  const thumbs = new Map();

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

  function qrData(item) { return item.kind === 'dynamic' ? item.shortUrl : item.content; }

  function qrOptions(item, px, design, ext) {
    const d = design || item.design || {};
    const logo = d.logo || '';
    return {
      width: px, height: px, type: ext === 'svg' ? 'svg' : 'canvas', data: qrData(item) || ' ',
      margin: Math.round(px * 0.05),
      qrOptions: { errorCorrectionLevel: logo ? 'H' : (d.ecl || (item.kind === 'dynamic' ? 'M' : 'M')) },
      dotsOptions: { type: d.dots || 'square', color: d.fg || '#0b1220' },
      cornersSquareOptions: { type: d.cornerSquare || 'square', color: d.fg || '#0b1220' },
      cornersDotOptions: { type: d.cornerDot || 'square', color: d.fg || '#0b1220' },
      backgroundOptions: { color: d.bg || '#ffffff' },
      image: logo || undefined,
      imageOptions: { hideBackgroundDots: d.logoHideDots !== false, imageSize: d.logoSize || 0.3, margin: Math.round(px * 0.01), crossOrigin: 'anonymous' },
    };
  }

  function currentDesign() {
    const d = Object.assign({}, selected ? selected.design : {});
    d.fg = $('#d-fg').value;
    d.bg = $('#d-bg').value;
    d.dots = $('#d-dots').value;
    d.cornerSquare = $('#d-corner').value;
    d.cornerDot = $('#d-corner').value === 'dot' ? 'dot' : 'square';
    if (logoData) d.logo = logoData; else delete d.logo;
    return d;
  }

  // ---- Lista
  function renderFolders() {
    const sel = $('#filter-folder');
    const cur = sel.value;
    const folders = [...new Set(items.map((i) => i.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    sel.replaceChildren(el('option', { value: '', text: 'Todas las carpetas' }));
    for (const f of folders) sel.append(el('option', { value: f, text: f }));
    sel.value = folders.includes(cur) ? cur : '';
  }

  function renderList() {
    const list = $('#qr-list');
    const kind = $('#filter-kind').value;
    const folder = $('#filter-folder').value;
    const text = $('#filter-text').value.trim().toLowerCase();
    list.replaceChildren();
    const shown = items.filter((i) => (!kind || i.kind === kind) && (!folder || i.folder === folder) && (!text || i.name.toLowerCase().includes(text)));
    $('#empty-list').hidden = shown.length > 0;
    if (!shown.length) $('#empty-list').textContent = items.length ? 'Ningún código coincide con el filtro.' : 'Todavía no tienes códigos QR guardados.';
    for (const item of shown) {
      const thumb = el('div', { class: 'qr-thumb' });
      try {
        const q = thumbs.get(item.id + JSON.stringify(item.design) + qrData(item)) || new QRCodeStyling(qrOptions(item, 128));
        thumbs.set(item.id + JSON.stringify(item.design) + qrData(item), q);
        q.append(thumb);
      } catch { /* ignorar */ }
      const meta = el('div', { class: 'qr-meta' },
        el('h3', { text: item.name }),
        el('p', {},
          el('span', { class: 'tag ' + (item.kind === 'dynamic' ? 'dyn' : 'sta'), text: item.kind === 'dynamic' ? 'Dinámico' : 'Estático' }),
          item.folder ? el('span', { class: 'tag folder', text: item.folder }) : null,
          el('span', { text: item.kind === 'dynamic' ? item.destination : item.content })),
        item.kind === 'dynamic' ? el('p', { text: item.scans + (item.scans === 1 ? ' escaneo' : ' escaneos') + (item.paused ? ' · Pausado' : '') }) : null);
      const b = el('button', { type: 'button', class: 'qr-item', 'aria-current': String(selected && selected.id === item.id) }, thumb, meta);
      b.addEventListener('click', () => select(item.id));
      list.append(b);
    }
  }

  // ---- Detalle
  let detailQr = null;
  function renderDetailPreview() {
    if (!selected) return;
    const box = $('#d-qr');
    const opts = qrOptions(selected, 480, currentDesign());
    try {
      if (!detailQr) { detailQr = new QRCodeStyling(opts); box.replaceChildren(); detailQr.append(box); }
      else detailQr.update(opts);
    } catch { /* contenido muy largo */ }
  }

  function select(id) {
    selected = items.find((i) => i.id === id) || null;
    $('#form-new').hidden = true;
    $('#detail-empty').hidden = !!selected;
    $('#detail').hidden = !selected;
    if (!selected) { renderList(); return; }
    const d = selected.design || {};
    $('#d-name').textContent = selected.name;
    const kindTag = $('#d-kind');
    kindTag.textContent = selected.kind === 'dynamic' ? 'Dinámico' : 'Estático';
    kindTag.className = 'tag ' + (selected.kind === 'dynamic' ? 'dyn' : 'sta');
    $('#d-folder').hidden = !selected.folder;
    $('#d-folder').textContent = selected.folder;
    $('#d-paused').hidden = !selected.paused;
    $('#d-short-wrap').hidden = selected.kind !== 'dynamic';
    $('#d-short').textContent = selected.shortUrl || '';
    $('#d-dest-wrap').hidden = selected.kind !== 'dynamic';
    $('#d-dest').value = selected.destination || '';
    $('#d-name-input').value = selected.name;
    $('#d-folder-input').value = selected.folder || '';
    $('#d-pause').hidden = selected.kind !== 'dynamic';
    $('#d-pause').textContent = selected.paused ? 'Reactivar' : 'Pausar';
    $('#d-fg').value = d.fg || '#0b1220';
    $('#d-bg').value = d.bg || '#ffffff';
    $('#d-dots').value = d.dots || 'square';
    $('#d-corner').value = d.cornerSquare || 'square';
    logoData = d.logo || '';
    $('#d-logo-remove').hidden = !logoData;
    $('#d-logo-name').textContent = logoData ? 'Logo cargado' : 'PNG, JPG o WEBP';
    C.showNotice($('#edit-msg'), '');
    detailQr = null;
    renderDetailPreview();
    renderList();
    if (selected.kind === 'dynamic') loadStats(selected.id); else $('#stats').hidden = true;
  }

  async function load() {
    const r = await C.api('GET', '/api/qr');
    if (r.status === 401) { location.href = '/login?next=/panel'; return; }
    items = r.data.items || [];
    renderFolders();
    renderList();
    if (selected) {
      const still = items.find((i) => i.id === selected.id);
      if (still) selected = still;
    }
  }

  // ---- Nuevo dinámico
  function openNew() {
    if (!user.pro) {
      if (window.QR_APP_MODE) { C.showNotice($('#page-msg'), 'Los QR dinámicos están disponibles para cuentas Pro.', 'info'); return; }
      location.href = '/precios'; return;
    }
    selected = null;
    $('#detail').hidden = true;
    $('#detail-empty').hidden = true;
    $('#form-new').hidden = false;
    C.showNotice($('#new-msg'), '');
    renderList();
    $('#new-name').focus();
  }
  $('#new-dynamic').addEventListener('click', openNew);
  $('#cancel-new').addEventListener('click', () => { $('#form-new').hidden = true; $('#detail-empty').hidden = false; });
  $('#form-new').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await C.api('POST', '/api/qr', { kind: 'dynamic', name: $('#new-name').value, destination: $('#new-dest').value, folder: $('#new-folder').value });
    if (!r.ok) {
      C.showNotice($('#new-msg'), r.data.error || 'No se pudo crear.');
      return;
    }
    $('#new-name').value = $('#new-dest').value = $('#new-folder').value = '';
    await load();
    select(r.data.item.id);
  });

  // ---- Editar
  $('#form-edit').addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!selected) return;
    const body = { name: $('#d-name-input').value, folder: $('#d-folder-input').value, design: currentDesign() };
    if (selected.kind === 'dynamic' && $('#d-dest').value !== selected.destination) body.destination = $('#d-dest').value;
    const r = await C.api('PATCH', '/api/qr/' + selected.id, body);
    if (!r.ok) { C.showNotice($('#edit-msg'), r.data.error || 'No se pudo guardar.', 'err'); return; }
    C.showNotice($('#edit-msg'), 'Cambios guardados.', 'ok');
    const id = selected.id;
    await load();
    selected = items.find((i) => i.id === id) || null;
    if (selected) { $('#d-name').textContent = selected.name; $('#d-folder').hidden = !selected.folder; $('#d-folder').textContent = selected.folder; }
    renderList();
  });
  ['#d-fg', '#d-bg', '#d-dots', '#d-corner'].forEach((s) => $(s).addEventListener('input', renderDetailPreview));

  $('#d-logo').addEventListener('change', () => {
    const file = $('#d-logo').files && $('#d-logo').files[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 250 * 1024) { C.showNotice($('#edit-msg'), 'El logo debe ser PNG, JPG o WEBP de menos de 250 KB.', 'err'); $('#d-logo').value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => { logoData = String(reader.result); $('#d-logo-remove').hidden = false; $('#d-logo-name').textContent = file.name; renderDetailPreview(); };
    reader.readAsDataURL(file);
  });
  $('#d-logo-remove').addEventListener('click', () => { logoData = ''; $('#d-logo').value = ''; $('#d-logo-remove').hidden = true; $('#d-logo-name').textContent = 'PNG, JPG o WEBP'; renderDetailPreview(); });

  $('#d-pause').addEventListener('click', async () => {
    if (!selected) return;
    const r = await C.api('PATCH', '/api/qr/' + selected.id, { paused: !selected.paused });
    if (!r.ok) { C.showNotice($('#edit-msg'), r.data.error || 'No se pudo cambiar.', 'err'); return; }
    await load();
    select(selected.id);
  });
  $('#d-delete').addEventListener('click', async () => {
    if (!selected) return;
    const msg = selected.kind === 'dynamic' ? '¿Eliminar este QR dinámico? El enlace corto dejará de funcionar.' : '¿Eliminar este código QR de tu panel?';
    if (!confirm(msg)) return;
    const r = await C.api('DELETE', '/api/qr/' + selected.id);
    if (!r.ok) { C.showNotice($('#edit-msg'), r.data.error || 'No se pudo eliminar.', 'err'); return; }
    selected = null;
    await load();
    $('#detail').hidden = true;
    $('#detail-empty').hidden = false;
  });

  $('#d-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(selected.shortUrl); $('#d-copy').textContent = '¡Copiado!'; setTimeout(() => { $('#d-copy').textContent = 'Copiar'; }, 1500); } catch { /* ignorar */ }
  });

  async function download(ext) {
    if (!selected) return;
    try {
      const q = new QRCodeStyling(qrOptions(selected, 1024, currentDesign(), ext));
      const blob = await q.getRawData(ext);
      const url = URL.createObjectURL(blob);
      const a = el('a', { href: url, download: (selected.name || 'codigo-qr').replace(/[^\w\-áéíóúñ ]/gi, '').trim().replace(/\s+/g, '-') + '.' + ext });
      document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch { C.showNotice($('#edit-msg'), 'No se pudo generar el archivo.', 'err'); }
  }
  $('#d-png').addEventListener('click', () => download('png'));
  $('#d-svg').addEventListener('click', () => download('svg'));

  ['#filter-kind', '#filter-folder', '#filter-text'].forEach((s) => $(s).addEventListener('input', renderList));

  // ---- Estadísticas
  function bars(container, rows) {
    const box = $(container);
    box.replaceChildren();
    if (!rows || !rows.length) { box.append(el('p', { class: 'hint', text: 'Sin datos todavía.' })); return; }
    const max = Math.max(...rows.map((r) => r.count));
    for (const r of rows) {
      const i = el('i');
      i.style.width = Math.round((r.count / max) * 100) + '%';
      box.append(el('div', { class: 'bar-row' }, el('span', { class: 'name', title: r.name, text: r.name }), el('span', { class: 'bar' }, i), el('span', { text: String(r.count) })));
    }
  }

  function drawChart(series) {
    const canvas = $('#chart');
    const dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || 400;
    const h = 180;
    canvas.width = w * dpr; canvas.height = h * dpr;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const padL = 30, padB = 24, padT = 8;
    const max = Math.max(1, ...series.map((s) => s.count));
    const niceMax = Math.ceil(max / 4) * 4 || 4;
    ctx.strokeStyle = '#e2e8f0'; ctx.fillStyle = '#5b6475'; ctx.font = '11px system-ui, sans-serif';
    for (let i = 0; i <= 4; i++) {
      const y = padT + ((h - padT - padB) * i) / 4;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w, y); ctx.stroke();
      ctx.fillText(String(niceMax - (niceMax * i) / 4), 2, y + 4);
    }
    const bw = (w - padL) / series.length;
    ctx.fillStyle = '#0b5fff';
    series.forEach((s, idx) => {
      const bh = ((h - padT - padB) * s.count) / niceMax;
      ctx.fillRect(padL + idx * bw + bw * 0.15, h - padB - bh, bw * 0.7, bh);
    });
    ctx.fillStyle = '#5b6475';
    const step = Math.ceil(series.length / 6);
    series.forEach((s, idx) => {
      if (idx % step !== 0) return;
      const [, m, d] = s.day.split('-');
      ctx.fillText(d + '/' + m, padL + idx * bw, h - 6);
    });
  }

  async function loadStats(id) {
    const r = await C.api('GET', '/api/qr/' + id + '/stats?days=30');
    if (!r.ok) { $('#stats').hidden = true; return; }
    $('#stats').hidden = false;
    $('#k-period').textContent = String(r.data.period);
    $('#k-uniques').textContent = String(r.data.uniques);
    $('#k-total').textContent = String(r.data.total);
    drawChart(r.data.series || []);
    bars('#b-countries', r.data.countries);
    bars('#b-cities', r.data.cities);
    bars('#b-devices', r.data.devices);
    bars('#b-os', r.data.os);
  }

  (async () => {
    user = await C.me();
    if (!user) { location.href = '/login?next=/panel'; return; }
    $('#who').textContent = user.email + ' · Plan ' + (user.pro ? 'Pro' : 'Gratis');
    $('#upsell').hidden = user.pro;
    await load();
    if (new URLSearchParams(location.search).get('guardar') === '1') {
      let pend = null;
      try { pend = JSON.parse(sessionStorage.getItem('qr_pendiente') || 'null'); } catch { /* ignorar */ }
      try { sessionStorage.removeItem('qr_pendiente'); } catch { /* ignorar */ }
      history.replaceState(null, '', '/panel');
      if (pend && pend.content) {
        if (!user.pro) {
          C.showNotice($('#page-msg'), window.QR_APP_MODE ? 'Guardar códigos QR en tu panel está disponible para cuentas Pro. Tu código sigue disponible en el generador.' : 'Guardar códigos QR en tu panel es parte del plan Pro. Tu código sigue disponible en el generador.', 'info');
        } else {
          const r = await C.api('POST', '/api/qr', { kind: 'static', name: 'QR guardado ' + new Date().toLocaleDateString('es-MX'), content: pend.content, design: pend.design });
          if (r.ok) { await load(); select(r.data.item.id); C.showNotice($('#page-msg'), 'Código QR guardado en tu panel.', 'ok'); }
          else C.showNotice($('#page-msg'), r.data.error || 'No se pudo guardar.');
        }
      }
    }
    if (location.hash === '#nuevo') openNew();
  })();
})();
