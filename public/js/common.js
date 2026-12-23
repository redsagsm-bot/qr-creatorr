'use strict';
// Utilidades comunes: llamadas a la API con CSRF, sesión en la navegación.
window.QRCommon = (function () {
  let configPromise = null;
  let mePromise = null;

  function config() {
    if (!configPromise) configPromise = fetch('/api/config', { credentials: 'same-origin' }).then((r) => r.json());
    return configPromise;
  }
  function me(force) {
    if (!mePromise || force) mePromise = fetch('/api/me', { credentials: 'same-origin' }).then((r) => r.json()).then((j) => j.user || null);
    return mePromise;
  }
  async function api(method, url, body) {
    const headers = {};
    const opts = { method, credentials: 'same-origin', headers };
    if (method !== 'GET') {
      const cfg = await config();
      headers['X-CSRF-Token'] = cfg.csrf;
      if (body !== undefined) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    }
    const r = await fetch(url, opts);
    let j = {};
    try { j = await r.json(); } catch { /* sin json */ }
    return { ok: r.ok, status: r.status, data: j };
  }

  function showNotice(el, msg, kind) {
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'notice ' + (kind || 'err');
    el.hidden = !msg;
  }

  async function updateNav() {
    const user = await me();
    if (!user) return;
    document.querySelectorAll('[data-nav-auth]').forEach((a) => { a.textContent = 'Mi panel'; a.href = '/panel'; });
    document.querySelectorAll('[data-nav-register]').forEach((a) => { a.textContent = 'Mi cuenta'; a.href = '/cuenta'; });
    if (user.admin) {
      document.querySelectorAll('header nav').forEach((nav) => {
        if (nav.querySelector('a[href="/admin"]')) return;
        const a = document.createElement('a');
        a.href = '/admin'; a.textContent = 'Admin';
        nav.append(a);
      });
    }
  }

  function fmtDate(sec) {
    if (!sec) return '—';
    return new Date(sec * 1000).toLocaleDateString('es-MX', { year: 'numeric', month: 'long', day: 'numeric' });
  }
  function fmtMoney(n) {
    return '$' + Number(n).toLocaleString('es-MX', { maximumFractionDigits: 0 });
  }

  // Pone el límite de códigos gratis (FREE_QR_LIMIT) en los textos marcados con data-free-limit.
  async function fillFreeLimit() {
    const nodes = document.querySelectorAll('[data-free-limit]');
    if (!nodes.length) return;
    try {
      const cfg = await config();
      if (typeof cfg.freeQrLimit === 'number') nodes.forEach((n) => { n.textContent = String(cfg.freeQrLimit); });
    } catch { /* se queda el texto por defecto */ }
  }

  // Pone precios vigentes de /api/config en los textos marcados con data-price-month|quarter|year.
  async function fillPrices() {
    const nodes = document.querySelectorAll('[data-price-month],[data-price-quarter],[data-price-year]');
    if (!nodes.length) return;
    try {
      const cfg = await config();
      const map = { month: cfg.monthly, quarter: cfg.quarterly, year: cfg.annual };
      nodes.forEach((n) => {
        for (const [k, attr] of [['month', 'data-price-month'], ['quarter', 'data-price-quarter'], ['year', 'data-price-year']]) {
          if (n.hasAttribute(attr) && typeof map[k] === 'number') n.textContent = '$' + map[k].toLocaleString('es-MX', { maximumFractionDigits: 2 });
        }
      });
    } catch { /* se queda el texto por defecto */ }
  }

  function setupNav() {
    const toggle = document.getElementById('nav-toggle');
    const nav = document.getElementById('site-nav');
    if (!toggle || !nav) return;
    const close = () => {
      nav.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
    };
    toggle.addEventListener('click', () => {
      const open = !nav.classList.contains('is-open');
      nav.classList.toggle('is-open', open);
      toggle.setAttribute('aria-expanded', String(open));
    });
    nav.querySelectorAll('a').forEach((a) => a.addEventListener('click', close));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
    document.addEventListener('click', (e) => {
      if (!nav.classList.contains('is-open')) return;
      if (nav.contains(e.target) || toggle.contains(e.target)) return;
      close();
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    setupNav();
    const customize = document.querySelector('details.customize');
    if (customize && window.matchMedia('(min-width: 900px)').matches) customize.open = true;
    updateNav();
    fillFreeLimit();
    fillPrices();
    document.querySelectorAll('[data-year]').forEach((e) => { e.textContent = String(new Date().getFullYear()); });
  });

  // Service worker mínimo (solo página sin conexión). No toca la API, Stripe ni /r/.
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
  }

  return { config, me, api, showNotice, fmtDate, fmtMoney };
})();
