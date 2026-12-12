'use strict';
// Notificaciones push del administrador (visitas y chat). Registra /admin-sw.js (alcance /admin) y la suscripción push.
(function () {
  const C = window.QRCommon;
  const $ = (s) => document.querySelector(s);
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  let publicKey = '';

  function b64ToBytes(b64) {
    const pad = '='.repeat((4 - (b64.length % 4)) % 4);
    const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  }
  const err = (m) => C.showNotice($('#push-msg'), m, 'err');

  async function registration() {
    return navigator.serviceWorker.register('/admin-sw.js', { scope: '/admin' }).then(() => navigator.serviceWorker.ready);
  }
  async function currentSub() {
    if (!supported) return null;
    const reg = await registration();
    return reg.pushManager.getSubscription();
  }

  async function refresh() {
    const r = await C.api('GET', '/api/admin/push');
    if (!r.ok) return;
    const d = r.data;
    publicKey = d.publicKey;
    $('#push-visits').checked = d.settings.visits;
    $('#push-chat').checked = d.settings.chat;
    $('#push-stats').textContent = `Dispositivos con avisos: ${d.devices} · Visitas hoy: ${d.stats.today} · últimos 7 días: ${d.stats.week}. Máximo una notificación de visitas cada 2 minutos (se agrupan) y una por visitante cada 30 minutos.`;
    const st = $('#push-status');
    let sub = null;
    if (!supported) { st.textContent = 'Este navegador no admite notificaciones push.'; $('#push-enable').disabled = true; return; }
    if (!d.supported) { st.textContent = 'El servidor aún no tiene el módulo de push.'; $('#push-enable').disabled = true; return; }
    try { sub = await currentSub(); } catch (e) { /* sin SW */ }
    const on = !!sub && Notification.permission === 'granted';
    st.textContent = Notification.permission === 'denied' ? 'Bloqueadas en el navegador (actívalas en los ajustes del sitio)' : on ? 'Activadas en este dispositivo' : 'Desactivadas en este dispositivo';
    $('#push-enable').hidden = on;
    $('#push-test').hidden = !d.devices;
    $('#push-disable').hidden = !on;
  }

  async function enable() {
    err('');
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') { err('Necesitas permitir las notificaciones para recibir avisos.'); return refresh(); }
      const reg = await registration();
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) });
      const r = await C.api('POST', '/api/admin/push/subscribe', { subscription: sub.toJSON() });
      if (!r.ok) err(r.data.error || 'No se pudo guardar la suscripción.');
    } catch (e) { err('No se pudo activar: ' + (e && e.message ? e.message : e)); }
    refresh();
  }
  async function disable() {
    err('');
    try {
      const sub = await currentSub();
      if (sub) { await C.api('POST', '/api/admin/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
    } catch (e) { err('No se pudo desactivar.'); }
    refresh();
  }
  async function test() {
    err('');
    $('#push-test').disabled = true;
    const r = await C.api('POST', '/api/admin/push/test');
    $('#push-test').disabled = false;
    if (!r.ok) err(r.data.error || 'No se pudo enviar la prueba.');
    else if (!r.data.sent) err('El servicio push no aceptó el envío. Desactiva y vuelve a activar las notificaciones.');
    else C.showNotice($('#push-msg'), 'Prueba enviada a ' + r.data.sent + ' dispositivo(s)' + (r.data.removed ? ' (se quitaron ' + r.data.removed + ' que ya no existen)' : '') + '.', 'ok');
    refresh();
  }
  async function saveSettings() {
    const r = await C.api('POST', '/api/admin/push/settings', { visits: $('#push-visits').checked, chat: $('#push-chat').checked });
    if (!r.ok) err('No se pudo guardar.');
  }

  $('#push-enable').addEventListener('click', enable);
  $('#push-disable').addEventListener('click', disable);
  $('#push-test').addEventListener('click', test);
  $('#push-visits').addEventListener('change', saveSettings);
  $('#push-chat').addEventListener('change', saveSettings);

  (async () => {
    const user = await C.me();
    if (!user) return;
    if (supported) registration().catch(() => {});
    refresh();
  })();
})();
