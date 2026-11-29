// Ersatzteile für Erweiterungen: Hintergrund wird eingehängt (MV3 klassisch/Modul, MV2), Ersatzteile verhalten sich wie Chrome
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { patchBackground } = require('../lib/extensions');
const mk = mf => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'ext')); fs.writeFileSync(path.join(d, 'manifest.json'), JSON.stringify(mf)); return d; };
const read = d => JSON.parse(fs.readFileSync(path.join(d, 'manifest.json'), 'utf8'));
// MV3 klassisch
let d = mk({ manifest_version: 3, name: 'A', version: '1', background: { service_worker: 'bg/main.js' } });
assert.equal(patchBackground(d), true);
assert.equal(read(d).background.service_worker, 'sakura-sw.js');
assert.equal(fs.readFileSync(path.join(d, 'sakura-sw.js'), 'utf8').trim(), "importScripts('/sakura-shims.js', '/bg/main.js');");
assert(fs.readFileSync(path.join(d, 'sakura-shims.js'), 'utf8').includes('contextMenus'));
patchBackground(d); assert.equal(read(d).background.sakura_original, 'bg/main.js', 'zweimal: bleibt richtig');
// MV3 Modul
d = mk({ manifest_version: 3, name: 'B', version: '1', background: { service_worker: 'sw.js', type: 'module' } });
patchBackground(d); assert.equal(fs.readFileSync(path.join(d, 'sakura-sw.js'), 'utf8'), "import '/sakura-shims.js';\nimport '/sw.js';\n");
// MV2
d = mk({ manifest_version: 2, name: 'C', version: '1', background: { scripts: ['a.js', 'b.js'] } });
patchBackground(d); assert.deepEqual(read(d).background.scripts, ['sakura-shims.js', 'a.js', 'b.js']);
// ohne Hintergrund: nichts tun
d = mk({ manifest_version: 3, name: 'D', version: '1' }); assert.equal(patchBackground(d), false);
// Verhalten der Ersatzteile in einer nachgebauten Umgebung
const { shim } = require('../ext-shims');
const chrome = { runtime: { id: 'abc', getManifest: () => ({ permissions: ['storage'] }), getURL: p => 'chrome-extension://abc/' + p }, tabs: {}, storage: { local: { get() {}, set() {} } } };
globalThis.chrome = chrome;
shim();
(async () => {
  assert.equal(typeof chrome.contextMenus.create({ title: 'x' }), 'number');
  assert.equal(chrome.identity.getRedirectURL('cb'), 'https://abc.chromiumapp.org/cb');
  assert.equal(await chrome.permissions.contains({ permissions: ['tabs'] }), true);
  let fired = null; chrome.alarms.onAlarm.addListener(a => { fired = a.name; });
  await chrome.alarms.create('w', { delayInMinutes: 0.0005 });
  await new Promise(r => setTimeout(r, 80)); assert.equal(fired, 'w', 'Wecker');
  assert.equal(chrome.storage.sync, chrome.storage.local, 'sync = local');
  await chrome.storage.session.set({ a: 1 }); assert.deepEqual(await chrome.storage.session.get('a'), { a: 1 });
  const port = chrome.runtime.connectNative('x'); let gone = false; port.onDisconnect.addListener(() => { gone = true; });
  await new Promise(r => setTimeout(r, 10)); assert(gone, 'PC-Programm: Verbindung endet sauber');
  await chrome.privacy.services.passwordSavingEnabled.set({ value: false });
  assert.equal((await chrome.privacy.services.passwordSavingEnabled.get({})).value, false, 'privacy');
  const infos = []; const oi = console.info; console.info = m => infos.push(m);
  const t = await chrome.tabs.create({ url: 'https://nordpass.com/login' }); await chrome.windows.create({ url: 'login.html' });
  console.info = oi;
  assert(t.id > 0 && t.url === 'https://nordpass.com/login', 'tabs.create gibt einen Tab zurück');
  assert.deepEqual(infos.map(m => JSON.parse(m.replace('[Sakura:open] ', '')).url), ['https://nordpass.com/login', 'chrome-extension://abc/login.html'], 'Tab-Wunsch an Sakura');
  shim(); // zweimal: nichts doppelt
  delete globalThis.chrome;
  // Gesperrter Name + „browser“ als zweiter Name (neuere Chromium-Versionen, NordPass nimmt den)
  const c2 = { runtime: { id: 'def', getManifest: () => ({}) } };
  Object.defineProperty(c2, 'windows', { value: undefined, writable: false, configurable: false });
  globalThis.chrome = c2; globalThis.browser = c2;
  shim();
  assert.equal(typeof globalThis.browser.windows.onRemoved.addListener, 'function', 'browser.windows über Ersatzteile');
  assert.equal(typeof globalThis.browser.tabs.onRemoved.addListener, 'function', 'fehlender Bereich über Sicherheitsnetz');
  assert.equal(globalThis.browser.runtime.id, 'def');
  delete globalThis.chrome; delete globalThis.browser;
  console.log('Erweiterungs-Ersatzteile ok');
})().catch(e => { console.error(e); process.exit(1); });
