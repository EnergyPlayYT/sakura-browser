// Lesezeichen aufräumen: Doppelte trotz www/Schrägstrich/utm, tote Links nur bei 404/410/unbekannter Adresse
const assert = require('assert');
const C = require('../lib/bmclean');
assert.equal(C.normUrl('http://www.Beispiel.de/seite/?utm_source=x#oben'), C.normUrl('https://beispiel.de/seite'));
assert.notEqual(C.normUrl('https://a.de/?id=1'), C.normUrl('https://a.de/?id=2'));
const list = [
  { id: '1', url: 'https://wiki.de/kirsche', title: 'Kirsche', createdAt: 5 },
  { id: '2', url: 'https://www.wiki.de/kirsche/', title: 'Kirsche 2', createdAt: 1 },
  { id: '3', url: 'https://wiki.de/kirsche?utm_medium=x', title: 'Kirsche 3', createdAt: 9, folder: 'Garten' },
  { id: '4', url: 'https://weg.de/', title: 'Weg' },
  { id: '5', url: 'https://gibtsnicht.invalid/', title: 'Nirgends' },
  { id: '6', url: 'https://langsam.de/', title: 'Langsam' },
  { id: '7', url: 'https://gesperrt.de/', title: 'Gesperrt' }
];
const d = C.duplicates(list);
assert.equal(d.length, 1); assert.equal(d[0].keep.id, '3', 'Eintrag mit Ordner bleibt'); assert.deepEqual(d[0].remove.map(b => b.id).sort(), ['1', '2']);
(async () => {
  const methods = [];
  const fetch = async (url, o) => {
    methods.push(new URL(url).hostname + ':' + o.method);
    if (url.includes('weg.de')) return { status: 404 };
    if (url.includes('invalid')) { const e = new TypeError('fetch failed'); e.cause = { code: 'ENOTFOUND' }; throw e; }
    if (url.includes('langsam')) return new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(new Error('abgebrochen'))));
    if (url.includes('gesperrt')) return { status: o.method === 'HEAD' ? 405 : 200 };
    return { status: 200 };
  };
  const dead = await C.deadLinks(list, fetch, { timeout: 200 });
  assert.deepEqual(dead.map(x => x.id).sort(), ['4', '5']);
  assert(methods.includes('gesperrt.de:GET'), 'HEAD verboten → GET');
  console.log('Lesezeichen aufräumen ok');
})().catch(e => { console.error(e); process.exit(1); });
