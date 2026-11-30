// Passkeys / Windows Hello: alles, was ohne Windows geprüft werden kann.
// Die Seite schickt nur ihre Wünsche (JSON). Herkunft (origin), rpId-Prüfung und clientDataJSON
// bestimmt allein der Hauptprozess – eine Seite kann sich so nicht als andere Seite ausgeben.
'use strict';
const crypto = require('crypto');

const b64u = buf => Buffer.from(buf).toString('base64url');
function unb64u(s, max = 4096) {
  if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*={0,2}$/.test(s)) throw err('TypeError', 'Ungültige Daten');
  const b = Buffer.from(s, 'base64url');
  if (b.length > max) throw err('TypeError', 'Daten zu groß');
  return b;
}
function err(name, message) { const e = new Error(message || name); e.domName = name; return e; }

// Bekannte öffentliche Endungen mit Punkt (unter denen fremde Leute Seiten haben). Eine rpId darf keine davon sein.
const PUBLIC_SUFFIXES = new Set(('co.uk org.uk ac.uk gov.uk me.uk com.au net.au org.au co.nz co.jp ne.jp or.jp com.br com.tr com.cn com.mx ' +
  'co.in co.za com.ar com.sg com.hk co.kr github.io gitlab.io netlify.app vercel.app pages.dev workers.dev web.app firebaseapp.com ' +
  'herokuapp.com blogspot.com azurewebsites.net cloudfront.net amazonaws.com glitch.me onrender.com fly.dev repl.co').split(' '));

/** Darf diese Seite Passkeys benutzen? Liefert die Herkunft (https://host[:port]) oder wirft */
function originOf(frameUrl) {
  let u;
  try { u = new URL(frameUrl); } catch { throw err('SecurityError', 'Ungültige Seite'); }
  const local = u.hostname === 'localhost' || u.hostname.endsWith('.localhost');
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw err('SecurityError', 'Passkeys gehen nur auf https-Seiten');
  return { origin: u.origin, host: u.hostname.toLowerCase() };
}

/** rpId prüfen: muss der Host selbst oder eine übergeordnete (eintragbare) Domain sein */
function checkRpId(host, rpId) {
  if (rpId == null || rpId === '') return host;
  const id = String(rpId).toLowerCase();
  if (id.length > 253 || !/^[a-z0-9.-]+$/.test(id)) throw err('SecurityError', 'Ungültige rpId');
  const isIp = /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':');
  if (isIp) { if (id !== host) throw err('SecurityError', 'rpId passt nicht zur Seite'); return id; }
  if (id !== host && !host.endsWith('.' + id)) throw err('SecurityError', 'rpId passt nicht zur Seite');
  if (id !== host && (!id.includes('.') || PUBLIC_SUFFIXES.has(id))) throw err('SecurityError', 'rpId ist zu allgemein');
  if (!id.includes('.') && id !== 'localhost' && id !== host) throw err('SecurityError', 'rpId ist zu allgemein');
  return id;
}

/** clientDataJSON genau wie Chrome (Reihenfolge der Felder ist festgelegt) */
function clientData(type, challenge, origin) {
  return Buffer.from(JSON.stringify({ type, challenge: b64u(challenge), origin, crossOrigin: false }), 'utf8');
}

const TRANSPORTS = { usb: 1, nfc: 2, ble: 4, internal: 16, hybrid: 32 };
const transportFlags = list => (Array.isArray(list) ? list : []).reduce((f, t) => f | (TRANSPORTS[t] || 0), 0);
function transportNames(used) {
  if (used & 16) return ['internal'];
  if (used & 32) return ['hybrid', 'internal'];
  return Object.keys(TRANSPORTS).filter(k => used & TRANSPORTS[k]);
}
const ATTACH = { platform: 1, 'cross-platform': 2 };
const UV = { required: 1, preferred: 2, discouraged: 3 };
const ATT = { none: 1, indirect: 2, direct: 3, enterprise: 3 };
const timeoutOf = t => Math.min(600000, Math.max(15000, Number.isFinite(Number(t)) && Number(t) > 0 ? Number(t) : 300000));
const str = (s, max = 256) => String(s == null ? '' : s).slice(0, max);

function credList(list, max = 64) {
  if (list == null) return [];
  if (!Array.isArray(list)) throw err('TypeError', 'Ungültige Liste');
  return list.slice(0, max).filter(c => c && (c.type || 'public-key') === 'public-key')
    .map(c => ({ id: unb64u(c.id, 1024), transports: transportFlags(c.transports) }));
}

