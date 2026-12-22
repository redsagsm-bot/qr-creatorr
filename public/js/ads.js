'use strict';
// Google AdSense en la web. En el modo app de Android (TWA) no se cargan anuncios: los anuncios automáticos
// podrían mostrar contenido que lleve a pagar fuera de la app, y Google Play no lo permite.
// El modo app lo detecta /js/appmode.js (window.QR_APP_MODE), que se carga antes en el <head>.
// La verificación del sitio en AdSense no depende de este script: está el <meta name="google-adsense-account">
// en el <head> y /ads.txt.
(function () {
  var appMode = window.QR_APP_MODE || document.documentElement.classList.contains('app-mode');
  if (appMode) {
    // Por si hubiera bloques <ins class="adsbygoogle">: se quitan en modo app.
    var remove = function () {
      var units = document.querySelectorAll('ins.adsbygoogle, .ad-slot');
      for (var i = 0; i < units.length; i++) units[i].parentNode.removeChild(units[i]);
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', remove); else remove();
    return;
  }
  if (document.querySelector('script[src*="adsbygoogle.js"]')) return;
  var s = document.createElement('script');
  s.async = true;
  s.src = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-9999537323613489';
  s.crossOrigin = 'anonymous';
  document.head.appendChild(s);
})();
