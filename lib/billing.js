'use strict';
// Configuración de Stripe Billing para "Generador QR Pro".
// Al arrancar (si hay STRIPE_SECRET_KEY) busca o crea el producto, los 2 precios MXN recurrentes,
// el webhook de ESTE servicio y una configuración del portal de clientes. Todo queda marcado con
// metadata app=generador-qr para no mezclarse con los productos de la tienda eSIMGO.
const { getSetting, setSetting, appSecret } = require('./db');
const { createStripeClient, keyLooksValid, keyMode } = require('./stripe');

const APP = 'generador-qr';
const PRODUCT_NAME = 'Generador QR Pro';
const LOOKUP = { month: 'generador_qr_pro_mensual_mxn', year: 'generador_qr_pro_anual_mxn' };
const WEBHOOK_EVENTS = ['checkout.session.completed', 'customer.subscription.created', 'customer.subscription.updated', 'customer.subscription.deleted', 'invoice.payment_failed', 'invoice.paid'];

function envInt(name, def) { const n = Number(process.env[name]); return Number.isInteger(n) && n > 0 ? n : def; }

function pricesFromEnvOrDb(db) {
  const monthly = process.env.STRIPE_PRICE_PRO_MONTHLY || getSetting(db, 'stripe_price_monthly');
  const annual = process.env.STRIPE_PRICE_PRO_ANNUAL || getSetting(db, 'stripe_price_annual');
  return { month: monthly || null, year: annual || null };
}

function amounts() {
  return { month: envInt('PRO_MONTHLY_CENTAVOS', 9900), year: envInt('PRO_ANNUAL_CENTAVOS', 99000) };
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

async function ensurePrice(stripe, product, interval, unitAmount) {
  const list = await stripe.get('/v1/prices?active=true&limit=20&lookup_keys[]=' + encodeURIComponent(LOOKUP[interval]));
  const existing = (list.data || [])[0];
  if (existing) return existing;
  return stripe.post('/v1/prices', {
    product: product.id,
    currency: 'mxn',
    unit_amount: unitAmount,
    recurring: { interval },
    lookup_key: LOOKUP[interval],
    nickname: interval === 'month' ? 'Generador QR Pro mensual (MXN)' : 'Generador QR Pro anual (MXN)',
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

async function ensurePortal(stripe, product, prices) {
  const list = await stripe.get('/v1/billing_portal/configurations?limit=100&active=true');
  const mine = (list.data || []).find((c) => c.metadata && c.metadata.app === APP);
  if (mine) return { id: mine.id, created: false };
  // Configuración propia (no la predeterminada de la cuenta) con solo nuestro producto.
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
        products: [{ product: product.id, prices: [prices.month, prices.year].filter(Boolean) }],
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
    for (const interval of ['month', 'year']) {
      const envName = interval === 'month' ? 'STRIPE_PRICE_PRO_MONTHLY' : 'STRIPE_PRICE_PRO_ANNUAL';
      if (process.env[envName]) continue;
      try {
        const pr = await ensurePrice(stripe, product, interval, amt[interval]);
        setSetting(db, interval === 'month' ? 'stripe_price_monthly' : 'stripe_price_annual', pr.id);
      } catch (e) { info.errors.push(`precio ${interval}: ` + e.message); }
    }
  }
  info.prices = pricesFromEnvOrDb(db);
  const base = publicUrl();
  if (base && process.env.STRIPE_AUTO_WEBHOOK !== '0') {
    try { info.webhook = await ensureWebhook(stripe, db, base + '/api/stripe/webhook'); } catch (e) { info.errors.push('webhook: ' + e.message); }
  }
  if (product && process.env.STRIPE_AUTO_PORTAL !== '0') {
    try {
      info.portal = await ensurePortal(stripe, product, info.prices);
      if (info.portal && info.portal.id) setSetting(db, 'stripe_portal_config', info.portal.id);
    } catch (e) { info.errors.push('portal: ' + e.message); }
  }
  log(`[stripe] modo=${info.mode} producto=${info.product} mensual=${info.prices.month} anual=${info.prices.year} webhook=${info.webhook ? info.webhook.id : '-'} portal=${info.portal ? info.portal.id : '-'}${info.errors.length ? ' errores=' + info.errors.join(' | ') : ''}`);
  return info;
}

function webhookSecret(db) {
  return process.env.STRIPE_WEBHOOK_SECRET || getSetting(db, 'stripe_webhook_secret') || null;
}

module.exports = { setupBilling, webhookSecret, pricesFromEnvOrDb, amounts, publicUrl, APP, PRODUCT_NAME, LOOKUP, WEBHOOK_EVENTS };
