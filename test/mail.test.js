'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { listen, Client, tmpDir } = require('./helpers');

function fakeResend() {
  const calls = [];
  let status = 200;
  let response = { id: 'email_test_1' };
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      calls.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body,
      });
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(response));
    });
  });
  return {
    srv,
    calls,
    setResponse(nextStatus, nextBody) { status = nextStatus; response = nextBody; },
  };
}

function withEnv(vars, fn) {
  const old = {};
  for (const k of Object.keys(vars)) {
    old[k] = process.env[k];
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  const restore = () => {
    for (const k of Object.keys(old)) {
      if (old[k] === undefined) delete process.env[k];
      else process.env[k] = old[k];
    }
  };
  try {
    const out = fn();
    if (out && typeof out.then === 'function') return out.finally(restore);
    restore();
    return out;
  } catch (e) {
    restore();
    throw e;
  }
}

async function waitFor(fn, ms = 2000) {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error('tiempo de espera agotado');
}

const RESET_SUBJECT = 'Restablece tu contraseña de Generador QR';
const RESET_TEXT_START = 'Hola:\n\nRecibimos una solicitud para restablecer tu contraseña en Generador QR.\n\nAbre este enlace (válido por 1 hora):\n';

test('mailConfigured: Resend o SMTP; plantillas de Railway no cuentan', () => {
  const mail = require('../lib/mail');
  withEnv({ RESEND_API_KEY: undefined, SMTP_HOST: undefined }, () => {
    assert.equal(mail.mailConfigured(), false);
  });
  withEnv({ RESEND_API_KEY: undefined, SMTP_HOST: 'smtp.example.com' }, () => {
    assert.equal(mail.mailConfigured(), true);
    assert.equal(mail.resendConfigured(), false);
  });
  withEnv({ RESEND_API_KEY: 're_test_falso', SMTP_HOST: undefined }, () => {
    assert.equal(mail.mailConfigured(), true);
    assert.equal(mail.resendConfigured(), true);
  });
  withEnv({ RESEND_API_KEY: '${{secret}}', SMTP_HOST: '${{SMTP_HOST}}' }, () => {
    assert.equal(mail.mailConfigured(), false);
  });
});

test('Resend: POST HTTPS con fetch, mismo contenido, RESEND_FROM o SMTP_FROM', async () => {
  const fake = fakeResend();
  const base = await listen(fake.srv);
  const mail = require('../lib/mail');
  const msg = { to: 'ana@example.com', subject: RESET_SUBJECT, text: RESET_TEXT_START + 'https://www.qr-generador.com/restablecer?token=abc\n\nSi no fuiste tú, ignora este correo.\n' };
  try {
    await withEnv({
      RESEND_API_KEY: 're_test_falso',
      RESEND_API_BASE: base,
      RESEND_FROM: 'Generador QR <noreply@qr-generador.com>',
      SMTP_FROM: 'otro@example.com',
      SMTP_HOST: 'smtp.example.com',
    }, () => mail.sendMail(msg));
    assert.equal(fake.calls.length, 1);
    const call = fake.calls[0];
    assert.equal(call.method, 'POST');
    assert.equal(call.url, '/emails');
    assert.equal(call.headers.authorization, 'Bearer re_test_falso');
    assert.equal(call.headers['user-agent'], 'generador-qr/1.0');
    assert.match(call.headers['content-type'], /application\/json/);
    const payload = JSON.parse(call.body);
    assert.equal(payload.from, 'Generador QR <noreply@qr-generador.com>');
    assert.deepEqual(payload.to, ['ana@example.com']);
    assert.equal(payload.subject, RESET_SUBJECT);
    assert.equal(payload.text, msg.text);
    assert.equal(payload.html, undefined);

    fake.calls.length = 0;
    await withEnv({
      RESEND_API_KEY: 're_test_falso',
      RESEND_API_BASE: base,
      RESEND_FROM: undefined,
      SMTP_FROM: 'Generador QR <smtp@example.com>',
    }, () => mail.sendMail(msg));
    assert.equal(JSON.parse(fake.calls[0].body).from, 'Generador QR <smtp@example.com>');
  } finally {
    fake.srv.close();
  }
});

test('Resend: error HTTP se registra sin secretos', async () => {
  const fake = fakeResend();
  fake.setResponse(403, { statusCode: 403, name: 'validation_error', message: 'The domain is not verified' });
  const base = await listen(fake.srv);
  const mail = require('../lib/mail');
  try {
    await withEnv({
      RESEND_API_KEY: 're_test_secreto_xyz',
      RESEND_API_BASE: base,
      RESEND_FROM: 'noreply@qr-generador.com',
    }, async () => {
      await assert.rejects(
        () => mail.sendMail({ to: 'ana@example.com', subject: 'x', text: 'y' }),
        (e) => {
          assert.match(e.message, /Resend: The domain is not verified/);
          assert.ok(!e.message.includes('re_test_secreto_xyz'));
          return true;
        },
      );
      assert.equal(mail.redactSecrets('clave re_test_secreto_xyz filtrada'), 'clave [redacted] filtrada');
    });
  } finally {
    fake.srv.close();
  }
});

test('sin RESEND_API_KEY se usa SMTP, no Resend', async () => {
  const fake = fakeResend();
  const base = await listen(fake.srv);
  const mail = require('../lib/mail');
  try {
    await withEnv({
      RESEND_API_KEY: undefined,
      RESEND_API_BASE: base,
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1',
      SMTP_FROM: 'noreply@example.com',
    }, async () => {
      await assert.rejects(() => mail.sendMail({ to: 'ana@example.com', subject: 'x', text: 'y' }));
    });
    assert.equal(fake.calls.length, 0);
  } finally {
    fake.srv.close();
  }
});

test('recuperación por Resend: disponible sin SMTP y envía el mismo correo', async () => {
  const fake = fakeResend();
  const resendBase = await listen(fake.srv);
  process.env.DATA_DIR = tmpDir();
  process.env.REGISTER_RATE_LIMIT = '1000';
  delete process.env.SMTP_HOST;
  process.env.RESEND_API_KEY = 're_test_falso';
  process.env.RESEND_API_BASE = resendBase;
  process.env.RESEND_FROM = 'Generador QR <noreply@qr-generador.com>';
  const app = require('../server.js');
  const base = await listen(app.server);
  const logs = [];
  const origErr = console.error;
  console.error = (...args) => { logs.push(args.map(String).join(' ')); };
  try {
    const c = new Client(base);
    const cfg = await c.getConfig();
    assert.equal(cfg.resetAvailable, true);
    await c.req('POST', '/api/auth/registro', { email: 'reset@example.com', password: 'contrasena123' });

    const missing = await c.req('POST', '/api/auth/recuperar', { email: 'nadie@example.com' });
    assert.equal(missing.status, 200);
    assert.equal(fake.calls.length, 0);

    const r = await c.req('POST', '/api/auth/recuperar', { email: 'reset@example.com' });
    assert.equal(r.status, 200);
    assert.match(r.data.message, /Si existe una cuenta/);
    await waitFor(() => fake.calls.length === 1);
    const payload = JSON.parse(fake.calls[0].body);
    assert.equal(payload.from, 'Generador QR <noreply@qr-generador.com>');
    assert.deepEqual(payload.to, ['reset@example.com']);
    assert.equal(payload.subject, RESET_SUBJECT);
    assert.ok(payload.text.startsWith(RESET_TEXT_START));
    assert.match(payload.text, /\/restablecer\?token=/);
    assert.match(payload.text, /Si no fuiste tú, ignora este correo/);

    fake.setResponse(401, { statusCode: 401, message: 'API key is invalid' });
    const fail = await c.req('POST', '/api/auth/recuperar', { email: 'reset@example.com' });
    assert.equal(fail.status, 200);
    assert.match(fail.data.message, /Si existe una cuenta/);
    await waitFor(() => logs.some((l) => l.includes('[mail] no se pudo enviar el correo de recuperación de contraseña')));
    const joined = logs.join('\n');
    assert.match(joined, /Resend: API key is invalid/);
    assert.ok(!joined.includes('re_test_falso'));
  } finally {
    console.error = origErr;
    app.server.close();
    fake.srv.close();
  }
});
