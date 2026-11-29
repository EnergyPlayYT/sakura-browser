// Sammelstelle für gemeldete Cookie-Banner (sync-server/netlify/functions/report.mjs)
const assert = require('assert');
const path = require('path');
(async () => {
  const { handle } = await import(path.join(__dirname, '..', '..', 'sync-server', 'netlify', 'functions', 'report.mjs'));
  const mem = {}; const store = { get: async k => mem[k] ? JSON.parse(mem[k]) : null, setJSON: async (k, v) => { mem[k] = JSON.stringify(v); } };
  const post = body => handle(new Request('https://x/api/report', { method: 'POST', body: JSON.stringify(body) }), store);
  assert.equal((await post({ kind: 'cookie', host: 'www.Beispiel.de', v: '1.0.1' })).status, 200);
  assert.equal((await post({ kind: 'cookie', host: 'beispiel.de' })).status, 200);
  assert.equal((await post({ kind: 'cookie', host: 'kaputt' })).status, 400, 'nur echte Seitennamen');
  assert.equal((await post({ kind: 'cookie', host: 'a.de/<script>' })).status, 400);
  assert.equal((await post({ kind: 'spam', host: 'x.de' })).status, 400);
  const list = await (await handle(new Request('https://x/api/report'), store)).json();
  assert.deepEqual(list.hosts.map(h => [h.host, h.count]), [['beispiel.de', 2]]);
  assert(!JSON.stringify(mem).match(/ip|user|agent/i), 'nur Seitenname, Anzahl, Zeit und Version');
  console.log('Meldestelle ok');
})().catch(e => { console.error(e); process.exit(1); });
