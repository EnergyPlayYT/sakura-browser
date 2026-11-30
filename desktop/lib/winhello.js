// Windows Hello für Webseiten: ruft die Windows-Schnittstelle webauthn.dll direkt auf (wie Firefox).
// Electron selbst bietet Windows Hello unter Windows nicht an – ohne das fehlt im Windows-Fenster „Dieses Gerät“.
// Aufbau der Strukturen nach Microsofts webauthn.h; Strukturen wachsen nur hinten, daher gilt jede Version als Anfangsstück.
'use strict';
const Core = require('./webauthn-core');

const API_TO_MAKE_OPT = v => (v >= 6 ? 6 : v >= 4 ? 5 : v >= 3 ? 4 : 3);
const API_TO_GET_OPT = v => (v >= 4 ? 6 : v >= 3 ? 5 : 4);

class WinHello {
  /** @param {{ koffi: any, lib?: string }} o */
  constructor({ koffi, lib = 'webauthn.dll' }) {
    const k = this.k = koffi;
    this.lib = k.load(lib);
    const P = 'void *';
    // Teilstrukturen
    // Ohne Namen, damit mehrere Instanzen (Tests) sich nicht in die Quere kommen
    const CREDS = k.struct({ cCredentials: 'uint32_t', pCredentials: P });
    const EXTS = k.struct({ cExtensions: 'uint32_t', pExtensions: P });
    this.T = {
      RP: k.struct({ dwVersion: 'uint32_t', pwszId: P, pwszName: P, pwszIcon: P }),
      USER: k.struct({ dwVersion: 'uint32_t', cbId: 'uint32_t', pbId: P, pwszName: P, pwszIcon: P, pwszDisplayName: P }),
      PARAM: k.struct({ dwVersion: 'uint32_t', pwszCredentialType: P, lAlg: 'int32_t' }),
      PARAMS: k.struct({ cCredentialParameters: 'uint32_t', pCredentialParameters: P }),
      CLIENT: k.struct({ dwVersion: 'uint32_t', cbClientDataJSON: 'uint32_t', pbClientDataJSON: P, pwszHashAlgId: P }),
      CRED_EX: k.struct({ dwVersion: 'uint32_t', cbId: 'uint32_t', pbId: P, pwszCredentialType: P, dwTransports: 'uint32_t' }),
      CRED_LIST: k.struct({ cCredentials: 'uint32_t', ppCredentials: P }),
      SALT: k.struct({ cbFirst: 'uint32_t', pbFirst: P, cbSecond: 'uint32_t', pbSecond: P }),
      CRED_SALT: k.struct({ cbCredID: 'uint32_t', pbCredID: P, pHmacSecretSalt: P }),
      SALT_VALUES: k.struct({ pGlobalHmacSalt: P, cCredWithHmacSecretSaltList: 'uint32_t', pCredWithHmacSecretSaltList: P }),
      MAKE_OPT: k.struct({
        dwVersion: 'uint32_t', dwTimeoutMilliseconds: 'uint32_t', CredentialList: CREDS, Extensions: EXTS,
        dwAuthenticatorAttachment: 'uint32_t', bRequireResidentKey: 'int32_t', dwUserVerificationRequirement: 'uint32_t',
        dwAttestationConveyancePreference: 'uint32_t', dwFlags: 'uint32_t',
        pCancellationId: P, // v2
        pExcludeCredentialList: P, // v3
        dwEnterpriseAttestation: 'uint32_t', dwLargeBlobSupport: 'uint32_t', bPreferResidentKey: 'int32_t', // v4
        bBrowserInPrivateMode: 'int32_t', // v5
        bEnablePrf: 'int32_t' // v6
      }),
      GET_OPT: k.struct({
        dwVersion: 'uint32_t', dwTimeoutMilliseconds: 'uint32_t', CredentialList: CREDS, Extensions: EXTS,
        dwAuthenticatorAttachment: 'uint32_t', dwUserVerificationRequirement: 'uint32_t', dwFlags: 'uint32_t',
        pwszU2fAppId: P, pbU2fAppId: P, // v2
        pCancellationId: P, // v3
        pAllowCredentialList: P, // v4
        dwCredLargeBlobOperation: 'uint32_t', cbCredLargeBlob: 'uint32_t', pbCredLargeBlob: P, // v5
        pHmacSecretSaltValues: P, bBrowserInPrivateMode: 'int32_t' // v6
      })
    };
    // Rückgaben von Windows, je Version (Anfangsstücke)
    const att = [
      ['dwVersion', 'uint32_t'], ['pwszFormatType', P], ['cbAuthenticatorData', 'uint32_t'], ['pbAuthenticatorData', P],
      ['cbAttestation', 'uint32_t'], ['pbAttestation', P], ['dwAttestationDecodeType', 'uint32_t'], ['pvAttestationDecode', P],
      ['cbAttestationObject', 'uint32_t'], ['pbAttestationObject', P], ['cbCredentialId', 'uint32_t'], ['pbCredentialId', P],
      ['Extensions', EXTS], // v2
      ['dwUsedTransport', 'uint32_t'], // v3
      ['bEpAtt', 'int32_t'], ['bLargeBlobSupported', 'int32_t'], ['bResidentKey', 'int32_t'], // v4
      ['bPrfEnabled', 'int32_t'] // v5
    ];
    const ATT_END = { 1: 12, 2: 13, 3: 14, 4: 17, 5: 18 };
    this.ATT = {};
    for (const [v, n] of Object.entries(ATT_END)) this.ATT[v] = k.struct(Object.fromEntries(att.slice(0, n)));
    const asr = [
      ['dwVersion', 'uint32_t'], ['cbAuthenticatorData', 'uint32_t'], ['pbAuthenticatorData', P], ['cbSignature', 'uint32_t'], ['pbSignature', P],
      ['Credential', k.struct({ dwVersion: 'uint32_t', cbId: 'uint32_t', pbId: P, pwszCredentialType: P })],
      ['cbUserId', 'uint32_t'], ['pbUserId', P],
      ['Extensions', EXTS], ['cbCredLargeBlob', 'uint32_t'], ['pbCredLargeBlob', P], ['dwCredLargeBlobStatus', 'uint32_t'], // v2
      ['pHmacSecret', P], // v3
      ['dwUsedTransport', 'uint32_t'] // v4
    ];
    const ASR_END = { 1: 8, 2: 12, 3: 13, 4: 14 };
    this.ASR = {};
    for (const [v, n] of Object.entries(ASR_END)) this.ASR[v] = k.struct(Object.fromEntries(asr.slice(0, n)));

    const f = (ret, name, args) => (process.platform === 'win32' ? this.lib.func('__stdcall', name, ret, args) : this.lib.func(name, ret, args));
    this.fn = {
      version: f('uint32_t', 'WebAuthNGetApiVersionNumber', []),
      uvpa: f('int32_t', 'WebAuthNIsUserVerifyingPlatformAuthenticatorAvailable', [k.out(k.pointer('int32_t'))]),
      make: f('int32_t', 'WebAuthNAuthenticatorMakeCredential', ['intptr_t', P, P, P, P, P, k.out(k.pointer(P))]),
      get: f('int32_t', 'WebAuthNAuthenticatorGetAssertion', ['intptr_t', P, P, P, k.out(k.pointer(P))]),
      freeAtt: f('void', 'WebAuthNFreeCredentialAttestation', [P]),
      freeAsr: f('void', 'WebAuthNFreeAssertion', [P]),
      errName: f(P, 'WebAuthNGetErrorName', ['int32_t']),
      cancelId: f('int32_t', 'WebAuthNGetCancellationId', [P]),
      cancel: f('int32_t', 'WebAuthNCancelCurrentOperation', [P])
    };
    this.api = this.fn.version();
    this.busy = null;
  }

