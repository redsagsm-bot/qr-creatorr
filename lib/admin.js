'use strict';
// Panel de administración del dueño: resumen, usuarios, acciones y pagos recientes.
const A = require('./auth');
const billing = require('./billing');
const { keyMode } = require('./stripe');
const FREE = require('./free');

function adminEmails() {
  return String(process.env.ADMIN_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
}
function isAdmin(user) {
  return !!user && adminEmails().includes(String(user.email || '').toLowerCase());
}

const ACTIVE = "('active','trialing')";

function summary(db) {
  const now = Date.now();
  const weekAgo = now - 7 * 864e5;
  // Inicio del mes en hora de Ciudad de México (UTC-6)
  const mx = new Date(now - 6 * 3600e3);
  const monthStart = Date.UTC(mx.getUTCFullYear(), mx.getUTCMonth(), 1) + 6 * 3600e3;
  const totalUsers = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  const proRows = db.prepare('SELECT * FROM users').all().filter((u) => A.isPro(u));
  const proMonthly = proRows.filter((u) => u.sub_interval === 'month' && ['active', 'trialing'].includes(u.sub_status)).length;
  const proQuarterly = proRows.filter((u) => u.sub_interval === 'quarter' && ['active', 'trialing'].includes(u.sub_status)).length;
  const proAnnual = proRows.filter((u) => u.sub_interval === 'year' && ['active', 'trialing'].includes(u.sub_status)).length;
  const proManualOnly = proRows.filter((u) => u.manual_pro && !(['active', 'trialing'].includes(u.sub_status))).length;
  const amt = billing.amounts();
  const mrr = (proMonthly * amt.month + proQuarterly * (amt.quarter / 3) + proAnnual * (amt.year / 12)) / 100;
  return {
    totalUsers,
    proUsers: proRows.length,
    proMonthly,
    proQuarterly,
    proAnnual,
    proManualOnly,
    newThisWeek: db.prepare('SELECT COUNT(*) c FROM users WHERE created_at >= ?').get(weekAgo).c,
    newThisMonth: db.prepare('SELECT COUNT(*) c FROM users WHERE created_at >= ?').get(monthStart).c,
    mrrMxn: Math.round(mrr * 100) / 100,
    totalQr: db.prepare('SELECT COUNT(*) c FROM qr_codes').get().c,
    dynamicQr: db.prepare("SELECT COUNT(*) c FROM qr_codes WHERE kind = 'dynamic'").get().c,
    totalScans: db.prepare('SELECT COUNT(*) c FROM scans').get().c,
  };
}

function listUsers(db, q) {
  const like = '%' + String(q || '').trim().toLowerCase().replace(/[%_]/g, '') + '%';
  const rows = db.prepare(`
    SELECT u.*,
      (SELECT COUNT(*) FROM qr_codes q WHERE q.user_id = u.id) AS qr_count,
      (SELECT COUNT(*) FROM scans s JOIN qr_codes q ON q.id = s.qr_id WHERE q.user_id = u.id) AS scan_count,
      (SELECT COUNT(DISTINCT f.fp) FROM free_usage f WHERE f.user_id = u.id) AS free_used
    FROM users u
    WHERE lower(u.email) LIKE ?
    ORDER BY u.created_at DESC
    LIMIT 500`).all(like);
  const mode = keyMode(process.env.STRIPE_SECRET_KEY);
  const dash = 'https://dashboard.stripe.com/' + (mode === 'test' ? 'test/' : '') + 'customers/';
  return rows.map((u) => ({
    id: u.id,
    email: u.email,
    createdAt: u.created_at,
    pro: A.isPro(u),
    manualPro: !!u.manual_pro,
    subStatus: u.sub_status || 'none',
    interval: u.sub_interval || null,
    periodEnd: u.sub_period_end || null,
    cancelAtPeriodEnd: !!u.sub_cancel_at_period_end,
    qrCount: u.qr_count,
    scanCount: u.scan_count,
    freeUsed: u.free_used,
    freeLimit: Number.isFinite(FREE.freeLimit()) ? FREE.freeLimit() : null,
    lastLoginAt: u.last_login_at || null,
    stripeCustomerId: u.stripe_customer_id || null,
    stripeUrl: u.stripe_customer_id ? dash + u.stripe_customer_id : null,
    isAdmin: isAdmin(u),
  }));
}

function recordInvoice(db, inv, status) {
  if (!inv || !inv.id) return;
  const customer = typeof inv.customer === 'string' ? inv.customer : inv.customer && inv.customer.id;
  const user = customer ? db.prepare('SELECT id, email FROM users WHERE stripe_customer_id = ?').get(customer) : null;
  const lines = (inv.lines && inv.lines.data) || [];
  let price = null;
  for (const l of lines) {
    price = l.price || (l.pricing && l.pricing.price_details && { id: l.pricing.price_details.price }) || price;
  }
  const priceId = price && typeof price === 'object' ? price.id : price;
  const interval = price && price.recurring ? billing.planFromRecurring(price.recurring) : null;
  const subId = typeof inv.subscription === 'string' ? inv.subscription : (inv.subscription && inv.subscription.id) || (inv.parent && inv.parent.subscription_details && inv.parent.subscription_details.subscription) || null;
  db.prepare(`INSERT INTO payments (id, user_id, email, customer_id, subscription_id, amount_paid, currency, status, price_id, interval, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET status = excluded.status, amount_paid = excluded.amount_paid, user_id = COALESCE(payments.user_id, excluded.user_id), email = COALESCE(payments.email, excluded.email)`)
    .run(inv.id, user ? user.id : null, (user && user.email) || inv.customer_email || null, customer || null, subId, status === 'paid' ? (inv.amount_paid || 0) : (inv.amount_due || 0), inv.currency || null, status, priceId || null, interval, (inv.created || Math.floor(Date.now() / 1000)) * 1000);
}

async function recentPayments(db, stripe) {
  let source = 'db';
  let stripeError = null;
  if (stripe) {
    try {
      const prices = billing.pricesFromEnvOrDb(db);
      const ours = billing.PLAN_KEYS.map((k) => prices[k]).filter(Boolean);
      const r = await stripe.get('/v1/invoices?limit=50');
      for (const inv of r.data || []) {
        const lines = (inv.lines && inv.lines.data) || [];
        const ids = lines.map((l) => (l.price && l.price.id) || (l.pricing && l.pricing.price_details && l.pricing.price_details.price)).filter(Boolean);
        const appMatch = lines.some((l) => l.price && l.price.metadata && l.price.metadata.app === billing.APP);
        if (ours.length && !ids.some((id) => ours.includes(id)) && !appMatch) continue; // factura de la tienda: ignorar
        if (!['paid', 'open', 'uncollectible', 'void'].includes(inv.status)) continue;
        recordInvoice(db, inv, inv.status === 'paid' ? 'paid' : inv.status === 'open' ? 'failed' : inv.status);
      }
      source = 'stripe';
    } catch (e) { stripeError = e.message; }
  }
  const rows = db.prepare('SELECT p.*, u.email AS user_email FROM payments p LEFT JOIN users u ON u.id = p.user_id ORDER BY p.created_at DESC LIMIT 30').all();
  const mode = keyMode(process.env.STRIPE_SECRET_KEY);
  const dash = 'https://dashboard.stripe.com/' + (mode === 'test' ? 'test/' : '') + 'customers/';
  return {
    source,
    stripeError,
    items: rows.map((p) => ({
      id: p.id,
      email: p.user_email || p.email || null,
      amount: p.amount_paid / 100,
      currency: (p.currency || 'mxn').toUpperCase(),
      status: p.status,
      interval: p.interval,
      createdAt: p.created_at,
      stripeUrl: p.customer_id ? dash + p.customer_id : null,
    })),
  };
}

module.exports = { adminEmails, isAdmin, summary, listUsers, recordInvoice, recentPayments };
