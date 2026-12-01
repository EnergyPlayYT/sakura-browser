// Suchvorschläge: Adresse für die Abfrage und Lesen der Antwort
const assert = require('assert');
const S = require('../lib/searchsuggest');
assert.strictEqual(S.suggestUrl('google', 'sakura blüte', 'de'), 'https://suggestqueries.google.com/complete/search?client=firefox&hl=de&q=sakura%20bl%C3%BCte');
assert.ok(S.suggestUrl('duckduckgo', 'wetter').startsWith('https://duckduckgo.com/ac/'));
assert.strictEqual(S.suggestUrl('startpage', 'wetter'), null, 'Startpage ohne Vorschläge');
assert.strictEqual(S.suggestUrl('google', 'a'), null, 'zu kurz');
assert.strictEqual(S.suggestUrl('google', 'github.com'), null, 'Adresse');
assert.strictEqual(S.suggestUrl('google', 'https://x.de/a b'), null);
assert.strictEqual(S.suggestUrl('google', 'localhost:3000'), null);
assert.ok(S.suggestUrl('google', 'node.js tutorial'), 'mit Leerzeichen ist eine Suche');
assert.deepStrictEqual(S.parseSuggest('["wett",["wetter","Wetter","wetter morgen",5,"wett"]]', 'wett'), ['wetter', 'wetter morgen']);
assert.deepStrictEqual(S.parseSuggest('kaputt', 'x'), []);
assert.deepStrictEqual(S.parseSuggest('["a",["1","2","3","4","5","6","7"]]', 'a').length, 5);
console.log('Suchvorschläge ok');
