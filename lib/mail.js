'use strict';
// Envío de correo: Resend por HTTPS si hay RESEND_API_KEY; si no, el cliente SMTP de siempre.
const { sendMail: sendSmtp } = require('./smtp');

function envValue(name) {
  const v = String(process.env[name] || '').trim();
  return v && !v.includes('${{') ? v : '';
}

function resendConfigured() { return !!envValue('RESEND_API_KEY'); }

function smtpConfigured() {
  const h = process.env.SMTP_HOST || '';
  return !!h && !h.includes('${{');
}

function mailConfigured() { return resendConfigured() || smtpConfigured(); }

function redactSecrets(text) {
  let s = String(text || '');
  for (const name of ['RESEND_API_KEY', 'SMTP_PASS']) {
    const secret = process.env[name];
    if (secret) s = s.split(secret).join('[redacted]');
  }
  return s.slice(0, 300);
}

function resendFrom() {
  return envValue('RESEND_FROM') || envValue('SMTP_FROM');
}

async function sendResend(msg) {
  const apiKey = envValue('RESEND_API_KEY');
  const from = resendFrom();
  if (!from) throw new Error('Falta RESEND_FROM o SMTP_FROM');
  const base = (envValue('RESEND_API_BASE') || 'https://api.resend.com').replace(/\/+$/, '');
  const r = await fetch(base + '/emails', {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + apiKey,
      'Content-Type': 'application/json',
      'User-Agent': 'generador-qr/1.0',
    },
    body: JSON.stringify({
      from,
      to: [msg.to],
      subject: msg.subject,
      text: msg.text,
    }),
    signal: AbortSignal.timeout(20000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const detail = (j && (j.message || (j.error && j.error.message) || j.name)) || ('HTTP ' + r.status);
    throw new Error('Resend: ' + redactSecrets(detail));
  }
  return true;
}

async function sendMail(msg) {
  if (resendConfigured()) return sendResend(msg);
  return sendSmtp(
    {
      host: process.env.SMTP_HOST,
      port: process.env.SMTP_PORT,
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
      from: process.env.SMTP_FROM,
    },
    msg,
  );
}

module.exports = { sendMail, mailConfigured, resendConfigured, smtpConfigured, redactSecrets };
