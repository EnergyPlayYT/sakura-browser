// Aufgabenliste: anlegen, abhaken, löschen, Erledigte entfernen – und Abgleich zwischen zwei Geräten
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const Store = require('../lib/store');
const M = require('../lib/model');
const wait = ms => { const t = Date.now() + ms; while (Date.now() < t); }; // Änderungen in verschiedenen Millisekunden, wie in echt
const a = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'td1'))), b = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'td2')));
a.todoAdd('Hausaufgaben'); a.todoAdd('  '); a.todoAdd('Einkaufen');
assert.deepEqual(a.todos().map(t => t.text), ['Einkaufen', 'Hausaufgaben'], 'neueste oben, leere nicht');
const id = a.todos().find(t => t.text === 'Hausaufgaben').id;
wait(3); a.todoSet(id, { done: true });
assert.deepEqual(a.todos().map(t => [t.text, t.done]), [['Einkaufen', false], ['Hausaufgaben', true]], 'erledigte unten');
const sync = (x, y) => { const j = v => JSON.parse(JSON.stringify(v)); const srv = j(M.syncPayload(M.mergeData(x.syncedPart(), {}))); y.applySynced(j(M.mergeData(y.syncedPart(), srv))); x.applySynced(j(M.mergeData(x.syncedPart(), M.syncPayload(y.syncedPart())))); };
sync(a, b);
assert.deepEqual(b.todos().map(t => t.text), ['Einkaufen', 'Hausaufgaben'], 'am anderen Gerät');
wait(3); b.todoClearDone();
sync(b, a);
assert.deepEqual(a.todos().map(t => t.text), ['Einkaufen'], 'Erledigte überall weg');
a.todoSet(a.todos()[0].id, { deleted: true });
assert.equal(a.todos().length, 0);
assert(!JSON.stringify(a.data.todos).includes('Einkaufen'), 'gelöschter Text wird nicht aufgehoben');
console.log('Aufgabenliste ok');