/** Wünsche der Seite für navigator.credentials.create() prüfen und vereinheitlichen */
function normalizeCreate(o, host) {
  if (!o || typeof o !== 'object') throw err('TypeError', 'Fehlende Angaben');
  const rp = o.rp || {}, user = o.user || {};
  const challenge = unb64u(o.challenge, 1024);
  if (challenge.length < 1) throw err('TypeError', 'Fehlende challenge');
  const userId = unb64u(user.id, 64);
  if (userId.length < 1) throw err('TypeError', 'user.id fehlt oder ist zu lang');
  let params = (Array.isArray(o.pubKeyCredParams) ? o.pubKeyCredParams : [])
    .filter(p => p && p.type === 'public-key' && Number.isInteger(p.alg)).slice(0, 16).map(p => p.alg);
  if (Array.isArray(o.pubKeyCredParams) && o.pubKeyCredParams.length && !params.length) throw err('NotSupportedError', 'Kein unterstütztes Verfahren');
  if (!params.length) params = [-7, -257];
  const sel = o.authenticatorSelection || {};
  const rk = sel.residentKey || (sel.requireResidentKey ? 'required' : 'discouraged');
  const ext = o.extensions || {};
  return {
    rpId: checkRpId(host, rp.id), rpName: str(rp.name) || host,
    user: { id: userId, name: str(user.name), displayName: str(user.displayName) },
    challenge, params, timeout: timeoutOf(o.timeout),
    attachment: ATTACH[sel.authenticatorAttachment] || 0,
    requireRk: rk === 'required', preferRk: rk === 'preferred',
    uv: UV[sel.userVerification || 'preferred'] || 2,
    attestation: ATT[o.attestation || 'none'] || 1,
    exclude: credList(o.excludeCredentials),
    prf: !!ext.prf, credProps: !!ext.credProps
  };
}

/** Wünsche der Seite für navigator.credentials.get() prüfen und vereinheitlichen */
function normalizeGet(o, host) {
  if (!o || typeof o !== 'object') throw err('TypeError', 'Fehlende Angaben');
  const challenge = unb64u(o.challenge, 1024);
  if (challenge.length < 1) throw err('TypeError', 'Fehlende challenge');
  const ext = o.extensions || {};
  let prf = null;
  if (ext.prf && ext.prf.eval && ext.prf.eval.first != null) {
    prf = { first: unb64u(ext.prf.eval.first, 1024), second: ext.prf.eval.second != null ? unb64u(ext.prf.eval.second, 1024) : null, byCred: [] };
  }
  if (ext.prf && ext.prf.evalByCredential && typeof ext.prf.evalByCredential === 'object') {
    prf = prf || { first: null, second: null, byCred: [] };
    for (const [id, v] of Object.entries(ext.prf.evalByCredential).slice(0, 64)) {
      if (!v || v.first == null) continue;
      prf.byCred.push({ id: unb64u(id, 1024), first: unb64u(v.first, 1024), second: v.second != null ? unb64u(v.second, 1024) : null });
    }
  }
  const allow = credList(o.allowCredentials);
  // Laut Standard: evalByCredential nur zusammen mit allowCredentials, und nur für Schlüssel daraus
  if (prf && prf.byCred.length && (!allow.length || prf.byCred.some(b => !allow.some(a => a.id.equals(b.id))))) throw err('SyntaxError', 'evalByCredential passt nicht zu allowCredentials');
  return {
    rpId: checkRpId(host, o.rpId), challenge, timeout: timeoutOf(o.timeout),
    uv: UV[o.userVerification || 'preferred'] || 2,
    allow, prf
  };
}

// ---------- CBOR (nur Lesen – reicht für Schlüssel und attestationObject)
function cborDecode(buf, pos = 0) {
  const b = Buffer.from(buf);
  function head() {
    const ib = b[pos++]; const mt = ib >> 5, ai = ib & 31;
    let v;
    if (ai < 24) v = ai;
    else if (ai === 24) v = b[pos++];
    else if (ai === 25) { v = b.readUInt16BE(pos); pos += 2; }
    else if (ai === 26) { v = b.readUInt32BE(pos); pos += 4; }
    else if (ai === 27) { v = Number(b.readBigUInt64BE(pos)); pos += 8; }
    else throw new Error('CBOR: nicht unterstützt');
    return [mt, v, ai];
  }
  function item() {
    if (pos >= b.length) throw new Error('CBOR: zu kurz');
    const [mt, v, ai] = head();
    if (mt === 0) return v;
    if (mt === 1) return -1 - v;
    if (mt === 2) { const r = b.subarray(pos, pos + v); pos += v; return r; }
    if (mt === 3) { const r = b.toString('utf8', pos, pos + v); pos += v; return r; }
    if (mt === 4) { const a = []; for (let i = 0; i < v; i++) a.push(item()); return a; }
    if (mt === 5) { const m = new Map(); for (let i = 0; i < v; i++) { const k = item(); m.set(k, item()); } return m; }
    if (mt === 6) return item();
    if (mt === 7) { if (ai === 20) return false; if (ai === 21) return true; if (ai === 22 || ai === 23) return null; throw new Error('CBOR: nicht unterstützt'); }
    throw new Error('CBOR: nicht unterstützt');
  }
  const value = item();
  return { value, end: pos };
}

