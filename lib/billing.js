'use strict';
// Configuración de Stripe Billing para "Generador QR Pro".
// Al arrancar (si hay STRIPE_SECRET_KEY) busca o crea el producto, los 3 precios MXN recurrentes (mensual, trimestral, anual),
// el webhook de ESTE servicio y una configuración del portal de clientes. Todo queda marcado con
// metadata app=generador-qr para no mezclarse con los productos de la tienda eSIMGO.
const { getSetting, setSetting, appSecret } = require('./db');
const { createStripeClient, keyLooksValid, keyMode } = require('./stripe');

const APP = 'generador-qr';
const PRODUCT_NAME = 'Generador QR Pro';
const LOOKUP = { month: 'generador_qr_pro_mensual_mxn', quarter: 'generador_qr_pro_trimestral_mxn', year: 'generador_qr_pro_anual_mxn' };
// Cada plan: intervalo de Stripe, cuántos intervalos por cobro y nombres de variables.
const PLANS = {
  month: { interval: 'month', count: 1, months: 1, env: 'STRIPE_PRICE_PRO_MONTHLY', setting: 'stripe_price_monthly', nickname: 'Generador QR Pro mensual (MXN)' },
  quarter: { interval: 'month', count: 3, months: 3, env: 'STRIPE_PRICE_PRO_QUARTERLY', setting: 'stripe_price_quarterly', nickname: 'Generador QR Pro trimestral (MXN)' },
  year: { interval: 'year', count: 1, months: 12, env: 'STRIPE_PRICE_PRO_ANNUAL', setting: 'stripe_price_annual', nickname: 'Generador QR Pro anual (MXN)' },
};
const PLAN_KEYS = ['month', 'quarter', 'year'];

// Plan (month | quarter | year) a partir del recurring de un precio de Stripe.
function planFromRecurring(r) {
  if (!r) return null;
  const n = Number(r.interval_count || 1);
  if (r.interval === 'year') return n === 1 ? 'year' : null;
  if (r.interval === 'month') {
    if (n === 1) return 'month';
    if (n === 3) return 'quarter';
    if (n === 12) return 'year';
  }
  return null;
}
const WEBHOOK_EVENTS = ['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted', 'invoice.payment_failed', 'invoice.paid'];

function envInt(name, def) { const n = Number(process.env[name]); return Number.isInteger(n) && n > 0 ? n : def; }

function pricesFromEnvOrDb(db) {
  const out = {};
  for (const k of PLAN_KEYS) out[k] = process.env[PLANS[k].env] || getSetting(db, PLANS[k].setting) || null;
  return out;
}

function amounts() {
  return { month: envInt('PRO_MONTHLY_CENTAVOS', 14900), quarter: envInt('PRO_QUARTERLY_CENTAVOS', 34900), year: envInt('PRO_ANNUAL_CENTAVOS', 99000) };
}

function priceMatches(p, plan, unitAmount) {
  const spec = PLANS[plan];
  const r = (p && p.recurring) || {};
  return !!p && p.active !== false && p.currency === 'mxn' && p.unit_amount === unitAmount && r.interval === spec.interval && Number(r.interval_count || 1) === spec.count;
}

async function ensureProduct(stripe) {
  // Listamos productos (la búsqueda de Stripe puede tardar en indexar y duplicaría el producto).
  let all = [];
  let starting = '';
  for (let i = 0; i < 10; i++) {
    const page = await stripe.get('/v1/products?active=true&limit=100' + (starting ? '&starting_after=' + encodeURIComponent(starting) : ''));
    all = all.concat(page.data || []);
    if (!page.has_more || !(page.data || []).length) break;
    starting = page.data[page.data.length - 1].id;
  }
  const p = all.find((x) => x.metadata && x.metadata.app === APP) || all.find((x) => x.name === PRODUCT_NAME);
  if (p) return p;
  return stripe.post('/v1/products', {
    name: PRODUCT_NAME,
    description: 'Suscripción Pro del generador de códigos QR: códigos QR dinámicos, estadísticas de escaneos, panel para guardar y organizar tus QR y sin anuncios.',
    metadata: { app: APP },
  });
}

