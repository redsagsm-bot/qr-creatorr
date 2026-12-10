'use strict';
(function () {
  const C = window.QRCommon;
  const $ = (s) => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const plan = params.get('plan');
  const next = params.get('next');

  function safeNext(v) { return v && /^\/[a-z-]*$/.test(v) ? v : null; }
  function afterAuth(user) {
    // En la app Android no se muestran precios: después de entrar se va al generador o al panel.
    if (window.QR_APP_MODE) { const n = safeNext(next); return n && !/^\/precios/.test(n) ? n : (user && user.pro ? '/panel' : '/'); }
    if (['month', 'quarter', 'year'].includes(plan)) return '/precios?plan=' + plan + '&continuar=1';
    if (safeNext(next)) return safeNext(next);
    return user && user.pro ? '/panel' : '/panel';
  }
  const qs = plan ? '?plan=' + encodeURIComponent(plan) : '';
  if ($('#to-login')) $('#to-login').href = '/login' + qs;
  if ($('#to-registro')) $('#to-registro').href = '/registro' + qs;

  const reg = $('#form-registro');
  if (reg) reg.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = reg.querySelector('button');
    btn.disabled = true;
    const r = await C.api('POST', '/api/auth/registro', { email: $('#email').value, password: $('#password').value });
    if (r.ok) { location.href = afterAuth(r.data.user); return; }
    btn.disabled = false;
    C.showNotice($('#msg'), r.data.error || 'No se pudo crear la cuenta.');
  });

  const login = $('#form-login');
  if (login) login.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = login.querySelector('button');
    btn.disabled = true;
    const r = await C.api('POST', '/api/auth/login', { email: $('#email').value, password: $('#password').value });
    if (r.ok) { location.href = afterAuth(r.data.user); return; }
    btn.disabled = false;
    C.showNotice($('#msg'), r.data.error || 'No se pudo iniciar sesión.');
  });

  const rec = $('#form-recuperar');
  if (rec) rec.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await C.api('POST', '/api/auth/recuperar', { email: $('#email').value });
    C.showNotice($('#msg'), r.data.message || r.data.error || 'Listo.', r.ok ? 'ok' : 'err');
  });

  const res = $('#form-restablecer');
  if (res) res.addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await C.api('POST', '/api/auth/restablecer', { token: params.get('token') || '', password: $('#password').value });
    if (r.ok) { C.showNotice($('#msg'), 'Tu contraseña se actualizó. Ya puedes iniciar sesión.', 'ok'); res.hidden = true; return; }
    C.showNotice($('#msg'), r.data.error || 'No se pudo cambiar la contraseña.');
  });

  (async () => {
    const cfg = await C.config();
    if ($('#forgot-wrap')) $('#forgot-wrap').hidden = !cfg.resetAvailable;
    if (rec && !cfg.resetAvailable) {
      rec.hidden = true;
      C.showNotice($('#msg'), 'La recuperación de contraseña no está disponible por ahora. Si no puedes entrar, escríbenos.', 'info');
    }
    if (reg || login) {
      const user = await C.me();
      if (user) location.href = afterAuth(user);
    }
  })();
})();