  /** Windows Hello eingerichtet (PIN, Fingerabdruck oder Gesicht)? */
  available() {
    return new Promise(res => {
      const out = [0];
      this.fn.uvpa.async(out, (e, hr) => res(!e && hr === 0 && !!out[0]));
    });
  }

  // ---------- Speicher: alles selbst anlegen und nach dem Aufruf wieder freigeben
  _mem() {
    const k = this.k, list = [];
    const m = {
      bytes(buf) {
        if (!buf || !buf.length) return null;
        const p = k.alloc('uint8_t', buf.length); list.push(p);
        k.encode(p, 'uint8_t', Array.from(buf), buf.length);
        return p;
      },
      wstr(s) {
        const units = Buffer.from(String(s) + '\0', 'utf16le');
        const p = k.alloc('uint8_t', units.length); list.push(p);
        k.encode(p, 'uint8_t', Array.from(units), units.length);
        return p;
      },
      struct(type, obj) { const p = k.alloc(type, 1); list.push(p); k.encode(p, type, obj); return p; },
      array(type, objs) {
        if (!objs.length) return null;
        const p = k.alloc(type, objs.length); list.push(p);
        k.encode(p, type, objs, objs.length);
        return p;
      },
      ptrs(ptrs) {
        if (!ptrs.length) return null;
        const p = k.alloc('void *', ptrs.length); list.push(p);
        k.encode(p, 'void *', ptrs, ptrs.length);
        return p;
      },
      free() { for (const p of list) k.free(p); list.length = 0; }
    };
    return m;
  }
  _read(p, len) { return p && len ? Buffer.from(this.k.decode(p, 'uint8_t', len)) : Buffer.alloc(0); }
  _wstr(p) { return p ? this.k.decode(p, 'char16_t', -1) : ''; }