// Busca el precio del plan por lookup key y comprueba monto e intervalo. Si la clave apunta a un precio viejo
// (los precios de Stripe no se pueden editar), crea uno nuevo y le pasa la lookup key (transfer_lookup_key).
// No archiva el precio viejo: eso se hace a mano tras revisar que ninguna suscripción lo use.
async function ensurePrice(stripe, product, plan, unitAmount) {
  const spec = PLANS[plan];
  const list = await stripe.get('/v1/prices?limit=20&lookup_keys[]=' + encodeURIComponent(LOOKUP[plan]));
  const existing = (list.data || [])[0];
  if (existing && priceMatches(existing, plan, unitAmount)) return existing;
  // ¿Ya existe un precio correcto sin la lookup key (creado a mano)? Lo reutilizamos.
  const all = await stripe.get('/v1/prices?active=true&limit=100&product=' + encodeURIComponent(product.id));
  const match = (all.data || []).find((p) => priceMatches(p, plan, unitAmount) && p.metadata && p.metadata.app === APP);
  if (match) {
    return stripe.post('/v1/prices/' + encodeURIComponent(match.id), { lookup_key: LOOKUP[plan], transfer_lookup_key: true });
  }
  return stripe.post('/v1/prices', {
    product: product.id,
    currency: 'mxn',
    unit_amount: unitAmount,
    recurring: { interval: spec.interval, interval_count: spec.count },
    lookup_key: LOOKUP[plan],
    transfer_lookup_key: true,
    nickname: spec.nickname,
    metadata: { app: APP },
  });
}

async function ensureWebhook(stripe, db, url) {
  const list = await stripe.get('/v1/webhook_endpoints?limit=100');
  const existing = (list.data || []).find((w) => w.url === url && w.status !== 'disabled');
  if (existing) {
    // No borramos ni modificamos webhooks de otros servicios. Si falta algún evento nuestro, lo agregamos.
    const missing = WEBHOOK_EVENTS.filter((e) => !(existing.enabled_events || []).includes(e) && !(existing.enabled_events || []).includes('*'));
    if (missing.length) await stripe.post('/v1/webhook_endpoints/' + encodeURIComponent(existing.id), { enabled_events: [...existing.enabled_events, ...missing] });
    return { id: existing.id, created: false };
  }
  const created = await stripe.post('/v1/webhook_endpoints', {
    url,
    enabled_events: WEBHOOK_EVENTS,
    description: 'Generador QR Pro (generador-qr): suscripciones. No modificar desde la tienda.',
    metadata: { app: APP },
  });
  if (created.secret) setSetting(db, 'stripe_webhook_secret', created.secret);
  return { id: created.id, created: true };
}

function portalProducts(product, prices) {
  return [{ product: product.id, prices: PLAN_KEYS.map((k) => prices[k]).filter(Boolean) }];
}

// Configuración propia del portal (no la predeterminada de otras apps). Si ya existe, la actualiza
// para que se pueda cambiar entre los 3 planes vigentes.
async function ensurePortal(stripe, product, prices) {
  const list = await stripe.get('/v1/billing_portal/configurations?limit=100&active=true&expand[]=data.features.subscription_update.products');
  const mine = (list.data || []).find((c) => c.metadata && c.metadata.app === APP);
  if (mine) {
    const su = (mine.features && mine.features.subscription_update) || {};
    const current = ((su.products || []).find((p) => p.product === product.id) || {}).prices || [];
    const want = PLAN_KEYS.map((k) => prices[k]).filter(Boolean);
    const same = su.enabled && want.length === current.length && want.every((p) => current.includes(p));
    if (same || !want.length) return { id: mine.id, created: false, updated: false };
    await stripe.post('/v1/billing_portal/configurations/' + encodeURIComponent(mine.id), {
      features: {
        subscription_update: {
          enabled: true,
          default_allowed_updates: ['price'],
          proration_behavior: 'create_prorations',
          products: portalProducts(product, prices),
        },
      },
    });
    return { id: mine.id, created: false, updated: true };
  }
  const created = await stripe.post('/v1/billing_portal/configurations', {
    business_profile: { headline: 'Administra tu suscripción de Generador QR Pro' },
    features: {
      subscription_cancel: { enabled: true, mode: 'at_period_end' },
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
      subscription_update: {
        enabled: true,
        default_allowed_updates: ['price'],
        proration_behavior: 'create_prorations',
        products: portalProducts(product, prices),
      },
    },
    metadata: { app: APP },
  });
  return { id: created.id, created: true };
}

