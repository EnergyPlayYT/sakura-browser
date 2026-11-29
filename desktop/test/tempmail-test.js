// Wegwerf-E-Mail: Adresse anlegen, Anmelde-Token, Posteingang, Nachricht nur als Text, Token erneuern
const assert = require('assert');
const { TempMail } = require('../lib/tempmail');
const store = { data: {}, save() {} };
const calls = [];
let tokenOk = true, gone = false;
const res = (status, body) => ({ ok: status < 300, status, json: async () => body });
const fetch = async (url, o) => {
  const path = url.replace('https://api.mail.tm', ''); calls.push(o.method + ' ' + path);
  if (path === '/domains') return res(200, { 'hydra:member': [{ domain: 'mail.example' }] });
  if (path === '/accounts') return res(201, { id: 'acc' });
  if (path === '/token' && gone && JSON.parse(o.body).address === gone) return res(401, {});
  if (path === '/token') { tokenOk = true; return res(200, { token: 'T1' }); }
  if (!tokenOk) return res(401, {});
  assert.equal(o.headers.Authorization, 'Bearer T1');
  if (path === '/messages') return res(200, { 'hydra:member': [{ id: 'm1', from: { address: 'shop@x.de' }, subject: 'Bestätige deine Adresse', intro: 'Hallo', createdAt: '2026-11-27T10:00:00Z' }] });
  if (path === '/messages/m1') return res(200, { id: 'm1', from: { address: 'shop@x.de' }, subject: 'Bestätige', html: ['<p>Klick <a href="https://x.de/ok?t=1">hier</a></p><script>böse()</script>'] });
  return res(404, {});
};
(async () => {
  const tm = new TempMail({ store, fetch });
  const info = await tm.create();
  assert.match(info.address, /^sakura\.[a-z0-9]{10}@mail\.example$/);
  assert(store.data.tempMail.password.length === 24);
  const inbox = await tm.inbox(); assert.equal(inbox[0].subject, 'Bestätige deine Adresse');
  const m = await tm.message('m1'); assert(!m.text.includes('<') && !m.text.includes('böse'), 'nur Text'); assert.deepEqual(m.links, ['https://x.de/ok?t=1']);
  assert.equal(await tm.message('../böse'), null);
  tokenOk = false; const again = await tm.inbox(); assert.equal(again.length, 1, 'Token wird erneuert');
  const old = tm.info().address; tokenOk = false; gone = old;
  const r = await tm.inbox().catch(e => e); gone = false;
  assert.deepEqual(r, [], 'abgelaufene Adresse: kein Fehler'); assert(tm.renewed); assert.notEqual(tm.info().address, old, 'neue Adresse');
  tm.forget(); assert.equal(tm.info(), null); assert.deepEqual(await tm.inbox(), []);
  // mail.tm lehnt die Anmeldung ab → Ausweichen auf mail.gw
  const st2 = { data: {}, save() {} };
  const tm2 = new TempMail({ store: st2, fetch: async (url, o) => {
    const gw = url.startsWith('https://api.mail.gw'), p = url.replace(/^https:\/\/api\.mail\.(tm|gw)/, '');
    if (p === '/domains') return res(200, { 'hydra:member': [{ domain: 'privat.example', isPrivate: true }, { domain: gw ? 'gw.example' : 'tm.example', isActive: true }] });
    if (p === '/accounts') return res(201, {});
    if (p === '/token') return gw ? res(200, { token: 'G' }) : res(401, {});
    return res(200, { 'hydra:member': [] });
  } });
  const i3 = await tm2.create();
  assert.match(i3.address, /@gw\.example$/, 'Ausweichdienst, keine private Domain'); assert.equal(st2.data.tempMail.api, 'https://api.mail.gw');
  // Netz-Aussetzer („fetch failed“): einmal wiederholen, dann verständliche Meldung
  let fails = 1;
  const tm3 = new TempMail({ store: st2, fetch: async u => { if (fails-- > 0) throw new TypeError('fetch failed'); return { ok: true, status: 200, json: async () => ({ 'hydra:member': [] }) }; } });
  assert.deepEqual(await tm3.inbox(), [], 'zweiter Versuch klappt');
  const tm4 = new TempMail({ store: st2, fetch: async () => { throw new TypeError('fetch failed'); } });
  await assert.rejects(tm4.inbox(), /Keine Verbindung zum E-Mail-Dienst/);
  // Dienst der Adresse antwortet nicht (mail.gw weg): automatisch neue Adresse bei mail.tm
  { const st = { data: { tempMail: { address: 'a@gw.example', password: 'p', token: 'T', api: 'https://api.mail.gw' } }, save() {} };
    const tm5 = new TempMail({ store: st, fetch: async (u, o) => {
      if (u.startsWith('https://api.mail.gw')) throw new TypeError('net::ERR_CONNECTION_REFUSED');
      const p = u.replace('https://api.mail.tm', '');
      const res = (status, body) => ({ ok: status < 300, status, json: async () => body });
      if (p === '/domains') return res(200, { 'hydra:member': [{ domain: 'tm.example', isActive: true }] });
      if (p === '/accounts') return res(201, {});
      if (p === '/token') return JSON.parse(o.body).address === 'a@gw.example' ? res(401, {}) : res(200, { token: 'N' });
      return res(200, { 'hydra:member': [] });
    } });
    assert.deepEqual(await tm5.inbox(), []); assert.equal(tm5.renewed, 'down'); assert.match(tm5.info().address, /@tm\.example$/);
    assert.equal(st.data.tempMail.api, 'https://api.mail.tm');
    // gleiche Adresse geht über den anderen Zugang (mail.tm/mail.gw teilen die Konten): Adresse und Post bleiben
    const st3 = { data: { tempMail: { address: 'x@euploading.com', password: 'pw', token: 'T', api: 'https://api.mail.gw' } }, save() {} };
    const tm7 = new TempMail({ store: st3, fetch: async (u, o) => {
      if (u.startsWith('https://api.mail.gw')) throw new TypeError('net::ERR_CONNECTION_REFUSED');
      const res = (status, body) => ({ ok: status < 300, status, json: async () => body });
      if (u.endsWith('/token')) return JSON.parse(o.body).address === 'x@euploading.com' ? res(200, { token: 'TM' }) : res(401, {});
      return res(200, { 'hydra:member': [{ id: 'm1', subject: 'Hallo', from: { address: 'a@b.de' }, createdAt: '2026-01-01T00:00:00Z' }] });
    } });
    const l7 = await tm7.inbox();
    assert.equal(l7[0].subject, 'Hallo', 'Post kommt über mail.tm'); assert.equal(st3.data.tempMail.address, 'x@euploading.com', 'Adresse bleibt');
    assert.equal(st3.data.tempMail.api, 'https://api.mail.tm'); assert(!tm7.renewed);
    // beide weg: Fehler bleibt sichtbar, alte Adresse bleibt
    const st2b = { data: { tempMail: { address: 'b@gw.example', password: 'p', token: 'T', api: 'https://api.mail.gw' } }, save() {} };
    const tm6 = new TempMail({ store: st2b, fetch: async () => { throw new TypeError('down'); } });
    await assert.rejects(tm6.inbox(), /Keine Verbindung/); assert.equal(st2b.data.tempMail.address, 'b@gw.example'); }
  // frisches Konto: Anmeldung erst beim dritten Versuch erfolgreich
  { let n = 0; const st = { data: {}, save() {} };
    const tm8 = new TempMail({ store: st, fetch: async (u, o) => {
      const res = (status, body) => ({ ok: status < 300, status, json: async () => body });
      if (u.endsWith('/domains')) return res(200, [{ domain: 'euploading.com', isActive: true }]);
      if (u.endsWith('/accounts')) return res(201, {});
      if (u.endsWith('/token')) return ++n < 3 ? res(401, {}) : res(200, { token: 'OK' });
      return res(200, []);
    } }); tm8.fast = true;
    const i8 = await tm8.create(); assert.match(i8.address, /@euploading\.com$/); assert.equal(st.data.tempMail.token, 'OK'); assert.equal(n, 3); }
  // mail.tm lehnt ab (401), mail.gw antwortet nicht → Guerrilla Mail
  { const st = { data: {}, save() {} }; const seen = [];
    const tm9 = new TempMail({ store: st, fetch: async (u, o) => {
      const res = (status, body) => ({ ok: status < 300, status, json: async () => body });
      if (u.startsWith('https://api.mail.gw')) throw new TypeError('net::ERR_CONNECTION_REFUSED');
      if (u.startsWith('https://api.mail.tm')) return u.endsWith('/domains') ? res(200, [{ domain: 'euploading.com', isActive: true }]) : res(401, {});
      const q = new URL(u).searchParams; seen.push(q.get('f'));
      if (q.get('f') === 'get_email_address') return res(200, { email_addr: 'abc@sharklasers.com', sid_token: 'S1' });
      if (q.get('f') === 'get_email_list') { assert.equal(q.get('sid_token'), 'S1'); return res(200, { email: 'abc@sharklasers.com', sid_token: 'S2', list: [{ mail_id: '7', mail_from: 'shop@x.de', mail_subject: 'Code 1234', mail_excerpt: 'Dein Code', mail_timestamp: '1700000000', mail_read: '0' }] }); }
      if (q.get('f') === 'fetch_email') return res(200, { mail_id: '7', mail_from: 'shop@x.de', mail_subject: 'Code 1234', mail_body: '<p>Dein Code: 1234</p><a href="https://x.de/ok">Bestätigen</a>' });
      return res(404, {});
    } }); tm9.fast = true;
    const i9 = await tm9.create(); assert.equal(i9.address, 'abc@sharklasers.com');
    const l9 = await tm9.inbox(); assert.equal(l9[0].subject, 'Code 1234'); assert.equal(st.data.tempMail.sid, 'S2', 'Sitzungsschlüssel wird erneuert');
    const m9 = await tm9.message('7'); assert(m9.text.includes('Dein Code: 1234')); assert.deepEqual(m9.links, ['https://x.de/ok']);
    // Fehlermeldung nennt den Dienst
    const tm10 = new TempMail({ store: { data: {}, save() {} }, fetch: async u => { if (u.includes('guerrilla') || u.includes('mail.gw')) throw new TypeError('weg'); return { ok: u.endsWith('/domains'), status: u.endsWith('/domains') ? 200 : 401, json: async () => [{ domain: 'e.com', isActive: true }] }; } }); tm10.fast = true;
    await assert.rejects(tm10.create(), /api\.mail\.tm: Der E-Mail-Dienst antwortet gerade nicht \(401\)/); }
  // HTML-Mails: gefährliches raus, Bilder erst auf Wunsch
  { const { blockImages, mailHtml } = require('../lib/tempmail');
    const raw = '<script>alert(1)</script><p onclick="x()">Hi</p><img src="https://track.example/p.gif"><div style="background:url(https://t.example/a.png)">x</div><a href="javascript:evil()">l</a><meta http-equiv="refresh" content="0;url=https://evil"><iframe src="https://evil"></iframe>';
    const safe = mailHtml(raw);
    assert(!/script|onclick|javascript:|http-equiv|iframe/i.test(safe), safe);
    const b = blockImages(safe); assert.equal(b.blocked, 2); assert(!/\ssrc=/.test(b.html) && !/url\(https/.test(b.html), b.html);
    assert(b.html.includes('data-sakura-src="https://track.example/p.gif"')); }
  console.log('Wegwerf-E-Mail ok');
})().catch(e => { console.error(e); process.exit(1); });
