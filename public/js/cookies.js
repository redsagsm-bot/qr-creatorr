'use strict';
// Aviso de cookies: se muestra una vez y la decisión se guarda en localStorage.
(function () {
  var KEY = 'qr_cookie_notice';
  function stored() {
    try { return localStorage.getItem(KEY); } catch (e) { return '1'; }
  }
  function save() {
    try { localStorage.setItem(KEY, '1'); } catch (e) { /* sin almacenamiento: el aviso se oculta igual */ }
  }
  function hide(banner) {
    if (banner && banner.parentNode) banner.parentNode.removeChild(banner);
  }
  function show() {
    if (stored()) return;
    if (document.getElementById('cookie-banner')) return;
    var banner = document.createElement('div');
    banner.id = 'cookie-banner';
    banner.className = 'cookie-banner';
    banner.setAttribute('role', 'dialog');
    banner.setAttribute('aria-live', 'polite');
    banner.setAttribute('aria-label', 'Aviso de cookies');
    banner.innerHTML = '<p>Usamos cookies necesarias. Si hay anuncios, Google puede usar cookies de terceros. <a href="/privacidad">Aviso de privacidad</a>.</p><button type="button" class="btn primary sm" id="cookie-accept">Entendido</button>';
    document.body.appendChild(banner);
    document.body.classList.add('cookie-open');
    var btn = document.getElementById('cookie-accept');
    if (btn) btn.addEventListener('click', function () {
      save();
      document.body.classList.remove('cookie-open');
      hide(banner);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show);
  else show();
})();
