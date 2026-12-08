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
  let current = 'url';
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
  dlPng.addEventListener('click', async () => { try { saveBlob(await exportBlob('png'), 'codigo-qr.png'); } catch { showError('No se pudo generar el PNG.'); } });
  dlSvg.addEventListener('click', async () => { try { saveBlob(await exportBlob('svg'), 'codigo-qr.svg'); } catch { showError('No se pudo generar el SVG.'); } });
  copyBtn.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard || typeof ClipboardItem === 'undefined') throw new Error('unsupported');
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

  $('#year').textContent = String(new Date().getFullYear());
  renderFields();
  render();
})();
