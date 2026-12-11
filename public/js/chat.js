'use strict';
// Chat en vivo de Smartsupp en las páginas públicas.
// No se carga en el modo app de Android (TWA): Google Play exige que la app no muestre nada que lleve a pagar
// fuera de ella, y el chat podría usarse para eso. El modo app lo detecta /js/appmode.js (window.QR_APP_MODE),
// que se carga antes en el <head>. Tampoco se incluye en /admin.
(function () {
  if (window.QR_APP_MODE || document.documentElement.classList.contains('app-mode')) return;
  if (window.smartsupp) return;
  window._smartsupp = window._smartsupp || {};
  window._smartsupp.key = '02203bc2cad705dc383abdfc5c7c7849e0b226c3';
  (function (d) {
    var s, c, o = window.smartsupp = function () { o._.push(arguments); };
    o._ = [];
    s = d.getElementsByTagName('script')[0];
    c = d.createElement('script');
    c.type = 'text/javascript'; c.charset = 'utf-8'; c.async = true;
    c.src = 'https://www.smartsuppchat.com/loader.js?';
    s.parentNode.insertBefore(c, s);
  })(document);
})();
