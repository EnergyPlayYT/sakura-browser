// Fernsteuerung sichtbar: Befehle verständlich benennen, WebSocket-Rahmen mitlesen, Adressen umschreiben
const assert = require('assert');
const { RemoteWatch, FrameReader, describe } = require('../lib/remotewatch');
assert.equal(describe('Page.navigate', { url: 'https://google.de' }), 'öffnet https://google.de');
assert.equal(describe('Input.dispatchMouseEvent', { type: 'mousePressed', x: 10.4, y: 20 }), 'klickt (bei 10, 20)');
assert.equal(describe('Input.dispatchMouseEvent', { type: 'mouseMoved' }), null);
assert.equal(describe('Page.captureScreenshot'), 'macht ein Bildschirmfoto');
assert.equal(describe('Target.setDiscoverTargets'), null, 'Interna nicht zeigen');
// Rahmen bauen wie ein Programm (maskiert), auch zerstückelt und in Teilen
const frame = (text, { fin = true, op = 1 } = {}) => {
  const p = Buffer.from(text), k = Buffer.from([1, 2, 3, 4]);
  const head = p.length < 126 ? Buffer.from([(fin ? 0x80 : 0) | op, 0x80 | p.length]) : Buffer.concat([Buffer.from([(fin ? 0x80 : 0) | op, 0x80 | 126]), Buffer.from([p.length >> 8, p.length & 255])]);
  return Buffer.concat([head, k, Buffer.from(p.map((b, i) => b ^ k[i & 3]))]);
};
const got = [];
const r = new FrameReader(t => got.push(t));
const big = JSON.stringify({ id: 1, method: 'Page.navigate', params: { url: 'https://x.de/' + 'a'.repeat(300) } });
const all = Buffer.concat([frame('{"id":0}'), frame(big), frame('{"id":2,', { fin: false }), frame('"method":"X"}', { op: 0 })]);
for (let i = 0; i < all.length; i += 7) r.push(all.subarray(i, i + 7));
assert.deepEqual(got, ['{"id":0}', big, '{"id":2,"method":"X"}']);
// Protokoll: Tippen sammeln, Lesen zusammenfassen, Wichtiges nicht verdrängen
const acts = [];
const w = new RemoteWatch({ publicPort: 9222, internalPort: 9333, onAction: e => acts.push(e) });
const send = (method, params) => w.handle(JSON.stringify({ id: 1, method, params }));
for (const ch of 'Hi!') send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, key: ch });
assert.equal(w.log[w.log.length - 1].text, 'tippt „Hi!“'); assert.equal(w.log.length, 1);
send('Runtime.evaluate'); send('Runtime.callFunctionOn'); send('DOM.getDocument');
assert.equal(w.log.length, 2); assert.equal(w.log[1].n, 3); assert(w.log[1].low);
send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 1, y: 2 });
assert.equal(w.log[2].text, 'klickt (bei 1, 2)'); assert(!w.log[2].low);
w.handle('kein json'); w.handle('{"result":{}}'); assert.equal(w.log.length, 3, 'Antworten/Müll ignorieren');
assert.equal(w.rewrite('{"webSocketDebuggerUrl":"ws://127.0.0.1:9333/devtools/page/AB","x":"localhost:93330"}'), '{"webSocketDebuggerUrl":"ws://127.0.0.1:9222/devtools/page/AB","x":"localhost:93330"}');
console.log('Fernsteuerung sichtbar ok');
