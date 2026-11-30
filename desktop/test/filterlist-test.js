// Große Filterlisten (wie uBlock Origin): Netzwerk-Regeln, Umleitungen, Popups, Ausblende-Regeln, Ausnahmen
const assert = require('assert');
const os = require('os'), fs = require('fs'), path = require('path');
const AdBlocker = require('../lib/adblock');
const { ElectronBlocker } = require('@ghostery/adblocker-electron');

const prefs = { adblock: true, adblockAllow: ['erlaubt.de'] };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fl-'));
const b = new AdBlocker({ store: { data: {}, prefs: () => prefs }, baseDir: path.join(__dirname, '..', 'assets'), userDir: dir });
b.engine = ElectronBlocker.parse([
  '||werbung-cdn.example^$script,third-party',
  '/popunder.js$script',
  '||popup-werbung.example^$popup',
  '##.werbe-flaeche',
  'aniworld.to##.player-overlay-ad',
  '@@||werbung-cdn.example/erlaubt.js$script'
].join('\n'), { loadCosmeticFilters: true });
b.popupEngine = ElectronBlocker.parse(AdBlocker.popupRules('||popup-werbung.example^$popup\n||nur-skript.example^$script\n/go/klick$popup,third-party'), {});
assert.strictEqual(AdBlocker.popupRules('||a.example^$popup\n||b.example^$script\n##.x$popup'), '||a.example^');

// Netzwerk
assert.deepStrictEqual(b.matchRequest('https://werbung-cdn.example/a.js', 'script', 'https://aniworld.to/'), { cancel: true });
assert.strictEqual(b.matchRequest('https://werbung-cdn.example/erlaubt.js', 'script', 'https://aniworld.to/'), null, 'Ausnahme-Regel');
assert.deepStrictEqual(b.matchRequest('https://cdn.irgendwo.example/x/popunder.js', 'script', 'https://aniworld.to/'), { cancel: true });
assert.strictEqual(b.matchRequest('https://aniworld.to/app.js', 'script', 'https://aniworld.to/'), null);
// Popups
assert.strictEqual(b.isPopupAd('https://popup-werbung.example/go', 'https://aniworld.to/'), true);
assert.strictEqual(b.isPopupAd('https://login.example/', 'https://aniworld.to/'), false);
assert.strictEqual(b.isPopupAd('https://fremd.example/go/klick?x=1', 'https://aniworld.to/'), true);
assert.strictEqual(b.isPopupAd('https://werbung-cdn.example/landing', 'https://aniworld.to/'), false, 'Skript-Regel gilt nicht für Fenster');
// Ausblende-Regeln: allgemein (über Klassen der Seite) und nur für eine Seite
const first = b.cosmetics('https://aniworld.to/anime/x');
assert.ok(first.styles.includes('.player-overlay-ad'));
assert.ok(!b.cosmetics('https://andere-seite.example/').styles.includes('.player-overlay-ad'));
assert.ok(b.cosmetics('https://andere-seite.example/', { classes: ['werbe-flaeche'], ids: [], hrefs: [] }).styles.includes('.werbe-flaeche'));
// Ausnahmeliste und Schalter
assert.strictEqual(b.cosmetics('https://www.erlaubt.de/'), null);
prefs.adblock = false;
assert.strictEqual(b.cosmetics('https://aniworld.to/'), null);
prefs.adblock = true;

// Gespeicherte Fassung wird geladen, ohne etwas herunterzuladen
fs.writeFileSync(path.join(dir, 'filter-engine.bin'), Buffer.from(b.engine.serialize()));
fs.writeFileSync(path.join(dir, 'filter-engine.bin.popups'), Buffer.from(b.popupEngine.serialize()));
const b2 = new AdBlocker({ store: { data: {}, prefs: () => prefs }, baseDir: path.join(__dirname, '..', 'assets'), userDir: dir });
b2.loadEngine(() => { throw new Error('darf nicht laden'); }).then(e => {
  assert.ok(e);
  assert.deepStrictEqual(b2.matchRequest('https://werbung-cdn.example/a.js', 'script', 'https://aniworld.to/'), { cancel: true });
  assert.strictEqual(b2.isPopupAd('https://popup-werbung.example/go', 'https://aniworld.to/'), true);
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('Filterlisten ok');
}).catch(e => { console.error(e); process.exit(1); });
