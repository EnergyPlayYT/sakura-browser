// Zwei-Faktor-Codes: Testwerte aus RFC 6238 (Anhang B) und Lesen von otpauth-Adressen
const assert = require('assert');
const T = require('../lib/totp');
// RFC 6238: Schlüssel "12345678901234567890" (ASCII) = Base32 GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ, 8 Stellen
const sha1 = 'otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&digits=8';
assert.strictEqual(T.code(sha1, 59e3).code, '94287082');
assert.strictEqual(T.code(sha1, 1111111109e3).code, '07081804');
assert.strictEqual(T.code(sha1, 2000000000e3).code, '69279037');
const sha256 = 'otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA&digits=8&algorithm=SHA256';
assert.strictEqual(T.code(sha256, 59e3).code, '46119246');
// Normale 6-stellige Codes, Schlüssel mit Leerzeichen und kleinen Buchstaben
const c = T.code('jbsw y3dp ehpk 3pxp', 0);
assert.strictEqual(c.code.length, 6); assert.strictEqual(c.left, 30);
assert.strictEqual(T.store(T.parse('jbsw y3dp ehpk 3pxp')), 'JBSWY3DPEHPK3PXP');
const p = T.parse('otpauth://totp/GitHub:ali?secret=JBSWY3DPEHPK3PXP&issuer=GitHub');
assert.strictEqual(p.issuer, 'GitHub'); assert.strictEqual(p.label, 'GitHub:ali');
assert.strictEqual(T.parse('kein schlüssel!'), null);
assert.strictEqual(T.parse('ABC'), null); // zu kurz
assert.strictEqual(T.code(''), null);
console.log('Zwei-Faktor-Codes ok');
