'use strict';
(function () {
  const C = window.QRCommon;
  const $ = (s) => document.querySelector(s);
  let interval = 'month';
  let prices = { monthly: 99, annual: 990 };

  function render() {
    $('#bill-month').setAttribute('aria-pressed', String(interval === 'month'));
    $('#bill-year').setAttribute('aria-pressed', String(interval === 'year'));
    if (interval === 'month') {
      $('#pro-price').textContent = C.fmtMoney(prices.monthly);
      $('#pro-per').textContent = 'por mes';
    } else {
      $('#pro-price').textContent = C.fmtMoney(prices.annual);
      const monthlyEq = prices.annual / 12;
      const saved = prices.monthly * 12 - prices.annual;
      $('#pro-per').textContent = 'por año (equivale a ' + C.fmtMoney(Math.round(monthlyEq)) + ' al mes)' + (saved > 0 ? '. Ahorras ' + C.fmtMoney(saved) + ' al año' : '');
    }
    const savedMonths = prices.monthly > 0 ? Math.round((prices.monthly * 12 - prices.annual) / prices.monthly) : 0;
    const pill = $('#save-pill');
    if (savedMonths >= 1) { pill.textContent = 'Ahorra ' + savedMonths + (savedMonths === 1 ? ' mes' : ' meses'); pill.hidden = false; }
    else pill.hidden = true;
  }
  $('#bill-month').addEventListener('click', () => { interval = 'month'; render(); });
  $('#bill-year').addEventListener('click', () => { interval = 'year'; render(); });

  $('#buy-pro').addEventListener('click', async () => {
    const btn = $('#buy-pro');
    const err = $('#buy-error');
    C.showNotice(err, '');
    btn.disabled = true;
    const user = await C.me();
    if (!user) { location.href = '/registro?plan=' + interval; return; }
    if (user.pro) { location.href = '/cuenta'; return; }
    const r = await C.api('POST', '/api/billing/checkout', { interval });
    if (r.ok && r.data.url) { location.href = r.data.url; return; }
    btn.disabled = false;
    C.showNotice(err, r.data.error || 'No pudimos abrir el pago. Inténtalo de nuevo.');
  });

  (async () => {
    const cfg = await C.config();
    if (cfg.monthly) prices.monthly = cfg.monthly;
    if (cfg.annual) prices.annual = cfg.annual;
    if (new URLSearchParams(location.search).get('plan') === 'year') interval = 'year';
    render();
    const user = await C.me();
    if (user && user.pro) { $('#buy-pro').textContent = 'Ya tienes Pro: ver mi cuenta'; }
    if (new URLSearchParams(location.search).get('continuar') === '1') {
      const user = await C.me();
      if (user && !user.pro) $('#buy-pro').click();
    }
    if (new URLSearchParams(location.search).get('pago') === 'cancelado') C.showNotice($('#buy-error'), 'Cancelaste el pago. No se hizo ningún cargo.', 'info');
  })();
})();
