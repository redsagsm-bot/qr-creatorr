'use strict';
// Formulario de contacto: arma un mensaje y lo abre en WhatsApp o en el correo de soporte de eSIMGO.MX.
(function () {
  var WA = '523314143995';
  var MAIL = 'ventas@esimgo.mx';
  var form = document.getElementById('contact-form');
  if (!form) return;
  var notice = document.getElementById('contact-msg');

  function val(id) {
    var el = document.getElementById(id);
    return el ? String(el.value || '').trim() : '';
  }
  function show(msg, kind) {
    if (!notice) return;
    notice.textContent = msg || '';
    notice.className = 'notice ' + (kind || 'err');
    notice.hidden = !msg;
  }
  function bodyText() {
    var name = val('c-name');
    var email = val('c-email');
    var topic = val('c-topic');
    var message = val('c-message');
    return 'Hola, soy ' + name + '.\nCorreo: ' + email + '\nTema: ' + topic + '\n\n' + message;
  }
  function valid() {
    var name = val('c-name');
    var email = val('c-email');
    var message = val('c-message');
    if (name.length < 2) { show('Escribe tu nombre.'); return false; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { show('Revisa tu correo: parece que no es válido.'); return false; }
    if (message.length < 10) { show('Escribe un mensaje un poco más largo para poder ayudarte.'); return false; }
    show('');
    return true;
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    if (!valid()) return;
    var url = 'https://wa.me/' + WA + '?text=' + encodeURIComponent(bodyText());
    window.open(url, '_blank', 'noopener');
    show('Se abrió WhatsApp con tu mensaje. Si no se abre, usa el correo o el chat del sitio.', 'ok');
  });

  var mailBtn = document.getElementById('contact-mail');
  if (mailBtn) {
    mailBtn.addEventListener('click', function () {
      if (!valid()) return;
      var subject = encodeURIComponent('Contacto Generador QR: ' + (val('c-topic') || 'consulta'));
      window.location.href = 'mailto:' + MAIL + '?subject=' + subject + '&body=' + encodeURIComponent(bodyText());
      show('Se abrió tu programa de correo. Si no ocurre, escribe a ' + MAIL + '.', 'ok');
    });
  }
})();
