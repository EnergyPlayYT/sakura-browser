// Windows Hello / Passkeys: Prüfungen ohne Windows.
// 1) Herkunft, rpId, Wünsche der Seite  2) Durchlauf mit einem Nachbau von webauthn.dll (wenn gcc da ist):
//    ein Software-Schlüssel erzeugt echte Daten, am Ende wird die Unterschrift wie auf einem Server geprüft.
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const C = require('../lib/webauthn-core');

const fails = (fn, name) => { try { fn(); } catch (e) { assert.strictEqual(e.domName, name, e.message); return; } assert.fail('kein Fehler: ' + name); };

// ---------- Herkunft
assert.deepStrictEqual(C.originOf('https://app.nordpass.com/vault?x=1'), { origin: 'https://app.nordpass.com', host: 'app.nordpass.com' });
assert.strictEqual(C.originOf('http://localhost:3000/').origin, 'http://localhost:3000');
fails(() => C.originOf('http://example.com/'), 'SecurityError');
fails(() => C.originOf('file:///C:/x.html'), 'SecurityError');
fails(() => C.originOf('sakura://newtab/'), 'SecurityError');

// ---------- rpId
assert.strictEqual(C.checkRpId('app.nordpass.com', undefined), 'app.nordpass.com');
assert.strictEqual(C.checkRpId('app.nordpass.com', 'nordpass.com'), 'nordpass.com');
assert.strictEqual(C.checkRpId('login.example.co.uk', 'example.co.uk'), 'example.co.uk');
fails(() => C.checkRpId('evil.com', 'google.com'), 'SecurityError');
fails(() => C.checkRpId('notgoogle.com', 'google.com'), 'SecurityError');
fails(() => C.checkRpId('app.nordpass.com', 'com'), 'SecurityError');
fails(() => C.checkRpId('evil.github.io', 'github.io'), 'SecurityError');
fails(() => C.checkRpId('shop.example.co.uk', 'co.uk'), 'SecurityError');
fails(() => C.checkRpId('a.com', 'A.COM/'), 'SecurityError');

// ---------- clientDataJSON genau wie im Standard
assert.strictEqual(C.clientData('webauthn.get', Buffer.from([1, 2, 255]), 'https://a.com').toString(),
  '{"type":"webauthn.get","challenge":"AQL_","origin":"https://a.com","crossOrigin":false}');

// ---------- Wünsche der Seite
const b = s => Buffer.from(s).toString('base64url');
const base = { rp: { name: 'NordPass' }, user: { id: b('u1'), name: 'ali', displayName: 'Ali' }, challenge: b('challenge-123456') };
let n = C.normalizeCreate({ ...base, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { residentKey: 'required', userVerification: 'required', authenticatorAttachment: 'platform' }, extensions: { prf: {}, credProps: true }, excludeCredentials: [{ type: 'public-key', id: b('alt'), transports: ['internal', 'hybrid'] }] }, 'app.nordpass.com');
assert.strictEqual(n.rpId, 'app.nordpass.com'); assert.deepStrictEqual(n.params, [-7]);
assert.strictEqual(n.requireRk, true); assert.strictEqual(n.uv, 1); assert.strictEqual(n.attachment, 1); assert.strictEqual(n.prf, true);
assert.strictEqual(n.exclude[0].transports, 48); assert.strictEqual(n.timeout, 300000);
n = C.normalizeCreate({ ...base, timeout: 1 }, 'a.com');
assert.deepStrictEqual(n.params, [-7, -257]); assert.strictEqual(n.timeout, 15000); assert.strictEqual(n.uv, 2); assert.strictEqual(n.requireRk, false);
fails(() => C.normalizeCreate({ ...base, user: { id: b('x'.repeat(65)) } }, 'a.com'), 'TypeError');
fails(() => C.normalizeCreate({ ...base, pubKeyCredParams: [{ type: 'x', alg: -7 }] }, 'a.com'), 'NotSupportedError');
fails(() => C.normalizeCreate({ ...base, challenge: 'ü' }, 'a.com'), 'TypeError');
fails(() => C.normalizeCreate({ ...base, rp: { id: 'google.com' } }, 'a.com'), 'SecurityError');
let g = C.normalizeGet({ challenge: b('c'), rpId: 'nordpass.com', allowCredentials: [{ type: 'public-key', id: b('k1') }], extensions: { prf: { eval: { first: b('salt1') }, evalByCredential: { [b('k1')]: { first: b('s2'), second: b('s3') } } } } }, 'app.nordpass.com');
assert.strictEqual(g.rpId, 'nordpass.com'); assert.strictEqual(g.prf.first.toString(), 'salt1'); assert.strictEqual(g.prf.byCred[0].second.toString(), 's3');
fails(() => C.normalizeGet({ challenge: b('c'), extensions: { prf: { evalByCredential: { [b('k9')]: { first: b('s') } } } } }, 'a.com'), 'SyntaxError');

