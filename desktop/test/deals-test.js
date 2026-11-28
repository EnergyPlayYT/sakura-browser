// Gaming-Deals: nur bekannte Läden, sichere Links, bald endende zuerst, höchstens 6
const assert = require('assert');
const { normalize, gameDeals } = require('../lib/deals');
const now = Date.parse('2026-11-28T12:00:00Z');
const raw = [
  { id: 1, title: 'Spiel A (Epic Games) Giveaway', platforms: 'PC, Epic Games Store', open_giveaway_url: 'https://www.gamerpower.com/open/a', end_date: '2026-12-05 23:59:00', worth: '$19.99', thumbnail: 'https://img/a.jpg', status: 'Active' },
  { id: 2, title: 'Spiel B', platforms: 'PC, Steam', open_giveaway_url: 'https://www.gamerpower.com/open/b', end_date: '2026-11-29 10:00:00', worth: 'N/A', thumbnail: 'javascript:x', status: 'Active' },
  { id: 3, title: 'Mobil C', platforms: 'Android', open_giveaway_url: 'https://x/c', end_date: 'N/A', status: 'Active' },
  { id: 4, title: 'Böse D', platforms: 'Steam', open_giveaway_url: 'javascript:alert(1)', status: 'Active' },
  { id: 5, title: 'Alt E', platforms: 'GOG', open_giveaway_url: 'https://x/e', status: 'Expired' },
  { id: 6, title: 'Prime F', platforms: 'PC, Prime Gaming', open_giveaway_url: 'https://x/f', end_date: 'N/A', status: 'Active' }
];
const l = normalize(raw, now);
assert.deepEqual(l.map(g => g.id), ['2', '1', '6'], 'bald endende zuerst, ohne Handy/unsicher/abgelaufen');
assert.equal(l[1].title, 'Spiel A'); assert.equal(l[1].store, 'Epic'); assert.equal(l[1].worth, '$19.99');
assert.equal(l[0].image, '', 'nur https-Bilder'); assert.equal(l[0].worth, '');
assert.equal(l[2].store, 'Prime');
assert.deepEqual(normalize(null), []);
(async () => {
  let calls = 0;
  const f = async () => { calls++; return { ok: true, json: async () => raw }; };
  await gameDeals(f, now); await gameDeals(f, now + 3600e3);
  assert.equal(calls, 1, 'zwischengespeichert');
  console.log('Gaming-Deals ok');
})().catch(e => { console.error(e); process.exit(1); });
