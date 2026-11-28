// Streamer-Modus auf Webseiten: E-Mail, Telefon, IBAN werden markiert (unscharf), Jahreszahlen/Preise nicht; auch nachgeladener Text
const assert = require('assert');
const fs = require('fs'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '..', 'assets', 'streamer.js'), 'utf8');
assert(/^(obs64|.*)$/.test('x'));
const G = require('../lib/gaming');
assert.equal(G.findStreamer([{ name: 'TikTok LIVE Studio.exe' }]), 'TikTok LIVE Studio'); assert.equal(G.findStreamer([{ name: 'vmix64.exe' }]), 'vmix64');
assert.equal(G.findStreamer([{ name: 'chrome.exe' }]), null);
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('Streamer-Modus ok (Browser-Test übersprungen)'); process.exit(0); }
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage();
  await pg.setContent(`<p id="a">Schreib an ali.test@example.de oder ruf an: +49 170 1234567.</p><p id="b">Konto: DE89 3704 0044 0532 0130 00</p>
    <p id="c">Im Jahr 2026 kostet es 1.299,00 €, Bestellnummer 12-34.</p><textarea>max@mail.de</textarea>`);
  await pg.evaluate(code);
  const marked = await pg.evaluate(() => [...document.querySelectorAll('[data-sakura-blur]')].map(s => s.textContent));
  assert.deepEqual(marked, ['ali.test@example.de', '+49 170 1234567', 'DE89 3704 0044 0532 0130 00']);
  assert.equal(await pg.evaluate(() => document.getElementById('a').textContent), 'Schreib an ali.test@example.de oder ruf an: +49 170 1234567.', 'Text unverändert');
  await pg.evaluate(() => { const p = document.createElement('p'); p.textContent = 'Neu: lea@beispiel.com'; document.body.appendChild(p); });
  await pg.waitForTimeout(500);
  assert(await pg.evaluate(() => [...document.querySelectorAll('[data-sakura-blur]')].some(s => s.textContent === 'lea@beispiel.com')), 'nachgeladener Text');
  await pg.evaluate(code); // zweites Mal: nichts doppelt
  assert.equal(await pg.evaluate(() => document.querySelectorAll('[data-sakura-blur] [data-sakura-blur]').length), 0);
  await b.close();
  console.log('Streamer-Modus ok');
})().catch(e => { console.error(e); process.exit(1); });
