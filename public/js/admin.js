'use strict';
(function () {
  const C = window.QRCommon;
  const $ = (s) => document.querySelector(s);
  let pendingDelete = null;

  function el(tag, attrs = {}, ...children) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of children) if (c) e.append(c);
    return e;
  }
  const fmtDay = (ms) => (ms ? new Date(ms).toLocaleDateString('es-MX', { year: 'numeric', month: 'short', day: 'numeric' }) : '—');
  const fmtDayTime = (ms) => (ms ? new Date(ms).toLocaleString('es-MX', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
  const STATUS = { active: 'Activa', trialing: 'Prueba', past_due: 'Pago pendiente', canceled: 'Cancelada', unpaid: 'Sin pagar', incomplete: 'Incompleta', incomplete_expired: 'Vencida', paused: 'Pausada', none: '—' };
  const money = (n) => '$' + Number(n).toLocaleString('es-MX', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

  function pill(text, kind) { return el('span', { class: 'status-pill ' + kind, text }); }

  async function loadSummary() {
    const r = await C.api('GET', '/api/admin/summary');
    if (!r.ok) return;
    const d = r.data;
    $('#c-users').textContent = d.totalUsers;
    $('#c-pro').textContent = d.proUsers;
    $('#c-pro-split').textContent = `${d.proMonthly} mensual · ${d.proQuarterly || 0} trimestral · ${d.proAnnual} anual` + (d.proManualOnly ? ` · ${d.proManualOnly} cortesía` : '');
    $('#c-week').textContent = d.newThisWeek;
    $('#c-month').textContent = d.newThisMonth;
    $('#c-mrr').textContent = money(d.mrrMxn);
    $('#c-qr').textContent = d.totalQr;
    $('#c-qr-split').textContent = `${d.dynamicQr} dinámicos`;
    $('#c-scans').textContent = d.totalScans;
  }

  async function loadUsers() {
    const q = $('#user-search').value.trim();
    const r = await C.api('GET', '/api/admin/users' + (q ? '?q=' + encodeURIComponent(q) : ''));
    if (!r.ok) return;
    const body = $('#users-body');
    body.replaceChildren();
    const users = r.data.users || [];
    $('#users-empty').hidden = users.length > 0;
    for (const u of users) {
      const plan = u.pro ? pill(u.manualPro && !['active', 'trialing'].includes(u.subStatus) ? 'Pro (cortesía)' : 'Pro', 'on') : pill('Gratis', 'off');
      const actions = el('td', { class: 'actions' });
      if (!u.manualPro) {
        const b = el('button', { type: 'button', class: 'btn sm pro', text: 'Dar Pro' });
        b.addEventListener('click', () => setPro(u, true));
        actions.append(b);
      } else {
        const b = el('button', { type: 'button', class: 'btn sm', text: 'Quitar Pro manual' });
        b.addEventListener('click', () => setPro(u, false));
        actions.append(b);
      }
      if (u.stripeUrl) actions.append(el('a', { class: 'btn sm', href: u.stripeUrl, target: '_blank', rel: 'noopener', text: 'Ver en Stripe' }));
      if (!u.isAdmin) {
        const del = el('button', { type: 'button', class: 'btn sm danger', text: 'Eliminar' });
        del.addEventListener('click', () => openDelete(u));
        actions.append(del);
      }
      const subText = (STATUS[u.subStatus] || u.subStatus) + (u.cancelAtPeriodEnd ? ' (se cancela)' : '');
      body.append(el('tr', {},
        el('td', { text: u.email + (u.isAdmin ? ' (admin)' : '') }),
        el('td', { text: fmtDay(u.createdAt) }),
        el('td', {}, plan),
        el('td', { text: subText + (u.interval ? ' · ' + (u.interval === 'year' ? 'anual' : u.interval === 'quarter' ? 'trimestral' : 'mensual') : '') }),
        el('td', { text: u.periodEnd ? fmtDay(u.periodEnd * 1000) : '—' }),
        el('td', { text: String(u.qrCount) }),
        el('td', { text: String(u.scanCount) }),
        el('td', { text: (u.pro || u.isAdmin || u.freeLimit === null) ? u.freeUsed + ' (sin límite)' : u.freeUsed + ' / ' + u.freeLimit }),
        el('td', { text: fmtDayTime(u.lastLoginAt) }),
        actions));
    }
  }

  async function setPro(u, manual) {
    const r = await C.api('POST', '/api/admin/users/' + u.id + '/pro', { manual });
    if (!r.ok) { C.showNotice($('#page-msg'), r.data.error || 'No se pudo cambiar.'); return; }
    C.showNotice($('#page-msg'), manual ? `Pro manual activado para ${u.email}.` : `Pro manual quitado a ${u.email}.`, 'ok');
    loadUsers(); loadSummary();
  }

  const dlg = $('#confirm-dialog');
  function openDelete(u) {
    pendingDelete = u;
    const active = u.subStatus && ['active', 'trialing', 'past_due', 'unpaid'].includes(u.subStatus);
    $('#confirm-text').textContent = `Se eliminará ${u.email} junto con sus ${u.qrCount} códigos QR y sus estadísticas.` + (active ? ' Primero se cancelará su suscripción activa en Stripe.' : '');
    $('#confirm-email').value = '';
    C.showNotice($('#confirm-msg'), '');
    dlg.showModal();
  }
  $('#confirm-delete').addEventListener('click', async () => {
    if (!pendingDelete) return;
    const r = await C.api('DELETE', '/api/admin/users/' + pendingDelete.id, { confirm_email: $('#confirm-email').value });
    if (!r.ok) { C.showNotice($('#confirm-msg'), r.data.error || 'No se pudo eliminar.'); return; }
    dlg.close();
    C.showNotice($('#page-msg'), `Usuario ${pendingDelete.email} eliminado.` + (r.data.canceledSubscription ? ' Su suscripción en Stripe fue cancelada.' : ''), 'ok');
    pendingDelete = null;
    loadUsers(); loadSummary(); loadPayments();
  });

  async function loadPayments() {
    const r = await C.api('GET', '/api/admin/payments');
    if (!r.ok) return;
    const body = $('#pay-body');
    body.replaceChildren();
    const items = r.data.items || [];
    $('#pay-empty').hidden = items.length > 0;
    $('#pay-source').textContent = r.data.source === 'stripe' ? 'Fuente: Stripe + base de datos' : 'Fuente: base de datos';
    const PS = { paid: ['Pagado', 'on'], failed: ['Fallido', 'warn'], open: ['Pendiente', 'warn'], void: ['Anulado', 'off'], uncollectible: ['Incobrable', 'warn'] };
    for (const p of items) {
      const st = PS[p.status] || [p.status, 'off'];
      body.append(el('tr', {},
        el('td', { text: fmtDayTime(p.createdAt) }),
        el('td', { text: p.email || '—' }),
        el('td', { text: money(p.amount) + ' ' + p.currency }),
        el('td', { text: p.interval === 'year' ? 'Anual' : p.interval === 'quarter' ? 'Trimestral' : p.interval === 'month' ? 'Mensual' : '—' }),
        el('td', {}, pill(st[0], st[1])),
        el('td', {}, p.stripeUrl ? el('a', { href: p.stripeUrl, target: '_blank', rel: 'noopener', text: 'Ver cliente' }) : '—')));
    }
  }

  async function loadLinks() {
    const q = $('#link-search').value.trim();
    const r = await C.api('GET', '/api/admin/links' + (q ? '?q=' + encodeURIComponent(q) : ''));
    if (!r.ok) return;
    const body = $('#links-body');
    body.replaceChildren();
    const items = r.data.links || [];
    $('#links-empty').hidden = items.length > 0;
    for (const l of items) {
      const toggle = el('button', { type: 'button', class: 'btn sm' + (l.disabled ? '' : ' danger'), text: l.disabled ? 'Reactivar' : 'Desactivar' });
      toggle.addEventListener('click', async () => {
        let reason = '';
        if (!l.disabled) { reason = prompt('Motivo (opcional, solo lo ves tú):', 'Posible phishing o abuso') ; if (reason === null) return; }
        const rr = await C.api('POST', '/api/admin/links/' + l.id, { disabled: !l.disabled, reason });
        if (!rr.ok) { C.showNotice($('#page-msg'), rr.data.error || 'No se pudo cambiar.'); return; }
        loadLinks();
      });
      const del = el('button', { type: 'button', class: 'btn sm ghost', text: 'Borrar' });
      del.addEventListener('click', async () => {
        if (!confirm('¿Borrar el enlace ' + l.code + '? No se puede deshacer.')) return;
        const rr = await C.api('DELETE', '/api/admin/links/' + l.id);
        if (rr.ok) loadLinks();
      });
      body.append(el('tr', {},
        el('td', {}, el('a', { href: l.shortUrl, target: '_blank', rel: 'noopener', text: '/r/' + l.code })),
        el('td', { text: l.destination.slice(0, 70) + (l.destination.length > 70 ? '…' : ''), title: l.destination }),
        el('td', { text: l.owner }),
        el('td', { text: String(l.clicks) }),
        el('td', { text: fmtDay(l.createdAt) }),
        el('td', {}, l.disabled ? pill('Desactivado', 'warn') : pill('Activo', 'on')),
        el('td', {}, toggle, ' ', del)));
    }
  }
  let tl = null;
  $('#link-search').addEventListener('input', () => { clearTimeout(tl); tl = setTimeout(loadLinks, 250); });

  let t = null;
  $('#user-search').addEventListener('input', () => { clearTimeout(t); t = setTimeout(loadUsers, 250); });
  $('#refresh').addEventListener('click', () => { loadSummary(); loadUsers(); loadPayments(); loadLinks(); });

  (async () => {
    const user = await C.me();
    if (!user) { location.href = '/login?next=/admin'; return; }
    $('#who').textContent = 'Sesión: ' + user.email;
    loadSummary(); loadUsers(); loadPayments(); loadLinks();
  })();
})();