  _credList(m, list) {
    if (!list.length) return null;
    const type = m.wstr('public-key');
    const items = list.map(c => m.struct(this.T.CRED_EX, { dwVersion: 1, cbId: c.id.length, pbId: m.bytes(c.id), pwszCredentialType: type, dwTransports: c.transports }));
    return m.struct(this.T.CRED_LIST, { cCredentials: items.length, ppCredentials: m.ptrs(items) });
  }

  _errorName(hr) {
    try { return Core.domName(this._wstr(this.fn.errName(hr))); } catch { return 'NotAllowedError'; }
  }

  _run(fn, args, onDone) {
    if (this.busy) return Promise.reject(Core.err('NotAllowedError', 'Es läuft schon eine Anmeldung'));
    const cancelId = this.k.alloc('uint8_t', 16);
    const hasCancel = this.fn.cancelId(cancelId) === 0;
    this.busy = { cancelId, hasCancel };
    return new Promise((resolve, reject) => {
      fn.async(...args(hasCancel ? cancelId : null), (e, hr) => {
        this.busy = null;
        try {
          if (e) return reject(Core.err('NotAllowedError', String(e.message || e)));
          if (hr !== 0) return reject(Core.err(this._errorName(hr), 'Windows meldet 0x' + (hr >>> 0).toString(16)));
          resolve(onDone());
        } catch (x) { reject(x.domName ? x : Core.err('UnknownError', x.message)); } finally { this.k.free(cancelId); }
      });
    });
  }

  /** Laufende Anmeldung abbrechen (Seite gewechselt, AbortSignal) */
  cancel() { if (this.busy && this.busy.hasCancel) this.fn.cancel(this.busy.cancelId); }

  /**
   * navigator.credentials.create()
   * @param {bigint|number} hwnd Fenster, über dem Windows sein Fenster zeigt
   * @param {string} origin   vom Hauptprozess bestimmte Herkunft
   * @param {object} req      Core.normalizeCreate(...)
   */
  create(hwnd, origin, req, priv = false) {
    const m = this._mem(), T = this.T;
    const cd = Core.clientData('webauthn.create', req.challenge, origin);
    const type = m.wstr('public-key');
    const rp = m.struct(T.RP, { dwVersion: 1, pwszId: m.wstr(req.rpId), pwszName: m.wstr(req.rpName), pwszIcon: null });
    const user = m.struct(T.USER, { dwVersion: 1, cbId: req.user.id.length, pbId: m.bytes(req.user.id), pwszName: m.wstr(req.user.name), pwszIcon: null, pwszDisplayName: m.wstr(req.user.displayName || req.user.name) });
    const params = m.struct(T.PARAMS, { cCredentialParameters: req.params.length, pCredentialParameters: m.array(T.PARAM, req.params.map(a => ({ dwVersion: 1, pwszCredentialType: type, lAlg: a }))) });
    const client = m.struct(T.CLIENT, { dwVersion: 1, cbClientDataJSON: cd.length, pbClientDataJSON: m.bytes(cd), pwszHashAlgId: m.wstr('SHA-256') });
    const ver = API_TO_MAKE_OPT(this.api);
    const exclude = this._credList(m, req.exclude);
    const opt = cancelId => m.struct(T.MAKE_OPT, {
      dwVersion: ver, dwTimeoutMilliseconds: req.timeout,
      CredentialList: { cCredentials: 0, pCredentials: null }, Extensions: { cExtensions: 0, pExtensions: null },
      dwAuthenticatorAttachment: req.attachment, bRequireResidentKey: req.requireRk ? 1 : 0,
      dwUserVerificationRequirement: req.uv, dwAttestationConveyancePreference: req.attestation, dwFlags: 0,
      pCancellationId: cancelId, pExcludeCredentialList: exclude,
      dwEnterpriseAttestation: 0, dwLargeBlobSupport: 0, bPreferResidentKey: req.preferRk ? 1 : 0,
      bBrowserInPrivateMode: priv ? 1 : 0, bEnablePrf: req.prf ? 1 : 0
    });
    const out = [null];
    return this._run(this.fn.make, c => [BigInt(hwnd || 0), rp, user, params, client, opt(c), out], () => {
      const p = out[0];
      try {
        const v = Math.min(5, this.k.decode(p, 'uint32_t'));
        const a = this.k.decode(p, this.ATT[Math.max(1, v)]);
        return Core.createResult({
          clientDataJSON: cd,
          attestationObject: this._read(a.pbAttestationObject, a.cbAttestationObject),
          authData: this._read(a.pbAuthenticatorData, a.cbAuthenticatorData),
          credId: this._read(a.pbCredentialId, a.cbCredentialId),
          usedTransport: v >= 3 ? a.dwUsedTransport : 0,
          residentKey: v >= 4 ? a.bResidentKey : 0,
          prfEnabled: v >= 5 ? a.bPrfEnabled : 0,
          version: v
        }, req);
      } finally { if (p) this.fn.freeAtt(p); }
    }).finally(() => m.free());
  }

