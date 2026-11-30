// Sync 2.0: Passwörter zwischen zwei Geräten über den echten Sync-Dienst-Code abgleichen (neu, ändern, löschen, doppelt)
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const P = require('../lib/passwords');
const Store = require('../lib/store');
const Sync = require('../lib/sync');
const key = crypto.randomBytes(32);
const safe = {
  isEncryptionAvailable: () => true,
  encryptString: t => { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv); const e = Buffer.concat([c.update(t, 'utf8'), c.final()]); return Buffer.concat([iv, c.getAuthTag(), e]); },
  decryptString: b => { const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'); }
};
(async () => {
  const { handle } = await import(path.join(__dirname, '..', '..', 'sync-server', 'netlify', 'functions', 'sync.mjs'));
  const blobs = new Map();
  const bs = { async get(k) { return blobs.has(k) ? JSON.parse(blobs.get(k)) : null; }, async setJSON(k, v) { blobs.set(k, JSON.stringify(v)); }, async delete(k) { blobs.delete(k); } };
  global.fetch = async (url, opt = {}) => { const m = /\/api\/sync\/([^/?]+)$/.exec(url); return handle(new Request(url, { method: opt.method || 'GET', headers: opt.headers, body: opt.body }), m[1], bs); };
  const dev = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pws'));
    const store = new Store(dir), vault = new P.Vault({ dir, safeStorage: safe }), sync = new Sync(store);
    sync.passwords = { list: () => vault.syncList(), apply: l => vault.applySync(l) };
    return { store, vault, sync };
  };
  const pc = dev(), handy = dev();
  pc.vault.upsert('https://login.example/a', 'ali', 'geheim1');
  const code = (await pc.sync.createCode()).code;
  // Server sieht kein Passwort im Klartext
  assert(![...blobs.values()].some(v => v.includes('geheim1')), 'nur verschlüsselt');
  assert(!JSON.stringify(pc.store.data).includes('geheim1'), 'nicht in sakura-data.json');
  await handy.sync.connectCode({ code });
  assert.deepEqual(handy.vault.list().map(e => [e.host, e.username]), [['login.example', 'ali']], 'Passwort kommt am Handy an');
  assert.equal(handy.vault.reveal(handy.vault.list()[0].id).password, 'geheim1');
  // Ändern am Handy → PC
  await new Promise(r => setTimeout(r, 5));
  handy.vault.update(handy.vault.list()[0].id, { password: 'neu2' });
  await handy.sync.syncNow(); await pc.sync.syncNow();
  assert.equal(pc.vault.reveal(pc.vault.list()[0].id).password, 'neu2', 'Änderung übernommen');
  // Gleiches Konto auf beiden Geräten getrennt gespeichert → nur einmal
  await new Promise(r => setTimeout(r, 5));
  pc.vault.upsert('https://shop.example/', 'x@y.de', 'a1');
  await new Promise(r => setTimeout(r, 5));
  handy.vault.upsert('https://shop.example/', 'x@y.de', 'b2');
  await pc.sync.syncNow(); await handy.sync.syncNow(); await pc.sync.syncNow();
  for (const d of [pc, handy]) { const s = d.vault.list().filter(e => e.host === 'shop.example'); assert.equal(s.length, 1, 'keine Doppelten'); assert.equal(d.vault.reveal(s[0].id).password, 'b2', 'neuester gewinnt'); }
  // Löschen am PC → Handy, und es kommt nicht zurück
  pc.vault.remove(pc.vault.list().find(e => e.host === 'login.example').id);
  await pc.sync.syncNow(); await handy.sync.syncNow(); await pc.sync.syncNow();
  assert(!handy.vault.list().some(e => e.host === 'login.example'), 'gelöscht am Handy');
  assert(!pc.vault.list().some(e => e.host === 'login.example'), 'bleibt gelöscht');
  // Zwei-Faktor-Schlüssel reist mit (PC → Handy), Code ist auf beiden Geräten gleich, Entfernen kommt auch an
  await new Promise(r => setTimeout(r, 5));
  const shop = pc.vault.list().find(e => e.host === 'shop.example');
  assert.equal(pc.vault.setTotp(shop.id, 'JBSW Y3DP EHPK 3PXP'), true);
  assert.notEqual(pc.vault.setTotp(shop.id, 'kein schlüssel'), true, 'ungültiger Schlüssel abgelehnt');
  await pc.sync.syncNow(); await handy.sync.syncNow(); await pc.sync.syncNow();
  const hs = handy.vault.list().find(e => e.host === 'shop.example');
  assert(hs.totp, 'Schlüssel am Handy');
  assert.equal(handy.vault.totpCode(hs.id).code, pc.vault.totpCode(shop.id).code, 'gleicher Code');
  assert.deepEqual(handy.vault.totpAccountsFor('https://shop.example/login').map(a => a.id), [hs.id]);
  assert.equal(handy.vault.totpCode(hs.id, 'https://andere.example/'), null, 'nur auf der richtigen Seite');
  await new Promise(r => setTimeout(r, 5));
  pc.vault.setTotp(shop.id, '');
  await pc.sync.syncNow(); await handy.sync.syncNow();
  assert(!handy.vault.list().find(e => e.host === 'shop.example').totp, 'Entfernen kommt an');
  // Passwort-Abgleich aus → Gerät reicht Passwörter unverändert weiter
  handy.store.setPrefs({ passwordSync: false });
  const before = handy.vault.list().length;
  await new Promise(r => setTimeout(r, 5));
  pc.vault.upsert('https://neu.example/', 'n', 'n1');
  await pc.sync.syncNow(); await handy.sync.syncNow(); await pc.sync.syncNow();
  assert.equal(handy.vault.list().length, before, 'Handy übernimmt nichts, wenn aus');
  assert(pc.vault.list().some(e => e.host === 'neu.example'), 'PC behält seine');
  for (const d of [pc, handy]) clearInterval(d.sync._interval);
  console.log('Passwort-Abgleich ok');
  process.exit(0);
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