/** authenticatorData zerlegen: Schlüssel-ID und öffentlicher Schlüssel (COSE) */
function parseAuthData(ad) {
  const b = Buffer.from(ad);
  if (b.length < 37) throw new Error('authData zu kurz');
  const flags = b[32];
  const out = { rpIdHash: b.subarray(0, 32), flags, counter: b.readUInt32BE(33) };
  if (flags & 0x40) {
    const len = b.readUInt16BE(53);
    out.credId = b.subarray(55, 55 + len);
    const { value, end } = cborDecode(b, 55 + len);
    out.cose = value; out.coseRaw = b.subarray(55 + len, end);
  }
  return out;
}

/** COSE-Schlüssel → SubjectPublicKeyInfo (DER), wie getPublicKey() es liefert. null, wenn unbekannt */
function coseToSpki(cose) {
  if (!(cose instanceof Map)) return null;
  const kty = cose.get(1), alg = cose.get(3);
  try {
    if (kty === 2 && cose.get(-1) === 1) { // EC2, P-256
      const x = cose.get(-2), y = cose.get(-3);
      return crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(x), y: b64u(y) }, format: 'jwk' }).export({ type: 'spki', format: 'der' });
    }
    if (kty === 1 && cose.get(-1) === 6) { // OKP, Ed25519
      return crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b64u(cose.get(-2)) }, format: 'jwk' }).export({ type: 'spki', format: 'der' });
    }
    if (kty === 3) { // RSA
      return crypto.createPublicKey({ key: { kty: 'RSA', n: b64u(cose.get(-1)), e: b64u(cose.get(-2)) }, format: 'jwk' }).export({ type: 'spki', format: 'der' });
    }
  } catch { return null; }
  void alg;
  return null;
}

/** Ergebnis von create() für die Seite (alles base64url) */
function createResult({ clientDataJSON, attestationObject, authData, credId, usedTransport, residentKey, prfEnabled, version }, req) {
  const ad = parseAuthData(authData);
  const id = credId && credId.length ? Buffer.from(credId) : ad.credId;
  const spki = ad.cose ? coseToSpki(ad.cose) : null;
  const ext = {};
  if (req.credProps) ext.credProps = version >= 4 ? { rk: !!residentKey } : {};
  if (req.prf) ext.prf = { enabled: !!prfEnabled };
  return {
    id: b64u(id), rawId: b64u(id), type: 'public-key',
    authenticatorAttachment: usedTransport ? (usedTransport & 16 ? 'platform' : 'cross-platform') : null,
    response: {
      clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), authenticatorData: b64u(authData),
      transports: transportNames(usedTransport || 0),
      publicKey: spki ? b64u(spki) : null, publicKeyAlgorithm: ad.cose instanceof Map ? ad.cose.get(3) : null
    },
    clientExtensionResults: ext
  };
}

/** Ergebnis von get() für die Seite */
function getResult({ clientDataJSON, authData, signature, credId, userHandle, usedTransport, hmac }, req) {
  const ext = {};
  if (req.prf) ext.prf = hmac && hmac.first ? { results: hmac.second ? { first: b64u(hmac.first), second: b64u(hmac.second) } : { first: b64u(hmac.first) } } : {};
  return {
    id: b64u(credId), rawId: b64u(credId), type: 'public-key',
    authenticatorAttachment: usedTransport ? (usedTransport & 16 ? 'platform' : 'cross-platform') : null,
    response: {
      clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authData), signature: b64u(signature),
      userHandle: userHandle && userHandle.length ? b64u(userHandle) : null
    },
    clientExtensionResults: ext
  };
}

// Fehlernamen, die eine Seite von WebAuthn erwarten darf
const DOM_NAMES = new Set(['NotAllowedError', 'InvalidStateError', 'NotSupportedError', 'ConstraintError', 'SecurityError', 'AbortError', 'TypeError', 'SyntaxError', 'UnknownError']);
const domName = n => (DOM_NAMES.has(n) ? n : 'NotAllowedError');

module.exports = { b64u, unb64u, originOf, checkRpId, clientData, normalizeCreate, normalizeGet, cborDecode, parseAuthData, coseToSpki, createResult, getResult, transportNames, domName, err };
