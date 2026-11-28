// AniList: Folge aus dem Seitentitel erkennen, Token aus der Weiterleitung, Fortschritt nur erhöhen
const assert = require('assert');
const A = require('../lib/anilist');
const p = t => { const r = A.parseEpisode(t); return r && [r.name, r.season, r.episode]; };
assert.deepEqual(p('Frieren – Folge 5'), ['Frieren', 1, 5]);
assert.deepEqual(p('Watch Frieren: Beyond Journey’s End Episode 12 - Crunchyroll'), ['Frieren: Beyond Journey’s End', 1, 12]);
assert.deepEqual(p('Solo Leveling Staffel 2 Folge 3 | AniWorld'), ['Solo Leveling', 2, 3]);
assert.deepEqual(p('One Piece E1071'), ['One Piece', 1, 1071]);
assert.equal(A.parseEpisode('Kochvideo – lecker'), null);
assert.deepEqual(A.tokenFromUrl('https://anilist.co/api/v2/oauth/pin#access_token=abc.def&token_type=Bearer&expires_in=100').token, 'abc.def');
assert.equal(A.tokenFromUrl('https://boese.example/api/v2/oauth/pin#access_token=x'), null, 'nur von AniList');
assert(A.SITES.test('www.crunchyroll.com') && !A.SITES.test('youtube.com'));
(async () => {
  const store = { data: {}, save() {} };
  const calls = [];
  let progress = 4;
  const fetch = async (url, o) => {
    const b = JSON.parse(o.body); calls.push(b);
    assert.equal(o.headers.Authorization, 'Bearer TOK');
    if (/Viewer/.test(b.query)) return { ok: true, status: 200, json: async () => ({ data: { Viewer: { name: 'Ali' } } }) };
    if (/Media\(/.test(b.query)) return { ok: true, status: 200, json: async () => ({ data: { Media: { id: 7, episodes: 12, title: { english: 'Frieren' }, mediaListEntry: { progress } } } }) };
    if (/SaveMediaListEntry/.test(b.query)) { progress = b.variables.p; return { ok: true, status: 200, json: async () => ({ data: { SaveMediaListEntry: { id: 1 } } }) }; }
  };
  const safe = { isEncryptionAvailable: () => true, encryptString: s => Buffer.from('X' + s), decryptString: b => b.toString().slice(1) };
  const a = new A.AniList({ store, fetch, safe });
  const i = await a.connect({ token: 'TOK', expires: Date.now() + 1e6 });
  assert.equal(i.name, 'Ali'); assert(!JSON.stringify(store.data).includes('"TOK"'), 'Token verschlüsselt');
  assert.equal(await a.watched('Frieren – Folge 5', 'www.youtube.com'), null, 'nur Anime-Seiten');
  const r = await a.watched('Frieren – Folge 5', 'www.crunchyroll.com');
  assert.match(r.text, /Folge 5 auf AniList eingetragen/); assert.equal(progress, 5);
  const r2 = await a.watched('Frieren – Folge 3', 'www.crunchyroll.com');
  assert(r2.skipped, 'nie zurücksetzen'); assert.equal(progress, 5);
  await a.watched('Frieren – Folge 12', 'www.crunchyroll.com');
  assert.equal(calls[calls.length - 1].variables.st, 'COMPLETED');
  a.logout(); assert.equal(a.connected, false);
  console.log('AniList ok');
})().catch(e => { console.error(e); process.exit(1); });
