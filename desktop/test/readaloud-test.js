// Vorlesen: Haupttext finden (ohne Menüs/Fußzeile), in Sätze teilen, Steuerleiste erscheint
const assert = require('assert');
const fs = require('fs'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '..', 'assets', 'readaloud.js'), 'utf8');
assert.equal(code, fs.readFileSync(path.join(__dirname, '..', '..', 'android', 'app', 'src', 'main', 'assets', 'readaloud.js'), 'utf8'), 'Android-Kopie aktuell');
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('Vorlesen ok (Browser-Test übersprungen)'); process.exit(0); }
(async () => {
  const b = await chromium.launch(); const pg = await b.newPage();
  const long = 'Das ist ein sehr langer Satz, der viele Wörter hat, damit er zerteilt werden muss, weil Stimmen sonst abbrechen, und er geht noch weiter, immer weiter, bis er wirklich lang genug ist, um getrennt zu werden, ganz sicher.';
  await pg.setContent(`<html lang="de"><nav><p>Menü Startseite Kontakt Impressum Datenschutz</p></nav><article><h1>Kirschblüten</h1>
    <p>Die Kirschblüte ist in Japan ein Symbol für Vergänglichkeit. Jedes Jahr feiern Menschen das Hanami-Fest.</p><p>${long}</p></article><footer><p>© 2026 Alle Rechte vorbehalten und so weiter.</p></footer></html>`);
  await pg.evaluate(code);
  const r = JSON.parse(await pg.evaluate(() => window.__sakuraReadText()));
  assert.equal(r.lang, 'de');
  assert.equal(r.parts[0], 'Kirschblüten');
  assert(r.parts.includes('Die Kirschblüte ist in Japan ein Symbol für Vergänglichkeit.'));
  assert(!r.parts.some(p => /Impressum|Rechte vorbehalten/.test(p)), 'ohne Menü und Fußzeile');
  assert(r.parts.every(p => p.length <= 220), 'lange Sätze geteilt');
  // in einem Schritt, damit der Test-Browser ohne Stimmen nicht dazwischen von selbst beendet
  const st = await pg.evaluate(() => { if (!window.__sakuraRead) return null; const a = window.__sakuraRead(); const bar = !!document.querySelector('[data-sakura-read]'); const b = window.__sakuraRead(); return [a, bar, b, !document.querySelector('[data-sakura-read]')]; });
  if (st) assert.deepEqual(st, ['started', true, 'stopped', true]);
  await b.close();
  console.log('Vorlesen ok');
})().catch(e => { console.error(e); process.exit(1); });
