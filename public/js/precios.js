'use strict';
(function () {
  const C = window.QRCommon;
  const $ = (s) => document.querySelector(s);
  let interval = 'month';
  let prices = { month: 149, quarter: 349, year: 990 };
  const MONTHS = { month: 1, quarter: 3, year: 12 };
  const PLAN_NAME = { month: 'Mensual', quarter: 'Trimestral', year: 'Anual' };

  // Dinero en MXN: sin decimales si es entero, con 2 si no ($82.50).
  function money(n) {
    const cents = Math.round(Number(n) * 100);
    return '$' + (cents / 100).toLocaleString('es-MX', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
  }
  function perMonth(plan) { return prices[plan] / MONTHS[plan]; }
  function savingsVsMonthly(plan) { return prices.month * MONTHS[plan] - prices[plan]; }
  function pctOff(plan) { return prices.month > 0 ? Math.round((1 - perMonth(plan) / prices.month) * 100) : 0; }

  function render() {
    for (const p of ['month', 'quarter', 'year']) $('#bill-' + p).setAttribute('aria-pressed', String(interval === p));
    $('#pro-price').textContent = money(prices[interval]);
    const per = $('#pro-per');
    if (interval === 'month') {
      per.textContent = 'por mes';
    } else {
      const period = interval === 'quarter' ? 'por trimestre (3 meses)' : 'por año';
      const saved = savingsVsMonthly(interval);
      const periodWord = interval === 'quarter' ? ' al trimestre' : ' al año';
      per.textContent = period + ' (equivale a ' + money(perMonth(interval)) + ' al mes)' + (saved > 0 ? '. Ahorras ' + money(saved) + periodWord + ' frente al mensual' : '');
    }
    for (const p of ['quarter', 'year']) {
      const pill = $('#save-pill' + (p === 'quarter' ? '-quarter' : ''));
      const pct = pctOff(p);
      if (pct >= 1) { pill.textContent = '-' + pct + '%'; pill.hidden = false; } else pill.hidden = true;
    }
  }
  for (const p of ['month', 'quarter', 'year']) $('#bill-' + p).addEventListener('click', () => { interval = p; render(); });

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
    if (cfg.monthly) prices.month = cfg.monthly;
    if (cfg.quarterly) prices.quarter = cfg.quarterly;
    if (cfg.annual) prices.year = cfg.annual;
    const wanted = new URLSearchParams(location.search).get('plan');
    if (['month', 'quarter', 'year'].includes(wanted)) interval = wanted;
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