// ---------- Software-Schlüssel (wie ein echter Authenticator)
function cbor(v) {
  const head = (mt, n) => n < 24 ? Buffer.from([mt << 5 | n]) : n < 256 ? Buffer.from([mt << 5 | 24, n]) : n < 65536 ? Buffer.from([mt << 5 | 25, n >> 8, n & 255]) : Buffer.concat([Buffer.from([mt << 5 | 26]), Buffer.from([n >>> 24, n >> 16 & 255, n >> 8 & 255, n & 255])]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') { const s = Buffer.from(v); return Buffer.concat([head(3, s.length), s]); }
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error('cbor');
}
const key = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwk = key.publicKey.export({ format: 'jwk' });
const credId = crypto.randomBytes(32);
const rpHash = id => crypto.createHash('sha256').update(id).digest();
const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
const regAuthData = Buffer.concat([rpHash('app.nordpass.com'), Buffer.from([0x45]), Buffer.from([0, 0, 0, 0]), Buffer.alloc(16), Buffer.from([0, 32]), credId, cose]);
const attObj = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', regAuthData]]));

// Hilfsfunktionen sind auch ohne Windows-Nachbau prüfbar
const pa = C.parseAuthData(regAuthData);
assert.ok(pa.credId.equals(credId));
assert.ok(C.coseToSpki(pa.cose).equals(key.publicKey.export({ type: 'spki', format: 'der' })));

// ---------- Durchlauf mit nachgebauter webauthn.dll
let gcc = true;
try { execFileSync('gcc', ['--version'], { stdio: 'ignore' }); } catch { gcc = false; }
let koffi = null;
try { koffi = require('koffi'); } catch {}
if (!gcc || !koffi || process.platform === 'win32') { console.log('Passkey-Prüfungen ok (ohne Windows-Nachbau)'); process.exit(0); }

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-'));
  const so = path.join(dir, 'libfakewa.so');
  execFileSync('gcc', ['-shared', '-fPIC', '-O1', '-o', so, path.join(__dirname, 'fixtures', 'fake-webauthn.c')]);
  const { WinHello } = require('../lib/winhello');
  const wh = new WinHello({ koffi, lib: so });
  const fake = wh.lib;
  const log = fake.func('FakeLog', 'const char *', []);
  const setApi = fake.func('FakeSetApi', 'void', ['uint32_t', 'int32_t', 'uint32_t']);
  const U = 'const uint8_t *', N = 'uint32_t';
  const setOut = fake.func('FakeSetOut', 'void', [U, N, U, N, U, N, U, N, U, N, U, N, U, N, N, N, N]);
  const put = (ad, obj, id, sig, uid, h1, h2, used, rk, prf) => setOut(ad, ad.length, obj, obj.length, id, id.length, sig, sig.length, uid, uid.length, h1, h1.length, h2, h2.length, used, rk, prf);
  const E = Buffer.alloc(0);
  assert.strictEqual(await wh.available(), true);

  // Registrieren
  const origin = 'https://app.nordpass.com';
  put(regAuthData, attObj, credId, E, E, E, E, 16, 1, 1);
  const creq = C.normalizeCreate({ ...base, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' }, extensions: { prf: {}, credProps: true }, excludeCredentials: [{ type: 'public-key', id: b('alt'), transports: ['usb'] }] }, 'app.nordpass.com');
  const reg = await wh.create(12345n, origin, creq, true);
  const L1 = JSON.parse(log());
  assert.strictEqual(L1.hwnd, 12345); assert.strictEqual(L1.rpId, 'app.nordpass.com'); assert.strictEqual(L1.rpName, 'NordPass');
  assert.strictEqual(L1.userId, Buffer.from('u1').toString('hex')); assert.strictEqual(L1.userName, 'ali'); assert.strictEqual(L1.userDisplay, 'Ali');
  assert.deepStrictEqual(L1.algs, [-7, -257]); assert.strictEqual(L1.hash, 'SHA-256');
  assert.deepStrictEqual(JSON.parse(Buffer.from(L1.cd, 'hex')), { type: 'webauthn.create', challenge: base.challenge, origin, crossOrigin: false });
  assert.strictEqual(L1.ver, 6); assert.strictEqual(L1.uv, 1); assert.strictEqual(L1.reqRk, 0); assert.strictEqual(L1.prefRk, 1);
  assert.strictEqual(L1.priv, 1); assert.strictEqual(L1.prf, 1); assert.strictEqual(L1.cancel, 1);
  assert.deepStrictEqual(L1.exclude, [{ id: Buffer.from('alt').toString('hex'), type: 'public-key', tr: 1 }]);
  assert.strictEqual(reg.id, credId.toString('base64url')); assert.strictEqual(reg.authenticatorAttachment, 'platform');
  assert.deepStrictEqual(reg.response.transports, ['internal']);
  assert.deepStrictEqual(reg.clientExtensionResults, { credProps: { rk: true }, prf: { enabled: true } });
  assert.strictEqual(reg.response.publicKeyAlgorithm, -7);
  assert.strictEqual(reg.response.attestationObject, attObj.toString('base64url'));
  const spki = crypto.createPublicKey({ key: Buffer.from(reg.response.publicKey, 'base64url'), format: 'der', type: 'spki' });

  // Ältere Windows-Version: nur Felder lesen, die es dort gibt
  setApi(1, 0, 3);
  const old = await wh.create(1n, origin, creq, false);
  assert.strictEqual(JSON.parse(log()).ver, 6, 'Anfrage-Version bestimmt der Konstruktor');
  assert.deepStrictEqual(old.clientExtensionResults, { credProps: {}, prf: { enabled: false } });
  const wh1 = new WinHello({ koffi, lib: so }); // altes Windows: kleinere Anfrage-Strukturen
  await wh1.create(1n, origin, creq, false); assert.strictEqual(JSON.parse(log()).ver, 3);
  await wh1.get(1n, origin, C.normalizeGet({ challenge: b('c') }, 'app.nordpass.com')); assert.strictEqual(JSON.parse(log()).ver, 4);
  setApi(7, 0, 99);

  // Anmelden: Server-Prüfung der Unterschrift über authData || SHA-256(clientDataJSON)
  const greq = C.normalizeGet({ challenge: b('login-challenge'), rpId: 'nordpass.com', userVerification: 'required', allowCredentials: [{ type: 'public-key', id: credId.toString('base64url'), transports: ['internal'] }], extensions: { prf: { eval: { first: b('nordpass-salt') } } } }, 'app.nordpass.com');
  const authData = Buffer.concat([rpHash('nordpass.com'), Buffer.from([0x05]), Buffer.from([0, 0, 0, 1])]);
  const cdExpected = C.clientData('webauthn.get', Buffer.from('login-challenge'), origin);
  const sig = crypto.sign('sha256', Buffer.concat([authData, crypto.createHash('sha256').update(cdExpected).digest()]), key.privateKey);
  const prfOut = crypto.randomBytes(32);
  put(authData, E, credId, sig, Buffer.from('u1'), prfOut, E, 16, 1, 1);
  const as = await wh.get(77n, origin, greq, false);
  const L2 = JSON.parse(log());
  assert.strictEqual(L2.rpId, 'nordpass.com'); assert.strictEqual(L2.ver, 6); assert.strictEqual(L2.uv, 1); assert.strictEqual(L2.flags, 0);
  assert.strictEqual(L2.global.first, Buffer.from('nordpass-salt').toString('hex'), 'PRF-Wert roh an Windows');
  assert.deepStrictEqual(L2.allow, [{ id: credId.toString('hex'), type: 'public-key', tr: 16 }]);
  const cd = Buffer.from(as.response.clientDataJSON, 'base64url');
  assert.ok(cd.equals(cdExpected));
  const ok = crypto.verify('sha256', Buffer.concat([Buffer.from(as.response.authenticatorData, 'base64url'), crypto.createHash('sha256').update(cd).digest()]), spki, Buffer.from(as.response.signature, 'base64url'));
  assert.ok(ok, 'Unterschrift gültig');
  assert.strictEqual(as.response.userHandle, b('u1'));
  assert.deepStrictEqual(as.clientExtensionResults, { prf: { results: { first: prfOut.toString('base64url') } } });

  // Fehler von Windows → passender Fehlername
  setApi(7, 0x800704C7 | 0, 99);
  await assert.rejects(wh.get(1n, origin, greq), e => e.domName === 'NotAllowedError');
  setApi(7, 0, 99);
  // Nur eine Anmeldung gleichzeitig
  const p1 = wh.get(1n, origin, greq);
  await assert.rejects(wh.get(1n, origin, greq), e => e.domName === 'NotAllowedError');
  await p1;
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('Passkey-Prüfungen ok (mit Windows-Nachbau)');
})().catch(e => { console.error(e); process.exit(1); });
