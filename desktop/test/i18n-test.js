// Sprachen: Wörterbücher vollständig, Platzhalter, Muster, Auswahl der Sprache
const assert = require('assert');
const fs = require('fs'), path = require('path');
const I = require('../pages/i18n');
assert.equal(I.pick('auto', 'de-DE'), 'de'); assert.equal(I.pick(null, 'fr-FR'), 'fr'); assert.equal(I.pick(null, 'ja-JP'), 'en', 'nicht unterstützt → Englisch');
assert.equal(I.pick('ru', 'de-DE'), 'ru');
const en = require('../pages/lang/en.js');
const keys = Object.keys(en);
for (const code of I.CODES.filter(c => c !== 'de')) {
  const d = require(`../pages/lang/${code}.js`);
  assert.deepEqual(Object.keys(d).sort(), keys.slice().sort(), code + ': gleiche Texte wie Englisch');
  for (const [k, v] of Object.entries(d)) {
    assert(v && typeof v === 'string', code + ': leer ' + k);
    const need = new Set(k.match(/\{\d\}/g) || []), got = new Set(v.match(/\{\d\}/g) || []);
    for (const p of got) assert(need.has(p), `${code}: fremder Platzhalter ${p} in „${k}“`);
  }
}
I.use('en', en);
assert.equal(I.tr('Neuer Tab'), 'New tab');
assert.equal(I.tr('  Neuer Tab \n'), '  New tab \n', 'Leerraum bleibt');
assert.equal(I.tr('Cache von example.com geleert'), 'Cache of example.com cleared', 'Muster');
assert.equal(I.tr('KI · klickt (bei 10, 20)'), 'AI · clicks (at 10, 20)', 'verschachtelt');
assert.equal(I.tr('Die Erweiterung konnte nicht geladen werden: kaputt'), 'The extension could not be loaded: kaputt', 'Anfang');
assert.equal(I.tr('Irgendwas Unbekanntes'), null);
assert.equal(I.t('{0} ist jetzt live', 'Lea'), 'Lea is live now');
assert(I.t('Erkläre mir das bitte kurz auf Deutsch:\n\n{0}\n\n(Quelle: {1})', 'x', 'y').startsWith('Please explain this briefly in English'));
I.use('de');
assert.equal(I.tr('Neuer Tab'), null, 'Deutsch: nichts ersetzen');
// Android bekommt dieselben Dateien
const A = path.join(__dirname, '..', '..', 'android', 'app', 'src', 'main', 'assets');
for (const f of ['i18n.js', ...I.CODES.filter(c => c !== 'de').map(c => 'lang/' + c + '.js')]) {
  assert.equal(fs.readFileSync(path.join(A, f), 'utf8'), fs.readFileSync(path.join(__dirname, '..', 'pages', f), 'utf8'), f + ' nach Android kopieren!');
}
console.log('Sprachen ok:', I.CODES.join(', '));
{ const I2 = require('../pages/i18n'); I2.use('en', require('../pages/lang/en.js'));
  assert.equal(I2.tr('Jahreszeiten – wechselt von selbst'), 'Seasons – changes by itself', 'kein „of“ aus „{0} von {1}“');
  assert.equal(I2.tr('Strg+Umschalt+T'), 'Ctrl+Shift+T', 'Tastenkürzel');
  assert.equal(I2.tr('irgendwas von etwas'), null); I2.use('de'); }