function publicUrl() {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL.replace(/\/+$/, '');
  if (process.env.RAILWAY_PUBLIC_DOMAIN) return 'https://' + process.env.RAILWAY_PUBLIC_DOMAIN;
  return null;
}

// URL base del webhook de Stripe. Fija en el dominio railway.app salvo STRIPE_WEBHOOK_BASE. NO depende de PUBLIC_URL: el endpoint existente
// (we_1UkJE3CpPMN7pAwQy0vESGgj) vive en el dominio railway.app y debe seguir ahí aunque el sitio
// público cambie a www.qr-generador.com. Si dependiera de PUBLIC_URL, al cambiarlo la app crearía
// otro webhook y guardaría un whsec nuevo encima del actual.
const DEFAULT_WEBHOOK_BASE = 'https://generador-qr-production.up.railway.app';
function webhookBaseUrl() {
  const custom = String(process.env.STRIPE_WEBHOOK_BASE || '').trim().replace(/\/+$/, '');
  if (custom) return /^https?:\/\//.test(custom) ? custom : 'https://' + custom;
  // RAILWAY_PUBLIC_DOMAIN ya NO se usa: cuando se agregó el dominio propio pasó a ser qr-generador.com,
  // y eso creó el webhook duplicado we_1Ul22j en el dominio raíz (que IONOS redirige con 302).
  return DEFAULT_WEBHOOK_BASE;
}

async function setupBilling(db, log = console.log) {
  const key = process.env.STRIPE_SECRET_KEY;
  const info = { configured: false, mode: null, product: null, prices: pricesFromEnvOrDb(db), webhook: null, portal: null, errors: [] };
  if (!keyLooksValid(key)) {
    if (key) info.errors.push('STRIPE_SECRET_KEY no parece una clave de Stripe (¿referencia sin resolver?)');
    return info;
  }
  info.configured = true;
  info.mode = keyMode(key);
  const stripe = createStripeClient({ secretKey: key, baseUrl: process.env.STRIPE_API_BASE || undefined });
  let product = null;
  try {
    product = await ensureProduct(stripe);
    info.product = product.id;
  } catch (e) { info.errors.push('producto: ' + e.message); }
  if (product) {
    const amt = amounts();
    for (const plan of PLAN_KEYS) {
      if (process.env[PLANS[plan].env]) continue;
      try {
        const pr = await ensurePrice(stripe, product, plan, amt[plan]);
        setSetting(db, PLANS[plan].setting, pr.id);
      } catch (e) { info.errors.push(`precio ${plan}: ` + e.message); }
    }
  }
  info.prices = pricesFromEnvOrDb(db);
  const base = webhookBaseUrl();
  if (base && process.env.STRIPE_AUTO_WEBHOOK !== '0') {
    try { info.webhook = await ensureWebhook(stripe, db, base + '/api/stripe/webhook'); } catch (e) { info.errors.push('webhook: ' + e.message); }
  }
  if (product && process.env.STRIPE_AUTO_PORTAL !== '0') {
    try {
      info.portal = await ensurePortal(stripe, product, info.prices);
      if (info.portal && info.portal.id) setSetting(db, 'stripe_portal_config', info.portal.id);
    } catch (e) { info.errors.push('portal: ' + e.message); }
  }
  log(`[stripe] modo=${info.mode} producto=${info.product} mensual=${info.prices.month} trimestral=${info.prices.quarter} anual=${info.prices.year} webhook=${info.webhook ? info.webhook.id : '-'} portal=${info.portal ? info.portal.id : '-'}${info.errors.length ? ' errores=' + info.errors.join(' | ') : ''}`);
  return info;
}

function webhookSecret(db) {
  return process.env.STRIPE_WEBHOOK_SECRET || getSetting(db, 'stripe_webhook_secret') || null;
}

module.exports = { setupBilling, webhookBaseUrl, webhookSecret, pricesFromEnvOrDb, amounts, publicUrl, planFromRecurring, priceMatches, APP, PRODUCT_NAME, LOOKUP, PLANS, PLAN_KEYS, WEBHOOK_EVENTS };