  /** navigator.credentials.get() */
  get(hwnd, origin, req, priv = false) {
    const m = this._mem(), T = this.T;
    const cd = Core.clientData('webauthn.get', req.challenge, origin);
    const client = m.struct(T.CLIENT, { dwVersion: 1, cbClientDataJSON: cd.length, pbClientDataJSON: m.bytes(cd), pwszHashAlgId: m.wstr('SHA-256') });
    const ver = API_TO_GET_OPT(this.api);
    const allow = this._credList(m, req.allow);
    let salts = null;
    if (req.prf && ver >= 6) {
      const salt = s => m.struct(T.SALT, { cbFirst: s.first.length, pbFirst: m.bytes(s.first), cbSecond: s.second ? s.second.length : 0, pbSecond: s.second ? m.bytes(s.second) : null });
      const by = req.prf.byCred.map(b => ({ cbCredID: b.id.length, pbCredID: m.bytes(b.id), pHmacSecretSalt: salt(b) }));
      salts = m.struct(T.SALT_VALUES, {
        pGlobalHmacSalt: req.prf.first ? salt(req.prf) : null,
        cCredWithHmacSecretSaltList: by.length, pCredWithHmacSecretSaltList: m.array(T.CRED_SALT, by)
      });
    }
    const opt = cancelId => m.struct(T.GET_OPT, {
      dwVersion: ver, dwTimeoutMilliseconds: req.timeout,
      CredentialList: { cCredentials: 0, pCredentials: null }, Extensions: { cExtensions: 0, pExtensions: null },
      dwAuthenticatorAttachment: 0, dwUserVerificationRequirement: req.uv,
      dwFlags: 0, // PRF-Werte gibt Sakura roh weiter, Windows rechnet sie nach dem Standard um
      pwszU2fAppId: null, pbU2fAppId: null, pCancellationId: cancelId, pAllowCredentialList: allow,
      dwCredLargeBlobOperation: 0, cbCredLargeBlob: 0, pbCredLargeBlob: null,
      pHmacSecretSaltValues: salts, bBrowserInPrivateMode: priv ? 1 : 0
    });
    const out = [null];
    return this._run(this.fn.get, c => [BigInt(hwnd || 0), m.wstr(req.rpId), client, opt(c), out], () => {
      const p = out[0];
      try {
        const v = Math.min(4, this.k.decode(p, 'uint32_t'));
        const a = this.k.decode(p, this.ASR[Math.max(1, v)]);
        let hmac = null;
        if (v >= 3 && a.pHmacSecret) {
          const s = this.k.decode(a.pHmacSecret, T.SALT);
          hmac = { first: this._read(s.pbFirst, s.cbFirst), second: s.pbSecond ? this._read(s.pbSecond, s.cbSecond) : null };
        }
        return Core.getResult({
          clientDataJSON: cd,
          authData: this._read(a.pbAuthenticatorData, a.cbAuthenticatorData),
          signature: this._read(a.pbSignature, a.cbSignature),
          credId: this._read(a.Credential.pbId, a.Credential.cbId),
          userHandle: this._read(a.pbUserId, a.cbUserId),
          usedTransport: v >= 4 ? a.dwUsedTransport : 0,
          hmac
        }, req);
      } finally { if (p) this.fn.freeAsr(p); }
    }).finally(() => m.free());
  }
}

/** Nur unter Windows mit webauthn.dll; sonst null (dann bleibt alles wie bisher) */
const status = { tried: false, error: '' };
function open() {
  status.tried = true;
  if (process.platform !== 'win32') { status.error = 'nur unter Windows'; return null; }
  try { return new WinHello({ koffi: require('koffi') }); } catch (e) { status.error = String(e && e.message || e).slice(0, 300); console.warn('Windows Hello nicht verfügbar:', e.message); return null; }
}

module.exports = { WinHello, open, status, API_TO_MAKE_OPT, API_TO_GET_OPT };
