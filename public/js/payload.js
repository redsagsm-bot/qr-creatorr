/*
 * Constructores del contenido de cada tipo de código QR.
 * Todo se genera en el navegador; nada se envía a un servidor.
 * Funciona también en Node (para las pruebas).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.QRPayload = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const str = (v) => String(v == null ? '' : v);

  // Escapa los caracteres especiales del formato WIFI: \ ; , : "
  function escapeWifi(v) {
    return str(v).replace(/([\\;,:"])/g, '\\$1');
  }
  function buildWifi({ ssid, password, security, hidden } = {}) {
    const s = str(ssid);
    if (!s.trim()) return { ok: false, error: 'Escribe el nombre de la red (SSID).' };
    const sec = ['WPA', 'WEP', 'nopass'].includes(security) ? security : 'WPA';
    let out = 'WIFI:T:' + sec + ';S:' + escapeWifi(s) + ';';
    if (sec !== 'nopass') out += 'P:' + escapeWifi(password) + ';';
    if (hidden) out += 'H:true;';
    out += ';';
    return { ok: true, payload: out };
  }

  // Solo dígitos; conserva un + inicial si el usuario lo puso.
  function digitsOnly(v) {
    const s = str(v).trim();
    const plus = s.startsWith('+');
    return (plus ? '+' : '') + s.replace(/\D/g, '');
  }
  // wa.me exige número internacional sin "+" ni ceros iniciales.
  // Si son 10 dígitos (número mexicano sin lada de país), se antepone 52.
  function normalizeWhatsAppNumber(v) {
    let d = str(v).replace(/\D/g, '').replace(/^0+/, '');
    let addedCountry = false;
    if (d.length === 10) { d = '52' + d; addedCountry = true; }
    return { number: d, addedCountry };
  }
  function buildWhatsApp({ phone, message } = {}) {
    const { number, addedCountry } = normalizeWhatsAppNumber(phone);
    if (number.length < 11 || number.length > 15) return { ok: false, error: 'Escribe un número de WhatsApp válido con lada (10 dígitos en México).' };
    let url = 'https://wa.me/' + number;
    const msg = str(message);
    if (msg) url += '?text=' + encodeURIComponent(msg);
    return { ok: true, payload: url, addedCountry };
  }

  // vCard 3.0: escapa \ ; , y saltos de línea.
  function escapeVCard(v) {
    return str(v).replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/([;,])/g, '\\$1');
  }
  function buildVCard(f = {}) {
    const first = str(f.firstName).trim(), last = str(f.lastName).trim();
    if (!first && !last && !str(f.org).trim()) return { ok: false, error: 'Escribe al menos un nombre o una empresa.' };
    const lines = ['BEGIN:VCARD', 'VERSION:3.0'];
    lines.push('N:' + escapeVCard(last) + ';' + escapeVCard(first) + ';;;');
    lines.push('FN:' + escapeVCard([first, last].filter(Boolean).join(' ') || str(f.org).trim()));
    if (str(f.org).trim()) lines.push('ORG:' + escapeVCard(str(f.org).trim()));
    if (str(f.title).trim()) lines.push('TITLE:' + escapeVCard(str(f.title).trim()));
    if (str(f.phone).trim()) lines.push('TEL;TYPE=CELL:' + escapeVCard(digitsOnly(f.phone)));
    if (str(f.phoneWork).trim()) lines.push('TEL;TYPE=WORK:' + escapeVCard(digitsOnly(f.phoneWork)));
    if (str(f.email).trim()) lines.push('EMAIL:' + escapeVCard(str(f.email).trim()));
    if (str(f.url).trim()) lines.push('URL:' + escapeVCard(str(f.url).trim()));
    if (str(f.address).trim()) lines.push('ADR;TYPE=WORK:;;' + escapeVCard(str(f.address).trim()) + ';;;;');
    lines.push('END:VCARD');
    return { ok: true, payload: lines.join('\n') };
  }

  // mailto: los valores van codificados como URI (RFC 6068).
  function buildEmail({ to, subject, body } = {}) {
    const addr = str(to).trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) return { ok: false, error: 'Escribe un correo válido.' };
    const q = [];
    if (str(subject)) q.push('subject=' + encodeURIComponent(str(subject)));
    if (str(body)) q.push('body=' + encodeURIComponent(str(body)));
    return { ok: true, payload: 'mailto:' + encodeURIComponent(addr).replace(/%40/g, '@') + (q.length ? '?' + q.join('&') : '') };
  }

  // SMSTO:<número>:<mensaje> (lo entienden la mayoría de lectores de QR)
  function buildSms({ phone, message } = {}) {
    const num = digitsOnly(phone);
    if (num.replace(/\D/g, '').length < 7) return { ok: false, error: 'Escribe el número de teléfono.' };
    return { ok: true, payload: 'SMSTO:' + num + ':' + str(message) };
  }

  function buildPhone({ phone } = {}) {
    const num = digitsOnly(phone);
    if (num.replace(/\D/g, '').length < 7) return { ok: false, error: 'Escribe el número de teléfono.' };
    return { ok: true, payload: 'tel:' + num };
  }

  function parseCoord(v) {
    const s = str(v).trim().replace(',', '.');
    if (!/^[+-]?\d+(\.\d+)?$/.test(s)) return null;
    return Number(s);
  }
  function buildLocation({ lat, lng } = {}) {
    // Permite pegar "19.4326, -99.1332"
    if (lng === undefined && /,/.test(str(lat)) && str(lat).split(',').length === 2) {
      const [a, b] = str(lat).split(',');
      lat = a; lng = b;
    }
    const la = parseCoord(lat), ln = parseCoord(lng);
    if (la === null || ln === null) return { ok: false, error: 'Escribe la latitud y la longitud en números decimales.' };
    if (la < -90 || la > 90) return { ok: false, error: 'La latitud debe estar entre -90 y 90.' };
    if (ln < -180 || ln > 180) return { ok: false, error: 'La longitud debe estar entre -180 y 180.' };
    return { ok: true, payload: 'geo:' + la + ',' + ln };
  }

  function buildUrlText({ text } = {}) {
    const t = str(text);
    if (!t.trim()) return { ok: false, error: 'Escribe una URL o un texto.' };
    return { ok: true, payload: t };
  }

  const BUILDERS = { url: buildUrlText, whatsapp: buildWhatsApp, wifi: buildWifi, vcard: buildVCard, email: buildEmail, sms: buildSms, phone: buildPhone, location: buildLocation };
  function build(type, fields) {
    const fn = BUILDERS[type];
    if (!fn) return { ok: false, error: 'Tipo de código no válido.' };
    return fn(fields || {});
  }

  return { escapeWifi, buildWifi, normalizeWhatsAppNumber, buildWhatsApp, escapeVCard, buildVCard, buildEmail, buildSms, buildPhone, buildLocation, buildUrlText, build };
});
