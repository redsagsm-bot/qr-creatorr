'use strict';
// Cliente mínimo de Stripe (suscripciones vía Checkout, portal de clientes, webhooks). Sin dependencias.
const crypto = require('node:crypto');

function flatten(obj, prefix = '', out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === 'object' ? flatten(x, `${key}[${i}]`, out) : out.push([`${key}[${i}]`, String(x)])));
    else if (typeof v === 'object') flatten(v, key, out);
    else out.push([key, typeof v === 'boolean' ? String(v) : String(v)]);
  }
  return out;
}

function createStripeClient({ secretKey, baseUrl = 'https://api.stripe.com' }) {
  async function call(method, p, body, headers = {}) {
    const r = await fetch(baseUrl + p, {
      method,
      headers: { Authorization: 'Bearer ' + secretKey, 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
      body: body ? new URLSearchParams(flatten(body)).toString() : undefined,
      signal: AbortSignal.timeout(30000),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error('Stripe: ' + ((j.error && j.error.message) || 'error ' + r.status));
      err.status = r.status;
      err.code = j.error && j.error.code;
      throw err;
    }
    return j;
  }
  const enc = encodeURIComponent;
  return {
    call,
    get: (p) => call('GET', p),
    post: (p, body, headers) => call('POST', p, body || {}, headers),
    createCheckoutSession: (params) => call('POST', '/v1/checkout/sessions', params),
    retrieveCheckoutSession: (id) => call('GET', '/v1/checkout/sessions/' + enc(id)),
    retrieveSubscription: (id) => call('GET', '/v1/subscriptions/' + enc(id)),
    createPortalSession: (params) => call('POST', '/v1/billing_portal/sessions', params),
  };
}

// Verifica la cabecera Stripe-Signature (esquema v1, HMAC-SHA256 de `${t}.${payload}`).
function verifyWebhook(rawBody, header, secret, toleranceSec = 300) {
  const parts = String(header || '').split(',').map((s) => s.trim().split('='));
  const t = (parts.find((p) => p[0] === 't') || [])[1];
  const sigs = parts.filter((p) => p[0] === 'v1').map((p) => p[1]);
  if (!t || !sigs.length || !secret) return false;
  if (!/^\d+$/.test(t)) return false;
  if (Math.abs(Date.now() / 1000 - Number(t)) > toleranceSec) return false;
  const payload = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody);
  const exp = crypto.createHmac('sha256', secret).update(`${t}.${payload}`).digest();
  return sigs.some((s) => {
    if (!/^[0-9a-f]+$/i.test(s) || s.length !== exp.length * 2) return false;
    return crypto.timingSafeEqual(Buffer.from(s, 'hex'), exp);
  });
}

function keyLooksValid(k) { return /^(sk|rk)_(live|test)_/.test(String(k || '')); }
function keyMode(k) { const m = /^(?:sk|rk)_(live|test)_/.exec(String(k || '')); return m ? m[1] : null; }

module.exports = { createStripeClient, verifyWebhook, keyLooksValid, keyMode, flatten };
