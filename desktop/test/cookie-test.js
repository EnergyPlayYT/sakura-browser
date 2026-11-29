// Cookie-Banner ablehnen: nachgebaute Banner in einem echten Chromium (wird übersprungen, wenn Playwright fehlt)
const assert = require('assert');
const fs = require('fs'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '..', 'assets', 'cookie-reject.js'), 'utf8');
const A = path.join(__dirname, '..', '..', 'android', 'app', 'src', 'main', 'assets', 'cookie-reject.js');
assert.equal(fs.readFileSync(A, 'utf8'), code, 'cookie-reject.js nach Android kopieren!');
let chromium;
try { ({ chromium } = require('playwright')); } catch { console.log('Cookie-Banner: Playwright fehlt, Browser-Test übersprungen'); process.exit(0); }

const CASES = [
  ['OneTrust', `<div id="onetrust-banner-sdk"><button id="onetrust-accept-btn-handler" onclick="r='accept'">Alle akzeptieren</button><button id="onetrust-reject-all-handler" onclick="r='reject'">Alle ablehnen</button></div>`, 'reject'],
  ['Text in Cookie-Box', `<div class="cookie-notice"><a href="/x" onclick="r='nav';return false">Alle ablehnen</a><button onclick="r='accept'">Akzeptieren</button><button onclick="r='reject'">Nur notwendige Cookies</button></div>`, 'reject'],
  ['Fremder Ablehnen-Knopf', `<div class="comments"><button onclick="r='wrong'">Ablehnen</button></div>`, undefined],
  ['Unsichtbar', `<div class="consent" style="display:none"><button onclick="r='hidden'">Reject all</button></div>`, undefined],
  ['Später eingeblendet', `<script>setTimeout(()=>{document.body.insertAdjacentHTML('beforeend','<div id="cmp-box"><button onclick="r=\\'reject\\'">Reject all</button></div>')},600)</script>`, 'reject'],
  ['Shadow-DOM', `<div id="usercentrics-root"></div><script>const s=document.querySelector('#usercentrics-root').attachShadow({mode:'open'});s.innerHTML='<div class="banner"><button onclick="window.r=\\'accept\\'">OK</button><button data-testid="uc-deny-all-button" onclick="window.r=\\'reject\\'">Ablehnen</button></div>'</script>`, 'reject'],
  ['Borlabs 2', `<div id="BorlabsCookieBox"><div class="_brlbs-bar"><a class="_brlbs-btn" href="#" onclick="r='accept';return false">Alle akzeptieren</a><p class="_brlbs-refuse"><a href="#" data-cookie-refuse onclick="r='reject';return false">Ablehnen</a></p></div></div>`, 'reject'],
  ['Dialog ohne Namen', `<div role="dialog" aria-modal="true" class="x1"><h2>Privatsphäre-Einstellungen</h2><p>Wir nutzen Cookies.</p><button onclick="r='accept'">Alle akzeptieren</button><button onclick="r='reject'">Ablehnen</button></div>`, 'reject'],
  ['Fremder Dialog', `<div role="dialog" class="x1"><p>Freundschaftsanfrage</p><button onclick="r='wrong'">Ablehnen</button></div>`, undefined],
  ['Unbekanntes Shadow-DOM', `<div id="xyz"></div><script>const t=document.querySelector('#xyz').attachShadow({mode:'open'});t.innerHTML='<div class="brlbs-cmpnt-dialog"><button onclick="window.r=\\'accept\\'">Alle akzeptieren</button><button onclick="window.r=\\'reject\\'">Ablehnen</button></div>'</script>`, 'reject']
];
(async () => {
  const b = await chromium.launch();
  for (const [name, html, want] of CASES) {
    const pg = await b.newPage();
    await pg.setContent(`<body>${html}<script>var r;</script></body>`);
    await pg.evaluate(code);
    await pg.waitForTimeout(want === 'reject' && /Später/.test(name) ? 1200 : 400);
    assert.equal(await pg.evaluate(() => window.r), want, name);
    await pg.close();
  }
  // Gemeldete Seite (gründlicher Modus): „Auswahl speichern“ zählt, sonst nicht
  const save = `<div class="cookie-box"><button onclick="r='accept'">Alle akzeptieren</button><button onclick="r='save'">Auswahl speichern</button></div>`;
  for (const [hard, want] of [[false, undefined], [true, 'save']]) {
    const pg = await b.newPage();
    await pg.setContent(`<body>${save}<script>var r;</script></body>`);
    await pg.evaluate((hard ? 'window.__sakuraCookieHard = true;' : '') + code); await pg.waitForTimeout(400);
    assert.equal(await pg.evaluate(() => window.r), want, 'Auswahl speichern, gründlich=' + hard);
    await pg.close();
  }
  // Gemeldete Seite ohne passenden Knopf: Banner und Abdunklung ausblenden, Scrollen wieder frei
  { const pg = await b.newPage();
    await pg.setContent(`<body style="overflow:hidden;height:3000px"><div id="dim" style="position:fixed;inset:0;background:#0008;z-index:99"></div><div class="xyz" style="position:fixed;left:0;right:0;bottom:0;height:300px;background:#fff;z-index:100"><p>Wir verwenden Cookies für Statistik.</p><button onclick="r='accept'">Okay!</button></div><header style="position:fixed;top:0;height:50px;width:100%">Menü</header></body>`);
    await pg.evaluate('window.__sakuraCookieHard = true;' + code); await pg.waitForTimeout(3900);
    const st = await pg.evaluate(() => [getComputedStyle(document.querySelector('.xyz')).display, getComputedStyle(document.querySelector('#dim')).display, getComputedStyle(document.body).overflow, getComputedStyle(document.querySelector('header')).display, window.r]);
    assert.deepEqual(st, ['none', 'none', 'auto', 'block', undefined], 'Banner ausgeblendet, Kopfzeile bleibt, nichts akzeptiert');
    await pg.close(); }
  // Ohne Meldung bleibt so ein Banner unangetastet
  { const pg = await b.newPage();
    await pg.setContent(`<body><div class="xyz" style="position:fixed;left:0;right:0;bottom:0;height:300px;z-index:100"><p>Wir verwenden Cookies.</p><button>Okay!</button></div></body>`);
    await pg.evaluate(code); await pg.waitForTimeout(3900);
    assert.equal(await pg.evaluate(() => getComputedStyle(document.querySelector('.xyz')).display), 'block'); await pg.close(); }
  await b.close();
  // Wöchentliches Eintragen der Meldungen
  { const { merge } = require('../../.github/scripts/cookie-reports.js');
    let r = merge(code, ['beispiel.de', 'kaputt..de', 'shop.example.com']);
    assert.deepEqual(r.added, ['beispiel.de', 'shop.example.com']);
    r = merge(r.text, ['beispiel.de', 'neu.de']); assert.deepEqual(r.added, ['neu.de']);
    const hardList = new Function(r.text.match(/const HARD = (\[[\s\S]*?\]);/)[1].replace(/\/\*HARD-(START|END)\*\//g, '') ? 'return ' + r.text.match(/const HARD = (\[[\s\S]*?\]);/)[1] : 'return []')();
    assert.deepEqual(hardList, ['beispiel.de', 'neu.de', 'shop.example.com'], 'Liste bleibt gültiges JavaScript'); }
  console.log('Cookie-Banner ok, ' + (CASES.length + 4) + ' Fälle');
})().catch(e => { console.error(e.message); process.exit(1); });
