'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../public/js/payload.js');

test('WiFi: escapa \\ ; , : y comillas en SSID y contraseña', () => {
  const r = P.buildWifi({ ssid: 'Mi;Red,"Casa"', password: 'a:b\\c,d', security: 'WPA' });
  assert.equal(r.ok, true);
  assert.equal(r.payload, 'WIFI:T:WPA;S:Mi\\;Red\\,\\"Casa\\";P:a\\:b\\\\c\\,d;;');
});

test('WiFi: red sin contraseña no incluye P, red oculta incluye H:true', () => {
  assert.equal(P.buildWifi({ ssid: 'Cafe', password: 'x', security: 'nopass' }).payload, 'WIFI:T:nopass;S:Cafe;;');
  assert.equal(P.buildWifi({ ssid: 'Casa', password: 'secreta', security: 'WEP', hidden: true }).payload, 'WIFI:T:WEP;S:Casa;P:secreta;H:true;;');
});

test('WiFi: sin SSID es error', () => {
  assert.equal(P.buildWifi({ ssid: '  ' }).ok, false);
});

test('vCard: escapa ; , \\ y saltos de línea; arma N y FN', () => {
  const r = P.buildVCard({ firstName: 'Ana;María', lastName: 'López, H', org: 'Café\\Bar', phone: '+52 55 1111 2222', email: 'ana@ejemplo.mx', address: 'Calle 1\nCol. Centro' });
  assert.equal(r.ok, true);
  const lines = r.payload.split('\n');
  assert.equal(lines[0], 'BEGIN:VCARD');
  assert.equal(lines[1], 'VERSION:3.0');
  assert.ok(lines.includes('N:López\\, H;Ana\\;María;;;'), r.payload);
  assert.ok(lines.includes('FN:Ana\\;María López\\, H'), r.payload);
  assert.ok(lines.includes('ORG:Café\\\\Bar'), r.payload);
  assert.ok(lines.includes('TEL;TYPE=CELL:+525511112222'), r.payload);
  assert.ok(lines.includes('EMAIL:ana@ejemplo.mx'), r.payload);
  assert.ok(lines.includes('ADR;TYPE=WORK:;;Calle 1\\nCol. Centro;;;;'), r.payload);
  assert.equal(lines[lines.length - 1], 'END:VCARD');
});

test('vCard: sin nombre ni empresa es error', () => {
  assert.equal(P.buildVCard({}).ok, false);
});

test('WhatsApp: 10 dígitos mexicanos reciben 52; mensaje codificado', () => {
  const r = P.buildWhatsApp({ phone: '(55) 1234-5678', message: 'Hola & adiós ¿qué tal? #1 +2' });
  assert.equal(r.ok, true);
  assert.equal(r.addedCountry, true);
  assert.equal(r.payload, 'https://wa.me/525512345678?text=Hola%20%26%20adi%C3%B3s%20%C2%BFqu%C3%A9%20tal%3F%20%231%20%2B2');
});

test('WhatsApp: con +52 no duplica lada; sin mensaje no agrega ?text', () => {
  assert.equal(P.buildWhatsApp({ phone: '+52 33 1234 5678' }).payload, 'https://wa.me/523312345678');
});

test('Correo: codifica asunto y cuerpo', () => {
  const r = P.buildEmail({ to: 'hola@ejemplo.mx', subject: 'Cotización & precios', body: 'Línea 1\nLínea 2' });
  assert.equal(r.payload, 'mailto:hola@ejemplo.mx?subject=Cotizaci%C3%B3n%20%26%20precios&body=L%C3%ADnea%201%0AL%C3%ADnea%202');
  assert.equal(P.buildEmail({ to: 'no-es-correo' }).ok, false);
});

test('SMS y teléfono', () => {
  assert.equal(P.buildSms({ phone: '55 1234 5678', message: 'Hola: ok' }).payload, 'SMSTO:5512345678:Hola: ok');
  assert.equal(P.buildPhone({ phone: '+52 (55) 1234 5678' }).payload, 'tel:+525512345678');
  assert.equal(P.buildPhone({ phone: '123' }).ok, false);
});

test('Ubicación: geo:lat,lng; acepta par pegado y valida rangos', () => {
  assert.equal(P.buildLocation({ lat: '19.4326', lng: '-99.1332' }).payload, 'geo:19.4326,-99.1332');
  assert.equal(P.buildLocation({ lat: '19.4326, -99.1332' }).payload, 'geo:19.4326,-99.1332');
  assert.equal(P.buildLocation({ lat: '120', lng: '0' }).ok, false);
  assert.equal(P.buildLocation({ lat: 'abc', lng: '0' }).ok, false);
});

test('URL/texto: conserva el texto tal cual; vacío es error', () => {
  assert.equal(P.buildUrlText({ text: 'https://www.esimgo.mx' }).payload, 'https://www.esimgo.mx');
  assert.equal(P.build('url', { text: '' }).ok, false);
  assert.equal(P.build('otro', {}).ok, false);
});
