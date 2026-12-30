'use strict';
// Clasifica visitas de centros de datos / nubes que suelen rastrear sitios.
// No bloquea el sitio: solo marca el evento para que Smart Chat no lo cuente por defecto.
const fs = require('node:fs');
const path = require('node:path');
const { BlockList, isIP } = require('node:net');
const GEO = require('./geo');

const DATA_PATH = path.join(__dirname, 'datacenter-cidrs.json');

function loadData() {
  const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
  const providers = raw && raw.providers && typeof raw.providers === 'object' ? raw.providers : {};
  const lists = [];
  for (const [name, cidrs] of Object.entries(providers)) {
    if (!Array.isArray(cidrs)) continue;
    const bl = new BlockList();
    for (const cidr of cidrs) {
      const s = String(cidr || '');
      const i = s.indexOf('/');
      if (i < 1) continue;
      const addr = s.slice(0, i);
      const bits = Number(s.slice(i + 1));
      const ver = isIP(addr);
      if (!ver || !Number.isInteger(bits)) continue;
      try { bl.addSubnet(addr, bits, ver === 6 ? 'ipv6' : 'ipv4'); } catch { /* rango inválido */ }
    }
    lists.push({ name, bl });
  }
  return { updated: raw.updated || '', lists, providers };
}

const DATA = loadData();

function datacenterProvider(ip) {
  const s = GEO.normalizeIp(ip);
  const ver = isIP(s);
  if (!ver) return '';
  const type = ver === 6 ? 'ipv6' : 'ipv4';
  for (const { name, bl } of DATA.lists) {
    try { if (bl.check(s, type)) return name; } catch { /* IP no comprobable */ }
  }
  return '';
}

function isDatacenterIp(ip) {
  return !!datacenterProvider(ip);
}

module.exports = {
  datacenterProvider, isDatacenterIp, dataPath: DATA_PATH,
  updated: DATA.updated, providers: () => Object.keys(DATA.providers),
};
