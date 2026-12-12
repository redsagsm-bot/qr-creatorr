'use strict';
// Ubicación aproximada de una IP con una base de datos local (geoip-lite, datos GeoLite de MaxMind incluidos en el
// paquete): sin llamadas a servicios externos ni límites de uso. Si el paquete no está instalado, simplemente no hay
// ubicación (el resto del sitio sigue funcionando).

let geoip = null;
let tried = false;
function db() {
  if (!tried) {
    tried = true;
    try { geoip = require('geoip-lite'); } catch { geoip = null; }
  }
  return geoip;
}

function normalizeIp(ip) {
  let s = String(ip || '').trim().replace(/^\[|\]$/g, '');
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(s)) s = s.slice(7);
  const pct = s.indexOf('%'); if (pct > 0 && s.includes(':')) s = s.slice(0, pct);
  return s;
}
function isPublicIp(ip) {
  const s = normalizeIp(ip);
  if (!s || s === 'unknown') return false;
  if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(s)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(s)) return false;
  if (/^(::1?$|fc|fd|fe80)/i.test(s)) return false;
  if (s.includes(':')) return /^[\da-f:]+$/i.test(s);
  return /^(\d{1,3}\.){3}\d{1,3}$/.test(s) && s.split('.').every((n) => Number(n) <= 255);
}

// Abreviaturas usuales de los estados de México (códigos ISO 3166-2 de MaxMind).
const MX_STATES = {
  AGU: 'Ags.', BCN: 'BC', BCS: 'BCS', CAM: 'Camp.', CHP: 'Chis.', CHH: 'Chih.', CMX: 'CDMX', COA: 'Coah.', COL: 'Col.',
  DUR: 'Dgo.', GUA: 'Gto.', GRO: 'Gro.', HID: 'Hgo.', JAL: 'Jal.', MEX: 'Edomex', MIC: 'Mich.', MOR: 'Mor.', NAY: 'Nay.',
  NLE: 'NL', OAX: 'Oax.', PUE: 'Pue.', QUE: 'Qro.', ROO: 'Q. Roo', SLP: 'SLP', SIN: 'Sin.', SON: 'Son.', TAB: 'Tab.',
  TAM: 'Tamps.', TLA: 'Tlax.', VER: 'Ver.', YUC: 'Yuc.', ZAC: 'Zac.',
  // códigos antiguos (FIPS) por si la base los trae
  '01': 'Ags.', '02': 'BC', '03': 'BCS', '04': 'Camp.', '05': 'Chis.', '06': 'Chih.', '07': 'Coah.', '08': 'Col.', '09': 'CDMX',
  '10': 'Dgo.', '11': 'Gto.', '12': 'Gro.', '13': 'Hgo.', '14': 'Jal.', '15': 'Edomex', '16': 'Mich.', '17': 'Mor.', '18': 'Nay.',
  '19': 'NL', '20': 'Oax.', '21': 'Pue.', '22': 'Qro.', '23': 'Q. Roo', '24': 'SLP', '25': 'Sin.', '26': 'Son.', '27': 'Tab.',
  '28': 'Tamps.', '29': 'Tlax.', '30': 'Ver.', '31': 'Yuc.', '32': 'Zac.',
};
const CITY_ES = { 'Mexico City': 'Ciudad de México', 'Ciudad de Mexico': 'Ciudad de México' };

function cleanCity(city) {
  let c = String(city || '').trim();
  if (CITY_ES[c]) return CITY_ES[c];
  c = c.replace(/\s+City$/, ''); // "San Luis Potosí City" -> "San Luis Potosí"
  return c.slice(0, 60);
}
function regionName(country, region) {
  const r = String(region || '').trim().toUpperCase();
  if (!r) return '';
  if (country === 'MX') return MX_STATES[r] || r;
  return r.length <= 3 ? r : r.slice(0, 30);
}
function countryName(code) {
  if (!code) return '';
  try { return new Intl.DisplayNames(['es'], { type: 'region' }).of(code) || code; } catch { return code; }
}
function flagEmoji(code) {
  const c = String(code || '').toUpperCase();
  if (!/^[A-Z]{2}$/.test(c)) return '';
  return String.fromCodePoint(...[...c].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

// { country: 'MX', region: 'NLE', city: 'Monterrey' } o null si no se sabe.
function lookup(ip) {
  const g = db();
  const s = normalizeIp(ip);
  if (!g || !isPublicIp(s)) return null;
  try {
    const r = g.lookup(s);
    if (!r || !r.country) return null;
    return { country: String(r.country).toUpperCase(), region: String(r.region || ''), city: cleanCity(r.city) };
  } catch { return null; }
}

// "Monterrey, NL, México" / "México" / ''
function placeText({ city, region, country } = {}, { short = false } = {}) {
  const cc = String(country || '').toUpperCase();
  const reg = regionName(cc, region);
  const parts = [cleanCity(city), reg, short ? '' : countryName(cc)].filter(Boolean);
  // evita repetir "Ciudad de México, CDMX"
  if (parts[0] && parts[1] && parts[0].toLowerCase() === parts[1].toLowerCase()) parts.splice(1, 1);
  return parts.join(', ');
}

module.exports = { lookup, placeText, flagEmoji, countryName, regionName, cleanCity, normalizeIp, isPublicIp, available: () => !!db() };
