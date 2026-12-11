'use strict';
(function () {
  const P = window.QRPayload;
  const $ = (s, r = document) => r.querySelector(s);

  const TYPES = [
    { id: 'url', label: 'URL / texto', fields: [
      { name: 'text', label: 'URL o texto', type: 'textarea', placeholder: 'https://tusitio.mx o cualquier texto' },
    ] },
    { id: 'whatsapp', label: 'WhatsApp', fields: [
      { name: 'phone', label: 'Número de WhatsApp', type: 'tel', placeholder: '55 1234 5678', hint: 'Con lada de país. Si escribes 10 dígitos, agregamos 52 (México).' },
      { name: 'message', label: 'Mensaje (opcional)', type: 'textarea', placeholder: 'Hola, quiero más información' },
    ] },
    { id: 'wifi', label: 'WiFi', fields: [
      { name: 'ssid', label: 'Nombre de la red (SSID)', type: 'text', placeholder: 'MiRed' },
      { name: 'password', label: 'Contraseña', type: 'text', placeholder: 'Contraseña de la red' },
      { name: 'security', label: 'Seguridad', type: 'select', options: [['WPA', 'WPA / WPA2 / WPA3'], ['WEP', 'WEP'], ['nopass', 'Sin contraseña']] },
      { name: 'hidden', label: 'Es una red oculta', type: 'checkbox' },
    ] },
    { id: 'vcard', label: 'Contacto', fields: [
      { name: 'firstName', label: 'Nombre', type: 'text' },
      { name: 'lastName', label: 'Apellidos', type: 'text' },
      { name: 'org', label: 'Empresa (opcional)', type: 'text' },
      { name: 'title', label: 'Puesto (opcional)', type: 'text' },
      { name: 'phone', label: 'Teléfono celular', type: 'tel', placeholder: '+52 55 1234 5678' },
      { name: 'phoneWork', label: 'Teléfono de trabajo (opcional)', type: 'tel' },
      { name: 'email', label: 'Correo (opcional)', type: 'email' },
      { name: 'url', label: 'Sitio web (opcional)', type: 'url', placeholder: 'https://' },
      { name: 'address', label: 'Dirección (opcional)', type: 'text' },
    ] },
    { id: 'email', label: 'Correo', fields: [
      { name: 'to', label: 'Correo del destinatario', type: 'email', placeholder: 'hola@ejemplo.mx' },
      { name: 'subject', label: 'Asunto (opcional)', type: 'text' },
      { name: 'body', label: 'Mensaje (opcional)', type: 'textarea' },
    ] },
    { id: 'sms', label: 'SMS', fields: [
      { name: 'phone', label: 'Número de teléfono', type: 'tel', placeholder: '55 1234 5678' },
      { name: 'message', label: 'Mensaje (opcional)', type: 'textarea' },
    ] },
    { id: 'phone', label: 'Teléfono', fields: [
      { name: 'phone', label: 'Número de teléfono', type: 'tel', placeholder: '+52 55 1234 5678' },
    ] },
    { id: 'location', label: 'Ubicación', fields: [
      { name: 'lat', label: 'Latitud', type: 'text', placeholder: '19.4326', hint: 'También puedes pegar "latitud, longitud" en este campo.' },
      { name: 'lng', label: 'Longitud', type: 'text', placeholder: '-99.1332' },
    ] },
  ];

  const store = {};
  // Las páginas por tipo (/qr-whatsapp, /qr-wifi…) traen data-qr-type en <body> para preseleccionar la pestaña.
  const preType = document.body.getAttribute('data-qr-type');
  let current = TYPES.some((t) => t.id === preType) ? preType : 'url';
  let logoData = '';
  let qr = null;
  let timer = null;
  let lastPayload = '';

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

  // ---- Tabs
  const tabs = $('#tabs');
  for (const t of TYPES) {
    const b = el('button', { type: 'button', class: 'tab', role: 'tab', id: 'tab-' + t.id, 'aria-controls': 'fields', 'aria-selected': String(t.id === current), text: t.label });
    b.addEventListener('click', () => { current = t.id; renderTabs(); renderFields(); schedule(); });
    tabs.append(b);
  }
  function renderTabs() {
    tabs.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-selected', String(b.id === 'tab-' + current)));
  }

  // ---- Fields
  const form = $('#fields');
  function renderFields() {
    const t = TYPES.find((x) => x.id === current);
    const saved = store[current] || {};
    form.replaceChildren();
    form.setAttribute('aria-labelledby', 'tab-' + current);
    for (const f of t.fields) {
      const id = 'f-' + current + '-' + f.name;
      if (f.type === 'checkbox') {
        const input = el('input', { type: 'checkbox', id });
        input.checked = !!saved[f.name];
        input.addEventListener('change', () => { save(f.name, input.checked); schedule(); });
        form.append(el('label', { class: 'check' }, input, f.label));
        continue;
      }
      let input;
      if (f.type === 'textarea') input = el('textarea', { id, rows: 3, placeholder: f.placeholder, maxlength: 1500 });
      else if (f.type === 'select') {
        input = el('select', { id });
        for (const [v, l] of f.options) input.append(el('option', { value: v, text: l }));
      } else input = el('input', { type: f.type, id, placeholder: f.placeholder, maxlength: 500 });
      if (saved[f.name] !== undefined) input.value = saved[f.name];
      const ev = f.type === 'select' ? 'change' : 'input';
      input.addEventListener(ev, () => {
        save(f.name, input.value);
        if (current === 'wifi' && f.name === 'security') syncWifiPassword();
        schedule();
      });
      form.append(el('label', { class: 'field', for: id }, f.label, input, f.hint ? el('p', { class: 'hint', text: f.hint }) : null));
    }
    if (current === 'wifi') syncWifiPassword();
  }
  function save(name, value) { store[current] = store[current] || {}; store[current][name] = value; }
  function syncWifiPassword() {
    const sec = $('#f-wifi-security');
    const pass = $('#f-wifi-password');
    if (sec && pass) pass.closest('label').hidden = sec.value === 'nopass';
  }

  // ---- Customization
  const fg = $('#fg'), fgHex = $('#fg-hex'), bg = $('#bg'), bgHex = $('#bg-hex');
  const dotStyle = $('#dot-style'), cornerSquare = $('#corner-square'), cornerDot = $('#corner-dot');
  const sizeSel = $('#size'), eclSel = $('#ecl'), marginSel = $('#margin');
  const logoInput = $('#logo'), logoOpts = $('#logo-options'), logoSize = $('#logo-size'), logoHide = $('#logo-hide-dots'), logoRemove = $('#logo-remove');

  function normHex(v) {
    let s = String(v || '').trim();
    if (!s.startsWith('#')) s = '#' + s;
    if (/^#[0-9a-fA-F]{3}$/.test(s)) s = '#' + s.slice(1).split('').map((c) => c + c).join('');
    return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : null;
  }
  function bindColor(picker, text) {
    picker.addEventListener('input', () => { text.value = picker.value; schedule(); });
    text.addEventListener('input', () => { const h = normHex(text.value); if (h) { picker.value = h; schedule(); } });
  }
  bindColor(fg, fgHex);
  bindColor(bg, bgHex);
  [dotStyle, cornerSquare, cornerDot, sizeSel, eclSel, marginSel, logoSize, logoHide].forEach((c) => c.addEventListener('input', schedule));

  logoInput.addEventListener('change', () => {
    const file = logoInput.files && logoInput.files[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { showError('El logo debe ser PNG, JPG o WEBP.'); logoInput.value = ''; return; }
    if (file.size > 2 * 1024 * 1024) { showError('El logo debe pesar menos de 2 MB.'); logoInput.value = ''; return; }
    const reader = new FileReader();
    reader.onload = () => { logoData = String(reader.result); logoOpts.hidden = false; $('#logo-name').textContent = file.name; eclSel.value = 'H'; eclSel.disabled = true; schedule(); };
    reader.readAsDataURL(file);
  });
  logoRemove.addEventListener('click', () => { logoData = ''; logoInput.value = ''; logoOpts.hidden = true; $('#logo-name').textContent = 'PNG, JPG o WEBP, máx. 2 MB'; eclSel.disabled = false; schedule(); });

  // ---- Render
  const qrBox = $('#qr'), empty = $('#qr-empty'), errBox = $('#error'), payloadView = $('#payload-view');
  const dlPng = $('#dl-png'), dlSvg = $('#dl-svg'), copyBtn = $('#copy');

  function showError(msg) { errBox.textContent = msg; errBox.hidden = !msg; }
  function setEnabled(on) { dlPng.disabled = !on; dlSvg.disabled = !on; copyBtn.disabled = !on; const sp = $('#save-panel'); if (sp) sp.disabled = !on; }

  function options(px) {
    const marginModules = Number(marginSel.value);
    const margin = Math.round(px * 0.02 * marginModules + (marginModules > 0 ? px * 0.01 : 0));
    const ecl = logoData ? 'H' : eclSel.value;
    const fgColor = normHex(fgHex.value) || fg.value;
    const bgColor = normHex(bgHex.value) || bg.value;
    return {
      width: px, height: px, type: 'canvas', data: lastPayload, margin,
      qrOptions: { errorCorrectionLevel: ecl },
      dotsOptions: { type: dotStyle.value, color: fgColor },
      cornersSquareOptions: { type: cornerSquare.value, color: fgColor },
      cornersDotOptions: { type: cornerDot.value, color: fgColor },
      backgroundOptions: { color: bgColor },
      image: logoData || undefined,
      imageOptions: { hideBackgroundDots: logoHide.checked, imageSize: Number(logoSize.value), margin: Math.round(px * 0.01), crossOrigin: 'anonymous' },
    };
  }

  function schedule() { clearTimeout(timer); timer = setTimeout(render, 120); }

  function render() {
    const res = P.build(current, store[current] || {});
    if (!res.ok) {
      lastPayload = '';
      qrBox.replaceChildren();
      empty.hidden = false;
      payloadView.hidden = true;
      setEnabled(false);
      const touched = Object.values(store[current] || {}).some((v) => String(v).trim());
      showError(touched ? res.error : '');
      return;
    }
    lastPayload = res.payload;
    showError('');
    empty.hidden = true;
    payloadView.hidden = false;
    payloadView.textContent = res.payload + (res.addedCountry ? '\n(Se agregó 52 de México al número.)' : '');
    const previewPx = 600;
    try {
      if (!qr) { qr = new QRCodeStyling(options(previewPx)); qr.append(qrBox); }
      else qr.update(options(previewPx));
      setEnabled(true);
    } catch (e) {
      setEnabled(false);
      showError('El contenido es demasiado largo para un código QR. Acorta el texto.');
    }
  }

  // High-res export: render a separate instance at the chosen size.
  async function exportBlob(ext) {
    const px = Number(sizeSel.value);
    const q = new QRCodeStyling(Object.assign(options(px), { type: ext === 'svg' ? 'svg' : 'canvas' }));
    return q.getRawData(ext);
  }
  function saveBlob(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }
  // ---- Límite de códigos gratis: el servidor autoriza y cuenta cada descarga.
  const C = window.QRCommon;
  const counter = $('#free-counter');
  const modal = $('#limit-modal');
  let freeState = null;

  async function sha256Hex(text) {
    try {
      if (window.crypto && crypto.subtle) {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
        return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch { /* usamos la alternativa */ }
    // Alternativa simple (cyrb53 con 4 semillas) cuando el navegador no tiene crypto.subtle.
    let out = '';
    for (let seed = 1; seed <= 4; seed++) {
      let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
      for (let i = 0; i < text.length; i++) { const ch = text.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
      h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
      h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
      out += ((h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0'));
    }
    return out;
  }
  // Huella del código: contenido y diseño, sin tamaño ni formato (PNG y SVG del mismo QR cuentan una vez).
  function fingerprint() {
    return sha256Hex(JSON.stringify([lastPayload, normHex(fgHex.value) || fg.value, normHex(bgHex.value) || bg.value, dotStyle.value, cornerSquare.value, cornerDot.value, logoData ? 'H' : eclSel.value, marginSel.value, logoData]));
  }

  function renderCounter() {
    if (!counter) return;
    const st = freeState;
    if (!st || st.unlimited) { counter.hidden = true; return; }
    counter.hidden = false;
    counter.classList.toggle('empty', st.remaining <= 0);
    counter.replaceChildren();
    // En la app Android (modo app) no se mencionan planes ni pagos: solo el conteo y, al final, iniciar sesión.
    const app = !!window.QR_APP_MODE;
    if (st.remaining <= 0) {
      counter.append(el('strong', { text: 'Ya usaste tus ' + st.limit + (st.limit === 1 ? ' código gratis' : ' códigos gratis') }), ' ',
        app ? (st.loggedIn ? '' : el('a', { href: '/login?next=/', text: 'Iniciar sesión' })) : el('a', { href: '/precios', text: 'Suscríbete para generar más' }));
    } else {
      const n = st.remaining;
      counter.append(el('strong', { text: 'Te ' + (n === 1 ? 'queda 1 código gratis' : 'quedan ' + n + ' códigos gratis') }), ' de ' + st.limit + '.');
      if (!app) counter.append(' ', el('a', { href: '/precios', text: 'Ver plan Pro' }));
    }
  }
  async function loadFree() {
    try {
      const r = await C.api('GET', '/api/free');
      if (r.ok) {
        freeState = r.data; renderCounter();
        const sp = $('#save-panel'); if (sp && freeState.unlimited) sp.setAttribute('data-pro', '');
      }
    } catch { /* sin contador */ }
  }

  async function showLimitModal(info) {
    if (!modal) return;
    const loggedIn = !!(info && info.loggedIn);
    if (window.QR_APP_MODE) {
      // Mensaje neutral en la app: sin precios ni compra; solo iniciar sesión si no hay sesión.
      $('#limit-lead-app').textContent = loggedIn ? 'Llegaste al límite de códigos gratis de tu cuenta.' : 'Llegaste al límite de códigos gratis. Si ya tienes cuenta Pro, inicia sesión.';
      $('#limit-actions-app').hidden = loggedIn;
      modal.hidden = false;
      modal.querySelector('.modal').focus();
      return;
    }
    const cfg = await C.config().catch(() => ({}));
    const lead = $('#limit-lead');
    lead.textContent = loggedIn ? 'Tu cuenta gratuita incluye ' + (info.limit || 2) + ' códigos. Para seguir creando códigos QR, suscríbete a Pro. Cancelas cuando quieras.' : 'Crea una cuenta y suscríbete para seguir creando códigos QR. Cancelas cuando quieras.';
    const prices = $('#limit-prices');
    prices.replaceChildren();
    if (cfg.monthly) {
      const money2 = (n) => { const c = Math.round(n * 100); return '$' + (c / 100).toLocaleString('es-MX', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 }); };
      prices.append(el('span', { text: money2(cfg.monthly) + ' MXN al mes' }));
      if (cfg.quarterly) prices.append(' · ', el('span', { text: money2(cfg.quarterly) + ' MXN al trimestre' }));
      if (cfg.annual) prices.append(' · ', el('span', { text: money2(cfg.annual) + ' MXN al año' }));
      const eq = [];
      if (cfg.quarterly) eq.push('trimestral ' + money2(cfg.quarterly / 3) + '/mes');
      if (cfg.annual) eq.push('anual ' + money2(cfg.annual / 12) + '/mes');
      if (eq.length) prices.append(el('small', { text: 'Equivale a: ' + eq.join(' · ') + '.' }));
    }
    const cta = $('#limit-cta');
    if (loggedIn) { cta.textContent = 'Suscribirme a Pro'; cta.href = '/precios'; $('#limit-plans').hidden = true; $('#limit-login').hidden = true; }
    else { cta.textContent = 'Crear cuenta y suscribirme'; cta.href = '/registro?next=/precios'; $('#limit-plans').hidden = false; $('#limit-login').hidden = false; }
    modal.hidden = false;
    modal.dataset.prevFocus = '';
    const box = modal.querySelector('.modal');
    box.focus();
  }
  function hideLimitModal() { if (modal) modal.hidden = true; }
  if (modal) {
    $('#limit-close').addEventListener('click', hideLimitModal);
    modal.addEventListener('click', (e) => { if (e.target === modal) hideLimitModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) hideLimitModal(); });
  }

  // Pide permiso al servidor antes de entregar un archivo. Si no hay permiso, muestra el aviso.
  async function authorizeDownload() {
    if (!lastPayload) return false;
    let r;
    try {
      r = await C.api('POST', '/api/free/descargar', { fp: await fingerprint() });
    } catch {
      showError('No pudimos verificar tu límite de códigos gratis. Revisa tu conexión e inténtalo de nuevo.');
      return false;
    }
    if (r.ok) { freeState = r.data; renderCounter(); return true; }
    if (r.status === 402) { freeState = r.data; renderCounter(); showLimitModal(r.data); return false; }
    if (r.status === 403) { showError('Recarga la página e inténtalo de nuevo.'); return false; }
    showError('No pudimos verificar tu límite de códigos gratis. Inténtalo de nuevo.');
    return false;
  }

  dlPng.addEventListener('click', async () => { if (!(await authorizeDownload())) return; try { saveBlob(await exportBlob('png'), 'codigo-qr.png'); } catch { showError('No se pudo generar el PNG.'); } });
  dlSvg.addEventListener('click', async () => { if (!(await authorizeDownload())) return; try { saveBlob(await exportBlob('svg'), 'codigo-qr.svg'); } catch { showError('No se pudo generar el SVG.'); } });
  copyBtn.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard || typeof ClipboardItem === 'undefined') throw new Error('unsupported');
    } catch {
      showError('Tu navegador no permite copiar imágenes. Usa "Descargar PNG".');
      return;
    }
    if (!(await authorizeDownload())) return;
    try {
      const blob = await exportBlob('png');
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      const old = copyBtn.textContent; copyBtn.textContent = '¡Copiado!';
      setTimeout(() => { copyBtn.textContent = old; }, 1800);
    } catch {
      showError('Tu navegador no permite copiar imágenes. Usa "Descargar PNG".');
    }
  });

  // Guardar en el panel (Pro): deja el contenido y diseño listos para el panel.
  const savePanel = $('#save-panel');
  if (savePanel) savePanel.addEventListener('click', async () => {
    if (!lastPayload) return;
    const design = {
      fg: normHex(fgHex.value) || fg.value, bg: normHex(bgHex.value) || bg.value,
      dots: dotStyle.value, cornerSquare: cornerSquare.value, cornerDot: cornerDot.value,
      ecl: logoData ? 'H' : eclSel.value, margin: Number(marginSel.value),
    };
    if (logoData && logoData.length <= 340 * 1024) { design.logo = logoData; design.logoSize = Number(logoSize.value); design.logoHideDots = logoHide.checked; }
    try { sessionStorage.setItem('qr_pendiente', JSON.stringify({ content: lastPayload, design })); } catch { /* sin almacenamiento */ }
    location.href = '/panel?guardar=1';
  });

  // Desde el acortador: /?texto=<link corto> deja el link cargado en la pestaña URL.
  const preText = new URLSearchParams(location.search).get('texto');
  if (preText && current === 'url' && /^https?:\/\//i.test(preText)) store.url = { text: preText.slice(0, 1500) };

  $('#year').textContent = String(new Date().getFullYear());
  renderFields();
  render();
  loadFree();
})();
