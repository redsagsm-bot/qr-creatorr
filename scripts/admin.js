'use strict';
// Utilidades de administración (ejecutar en el servidor o con el volumen montado).
//   node scripts/admin.js grant-pro correo@ejemplo.mx      -> da Pro manual
//   node scripts/admin.js revoke-pro correo@ejemplo.mx     -> quita Pro manual
//   node scripts/admin.js delete-user correo@ejemplo.mx    -> borra la cuenta y todos sus QR y escaneos
//   node scripts/admin.js list                             -> lista cuentas (sin contraseñas)
//   node scripts/admin.js stripe-info                      -> ids de producto/precios/webhook/portal guardados
const { openDb, getSetting } = require('../lib/db');
const auth = require('../lib/auth');

const [cmd, arg] = process.argv.slice(2);
const db = openDb();
const email = String(arg || '').trim().toLowerCase();

if (cmd === 'grant-pro' || cmd === 'revoke-pro') {
  const r = db.prepare('UPDATE users SET manual_pro = ? WHERE email = ?').run(cmd === 'grant-pro' ? 1 : 0, email);
  console.log(r.changes ? `OK: ${cmd} ${email}` : 'No existe ese correo');
} else if (cmd === 'delete-user') {
  const r = db.prepare('DELETE FROM users WHERE email = ?').run(email);
  console.log(r.changes ? `OK: cuenta eliminada ${email}` : 'No existe ese correo');
} else if (cmd === 'list') {
  for (const u of db.prepare('SELECT id, email, sub_status, sub_interval, manual_pro, stripe_customer_id FROM users ORDER BY id').all()) {
    console.log([u.id, u.email, 'pro=' + auth.isPro(u), 'sub=' + u.sub_status, u.sub_interval || '-', 'manual=' + u.manual_pro, u.stripe_customer_id || '-'].join('\t'));
  }
} else if (cmd === 'stripe-info') {
  for (const k of ['stripe_price_monthly', 'stripe_price_annual', 'stripe_portal_config']) console.log(k + '=' + (getSetting(db, k) || '-'));
  console.log('stripe_webhook_secret=' + (getSetting(db, 'stripe_webhook_secret') ? '(guardado)' : '-'));
} else {
  console.log('Uso: node scripts/admin.js grant-pro|revoke-pro|delete-user <correo> | list | stripe-info');
}
