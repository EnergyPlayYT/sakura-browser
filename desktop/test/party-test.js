// Gemeinsam schauen: Raum-Code, Verschlüsselung, zwei Teilnehmer über einen nachgebauten ntfy-Kanal, Abgleich der Zeit
const assert = require('assert');
const P = require('../lib/party');
const code = P.newCode();
assert(/^[2-9A-Z]{4}-[2-9A-Z]{4}$/.test(code), code);
assert.equal(P.normCode(code.toLowerCase().replace('-', ' ')), code);
assert.equal(P.normCode('zu kurz'), null);
const d = P.derive(code);
assert(/^sakura_[0-9a-f]{32}$/.test(d.topic) && !d.topic.includes(code.replace('-', '')), 'Kanal verrät den Code nicht');
assert.equal(P.open(d.key, P.seal(d.key, { a: 1 })).a, 1);
assert.equal(P.open(P.derive(P.newCode()).key, P.seal(d.key, { a: 1 })), null, 'falscher Schlüssel');
// Zeit-Abgleich
const now = 1e12;
assert.equal(P.expectedTime({ time: 10, playing: true, at: now - 2000 }, now), 12);
assert.equal(P.expectedTime({ time: 10, playing: false, at: now - 2000 }, now), 10);
assert.deepEqual(P.plan({ playing: true, time: 11.5 }, { playing: true, time: 10, at: now - 2000 }, now), null, 'kleine Abweichung: nichts tun');
assert.deepEqual(P.plan({ playing: true, time: 30 }, { playing: false, time: 12, at: now }, now), { playing: false, time: 12 });
(async () => {
  // Nachgebauter ntfy-Kanal: POST speichert, GET …/json liefert einen Strom
  const subs = new Map(), posted = [];
  const fetch = async (url, o = {}) => {
    const m = /ntfy\.sh\/([^/?]+)(\/json)?/.exec(url);
    if (o.method === 'POST') {
      posted.push(o.body);
      for (const push of subs.get(m[1]) || []) push(JSON.stringify({ event: 'message', message: o.body }) + '\n');
      return { status: 200, ok: true };
    }
    let push;
    const body = new ReadableStream({ start(c) { push = t => c.enqueue(new TextEncoder().encode(t)); push(JSON.stringify({ event: 'open' }) + '\n'); o.signal && o.signal.addEventListener('abort', () => { try { c.close(); } catch {} }); } });
    subs.set(m[1], [...(subs.get(m[1]) || []), t => push(t)]);
    return { ok: true, status: 200, body };
  };
  const got = { a: [], b: [] };
  const a = new P.Party({ code, fetch, onMessage: x => got.a.push(x) });
  const b = new P.Party({ code: code.toLowerCase(), fetch, onMessage: x => got.b.push(x) });
  a.listen(); b.listen();
  await new Promise(r => setTimeout(r, 20));
  await a.send({ t: 'state', url: 'https://video.example/v/1', playing: true, time: 42 });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(got.b.length, 1); assert.equal(got.b[0].time, 42); assert.equal(got.b[0].url, 'https://video.example/v/1');
  assert.equal(got.a.length, 0, 'eigene Nachricht nicht zurück');
  assert.equal(b.people, 2, 'zwei im Raum');
  assert(posted.length && !posted.some(x => x.includes('video.example') || !x.startsWith('w1:')), 'ntfy sieht nur Verschlüsseltes');
  a.close(); await new Promise(r => setTimeout(r, 20));
  assert.equal(b.people, 1, 'nach dem Verlassen wieder allein');
  b.close();
  assert.throws(() => new P.Party({ code: 'kaputt', fetch }), /Raum-Code/);
  console.log('Gemeinsam schauen ok');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
