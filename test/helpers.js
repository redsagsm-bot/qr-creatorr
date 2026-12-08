'use strict';
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Servidor falso de Stripe para pruebas.
function fakeStripe() {
  const calls = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, body });
      const send = (obj) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.url === '/v1/checkout/sessions' && req.method === 'POST') return send({ id: 'cs_test_123', url: 'https://checkout.stripe.com/c/pay/cs_test_123' });
      if (req.url.startsWith('/v1/checkout/sessions/') && req.method === 'GET') return send({ id: 'cs_test_123', mode: 'subscription', client_reference_id: srv.userId || '1', customer: 'cus_test1', subscription: 'sub_test1' });
      if (req.url.startsWith('/v1/subscriptions/')) return send({ id: 'sub_test1', status: 'active', customer: 'cus_test1', cancel_at_period_end: false, current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400, items: { data: [{ price: { id: 'price_month', recurring: { interval: 'month' } } }] } });
      if (req.url.startsWith('/v1/subscriptions/') && req.method === 'DELETE') return send({ id: req.url.split('/').pop(), status: 'canceled' });
      if (req.url.startsWith('/v1/invoices')) return send({ data: [] });
      if (req.url === '/v1/billing_portal/sessions') return send({ url: 'https://billing.stripe.com/p/session/test' });
      send({});
    });
  });
  return { srv, calls };
}

// Servidor falso de geolocalización.
function fakeGeo() {
  return http.createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ success: true, country: 'Mexico', city: 'Guadalajara' }));
  });
}

function listen(srv) { return new Promise((r) => srv.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + srv.address().port))); }

class Client {
  constructor(base) { this.base = base; this.cookies = {}; this.csrf = null; }
  storeCookies(r) {
    for (const c of r.headers.getSetCookie ? r.headers.getSetCookie() : []) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      const k = pair.slice(0, i).trim();
      const v = decodeURIComponent(pair.slice(i + 1).trim());
      if (/max-age=0/i.test(c)) delete this.cookies[k]; else this.cookies[k] = v;
    }
  }
  cookieHeader() { return Object.entries(this.cookies).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('; '); }
  async getConfig() {
    const r = await this.req('GET', '/api/config');
    this.csrf = r.data.csrf;
    return r.data;
  }
  async req(method, p, body, extra = {}) {
    const headers = Object.assign({}, extra.headers || {});
    const ck = this.cookieHeader();
    if (ck) headers.cookie = ck;
    if (method !== 'GET' && this.csrf && !extra.noCsrf && !headers['x-csrf-token']) headers['x-csrf-token'] = this.csrf;
    if (body !== undefined && !extra.raw) headers['content-type'] = 'application/json';
    const r = await fetch(this.base + p, { method, headers, body: body === undefined ? undefined : extra.raw ? body : JSON.stringify(body), redirect: 'manual' });
    this.storeCookies(r);
    const text = await r.text();
    let data = null;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: r.status, data, headers: r.headers };
  }
}

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'qr-test-')); }

module.exports = { fakeStripe, fakeGeo, listen, Client, tmpDir };
