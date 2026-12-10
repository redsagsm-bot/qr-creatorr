'use strict';
(function () {
  const C = window.QRCommon;
  const $ = (s) => document.querySelector(s);
  const STATUS = {
    active: ['Activa', 'on'], trialing: ['Periodo de prueba', 'on'], past_due: ['Pago pendiente', 'warn'],
    canceled: ['Cancelada', 'off'], unpaid: ['Sin pagar', 'warn'], incomplete: ['Incompleta', 'warn'],
    incomplete_expired: ['Vencida', 'off'], paused: ['Pausada', 'warn'], none: ['Sin suscripción', 'off'],
  };

  function render(user) {
    $('#a-email').textContent = user.email;
    const plan = $('#a-plan');
    plan.replaceChildren();
    const pill = document.createElement('span');
    pill.className = 'status-pill ' + (user.pro ? 'on' : 'off');
    pill.textContent = user.pro ? 'Pro' : 'Gratis';
    plan.append(pill);
    const s = user.subscription || {};
    const st = STATUS[s.status] || [s.status, 'off'];
    const sp = document.createElement('span');
    sp.className = 'status-pill ' + st[1];
    sp.textContent = window.QR_APP_MODE ? (user.pro ? 'Pro' : 'Gratis') : (s.manual && s.status === 'none' ? 'Pro (cortesía)' : st[0]);
    if (s.cancelAtPeriodEnd && !window.QR_APP_MODE) sp.textContent += ' · se cancela al final del periodo';
    $('#a-status').replaceChildren(sp);
    $('#a-interval').textContent = s.interval === 'year' ? 'Anual' : s.interval === 'quarter' ? 'Trimestral' : s.interval === 'month' ? 'Mensual' : '—';
    $('#a-renew-label').textContent = s.cancelAtPeriodEnd ? 'Termina el' : 'Próxima renovación';
    $('#a-renew').textContent = C.fmtDate(s.periodEnd);
    $('#a-upgrade').hidden = user.pro;
    $('#a-portal').hidden = !user.hasCustomer;
  }

  $('#a-portal').addEventListener('click', async () => {
    const r = await C.api('POST', '/api/billing/portal', {});
    if (r.ok && r.data.url) { location.href = r.data.url; return; }
    C.showNotice($('#a-msg'), r.data.error || 'No pudimos abrir el portal.');
  });
  $('#logout').addEventListener('click', async () => { await C.api('POST', '/api/auth/logout', {}); location.href = '/'; });

  $('#form-pass').addEventListener('submit', async (e) => {
    e.preventDefault();
    const r = await C.api('POST', '/api/auth/cambiar-contrasena', { actual: $('#p-actual').value, nueva: $('#p-nueva').value });
    C.showNotice($('#p-msg'), r.ok ? 'Contraseña actualizada.' : (r.data.error || 'No se pudo cambiar.'), r.ok ? 'ok' : 'err');
    if (r.ok) { $('#p-actual').value = ''; $('#p-nueva').value = ''; }
  });

  (async () => {
    let user = await C.me();
    if (!user) { location.href = '/login?next=/cuenta'; return; }
    const params = new URLSearchParams(location.search);
    if (params.get('pago') === 'ok') {
      C.showNotice($('#pay-msg'), '¡Gracias! Estamos confirmando tu pago…', 'info');
      const r = await C.api('POST', '/api/billing/sync', { session_id: params.get('session_id') || '' });
      if (r.ok && r.data.user) user = r.data.user;
      C.showNotice($('#pay-msg'), user.pro ? '¡Listo! Tu plan Pro está activo.' : 'Recibimos tu pago. Si tu plan no aparece como Pro en unos minutos, recarga esta página.', 'ok');
      history.replaceState(null, '', '/cuenta');
    }
    render(user);
  })();
})();
