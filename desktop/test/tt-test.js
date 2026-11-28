// Webseiten mit „Trusted Types“ (Chrome Web Store, Google, YouTube) blockieren innerHTML & Co. auch in Sakuras eigenen
// Einbauten – alles, was Sakura in fremde Seiten setzt, muss Element für Element gebaut werden.
const assert = require('assert');
const fs = require('fs'), path = require('path');
const files = ['preload-page.js', ...fs.readdirSync(path.join(__dirname, '..', 'assets')).filter(f => f.endsWith('.js')).map(f => 'assets/' + f)];
const bad = [];
for (const f of files) {
  const src = fs.readFileSync(path.join(__dirname, '..', f), 'utf8').split('\n');
  src.forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '');
    if (/\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML\(|document\.write\(|createContextualFragment\(/.test(code)) bad.push(`${f}:${i + 1}`);
  });
}
// readability.js (fremde Bibliothek, läuft nur im Lesemodus auf Sakuras eigener Seite) ist ausgenommen
assert.deepEqual(bad.filter(b => !/readability|readlist-grab/.test(b)), [], 'innerHTML in Webseiten-Einbauten: ' + bad.join(', '));
console.log('Trusted Types ok, ' + files.length + ' Dateien');
