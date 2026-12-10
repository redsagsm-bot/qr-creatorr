'use strict';
// Modo app (Android, Trusted Web Activity). La app abre /?app=android; también se detecta por
// document.referrer "android-app://". Google Play no permite cobrar suscripciones digitales con un
// procesador externo dentro de la app, así que en este modo se ocultan precios, planes y botones de pago.
//
// El indicador se guarda en sessionStorage (solo esa pestaña de la app) y NO en cookie ni localStorage:
// la app comparte cookies y almacenamiento con Chrome del teléfono, y un indicador persistente
// escondería los precios también al visitar el sitio en el navegador normal.
// Se carga sin "defer" en el <head> para poner la clase antes de pintar y evitar parpadeos.
(function () {
  var KEY = 'qr_app_mode';
  var on = false;
  try {
    var q = new URLSearchParams(location.search);
    var fromApp = q.get('app') === 'android' || String(document.referrer || '').indexOf('android-app://') === 0;
    if (q.get('app') === 'web') sessionStorage.removeItem(KEY);
    else if (fromApp) sessionStorage.setItem(KEY, '1');
    on = sessionStorage.getItem(KEY) === '1';
    if (q.has('app') && window.history && history.replaceState) {
      q.delete('app');
      var qs = q.toString();
      history.replaceState(history.state, '', location.pathname + (qs ? '?' + qs : '') + location.hash);
    }
  } catch (e) { on = false; }
  window.QR_APP_MODE = on;
  if (!on) return;
  document.documentElement.classList.add('app-mode');
  if (/^\/precios(\/|$)/.test(location.pathname)) { location.replace('/'); return; }
  // Quita los enlaces a /precios (y el separador " · " que los acompaña en el pie de página).
  function clean() {
    var links = document.querySelectorAll('a[href^="/precios"], a[href*="next=/precios"], a[href*="next=%2Fprecios"]');
    for (var i = 0; i < links.length; i++) {
      var a = links[i];
      var n = a.nextSibling;
      if (n && n.nodeType === 3 && /^\s*·\s*$/.test(n.nodeValue)) n.parentNode.removeChild(n);
      else { var p = a.previousSibling; if (p && p.nodeType === 3 && /^\s*·\s*$/.test(p.nodeValue)) p.parentNode.removeChild(p); }
      a.parentNode.removeChild(a);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', clean); else clean();
})();
