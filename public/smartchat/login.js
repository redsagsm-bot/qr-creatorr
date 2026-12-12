'use strict';
(function () {
  const $ = (s) => document.querySelector(s);
  async function csrf() { return (await (await fetch('/api/config', { credentials: 'same-origin' })).json()).csrf; }
  const msg = (t) => { $('#msg').textContent = t || ''; $('#msg').hidden = !t; };
  async function me() { try { return (await (await fetch('/api/me', { credentials: 'same-origin' })).json()).user || null; } catch (e) { return null; } }

  (async () => {
    const u = await me();
    if (u && u.admin) { location.replace('/smartchat/'); return; }
    if (u && !u.admin) { $('#denied').hidden = false; }
  })();

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    msg('');
    const email = $('#email').value.trim(), password = $('#password').value;
    if (!email || !password) { msg('Escribe tu correo y contraseña.'); return; }
    $('#go').disabled = true;
    try {
      const r = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': await csrf() }, body: JSON.stringify({ email, password }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { msg(j.error || 'No se pudo iniciar sesión.'); return; }
      const u = await me();
      if (u && u.admin) location.replace('/smartchat/');
      else { $('#denied').hidden = false; }
    } catch (err) { msg('Sin conexión. Inténtalo de nuevo.'); }
    finally { $('#go').disabled = false; }
  });
  $('#logout').addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin', headers: { 'X-CSRF-Token': await csrf() } });
    location.replace('/smartchat/login');
  });
})();
