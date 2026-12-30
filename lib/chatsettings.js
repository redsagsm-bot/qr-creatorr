'use strict';
// Ajustes del chat de Smart Chat (pestaña "Ajustes"): perfil del agente (nombre y foto), estado en línea,
// mensaje de bienvenida, respuestas rápidas y sonido. Se guardan en la tabla settings (volumen persistente).
const DEFAULT_NAME = 'Generador QR';
const DEFAULT_WELCOME = '¡Hola! ¿En qué te ayudo?';
const MAX_AVATAR = 200 * 1024;
const MAX_QUICK = 30;
const MAX_QUICK_LEN = 500;

const clean = (s, max) => String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);

function imageType(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

function create(db, getSetting, setSetting) {
  const g = (k) => getSetting(db, 'chatset_' + k);
  const s = (k, v) => setSetting(db, 'chatset_' + k, v);
  const name = () => g('name') || DEFAULT_NAME;
  const online = () => g('online') !== '0';
  const welcome = () => g('welcome') || DEFAULT_WELCOME;
  const sound = () => g('sound') !== '0';
  const showBots = () => g('show_bots') === '1';
  function quickReplies() {
    try { const a = JSON.parse(g('quick') || '[]'); return Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []; } catch { return []; }
  }
  function avatar() {
    const v = g('avatar');
    if (!v) return null;
    const i = v.indexOf(';');
    const type = v.slice(0, i), buf = Buffer.from(v.slice(i + 1), 'base64');
    return imageType(buf) ? { type, buf, version: g('avatar_v') || '1' } : null;
  }
  const avatarUrl = () => (avatar() ? '/chat/avatar?v=' + encodeURIComponent(g('avatar_v') || '1') : '');
  // Datos públicos que usa el widget de los visitantes.
  const publicInfo = () => ({ online: online(), adminOnline: online(), agentName: name(), agentAvatar: avatarUrl(), welcome: welcome() });
  const adminInfo = () => Object.assign(publicInfo(), { sound: sound(), showBots: showBots(), quickReplies: quickReplies(), hasAvatar: !!avatar(), defaultName: DEFAULT_NAME, defaultWelcome: DEFAULT_WELCOME });

  // Devuelve '' si todo bien, o el mensaje de error.
  function update(b) {
    if (b.name !== undefined) {
      const n = clean(b.name, 40).replace(/\s+/g, ' ');
      if (!n) return 'Escribe un nombre.';
      s('name', n);
    }
    if (b.online !== undefined) s('online', b.online ? '1' : '0');
    if (b.sound !== undefined) s('sound', b.sound ? '1' : '0');
    if (b.showBots !== undefined) s('show_bots', b.showBots ? '1' : '0');
    if (b.welcome !== undefined) {
      const w = String(b.welcome == null ? '' : b.welcome).replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 300);
      s('welcome', w);
    }
    if (b.quickReplies !== undefined) {
      if (!Array.isArray(b.quickReplies)) return 'Respuestas rápidas inválidas.';
      const arr = b.quickReplies.map((x) => String(x == null ? '' : x).replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, MAX_QUICK_LEN)).filter(Boolean);
      if (arr.length > MAX_QUICK) return 'Máximo ' + MAX_QUICK + ' respuestas rápidas.';
      s('quick', JSON.stringify(arr));
    }
    if (b.avatar !== undefined) {
      if (b.avatar === null || b.avatar === '') { s('avatar', ''); s('avatar_v', String(Date.now())); return ''; }
      const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.avatar));
      if (!m) return 'La foto debe ser PNG, JPG o WebP.';
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > MAX_AVATAR) return 'La foto es demasiado grande.';
      if (imageType(buf) !== m[1]) return 'El archivo no es una imagen válida.';
      s('avatar', m[1] + ';' + buf.toString('base64'));
      s('avatar_v', String(Date.now()));
    }
    return '';
  }
  return { name, online, welcome, sound, showBots, quickReplies, avatar, avatarUrl, publicInfo, adminInfo, update };
}

module.exports = { create, imageType, DEFAULT_NAME, DEFAULT_WELCOME, MAX_AVATAR };
