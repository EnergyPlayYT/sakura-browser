// Zwei-Faktor-Codes (TOTP, RFC 6238) wie Google Authenticator: aus einem geheimen Schlüssel alle 30 Sekunden ein neuer Code.
// Der Schlüssel liegt verschlüsselt im Passwortmanager und reist nur im Ende-zu-Ende-verschlüsselten Sync.
const crypto = require('crypto');
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32(s) {
  const clean = String(s || '').toUpperCase().replace(/[\s=-]/g, '');
  if (!clean || /[^A-Z2-7]/.test(clean)) return null;
  let bits = '', out = [];
  for (const ch of clean) bits += B32.indexOf(ch).toString(2).padStart(5, '0');
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return out.length >= 10 ? Buffer.from(out) : null; // mindestens 80 Bit
}

/** Schlüssel oder otpauth://-Adresse (aus dem QR-Code) lesen → Einstellung oder null */
function parse(text) {
  text = String(text || '').trim();
  if (/^otpauth:\/\/totp\//i.test(text)) {
    let u; try { u = new URL(text); } catch { return null; }
    const secret = (u.searchParams.get('secret') || '').toUpperCase().replace(/[\s=]/g, '');
    if (!base32(secret)) return null;
    const algo = (u.searchParams.get('algorithm') || 'SHA1').toUpperCase();
    const digits = Number(u.searchParams.get('digits') || 6), period = Number(u.searchParams.get('period') || 30);
    const label = decodeURIComponent(u.pathname.replace(/^\/+/, '')).slice(0, 120);
    return { secret, algo: ['SHA1', 'SHA256', 'SHA512'].includes(algo) ? algo : 'SHA1', digits: [6, 7, 8].includes(digits) ? digits : 6,
      period: period >= 10 && period <= 120 ? period : 30, issuer: (u.searchParams.get('issuer') || '').slice(0, 80), label };
  }
  const secret = text.toUpperCase().replace(/[\s=-]/g, '');
  return base32(secret) ? { secret, algo: 'SHA1', digits: 6, period: 30, issuer: '', label: '' } : null;
}

/** Gespeicherte Form (kurz, wird im Passwortmanager abgelegt) */
function store(cfg) {
  if (!cfg) return '';
  if (cfg.algo === 'SHA1' && cfg.digits === 6 && cfg.period === 30) return cfg.secret;
  return `otpauth://totp/Sakura?secret=${cfg.secret}&algorithm=${cfg.algo}&digits=${cfg.digits}&period=${cfg.period}`;
}

/** Aktueller Code und wie viele Sekunden er noch gilt */
function code(stored, now = Date.now()) {
  const cfg = parse(stored);
  if (!cfg) return null;
  const key = base32(cfg.secret);
  const counter = Math.floor(now / 1000 / cfg.period);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 2 ** 32), 0); msg.writeUInt32BE(counter >>> 0, 4);
  const h = crypto.createHmac(cfg.algo.toLowerCase(), key).update(msg).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 10 ** cfg.digits;
  return { code: String(n).padStart(cfg.digits, '0'), left: cfg.period - Math.floor(now / 1000) % cfg.period, period: cfg.period };
}

module.exports = { parse, store, code, base32 };
