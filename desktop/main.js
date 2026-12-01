// Sakura – Hauptprozess
const {
  app, BaseWindow, BrowserWindow, WebContentsView, ipcMain, session, protocol, Menu, clipboard, net,
  dialog, webContents, shell, nativeTheme, screen, webFrameMain, utilityProcess, globalShortcut, Notification, safeStorage, nativeImage, powerMonitor
} = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const Store = require('./lib/store');
const AdBlocker = require('./lib/adblock');
const SPLIT_GAP = 4; // Abstand zwischen den beiden Hälften
const { GestureTracker } = require('./lib/gestures');
const { LiveWatch, channelFromUrl, youtubeChannel } = require('./lib/live');
const { PhishGuard } = require('./lib/phishing');
const { PinLock } = require('./lib/pinlock');
const qrcode = require('qrcode-generator');
let pinLock = null;
let phishGuard = null;
const phishPending = new Map(); // webContentsId → blockierte Adresse (Betrugsverdacht)
const focusPending = new Map(); // webContentsId → im Fokus-Modus gesperrte Adresse
const Focus = require('./lib/focus');
const { ScreenTime } = require('./lib/screentime');
const { TempMail, blockImages } = require('./lib/tempmail');
const WebApps = require('./lib/webapps');
const { DiscordPresence } = require('./lib/discord');
// Anwendungs-ID der Sakura-App im Discord-Entwicklerportal (discord.com/developers) – leer = Funktion noch nicht eingerichtet
const DISCORD_CLIENT_ID = '1576214477165035673';
let discord = null;
const discordStart = Date.now();
const appWindows = new Map(); // Web-App-ID → BaseWindow
let tempMail = null;
const focusCfg = () => Focus.normalize(store.data.focus);
const fmtTime = ts => new Date(ts).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
const Sync = require('./lib/sync');
const M = require('./lib/model');
const { Extensions } = require('./lib/extensions');
const { Downloads } = require('./lib/downloads');
const Updater = require('./lib/updater');
const { Favicons } = require('./lib/favicons');
const { RemoteWatch } = require('./lib/remotewatch');
const Importer = require('./lib/importer');
const CookieImport = require('./lib/cookie-import');
const Themes = require('./pages/themes');
const I18n = require('./pages/i18n');
const SB = require('./lib/sponsorblock');
const { pickTabsToSleep } = require('./lib/sleeper');
const Gaming = require('./lib/gaming');
const Popups = require('./lib/popups');
const Passwords = require('./lib/passwords');
const { Watcher } = require('./lib/watch');
const { TimeTravel } = require('./lib/timetravel');
const Quiet = require('./lib/quiet');
const PartyLib = require('./lib/party');
const AniListLib = require('./lib/anilist');
const WebAuthnCore = require('./lib/webauthn-core');
const SearchSuggest = require('./lib/searchsuggest');
const WinHello = require('./lib/winhello');
let winHello, winHelloLast = null; // Windows Hello (lib/winhello.js) und letzte Passkey-Anfrage für die Einstellungen
let anilist = null;
const { Emotes } = require('./lib/emotes');
const { Steam } = require('./lib/steam');
let autoUpdater = null;
try { ({ autoUpdater } = require('electron-updater')); } catch { /* beim Entwickeln ohne npm install */ }

app.setName('Sakura');
protocol.registerSchemesAsPrivileged([
  { scheme: 'sakura', privileges: { standard: true, secure: true, supportFetchAPI: true } }
]);

const NEWTAB = 'sakura://newtab/';
const TABBAR_H = 40;
const TOOLBAR_H = 46;
const FINDBAR_H = 44;
const BOOKMARKBAR_H = 32;
const TRANSLATE_H = 40; // Übersetzen-Leiste
// Sprachen für die Übersetzen-Leiste (Kürzel → Name auf Deutsch)
const LANGS = { de: 'Deutsch', en: 'Englisch', tr: 'Türkisch', ar: 'Arabisch', fr: 'Französisch', es: 'Spanisch', it: 'Italienisch', pt: 'Portugiesisch',
  nl: 'Niederländisch', pl: 'Polnisch', ru: 'Russisch', uk: 'Ukrainisch', ja: 'Japanisch', ko: 'Koreanisch', zh: 'Chinesisch', hi: 'Hindi',
  sv: 'Schwedisch', da: 'Dänisch', no: 'Norwegisch', fi: 'Finnisch', cs: 'Tschechisch', el: 'Griechisch', ro: 'Rumänisch', hu: 'Ungarisch',
  bg: 'Bulgarisch', hr: 'Kroatisch', sr: 'Serbisch', fa: 'Persisch', he: 'Hebräisch', id: 'Indonesisch', vi: 'Vietnamesisch', th: 'Thailändisch', ku: 'Kurdisch' };
const translateTo = () => LANGS[store.data.translateTo] ? store.data.translateTo : 'de';
let spaceCounter = 0;
const SIDE_W = 244; // vertikale Tabs: Breite der Seitenleiste
const KI_W = 420, KI_HEAD = 44; // KI-Seitenleiste rechts
// KI-Seitenleiste wie in Firefox: die Webseite des Anbieters, angemeldet mit dem eigenen Konto (Reihenfolge wie bei Firefox)
const KI_PROVIDERS = [
  { id: 'chatgpt', label: 'ChatGPT', url: 'https://chatgpt.com/', q: 'https://chatgpt.com/?q=' },
  { id: 'gemini', label: 'Google Gemini', url: 'https://gemini.google.com/app', q: null },
  { id: 'mistral', label: 'Mistral', url: 'https://chat.mistral.ai/chat', q: 'https://chat.mistral.ai/chat?q=' }
];
const kiProvider = () => KI_PROVIDERS.find(p => p.id === (store.data.ki && store.data.ki.provider)) || KI_PROVIDERS[0];
const barVisible = () => store.prefs().bookmarksBar !== false;
const ICON = path.join(__dirname, 'assets', 'icon.png');
const BG = { normal: '#1C1A33', private: '#141022' };
const WEBSTORE = 'https://chromewebstore.google.com/category/extensions?hl=de';
const GROUP_COLORS = ['sakura', 'sora', 'matcha', 'yamabuki', 'fuji', 'momiji', 'sumi'];
let groupCounter = 0;
const PANEL_URLS = /^(?:chrome|sakura|about):\/?\/?(extensions|downloads|history|bookmarks|settings|scripts)\b/i;

// Windows-Taskleiste: gleiche Kennung wie die Verknüpfung vom Installer (appId in package.json). Ohne sie zeigt
// Windows neben dem angehefteten Symbol ein zweites. Die Store-Version bekommt ihre Kennung vom Paket.
if (process.platform === 'win32' && !process.windowsStore) { try { app.setAppUserModelId('de.ali.sakura'); } catch {} }
// Profile: --sakura-profile=<id> startet Sakura mit eigenem Datenordner (muss vor allem anderen passieren)
const ProfilesLib = require('./lib/profiles');
const PROFILE_BASE = app.getPath('userData');
const PROFILE = ProfilesLib.fromArgv(process.argv);
const profiles = new ProfilesLib.Profiles(PROFILE_BASE);
if (PROFILE) {
  const dir = ProfilesLib.dirOf(PROFILE_BASE, PROFILE);
  fs.mkdirSync(dir, { recursive: true });
  app.setPath('userData', dir);
  app.setPath('sessionData', dir);
}
let profileCache;
const profileInfo = () => {
  if (profileCache === undefined) profileCache = profiles.read().length || PROFILE ? profiles.find(PROFILE) : null; // nur zeigen, wenn es überhaupt Profile gibt
  return profileCache;
};
function openProfile(id) {
  const args = [...(app.isPackaged ? [] : [app.getAppPath()]), ...(id ? ['--sakura-profile=' + id] : [])];
  require('child_process').spawn(process.execPath, args, { detached: true, stdio: 'ignore' }).unref();
}

// Die Daten werden schon vor dem Start gelesen, weil „Webseiten immer dunkel“ ein Startschalter ist
// Erster Start (noch keine Daten)? Dann zeigt Sakura die Willkommens-Tour
const firstRun = !process.env.SAKURA_NO_WELCOME && !fs.existsSync(path.join(app.getPath('userData'), 'sakura-data.json'));
const store = new Store(app.getPath('userData'));
const screenTime = new ScreenTime(store);
const startTheme = store.prefs().siteTheme;
// Medientasten (Play/Pause, Weiter, Zurück) steuern das gerade spielende Video – auch über die Windows-Medienanzeige
// Weiches Scrollen auf Webseiten (Einstellung „Animationen“, wirkt nach einem Neustart)
if (store.prefs().animations !== false) app.commandLine.appendSwitch('enable-smooth-scrolling');
// Fernsteuerung (Einstellungen → Fernsteuerung): nur wenn ausdrücklich eingeschaltet, nur für Programme auf diesem PC.
// Wird nicht synchronisiert – gilt nur für dieses Gerät.
const REMOTE_PORT = 9222, REMOTE_INTERNAL = 9333; // Programme nutzen 9222; Sakura liest mit und reicht an Chromium (9333) weiter
const remoteControl = store.data.remoteControl === true && !PROFILE; // nur im Hauptprofil (ein Anschluss pro PC)
if (remoteControl) {
  app.commandLine.appendSwitch('remote-debugging-port', String(REMOTE_INTERNAL));
  app.commandLine.appendSwitch('remote-debugging-address', '127.0.0.1');
}
app.commandLine.appendSwitch('enable-features', ['HardwareMediaKeyHandling', ...(startTheme === 'force' ? ['WebContentsForceDark'] : [])].join(','));

let blocker, sync, extensions, downloads, updater, favicons, gameWatch, vault, watcher, timeTravel;
const windows = new Set();
let tabCounter = 0;
let privateCounter = 0;
let quitting = false;
const preparedSessions = new WeakSet();
const closedTabs = [];
let importProfiles = []; // zuletzt gefundene Browserprofile (für den Import)

// Google & Co. blockieren Electron-Kennungen beim Anmelden → wie normales Chrome auftreten
app.userAgentFallback = app.userAgentFallback
  .split(' ')
  .filter(t => !/^(Electron|Sakura|sakura-browser)\//i.test(t))
  .join(' ');

/** Aktuelles Design (Farben) aus den Einstellungen */
function theme() { return Themes.resolve({ ...store.prefs(), quietNight: quietActive() }); }
// ---------------------------------------------------------------- Fehlerprotokoll für Erweiterungen
// Sammelt, was Erweiterungen im Hintergrund und in ihren Fenstern melden (Fehler/Warnungen) – zum Weitergeben, wenn etwas nicht läuft
const extLog = new Map(); // Erweiterungs-ID → [{ at, level, text }]
function extLogAdd(id, level, text, where) {
  if (!id) return;
  // „Fehlerstelle: … at …/datei.js:Zeile:Spalte“ → den Code an dieser Stelle aus der Erweiterung lesen
  const m = /chrome-extension:\/\/[a-p]{32}\/([\w./-]+\.js):(\d+):(\d+)/.exec(String(text || ''));
  if (m && extensions) {
    try {
      const e = (extensions.entries || []).find(x => x.id === id);
      const file = e && path.join(e.path, m[1]);
      if (file && file.startsWith(e.path) && fs.existsSync(file)) {
        const line = fs.readFileSync(file, 'utf8').split('\n')[Number(m[2]) - 1] || '';
        const col = Number(m[3]) - 1;
        text += '  ⟶ Code: …' + line.slice(Math.max(0, col - 160), col + 60).replace(/\s+/g, ' ') + '…';
      }
    } catch {}
  }
  const l = extLog.get(id) || [];
  const line = String(text || '').slice(0, 900) + (where ? ` (${where})` : '');
  if (l.length && l[l.length - 1].text === line) return;
  l.push({ at: Date.now(), level, text: line });
  if (l.length > 60) l.shift();
  extLog.set(id, l);
}
const extIdOf = url => { const m = /^chrome-extension:\/\/([a-p]{32})\//.exec(String(url || '')); return m ? m[1] : null; };
/** Erweiterung möchte einen Tab öffnen (Ersatz für chrome.tabs.create, siehe ext-shims.js) */
function extOpenTab(id, msg, w) {
  const m = /^\[Sakura:open\] (.+)$/.exec(String(msg || ''));
  if (!m || !id) return false;
  let o; try { o = JSON.parse(m[1]); } catch { return true; }
  const url = String(o && o.url || '');
  if (!/^https?:\/\//i.test(url) && !url.startsWith(`chrome-extension://${id}/`)) return true;
  const win = w && !w.win.isDestroyed() ? w : [...windows].find(x => !x.win.isDestroyed() && x.win.isFocused()) || [...windows].find(x => !x.win.isDestroyed());
  extLogAdd(id, 'Hinweis', 'Öffnet Tab: ' + url.slice(0, 200), w ? 'Fenster' : 'Hintergrund');
  if (win) { win.newTab(url); if (win.popup && !win.popup.isDestroyed() && o.active !== false) win.closePopup(); }
  return true;
}
// ---------------------------------------------------------------- Sprache (pages/i18n.js)
// Wird beim Start festgelegt; ein Wechsel gilt nach dem Neustart. Nur dieses Gerät (nicht synchronisiert).
const uiLang = () => I18n.pick(store.data.language && store.data.language !== 'auto' ? store.data.language : null, app.getLocale());
let startLang = 'de';
ipcMain.on('sakura-lang', e => { e.returnValue = startLang; });
function loadLang() {
  startLang = uiLang();
  try { I18n.use(startLang, startLang === 'de' ? null : require('./pages/lang/' + startLang + '.js')); } catch { I18n.use('de'); }
}

// ---------------------------------------------------------------- Glas-Menüs (statt Windows-Menüs)
// Gleiche Vorlage wie Menu.buildFromTemplate; die Oberfläche zeichnet das Menü im Liquid-Glass-Stil an der Maus.
let glassCur = null, glassSeq = 0;
const accelText = a => String(a || '').replace(/CmdOrCtrl|CommandOrControl|Ctrl/g, 'Strg').replace(/Shift/g, 'Umschalt').replace(/Delete/g, 'Entf').replace(/Left/g, '←').replace(/Right/g, '→');
function glassMenu(w, items, wc) {
  if (!w || w.win.isDestroyed()) return;
  const acts = [];
  const conv = list => (list || []).filter(x => x && x.visible !== false).map(x => {
    if (x.type === 'separator') return { sep: true };
    const o = { label: String(x.label || ''), enabled: x.enabled !== false, accel: x.accelerator ? accelText(x.accelerator) : '', ...(x.info ? { info: true } : {}) };
    if (x.type === 'checkbox' || x.type === 'radio') o.check = !!x.checked;
    if (x.submenu) o.sub = conv(x.submenu); else { o.act = acts.length; acts.push(x); }
    return o;
  }).filter((x, i, a) => !(x.sep && (i === 0 || i === a.length - 1 || a[i - 1].sep)));
  const tree = conv(items);
  if (!tree.length) return;
  glassCur = { id: ++glassSeq, acts, wc, w };
  let x = 40, y = 40;
  try { const c = screen.getCursorScreenPoint(), b = w.win.getContentBounds(); x = c.x - b.x; y = c.y - b.y; } catch {}
  w.ui.webContents.send('glass-menu', { id: glassCur.id, items: tree, x, y });
}
function glassPick(w, { id, act } = {}) {
  const m = glassCur;
  if (!m || m.id !== id || m.w !== w) return false;
  glassCur = null;
  const it = m.acts[act];
  if (!it || it.enabled === false) return false;
  const wc = m.wc || (w.active && w.active.view.webContents);
  if (it.role) { const f = { cut: 'cut', copy: 'copy', paste: 'paste', selectAll: 'selectAll', undo: 'undo', redo: 'redo', delete: 'delete' }[it.role]; if (f && wc && !wc.isDestroyed()) wc[f](); }
  else if (typeof it.click === 'function') { try { it.click({ checked: !it.checked }, w.win); } catch (e) { console.error(e); } }
  return true;
}

// Fernsteuerung sichtbar machen (lib/remotewatch.js): was das verbundene Programm gerade tut, steht oben in der Leiste
let remoteWatch = null, remoteClients = 0;
function startRemoteWatch() {
  remoteWatch = new RemoteWatch({
    publicPort: REMOTE_PORT, internalPort: REMOTE_INTERNAL,
    onAction: e => { for (const w of windows) if (!w.win.isDestroyed()) w.ui.webContents.send('remote-activity', e); },
    onClients: n => { remoteClients = n; broadcastState(); }
  });
  remoteWatch.start().catch(e => console.error('Fernsteuerung: Anschluss belegt', e && e.message));
}
function remoteMenu(w) {
  const log = remoteWatch ? remoteWatch.log.slice(-12).reverse() : [];
  const ago = t => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? I18n.t('vor {0} s', s) : I18n.t('vor {0} min', Math.round(s / 60)); };
  const say = x => I18n.tr(x) || x; // „klickt (bei 650, 247)“ → Sprache der Oberfläche
  glassMenu(w, [
    { label: remoteClients ? `Fernsteuerung an – ${remoteClients === 1 ? 'ein Programm' : remoteClients + ' Programme'} verbunden` : 'Fernsteuerung an – nichts verbunden', enabled: false },
    { type: 'separator' },
    ...(log.length ? log.map(e => ({ label: `${say(e.text)}${e.n > 1 ? ` (${e.n}×)` : ''}  ·  ${ago(e.at)}`, enabled: false, info: !e.low })) : [{ label: 'Noch keine Aktionen', enabled: false }]),
    { type: 'separator' },
    { label: 'Einstellungen der Fernsteuerung', click: () => uiCommands.openSettings(w, 'remote') }
  ]);
}

/** Daten einer Seite löschen: nur Cache, oder alles (Cookies, Speicher, Service Worker …) */
async function clearSite(ses, origin, host, all) {
  const types = all ? ['backgroundFetch', 'cache', 'cookies', 'fileSystems', 'indexedDB', 'localStorage', 'serviceWorkers', 'webSQL'] : ['cache'];
  try {
    if (ses.clearData) await ses.clearData({ dataTypes: types, origins: [origin] });
    else await ses.clearStorageData({ origin, storages: all ? undefined : ['cachestorage'] });
  } catch {}
  if (!all) return;
  // Cookies auch von www./Unterseiten derselben Domain
  try {
    const base = host.replace(/^www\./, '');
    for (const c of await ses.cookies.get({})) {
      const d = String(c.domain || '').replace(/^\./, '');
      if (d === base || d.endsWith('.' + base) || (d.includes('.') && base.endsWith('.' + d))) {
        await ses.cookies.remove((c.secure ? 'https://' : 'http://') + d + (c.path || '/'), c.name).catch(() => {});
      }
    }
  } catch {}
}
function watchExtConsole(ses) {
  try {
    ses.serviceWorkers.on('console-message', (e, d) => {
      const id = extIdOf(d && d.sourceUrl);
      if (extOpenTab(id, d && d.message)) return;
      if (id && d.level >= 2) extLogAdd(id, d.level === 3 ? 'Fehler' : 'Warnung', d.message, 'Hintergrund: ' + String(d.sourceUrl).split('/').pop() + ':' + d.lineNumber);
    });
  } catch {}
}

// ---------------------------------------------------------------- Hinweise und Fragen im Sakura-Stil (statt Windows-Meldungen)
/** Kurzer Hinweis oben in der Leiste */
function notice(w, text) { const x = w && !w.win.isDestroyed() ? w : [...windows].find(v => !v.win.isDestroyed()); if (x) x.ui.webContents.send('toast', String(text)); }
const asks = new Map(); let askId = 0;
/** Frage als Glas-Karte in der Oberfläche. Ergebnis: Index des gewählten Knopfs (cancel bei Schließen) */
function ask(w, { message, detail = '', buttons = ['OK'], cancel = buttons.length - 1 }) {
  if (!w || w.win.isDestroyed()) return Promise.resolve(cancel);
  const id = ++askId;
  return new Promise(resolve => {
    asks.set(id, { resolve, cancel, w });
    w.win.once('closed', () => { if (asks.has(id)) { asks.delete(id); resolve(cancel); } });
    w.ui.webContents.send('ask', { id, message: String(message), detail: String(detail), buttons: buttons.map(String), cancel });
  });
}

// Gemeinsam schauen (lib/party.js): ein Raum, an den ein Tab gebunden ist
let party = null; // { room, tab, w, last, status }
function partyTabWc() { const p = party; return p && p.tab && !p.tab.view.webContents.isDestroyed() ? p.tab.view.webContents : null; }
function partyInfo() { return party ? { code: party.room.code, people: party.room.people, status: party.status || '', title: party.tab.title || '' } : null; }
function partyStart(w, tab, code, host = false) {
  if (party) partyStop();
  const room = new PartyLib.Party({
    code, fetch: (u, o) => net.fetch(u, o),
    onStatus: st => { if (party && party.room === room) { party.status = st; broadcastState(); } },
    onMessage: m => {
      if (!party || party.room !== room) return;
      const wc = partyTabWc();
      if (!wc) return;
      if (m.t === 'hello') { wc.send('party', 'ping'); broadcastState(); return; }
      if (m.t === 'bye') { broadcastState(); return; }
      if (m.t !== 'state') return;
      // Anderes Video? Dann dorthin wechseln (nur Webseiten)
      const here = wc.getURL().split('#')[0], there = String(m.url || '').split('#')[0];
      if (m.host && !party.host && /^https?:\/\//.test(there) && there !== here) {
        party.pending = m;
        wc.loadURL(there).catch(() => {});
        wc.once('did-finish-load', () => { wc.send('party', 'start'); setTimeout(() => { if (party && party.pending) { wc.send('party', 'remote', party.pending); party.pending = null; } }, 1500); });
        return;
      }
      if (there && there !== here) return; // Mitschauer auf einer anderen Seite: nicht auf dieses Video anwenden
      wc.send('party', 'remote', m);
    }
  });
  party = { room, tab, w, host, status: 'Verbinde …' };
  room.listen();
  tab.view.webContents.send('party', 'start');
  room.send({ t: 'hello' });
  broadcastState();
  return { ok: true, code: room.code };
}
function partyStop() {
  if (!party) return;
  const wc = partyTabWc();
  if (wc) wc.send('party', 'stop');
  party.room.close();
  party = null;
  broadcastState();
}

// Ruhemodus (lib/quiet.js): zu festen Zeiten Benachrichtigungen sammeln, ruhigere Farben, Pausen-Erinnerung
function quietActive() { return Quiet.active(store && store.data.quiet); }
let notifyCenter = null, pauseMin = 0;
function pauseTick() {
  const q = Quiet.normalize(store.data.quiet);
  const focused = [...windows].some(w => !w.win.isDestroyed() && w.win.isFocused());
  if (!q.pause) { pauseMin = 0; return; }
  pauseMin = focused ? pauseMin + 1 : Math.max(0, pauseMin - 2);
  if (pauseMin >= q.pause) {
    pauseMin = 0;
    const w = [...windows].find(x => !x.win.isDestroyed() && x.win.isFocused());
    if (w) w.ui.webContents.send('toast', `Du bist seit ${q.pause} Minuten am Bildschirm – Zeit für eine kurze Pause. Schau ein paar Sekunden in die Ferne.`);
  }
}
// Jahreszeiten-Design: bei Wechsel von Jahres- oder Tageszeit Oberfläche und Startseiten neu färben
let lastSeasonKey = null;
function seasonTick() {
  const r = theme(), key = r.colors.yoru + r.scene.fall + quietActive();
  if (lastSeasonKey && key !== lastSeasonKey) { for (const w of windows) w.applyTheme(); broadcastState(); }
  lastSeasonKey = key;
}

function applySiteTheme() {
  nativeTheme.themeSource = store.prefs().siteTheme === 'system' ? 'system' : 'dark';
}

const BG_FILE = /^[\w .()-]+\.(jpe?g|png|webp)$/i;
/** Mitgelieferte Hintergrundbilder (Ordner backgrounds/) */
function builtinBackgrounds() {
  try { return fs.readdirSync(path.join(__dirname, 'backgrounds')).filter(f => BG_FILE.test(f)).sort((a, b) => a.localeCompare(b, 'de', { numeric: true })); }
  catch { return []; }
}

// ---------------------------------------------------------------- Sitzungen
// Google sperrt die Anmeldung in Browsern, die es für „eingebettete Apps“ hält („Dieser Browser ist unter Umständen
// nicht sicher“). Nur auf der Google-Anmeldeseite gibt sich Sakura deshalb als Firefox aus – wie andere Chromium-Browser
// (z. B. Min, Ferdium) auch. Alle anderen Seiten sehen weiter den normalen Chrome-Kennzeichner.
const GOOGLE_LOGIN = /^https:\/\/accounts\.google\.com\//i;
const LOGIN_UA = process.platform === 'win32'
  ? 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:140.0) Gecko/20100101 Firefox/140.0'
  : process.platform === 'darwin' ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:140.0) Gecko/20100101 Firefox/140.0'
  : 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0';

function prepareSession(ses, isPrivate) {
  if (preparedSessions.has(ses)) return;
  preparedSessions.add(ses);
  watchExtConsole(ses);
  // Erweiterungs-Seiten (Fenster, Einstellungen): Ersatzteile für fehlende Chrome-Funktionen (ext-shims.js)
  try { if (ses.registerPreloadScript) ses.registerPreloadScript({ type: 'frame', id: 'sakura-ext-shims', filePath: path.join(__dirname, 'ext-shims.js') }); } catch {}
  ses.webRequest.onBeforeSendHeaders({ urls: ['https://accounts.google.com/*'] }, (d, cb) => {
    const h = d.requestHeaders;
    h['User-Agent'] = LOGIN_UA;
    for (const k of Object.keys(h)) if (/^sec-ch-ua/i.test(k)) delete h[k]; // Chrome-Kennzeichen passen nicht zu Firefox
    cb({ requestHeaders: h });
  });
  ses.protocol.handle('sakura', req => {
    const u = new URL(req.url);
    if (u.hostname === 'favicon') return favicons.respond(u.searchParams.get('u') || '');
    if (/^\/(themes|i18n)\.js$|^\/lang\/[a-z]{2}\.js$/.test(u.pathname) || (u.hostname === 'settings' && u.pathname === '/settings.js')) {
      return net.fetch(pathToFileURL(path.join(__dirname, 'pages', u.pathname.slice(1))).toString());
    }
    // Mitgelieferte Hintergrundbilder: sakura://newtab/backgrounds/<datei>
    const bg = /^\/backgrounds\/([^/]+)$/.exec(u.pathname);
    if (bg) {
      const name = decodeURIComponent(bg[1]);
      if (!BG_FILE.test(name)) return new Response('Nicht gefunden', { status: 404 });
      return net.fetch(pathToFileURL(path.join(__dirname, 'backgrounds', name)).toString());
    }
    const name = { newtab: 'newtab.html', error: 'error.html', settings: 'settings.html', multistream: 'multistream.html', readlist: 'readlist.html', welcome: 'welcome.html', screenshot: 'screenshot.html' }[u.hostname];
    const file = name ? path.join(__dirname, 'pages', name) : path.join(__dirname, 'pages', u.hostname, u.pathname);
    if (!file.startsWith(path.join(__dirname, 'pages'))) return new Response('Nicht gefunden', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  blocker.attach(ses, id => {
    const wc = webContents.fromId(id);
    return wc && !wc.isDestroyed() ? wc.getURL() : '';
  });
  // Ausblende-Regeln der Filterlisten (oberster Rahmen; Unterrahmen siehe adblockFrames)
  try { ses.registerPreloadScript({ type: 'frame', filePath: require.resolve('@ghostery/adblocker-electron-preload') }); } catch (e) { console.warn('Filter-Preload:', e.message); }
  downloads.attach(ses, isPrivate);

  // Berechtigungen: Unbedenkliches erlauben, Kamera/Mikrofon/Standort/Benachrichtigungen nachfragen
  const decisions = new Map();
  const SAFE = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'window-management']);
  const LABEL = {
    media: 'Kamera oder Mikrofon verwenden', geolocation: 'deinen Standort sehen',
    notifications: 'Benachrichtigungen anzeigen', 'clipboard-read': 'die Zwischenablage lesen',
    midi: 'MIDI-Geräte verwenden', midiSysex: 'MIDI-Geräte verwenden'
  };
  // Entscheidungen bleiben gespeichert (store.data.permissions), außer in privaten Fenstern
  ses.setPermissionRequestHandler((wc, permission, cb, details) => {
    if (SAFE.has(permission)) return cb(true);
    let origin = '';
    try { origin = new URL(details.requestingUrl || wc.getURL()).host; } catch {}
    // Erweiterungen bekommen, was sie im Manifest angemeldet haben
    if (String(details.requestingUrl || '').startsWith('chrome-extension://')) return cb(true);
    if (!LABEL[permission]) return cb(false);
    const key = origin + '|' + permission;
    if (decisions.has(key)) return cb(decisions.get(key));
    if (!isPrivate) {
      const perms = store.data.permissions || {};
      if (key in perms) return cb(!!perms[key]);
    }
    const w = [...windows].find(x => x.tabs.some(t => t.view.webContents === wc));
    // Nicht aus einem Tab (z. B. KI-Seitenleiste): Standort und Benachrichtigungen still blockieren, sonst nachfragen
    if (!w) {
      const kiWin = [...windows].find(x => x.ki && x.ki.view && x.ki.view.webContents === wc);
      if (kiWin && permission !== 'media' && permission !== 'clipboard-read') return cb(false);
    }
    if (!w) return cb(false);
    ask(w, {
      message: `${origin} möchte ${LABEL[permission]}.`,
      detail: isPrivate ? 'Gilt, solange dieses private Fenster offen ist.' : 'Sakura merkt sich deine Antwort – ändern kannst du sie in den Einstellungen unter „Daten“.',
      buttons: ['Erlauben', 'Blockieren'], cancel: 1
    }).then(i => {
      const ok = i === 0;
      if (isPrivate) decisions.set(key, ok);
      else { store.data.permissions = { ...(store.data.permissions || {}), [key]: ok }; store.save(); }
      cb(ok);
    }).catch(() => cb(false));
  });
}

// ---------------------------------------------------------------- Konto-Tabs
// Bis zu 5 getrennte Konten gleichzeitig: jeder Konto-Tab hat eine eigene, dauerhafte Sitzung.
const CONTAINERS = 5;
const CONTAINER_COLORS = ['sakura', 'sora', 'matcha', 'yamabuki', 'fuji'];
function containerSession(n) {
  const ses = session.fromPartition('persist:sakura-konto-' + n);
  prepareSession(ses, false);
  return ses;
}
function containerName(n) {
  const names = store.prefs().containerNames || [];
  return String(names[n - 1] || '').trim().slice(0, 30) || 'Konto ' + n;
}

// ---------------------------------------------------------------- Fenster
class SakuraWindow {
  constructor({ isPrivate = false, url, restore, adopt, bounds, ses } = {}) {
    this.isPrivate = isPrivate;
    // Ein herausgezogener privater Tab nimmt seine private Sitzung mit
    this.ses = ses || (isPrivate ? session.fromPartition('sakura-private-' + (++privateCounter)) : session.defaultSession);
    prepareSession(this.ses, isPrivate);
    this.tabs = [];
    this.activeId = null;
    this.overlay = false;
    this.findOpen = false;
    this.htmlFullscreen = false;
    this.popup = null;
    this.groups = new Map(); // id → { id, name, color, collapsed }
    // Arbeitsbereiche: this.tabs/groups/activeId gehören immer zum aktuellen; die anderen liegen in this.spaces
    this.spaceId = 'sp' + (++spaceCounter);
    this.spaces = [{ id: this.spaceId, name: 'Allgemein', color: 'sakura', tabs: null, groups: null, activeId: null }];

    this.win = new BaseWindow({
      width: 1300, height: 840, minWidth: 560, minHeight: 400, show: false, icon: ICON, ...(bounds || {}),
      title: isPrivate ? 'Sakura – Privat' : 'Sakura',
      backgroundColor: this.bgColor(),
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: this.bgColor(), symbolColor: this.isPrivate ? '#EEE7E2' : theme().colors.washi, height: TABBAR_H }
    });

    this.ui = new WebContentsView({
      webPreferences: { preload: path.join(__dirname, 'preload-ui.js'), contextIsolation: true, sandbox: true }
    });
    this.ui.setBackgroundColor('#00000000');
    this.win.contentView.addChildView(this.ui);
    this.ui.webContents.loadFile(path.join(__dirname, 'ui', 'index.html'), { query: { private: isPrivate ? '1' : '0' } });
    this.side = null;
    this.ensureSide();
    this.ui.webContents.once('did-finish-load', () => { this.win.show(); this.sendState(); });
    attachShortcuts(this.ui.webContents, this);

    this.win.on('resize', () => this.layout());
    this.win.on('enter-full-screen', () => this.layout());
    this.win.on('leave-full-screen', () => { this.htmlFullscreen = false; this.layout(); });
    // Fenster schließen: kurz sanft ausblenden (nicht beim Beenden/Update und nicht unter Linux, dort fehlt die Transparenz)
    this.win.on('close', e => {
      if (quitting || this._fadeDone || process.platform === 'linux' || store.prefs().animations === false) return;
      e.preventDefault();
      if (this._fading) return;
      this._fading = true;
      let o = 1;
      const step = () => {
        if (this.win.isDestroyed()) return;
        o -= 0.2;
        if (o <= 0.01) { this._fadeDone = true; this.win.close(); return; }
        try { this.win.setOpacity(o); } catch { o = 0; }
        setTimeout(step, 24);
      };
      step();
    });
    this.win.on('closed', () => {
      this.closePopup();
      if (floating && floating.tab.w === this) dropFloat();
      for (const t of this.allTabs()) if (!t.view.webContents.isDestroyed()) t.view.webContents.close();
      if (!this.ui.webContents.isDestroyed()) this.ui.webContents.close();
      if (this.side && !this.side.webContents.isDestroyed()) this.side.webContents.close();
      if (this.ki) for (const v of [this.ki.view, this.ki.head]) if (!v.webContents.isDestroyed()) v.webContents.close();
      windows.delete(this);
      this.closeLinkPreview(true);
      // Private Daten erst löschen, wenn kein anderes Fenster dieselbe private Sitzung nutzt
      if (this.isPrivate && ![...windows].some(x => x.ses === this.ses)) this.ses.clearStorageData().catch(() => {});
      else if (!quitting && windows.size) saveSession();
    });

    windows.add(this);
    if (restore && ((restore.tabs && restore.tabs.length) || (restore.spaces && restore.spaces.length))) {
      const list = restore.spaces && restore.spaces.length ? restore.spaces : [{ name: 'Allgemein', color: 'sakura', tabs: restore.tabs, active: restore.active, groups: restore.groups }];
      const cur = Math.min(Math.max(0, Number(restore.space) || 0), list.length - 1);
      this.spaces = [];
      list.forEach((sp, i) => {
        const id = 'sp' + (++spaceCounter);
        this.spaces.push({ id, name: String(sp.name || 'Arbeitsbereich').slice(0, 40), color: GROUP_COLORS.includes(sp.color) ? sp.color : 'sakura', tabs: null, groups: null, activeId: null });
        this.spaceId = id; this.tabs = []; this.groups = new Map(); this.activeId = null;
        this.restoreTabs(sp.tabs && sp.tabs.length ? sp : { tabs: [{ url: NEWTAB }], active: 0 }, i !== cur);
        this.stashSpace();
      });
      this.loadSpace(this.spaces[cur].id);
      this.activate((this.tabs.find(t => t.id === this.activeId) || this.tabs[0]).id);
    } else if (adopt) this.adoptTab(adopt);
    else this.newTab(url || NEWTAB);
    this.layout();
  }


  /** Tabs (und Gruppen) eines gemerkten Arbeitsbereichs öffnen; background = nichts laden außer gemerkt */
  restoreTabs(restore, background = false) {
    const act = Math.min(restore.active || 0, restore.tabs.length - 1);
    for (const g of restore.groups || []) {
      const id = 'g' + (++groupCounter);
      this.groups.set(id, { id, name: g.name || '', color: GROUP_COLORS.includes(g.color) ? g.color : 'sakura', collapsed: !!g.collapsed, old: g.id });
    }
    const gid = old => { for (const g of this.groups.values()) if (g.old === old) return g.id; return null; };
    this.restoring = true;
    restore.tabs.forEach((t, i) => {
      this.newTab(t.url, { background: true, lazy: background || i !== act, title: t.title, pinned: t.pinned, group: t.group ? gid(t.group) : null, container: t.container });
      const nt = this.tabs[this.tabs.length - 1];
      if (nt && Number(t.lastActive) > 0) nt.lastActive = Number(t.lastActive); // fürs Tab-Archiv über Neustarts hinweg
    });
    for (const g of this.groups.values()) delete g.old;
    this.restoring = false;
    this.normalize();
    if (background) this.activeId = this.tabs[Math.min(act, this.tabs.length - 1)].id;
    else this.activate(this.tabs[Math.min(act, this.tabs.length - 1)].id);
  }

  // ---------- Arbeitsbereiche
  allTabs() { return [...this.tabs, ...this.spaces.filter(s => s.id !== this.spaceId && s.tabs).flatMap(s => s.tabs)]; }
  /** aktuellen Bereich wegpacken (Tabs unsichtbar) */
  stashSpace() {
    const s = this.spaces.find(x => x.id === this.spaceId);
    if (!s) return;
    s.tabs = this.tabs; s.groups = this.groups; s.activeId = this.activeId;
    for (const t of this.tabs) if (!t.floating) t.view.setVisible(false);
  }
  loadSpace(id) {
    const s = this.spaces.find(x => x.id === id);
    if (!s) return;
    this.spaceId = id;
    this.tabs = s.tabs || []; this.groups = s.groups || new Map(); this.activeId = s.activeId;
    s.tabs = null; s.groups = null;
  }
  switchSpace(id) {
    if (id === this.spaceId || !this.spaces.some(x => x.id === id)) return false;
    if (this.findOpen) this.closeFind();
    this.split = null;
    this.stashSpace();
    this.loadSpace(id);
    if (!this.tabs.length) this.newTab(NEWTAB);
    else this.activate((this.tabs.find(t => t.id === this.activeId) || this.tabs[0]).id);
    this.layout();
    this.sendState();
    return true;
  }
  newSpace(name, color) {
    if (this.spaces.length >= 9) return null;
    const used = this.spaces.map(s => s.color);
    const id = 'sp' + (++spaceCounter);
    this.spaces.push({ id, name: String(name || '').trim().slice(0, 40) || `Bereich ${this.spaces.length + 1}`, color: GROUP_COLORS.includes(color) ? color : (GROUP_COLORS.find(c => !used.includes(c)) || 'sakura'), tabs: [], groups: new Map(), activeId: null });
    this.switchSpace(id);
    return id;
  }
  updateSpace(id, patch = {}) {
    const s = this.spaces.find(x => x.id === id);
    if (!s) return false;
    if (typeof patch.name === 'string') s.name = patch.name.trim().slice(0, 40) || s.name;
    if (GROUP_COLORS.includes(patch.color)) s.color = patch.color;
    this.sendState();
    return true;
  }
  removeSpace(id) {
    if (this.spaces.length <= 1) return false;
    const s = this.spaces.find(x => x.id === id);
    if (!s) return false;
    if (id === this.spaceId) this.switchSpace(this.spaces.find(x => x.id !== id).id);
    for (const t of s.tabs || []) { try { this.win.contentView.removeChildView(t.view); } catch {} if (!t.view.webContents.isDestroyed()) t.view.webContents.close(); }
    this.spaces = this.spaces.filter(x => x !== s);
    this.sendState();
    return true;
  }

  // ---------- Tabs zwischen Fenstern verschieben
  /** Nimmt einen Tab aus einem anderen Fenster auf – die Seite lädt dabei nicht neu */
  adoptTab(tab, index) {
    tab.w = this;
    tab.group = null;
    tab.pinned = false;
    const i = typeof index === 'number' ? Math.max(this.pinnedCount, Math.min(index, this.tabs.length)) : this.tabs.length;
    this.tabs.splice(i, 0, tab);
    this.win.contentView.addChildView(tab.view, 0);
    this.normalize();
    this.activate(tab.id);
    this.win.focus();
  }

  /** Löst einen Tab aus diesem Fenster, ohne seine Seite zu schließen */
  releaseTab(id) {
    const i = this.tabs.findIndex(t => t.id === id);
    if (i < 0) return null;
    if (this.inSplit(id)) this.split = null;
    const [t] = this.tabs.splice(i, 1);
    this.win.contentView.removeChildView(t.view);
    if (!this.tabs.length) { setImmediate(() => { if (!this.win.isDestroyed()) this.win.close(); }); return t; }
    this.normalize();
    if (this.activeId === id) this.activate(this.tabs[Math.min(i, this.tabs.length - 1)].id);
    else this.sendState();
    return t;
  }

  /** Tab wurde losgelassen: bei point (Bildschirmkoordinaten) prüfen, wohin er gehört */
  dropTab(id, point) {
    const t = this.tabs.find(x => x.id === id);
    if (!t || t.floating) return 'none';
    const inStrip = (w, p) => {
      const b = w.win.getContentBounds();
      if (w.side && p.x >= b.x - 8 && p.x <= b.x + SIDE_W + 16 && p.y >= b.y && p.y <= b.y + b.height) return true; // vertikale Tabs
      return p.x >= b.x && p.x <= b.x + b.width && p.y >= b.y - 8 && p.y <= b.y + TABBAR_H + 16;
    };
    // Über der eigenen Tableiste losgelassen → normales Sortieren, nichts weiter
    if (inStrip(this, point)) return 'none';
    // Über der Tableiste eines anderen Fensters → dorthin verschieben
    const target = [...windows].find(w => w !== this && !w.win.isDestroyed() && !w.win.isMinimized() &&
      w.isPrivate === this.isPrivate && w.ses === this.ses && inStrip(w, point));
    if (target) {
      const b = target.win.getContentBounds();
      const per = Math.max(60, Math.min(220, (b.width - 230) / Math.max(1, target.tabs.length)));
      const index = Math.round((point.x - b.x - 40) / per);
      const moved = this.releaseTab(id);
      if (moved) target.adoptTab(moved, index);
      return 'merged';
    }
    // Einziger Tab → einfach das Fenster dorthin schieben
    if (this.tabs.length === 1) {
      const wb = this.win.getBounds();
      this.win.setBounds({ x: point.x - 120, y: point.y - 16, width: wb.width, height: wb.height });
      return 'moved';
    }
    // Sonst: neues Fenster an der Mausposition
    const wb = this.win.getBounds();
    const area = screen.getDisplayNearestPoint(point).workArea;
    const width = Math.min(wb.width, area.width), height = Math.min(wb.height, area.height);
    const x = Math.max(area.x, Math.min(point.x - 120, area.x + area.width - width));
    const y = Math.max(area.y, Math.min(point.y - 16, area.y + area.height - height));
    if (this.win.isMaximized()) this.win.unmaximize();
    const moved = this.releaseTab(id);
    if (moved) new SakuraWindow({ isPrivate: this.isPrivate, ses: this.ses, adopt: moved, bounds: { x, y, width, height } });
    return 'detached';
  }

  /** Grundfarbe des Fensters: privat immer dunkel, sonst aus dem Design */
  bgColor() { return this.isPrivate ? BG.private : theme().colors.yoru; }

  /** Design geändert → Titelleiste und Hintergrund anpassen */
  applyTheme() {
    if (this.win.isDestroyed() || this.isPrivate) return;
    try {
      this.win.setBackgroundColor(this.bgColor());
      if (this.win.setTitleBarOverlay) this.win.setTitleBarOverlay({ color: this.bgColor(), symbolColor: theme().colors.washi, height: TABBAR_H });
    } catch { /* nicht jedes System kennt das Overlay */ }
    for (const t of this.tabs) {
      const u = t.pending || t.url;
      if (String(u).startsWith('sakura:')) {
        t.view.setBackgroundColor(this.bgColor());
        if (!t.pending && !t.view.webContents.isDestroyed()) t.view.webContents.send('sakura-theme');
      }
    }
  }

  /** Tab schlafen legen: Seite entladen (spart RAM und CPU), beim Anklicken lädt sie neu */
  sleepTab(id) {
    const t = this.tabs.find(x => x.id === id);
    if (!t || t.id === this.activeId || t.pending || (this.splitPair() || []).includes(t)) return false;
    const url = t.url;
    if (!/^https?:/i.test(url)) return false;
    t.pending = url; t.sleeping = true; t.audible = false; t.loading = false;
    t.view.webContents.loadURL('about:blank').catch(() => {});
    this.sendState();
    return true;
  }

  get active() { return this.tabs.find(t => t.id === this.activeId); }
  get pinnedCount() { return this.tabs.filter(t => t.pinned).length; }
  topHeight() {
    if (this.htmlFullscreen) return 0;
    return TABBAR_H + TOOLBAR_H + (barVisible() ? BOOKMARKBAR_H : 0) + (this.findOpen ? FINDBAR_H : 0) + (this.active && this.active.translateOffer ? TRANSLATE_H : 0);
  }

  /** Vertikale Tabs: eigene Ebene links (dieselbe Oberfläche im Modus „side“), unter Menüs und Leisten */
  ensureSide() {
    const want = store.prefs().verticalTabs === true;
    if (want && !this.side) {
      this.side = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-ui.js'), contextIsolation: true, sandbox: true } });
      this.side.setBackgroundColor(this.bgColor());
      this.win.contentView.addChildView(this.side);
      this.win.contentView.addChildView(this.ui); // Oberfläche (Menüs) bleibt obenauf
      if (this.preview) this.win.contentView.addChildView(this.preview);
      this.side.webContents.loadFile(path.join(__dirname, 'ui', 'index.html'), { query: { private: this.isPrivate ? '1' : '0', side: '1' } });
      this.side.webContents.once('did-finish-load', () => this.sendState());
      attachShortcuts(this.side.webContents, this);
    } else if (!want && this.side) {
      const v = this.side;
      this.side = null;
      try { this.win.contentView.removeChildView(v); } catch {}
      if (!v.webContents.isDestroyed()) v.webContents.close();
    }
  }
  sideW() { return this.side && !this.htmlFullscreen ? SIDE_W : 0; }
  kiW() { return this.ki && !this.htmlFullscreen ? KI_W : 0; }

  // ---------- KI-Seitenleiste (rechts): Kopfleiste (ui/ki.html) + Seite des Anbieters
  toggleKi(open = !this.ki, prompt = null) {
    if (open && !this.ki) {
      const head = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-ui.js'), contextIsolation: true, sandbox: true } });
      head.setBackgroundColor(this.bgColor());
      head.webContents.loadFile(path.join(__dirname, 'ui', 'ki.html'));
      const view = new WebContentsView({ webPreferences: { session: this.ses, sandbox: true, contextIsolation: true } });
      view.setBackgroundColor(this.bgColor());
      const wc = view.webContents;
      // Anmelde-Fenster (Google, Apple, Microsoft) als Fenster erlauben, alles andere als neuen Tab öffnen
      wc.setWindowOpenHandler(({ url }) => {
        if (/^https:\/\/(accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|login\.live\.com|auth\.openai\.com|auth0\.openai\.com)\//.test(url)) return { action: 'allow' };
        if (/^https?:/i.test(url)) this.newTab(url, { index: this.tabs.indexOf(this.active) + 1 });
        return { action: 'deny' };
      });
      attachShortcuts(wc, this);
      attachShortcuts(head.webContents, this);
      this.ki = { head, view, menu: false };
      this.win.contentView.addChildView(view);
      this.win.contentView.addChildView(head);
      this.win.contentView.addChildView(this.ui); // Menüs bleiben obenauf
      if (this.preview) this.win.contentView.addChildView(this.preview);
      wc.loadURL(prompt || kiProvider().url).catch(() => {});
    } else if (open && this.ki && prompt) {
      this.ki.view.webContents.loadURL(prompt).catch(() => {});
    } else if (!open && this.ki) {
      const k = this.ki;
      this.ki = null;
      for (const v of [k.view, k.head]) { try { this.win.contentView.removeChildView(v); } catch {} if (!v.webContents.isDestroyed()) v.webContents.close(); }
    }
    if (!store.data.ki || typeof store.data.ki !== 'object') store.data.ki = {};
    store.data.ki.open = !!this.ki; store.save();
    this.layout();
    this.sendState();
  }

  layout() {
    if (this.win.isDestroyed()) return;
    const { width: fullW, height: h } = this.win.getContentBounds();
    const top = this.topHeight();
    const left = this.sideW(), right = this.kiW(), w = fullW - left - right;
    if (this.ki) {
      this.ki.head.setVisible(!!right); this.ki.view.setVisible(!!right);
      if (right) {
        this.ki.head.setBounds({ x: fullW - right, y: top, width: right, height: this.ki.menu ? 240 : KI_HEAD });
        this.ki.view.setBounds({ x: fullW - right, y: top + KI_HEAD, width: right, height: Math.max(0, h - top - KI_HEAD) });
      }
    }
    if (this.side) { this.side.setVisible(!!left); if (left) this.side.setBounds({ x: 0, y: top, width: left, height: Math.max(0, h - top) }); }
    this.ui.setVisible(!this.htmlFullscreen);
    this.ui.setBounds({ x: 0, y: 0, width: fullW, height: this.overlay ? h : top });
    if (this.preview) { const r = this.previewRect(); this.preview.setBounds(r); }
    const pair = this.splitPair();
    const half = Math.floor((w - SPLIT_GAP) / 2);
    for (const t of this.tabs) {
      if (t.floating) continue; // steckt gerade im schwebenden Fenster
      const side = pair ? pair.indexOf(t) : -1;
      const on = side >= 0 || t.id === this.activeId;
      t.view.setVisible(on);
      if (!on) continue;
      if (side < 0) t.view.setBounds({ x: left, y: top, width: w, height: Math.max(0, h - top) });
      else t.view.setBounds({ x: left + (side ? w - half : 0), y: top, width: side ? half : w - half - SPLIT_GAP, height: Math.max(0, h - top) });
    }
  }

  // ---------- Link-Vorschau: Seite in einem schwebenden Fenster über dem Tab
  previewRect() {
    const { width: fullW, height: h } = this.win.getContentBounds();
    const top = this.topHeight(), left = this.sideW(), w = fullW - left - this.kiW();
    const pw = Math.min(1100, Math.round(w * .82)), ph = Math.max(200, Math.round((h - top) * .86) - 56);
    return { x: left + Math.round((w - pw) / 2), y: top + 56 + Math.round(((h - top) - 56 - ph) / 2), width: pw, height: ph };
  }
  openLinkPreview(url, ses) {
    if (!/^https?:\/\//i.test(url || '')) return;
    this.closeLinkPreview(true);
    const view = new WebContentsView({ webPreferences: { session: ses || this.ses, sandbox: true, contextIsolation: true } });
    if (typeof view.setBorderRadius === 'function') view.setBorderRadius(16);
    view.setBackgroundColor('#FFFFFF');
    this.preview = view;
    this.win.contentView.addChildView(view); // über allem, auch über der Oberfläche
    const wc = view.webContents;
    wc.setWindowOpenHandler(({ url: u }) => { if (/^https?:/i.test(u)) this.newTab(u); this.closeLinkPreview(); return { action: 'deny' }; });
    wc.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape') { e.preventDefault(); this.closeLinkPreview(); } });
    const info = () => { if (this.preview === view && !wc.isDestroyed()) this.ui.webContents.send('link-preview', { open: true, url: wc.getURL() || url, title: wc.getTitle() || url, rect: this.previewRect() }); };
    wc.on('page-title-updated', info);
    wc.on('did-navigate', info);
    this.overlay = true;
    this.layout();
    view.setBounds(this.previewRect());
    info();
    wc.loadURL(url).catch(() => {});
  }
  closeLinkPreview(silent = false) {
    const v = this.preview;
    if (!v) return;
    this.preview = null;
    try { this.win.contentView.removeChildView(v); } catch {}
    if (!v.webContents.isDestroyed()) v.webContents.close();
    if (!silent) { this.ui.webContents.send('link-preview', { open: false }); }
  }

  // ---------- Geteilter Bildschirm: zwei Tabs nebeneinander
  /** Die beiden Tabs (links, rechts), wenn der aktive Tab zu einer geteilten Ansicht gehört */
  splitPair() {
    if (!this.split) return null;
    const a = this.tabs.find(t => t.id === this.split[0]), b = this.tabs.find(t => t.id === this.split[1]);
    if (!a || !b || a.floating || b.floating) return null;
    if (this.activeId !== a.id && this.activeId !== b.id) return null;
    return this.tabs.indexOf(a) < this.tabs.indexOf(b) ? [a, b] : [b, a];
  }
  inSplit(id) { return !!this.split && this.split.includes(id); }
  splitWith(id) {
    const a = this.active;
    if (!a || a.id === id || !this.tabs.some(t => t.id === id)) return false;
    this.split = [a.id, id];
    const t = this.tabs.find(x => x.id === id);
    if (t.pending) { const u = t.pending; t.pending = null; t.sleeping = false; t.view.webContents.loadURL(u).catch(() => {}); }
    this.layout();
    this.sendState();
    return true;
  }
  /** Aus dem Menü: aktiven Tab mit dem rechten Nachbarn teilen (oder einem neuen Tab) */
  splitActive() {
    const a = this.active;
    if (!a) return false;
    if (this.inSplit(a.id)) { this.unsplit(); return false; }
    const i = this.tabs.indexOf(a);
    let other = this.tabs[i + 1] || this.tabs[i - 1];
    const fresh = !other;
    if (fresh) { this.newTab(NEWTAB, { index: i + 1 }); other = this.tabs[i + 1]; this.activate(a.id); }
    const ok = this.splitWith(other.id);
    if (ok && fresh) this.activate(other.id); // gleich in der neuen Hälfte tippen
    return ok;
  }
  unsplit() {
    if (!this.split) return;
    this.split = null;
    this.layout();
    this.sendState();
  }

  newTab(url, { background = false, index, lazy = false, title, pinned = false, group = null, container = null } = {}) {
    const id = ++tabCounter;
    // Konto-Tab: eigene, dauerhafte Sitzung (eigene Cookies und Anmeldungen) – nicht in privaten Fenstern
    const box = !this.isPrivate && Number.isInteger(container) && container >= 1 && container <= CONTAINERS ? container : null;
    const tabSes = box ? containerSession(box) : this.ses;
    const view = new WebContentsView({
      webPreferences: {
        session: tabSes, preload: path.join(__dirname, 'preload-page.js'),
        contextIsolation: true, sandbox: true, spellcheck: true
      }
    });
    // Eigene Sakura-Seiten dunkel, alle anderen Webseiten mit dem üblichen weißen Grund –
    // viele Seiten (z. B. Googles Cookie-Hinweis) setzen keinen eigenen Hintergrund.
    const isPriv = this.isPrivate; // privat bleibt privat, auch in einem anderen Fenster
    const setBg = u => view.setBackgroundColor(String(u || '').startsWith('sakura:') ? (isPriv ? BG.private : theme().colors.yoru) : '#FFFFFF');
    setBg(url || NEWTAB);
    const tab = {
      container: box,
      id, view, title: title || 'Neuer Tab', url: url || NEWTAB, favicon: null, createdAt: Date.now(),
      loading: false, audible: false, muted: false, pinned: !!pinned, pending: lazy ? (url || NEWTAB) : null,
      group: !pinned && group && this.groups.has(group) ? group : null,
      lastActive: Date.now(),
      w: this // Fenster, in dem der Tab gerade steckt (ändert sich beim Herausziehen)
    };
    let i = typeof index === 'number' ? index : this.tabs.length;
    i = tab.pinned ? Math.min(i, this.pinnedCount) : Math.max(i, this.pinnedCount);
    this.tabs.splice(i, 0, tab);
    this.win.contentView.addChildView(view, 0); // unter der Oberfläche
    const wc = view.webContents;

    // Klicks und Tastendrücke merken – der Popup-Blocker erlaubt neue Fenster nur kurz danach
    const INPUT = new Set(['mouseDown', 'keyDown', 'rawKeyDown', 'touchStart', 'gestureTap']);
    wc.on('input-event', (e, ie) => { if (INPUT.has(ie.type)) tab.lastInput = Date.now(); });
    wc.setWindowOpenHandler(({ url: u, disposition, features }) => {
      const verdict = popupVerdict(tab, u, features);
      if (!verdict.allow) {
        tab.popups = [...(tab.popups || []), { url: u, reason: verdict.reason }].slice(-20);
        tab.w.sendState();
        return { action: 'deny' };
      }
      const at = tab.w.tabs.indexOf(tab) + 1;
      tab.w.newTab(u, { background: disposition === 'background-tab', index: at, group: tab.group, container: tab.container });
      return { action: 'deny' };
    });
    const upd = () => tab.w.sendState();
    wc.on('page-title-updated', (e, t) => {
      if (tab.sleeping) return; // schlafender Tab zeigt leere Seite – Titel behalten
      tab.title = t;
      if (!tab.w.isPrivate) store.updateTitle(wc.getURL(), t);
      upd();
    });
    wc.on('page-favicon-updated', (e, icons) => {
      if (tab.sleeping) return;
      tab.favicon = icons[0] || null;
      if (!tab.w.isPrivate && tab.favicon) favicons.remember(wc.getURL(), tab.favicon, wc.session && wc.session.fetch ? (u, o) => wc.session.fetch(u, o) : null);
      upd();
    });
    const wcId = wc.id;
    wc.once('destroyed', () => blocker.forget(wcId));
    // Geteilter Bildschirm: Klick in die andere Hälfte macht sie zum aktiven Tab
    wc.on('focus', () => {
      const w = tab.w;
      if (w.activeId === tab.id || !(w.splitPair() || []).includes(tab)) return;
      if (w.active) w.active.lastActive = Date.now();
      w.activeId = tab.id; tab.lastActive = Date.now();
      w.sendState();
    });
    wc.on('did-start-loading', () => { tab.loading = true; upd(); });
    wc.on('did-stop-loading', () => { tab.loading = false; upd(); checkReadable(tab); checkProduct(tab); timeTravelSnap(tab); tab.st_blur = tab.st_cover = null; applyStreamer(tab).then(() => tab.w.sendState()).catch(() => {}); offerTranslate(tab); if (!tab.w.isPrivate) hlPaint(tab); });
    // Google-Anmeldung: auch für Skripte der Seite als Firefox erscheinen (siehe LOGIN_UA)
    wc.on('did-start-navigation', d => {
      if (!d.isMainFrame) return;
      const login = GOOGLE_LOGIN.test(d.url);
      if (login !== !!tab.loginUA) { tab.loginUA = login; wc.setUserAgent(login ? LOGIN_UA : app.userAgentFallback); }
    });
    wc.on('did-start-navigation', (d) => {
      if (d.isMainFrame && !d.isSameDocument) { blocker.reset(wc.id); setBg(d.url); tab.popups = []; }
    });
    wc.on('did-navigate', (e, u) => {
      if (tab.sleeping) return;
      tab.url = u; tab.favicon = null; tab.reader = false; tab.readable = false; tab.product = false; tab.audioOnly = false; tab.clipArmed = false;
      applySiteLook(tab);
      if (tab.translateOffer) { tab.translateOffer = null; tab.w.layout(); }
      if (!tab.w.isPrivate && !u.startsWith('sakura:')) store.visit(u, wc.getTitle());
      upd();
      const note = !tab.w.isPrivate && noteFor(u);
      if (note && tab.id === tab.w.activeId) tab.w.ui.webContents.send('toast', 'Deine Notiz: ' + (note.text.length > 90 ? note.text.slice(0, 90) + ' …' : note.text));
    });
    wc.on('did-navigate-in-page', (e, u, isMain) => {
      if (!isMain) return;
      tab.url = u;
      if (!tab.w.isPrivate) store.visit(u, wc.getTitle());
      upd();
    });
    wc.on('dom-ready', () => { tab.darkKey = null; tab.hlCss = false; applySiteLook(tab); tab.hadMedia = false; tab.media = null; runCookieReject(wc); runYouTube(wc); runTwitch(wc); runSteam(wc); runVideoHelper(wc); runPip(wc); applySiteMedia(tab); runUserScripts(wc); });
    // Zustimmungs-Banner und Video-Player stecken oft in eingebetteten Rahmen
    wc.on('did-frame-finish-load', (e, isMain, pid, rid) => { if (!isMain) { runCookieReject(wc, pid, rid); runVideoHelper(wc, pid, rid); runPip(wc, pid, rid); } });
    wc.on('did-fail-load', (e, code, desc, failedUrl, isMain) => {
      if (isMain && code === -20 && phishPending.get(wc.id) === failedUrl) { // -20 = von Sakura blockiert
        phishPending.delete(wc.id);
        wc.loadURL('sakura://error/?u=' + encodeURIComponent(failedUrl) + '&c=phish');
        return;
      }
      if (isMain && code === -20 && focusPending.get(wc.id) === failedUrl) {
        focusPending.delete(wc.id);
        wc.loadURL('sakura://error/?u=' + encodeURIComponent(failedUrl) + '&c=focus&t=' + encodeURIComponent(fmtTime(Focus.activeUntil(store.data.focus))));
        return;
      }
      if (!isMain || code === -3 || failedUrl.startsWith('sakura:')) return; // -3 = abgebrochen
      wc.loadURL('sakura://error/?u=' + encodeURIComponent(failedUrl) + '&d=' + encodeURIComponent(desc) + '&c=' + code);
    });
    wc.on('audio-state-changed', e => { tab.audible = !!e.audible; upd(); });
    wc.on('media-started-playing', () => { tab.audible = true; tab.hadMedia = true; mediaTabId = tab.id; refreshMediaTitle(tab); upd(); broadcastState(); });
    wc.on('media-paused', () => { tab.audible = false; tab.mediaPaused = true; upd(); broadcastState(); });
    wc.on('found-in-page', (e, r) => tab.w.ui.webContents.send('find-result', { active: r.activeMatchOrdinal, total: r.matches }));
    wc.on('context-menu', (e, p) => { if (Date.now() - (tab.gestureAt || 0) < 700) return; tab.w.pageMenu(tab, p); });
    // Mausgesten (rechte Taste halten und ziehen)
    const gesture = new GestureTracker();
    wc.on('before-mouse-event', (e, m) => {
      if (store.prefs().mouseGestures === false) return;
      if (m.type === 'mouseDown') { if (m.button === 'right') gesture.down(m.x, m.y); else gesture.cancel(); }
      else if (m.type === 'mouseMove' && gesture.active) gesture.move(m.x, m.y);
      else if (m.type === 'mouseUp' && m.button === 'right' && gesture.active) {
        const act = gesture.up();
        if (!act) return;
        tab.gestureAt = Date.now();
        e.preventDefault();
        runGesture(tab, act);
      }
    });
    wc.on('enter-html-full-screen', () => { tab.w.htmlFullscreen = true; tab.w.win.setFullScreen(true); tab.w.layout(); });
    wc.on('leave-html-full-screen', () => { tab.w.htmlFullscreen = false; tab.w.win.setFullScreen(false); tab.w.layout(); });
    attachShortcuts(wc, () => tab.w);

    if (!lazy) wc.loadURL(url || NEWTAB).catch(() => {});
    this.normalize();
    if (!background) this.activate(id); else this.sendState();
    return tab;
  }

  activate(id) {
    const t = this.tabs.find(x => x.id === id);
    if (!t) {
      // Tab liegt in einem anderen Arbeitsbereich → dorthin wechseln
      const sp = this.spaces.find(s => s.id !== this.spaceId && s.tabs && s.tabs.some(x => x.id === id));
      if (sp) { this.switchSpace(sp.id); if (this.tabs.some(x => x.id === id)) this.activate(id); }
      return;
    }
    if (t.floating) { unfloat(); return; } // Klick auf den Tab holt das Video zurück
    const prev = this.active;
    if (prev) prev.lastActive = Date.now(); // zuletzt benutzt = als er verlassen wurde
    // Twitch im Hintergrund nur als Ton (Einstellung), zurück auf Bild beim Wiederkommen
    if (prev && prev !== t && store.prefs().twitchBgAudio && prev.audible && !prev.audioOnly && isTwitch(prev.url))
      setTwitchAudio(prev, true).then(r => { if (r && r.ok) prev.autoAudio = true; });
    if (t.autoAudio) { t.autoAudio = false; setTwitchAudio(t, false); }
    t.lastActive = Date.now();
    this.activeId = id;
    if (t.group && this.groups.get(t.group) && this.groups.get(t.group).collapsed) this.groups.get(t.group).collapsed = false;
    if (t.pending) { const u = t.pending; t.pending = null; t.sleeping = false; t.view.webContents.loadURL(u).catch(() => {}); }
    this.layout();
    if (!t.url.startsWith('sakura://newtab')) t.view.webContents.focus();
    this.sendState();
    if (this.findOpen) this.closeFind();
  }

  closeTab(id) {
    const i = this.tabs.findIndex(t => t.id === id);
    if (i < 0) return;
    if (this.tabs[i].floating) dropFloat();
    if (this.inSplit(id)) this.split = null;
    const [t] = this.tabs.splice(i, 1);
    if (!this.isPrivate && !t.url.startsWith('sakura:')) { closedTabs.push({ url: t.pending || t.url, title: t.title }); if (closedTabs.length > 50) closedTabs.shift(); }
    this.win.contentView.removeChildView(t.view);
    t.view.webContents.close();
    if (!this.tabs.length) { this.win.close(); return; }
    this.normalize();
    if (this.activeId === id) {
      const visible = this.tabs.filter(x => !x.group || !this.groups.get(x.group).collapsed);
      const next = this.tabs[Math.min(i, this.tabs.length - 1)];
      this.activate((visible.includes(next) ? next : visible[0] || next).id);
    } else this.sendState();
  }

  // ---------- Tab-Gruppen
  /** Hält Gruppen zusammenhängend, angeheftete Tabs vorne und entfernt leere Gruppen */
  normalize() {
    if (this.restoring) return;
    const pinned = this.tabs.filter(t => t.pinned);
    for (const t of pinned) t.group = null;
    const rest = this.tabs.filter(t => !t.pinned);
    const out = [], seen = new Set();
    for (const t of rest) {
      if (t.group && !this.groups.has(t.group)) t.group = null;
      if (!t.group) { out.push(t); continue; }
      if (seen.has(t.group)) continue;
      seen.add(t.group);
      out.push(...rest.filter(x => x.group === t.group));
    }
    this.tabs = [...pinned, ...out];
    for (const id of [...this.groups.keys()]) if (!seen.has(id)) this.groups.delete(id);
  }

  newGroup(tabId) {
    const t = this.tabs.find(x => x.id === tabId);
    if (!t) return null;
    const id = 'g' + (++groupCounter);
    const used = [...this.groups.values()].map(g => g.color);
    const color = GROUP_COLORS.find(c => !used.includes(c)) || GROUP_COLORS[this.groups.size % GROUP_COLORS.length];
    this.groups.set(id, { id, name: '', color, collapsed: false });
    t.pinned = false;
    this.addToGroup(tabId, id);
    this.ui.webContents.send('edit-group', id);
    return id;
  }

  addToGroup(tabId, groupId) {
    const t = this.tabs.find(x => x.id === tabId);
    if (!t || !this.groups.has(groupId)) return;
    t.pinned = false;
    t.group = groupId;
    // ans Ende der Gruppe verschieben (eine neue Gruppe bleibt, wo der Tab war)
    const from = this.tabs.indexOf(t);
    this.tabs.splice(from, 1);
    let last = -1;
    this.tabs.forEach((x, i) => { if (x.group === groupId) last = i; });
    this.tabs.splice(last < 0 ? from : last + 1, 0, t);
    this.normalize();
    this.sendState();
  }

  removeFromGroup(tabId) {
    const t = this.tabs.find(x => x.id === tabId);
    if (!t || !t.group) return;
    const g = t.group;
    // hinter die Gruppe setzen
    this.tabs.splice(this.tabs.indexOf(t), 1);
    let last = -1;
    this.tabs.forEach((x, i) => { if (x.group === g) last = i; });
    t.group = null;
    this.tabs.splice(last < 0 ? this.tabs.length : last + 1, 0, t);
    this.normalize();
    this.sendState();
  }

  updateGroup(id, patch) {
    const g = this.groups.get(id);
    if (!g) return;
    if (typeof patch.name === 'string') g.name = patch.name.slice(0, 40);
    if (GROUP_COLORS.includes(patch.color)) g.color = patch.color;
    this.sendState();
  }

  toggleGroup(id) {
    const g = this.groups.get(id);
    if (!g) return;
    if (!g.collapsed) {
      const a = this.active;
      if (a && a.group === id) {
        const members = this.tabs.filter(t => t.group === id);
        const lastIdx = this.tabs.indexOf(members[members.length - 1]);
        const outside = this.tabs.slice(lastIdx + 1).find(t => !t.group || !this.groups.get(t.group).collapsed) ||
          [...this.tabs.slice(0, this.tabs.indexOf(members[0]))].reverse().find(t => !t.group || !this.groups.get(t.group).collapsed);
        g.collapsed = true;
        if (outside) this.activate(outside.id);
        else { this.newTab(NEWTAB); }
        return;
      }
    }
    g.collapsed = !g.collapsed;
    this.sendState();
  }

  ungroup(id) {
    for (const t of this.tabs) if (t.group === id) t.group = null;
    this.groups.delete(id);
    this.sendState();
  }

  closeGroup(id) {
    const members = this.tabs.filter(t => t.group === id);
    if (members.length === this.tabs.length) this.newTab(NEWTAB, { background: true });
    for (const t of members) this.closeTab(t.id);
  }

  moveTab(id, toIndex) {
    const i = this.tabs.findIndex(t => t.id === id);
    if (i < 0) return;
    const [t] = this.tabs.splice(i, 1);
    const pc = this.pinnedCount;
    const to = t.pinned ? Math.max(0, Math.min(toIndex, pc)) : Math.max(pc, Math.min(toIndex, this.tabs.length));
    this.tabs.splice(to, 0, t);
    if (!t.pinned) {
      // Zwischen zwei Tabs derselben Gruppe abgelegt → gehört jetzt dazu; aus der eigenen Gruppe herausgezogen → keine Gruppe mehr
      const left = this.tabs[to - 1], right = this.tabs[to + 1];
      if (left && right && left.group && left.group === right.group) t.group = left.group;
      else if (t.group && !(left && left.group === t.group) && !(right && right.group === t.group)) t.group = null;
    }
    this.normalize();
    this.sendState();
  }

  togglePin(id) {
    const t = this.tabs.find(x => x.id === id);
    if (!t) return;
    const pcBefore = this.pinnedCount;
    t.pinned = !t.pinned;
    if (t.pinned) t.group = null;
    this.moveTab(id, t.pinned ? pcBefore : pcBefore - 1);
  }

  toggleMute(id) {
    const t = this.tabs.find(x => x.id === id);
    if (!t) return;
    t.muted = !t.view.webContents.isAudioMuted();
    t.view.webContents.setAudioMuted(t.muted);
    this.sendState();
  }

  cycle(dir) {
    const i = this.tabs.findIndex(t => t.id === this.activeId);
    const n = this.tabs.length;
    this.activate(this.tabs[(i + dir + n) % n].id);
  }

  navigate(input) {
    const raw = String(input || '').trim();
    const panel = PANEL_URLS.exec(raw);
    if (panel) { this.ui.webContents.send('open-panel', panel[1].toLowerCase()); return; }
    const url = M.toUrl(raw, store.prefs().searchEngine);
    const t = this.active;
    if (url && t) { t.view.webContents.loadURL(url).catch(() => {}); t.view.webContents.focus(); }
  }

  openFind() { this.findOpen = true; this.layout(); this.ui.webContents.send('find-open'); this.ui.webContents.focus(); }
  closeFind() {
    this.findOpen = false;
    const t = this.active;
    if (t) t.view.webContents.stopFindInPage('clearSelection');
    this.layout();
    this.ui.webContents.send('find-close');
  }

  zoom(step) {
    const wc = this.active && this.active.view.webContents;
    if (!wc) return;
    const level = step === 0 ? 0 : Math.max(-5, Math.min(5, wc.getZoomLevel() + step));
    wc.setZoomLevel(level);
    // pro Seite merken (nicht im privaten Fenster)
    const host = hostOfUrl(wc.getURL());
    if (host && !this.isPrivate) {
      if (!store.data.zoomSites || typeof store.data.zoomSites !== 'object') store.data.zoomSites = {};
      if (level) store.data.zoomSites[host] = level; else delete store.data.zoomSites[host];
      store.save();
    }
    this.sendState();
  }

  displayUrl(u) {
    if (!u || u.startsWith('sakura://newtab')) return '';
    if (u.startsWith('sakura://error')) { try { return new URL(u).searchParams.get('u') || ''; } catch { return ''; } }
    return u;
  }

  state() {
    const a = this.active;
    const wc = a && a.view.webContents;
    const realUrl = a ? this.displayUrl(a.pending || a.url) : '';
    let host = '';
    try { host = new URL(realUrl).hostname.replace(/^www\./, ''); } catch {}
    return {
      private: this.isPrivate,
      theme: this.isPrivate ? null : { vars: theme().vars, dark: theme().dark },
      activeId: this.activeId,
      groups: [...this.groups.values()].map(g => ({ ...g, count: this.tabs.filter(t => t.group === g.id).length })),
      tabs: this.tabs.map(t => ({
        id: t.id, title: t.title || this.displayUrl(t.url) || 'Neuer Tab', favicon: t.favicon,
        loading: t.loading, audible: t.audible, muted: t.muted, pinned: t.pinned, group: t.group,
        newtab: (t.pending || t.url).startsWith('sakura://newtab'),
        floating: !!t.floating,
        container: t.container ? { n: t.container, name: containerName(t.container), color: CONTAINER_COLORS[t.container - 1] } : null,
        sleeping: !!t.pending && t.id !== this.activeId,
        split: this.inSplit(t.id) || undefined,
        volume: t.volume != null && t.volume !== 100 ? t.volume : undefined,
        wilt: wiltOf(this, t) || undefined
      })),
      splitOn: !!this.splitPair(),
      url: realUrl,
      secure: realUrl.startsWith('https://'),
      canBack: !!(wc && wc.navigationHistory.canGoBack()),
      canForward: !!(wc && wc.navigationHistory.canGoForward()),
      loading: !!(a && a.loading),
      bookmarked: !!(realUrl && store.findBookmark(realUrl)),
      blocked: wc ? blocker.count(wc.id) : 0,
      host,
      adblock: store.prefs().adblock,
      allowed: !!(host && (store.prefs().adblockAllow || []).includes(host)),
      cookieReject: store.prefs().cookieReject !== false,
      popups: a && a.popups ? a.popups.length : 0,
      popupBlock: store.prefs().popupBlock !== false,
      popupAllowed: !!(host && (store.prefs().popupAllow || []).includes(host)),
      cookieAllowed: !!(host && (store.prefs().cookieAllow || []).includes(host)),
      zoom: wc ? Math.round(Math.pow(1.2, wc.getZoomLevel()) * 100) : 100,
      extActions: this.isPrivate ? [] : extensions.actions(),
      downloads: downloads.summary(),
      gaming: gameWatch && gameWatch.game ? gameWatch.game : null,
      animations: store.prefs().animations !== false && !batterySaving(),
      saver: batterySaving(),
      readable: !!(a && (a.readable || a.reader)), reader: !!(a && a.reader),
      product: !!(a && a.product), watched: !!(a && /^https?:/i.test(realUrl) && watcher && watcher.all.some(x => x.url === realUrl)),
      liveOn: (() => { const c = channelFromUrl(realUrl); return !!(c && liveWatch && liveWatch.has(c.key)); })(),
      note: !this.isPrivate && !!noteFor(realUrl),
      translate: a && a.translateOffer ? { lang: a.translateOffer.lang, name: LANGS[a.translateOffer.lang], target: translateTo(), langs: LANGS } : null,
      darkSite: !!(host && Array.isArray(store.data.darkSites) && store.data.darkSites.includes(host)),
      remote: remoteControl, remoteClients, cookieReported: !!host && (store.data.cookieHard || []).includes(host),
      vertical: !!this.side,
      kiOpen: !!this.ki,
      spaceId: this.spaceId,
      spaces: this.spaces.map(s => ({ id: s.id, name: s.name, color: s.color, count: s.id === this.spaceId ? this.tabs.length : (s.tabs || []).length })),
      mediaBar: mediaBarInfo(this),
      profile: this.isPrivate ? null : profileInfo(),
      party: party && party.w === this ? { code: party.room.code, people: party.room.people } : null,
      focusUntil: Focus.activeUntil(store.data.focus), canNote: !this.isPrivate && !!noteKey(realUrl),
      streamer: streamerActive() ? { app: streamerApp, manual: (store.prefs().streamerMode || 'auto') === 'on', blurTabs: streamCfg().blurTabs, covered: !!(a && a.stCovered) } : null,
      media: !!(a && (a.hadMedia || a.audible)),
      sleep: sleepTimer ? { mode: sleepTimer.mode, until: sleepTimer.until || null, minutes: sleepTimer.minutes || null } : null,
      update: updater ? { state: updater.state.state, version: updater.state.version, percent: updater.state.percent } : null,
      scripts: realUrl ? M.scriptsFor(store.data.scripts, realUrl).length : 0,
      bar: barVisible() ? barItems() : null
    };
  }

  sendState() {
    clearTimeout(this._st);
    this._st = setTimeout(() => {
      if (this.win.isDestroyed() || this.ui.webContents.isDestroyed()) return;
      const st = this.state();
      this.ui.webContents.send('state', st);
      if (this.side && !this.side.webContents.isDestroyed()) this.side.webContents.send('state', st);
      if (this.ki && !this.ki.head.webContents.isDestroyed()) this.ki.head.webContents.send('state', st);
      const a = this.active;
      const prof = profileInfo();
      this.win.setTitle((a && a.title ? a.title + ' – ' : '') + (this.isPrivate ? 'Sakura Privat' : 'Sakura') + (prof && PROFILE ? ' (' + prof.name + ')' : ''));
      if (!this.isPrivate) saveSession();
    }, 16);
  }

  // ---------- Erweiterungs-Popup unter dem Symbol
  closePopup() {
    if (this.popup && !this.popup.isDestroyed()) { this.popup.close(); this.popupClosed = { id: this.popupId, at: Date.now() }; }
    this.popup = null;
  }

  openPopup(id, rect) {
    // Zweiter Klick aufs selbe Symbol schließt das Fenster (es ist beim Klick gerade erst zugegangen)
    const last = this.popupClosed;
    if (this.popup && !this.popup.isDestroyed() && this.popupId === id) { this.closePopup(); return; }
    if (last && last.id === id && Date.now() - last.at < 400) { this.popupClosed = null; return; }
    this.closePopup();
    this.popupId = id;
    const url = extensions.pageUrl(id, 'popup');
    if (!url) {
      const opt = extensions.pageUrl(id, 'options');
      if (opt) this.newTab(opt);
      else notice(this, 'Diese Erweiterung hat kein eigenes Fenster – sie arbeitet direkt auf den Webseiten.');
      return;
    }
    const cb = this.win.getContentBounds();
    const anchorRight = cb.x + Math.round(rect.x + rect.width);
    const top = cb.y + Math.round(rect.y + rect.height + 4);
    const opts = {
      width: 320, height: 200, x: anchorRight - 320, y: top, show: false, frame: false, resizable: false,
      skipTaskbar: true, minimizable: false, maximizable: false, fullscreenable: false, backgroundColor: '#FFFFFF',
      webPreferences: { session: this.ses, enablePreferredSizeMode: true, sandbox: true, contextIsolation: true }
    };
    let pop;
    try { pop = new BrowserWindow({ ...opts, parent: this.win }); } catch { pop = new BrowserWindow(opts); }
    this.popup = pop;
    const wc = pop.webContents;
    wc.on('preferred-size-changed', (e, size) => {
      if (pop.isDestroyed()) return;
      const w = Math.max(25, Math.min(800, size.width)), h = Math.max(25, Math.min(600, size.height));
      pop.setBounds({ x: anchorRight - w, y: top, width: w, height: h });
    });
    wc.setWindowOpenHandler(({ url: u }) => { this.newTab(u); this.closePopup(); return { action: 'deny' }; });
    const logIt = (level, msg, line, src) => { if (extOpenTab(id, msg, this)) return; if (level >= 2) extLogAdd(id, level === 3 ? 'Fehler' : 'Warnung', msg, 'Fenster: ' + String(src || '').split('/').pop() + ':' + line); };
    wc.on('console-message', (e, level, msg, line, src) => logIt(typeof e.level === 'string' ? ({ warning: 2, error: 3 }[e.level] || 0) : level, e.message || msg, e.lineNumber || line, e.sourceId || src));
    wc.on('did-fail-load', (e, code, desc, u) => extLogAdd(id, 'Fehler', `Fenster lädt nicht: ${desc} (${code})`, u));
    wc.on('render-process-gone', (e, d) => extLogAdd(id, 'Fehler', 'Fenster abgestürzt: ' + (d && d.reason)));
    wc.once('did-finish-load', () => {
      if (pop.isDestroyed()) return;
      pop.show(); pop.focus();
      // Bleibt das Fenster leer, startet die Erweiterung in Sakura nicht – dann erklären statt weiß stehen lassen
      setTimeout(async () => {
        if (pop.isDestroyed() || this.popup !== pop) return;
        const empty = await wc.executeJavaScript(`(() => { const b = document.body; if (!b) return true; const r = b.getBoundingClientRect();
          return !(b.innerText || '').trim() && !document.querySelector('img,svg,canvas,input,button,iframe,video') || r.height < 2; })()`).catch(() => false);
        if (!empty || pop.isDestroyed()) return;
        this.closePopup();
        const info = extensions.list().find(x => x.id === id) || {};
        const miss = info.missing && info.missing.length ? ` Ihr fehlen in Sakura: ${info.missing.slice(0, 4).join(', ')}.` : '';
        const pw = /pass|bitwarden|keeper|dashlane|vault|tresor/i.test(info.name || '');
        const i = await ask(this, {
          message: `„${info.name || 'Die Erweiterung'}“ startet in Sakura nicht richtig.`,
          detail: `Sakura kann nur einen Teil der Chrome-Funktionen für Erweiterungen.${miss}` + (pw ? ' Tipp: Exportiere deine Passwörter dort als CSV-Datei und übernimm sie in Sakuras eigenen Passwortmanager – er gleicht sie auch mit deinem Handy ab.' : ''),
          buttons: pw ? ['Passwörter importieren', 'Erweiterung entfernen', 'Schließen'] : ['Erweiterung entfernen', 'Schließen'], cancel: pw ? 2 : 1
        });
        if (pw && i === 0) this.ui.webContents.send('open-panel', 'passwords');
        if ((pw && i === 1) || (!pw && i === 0)) confirmRemoveExtension(this, { id, name: info.name || 'Erweiterung' });
      }, 7000);
    });
    wc.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape') this.closePopup(); });
    pop.on('blur', () => setTimeout(() => { if (this.popup === pop && !pop.isDestroyed() && !pop.webContents.isDevToolsOpened()) { extLogAdd(id, 'Hinweis', 'Fenster geschlossen, weil woanders hingeklickt wurde'); this.closePopup(); } }, 50));
    pop.on('closed', () => { if (this.popup === pop) this.popup = null; });
    wc.loadURL(url).catch(() => this.closePopup());
  }

  extMenu(id) {
    const info = extensions.list().find(x => x.id === id);
    if (!info) return;
    const opt = extensions.pageUrl(id, 'options');
    glassMenu(this, [
      { label: info.name, enabled: false },
      { type: 'separator' },
      { label: 'Optionen', enabled: !!opt, click: () => this.newTab(opt) },
      { label: 'Popup untersuchen', enabled: !!info.popup, click: () => { if (this.popup) this.popup.webContents.openDevTools({ mode: 'detach' }); } },
      { label: 'Alle Erweiterungen verwalten', click: () => this.ui.webContents.send('open-panel', 'extensions') },
      { type: 'separator' },
      { label: 'Ausschalten', click: () => extensions.setEnabled(id, false) },
      { label: 'Entfernen …', click: () => confirmRemoveExtension(this, info) }
    ]);
  }

  // Klick aufs Schloss in der Adressleiste: Daten nur dieser Seite löschen, Berechtigungen zurücksetzen
  siteMenu() {
    const t = this.active;
    let u; try { u = new URL(this.displayUrl(t.pending || t.url)); } catch { return; }
    if (!/^https?:$/.test(u.protocol)) return;
    const origin = u.origin, host = u.hostname, wc = t.view.webContents;
    const perms = Object.keys(store.data.permissions || {}).filter(k => k.split('|')[0] === u.host);
    glassMenu(this, [
      { label: host.replace(/^www\./, ''), enabled: false },
      { label: u.protocol === 'https:' ? 'Verbindung ist verschlüsselt' : 'Verbindung ist nicht verschlüsselt', enabled: false },
      { type: 'separator' },
      { label: 'Cache dieser Seite leeren', click: async () => {
        await clearSite(this.ses, origin, host, false);
        if (!wc.isDestroyed()) wc.reloadIgnoringCache();
        notice(this, `Cache von ${host} geleert`);
      } },
      { label: 'Alle Daten dieser Seite löschen …', click: async () => {
        const i = await ask(this, { message: `Alle Daten von ${host} löschen?`, detail: 'Cookies, Anmeldungen, gespeicherte Einstellungen und Cache dieser Seite gehen verloren. Du wirst dort abgemeldet.', buttons: ['Löschen', 'Abbrechen'], cancel: 1 });
        if (i !== 0) return;
        await clearSite(this.ses, origin, host, true);
        if (!wc.isDestroyed()) wc.reloadIgnoringCache();
        notice(this, `Daten von ${host} gelöscht`);
      } },
      { label: 'Berechtigungen zurücksetzen', enabled: perms.length > 0, click: () => {
        const p = { ...(store.data.permissions || {}) }; for (const k of perms) delete p[k];
        store.data.permissions = p; store.save();
        notice(this, `Berechtigungen von ${host} zurückgesetzt`);
      } }
    ]);
  }

  tabMenu(id) {
    const t = this.tabs.find(x => x.id === id);
    if (!t) return;
    const i = this.tabs.indexOf(t);
    const others = this.tabs.filter(x => x !== t && !x.pinned);
    const right = this.tabs.slice(i + 1).filter(x => !x.pinned);
    glassMenu(this, [
      { label: 'Neuer Tab rechts', click: () => this.newTab(NEWTAB, { index: i + 1 }) },
      { type: 'separator' },
      { label: 'Neu laden', click: () => t.view.webContents.reload() },
      { label: 'Duplizieren', click: () => this.newTab(this.displayUrl(t.pending || t.url) || NEWTAB, { index: i + 1, container: t.container }) },
      ...(this.isPrivate ? [] : [sendToDeviceMenu(this.displayUrl(t.pending || t.url), t.title)]),
      ...(this.isPrivate ? [] : [{
        label: 'In Konto-Tab öffnen',
        submenu: [...Array(CONTAINERS)].map((_, k) => ({
          label: containerName(k + 1), type: 'radio', checked: t.container === k + 1,
          click: () => this.newTab(this.displayUrl(t.pending || t.url) || NEWTAB, { index: i + 1, container: k + 1 })
        })).concat(t.container ? [{ type: 'separator' }, { label: 'Als normalen Tab öffnen', click: () => this.newTab(this.displayUrl(t.pending || t.url) || NEWTAB, { index: i + 1 }) }] : [])
      }]),
      this.inSplit(id) ? { label: 'Geteilte Ansicht beenden', click: () => this.unsplit() }
        : { label: 'Neben aktuellem Tab anzeigen', enabled: id !== this.activeId, click: () => this.splitWith(id) },
      { label: 'In neues Fenster verschieben', enabled: this.tabs.length > 1, click: () => uiCommands.tabToNewWindow(this, id) },
      { label: t.pinned ? 'Loslösen' : 'Anheften', click: () => this.togglePin(id) },
      { label: t.floating ? 'Video zurück in den Tab' : 'Video schweben lassen', accelerator: 'CmdOrCtrl+Alt+P', click: () => t.floating ? unfloat() : floatVideo(this, id) },
      ...(t.floating ? [] : [{ label: 'Als Spiele-Overlay über Spielen zeigen', click: () => gameOverlay(this, id) }]),
      { label: 'Tab schlafen legen', enabled: t.id !== this.activeId && !t.pending && /^https?:/i.test(t.url), click: () => this.sleepTab(id) },
      { type: 'separator' },
      { label: 'Zu neuer Gruppe hinzufügen', click: () => this.newGroup(id) },
      ...(this.groups.size ? [{
        label: 'Zu Gruppe hinzufügen',
        submenu: [...this.groups.values()].filter(g => g.id !== t.group).map(g => ({
          label: g.name || 'Unbenannte Gruppe (' + this.tabs.filter(x => x.group === g.id).length + ' Tabs)', click: () => this.addToGroup(id, g.id)
        }))
      }] : []),
      ...(t.group ? [{ label: 'Aus Gruppe entfernen', click: () => this.removeFromGroup(id) }] : []),
      { type: 'separator' },
      { label: t.muted ? 'Ton einschalten' : 'Stummschalten', click: () => this.toggleMute(id) },
      { type: 'separator' },
      { label: 'Tab schließen', accelerator: 'CmdOrCtrl+W', click: () => this.closeTab(id) },
      { label: 'Andere Tabs schließen', enabled: others.length > 0, click: () => others.forEach(x => this.closeTab(x.id)) },
      { label: 'Tabs rechts schließen', enabled: right.length > 0, click: () => right.forEach(x => this.closeTab(x.id)) },
      { type: 'separator' },
      { label: 'Geschlossenen Tab wieder öffnen', enabled: closedTabs.length > 0, click: () => reopenClosed(this) }
    ]);
  }

  pageMenu(tab, p) {
    if (tab.floating) return floatMenu();
    const wc = tab.view.webContents;
    const items = [];
    if (p.linkURL) {
      items.push(
        { label: 'Link in neuem Tab öffnen', click: () => this.newTab(p.linkURL, { background: true, index: this.tabs.indexOf(tab) + 1 }) },
        { label: 'Link in privatem Fenster öffnen', click: () => new SakuraWindow({ isPrivate: true, url: p.linkURL }) },
        { label: 'Link-Adresse kopieren', click: () => clipboard.writeText(p.linkURL) },
        { type: 'separator' }
      );
    }
    if (p.mediaType === 'image' && p.srcURL) {
      items.push(
        { label: 'Bild in neuem Tab öffnen', click: () => this.newTab(p.srcURL, { index: this.tabs.indexOf(tab) + 1 }) },
        { label: 'Bild speichern unter …', click: () => wc.downloadURL(p.srcURL) },
        { label: 'Bild kopieren', click: () => wc.copyImageAt(p.x, p.y) },
        { label: 'Bildadresse kopieren', click: () => clipboard.writeText(p.srcURL) },
        ...(/^https?:/i.test(p.srcURL) ? [{ label: 'Bild rückwärts suchen', submenu: [
          { label: 'Mit Google Lens', click: () => this.newTab('https://lens.google.com/uploadbyurl?url=' + encodeURIComponent(p.srcURL), { index: this.tabs.indexOf(tab) + 1 }) },
          { label: 'Mit Bing', click: () => this.newTab('https://www.bing.com/images/search?view=detailv2&iss=sbi&q=imgurl:' + encodeURIComponent(p.srcURL), { index: this.tabs.indexOf(tab) + 1 }) },
          { label: 'Mit Yandex', click: () => this.newTab('https://yandex.com/images/search?rpt=imageview&url=' + encodeURIComponent(p.srcURL), { index: this.tabs.indexOf(tab) + 1 }) }
        ] }] : []),
        { type: 'separator' }
      );
    }
    if (p.isEditable) {
      if (p.misspelledWord && p.dictionarySuggestions.length) {
        for (const s of p.dictionarySuggestions.slice(0, 4)) items.push({ label: s, click: () => wc.replaceMisspelling(s) });
        items.push({ type: 'separator' });
      }
      items.push(
        { label: 'Ausschneiden', role: 'cut', enabled: p.editFlags.canCut },
        { label: 'Kopieren', role: 'copy', enabled: p.editFlags.canCopy },
        { label: 'Einfügen', role: 'paste', enabled: p.editFlags.canPaste },
        { label: 'Alles auswählen', role: 'selectAll' }
      );
      if (!this.isPrivate && tempMail && /^https?:/i.test(p.pageURL || '')) items.push({ type: 'separator' }, {
        label: 'Wegwerf-E-Mail einfügen',
        click: async () => {
          try {
            const info = tempMail.info() || await tempMail.create();
            if (!wc.isDestroyed()) wc.insertText(info.address);
            this.ui.webContents.send('toast', `Wegwerf-Adresse eingefügt – Post kommt unter Menü → Werkzeuge → Wegwerf-E-Mail an.`);
          } catch (e) { this.ui.webContents.send('toast', e.message); }
        }
      });
    } else if (p.selectionText) {
      const sel = p.selectionText.trim().slice(0, 60);
      items.push(
        { label: 'Kopieren', role: 'copy' },
        { label: `Suchen nach „${sel.length > 30 ? sel.slice(0, 30) + '…' : sel}“`, click: () => this.newTab(M.toUrl(sel, store.prefs().searchEngine), { index: this.tabs.indexOf(tab) + 1 }) },
        { label: 'Auswahl übersetzen', click: () => this.newTab(`https://translate.google.com/?sl=auto&tl=${translateTo()}&op=translate&text=` + encodeURIComponent(p.selectionText.slice(0, 4000)), { index: this.tabs.indexOf(tab) + 1 }) },
        { label: `Mit ${kiProvider().label} erklären`, click: () => kiAsk(this, 'ask', p.selectionText) },
        ...(!this.isPrivate && noteKey(tab.url) ? [{ label: 'Markieren', submenu: [['gelb', 'Gelb'], ['rosa', 'Rosa'], ['gruen', 'Grün'], ['blau', 'Blau']].map(([c, l]) => ({ label: l, click: () => hlAdd(tab, c) })) }] : [])
      );
    } else if (!p.linkURL && p.mediaType === 'none') {
      items.push(
        { label: 'Zurück', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
        { label: 'Vorwärts', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
        { label: 'Neu laden', click: () => wc.reload() },
        { type: 'separator' },
        { label: 'Seite übersetzen', click: () => translatePage(this) },
        ...(this.isPrivate ? [] : [sendToDeviceMenu(this.displayUrl(tab.url), tab.title)]),
        { label: 'Preis beobachten (Preiswecker)', click: () => uiCommands.watchPage(this) },
        { label: 'Als PDF speichern …', click: () => savePdf(this) },
        { label: 'Bildschirmfoto speichern …', click: () => screenshot(this) },
        { label: 'Ganze Seite als Bild …', click: () => screenshot(this, true) },
        { label: 'Drucken …', click: () => wc.print() }
      );
    }
    items.push({ type: 'separator' }, { label: 'Untersuchen', click: () => wc.inspectElement(p.x, p.y) });
    glassMenu(this, items, wc);
  }
}

// ---------------------------------------------------------------- Seitenwerkzeuge
function stamp() {
  const d = new Date(), z = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}.${z(d.getMinutes())}.${z(d.getSeconds())}`;
}
function safeName(s) { return String(s || 'Seite').replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Seite'; }

function translatePage(w, lang = translateTo()) {
  const a = w.active;
  const u = a && w.displayUrl(a.url);
  if (!LANGS[lang]) lang = 'de';
  if (u && /^https?:/.test(u)) { a.translateOffer = null; a.view.webContents.loadURL(`https://translate.google.com/translate?sl=auto&tl=${lang}&u=` + encodeURIComponent(u)); }
}
/** Nach dem Laden: Sprache der Seite (lang-Angabe) mit der Wunschsprache vergleichen und ggf. die Leiste anbieten */
async function offerTranslate(tab) {
  const wc = tab.view.webContents;
  const url = wc.getURL();
  if (!/^https?:/i.test(url) || /\.translate\.goog$/i.test(hostOfUrl(url)) || store.data.translateOff) return;
  let lang = '';
  try { lang = String(await wc.executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code: '(document.documentElement.lang || "").toLowerCase()' }]) || ''); } catch {}
  lang = lang.split(/[-_]/)[0];
  const never = Array.isArray(store.data.translateNever) ? store.data.translateNever : [];
  if (!LANGS[lang] || lang === translateTo() || never.includes(lang) || tab.translateDismissed === hostOfUrl(url)) return;
  if (tab.translateOffer && tab.translateOffer.lang === lang) return;
  tab.translateOffer = { lang };
  tab.w.layout(); tab.w.sendState();
}

async function savePdf(w) {
  const a = w.active;
  if (!a) return;
  const r = await dialog.showSaveDialog(w.win, {
    title: 'Als PDF speichern', defaultPath: path.join(app.getPath('downloads'), safeName(a.title) + '.pdf'),
    filters: [{ name: 'PDF-Dokument', extensions: ['pdf'] }]
  });
  if (r.canceled || !r.filePath) return;
  try {
    const data = await a.view.webContents.printToPDF({ printBackground: true, pageSize: 'A4' });
    fs.writeFileSync(r.filePath, data);
    shell.showItemInFolder(r.filePath);
  } catch (e) {
    notice(w, 'Die PDF konnte nicht gespeichert werden: ' + e.message);
  }
}

// Ganze Seite über das DevTools-Protokoll (auch der Teil unterhalb des Fensters)
async function captureFullPage(wc) {
  const dbg = wc.debugger;
  let attached = false;
  try {
    if (!dbg.isAttached()) { dbg.attach('1.3'); attached = true; }
    const m = await dbg.sendCommand('Page.getLayoutMetrics');
    const size = m.cssContentSize || m.contentSize;
    const width = Math.max(1, Math.ceil(size.width)), height = Math.max(1, Math.min(Math.ceil(size.height), 16000));
    const r = await dbg.sendCommand('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width, height, scale: 1 } });
    return nativeImage.createFromBuffer(Buffer.from(r.data, 'base64'));
  } finally {
    if (attached) try { dbg.detach(); } catch {}
  }
}

// Bildschirmfoto: aufnehmen und im Editor (sakura://screenshot) zuschneiden, malen, markieren, unkenntlich machen
let pendingShot = null;
async function screenshot(w, full = false) {
  const a = w.active;
  if (!a) return;
  let img = null;
  if (full) try { img = await captureFullPage(a.view.webContents); } catch { img = null; }
  if (!img || img.isEmpty()) img = await a.view.webContents.capturePage();
  if (!img || img.isEmpty()) { w.ui.webContents.send('toast', 'Auf dieser Seite geht kein Bildschirmfoto.'); return; }
  pendingShot = img.toDataURL();
  w.newTab('sakura://screenshot/', { index: w.tabs.indexOf(a) + 1 });
}
/** Bild in die Zwischenablage (Electron 45: Zwischenablage wie im Web mit ClipboardItem) */
async function writeClipboardImage(img) {
  try {
    const { ClipboardItem } = require('electron');
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([img.toPNG()], { type: 'image/png' }) })]);
    return true;
  } catch (e) { console.error('Bild kopieren', e && e.message); return false; }
}
const shotImage = d => (typeof d === 'string' && /^data:image\/png;base64,/.test(d) && d.length < 80e6) ? nativeImage.createFromDataURL(d) : null;

// Cookie-Banner automatisch ablehnen (assets/cookie-reject.js)
let cookieScript = null;
const REPORT_URL = 'https://sakura-sync.netlify.app/api/report';
/** Gemeldete Seiten an den Sakura-Server schicken; was nicht ankam, bleibt für den nächsten Versuch liegen */
async function flushCookieReports() {
  const q = store.data.cookieReportQueue || [];
  const left = [];
  for (const host of q) {
    try {
      const r = await net.fetch(REPORT_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'cookie', host, v: app.getVersion() }) });
      if (!r.ok && r.status >= 500) left.push(host); // 4xx: Meldung ungültig, nicht wiederholen
    } catch { left.push(host); }
  }
  store.data.cookieReportQueue = left; store.save();
  return left;
}
function cookieRejectOn(url) {
  const p = store.prefs();
  if (p.cookieReject === false) return false;
  let host = '';
  try { host = new URL(url).hostname.replace(/^www\./, ''); } catch { return false; }
  return /^https?:/.test(url) && !(p.cookieAllow || []).includes(host);
}
function runCookieReject(wc, pid, rid) {
  if (wc.isDestroyed() || !cookieRejectOn(wc.getURL())) return;
  if (cookieScript == null) { try { cookieScript = fs.readFileSync(path.join(__dirname, 'assets', 'cookie-reject.js'), 'utf8'); } catch { cookieScript = ''; } }
  if (!cookieScript) return;
  try {
    const target = pid != null && webFrameMain ? webFrameMain.fromId(pid, rid) : wc;
    // Selbst gemeldete Seite: sofort der gründlichere Modus (fest eingetragen wird sie beim wöchentlichen Update)
    let top = ''; try { top = new URL(wc.getURL()).hostname.replace(/^www\./, ''); } catch {}
    const hard = (store.data.cookieHard || []).some(h => top === h || top.endsWith('.' + h));
    if (target) target.executeJavaScript((hard ? 'window.__sakuraCookieHard = true;\n' : '') + cookieScript, false).catch(() => {});
  } catch { /* Rahmen schon weg */ }
}

// Videos und Serien: weiterschauen, Intro überspringen, nächste Folge (assets/video.js)
let videoScript = null;
// Bild-in-Bild-Knopf über Videos (assets/pip.js)
let pipScript = null;
function runPip(wc, pid, rid) {
  if (store.prefs().pipButton === false || wc.isDestroyed() || !/^https?:/i.test(wc.getURL())) return;
  if (pipScript == null) { try { pipScript = fs.readFileSync(path.join(__dirname, 'assets', 'pip.js'), 'utf8'); } catch { pipScript = ''; } }
  if (!pipScript) return;
  try {
    const target = pid != null && webFrameMain ? webFrameMain.fromId(pid, rid) : wc;
    if (target) target.executeJavaScript(pipScript, false).catch(() => {});
  } catch { /* Rahmen schon weg */ }
}

function runVideoHelper(wc, pid, rid) {
  const p = store.prefs();
  if (wc.isDestroyed() || (p.videoResume === false && p.skipIntro === false && p.autoNext === false)) return;
  if (!/^https?:/i.test(wc.getURL())) return;
  if (videoScript == null) { try { videoScript = fs.readFileSync(path.join(__dirname, 'assets', 'video.js'), 'utf8'); } catch { videoScript = ''; } }
  if (!videoScript) return;
  const cfg = JSON.stringify({ resume: p.videoResume !== false, intro: p.skipIntro !== false, next: p.autoNext !== false });
  try {
    const target = pid != null && webFrameMain ? webFrameMain.fromId(pid, rid) : wc;
    if (target) target.executeJavaScript(`window.__sakuraVideoConfig = ${cfg};\n${videoScript}`, false).catch(() => {});
  } catch { /* Rahmen schon weg */ }
}
/** Schlüssel für die gemerkte Videostelle: Adresse ohne Sprungmarke und ohne Zeit-Angaben */
function videoKey(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    u.hash = '';
    for (const k of ['t', 'start', 'time_continue', 'si', 'pp']) u.searchParams.delete(k);
    return u.toString();
  } catch { return null; }
}

// ---------------------------------------------------------------- Passwortmanager
function tabOfSender(sender) {
  for (const w of windows) { const t = w.tabs.find(x => x.view.webContents === sender); if (t) return { w, t }; }
  return null;
}
const pwPrompting = new Set();
async function offerSavePassword(sender, url, d) {
  const f = tabOfSender(sender);
  if (!f || f.w.isPrivate || store.prefs().passwordManager === false || store.prefs().passwordSave === false || !vault.available || vault.isNever(url)) return;
  if (!d || typeof d.password !== 'string' || !d.password) return;
  const st = vault.check(url, d.username, d.password);
  if (!st || st === 'same' || pwPrompting.has(f.t.id)) return;
  pwPrompting.add(f.t.id);
  try {
    const host = Passwords.originOf(url).replace(/^https?:\/\/(www\.)?/, '');
    const r = await ask(f.w, {
      message: st === 'new' ? `Passwort für ${host} speichern?` : `Neues Passwort für ${host} übernehmen?`,
      detail: `Benutzer: ${String(d.username || '') || '(ohne Benutzername)'} – wird mit deinem Windows-Konto verschlüsselt gespeichert.`,
      buttons: [st === 'new' ? 'Speichern' : 'Aktualisieren', 'Nie für diese Seite', 'Nicht jetzt'], cancel: 2
    });
    if (r === 0) { vault.upsert(url, d.username, d.password); notice(f.w, 'Passwort gespeichert'); }
    if (r === 1) vault.addNever(url);
  } catch (e) { console.error('Passwort speichern:', e.message); }
  finally { pwPrompting.delete(f.t.id); }
}

// ---------------------------------------------------------------- Multistream
/** Kacheln für 1–4 Streams: eins groß, zwei nebeneinander, drei/vier im 2×2-Raster */
function multistreamLayout(n, w, h) {
  if (n <= 1) return [{ x: 0, y: 0, width: w, height: h }];
  if (n === 2) return [0, 1].map(i => ({ x: Math.round(i * w / 2), y: 0, width: Math.round(w / 2), height: h }));
  return [0, 1, 2, 3].slice(0, n).map(i => ({ x: (i % 2) * Math.round(w / 2), y: Math.floor(i / 2) * Math.round(h / 2), width: Math.round(w / 2), height: Math.round(h / 2) }));
}
function openMultistream(channels) {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const win = new BaseWindow({
    width: Math.min(1600, area.width), height: Math.min(920, area.height), title: 'Multistream – ' + channels.join(', '),
    backgroundColor: '#000000', icon: ICON, autoHideMenuBar: true
  });
  const views = channels.map((c, i) => {
    const v = new WebContentsView({ webPreferences: { session: session.defaultSession, sandbox: true, contextIsolation: true } });
    v.setBackgroundColor('#000000');
    win.contentView.addChildView(v);
    const wc = v.webContents;
    wc.setWindowOpenHandler(({ url }) => {
      const w = [...windows].find(x => !x.isPrivate) || new SakuraWindow();
      if (/^https:\/\//.test(url)) w.newTab(url);
      return { action: 'deny' };
    });
    // Ton nur beim zuletzt angeklickten Stream
    wc.on('input-event', (e, ie) => { if (ie.type === 'mouseDown') views.forEach(x => x.webContents.setAudioMuted(x !== v)); });
    wc.setAudioMuted(i > 0);
    wc.loadURL(`https://player.twitch.tv/?channel=${encodeURIComponent(c)}&parent=twitch.tv&player=popout&muted=false`).catch(() => {});
    return v;
  });
  const fit = () => {
    if (win.isDestroyed()) return;
    const b = win.getContentBounds();
    multistreamLayout(views.length, b.width, b.height).forEach((r, i) => views[i].setBounds(r));
  };
  win.on('resize', fit);
  win.on('closed', () => views.forEach(v => { if (!v.webContents.isDestroyed()) v.webContents.close(); }));
  fit();
  return win;
}

// ---------------------------------------------------------------- Streamer-Modus
let streamerApp = null; // laufendes Streaming-Programm (OBS …)
/** Ist der Streamer-Modus gerade aktiv? Einstellung streamerMode: 'auto' (wenn OBS läuft) | 'on' | 'off' */
function streamerActive() {
  const m = store.prefs().streamerMode || 'auto';
  return m === 'on' || (m === 'auto' && !!streamerApp);
}

// Streamer-Modus auf Webseiten: heikle Seiten abdecken, E-Mail/Telefon/IBAN und Anmeldefelder unscharf
const STREAM_SITES = ['mail.google.com', 'outlook.live.com', 'outlook.office.com', 'mail.yahoo.com', 'web.de', 'gmx.net', 'gmx.de', 'web.whatsapp.com', 'web.telegram.org',
  'paypal.com', 'klarna.com', 'myaccount.google.com', 'accounts.google.com', 'sparkasse.de', 'dkb.de', 'ing.de', 'n26.com', 'comdirect.de', 'commerzbank.de', 'postbank.de', 'deutsche-bank.de', 'volksbank.de'];
function streamCfg() {
  const c = store.data.streamer && typeof store.data.streamer === 'object' ? store.data.streamer : {};
  const sites = Array.isArray(c.sites) ? c.sites : STREAM_SITES;
  return { sites, blurTabs: c.blurTabs === true, mute: c.mute !== false, blurPage: c.blurPage !== false };
}
const STREAM_BLUR_CSS = `[data-sakura-blur], input[type=email], input[type=password], input[type=tel], input[autocomplete~="email"], input[autocomplete~="username"],
  input[autocomplete~="tel"], input[name*="mail" i], input[name*="phone" i], input[name*="iban" i] { filter: blur(7px) !important; }`;
const STREAM_COVER_CSS = `html { overflow: hidden !important; } body { visibility: hidden !important; }
  html::after { content: "Im Stream ausgeblendet – private Seite"; visibility: visible; position: fixed; inset: 0; display: grid; place-items: center;
    background: #1C1A33; color: #EEE7E2; font: 600 22px "Segoe UI", system-ui, sans-serif; z-index: 2147483647; }`;
const STREAM_WORLD = 1004;
function streamSensitive(url) {
  let h = ''; try { h = new URL(url).hostname.replace(/^www\./, ''); } catch { return false; }
  return streamCfg().sites.some(s => h === s || h.endsWith('.' + s));
}
async function applyStreamer(tab) {
  const wc = tab.view.webContents;
  if (wc.isDestroyed() || tab.pending) return;
  const url = wc.getURL();
  const on = streamerActive() && /^https?:/i.test(url);
  if (tab.stReveal && hostOfUrl(url) !== tab.stRevealHost) tab.stReveal = false; // „Kurz zeigen“ gilt nur für diese Seite
  const cfg = streamCfg();
  const want = { blur: on && cfg.blurPage, cover: on && !tab.stReveal && streamSensitive(url) };
  for (const k of ['blur', 'cover']) {
    if (want[k] && !tab['st_' + k]) tab['st_' + k] = await wc.insertCSS(k === 'blur' ? STREAM_BLUR_CSS : STREAM_COVER_CSS).catch(() => null);
    if (!want[k] && tab['st_' + k]) { wc.removeInsertedCSS(tab['st_' + k]).catch(() => {}); tab['st_' + k] = null; }
  }
  if (want.blur) wc.executeJavaScriptInIsolatedWorld(STREAM_WORLD, [{ code: readerFile('streamer.js') }]).catch(() => {});
  tab.stCovered = want.cover;
}
function applyStreamerAll() { for (const w of windows) for (const t of w.tabs) applyStreamer(t).then(() => w.sendState()).catch(() => {}); }

// ---------------------------------------------------------------- Seitenüberwachung
let watchScript = null;
const readWatchScript = () => {
  if (watchScript == null) { try { watchScript = fs.readFileSync(path.join(__dirname, 'assets', 'watch.js'), 'utf8'); } catch { watchScript = ''; } }
  return watchScript;
};
/** Seite unsichtbar laden und Preis/Verfügbarkeit auslesen */
async function extractPage(url) {
  const win = new BrowserWindow({ show: false, width: 1280, height: 900, webPreferences: { session: session.defaultSession, sandbox: true, contextIsolation: true } });
  try {
    const wc = win.webContents;
    wc.setAudioMuted(true);
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    await Promise.race([wc.loadURL(url), new Promise((_, rej) => setTimeout(() => rej(new Error('Zeitüberschreitung')), 30000))]);
    await new Promise(r => setTimeout(r, 2500)); // Shops laden Preise oft nach
    return await wc.executeJavaScript(readWatchScript(), true);
  } finally {
    if (!win.isDestroyed()) win.destroy ? win.destroy() : win.close();
  }
}
function watchNotify(w, change) {
  if (quietActive() || (streamerActive() && streamCfg().mute)) return; // Ruhemodus: steht trotzdem im Preiswecker
  try {
    if (!Notification || !Notification.isSupported()) return;
    const n = new Notification({ title: change.text, body: w.title, icon: ICON });
    n.on('click', () => {
      const win = [...windows].find(x => !x.isPrivate) || new SakuraWindow();
      win.newTab(w.url); win.win.focus();
    });
    n.show();
  } catch {}
}
async function watchActive(w) {
  const t = w.active;
  const url = t && w.displayUrl(t.url);
  if (!url || !/^https?:/i.test(url)) return { error: 'Öffne zuerst die Seite, die du überwachen willst.' };
  let r = null;
  try { r = await t.view.webContents.executeJavaScript(readWatchScript(), true); } catch {}
  try {
    const entry = watcher.add(url, r);
    broadcast('watches-changed');
    const what = entry.price != null ? `Aktueller Preis: ${require('./lib/watch').fmtPrice(entry.price, entry.currency)}.` : entry.available === false ? 'Gerade nicht verfügbar.' : 'Gerade verfügbar.';
    return { ok: true, message: `Sakura überwacht jetzt „${entry.title}“. ${what} Du bekommst eine Nachricht, wenn sich der Preis ändert oder es wieder verfügbar ist.` };
  } catch (e) { return { error: e.message }; }
}

// ---------------------------------------------------------------- Lesemodus (Mozilla Readability)
// Läuft in einer abgeschotteten Welt der Seite (READER_WORLD): Die Webseite kann nicht hineinpfuschen,
// und fremder Inhalt kommt nie in eine sakura://-Seite mit Sonderrechten.
const READER_WORLD = 1001;
const readerSrc = {};
function readerFile(key) {
  if (readerSrc[key] != null) return readerSrc[key];
  try {
    if (key === 'readability') {
      const src = fs.readFileSync(require.resolve('@mozilla/readability/Readability.js'), 'utf8');
      readerSrc[key] = `(function(){\n${src}\n;window.__sakuraReadability = Readability;})();`;
    } else if (key === 'readerable') {
      const src = fs.readFileSync(require.resolve('@mozilla/readability/Readability-readerable.js'), 'utf8');
      readerSrc[key] = `(function(){\n${src}\n;try { return isProbablyReaderable(document, { minContentLength: 180, minScore: 30 }); } catch (e) { return false; }})()`;
    } else readerSrc[key] = fs.readFileSync(path.join(__dirname, 'assets', key), 'utf8');
  } catch { readerSrc[key] = ''; }
  return readerSrc[key];
}
// Produktseite? (für den Preis-Knopf in der Adressleiste) – nur ein kurzer Blick auf strukturierte Daten
const PRODUCT_JS = `(function () {
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) if (/"@type"\\s*:\\s*(\\[[^\\]]*)?"Product"/.test(s.textContent)) return true;
  const m = document.querySelector('meta[property="og:type"]');
  if (m && /product/i.test(m.content || '')) return true;
  return !!document.querySelector('meta[property="product:price:amount"], [itemprop="price"], #corePrice_feature_div, #priceblock_ourprice, .game_purchase_price');
})()`;
// Zeitreise: nach dem Laden (und kurzer Ruhe) einen Stand der Seite aufheben – nur wenn eingeschaltet
function timeTravelSnap(tab) {
  if (!timeTravel || store.data.timeTravel !== true || tab.w.isPrivate) return;
  const wc = tab.view.webContents;
  const url = wc.isDestroyed() ? '' : wc.getURL();
  if (!timeTravel.wants(url)) return;
  setTimeout(async () => {
    if (wc.isDestroyed() || wc.getURL() !== url || wc.isLoading() || !timeTravel.wants(url)) return;
    try {
      // Keine Stände von Seiten mit Passwortfeld (Anmeldungen)
      if (await wc.executeJavaScript('!!document.querySelector("input[type=password]")', true)) return;
      const file = timeTravel.newFile();
      await wc.savePage(file, 'MHTML');
      timeTravel.add(url, wc.getTitle(), file);
    } catch {}
  }, 4000);
}
async function checkProduct(tab) {
  const wc = tab.view.webContents;
  if (wc.isDestroyed() || tab.w.isPrivate || !/^https?:/i.test(wc.getURL())) return;
  try {
    const ok = !!(await wc.executeJavaScript(PRODUCT_JS, true));
    if (ok !== !!tab.product) { tab.product = ok; tab.w.sendState(); }
  } catch {}
}
// Vorlesen (assets/readaloud.js) in einer abgeschotteten Welt der Seite: Stimme und Steuerleiste, Seite kann nicht hineinpfuschen
const READ_WORLD = 1002;
async function readAloud(w) {
  const t = w.active;
  if (!t || t.pending || t.view.webContents.isDestroyed()) return null;
  const code = readerFile('readaloud.js');
  try {
    const r = await t.view.webContents.executeJavaScriptInIsolatedWorld(READ_WORLD, [{ code: code + '\n;window.__sakuraRead && window.__sakuraRead()' }]);
    if (r === 'empty') w.ui.webContents.send('toast', 'Auf dieser Seite gibt es keinen Text zum Vorlesen.');
    return r;
  } catch { return null; }
}
async function checkReadable(tab) {
  const wc = tab.view.webContents;
  if (wc.isDestroyed() || tab.reader || !/^https?:/i.test(wc.getURL()) || !wc.executeJavaScriptInIsolatedWorld) return;
  const code = readerFile('readerable');
  if (!code) return;
  try {
    const ok = !!(await wc.executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code }]));
    if (ok !== !!tab.readable) { tab.readable = ok; tab.w.sendState(); }
  } catch {}
}
// ---------- Leseliste: Artikel als reinen Text für später speichern (nur lokal)
async function addToReadlist(w) {
  const t = w.active;
  const url = t && w.displayUrl(t.url);
  if (!url || !/^https?:/i.test(url)) return { error: 'Öffne zuerst den Artikel, den du dir merken willst.' };
  if (!Array.isArray(store.data.readlist)) store.data.readlist = [];
  if (store.data.readlist.some(x => x.url === url)) return { ok: true, message: 'Schon in deiner Leseliste.' };
  let r = null;
  const wc = t.view.webContents;
  try {
    const lib = readerFile('readability'), grab = readerFile('readlist-grab.js');
    if (lib && grab && wc.executeJavaScriptInIsolatedWorld) r = await wc.executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code: `${lib}\n${grab}` }]);
  } catch {}
  const blocks = (r && Array.isArray(r.blocks) ? r.blocks : []).filter(b => b && typeof b.x === 'string' && ['p', 'h', 'q', 'li'].includes(b.t))
    .slice(0, 800).map(b => ({ t: b.t, x: b.x.slice(0, 5000) }));
  store.data.readlist.unshift({
    id: M.newId(), url, title: String((r && r.title) || t.title || url).slice(0, 300), byline: String((r && r.byline) || '').slice(0, 200),
    site: String((r && r.site) || '').slice(0, 100), blocks, savedAt: Date.now(), read: false
  });
  store.data.readlist = store.data.readlist.slice(0, 300);
  store.save();
  broadcast('readlist-changed');
  return { ok: true, message: blocks.length ? 'Zur Leseliste hinzugefügt – auch offline lesbar.' : 'Zur Leseliste hinzugefügt (ohne Offline-Text).' };
}

async function toggleReader(w) {
  const t = w.active;
  if (!t) return false;
  const wc = t.view.webContents;
  if (t.reader) { t.reader = false; wc.reload(); w.sendState(); return false; }
  const lib = readerFile('readability'), view = readerFile('reader.js'), css = readerFile('reader.css');
  if (!lib || !view || !wc.executeJavaScriptInIsolatedWorld) return false;
  const p = store.prefs();
  const prefs = JSON.stringify({ size: Math.max(14, Math.min(32, Number(p.readerSize) || 20)), theme: ['hell', 'sepia', 'dunkel'].includes(p.readerTheme) ? p.readerTheme : 'sepia' });
  try {
    if (css) await wc.insertCSS(css);
    // Ein einziges Skript: bei mehreren liefert Electron das Ergebnis des letzten nicht zurück
    const ok = await wc.executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code: `${lib}\nwindow.__sakuraReaderPrefs = ${prefs};\n${view}` }], true);
    t.reader = ok === true || ok === 'schon';
  } catch { t.reader = false; }
  if (!t.reader) notice(w, 'Diese Seite lässt sich nicht im Lesemodus anzeigen – er funktioniert bei Artikeln mit genug Text.');
  w.sendState();
  return t.reader;
}

// ---------------------------------------------------------------- Popup-Blocker
const clickIntents = new Map(); // webContents-ID → letzter Klick auf der Seite { at, href, interactive }
function popupVerdict(tab, url, features) {
  const p = store.prefs();
  const opener = tab.view.webContents.getURL();
  const host = hostOfUrl(opener);
  if (p.popupBlock === false || (host && (p.popupAllow || []).includes(host)) || /^sakura:/.test(opener)) return { allow: true };
  const adsOn = p.adblock !== false && !(host && (p.adblockAllow || []).includes(host));
  return Popups.decidePopup({
    url, opener, features, lastInput: tab.lastInput, intent: clickIntents.get(tab.view.webContents.id) || null,
    isAd: adsOn ? h => blocker.isBlocked(h) || blocker.isPopupAd(url, opener) : null
  });
}

// ---------------------------------------------------------------- Video und Ton
// Kino-Modus, Helligkeit, Bass/Dialog, Equalizer (assets/media.js). Helligkeit und Ton gelten pro Seite und
// werden gemerkt (nur lokal), der Kino-Modus nur für den Tab.
const MEDIA_DEFAULT = { brightness: 100, bass: 0, dialog: false, eq: [0, 0, 0, 0, 0] };
let mediaScript = null;
const hostOfUrl = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
function siteMedia(host) {
  const s = (store.data.mediaSites || {})[host];
  return { ...MEDIA_DEFAULT, ...(s || {}), eq: (s && Array.isArray(s.eq) ? s.eq : MEDIA_DEFAULT.eq).slice(0, 5) };
}
function cleanMedia(p) {
  const out = {};
  if ('brightness' in p) out.brightness = Math.max(30, Math.min(200, Math.round(Number(p.brightness) || 100)));
  if ('bass' in p) out.bass = Math.max(0, Math.min(12, Math.round(Number(p.bass) || 0)));
  if ('dialog' in p) out.dialog = !!p.dialog;
  if ('eq' in p && Array.isArray(p.eq)) out.eq = [0, 1, 2, 3, 4].map(i => Math.max(-12, Math.min(12, Math.round(Number(p.eq[i]) || 0))));
  if ('cinema' in p) out.cinema = !!p.cinema;
  if ('volume' in p) out.volume = Math.max(0, Math.min(200, Math.round(Number(p.volume))) || 0);
  return out;
}
async function mediaCall(wc, expr) {
  if (!wc || wc.isDestroyed() || !/^https?:/i.test(wc.getURL())) return null;
  if (mediaScript == null) { try { mediaScript = fs.readFileSync(path.join(__dirname, 'assets', 'media.js'), 'utf8'); } catch { mediaScript = ''; } }
  if (!mediaScript) return null;
  try { return await wc.executeJavaScript(`${mediaScript}\n;(${expr})`, true); } catch { return null; }
}
// Clip-Knopf (assets/clip.js): letzte 30 Sekunden eines Videos speichern
let clipScript = null;
async function clipCall(wc, expr) {
  if (!wc || wc.isDestroyed() || !/^https?:/i.test(wc.getURL())) return null;
  if (clipScript == null) { try { clipScript = fs.readFileSync(path.join(__dirname, 'assets', 'clip.js'), 'utf8'); } catch { clipScript = ''; } }
  if (!clipScript) return null;
  try { return await wc.executeJavaScript(`${clipScript}\n;(${expr})`, true); } catch { return null; }
}
async function clipSave(w) {
  const t = w.active;
  const r = t ? await clipCall(t.view.webContents, 'window.__sakuraClip.save()') : null;
  const msg = !r ? 'Auf dieser Seite gibt es kein Video.' : r.error ? r.error : `Clip gespeichert (${r.seconds} Sek.) – er liegt im Download-Ordner.`;
  if (!w.ui.webContents.isDestroyed()) w.ui.webContents.send('toast', msg);
  return r || { error: msg };
}

function applyTabMedia(tab) {
  const host = hostOfUrl(tab.url);
  const st = { ...siteMedia(host), cinema: !!(tab.media && tab.media.cinema), volume: tab.volume == null ? 100 : tab.volume };
  return mediaCall(tab.view.webContents, `window.__sakuraMedia.apply(${JSON.stringify(st)})`);
}
/** Beim Laden: gemerkte Einstellungen der Seite anwenden (nur wenn nicht Standard) */
function applySiteMedia(tab) {
  const host = hostOfUrl(tab.view.webContents.getURL());
  if (!host || (!(store.data.mediaSites || {})[host] && (tab.volume == null || tab.volume === 100))) return;
  applyTabMedia(tab);
}

// Sleep-Timer: nach einer Zeit oder am Ende der Folge alles anhalten
let sleepTimer = null; // { mode: 'time' | 'episode', until, timer, tabId }
function pauseEverything() {
  for (const w of windows) for (const t of w.tabs) {
    const wc = t.view.webContents;
    if (wc.isDestroyed() || t.pending) continue;
    const js = 'document.querySelectorAll("video, audio").forEach(m => { try { m.pause(); } catch (e) {} })';
    try { for (const f of wc.mainFrame ? wc.mainFrame.framesInSubtree : []) f.executeJavaScript(js).catch(() => {}); } catch {}
    if (!wc.mainFrame) wc.executeJavaScript(js).catch(() => {});
  }
}
// Live-Benachrichtigungen
let liveWatch = null;
function liveNotify(c) {
  if (quietActive() || (streamerActive() && streamCfg().mute)) return;
  try {
    if (!Notification || !Notification.isSupported()) return;
    const n = new Notification({ title: I18n.t('{0} ist jetzt live', c.name), body: c.title || I18n.t(c.kind === 'twitch' ? 'Auf Twitch' : 'Auf YouTube'), icon: ICON });
    n.on('click', () => {
      const win = [...windows].find(x => !x.isPrivate) || new SakuraWindow();
      win.newTab(liveWatch.liveUrl(c)); win.win.focus();
    });
    n.show();
  } catch {}
}
/** Kanal des aktiven Tabs (Twitch-Kanal, YouTube-Kanal oder Kanal eines YouTube-Videos) */
async function channelOfTab(t) {
  const url = t.view.webContents.getURL();
  const ch = channelFromUrl(url);
  if (ch) return ch;
  if (!/^https:\/\/(www\.|m\.)?youtube\.com\/watch/.test(url)) return null;
  try {
    const d = await t.view.webContents.executeJavaScript('(() => { const v = window.ytInitialPlayerResponse && window.ytInitialPlayerResponse.videoDetails; return v ? { id: String(v.channelId || ""), name: String(v.author || "") } : null; })()', false);
    return d ? youtubeChannel(d.id, d.name) : null;
  } catch { return null; }
}

// Liquid Glass: verkleinertes Bild der Seite, das die Oberfläche verschwommen hinter Menüs und Leisten zeigt
// (die Oberfläche liegt als eigene Ebene über der Seite und kann sie sonst nicht durchscheinen lassen)
async function sendGlass(w) {
  if (batterySaving()) return; // Akku sparen: kein Bild der Seite für den Glas-Effekt
  const t = w.active;
  if (!t || t.floating || t.view.webContents.isDestroyed()) return;
  try {
    const img = await t.view.webContents.capturePage();
    if (!w.overlay || img.isEmpty() || w.ui.webContents.isDestroyed()) return;
    const small = img.resize({ width: Math.max(1, Math.round(img.getSize().width / 4)), quality: 'good' });
    w.ui.webContents.send('glass', 'data:image/jpeg;base64,' + small.toJPEG(72).toString('base64'));
  } catch {}
}

// Bildschirmzeit: alle 15 Sekunden der Seite im Vordergrund gutschreiben (nur wenn Sakura aktiv benutzt wird)
let stLast = Date.now(), stTicks = 0;
function screenTimeTick() {
  const now = Date.now(), dt = Math.min(60, (now - stLast) / 1000);
  stLast = now;
  if (store.data.screenTimeOff) return;
  const w = [...windows].find(x => !x.isPrivate && !x.win.isDestroyed() && x.win.isFocused() && !x.win.isMinimized());
  const t = w && w.active;
  if (!t) return;
  let idle = 0;
  try { idle = powerMonitor.getSystemIdleTime(); } catch {}
  if (idle > 120 && !t.audible) return; // weg vom PC (außer es läuft ein Video)
  let host = '';
  try { const u = new URL(w.displayUrl(t.url)); if (/^https?:$/.test(u.protocol)) host = u.hostname; } catch {}
  if (!host) return;
  screenTime.add(host, dt, now);
  if (++stTicks % 4 === 0) store.save();
}

// Fokus-Modus: beim Start gesperrte Seiten, die schon offen sind, neu laden (dann greift die Sperre)
let focusWasOn = false;
function focusReloadTabs() {
  for (const w of windows) for (const t of w.tabs) {
    let h = '';
    try { h = new URL(t.url).hostname; } catch {}
    if (h && !t.pending && Focus.blocks(h, store.data.focus)) t.view.webContents.reload();
  }
}

// Textmarker (assets/highlight.js): Markierungen pro Seite (Schlüssel wie bei den Notizen)
let hlScript = null;
const HL_CSS = `::highlight(sakura-gelb) { background-color: rgba(255, 214, 10, .5); }
::highlight(sakura-rosa) { background-color: rgba(242, 140, 175, .5); }
::highlight(sakura-gruen) { background-color: rgba(120, 220, 140, .45); }
::highlight(sakura-blau) { background-color: rgba(120, 180, 255, .45); }`;
async function hlRun(tab, expr) {
  const wc = tab.view.webContents;
  if (wc.isDestroyed()) return null;
  if (hlScript == null) { try { hlScript = fs.readFileSync(path.join(__dirname, 'assets', 'highlight.js'), 'utf8'); } catch { hlScript = ''; } }
  if (!hlScript) return null;
  if (!tab.hlCss) { tab.hlCss = true; Promise.resolve(wc.insertCSS(HL_CSS)).catch(() => {}); }
  try { return await wc.executeJavaScript(`${hlScript}\n;(${expr})`, false); } catch { return null; }
}
const hlList = url => { const k = noteKey(url); return (k && store.data.highlights && store.data.highlights[k]) || []; };
async function hlAdd(tab, color) {
  const url = tab.w.displayUrl(tab.url), k = noteKey(url);
  if (!k) return;
  const r = await hlRun(tab, `window.__sakuraHL.addSelection(${JSON.stringify(color)})`);
  if (!r || !r.text) { tab.w.ui.webContents.send('toast', 'Markieren geht hier leider nicht.'); return; }
  if (!store.data.highlights || typeof store.data.highlights !== 'object') store.data.highlights = {};
  const list = store.data.highlights[k] || (store.data.highlights[k] = []);
  list.push({ id: M.newId(), text: String(r.text).slice(0, 5000), prefix: String(r.prefix || '').slice(0, 40), suffix: String(r.suffix || '').slice(0, 40), color, url, title: tab.title || url, at: Date.now() });
  store.save();
  broadcast('highlights-changed');
}
async function hlPaint(tab) {
  const list = hlList(tab.view.webContents.getURL());
  if (list.length) await hlRun(tab, `window.__sakuraHL.paint(${JSON.stringify(list)})`);
}

// Pro Seite gemerkt: Zoom und Dunkelmodus
// Dunkelmodus für Seiten ohne eigenen: Farben umkehren, Bilder und Videos zurückdrehen
const DARK_CSS = `html { filter: invert(.9) hue-rotate(180deg) !important; background: #fff !important; }
img, video, picture, canvas, iframe, embed, object, svg image, [style*="background-image"] { filter: invert(1) hue-rotate(180deg) !important; }`;
function applySiteLook(tab) {
  const wc = tab.view.webContents;
  if (wc.isDestroyed()) return;
  const host = hostOfUrl(wc.getURL());
  const z = host && store.data.zoomSites && store.data.zoomSites[host];
  if (z != null) { try { wc.setZoomLevel(Number(z) || 0); } catch {} }
  const dark = !!(host && Array.isArray(store.data.darkSites) && store.data.darkSites.includes(host));
  if (dark && !tab.darkKey) Promise.resolve(wc.insertCSS(DARK_CSS, { cssOrigin: 'user' })).then(k => { tab.darkKey = k; }).catch(() => {});
  else if (!dark && tab.darkKey) { Promise.resolve(wc.removeInsertedCSS(tab.darkKey)).catch(() => {}); tab.darkKey = null; }
}

// Medien-Leiste: zuletzt spielender Tab, oben in allen Fenstern steuerbar
let mediaTabId = null;
async function refreshMediaTitle(tab) {
  tab.mediaPaused = false;
  try {
    const m = await tab.view.webContents.executeJavaScript('(() => { const d = navigator.mediaSession && navigator.mediaSession.metadata; return d ? { title: String(d.title || ""), artist: String(d.artist || "") } : null; })()', false);
    tab.mediaTitle = m && m.title ? (m.artist ? `${m.title} – ${m.artist}` : m.title).slice(0, 120) : '';
    broadcastState();
  } catch {}
}
function mediaBarInfo(w) {
  const f = mediaTabId != null ? findTab(mediaTabId) : null;
  if (!f || f.t.view.webContents.isDestroyed() || !f.t.hadMedia) return null;
  if (f.w === w && f.w.activeId === f.t.id) return null; // im aktiven Tab braucht es keine Leiste
  return { tabId: f.t.id, title: f.t.mediaTitle || f.t.title || '', host: hostOfUrl(f.t.url), playing: !!f.t.audible, private: f.w.isPrivate };
}
// Weiter/Zurück: bekannte Knöpfe großer Seiten, sonst 10 Sekunden springen
const MEDIA_JS = `(function (act) {
  const media = [...document.querySelectorAll('video, audio')];
  const cur = media.find(m => !m.paused) || media.sort((a, b) => b.currentTime - a.currentTime)[0];
  const click = sels => { for (const s of sels) { const b = document.querySelector(s); if (b) { b.click(); return true; } } return false; };
  if (act === 'toggle') { if (!cur) return null; if (cur.paused) cur.play(); else cur.pause(); return cur.paused ? 'paused' : 'playing'; }
  if (act === 'next') return click(['.ytp-next-button', 'ytmusic-player-bar .next-button', '[data-testid="control-button-skip-forward"]', '.skipControl__next', 'button[aria-label*="Next" i]', 'button[aria-label*="Nächste" i]'])
    || (cur ? (cur.currentTime = Math.min(cur.duration || 1e9, cur.currentTime + 10), true) : false);
  if (act === 'prev') return click(['ytmusic-player-bar .previous-button', '[data-testid="control-button-skip-back"]', '.skipControl__previous', 'button[aria-label*="Previous" i]', 'button[aria-label*="Vorherige" i]'])
    || (cur ? (cur.currentTime = Math.max(0, cur.currentTime - 10), true) : false);
  return null;
})`;

// KI-Seitenleiste: Frage oder Zusammenfassung an den gewählten Anbieter geben.
// ChatGPT und Mistral nehmen den Text über die Adresse (?q=), bei Gemini kommt er in die Zwischenablage.
async function kiAsk(w, kind, text) {
  const t = w.active;
  const url = t ? w.displayUrl(t.pending || t.url) : '';
  let prompt = '';
  if (kind === 'summary') {
    if (!/^https?:/i.test(url)) { w.ui.webContents.send('toast', 'Öffne zuerst eine Webseite.'); return false; }
    let body = '';
    try { body = await t.view.webContents.executeJavaScriptInIsolatedWorld(READER_WORLD, [{ code: '(document.body ? document.body.innerText : "").replace(/\\s+/g, " ").trim().slice(0, 3500)' }]); } catch {}
    prompt = I18n.t('Fasse diese Webseite kurz auf Deutsch zusammen (Stichpunkte):\n{0}\n{1}\n\n{2}', t.title || '', url, body || '');
  } else prompt = I18n.t('Erkläre mir das bitte kurz auf Deutsch:\n\n{0}\n\n(Quelle: {1})', String(text || '').slice(0, 3500), url);
  const p = kiProvider();
  if (p.q) w.toggleKi(true, p.q + encodeURIComponent(prompt));
  else {
    clipboard.writeText(prompt);
    w.toggleKi(true);
    w.ui.webContents.send('toast', `Text kopiert – füge ihn bei ${p.label} mit Strg+V ein.`);
  }
  return true;
}

// Tabs an andere Geräte senden (über den Sync)
function sendToDeviceMenu(url, title) {
  const devs = store.otherDevices();
  const ok = /^https?:\/\//i.test(url || '');
  if (!devs.length) return { label: 'An Gerät senden', submenu: [{ label: 'Keine anderen Geräte – richte den Sync ein', enabled: false }] };
  return {
    label: 'An Gerät senden', enabled: ok,
    submenu: devs.map(d => ({
      label: (d.name || 'Gerät') + (d.platform === 'android' ? ' (Handy)' : ''),
      click: () => {
        store.sendTab(d.id, url, title);
        const w = [...windows].find(x => x.win.isFocused()) || [...windows][0];
        if (w) w.ui.webContents.send('toast', `An ${d.name || 'das Gerät'} gesendet – kommt beim nächsten Abgleich an.`);
      }
    }))
  };
}
function deliverInbox() {
  const items = store.takeInbox();
  if (!items.length) return;
  const w = [...windows].find(x => !x.isPrivate) || new SakuraWindow();
  for (const it of items) {
    w.newTab(it.url, { background: true, title: it.title });
    try {
      if (Notification && Notification.isSupported()) {
        const n = new Notification({ title: I18n.t('Tab von {0}', it.from), body: it.title, icon: ICON, silent: true });
        n.on('click', () => { const t = w.tabs.find(x => w.displayUrl(x.pending || x.url) === it.url); if (t) w.activate(t.id); w.win.focus(); });
        n.show();
      }
    } catch {}
  }
}

function notify(title, body) {
  try { if (Notification && Notification.isSupported()) new Notification({ title, body, icon: ICON, silent: true }).show(); } catch {}
}
function clearSleep() {
  if (!sleepTimer) return;
  clearTimeout(sleepTimer.timer);
  if (sleepTimer.mode === 'episode') { const f = findTab(sleepTimer.tabId); if (f) mediaCall(f.t.view.webContents, 'window.__sakuraMedia.sleepAtEnd(false)'); }
  sleepTimer = null;
}
async function setSleep(w, { minutes, episode } = {}) {
  clearSleep();
  if (episode) {
    const t = w.active;
    const ok = t && await mediaCall(t.view.webContents, 'window.__sakuraMedia.sleepAtEnd(true)');
    if (!ok) { broadcastState(); return { error: 'Auf diesem Tab läuft kein Video.' }; }
    sleepTimer = { mode: 'episode', tabId: t.id };
  } else if (Number(minutes) > 0) {
    const ms = Math.min(600, Number(minutes)) * 60000;
    sleepTimer = { mode: 'time', until: Date.now() + ms, minutes: Number(minutes) };
    sleepTimer.timer = setTimeout(() => {
      sleepTimer = null;
      pauseEverything();
      notify('Sleep-Timer', 'Die Wiedergabe wurde angehalten. Gute Nacht.');
      broadcastState();
    }, ms);
  }
  broadcastState();
  return { ok: true };
}

// Twitch: Emotes (7TV/BTTV/FFZ) und Kanalpunkte (assets/twitch.js)
const isTwitch = url => { try { const u = new URL(url); return u.protocol === 'https:' && /(^|\.)twitch\.tv$/.test(u.hostname); } catch { return false; } };
let twitchScript = null;
function runTwitch(wc) {
  const p = store.prefs();
  if ((p.twitchEmotes === false && !p.twitchPoints) || !isTwitch(wc.getURL())) return;
  if (twitchScript == null) { try { twitchScript = fs.readFileSync(path.join(__dirname, 'assets', 'twitch.js'), 'utf8'); } catch { twitchScript = ''; } }
  if (!twitchScript) return;
  const cfg = JSON.stringify({ emotes: p.twitchEmotes !== false, points: !!p.twitchPoints });
  wc.executeJavaScript(`window.__sakuraTwitchConfig = ${cfg};\n${twitchScript}`, false).catch(() => {});
}

// Twitch „Nur Ton“ (assets/twitch-audio.js)
let twitchAudioScript = null;
async function setTwitchAudio(tab, on) {
  const wc = tab.view.webContents;
  if (!isTwitch(wc.getURL())) return { error: 'Nur auf Twitch möglich.' };
  if (twitchAudioScript == null) { try { twitchAudioScript = fs.readFileSync(path.join(__dirname, 'assets', 'twitch-audio.js'), 'utf8'); } catch { twitchAudioScript = ''; } }
  let mode = null;
  try { mode = await wc.executeJavaScript(`${twitchAudioScript}\nwindow.__sakuraTwitchAudio(${on ? 'true' : 'false'})`, true); } catch {}
  if (mode === 'kein-player' || mode == null) return { error: 'Auf dieser Seite läuft gerade kein Stream.' };
  tab.audioOnly = !!on;
  tab.w.sendState();
  return { ok: true, mode };
}

// Steam-Shop: Spieler online, Spielzeit, Preisvergleich (assets/steam.js)
const isSteamStore = url => { try { const u = new URL(url); return u.protocol === 'https:' && u.hostname === 'store.steampowered.com'; } catch { return false; } };
let steamScript = null;
function runSteam(wc) {
  if (store.prefs().steamInfo === false || !isSteamStore(wc.getURL()) || !/\/app\/\d+/.test(wc.getURL())) return;
  if (steamScript == null) { try { steamScript = fs.readFileSync(path.join(__dirname, 'assets', 'steam.js'), 'utf8'); } catch { steamScript = ''; } }
  if (steamScript) wc.executeJavaScript(steamScript, false).catch(() => {});
}

// YouTube: Werbung und Sponsoren überspringen, Qualität (assets/youtube.js)
let ytScript = null, ytCss = null;
function runYouTube(wc) {
  const url = wc.getURL();
  if (store.prefs().youtube === false || !SB.isYouTube(url)) return;
  if (ytScript == null) {
    try { ytScript = fs.readFileSync(path.join(__dirname, 'assets', 'youtube.js'), 'utf8'); } catch { ytScript = ''; }
    try { ytCss = fs.readFileSync(path.join(__dirname, 'assets', 'youtube.css'), 'utf8'); } catch { ytCss = ''; }
  }
  if (!ytScript) return;
  const p = store.prefs();
  const cfg = JSON.stringify({ quality: p.ytQuality || 'hd1080', sponsorblock: p.ytSponsor !== false });
  if (ytCss) wc.insertCSS(ytCss).catch(() => {});
  wc.executeJavaScript(`window.__sakuraYTConfig = ${cfg};\n${ytScript}`, false).catch(() => {});
}

function runUserScripts(wc) {
  const url = wc.getURL();
  if (!/^https?:/i.test(url)) return;
  for (const s of M.scriptsFor(store.data.scripts, url)) {
    const label = JSON.stringify('[Sakura-Skript] ' + (s.name || ''));
    wc.executeJavaScript(`(function(){try{\n${s.code}\n}catch(e){console.error(${label}, e)}})();`, false).catch(() => {});
  }
}

// ---------------------------------------------------------------- Schwebendes Video
// Der Tab wandert in ein kleines Fenster, das über allem bleibt (auch über Spielen). Auf der Seite ist dann
// nur noch das Video zu sehen. Schließen holt den Tab ohne Neuladen zurück.
const FLOAT_CSS = `html, body { background: #000 !important; overflow: hidden !important; }
body * { visibility: hidden !important; }
[data-sakura-float] { visibility: visible !important; position: fixed !important; inset: 0 !important; width: 100vw !important; height: 100vh !important;
  max-width: none !important; max-height: none !important; margin: 0 !important; transform: none !important; z-index: 2147483647 !important;
  object-fit: contain !important; background: #000 !important; }`;
// Größtes (bevorzugt laufendes) Video markieren und ihm eigene Steuerelemente geben
const FLOAT_PICK = `(function () {
  const vs = [...document.querySelectorAll('video')].filter(v => v.readyState > 0 || v.currentSrc);
  const score = v => (v.paused ? 0 : 1e9) + v.clientWidth * v.clientHeight;
  vs.sort((a, b) => score(b) - score(a));
  const v = vs[0];
  if (!v) return false;
  v.setAttribute('data-sakura-float', '');
  if (!v.controls) { v.controls = true; v.setAttribute('data-sakura-controls', ''); }
  return true;
})()`;
const FLOAT_UNDO = `(function () {
  for (const v of document.querySelectorAll('[data-sakura-float]')) {
    v.removeAttribute('data-sakura-float');
    if (v.hasAttribute('data-sakura-controls')) { v.controls = false; v.removeAttribute('data-sakura-controls'); }
  }
})()`;
const FLOAT_KEY = 'CommandOrControl+Alt+K';
let floating = null; // { tab, win, cssKey, through }

async function floatVideo(w, tabId) {
  const t = tabId ? w.tabs.find(x => x.id === tabId) : w.active;
  if (!t || t.pending || t.floating) return { error: 'Kein Tab' };
  if (floating) await unfloat();
  const wc = t.view.webContents;
  let ok = false;
  try { ok = await wc.executeJavaScript(FLOAT_PICK, true); } catch {}
  if (!ok) {
    notice(w, 'Auf dieser Seite läuft kein Video – starte eins und versuch es noch einmal.');
    return { error: 'Kein Video' };
  }
  const cssKey = await wc.insertCSS(FLOAT_CSS).catch(() => null);
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const fw = new BaseWindow({
    width: 480, height: 290, x: area.x + area.width - 504, y: area.y + area.height - 314, minWidth: 200, minHeight: 120,
    alwaysOnTop: true, minimizable: false, maximizable: false, fullscreenable: false, autoHideMenuBar: true,
    title: 'Schwebendes Video – Sakura', backgroundColor: '#000000', icon: ICON
  });
  try { fw.setAlwaysOnTop(true, 'screen-saver'); fw.setVisibleOnAllWorkspaces(true); } catch {}
  w.win.contentView.removeChildView(t.view);
  fw.contentView.addChildView(t.view);
  t.floating = true;
  floating = { tab: t, win: fw, cssKey, through: false };
  const fit = () => {
    if (fw.isDestroyed()) return;
    const b = fw.getContentBounds();
    t.view.setVisible(true);
    t.view.setBounds({ x: 0, y: 0, width: b.width, height: b.height });
  };
  fw.on('resize', fit);
  fit();
  fw.on('closed', () => { if (floating && floating.win === fw) unfloat(true); });
  try { globalShortcut.register(FLOAT_KEY, toggleFloatThrough); } catch {}
  // Im Hauptfenster einen anderen Tab zeigen
  if (w.activeId === t.id) {
    const other = w.tabs.find(x => x !== t && !x.floating);
    if (other) w.activate(other.id); else w.newTab(NEWTAB);
  }
  w.sendState();
  return { ok: true };
}

/** Video zurück in den Tab holen. closed = das schwebende Fenster ist schon zu */
async function unfloat(closed = false) {
  const f = floating;
  if (!f) return;
  floating = null;
  overlayKeys(false);
  try { globalShortcut.unregister(FLOAT_KEY); } catch {}
  const t = f.tab, wc = t.view.webContents;
  t.floating = false;
  if (f.head && !f.head.webContents.isDestroyed()) f.head.webContents.close();
  if (!f.win.isDestroyed()) f.win.contentView.removeChildView(t.view);
  if (!closed && !f.win.isDestroyed()) f.win.close();
  if (wc.isDestroyed()) return;
  if (f.cssKey) wc.removeInsertedCSS(f.cssKey).catch(() => {});
  wc.executeJavaScript(FLOAT_UNDO).catch(() => {});
  const w = t.w;
  if (w.win.isDestroyed() || !w.tabs.includes(t)) return;
  w.win.contentView.addChildView(t.view, 0);
  w.activate(t.id);
  w.win.focus();
}

/** Tab wird geschlossen, während er schwebt: Fenster einfach zumachen */
function dropFloat() {
  const f = floating;
  if (!f) return;
  floating = null;
  f.tab.floating = false;
  overlayKeys(false);
  if (f.head && !f.head.webContents.isDestroyed()) f.head.webContents.close();
  try { globalShortcut.unregister(FLOAT_KEY); } catch {}
  if (!f.win.isDestroyed()) { f.win.contentView.removeChildView(f.tab.view); f.win.close(); }
}

/** Durchklicken an/aus: Fenster wird halb durchsichtig, Klicks gehen an das darunter (z. B. ein Spiel) */
function toggleFloatThrough() {
  const f = floating;
  if (!f || f.win.isDestroyed()) return;
  if (f.overlay) return overlayThrough();
  f.through = !f.through;
  try {
    f.win.setIgnoreMouseEvents(f.through);
    f.win.setOpacity(f.through ? 0.7 : 1);
    f.win.setTitle(f.through ? 'Schwebendes Video – durchklickbar (Strg+Alt+K)' : 'Schwebendes Video – Sakura');
  } catch {}
}

function floatMenu() {
  const f = floating;
  if (!f) return;
  if (f.overlay) return Menu.buildFromTemplate([
    { label: 'Zurück in den Tab', click: () => unfloat() },
    { label: 'Durchklicken', type: 'checkbox', checked: f.through, accelerator: 'CmdOrCtrl+Alt+L', click: () => overlayThrough() },
    { label: 'Overlay ein-/ausblenden', accelerator: 'CmdOrCtrl+Alt+O', click: () => overlayToggle() }
  ]).popup();
  Menu.buildFromTemplate([
    { label: 'Zurück in den Tab', click: () => unfloat() },
    { label: 'Durchklickbar machen', type: 'checkbox', checked: f.through, accelerator: 'CmdOrCtrl+Alt+K', click: () => toggleFloatThrough() },
    { label: 'Deckkraft', submenu: [100, 85, 70, 50].map(v => ({ label: v + ' %', click: () => { if (!f.win.isDestroyed()) f.win.setOpacity(v / 100); } })) }
  ]).popup();
}

// ---------------------------------------------------------------- Spiele-Overlay
// Der ganze Tab (z. B. Twitch-Chat, Discord, eine Anleitung) schwebt randlos und halb durchsichtig über dem Spiel.
// Strg+Alt+O blendet es ein/aus, Strg+Alt+L schaltet Durchklicken um (Klicks gehen dann ans Spiel).
// Hinweis: über Spielen im exklusiven Vollbild liegt kein Fenster – dort „Randloses Fenster“ im Spiel wählen.
const OVERLAY_HEAD = 32, OVERLAY_SHOW = 'CommandOrControl+Alt+O', OVERLAY_CLICK = 'CommandOrControl+Alt+L';
function overlayKeys(on) {
  for (const [k, fn] of [[OVERLAY_SHOW, overlayToggle], [OVERLAY_CLICK, overlayThrough]]) {
    try { if (on) globalShortcut.register(k, fn); else globalShortcut.unregister(k); } catch {}
  }
}
function overlayCfg() {
  const c = store.data.gameOverlay || {};
  return { opacity: Math.max(25, Math.min(100, Number(c.opacity) || 90)), bounds: c.bounds || null };
}
function overlaySave(patch) { store.data.gameOverlay = { ...overlayCfg(), ...patch }; store.save(); }
async function gameOverlay(w, tabId) {
  const t = tabId ? w.tabs.find(x => x.id === tabId) : w.active;
  if (!t || t.floating) return { error: 'Kein Tab' };
  if (floating) await unfloat();
  if (t.pending) { await w.activate(t.id); }
  const cfg = overlayCfg();
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  const b = cfg.bounds || { width: 420, height: 560, x: area.x + area.width - 444, y: area.y + 80 };
  const fw = new BaseWindow({
    ...b, minWidth: 220, minHeight: 140, frame: false, alwaysOnTop: true, skipTaskbar: true, minimizable: false, maximizable: false,
    fullscreenable: false, title: 'Spiele-Overlay – Sakura', backgroundColor: theme().colors.yoru, icon: ICON
  });
  try { fw.setAlwaysOnTop(true, 'screen-saver'); fw.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); fw.setOpacity(cfg.opacity / 100); } catch {}
  const head = new WebContentsView({ webPreferences: { preload: path.join(__dirname, 'preload-ui.js'), contextIsolation: true, sandbox: true } });
  head.setBackgroundColor(theme().colors.yoru);
  head.webContents.loadFile(path.join(__dirname, 'ui', 'overlay.html'));
  w.win.contentView.removeChildView(t.view);
  fw.contentView.addChildView(head);
  fw.contentView.addChildView(t.view);
  t.floating = true;
  floating = { tab: t, win: fw, head, through: false, overlay: true };
  const fit = () => {
    if (fw.isDestroyed()) return;
    const cb = fw.getContentBounds();
    head.setBounds({ x: 0, y: 0, width: cb.width, height: OVERLAY_HEAD });
    t.view.setVisible(true);
    t.view.setBounds({ x: 0, y: OVERLAY_HEAD, width: cb.width, height: Math.max(0, cb.height - OVERLAY_HEAD) });
  };
  let saveT = null;
  const remember = () => { fit(); clearTimeout(saveT); saveT = setTimeout(() => { if (!fw.isDestroyed()) overlaySave({ bounds: fw.getBounds() }); }, 400); };
  fw.on('resize', remember); fw.on('move', remember);
  fit();
  fw.on('closed', () => { if (floating && floating.win === fw) unfloat(true); });
  overlayKeys(true);
  if (w.activeId === t.id) {
    const other = w.tabs.find(x => x !== t && !x.floating);
    if (other) w.activate(other.id); else w.newTab(NEWTAB);
  }
  w.sendState();
  return { ok: true };
}
function overlayToggle() {
  const f = floating;
  if (!f || !f.overlay || f.win.isDestroyed()) return;
  if (f.win.isVisible()) f.win.hide(); else { f.win.showInactive(); try { f.win.setAlwaysOnTop(true, 'screen-saver'); } catch {} }
}
function overlayThrough() {
  const f = floating;
  if (!f || !f.overlay || f.win.isDestroyed()) return;
  f.through = !f.through;
  try { f.win.setIgnoreMouseEvents(f.through); } catch {}
  if (f.through && !f.win.isVisible()) f.win.showInactive();
  if (!f.head.webContents.isDestroyed()) f.head.webContents.executeJavaScript(`document.querySelector('#through').textContent = ${JSON.stringify(f.through ? 'Durchklicken an – Strg+Alt+L' : 'Durchklicken')}`).catch(() => {});
}

// ---------------------------------------------------------------- Leistung
let lastCpuTimes = null, ping = { at: 0, ms: null };
/** CPU-Auslastung des ganzen PCs seit dem letzten Aufruf (0–100) */
function systemCpu() {
  const now = os.cpus().reduce((a, c) => { for (const k in c.times) a[k === 'idle' ? 'idle' : 'busy'] += c.times[k]; return a; }, { idle: 0, busy: 0 });
  const prev = lastCpuTimes;
  lastCpuTimes = now;
  if (!prev) return null;
  const busy = now.busy - prev.busy, total = busy + now.idle - prev.idle;
  return total > 0 ? Math.round(busy / total * 100) : null;
}
/** Ping: Antwortzeit einer winzigen Google-Adresse (echtes ICMP-Ping braucht Admin-Rechte) */
async function measurePing() {
  if (Date.now() - ping.at < 4000) return ping.ms;
  ping.at = Date.now();
  const t0 = Date.now();
  try {
    const r = await net.fetch('https://www.gstatic.com/generate_204', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(4000) });
    ping.ms = r.status < 500 ? Date.now() - t0 : null;
  } catch { ping.ms = null; }
  return ping.ms;
}
async function perfInfo(viewer) {
  const metrics = typeof app.getAppMetrics === 'function' ? app.getAppMetrics() : [];
  const byPid = new Map(metrics.map(m => [m.pid, m]));
  const tabs = [];
  for (const w of windows) for (const t of w.tabs) {
    let pid = null;
    try { if (!t.pending && t.view.webContents.getOSProcessId) pid = t.view.webContents.getOSProcessId(); } catch {}
    tabs.push({ t, w, pid });
  }
  const share = {};
  for (const x of tabs) if (x.pid) share[x.pid] = (share[x.pid] || 0) + 1;
  const kb = m => (m && m.memory ? m.memory.workingSetSize : 0);
  const cpu = m => (m && m.cpu ? m.cpu.percentCPUUsage : 0);
  const rows = tabs.map(({ t, w, pid }) => {
    const m = pid && byPid.get(pid), n = pid ? share[pid] : 1;
    const hide = w.isPrivate && !(viewer && viewer.isPrivate); // private Tabs nicht in normalen Fenstern verraten
    return {
      id: t.id, title: hide ? 'Privater Tab' : t.title || w.displayUrl(t.pending || t.url) || 'Neuer Tab', url: hide ? '' : w.displayUrl(t.pending || t.url),
      active: w.activeId === t.id, sleeping: !!t.pending, private: w.isPrivate, audible: t.audible,
      cpu: m ? cpu(m) / n : 0, mem: m ? kb(m) * 1024 / n : 0, shared: n > 1
    };
  });
  return {
    tabs: rows,
    sakura: { cpu: metrics.reduce((a, m) => a + cpu(m), 0), mem: metrics.reduce((a, m) => a + kb(m), 0) * 1024, processes: metrics.length },
    system: { cpu: systemCpu(), memTotal: os.totalmem(), memFree: os.freemem() },
    online: typeof net.isOnline === 'function' ? net.isOnline() : true,
    gaming: { supported: process.platform === 'win32', on: store.prefs().gaming !== false, active: !!(gameWatch && gameWatch.active), game: gameWatch ? gameWatch.game : null },
    ping: await measurePing()
  };
}
// Automatisch schlafen legen (Einstellungen: sleepAfter, ramLimit, cpuLimit)
const cpuStrikes = new Map();
// Akku-Sparmodus: ohne Ladekabel (oder immer) – Tabs schneller schlafen legen, Glas-Effekte und Animationen sparen
function batterySaving() {
  const mode = store.prefs().batterySaver || 'auto';
  if (mode === 'on') return true;
  if (mode === 'off') return false;
  try { return !!powerMonitor.isOnBatteryPower(); } catch { return false; }
}

async function autoSleepTick() {
  let p = store.prefs();
  if (batterySaving()) p = { ...p, sleepAfter: Math.min(Number(p.sleepAfter) || 5, 5) }; // im Sparmodus nach spätestens 5 Minuten
  if (!Number(p.sleepAfter) && !Number(p.ramLimit) && !Number(p.cpuLimit)) return [];
  const info = await perfInfo();
  const byId = new Map(info.tabs.map(r => [r.id, r]));
  const list = [];
  for (const w of windows) for (const t of w.tabs) {
    const r = byId.get(t.id) || {};
    list.push({ id: t.id, active: w.activeId === t.id, audible: t.audible, sleeping: !!t.pending, web: /^https?:/i.test(t.url), lastActive: t.lastActive, mem: r.mem || 0, cpu: r.cpu || 0 });
  }
  const picked = pickTabsToSleep(list, p, Date.now(), info.sakura.mem, cpuStrikes);
  for (const x of picked) { const f = findTab(x.id); if (f) f.w.sleepTab(x.id); }
  return picked;
}

// Tab-Archiv: Tabs, die seit X Tagen nicht benutzt wurden, schließen und im Archiv merken (30 Tage)
function archiveTick(now = Date.now(), onlyHost = '') {
  const days = Number(store.prefs().archiveDays) || 0;
  if (!days) return 0;
  const limit = days * 864e5;
  let n = 0;
  for (const w of [...windows]) {
    if (w.isPrivate) continue;
    const pair = w.splitPair() || [];
    for (const t of [...w.tabs]) {
      if (w.tabs.length <= 1) break;
      const born = t.lastActive || t.createdAt || now;
      if (t.id === w.activeId || t.pinned || t.audible || t.floating || pair.includes(t) || now - born < limit) continue;
      const url = w.displayUrl(t.pending || t.url);
      if (!/^https?:/i.test(url) || (onlyHost && hostOfUrl(url) !== onlyHost)) continue;
      archiveAdd({ url, title: t.title || url, at: now });
      w.closeTab(t.id);
      n++;
    }
  }
  if (n) broadcast('archive-changed');
  return n;
}
// Tab-Garten: 0 = frisch, 1 = welkt (12 Std.), 2 = verblüht (2 Tage), 3 = vertrocknet (5 Tage)
function wiltOf(w, t, now = Date.now()) {
  if (w.isPrivate || store.prefs().tabGarden === false || t.id === w.activeId || t.pinned || t.audible || t.floating) return 0;
  const h = (now - (t.lastActive || t.createdAt || now)) / 36e5;
  return h >= 120 ? 3 : h >= 48 ? 2 : h >= 12 ? 1 : 0;
}
// Verblühte Tabs (ab Stufe 2) schließen – sie landen im Tab-Archiv und lassen sich zurückholen
function gardenTidy(w) {
  const now = Date.now(), pair = w.splitPair() || [];
  let n = 0;
  for (const t of [...w.tabs]) {
    if (w.tabs.length <= 1) break;
    if (wiltOf(w, t, now) < 2 || pair.includes(t)) continue;
    const url = w.displayUrl(t.pending || t.url);
    if (/^https?:/i.test(url)) archiveAdd({ url, title: t.title || url, at: now });
    w.closeTab(t.id);
    n++;
  }
  if (n) broadcast('archive-changed');
  return n;
}
function archiveAdd(it) {
  const cut = Date.now() - 30 * 864e5;
  const list = (Array.isArray(store.data.tabArchive) ? store.data.tabArchive : []).filter(x => x.at > cut && x.url !== it.url);
  list.unshift({ id: M.newId(), url: String(it.url).slice(0, 4000), title: String(it.title).slice(0, 300), at: it.at });
  store.data.tabArchive = list.slice(0, 300);
  store.save();
}

function findTab(id) {
  for (const w of windows) { const t = w.allTabs().find(x => x.id === id); if (t) return { w, t }; }
  return null;
}

// ---------------------------------------------------------------- Sitzung merken
let lastSession = '';
function runGesture(tab, act) {
  const w = tab.w, wc = tab.view.webContents;
  if (!act.cmd) return w.ui.webContents.send('toast', 'Unbekannte Geste');
  const h = wc.navigationHistory;
  if (act.cmd === 'back') { if (!h.canGoBack()) return; h.goBack(); }
  else if (act.cmd === 'forward') { if (!h.canGoForward()) return; h.goForward(); }
  else if (act.cmd === 'reload') wc.reload();
  else if (act.cmd === 'newTab') w.newTab(NEWTAB);
  else if (act.cmd === 'closeTab') w.closeTab(tab.id);
  else if (act.cmd === 'reopen') reopenClosed(w);
  if (!w.ui.webContents.isDestroyed()) w.ui.webContents.send('toast', act.label);
}

// Notizen zur Seite: Schlüssel = Domain (ohne www) + Pfad, ohne Parameter
function noteKey(url) {
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) return null;
    return u.hostname.replace(/^www\./, '') + (u.pathname.replace(/\/+$/, '') || '');
  } catch { return null; }
}
function noteFor(url) { const k = noteKey(url); return k && store.data.notes && store.data.notes[k] || null; }

function tabsSnapshot(w, tabs, activeId, groups) {
  return {
    active: Math.max(0, tabs.findIndex(t => t.id === activeId)),
    tabs: tabs.map(t => ({ url: w.displayUrl(t.pending || t.url) || NEWTAB, title: t.title, pinned: t.pinned || undefined, group: t.group || undefined, container: t.container || undefined, lastActive: t.lastActive || undefined })),
    groups: [...groups.values()]
  };
}
function windowSnapshot(w) {
  const snap = tabsSnapshot(w, w.tabs, w.activeId, w.groups);
  if (w.spaces.length > 1 || w.spaces[0].name !== 'Allgemein') {
    snap.space = w.spaces.findIndex(s => s.id === w.spaceId);
    snap.spaces = w.spaces.map(s => ({ name: s.name, color: s.color, ...(s.id === w.spaceId ? tabsSnapshot(w, w.tabs, w.activeId, w.groups) : tabsSnapshot(w, s.tabs || [], s.activeId, s.groups || new Map())) }));
  }
  return snap;
}

function saveSession() {
  const snap = [...windows].filter(w => !w.isPrivate && !w.win.isDestroyed()).map(windowSnapshot).filter(x => x.tabs.length);
  if (!snap.length) return;
  const json = JSON.stringify(snap);
  if (json === lastSession) return;
  lastSession = json;
  store.data.session = snap;
  store.save();
  store.emit('change', 'tabs', true); // für „Tabs auf anderen Geräten“
}

function openTabsForSync() {
  const out = [];
  for (const w of windows) {
    if (w.isPrivate) continue;
    for (const t of w.allTabs()) {
      const u = w.displayUrl(t.pending || t.url);
      if (/^https?:/.test(u)) out.push({ url: u, title: t.title || u });
    }
  }
  return out;
}

// ---------------------------------------------------------------- Erweiterungen
// Erweiterungen: keine Rückfrage – du hast ja schon auf „Hinzufügen“ bzw. „Entfernen“ geklickt
async function confirmInstall() { return true; }

async function confirmRemoveExtension(w, info) {
  await extensions.remove(info.id);
  notice(w, `„${info.name}“ entfernt`);
}

async function installFromStore(w, id) {
  try {
    const r = await extensions.installFromStore(id);
    const info = r.ok ? extensions.list().find(x => x.id === id) : null;
    const miss = info && info.missing && info.missing.length ? info.missing : [];
    if (r.ok && r.error) notice(w, `„${r.name}“ wurde hinzugefügt, startet aber nicht: ${r.error}`);
    else if (r.ok && miss.length) notice(w, `„${r.name}“ hinzugefügt – läuft in Sakura vermutlich nur eingeschränkt (es fehlen: ${miss.slice(0, 3).join(', ')}).`);
    else if (r.ok) notice(w, `„${r.name}“ hinzugefügt`);
    return r;
  } catch (e) {
    notice(w, 'Die Erweiterung konnte nicht hinzugefügt werden: ' + e.message);
    return { error: e.message };
  }
}

// ---------------------------------------------------------------- Tastenkürzel (in jedem Tab und in der Oberfläche)
function attachShortcuts(wc, winOrGetter) {
  const getW = typeof winOrGetter === 'function' ? winOrGetter : () => winOrGetter;
  wc.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    const w = getW();
    const c = i.control || i.meta;
    const k = i.key.toLowerCase();
    const act = w.active && w.active.view.webContents;
    let hit = true;
    if (c && i.shift && k === 'n') new SakuraWindow({ isPrivate: true });
    else if (c && i.shift && k === 't') reopenClosed(w);
    else if (c && k === 't') { w.newTab(NEWTAB); w.ui.webContents.send('focus-address'); }
    else if (c && k === 'n') new SakuraWindow();
    else if (c && k === 'w') w.closeTab(w.activeId);
    else if (c && k === 'tab') w.cycle(i.shift ? -1 : 1);
    else if (i.alt && !c && /^[1-9]$/.test(k) && w.spaces[Number(k) - 1]) w.switchSpace(w.spaces[Number(k) - 1].id);
    else if (c && /^[1-8]$/.test(k)) { const t = w.tabs[Number(k) - 1]; if (t) w.activate(t.id); }
    else if (c && k === '9') w.activate(w.tabs[w.tabs.length - 1].id);
    else if ((c && k === 'l') || (i.alt && k === 'd') || k === 'f6') { w.ui.webContents.focus(); w.ui.webContents.send('focus-address'); }
    else if ((c && k === 'r') || k === 'f5') act && (i.shift ? act.reloadIgnoringCache() : act.reload());
    else if (c && k === 'd') toggleBookmarkActive(w);
    else if (c && k === 'h') w.ui.webContents.send('open-panel', 'history');
    else if (c && i.shift && k === 'o') w.ui.webContents.send('open-panel', 'bookmarks');
    else if (c && i.shift && k === 'b') toggleBar();
    else if (c && k === 'j') w.ui.webContents.send('open-panel', 'downloads');
    else if (c && k === 'f') w.openFind();
    else if (c && i.alt && k === 'p') floating ? unfloat() : floatVideo(w);
    else if (c && i.alt && k === 's') uiCommands.streamerToggle(w);
    else if (k === 'f9') toggleReader(w);
    else if (c && i.shift && k === 'u') readAloud(w);
    else if (c && k === 'p') act && act.print();
    else if (c && k === 's') savePdf(w);
    else if (c && (k === '+' || k === '=')) w.zoom(0.5);
    else if (c && k === '-') w.zoom(-0.5);
    else if (c && k === '0') w.zoom(0);
    else if (i.alt && k === 'arrowleft') act && act.navigationHistory.goBack();
    else if (i.alt && k === 'arrowright') act && act.navigationHistory.goForward();
    else if (c && i.shift && k === 'm') w.toggleMute(w.activeId);
    else if (i.alt && !c && !i.shift && k === 'c' && w && w.ui) clipSave(w); // Clip speichern
    else if (c && i.shift && k === 'a') { w.ui.webContents.focus(); w.ui.webContents.send('tab-search'); }
    else if (c && !i.shift && k === 'k') { w.ui.webContents.focus(); w.ui.webContents.send('palette'); }
    else if (k === 'f11') w.win.setFullScreen(!w.win.isFullScreen());
    else if (k === 'f12' || (c && i.shift && k === 'i')) act && act.toggleDevTools();
    else if (k === 'escape' && i.shift) w.ui.webContents.send('open-panel', 'performance');
    else if (k === 'escape' && w.findOpen) w.closeFind();
    else hit = false;
    if (hit) e.preventDefault();
  });
}

function reopenClosed(w, index) {
  const i = Number.isInteger(index) && index >= 0 && index < closedTabs.length ? index : closedTabs.length - 1;
  const [c] = i >= 0 ? closedTabs.splice(i, 1) : [];
  if (c) w.newTab(c.url);
}

function toggleBookmarkActive(w) {
  const a = w.active;
  if (!a) return;
  const url = w.displayUrl(a.url);
  if (!url) return;
  store.toggleBookmark(url, a.title, a.favicon);
  broadcastState();
}

function broadcastState() { for (const w of windows) w.sendState(); }

function toggleBar() {
  store.setPrefs({ bookmarksBar: !barVisible() });
  for (const w of windows) w.layout();
  broadcastState();
}

/** Favoritenleiste: Lesezeichen ohne Ordner direkt, jeder Ordner als ein Knopf (an der Stelle seines ersten Lesezeichens) */
function barItems() {
  const out = [], seen = new Set();
  for (const b of store.barBookmarks()) {
    if (!b.folder) { out.push({ id: b.id, title: b.title, url: b.url, favicon: b.favicon || null }); continue; }
    const top = b.folder.split(' / ')[0];
    if (seen.has(top)) continue;
    seen.add(top);
    out.push({ id: 'ordner:' + top, folder: top });
    if (out.length >= 100) break;
  }
  return out.slice(0, 100);
}
function folderMenu(w, top) {
  const list = store.barBookmarks().filter(b => b.folder && (b.folder === top || b.folder.startsWith(top + ' / ')));
  if (!list.length) return;
  // Unterordner als Untermenüs
  const build = prefix => {
    const items = [], subs = new Set();
    for (const b of list) {
      if (b.folder === prefix) items.push({ label: (b.title || b.url).slice(0, 60), click: () => w.navigate(b.url) });
      else if (b.folder.startsWith(prefix + ' / ')) subs.add(prefix + ' / ' + b.folder.slice(prefix.length + 3).split(' / ')[0]);
    }
    return [...[...subs].map(sub => ({ label: sub.split(' / ').pop(), submenu: build(sub) })), ...items];
  };
  const mine = list.filter(b => b.folder === top);
  glassMenu(w, [
    ...build(top),
    { type: 'separator' },
    { label: `Alle ${mine.length} in Tabs öffnen`, enabled: mine.length > 0 && mine.length <= 30, click: () => mine.forEach(b => w.newTab(b.url, { background: true })) }
  ]);
}

function bookmarkMenu(w, id) {
  const b = store.bookmarks().find(x => x.id === id);
  if (!b) return;
  glassMenu(w, [
    { label: 'Öffnen', click: () => w.navigate(b.url) },
    { label: 'In neuem Tab öffnen', click: () => w.newTab(b.url) },
    { label: 'In neuem Fenster öffnen', click: () => new SakuraWindow({ url: b.url }) },
    { label: 'In privatem Fenster öffnen', click: () => new SakuraWindow({ isPrivate: true, url: b.url }) },
    { type: 'separator' },
    { label: 'Bearbeiten …', click: () => w.ui.webContents.send('edit-bookmark', id) },
    { label: 'Adresse kopieren', click: () => clipboard.writeText(b.url) },
    { label: 'Löschen', click: () => { store.removeBookmark(id); broadcastState(); } },
    { type: 'separator' },
    { label: 'Favoritenleiste ausblenden', click: () => toggleBar() }
  ]);
}
function broadcast(channel, data) { for (const w of windows) if (!w.ui.webContents.isDestroyed()) w.ui.webContents.send(channel, data); }
function winOf(sender) {
  if (floating && floating.head && floating.head.webContents === sender) return floating.tab.w;
  return [...windows].find(w => w.ui.webContents === sender || (w.side && w.side.webContents === sender) || (w.ki && w.ki.head.webContents === sender));
}

// ---------------------------------------------------------------- Befehle aus der Oberfläche
const uiCommands = {
  newTab: (w, url) => { w.newTab(url || NEWTAB); return true; }, // nichts zurückgeben, was sich nicht übertragen lässt
  closeTab: (w, id) => w.closeTab(id),
  activate: (w, id) => w.activate(id),
  moveTab: (w, { id, index }) => w.moveTab(id, index),
  tabDragEnd: (w, id) => w.dropTab(id, screen.getCursorScreenPoint()),
  tabToNewWindow: (w, id) => {
    const t = w.tabs.find(x => x.id === id);
    if (!t || t.floating || w.tabs.length < 2) return;
    const wb = w.win.getBounds();
    const moved = w.releaseTab(id);
    if (moved) new SakuraWindow({ isPrivate: w.isPrivate, ses: w.ses, adopt: moved, bounds: { x: wb.x + 40, y: wb.y + 40, width: wb.width, height: wb.height } });
  },
  tabMenu: (w, id) => w.tabMenu(id),
  menuPick: (w, d) => glassPick(w, d),
  // Cookie-Banner nicht abgelehnt: Seite melden (nur der Seitenname und die Version gehen raus)
  cookieReport: async w => {
    const t = w.active;
    let host = '';
    try { const u = new URL(w.displayUrl(t.pending || t.url)); if (/^https?:$/.test(u.protocol)) host = u.hostname.replace(/^www\./, ''); } catch {}
    if (!host || w.isPrivate) return { error: 'Auf dieser Seite nicht möglich.' };
    store.data.cookieHard = [...new Set([...(store.data.cookieHard || []), host])].slice(-500); store.save();
    runCookieReject(t.view.webContents); // gleich noch einmal, jetzt gründlicher
    store.data.cookieReportQueue = [...new Set([...(store.data.cookieReportQueue || []), host])].slice(-100); store.save();
    const left = await flushCookieReports();
    return left.includes(host) ? { ok: true, offline: true, host } : { ok: true, host };
  },
  langGet: () => ({ choice: store.data.language || 'auto', current: uiLang(), langs: I18n.LANGS }),
  langSet: (w, code) => {
    if (code !== 'auto' && !I18n.CODES.includes(code)) return null;
    store.data.language = code; store.save();
    return { ok: true, restart: I18n.pick(code === 'auto' ? null : code, app.getLocale()) !== startLang };
  },
  remoteMenu: w => remoteMenu(w),
  siteMenu: w => w.siteMenu(),
  toggleMute: (w, id) => w.toggleMute(id),
  groupNew: (w, tabId) => w.newGroup(tabId),
  groupAdd: (w, { tabId, groupId }) => w.addToGroup(tabId, groupId),
  groupRemoveTab: (w, tabId) => w.removeFromGroup(tabId),
  groupUpdate: (w, { id, ...patch }) => w.updateGroup(id, patch),
  groupToggle: (w, id) => w.toggleGroup(id),
  groupUngroup: (w, id) => w.ungroup(id),
  groupClose: (w, id) => w.closeGroup(id),
  groupNewTab: (w, id) => {
    const members = w.tabs.filter(t => t.group === id);
    if (!members.length) return;
    w.newTab(NEWTAB, { index: w.tabs.indexOf(members[members.length - 1]) + 1, group: id });
  },
  navigate: (w, input) => w.navigate(input),
  back: w => w.active && w.active.view.webContents.navigationHistory.goBack(),
  forward: w => w.active && w.active.view.webContents.navigationHistory.goForward(),
  reload: w => w.active && w.active.view.webContents.reload(),
  stop: w => w.active && w.active.view.webContents.stop(),
  home: w => w.active && w.active.view.webContents.loadURL(NEWTAB),
  focusPage: w => w.active && w.active.view.webContents.focus(),
  overlay: (w, on) => { w.overlay = !!on; w.layout(); if (on) sendGlass(w); },
  state: w => w.state(),
  toggleBookmark: w => toggleBookmarkActive(w),
  newWindow: () => new SakuraWindow(),
  newPrivateWindow: () => new SakuraWindow({ isPrivate: true }),
  reopenClosed: w => reopenClosed(w),
  find: (w, { text, forward = true, next = false }) => {
    const wc = w.active && w.active.view.webContents;
    if (!wc) return;
    if (!text) { wc.stopFindInPage('clearSelection'); return; }
    wc.findInPage(text, { forward, findNext: next });
  },
  openFind: w => w.openFind(),
  closeFind: w => w.closeFind(),
  zoom: (w, step) => w.zoom(step),
  print: w => w.active && w.active.view.webContents.print(),
  savePdf: w => savePdf(w),
  screenshot: w => screenshot(w),
  screenshotFull: w => screenshot(w, true),
  split: w => w.splitActive(),
  splitWith: (w, id) => w.splitWith(id),
  unsplit: w => w.unsplit(),
  translate: w => translatePage(w),
  highlights: () => Object.values(store.data.highlights || {}).flat().sort((a, b) => b.at - a.at).slice(0, 500),
  highlightRemove: async (w, id) => {
    for (const [k, list] of Object.entries(store.data.highlights || {})) {
      const rest = list.filter(h => h.id !== id);
      if (rest.length !== list.length) { if (rest.length) store.data.highlights[k] = rest; else delete store.data.highlights[k]; store.save(); }
    }
    for (const x of windows) for (const t of x.allTabs()) if (t.hlCss) hlRun(t, `window.__sakuraHL.paint(${JSON.stringify(hlList(t.view.webContents.getURL()))})`);
    return true;
  },
  translateDo: (w, lang) => { if (LANGS[lang]) { store.data.translateTo = lang; store.save(); } translatePage(w, translateTo()); w.layout(); w.sendState(); return true; },
  translateNever: w => {
    const o = w.active && w.active.translateOffer;
    if (o) { store.data.translateNever = [...new Set([...(store.data.translateNever || []), o.lang])]; store.save(); w.active.translateOffer = null; w.layout(); w.sendState(); }
    return true;
  },
  translateClose: w => { const a = w.active; if (a) { a.translateDismissed = hostOfUrl(a.view.webContents.getURL()); a.translateOffer = null; w.layout(); w.sendState(); } return true; },
  darkSite: w => {
    const t = w.active;
    const host = t && hostOfUrl(t.view.webContents.getURL());
    if (!host) return null;
    const list = new Set(Array.isArray(store.data.darkSites) ? store.data.darkSites : []);
    if (list.has(host)) list.delete(host); else list.add(host);
    store.data.darkSites = [...list].slice(-500); store.save();
    for (const x of windows) for (const tt of x.allTabs()) if (hostOfUrl(tt.view.webContents.getURL()) === host) applySiteLook(tt);
    broadcastState();
    return list.has(host);
  },
  devtools: w => w.active && w.active.view.webContents.toggleDevTools(),
  suggest: (w, q) => store.suggest(q),
  // Suchvorschläge der Suchmaschine (nicht in privaten Fenstern, abschaltbar in den Einstellungen)
  searchSuggest: async (w, q) => {
    const p = store.prefs();
    if (p.searchSuggest === false || w.isPrivate) return [];
    const url = SearchSuggest.suggestUrl(p.searchEngine, q, store.data.language || app.getLocale());
    if (!url) return [];
    try {
      const r = await net.fetch(url, { signal: AbortSignal.timeout(2000), credentials: 'omit' });
      return r.ok ? SearchSuggest.parseSuggest(await r.text(), q) : [];
    } catch { return []; }
  },
  bookmarks: () => store.bookmarks(),
  // Lesezeichen aufräumen: doppelte und tote Links
  bmCleanScan: async () => {
    const C = require('./lib/bmclean');
    const list = store.bookmarks();
    const dead = await C.deadLinks(list, (u, o) => net.fetch(u, o));
    return { dups: C.duplicates(list), dead, total: list.length };
  },
  bmRemoveMany: (w, ids) => { for (const id of (Array.isArray(ids) ? ids : []).slice(0, 5000)) store.removeBookmark(String(id)); broadcastState(); return store.bookmarks().length; },
  bmOpen: (w, { url, newTab, background }) => {
    if (!/^(https?|sakura|chrome-extension):/i.test(String(url))) return;
    if (newTab) w.newTab(url, { background: !!background, index: w.tabs.indexOf(w.active) + 1 });
    else w.navigate(url);
  },
  bmMenu: (w, id) => bookmarkMenu(w, id),
  bmFolderMenu: (w, name) => folderMenu(w, String(name || '')),
  bookmarkFolders: () => store.bookmarkFolders(),
  bmMove: (w, { id, index }) => { store.moveBookmark(id, index); broadcastState(); },
  bmOverflow: (w, ids) => {
    const all = store.bookmarks();
    const items = ids.map(id => String(id).startsWith('ordner:') ? { folder: String(id).slice(7) } : all.find(b => b.id === id)).filter(Boolean);
    glassMenu(w, items.map(b => b.folder
      ? { label: b.folder, submenu: all.filter(x => x.folder && (x.folder === b.folder || x.folder.startsWith(b.folder + ' / '))).slice(0, 60).map(x => ({ label: (x.title || x.url).slice(0, 60), click: () => w.navigate(x.url) })) }
      : { label: (b.title || b.url).slice(0, 60), click: () => w.navigate(b.url) }));
  },
  toggleBar: () => toggleBar(),
  updateBookmark: (w, { id, patch }) => { store.updateBookmark(id, patch); broadcastState(); },
  removeBookmark: (w, id) => { store.removeBookmark(id); broadcastState(); },
  history: (w, q) => store.history(q || ''),
  removeHistory: (w, id) => store.removeHistory(id),
  clearHistory: async (w, { cookies } = {}) => {
    store.clearHistory();
    await session.defaultSession.clearCache();
    if (cookies) await session.defaultSession.clearStorageData();
  },
  devices: () => store.otherDevices(),
  // Gemerkte Berechtigungen (Standort, Kamera …) anzeigen und zurücksetzen
  permList: () => Object.entries(store.data.permissions || {}).map(([k, ok]) => { const [host, perm] = k.split('|'); return { key: k, host, perm, ok: !!ok }; }),
  permRemove: (w, key) => {
    const p = { ...(store.data.permissions || {}) };
    if (key == null) store.data.permissions = {}; else { delete p[String(key)]; store.data.permissions = p; }
    store.save();
    return uiCommands.permList();
  },
  prefs: () => ({ ...store.prefs(), quietNight: quietActive(), engines: Object.keys(M.ENGINES), blocklistSize: blocker.size, startTheme, themes: Themes.list }),
  setPrefs: async (w, patch) => {
    if ('theme' in patch && !Themes.list.some(t => t.id === patch.theme)) delete patch.theme;
    if ('accent' in patch && patch.accent !== '' && !Themes.isHex(patch.accent)) delete patch.accent;
    store.setPrefs(patch);
    if ('siteTheme' in patch) applySiteTheme();
    if ('streamerMode' in patch) setTimeout(applyStreamerAll, 0);
    if ('gaming' in patch && gameWatch) gameWatch.check().catch(() => {}); // sofort an- oder abschalten
    if (patch.adblockExtended) { try { await blocker.refreshExtended(true); } catch (e) { return { error: e.message }; } }
    broadcastState();
    return { ok: true, blocklistSize: blocker.size, restart: (store.prefs().siteTheme === 'force') !== (startTheme === 'force') };
  },
  relaunch: () => { app.relaunch(); app.quit(); },
  remoteStatus: () => ({ enabled: store.data.remoteControl === true, active: remoteControl, port: REMOTE_PORT }),
  remoteSet: (w, on) => {
    store.data.remoteControl = on === true;
    store.save();
    broadcastState();
    return { ok: true, restart: store.data.remoteControl !== remoteControl };
  },
  updateInfo: () => updater.info(),
  updateCheck: () => updater.check(),
  updateInstall: () => { saveSession(); quitting = true; store.flush(); updater.installNow(); },
  // Passwörter (Verwaltung)
  pwClear: () => { vault.clear(); return true; },
  pwList: () => ({ enabled: store.prefs().passwordManager !== false, available: !!(vault && vault.available), broken: !!(vault && vault.broken), entries: vault && vault.available ? vault.list() : [] }),
  pwReveal: (w, id) => { const e = vault.reveal(String(id)); return e ? e.password : null; },
  pwCopy: (w, id) => {
    const e = vault.reveal(String(id));
    if (!e) return false;
    clipboard.writeText(e.password);
    // nach 30 Sekunden wieder aus der Zwischenablage nehmen
    setTimeout(() => { Promise.resolve(clipboard.readText()).then(t => { if (t === e.password) clipboard.writeText(''); }).catch(() => {}); }, 30000);
    return true;
  },
  pwUpdate: (w, { id, patch }) => { try { vault.update(String(id), patch || {}); return { ok: true }; } catch (e) { return { error: e.message }; } },
  pwDelete: (w, id) => { vault.remove(String(id)); return true; },
  // Zwei-Faktor-Codes (lib/totp.js)
  pwTotpSet: (w, { id, text } = {}) => { const r = vault.setTotp(String(id), String(text || '').slice(0, 1000)); return r === true ? { ok: true } : { error: r }; },
  pwTotpCode: (w, id) => vault.totpCode(String(id)),
  pwTotpCopy: (w, id) => {
    const c = vault.totpCode(String(id));
    if (!c) return false;
    clipboard.writeText(c.code);
    setTimeout(() => { Promise.resolve(clipboard.readText()).then(t => { if (t === c.code) clipboard.writeText(''); }).catch(() => {}); }, 30000);
    return c;
  },
  pwImport: async w => {
    const r = await dialog.showOpenDialog(w.win, { title: 'Passwort-Export wählen (CSV)', properties: ['openFile'], filters: [{ name: 'CSV-Datei', extensions: ['csv'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    try {
      if (!vault.available) throw new Error('Sicherer Speicher ist auf diesem System nicht verfügbar.');
      if (fs.statSync(r.filePaths[0]).size > 20 * 1024 * 1024) throw new Error('Die Datei ist zu groß.');
      const rows = Passwords.parsePasswordCsv(fs.readFileSync(r.filePaths[0], 'utf8'));
      const res = vault.importMany(rows);
      const n = x => x === 1 ? 'ein Passwort' : `${x} Passwörter`;
      let msg = res.added || res.updated ? `${n(res.added)} übernommen${res.updated ? `, ${n(res.updated)} aktualisiert` : ''}.` : 'Keine neuen Passwörter gefunden.';
      msg = msg[0].toUpperCase() + msg.slice(1) + ' Lösch die CSV-Datei jetzt – darin stehen deine Passwörter unverschlüsselt.';
      return { ok: true, ...res, message: msg };
    } catch (e) { return { error: e.message }; }
  },
  pwCheck: async () => {
    try {
      const r = await Passwords.checkLeaks(vault, (u, o) => net.fetch(u, o));
      return { ok: true, ...r, message: !r.checked ? 'Noch keine Passwörter gespeichert.' : r.leaked
        ? `${r.leaked === 1 ? 'Ein Passwort taucht' : r.leaked + ' Passwörter tauchen'} in bekannten Datenlecks auf. Ändere ${r.leaked === 1 ? 'es' : 'sie'} am besten bald.`
        : `Alle ${r.checked} Passwörter geprüft – keins taucht in bekannten Datenlecks auf.` };
    } catch (e) { return { error: e.message }; }
  },
  popupOpenLast: w => {
    const t = w.active;
    const last = t && t.popups && t.popups.pop();
    if (last && /^https?:/i.test(last.url)) w.newTab(last.url, { index: w.tabs.indexOf(t) + 1 });
    w.sendState();
  },
  togglePopupAllow: w => {
    const s = w.state();
    if (!s.host) return;
    const list = new Set(store.prefs().popupAllow || []);
    if (list.has(s.host)) list.delete(s.host); else list.add(s.host);
    store.setPrefs({ popupAllow: [...list] });
  },
  toggleCookieAllow: w => {
    const s = w.state();
    if (!s.host) return;
    const list = new Set(store.prefs().cookieAllow || []);
    if (list.has(s.host)) list.delete(s.host); else list.add(s.host);
    store.setPrefs({ cookieAllow: [...list] });
    w.active.view.webContents.reload();
  },
  toggleAllow: w => {
    const s = w.state();
    if (!s.host) return;
    const list = new Set(store.prefs().adblockAllow || []);
    if (list.has(s.host)) list.delete(s.host); else list.add(s.host);
    store.setPrefs({ adblockAllow: [...list] });
    w.active.view.webContents.reload();
  },
  // Skripte
  scripts: () => store.scripts(),
  saveScript: (w, item) => { const r = store.saveScript(item); broadcastState(); return r; },
  setScriptEnabled: (w, { id, enabled }) => { store.setScriptEnabled(id, enabled); broadcastState(); },
  deleteScript: (w, id) => { store.deleteScript(id); broadcastState(); },
  // Erweiterungen
  extensions: () => extensions.list().map(x => ({ ...x, logCount: (extLog.get(x.id) || []).length })),
  extLog: (w, id) => (extLog.get(String(id)) || []).map(l => ({ ...l })),
  extLogCopy: (w, id) => {
    const x = extensions.list().find(e => e.id === id) || {};
    const lines = (extLog.get(String(id)) || []).map(l => `${new Date(l.at).toLocaleTimeString('de-DE')} ${l.level}: ${l.text}`);
    clipboard.writeText(`Sakura ${app.getVersion()} · Electron ${process.versions.electron}\nErweiterung: ${x.name || id} ${x.version || ''}\n` + (lines.join('\n') || '(keine Meldungen)'));
    return true;
  },
  extPopup: (w, { id, rect }) => w.openPopup(id, rect),
  extMenu: (w, id) => w.extMenu(id),
  extOptions: (w, id) => { const u = extensions.pageUrl(id, 'options'); if (u) w.newTab(u); },
  extSetEnabled: (w, { id, enabled }) => extensions.setEnabled(id, enabled),
  extRemove: (w, id) => { const info = extensions.list().find(x => x.id === id); if (info) return confirmRemoveExtension(w, info); },
  extReload: (w, id) => extensions.reload(id),
  extInstall: (w, id) => installFromStore(w, id),
  extUpdate: () => extensions.checkUpdates(),
  extLoadUnpacked: async w => {
    const r = await dialog.showOpenDialog(w.win, { title: 'Ordner der entpackten Erweiterung wählen', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    try { return await extensions.loadUnpacked(r.filePaths[0]); }
    catch (e) { notice(w, 'Die Erweiterung konnte nicht geladen werden: ' + e.message); return null; }
  },
  openWebstore: w => w.newTab(WEBSTORE),
  // Video und Ton
  mediaState: async w => {
    const t = w.active;
    if (!t) return null;
    const host = hostOfUrl(t.url);
    const info = await mediaCall(t.view.webContents, 'window.__sakuraMedia.info()');
    return { host, playing: !!t.audible, ...siteMedia(host), clip: !!t.clipArmed, cinema: !!(t.media && t.media.cinema), volume: t.volume == null ? 100 : t.volume, info, twitch: isTwitch(t.view.webContents.getURL()), audioOnly: !!t.audioOnly, sleep: sleepTimer ? { mode: sleepTimer.mode, until: sleepTimer.until || null, minutes: sleepTimer.minutes || null } : null };
  },
  // Start/Pause/Spulen im aktiven Tab (Fenster „Video und Ton“)
  mediaPlay: async (w, act) => {
    const t = w.active;
    if (!t || !['toggle', 'next', 'prev'].includes(act)) return null;
    try { const r = await t.view.webContents.executeJavaScript(`${MEDIA_JS}(${JSON.stringify(act)})`, true); setTimeout(() => refreshMediaTitle(t), 800); return r; } catch { return null; }
  },
  // Arbeitsbereiche
  spaceSwitch: (w, id) => w.switchSpace(String(id)),
  spaceNew: (w, o = {}) => w.newSpace(o && o.name, o && o.color),
  spaceUpdate: (w, { id, patch } = {}) => w.updateSpace(String(id), patch || {}),
  spaceRemove: (w, id) => w.removeSpace(String(id)),
  spaceMenu: w => { w.ui.webContents.send('space-pop'); return true; },
  // KI-Seitenleiste
  kiState: w => ({ open: !!w.ki, provider: kiProvider().id, providers: KI_PROVIDERS.map(({ id, label }) => ({ id, label })), theme: w.isPrivate ? null : theme().vars }),
  kiToggle: (w, open) => { w.toggleKi(open == null ? !w.ki : !!open); return !!w.ki; },
  kiMenu: (w, open) => { if (w.ki) { w.ki.menu = !!open; w.layout(); } return true; },
  kiProvider: (w, id) => {
    const p = KI_PROVIDERS.find(x => x.id === id);
    if (!p) return false;
    store.data.ki = { ...(store.data.ki || {}), provider: p.id }; store.save();
    if (w.ki) w.ki.view.webContents.loadURL(p.url).catch(() => {});
    w.sendState();
    return true;
  },
  kiSummarize: (w, text) => kiAsk(w, 'summary', text),
  kiAsk: (w, text) => kiAsk(w, 'ask', text),
  editGroup: (w, id) => { w.ui.webContents.send('edit-group', id); w.sendState(); return true; },
  linkPreviewClose: w => { w.closeLinkPreview(); return true; },
  linkPreviewOpenTab: w => {
    const v = w.preview;
    const url = v && !v.webContents.isDestroyed() ? v.webContents.getURL() : '';
    w.closeLinkPreview();
    if (/^https?:/i.test(url)) w.newTab(url, { index: w.tabs.indexOf(w.active) + 1 });
    return true;
  },
  // Tab-Vorschau beim Überfahren: kleines Bild des Tabs (auch im Hintergrund)
  tabPreview: async (w, id) => {
    const t = w.tabs.find(x => x.id === id);
    if (!t || t.view.webContents.isDestroyed()) return null;
    const url = w.displayUrl(t.pending || t.url);
    let img = null;
    if (!t.pending && !t.floating && !url.startsWith('sakura://newtab')) {
      try {
        const cap = await t.view.webContents.capturePage();
        if (!cap.isEmpty()) img = 'data:image/jpeg;base64,' + cap.resize({ width: 360, quality: 'good' }).toJPEG(75).toString('base64');
      } catch {}
    }
    let host = '';
    try { host = new URL(url).hostname.replace(/^www\./, ''); } catch {}
    return { title: t.title || url, host, img, sleeping: !!t.pending, audible: !!t.audible };
  },
  // QR-Code der aktuellen Seite (als Bild, damit nichts von der Seite in die Oberfläche gelangt)
  qr: w => {
    const a = w.active, url = a ? w.displayUrl(a.pending || a.url) : '';
    if (!/^https?:\/\//i.test(url) || url.length > 1800) return { error: 'Für diese Seite gibt es keinen QR-Code.' };
    const q = qrcode(0, 'M');
    q.addData(url);
    q.make();
    return { url, img: q.createDataURL(6, 4) };
  },
  copyUrl: w => { const a = w.active; const url = a ? w.displayUrl(a.pending || a.url) : ''; if (url) clipboard.writeText(url); return !!url; },
  welcomeOpen: w => { w.newTab('sakura://welcome/', { index: w.tabs.indexOf(w.active) + 1 }); return true; },
  // Wegwerf-E-Mail (mail.tm)
  tempMail: () => tempMail ? tempMail.info() : null,
  tempMailCreate: async () => { try { return await tempMail.create(); } catch (e) { return { error: e.message }; } },
  tempMailInbox: async () => {
    try {
      const list = await tempMail.inbox();
      if (tempMail.renewed) { const reason = tempMail.renewed; tempMail.renewed = false; return { renewed: true, reason }; }
      return list;
    } catch (e) { return { error: e.message }; }
  },
  // HTML-Mail: zuerst ohne Bilder (Zählpixel), die volle Fassung erst auf Klick „Bilder anzeigen“
  tempMailMessage: async (w, id) => {
    try {
      const m = await tempMail.message(String(id));
      if (m && m.html) { const b = blockImages(m.html); m.htmlSafe = b.html; m.images = b.blocked; }
      return m;
    } catch (e) { return { error: e.message }; }
  },
  tempMailForget: () => { tempMail.forget(); return true; },
  tempMailCopy: () => { const i = tempMail && tempMail.info(); if (i) clipboard.writeText(i.address); return !!i; },
  // Discord-Anzeige
  discordGet: () => ({ ...discordCfg(), available: !!DISCORD_CLIENT_ID }),
  discordSet: (w, patch = {}) => {
    const c = discordCfg();
    store.data.discord = { on: 'on' in patch ? !!patch.on : c.on, showSite: 'showSite' in patch ? !!patch.showSite : c.showSite };
    store.save(); discordTick();
    return discordCfg();
  },
  // Webseite als App
  webAppInstall: async w => { const r = await installWebApp(w); w.ui.webContents.send('toast', r.error || r.message); return r; },
  webApps: () => webApps().map(({ id, url, title, at }) => ({ id, url, title, at })),
  webAppOpen: (w, id) => openWebApp(String(id)),
  webAppRemove: (w, id) => {
    const a = webApps().find(x => x.id === id);
    if (!a) return false;
    WebApps.removeShortcut(a);
    const win = appWindows.get(a.id); if (win && !win.isDestroyed()) win.close();
    store.data.webApps = webApps().filter(x => x !== a); store.save();
    return true;
  },
  // Tab-Archiv
  archive: () => (Array.isArray(store.data.tabArchive) ? store.data.tabArchive : []).filter(x => x.at > Date.now() - 30 * 864e5),
  archiveOpen: (w, id) => {
    const list = Array.isArray(store.data.tabArchive) ? store.data.tabArchive : [];
    const it = list.find(x => x.id === id);
    if (!it) return false;
    store.data.tabArchive = list.filter(x => x !== it); store.save();
    w.newTab(it.url, { index: w.tabs.indexOf(w.active) + 1 });
    return true;
  },
  gardenTidy: w => gardenTidy(w),
  askAnswer: (w, { id, i } = {}) => { const a = asks.get(Number(id)); if (!a || a.w !== w) return false; asks.delete(Number(id)); a.resolve(Number.isInteger(i) && i >= 0 ? i : a.cancel); return true; },
  // AniList
  anilistInfo: () => anilist.info(),
  anilistLogout: () => { anilist.logout(); return anilist.info(); },
  anilistConnect: w => new Promise(resolve => {
    // AniLists eigene Anmeldeseite; Sakura liest nur das Token aus der Weiterleitung
    const win = new BrowserWindow({ width: 520, height: 720, parent: w.win, modal: false, title: 'Mit AniList verbinden', autoHideMenuBar: true,
      webPreferences: { sandbox: true, contextIsolation: true } });
    let done = false;
    const check = async url => {
      if (done) return;
      const t = AniListLib.tokenFromUrl(url);
      if (!t && String(url).startsWith(AniListLib.PIN_URL)) {
        // AniList hat ohne Schlüssel weitergeleitet – meist fehlt beim API-Client die Redirect URL
        done = true;
        resolve({ error: 'AniList hat keinen Zugangsschlüssel geschickt. Trag bei deinem AniList-API-Client als „Redirect URL“ genau https://anilist.co/api/v2/oauth/pin ein, speichere und versuch es noch einmal.' });
        if (!win.isDestroyed()) win.close();
        return;
      }
      if (!t) return;
      done = true;
      try { resolve(await anilist.connect(t)); } catch (e) { resolve({ error: e.message }); }
      if (!win.isDestroyed()) win.close();
    };
    win.webContents.on('will-redirect', (e, url) => check(url));
    win.webContents.on('did-navigate', (e, url) => check(url));
    win.webContents.on('did-navigate-in-page', (e, url) => check(url));
    win.on('closed', () => { if (!done) resolve({ error: 'Anmeldung abgebrochen.' }); });
    win.loadURL(AniListLib.AUTH_URL).catch(() => {});
  }),
  // Gemeinsam schauen
  partyInfo: () => partyInfo(),
  partyCreate: w => {
    const t = w.active;
    if (!t || w.isPrivate || !/^https?:/.test(w.displayUrl(t.url))) return { error: 'Öffne zuerst die Seite mit dem Video, das ihr gemeinsam schauen wollt.' };
    return partyStart(w, t, PartyLib.newCode(), true);
  },
  partyJoin: (w, code) => {
    if (w.isPrivate) return { error: 'In privaten Fenstern geht das nicht.' };
    if (!PartyLib.normCode(code)) return { error: 'Der Raum-Code stimmt nicht. Er hat 8 Zeichen, z. B. K7QM-4ZX9.' };
    const t = w.active && /^https?:/.test(w.displayUrl(w.active.url)) ? w.active : (w.newTab(NEWTAB), w.active);
    return partyStart(w, t, code);
  },
  partyLeave: () => { partyStop(); return null; },
  partyCopy: () => { if (party) clipboard.writeText(party.room.code); return !!party; },
  // Profile
  profiles: () => ({ current: PROFILE, list: profiles.list() }),
  profileOpen: (w, id) => { id = String(id || ''); if (id === PROFILE) return false; if (id && !profiles.find(id)) return false; openProfile(id); return true; },
  profileAdd: (w, { name, color } = {}) => { profileCache = undefined; try { const p = profiles.add(name, color); openProfile(p.id); broadcastState(); return { ok: true, list: profiles.list() }; } catch (e) { return { error: e.message }; } },
  profileUpdate: (w, { id, name, color } = {}) => { profileCache = undefined; profiles.update(String(id || ''), { name, color }); broadcastState(); return profiles.list(); },
  profileRemove: (w, id) => {
    id = String(id || '');
    profileCache = undefined;
    if (!id || id === PROFILE) return { error: 'Dieses Profil kann nicht gelöscht werden.' };
    try { profiles.remove(id); return { ok: true, list: profiles.list() }; } catch { return { error: 'Das Profil ist gerade geöffnet. Schließ sein Fenster und versuch es noch einmal.' }; }
  },
  // Benachrichtigungs-Zentrale und Ruhemodus
  notifyList: () => ({ ...notifyCenter.list(), quiet: Quiet.normalize(store.data.quiet), quietNow: quietActive() }),
  notifyMute: (w, { host, on } = {}) => { notifyCenter.setMuted(String(host || ''), !!on); return notifyCenter.list(); },
  notifyClear: () => { notifyCenter.clear(); return notifyCenter.list(); },
  quietGet: () => ({ cfg: Quiet.normalize(store.data.quiet), now: quietActive() }),
  quietSet: (w, cfg) => { store.data.quiet = Quiet.normalize(cfg); store.save(); seasonTick(); broadcastState(); return uiCommands.quietGet(); },
  readAloud: w => readAloud(w),
  // Zeitreise
  ttInfo: () => ({ enabled: store.data.timeTravel === true, count: timeTravel.items.length, bytes: timeTravel.bytes }),
  ttSet: (w, on) => { store.data.timeTravel = on === true; store.save(); return uiCommands.ttInfo(); },
  ttClear: () => { timeTravel.clear(); return uiCommands.ttInfo(); },
  ttList: w => {
    const t = w.active, url = t ? w.displayUrl(t.url) : '';
    return { ...uiCommands.ttInfo(), url, page: /^https?:/i.test(url) ? timeTravel.list(url) : [], recent: timeTravel.list(null, 60) };
  },
  ttOpen: (w, id) => { const x = timeTravel.find(id); if (x && !w.isPrivate) w.newTab(pathToFileURL(timeTravel.pathOf(x)).href, { index: w.tabs.indexOf(w.active) + 1 }); return !!x; },
  ttRemove: (w, id) => { timeTravel.remove(id); return true; },
  // Spiele-Overlay
  gameOverlay: (w, id) => gameOverlay(w, id),
  overlayState: () => {
    const f = floating;
    if (!f || !f.overlay) return null;
    return { title: f.tab.title || '', opacity: overlayCfg().opacity, through: f.through, theme: theme().vars };
  },
  overlayCmd: (w, { act, value } = {}) => {
    const f = floating;
    if (!f || !f.overlay || f.win.isDestroyed()) return null;
    if (act === 'opacity') { const v = Math.max(25, Math.min(100, Number(value) || 90)); f.win.setOpacity(v / 100); overlaySave({ opacity: v }); }
    else if (act === 'through') overlayThrough();
    else if (act === 'back') unfloat();
    return true;
  },
  archiveRemove: (w, id) => { store.data.tabArchive = (store.data.tabArchive || []).filter(x => x.id !== id); store.save(); return true; },
  archiveNow: (w, o = {}) => archiveTick(Number(o && o.now) || Date.now(), String((o && o.host) || '')),
  // Bildschirmzeit
  screenTime: () => ({ ...screenTime.summary(), off: !!store.data.screenTimeOff }),
  screenTimeClear: () => { screenTime.clear(); store.save(); return true; },
  screenTimeOff: (w, off) => { store.data.screenTimeOff = !!off; store.save(); return true; },
  // Fokus-Modus
  focusGet: () => ({ cfg: focusCfg(), until: Focus.activeUntil(store.data.focus) }),
  focusSet: (w, patch) => {
    if (!patch || typeof patch !== 'object') return null;
    const cur = focusCfg();
    store.data.focus = Focus.normalize({ ...cur, ...patch, until: cur.until });
    store.save();
    focusWasOn = !!Focus.activeUntil(store.data.focus);
    if (focusWasOn) focusReloadTabs();
    broadcastState();
    return { cfg: focusCfg(), until: Focus.activeUntil(store.data.focus) };
  },
  focusStart: (w, min) => {
    const m = Math.max(5, Math.min(480, Number(min) || 25));
    store.data.focus = { ...focusCfg(), until: Date.now() + m * 60e3 };
    store.save(); focusWasOn = true; focusReloadTabs(); broadcastState();
    return { until: Focus.activeUntil(store.data.focus) };
  },
  focusStop: () => { store.data.focus = { ...focusCfg(), until: 0 }; store.save(); focusWasOn = !!Focus.activeUntil(store.data.focus); broadcastState(); return { until: Focus.activeUntil(store.data.focus) }; },
  // PIN-Sperre für Verlauf und Passwörter
  pinStatus: () => ({ enabled: pinLock.enabled, locked: pinLock.locked() }),
  // Zustand von Windows Hello für die Einstellungen (hilft bei der Fehlersuche)
  winHelloInfo: async () => {
    if (process.platform !== 'win32') return { platform: process.platform };
    if (winHello === undefined) winHello = WinHello.open();
    return { platform: 'win32', ok: !!winHello, api: winHello ? winHello.api : 0, uvpa: winHello ? await winHello.available() : false,
      error: WinHello.status.error, last: winHelloLast };
  },
  pinUnlock: (w, pin) => pinLock.unlock(String(pin || '')),
  pinLockNow: () => { pinLock.lock(); return true; },
  pinSet: (w, { pin, old } = {}) => pinLock.set(String(pin || ''), String(old || '')),
  pinRemove: (w, pin) => pinLock.remove(String(pin || '')),
  liveToggle: async w => {
    const t = w.active;
    const ch = t && await channelOfTab(t);
    if (!ch) return { error: 'Öffne einen Twitch-Kanal oder ein YouTube-Video bzw. einen YouTube-Kanal.' };
    if (liveWatch.has(ch.key)) { liveWatch.remove(ch.key); w.sendState(); return { on: false, message: `Keine Live-Meldungen mehr für ${ch.name}.` }; }
    if (!liveWatch.add(ch)) return { error: 'Du kannst höchstens 50 Kanäle beobachten.' };
    w.sendState();
    liveWatch.check().catch(() => {});
    return { on: true, message: `Sakura meldet sich, wenn ${ch.name} live geht.` };
  },
  liveList: () => liveWatch.list().map(c => ({ key: c.key, kind: c.kind, name: c.name, url: liveWatch.liveUrl(c), live: !!c.live, title: c.title || '', checked: c.checked || 0 })),
  liveRemove: (w, key) => { liveWatch.remove(String(key)); broadcastState(); return true; },
  liveCheckNow: async () => { await liveWatch.check(); return true; },
  clipArm: async (w, on) => {
    const t = w.active;
    const r = t ? await clipCall(t.view.webContents, `window.__sakuraClip.arm(${on ? 'true' : 'false'})`) : null;
    if (t) t.clipArmed = !!(r && r.armed);
    w.sendState();
    return r || { error: 'Auf dieser Seite gibt es kein Video.' };
  },
  clipSave: w => clipSave(w),
  twitchAudio: async (w, on) => w.active ? setTwitchAudio(w.active, !!on) : null,
  mediaSet: async (w, patch) => {
    const t = w.active;
    const host = t && hostOfUrl(t.url);
    if (!host) return { error: 'Auf dieser Seite nicht möglich.' };
    const p = cleanMedia(patch || {});
    if ('cinema' in p) { t.media = { ...(t.media || {}), cinema: p.cinema }; delete p.cinema; }
    if ('volume' in p) { t.volume = p.volume; delete p.volume; w.sendState(); } // gilt für den Tab, nicht für die Seite
    if (Object.keys(p).length) {
      if (!store.data.mediaSites || typeof store.data.mediaSites !== 'object') store.data.mediaSites = {};
      const next = { ...siteMedia(host), ...p };
      const isDefault = next.brightness === 100 && !next.bass && !next.dialog && next.eq.every(g => !g);
      if (isDefault) delete store.data.mediaSites[host]; else store.data.mediaSites[host] = next;
      store.save();
    }
    return (await applyTabMedia(t)) || { error: 'Auf dieser Seite nicht möglich.' };
  },
  mediaReset: async w => { const t = w.active; const host = t && hostOfUrl(t.url); if (store.data.mediaSites) delete store.data.mediaSites[host]; store.save(); if (t) { t.media = null; await applyTabMedia(t); } return true; },
  sleepSet: (w, opts) => setSleep(w, opts),
  // Schwebendes Video
  floatVideo: w => floatVideo(w),
  unfloat: () => unfloat(),
  floatThrough: () => toggleFloatThrough(),
  itadKey: () => ({ set: !!store.data.itadKey }),
  setItadKey: (w, key) => {
    key = String(key || '').trim();
    if (key && !/^[A-Za-z0-9-]{20,80}$/.test(key)) return { error: 'Das sieht nicht wie ein IsThereAnyDeal-Schlüssel aus.' };
    store.data.itadKey = key || undefined; store.save();
    return { ok: true, set: !!key };
  },
  openMultistream: w => {
    const t = w.active;
    let pre = '';
    try { const u = new URL(t.url); if (/(^|\.)twitch\.tv$/.test(u.hostname)) pre = (u.pathname.split('/').filter(Boolean)[0] || '').toLowerCase(); } catch {}
    w.newTab('sakura://multistream/' + (/^[a-z0-9_]{2,25}$/.test(pre) ? '#' + pre : ''), { index: w.tabs.indexOf(t) + 1 });
  },
  reader: w => toggleReader(w),
  // Gespeicherte Sitzungen: alle Tabs eines Fensters unter einem Namen
  sessions: () => (store.data.savedSessions || []).map(x => ({ id: x.id, name: x.name, at: x.at, count: x.snap.tabs.length, titles: x.snap.tabs.slice(0, 4).map(t => t.title || t.url) })),
  sessionSave: (w, name) => {
    if (w.isPrivate) return { error: 'In privaten Fenstern speichert Sakura keine Sitzungen.' };
    const snap = windowSnapshot(w);
    if (!snap.tabs.length) return { error: 'Keine Tabs zum Speichern.' };
    const d = new Date();
    name = String(name || '').trim().slice(0, 80) || `Sitzung vom ${d.toLocaleDateString('de-DE')}, ${d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}`;
    if (!Array.isArray(store.data.savedSessions)) store.data.savedSessions = [];
    store.data.savedSessions.unshift({ id: M.newId(), name, at: Date.now(), snap });
    store.data.savedSessions = store.data.savedSessions.slice(0, 50);
    store.save();
    return { ok: true, name, count: snap.tabs.length };
  },
  sessionOpen: (w, id) => {
    const x = (store.data.savedSessions || []).find(s => s.id === id);
    if (!x) return false;
    new SakuraWindow({ restore: x.snap });
    return true;
  },
  sessionRemove: (w, id) => { store.data.savedSessions = (store.data.savedSessions || []).filter(x => x.id !== id); store.save(); return true; },
  // Notizen zur Seite
  noteGet: w => {
    const a = w.active, url = a ? w.displayUrl(a.url) : '';
    if (w.isPrivate || !noteKey(url)) return null;
    const n = noteFor(url);
    return { text: n ? n.text : '', at: n ? n.at : 0 };
  },
  noteSet: (w, text) => {
    const a = w.active, url = a ? w.displayUrl(a.url) : '', k = noteKey(url);
    if (w.isPrivate || !k) return false;
    text = String(text || '').slice(0, 5000);
    if (!store.data.notes || typeof store.data.notes !== 'object') store.data.notes = {};
    if (text.trim()) store.data.notes[k] = { text, url, title: a.title || url, at: Date.now() };
    else delete store.data.notes[k];
    store.save();
    w.sendState();
    broadcast('notes-changed');
    return true;
  },
  notes: () => Object.entries(store.data.notes || {}).map(([key, n]) => ({ key, url: n.url, title: n.title, text: n.text, at: n.at })).sort((a, b) => b.at - a.at),
  noteRemove: (w, key) => { if (store.data.notes) delete store.data.notes[key]; store.save(); broadcastState(); return true; },
  // Tracker-Übersicht: welche Domains auf dieser Seite blockiert wurden
  shieldDetails: w => {
    const wc = w.active && !w.active.view.webContents.isDestroyed() ? w.active.view.webContents : null;
    return { hosts: wc ? blocker.details(wc.id) : [], total: blocker.total };
  },
  readlistAdd: async w => { const r = await addToReadlist(w); w.ui.webContents.send('toast', r.error || r.message); return r; },
  readlist: () => (store.data.readlist || []).map(({ blocks, ...x }) => ({ ...x, offline: !!(blocks && blocks.length) })),
  readlistOpen: (w, id) => { if (/^[a-z0-9]+$/.test(String(id))) w.newTab('sakura://readlist/#' + id, { index: w.tabs.indexOf(w.active) + 1 }); },
  readlistRemove: (w, id) => { store.data.readlist = (store.data.readlist || []).filter(x => x.id !== id); store.save(); return true; },
  // Einstellungen als eigene Seite
  openSettings: (w, section) => {
    const target = 'sakura://settings/' + (/^[a-z]+$/.test(section || '') ? '#' + section : '');
    const t = w.tabs.find(x => String(x.pending || x.url).startsWith('sakura://settings'));
    if (t) { w.activate(t.id); t.view.webContents.loadURL(target).catch(() => {}); }
    else w.newTab(target, { index: w.tabs.indexOf(w.active) + 1 });
  },
  openPanel: (w, kind) => { if (/^[a-z]+$/.test(String(kind))) { w.ui.webContents.send('open-panel', kind); w.ui.webContents.focus(); } },
  // Streamer-Modus
  streamerToggle: () => {
    const on = streamerActive();
    store.setPrefs({ streamerMode: on ? (streamerApp ? 'off' : 'auto') : 'on' });
    broadcastState(); applyStreamerAll();
    return streamerActive();
  },
  streamerReveal: w => { const t = w.active; if (!t) return false; t.stReveal = true; t.stRevealHost = hostOfUrl(t.view.webContents.getURL()); applyStreamer(t).then(() => w.sendState()); return true; },
  streamerGet: () => ({ ...streamCfg(), mode: store.prefs().streamerMode || 'auto', active: streamerActive(), app: streamerApp }),
  streamerSet: (w, c = {}) => {
    const cur = streamCfg();
    if (Array.isArray(c.sites)) cur.sites = [...new Set(c.sites.map(x => String(x).trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0]).filter(x => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(x)))].slice(0, 200);
    for (const k of ['blurTabs', 'mute', 'blurPage']) if (k in c) cur[k] = !!c[k];
    store.data.streamer = cur; store.save(); broadcastState(); applyStreamerAll();
    return uiCommands.streamerGet();
  },
  // Seitenüberwachung
  watchPage: async w => {
    const r = await watchActive(w);
    notice(w, r.error || r.message || 'Preis wird beobachtet');
    return r;
  },
  watches: () => watcher.list(),
  watchRemove: (w, id) => { watcher.remove(String(id)); broadcastState(); return watcher.list(); },
  watchTarget: (w, { id, price } = {}) => { watcher.setTarget(String(id), price); return watcher.list(); },
  // Preis-Knopf in der Adressleiste: beobachten oder (schon beobachtet) Preiswecker öffnen
  priceBtn: async w => {
    const t = w.active, url = t && w.displayUrl(t.url);
    if (url && watcher.all.some(x => x.url === url)) { w.ui.webContents.send('open-panel', 'watches'); return { open: true }; }
    const r = await watchActive(w); broadcastState(); return r;
  },
  watchCheckNow: async () => { await watcher.checkDue(0, true); return watcher.list(); },
  // Konto-Tabs
  containers: () => [...Array(CONTAINERS)].map((_, k) => ({ n: k + 1, name: containerName(k + 1), color: CONTAINER_COLORS[k] })),
  containerMenu: w => {
    if (w.isPrivate) return;
    glassMenu(w, [
      { label: 'Neuer Konto-Tab', enabled: false },
      ...[...Array(CONTAINERS)].map((_, k) => ({ label: containerName(k + 1), click: () => uiCommands.newContainerTab(w, k + 1) }))
    ]);
  },
  newContainerTab: (w, n) => { if (!w.isPrivate) w.newTab(NEWTAB, { container: Number(n), index: w.tabs.indexOf(w.active) + 1 }); },
  clearContainer: async (w, n) => {
    n = Number(n);
    if (!(n >= 1 && n <= CONTAINERS)) return false;
    await session.fromPartition('persist:sakura-konto-' + n).clearStorageData().catch(() => {});
    return true;
  },
  // Leistung
  perf: w => perfInfo(w),
  sleepTab: (w, id) => { const f = findTab(id); return f ? f.w.sleepTab(id) : false; },
  autoSleepNow: () => autoSleepTick(),
  sleepBackground: () => { let n = 0; for (const x of windows) for (const t of [...x.tabs]) if (x.sleepTab(t.id)) n++; return n; },
  // Tab-Suche: alle offenen Tabs aller Fenster und die zuletzt geschlossenen
  tabSearch: w => {
    const open = [];
    for (const x of windows) {
      const hide = x.isPrivate && !w.isPrivate; // private Tabs nicht in normalen Fenstern zeigen
      if (hide) continue;
      for (const t of x.allTabs()) {
        const url = x.displayUrl(t.pending || t.url);
        open.push({ id: t.id, title: t.title || url || 'Neuer Tab', url, here: x === w, active: x.activeId === t.id && x === w, sleeping: !!t.pending, private: x.isPrivate, audible: t.audible });
      }
    }
    const closed = closedTabs.map((c, i) => ({ index: i, title: c.title || c.url, url: c.url })).reverse().slice(0, 10);
    return { open, closed };
  },
  reopenClosedAt: (w, index) => reopenClosed(w, Number(index)),
  mediaBar: async (w, act) => {
    const f = mediaTabId != null ? findTab(mediaTabId) : null;
    if (!f) return null;
    if (act === 'focus') { f.w.activate(f.t.id); f.w.win.focus(); return true; }
    if (!['toggle', 'next', 'prev'].includes(act)) return null;
    try { const r = await f.t.view.webContents.executeJavaScript(`${MEDIA_JS}(${JSON.stringify(act)})`, true); setTimeout(() => refreshMediaTitle(f.t), 800); return r; } catch { return null; }
  },
  focusTab: (w, id) => { const f = findTab(id); if (f) { f.w.activate(id); f.w.win.focus(); } },
  // Downloads
  downloads: () => downloads.list(),
  dlOpen: (w, id) => downloads.open(id),
  dlShow: (w, id) => downloads.show(id),
  dlCancel: (w, id) => downloads.cancel(id),
  dlPause: (w, id) => downloads.pause(id),
  dlRemove: (w, id) => downloads.remove(id),
  dlClear: () => downloads.clear(),
  dlFolder: () => shell.openPath(app.getPath('downloads')),
  // Sync
  syncInfo: () => sync.info(),
  syncLogin: (w, cfg) => sync.login(cfg).catch(e => ({ ...sync.info(), state: 'error', message: e.message })),
  syncLogout: () => { sync.logout(); return sync.info(); },
  syncCreateCode: () => sync.createCode().catch(e => ({ ...sync.info(), state: 'error', message: e.message, failed: true })),
  // Sync-Code als QR-Code (zum Scannen mit dem Handy)
  syncQr: () => {
    const i = sync.info();
    if (i.mode !== 'code' || !i.code) return null;
    const q = qrcode(0, 'M'); q.addData(i.code); q.make();
    return { img: q.createDataURL(7, 4) };
  },
  syncRenewCode: () => sync.renewCode().catch(e => ({ ...sync.info(), state: 'error', message: e.message, failed: true })),
  syncDeleteCode: (w, o) => sync.deleteCode({ wipe: !!(o && o.wipe) }).catch(e => ({ ...sync.info(), state: 'error', message: e.message, failed: true })),
  syncConnectCode: (w, code) => sync.connectCode({ code }).catch(e => ({ ...sync.info(), state: 'error', message: e.message, failed: true })),
  copyText: (w, text) => { clipboard.writeText(String(text || '').slice(0, 200)); return true; },
  syncUnlock: (w, { password, reset }) => sync.unlock({ password, reset }).then(() => sync.info()).catch(e => ({ ...sync.info(), message: e.message, failed: true })),
  syncChangePassword: (w, password) => sync.changePassword(password).then(() => sync.info()).catch(e => ({ ...sync.info(), message: e.message, failed: true })),
  syncNow: () => sync.syncNow(),
  openUrlInNewTab: (w, url) => w.newTab(url),
  openDataFolder: () => shell.openPath(app.getPath('userData')),
  // Import aus anderen Browsern – die Oberfläche bekommt nur Nummern, nie Pfade
  openImport: w => w.ui.webContents.send('open-import'),
  importSources: () => {
    importProfiles = Importer.findProfiles(process.env);
    return importProfiles.map(p => ({ id: p.id, label: p.label, browser: p.browser }));
  },
  importRun: async (w, { id, bookmarks = true, history = true, cookies = false } = {}) => {
    const p = importProfiles.find(x => x.id === String(id));
    if (!p) return { error: 'Dieses Profil wurde nicht gefunden.' };
    if (!bookmarks && !history && !cookies) return { error: 'Wähle aus, was übernommen werden soll.' };
    try {
      const r = Importer.readProfile(p, { bookmarks, history });
      // Cookies zuerst lesen: ist der Browser offen, bricht alles ab, bevor etwas übernommen wurde
      const ck = cookies ? await Importer.readCookies(p) : null;
      const res = {
        bookmarks: bookmarks ? store.importBookmarks(r.bookmarks) : null,
        history: history ? store.importHistory(r.history) : null,
        cookies: ck ? await CookieImport.applyCookies(ck.cookies, session.defaultSession.cookies) : null,
        protectedCookies: ck ? ck.protected : 0
      };
      if (ck) await session.defaultSession.cookies.flushStore().catch(() => {});
      broadcastState();
      return { ok: true, ...res, message: Importer.summary(res, p.browser) };
    } catch (e) { return { error: e.message }; }
  },
  importHtml: async w => {
    const r = await dialog.showOpenDialog(w.win, {
      title: 'Lesezeichen-Datei wählen', properties: ['openFile'],
      filters: [{ name: 'Lesezeichen (HTML)', extensions: ['html', 'htm'] }]
    });
    if (r.canceled || !r.filePaths[0]) return null;
    try {
      const st = fs.statSync(r.filePaths[0]);
      if (st.size > 50 * 1024 * 1024) return { error: 'Die Datei ist zu groß.' };
      const items = Importer.parseBookmarksHtml(fs.readFileSync(r.filePaths[0], 'utf8'));
      if (!items.length) return { error: 'In dieser Datei wurden keine Lesezeichen gefunden.' };
      const n = store.importBookmarks(items);
      broadcastState();
      return { ok: true, bookmarks: n, message: Importer.summary({ bookmarks: n }, 'der Datei') };
    } catch (e) { return { error: 'Die Datei konnte nicht gelesen werden.' }; }
  }
};

// Befehle der Startseite (nur von sakura:// erlaubt)
const pageCommands = {
  // Willkommens-Tour (sakura://welcome): nur Design, Suchmaschine, Tab-Anordnung und zwei Einstellungsseiten
  welcome: (wc, { cmd, arg } = {}, from = {}) => {
    if (!from.top || !/^sakura:\/\/welcome\//.test(from.url || '')) return null;
    const w = [...windows].find(x => x.tabs.some(t => t.view.webContents === wc));
    if (!w) return null;
    if (cmd === 'prefs') return uiCommands.prefs(w);
    if (cmd === 'setPrefs' && arg && typeof arg === 'object') {
      const patch = {};
      if (Themes.list.some(t => t.id === arg.theme)) patch.theme = arg.theme;
      if (Object.keys(M.ENGINES).includes(arg.searchEngine)) patch.searchEngine = arg.searchEngine;
      if (typeof arg.verticalTabs === 'boolean') patch.verticalTabs = arg.verticalTabs;
      return uiCommands.setPrefs(w, patch);
    }
    if (cmd === 'openSettings' && ['import', 'sync'].includes(arg)) return uiCommands.openSettings(w, arg);
    if (cmd === 'lang') return uiCommands.langGet(w);
    if (cmd === 'setLang' && typeof arg === 'string') return uiCommands.langSet(w, arg);
    // Neue Sprache gewählt: einmal neu starten, damit auch Menüs und Oberfläche sie zeigen
    if (cmd === 'done' && arg && arg.restart === true && (store.data.language || 'auto') !== 'auto' && I18n.pick(store.data.language, app.getLocale()) !== startLang) { wc.loadURL(NEWTAB).catch(() => {}); setTimeout(() => { app.relaunch(); app.quit(); }, 700); return true; }
    if (cmd === 'done') { wc.loadURL(NEWTAB).catch(() => {}); return true; }
    return null;
  },
  // Bildschirmfoto-Editor (sakura://screenshot): Bild holen, speichern, kopieren
  shotData: (wc, arg, from = {}) => (from.top && /^sakura:\/\/screenshot\//.test(from.url || '') && pendingShot ? { img: pendingShot, canShare: false } : null),
  shotSave: async (wc, d, from = {}) => {
    if (!from.top || !/^sakura:\/\/screenshot\//.test(from.url || '')) return null;
    const img = shotImage(d); if (!img) return { error: 'Das Bild ist zu groß.' };
    const w = [...windows].find(x => x.tabs.some(t => t.view.webContents === wc));
    const r = await dialog.showSaveDialog(w ? w.win : undefined, { title: 'Bildschirmfoto speichern', defaultPath: path.join(app.getPath('pictures'), 'Sakura ' + stamp() + '.png'), filters: [{ name: 'PNG-Bild', extensions: ['png'] }] });
    if (r.canceled || !r.filePath) return null;
    fs.writeFileSync(r.filePath, img.toPNG());
    return { ok: true, where: path.basename(r.filePath) };
  },
  shotCopy: (wc, d, from = {}) => {
    if (!from.top || !/^sakura:\/\/screenshot\//.test(from.url || '')) return false;
    const img = shotImage(d); if (!img) return false;
    return writeClipboardImage(img);
  },
  // Startseite: nur die Widget-Einstellungen
  setWidgetPrefs: (wc, arg, from = {}) => {
    if (!from.top || !/^sakura:\/\/newtab\//.test(from.url || '') || !arg || typeof arg !== 'object') return null;
    const patch = {};
    if ('weatherCity' in arg) patch.weatherCity = String(arg.weatherCity || '').trim().slice(0, 60);
    if ('ntWidgets' in arg) patch.ntWidgets = !!arg.ntWidgets;
    if ('gameDeals' in arg) patch.gameDeals = !!arg.gameDeals;
    if ('ntTodo' in arg) patch.ntTodo = !!arg.ntTodo;
    if (Array.isArray(arg.ntLayout)) patch.ntLayout = arg.ntLayout.map(String).filter(x => /^!?[a-z]{2,12}$/.test(x)).slice(0, 20);
    if ('ntNote' in arg) patch.ntNote = String(arg.ntNote || '').slice(0, 2000);
    if ('theme' in arg && Themes.list.some(t => t.id === arg.theme)) patch.theme = arg.theme;
    store.setPrefs(patch);
    if (patch.theme) broadcastState();
    return { ok: true };
  },
  // Startseite: Aufgabenliste (wird abgeglichen)
  todo: (wc, { cmd, arg } = {}, from = {}) => {
    if (!from.top || !/^sakura:\/\/newtab\//.test(from.url || '')) return null;
    const w = [...windows].find(x => x.tabs.some(t => t.view.webContents === wc));
    if (!w || w.isPrivate) return null;
    if (cmd === 'list') return store.todos();
    if (cmd === 'add') return store.todoAdd(arg);
    if (cmd === 'set' && arg && typeof arg === 'object') return store.todoSet(String(arg.id), arg);
    if (cmd === 'clearDone') return store.todoClearDone();
    return null;
  },
  // Startseite: Gratis-Spiele (Gaming-Deals)
  gameDeals: async (wc, arg, from = {}) => {
    if (!from.top || !/^sakura:\/\/newtab\//.test(from.url || '')) return null;
    try { return await require('./lib/deals').gameDeals((u, o) => net.fetch(u, o)); } catch (e) { return { error: e.message }; }
  },
  // Warnseite: „Trotzdem öffnen“ gibt die Domain bis zum Neustart frei
  phishAllow: (wc, url, from = {}) => {
    if (!from.top || !/^sakura:\/\/error\//.test(from.url || '') || !phishGuard) return false;
    try { const u = new URL(String(url)); if (!/^https?:$/.test(u.protocol)) return false; phishGuard.allow(u.hostname); return true; } catch { return false; }
  },
  shortcuts: () => store.shortcuts(),
  saveShortcut: (wc, item) => {
    const url = M.toUrl(item.url, 'google');
    if (!url || !/^https?:/.test(url) || url.startsWith('https://www.google.com/search?q=')) return { error: 'Bitte eine gültige Adresse eingeben, z. B. youtube.com' };
    store.saveShortcut({ id: item.id, title: String(item.title || '').trim() || new URL(url).hostname.replace(/^www\./, ''), url });
    return store.shortcuts();
  },
  deleteShortcut: (wc, id) => { store.deleteShortcut(id); return store.shortcuts(); },
  orderShortcuts: (wc, ids) => { store.orderShortcuts(ids); return store.shortcuts(); },
  prefs: () => store.prefs(),
  navigate: (wc, input) => {
    const url = M.toUrl(input, store.prefs().searchEngine);
    if (url) wc.loadURL(url);
  },
  suggest: (wc, q) => store.suggest(q, 6),
  // Startseite: Suchfeld in der Mitte gibt an die obere Adressleiste ab (mit dem schon Getippten)
  focusAddress: (wc, text) => {
    const w = [...windows].find(x => x.tabs.some(t => t.view.webContents === wc));
    if (!w) return;
    w.ui.webContents.focus();
    w.ui.webContents.send('focus-address', String(text || '').slice(0, 500));
  },
  builtinBackgrounds: () => builtinBackgrounds(),
  isPrivate: wc => [...windows].some(w => w.isPrivate && w.tabs.some(t => t.view.webContents === wc)),
  platform: () => 'desktop',
  // Leseliste: Offline-Ansicht (nur von sakura://readlist)
  readlistItem: (wc, id, from = {}) => {
    if (!from.top || !/^sakura:\/\/readlist\//.test(from.url || '')) return null;
    return (store.data.readlist || []).find(x => x.id === String(id)) || null;
  },
  readlistMark: (wc, { id, read } = {}, from = {}) => {
    if (!from.top || !/^sakura:\/\/readlist\//.test(from.url || '')) return null;
    const it = (store.data.readlist || []).find(x => x.id === String(id));
    if (it && it.read !== !!read) { it.read = !!read; store.save(); broadcast('readlist-changed'); }
    return true;
  },
  // Multistream: Fenster mit bis zu vier Twitch-Streams (nur von sakura://multistream)
  multistream: (wc, list, from = {}) => {
    if (!from.top || !/^sakura:\/\/multistream\//.test(from.url || '')) return null;
    const ch = (Array.isArray(list) ? list : []).map(x => String(x || '').toLowerCase().trim()).filter(x => /^[a-z0-9_]{2,25}$/.test(x)).slice(0, 4);
    if (!ch.length) return { error: 'Gib mindestens einen Kanalnamen ein, z. B. papaplatte.' };
    openMultistream(ch);
    return { ok: true };
  },
  // Einstellungsseite sakura://settings: nur diese Befehle, nur aus dem obersten Rahmen der Seite selbst
  settings: (wc, { cmd, arg } = {}, from = {}) => {
    if (!from.top || !/^sakura:\/\/settings\//.test(from.url || '') || !SETTINGS_COMMANDS.has(cmd)) return null;
    const w = [...windows].find(x => x.tabs.some(t => t.view.webContents === wc));
    return w ? uiCommands[cmd](w, arg) : null;
  }
};
const SETTINGS_COMMANDS = new Set([
  'prefs', 'setPrefs', 'relaunch', 'clearHistory', 'openDataFolder', 'devices', 'copyText', 'openPanel', 'updateInfo',
  'syncInfo', 'syncLogin', 'syncLogout', 'syncUnlock', 'syncChangePassword', 'syncNow', 'syncCreateCode', 'syncConnectCode', 'syncRenewCode', 'syncDeleteCode', 'syncQr',
  'importSources', 'importRun', 'importHtml', 'containers', 'clearContainer', 'itadKey', 'setItadKey',
  'langGet', 'langSet', 'pinStatus', 'winHelloInfo', 'pinSet', 'pinRemove', 'remoteStatus', 'remoteSet', 'updateCheck', 'updateInstall', 'focusGet', 'focusSet', 'focusStart', 'focusStop', 'welcomeOpen', 'webApps', 'webAppOpen', 'webAppRemove', 'discordGet', 'discordSet', 'permList', 'permRemove', 'ttInfo', 'ttSet', 'ttClear', 'quietGet', 'quietSet', 'streamerGet', 'streamerSet', 'anilistInfo', 'anilistConnect', 'anilistLogout'
]);

// PIN-Sperre: diese Befehle liefern nur { locked: true }, solange gesperrt ist
for (const k of ['history', 'removeHistory', 'pwList', 'pwReveal', 'pwCopy', 'pwUpdate', 'pwDelete', 'pwImport', 'pwCheck', 'pwClear', 'pwTotpSet', 'pwTotpCode', 'pwTotpCopy']) {
  const fn = uiCommands[k];
  uiCommands[k] = (w, arg) => pinLock && pinLock.locked() ? { locked: true } : fn(w, arg);
}

// ---------------------------------------------------------------- Start
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();

// ---------------------------------------------------------------- Discord-Anzeige
const discordCfg = () => ({ on: false, showSite: false, ...(store.data.discord || {}) });
function discordTick() {
  const c = discordCfg();
  if (!DISCORD_CLIENT_ID || !c.on) { if (discord) { discord.set(null); discord.close(); discord = null; } return; }
  if (!discord) discord = new DiscordPresence({ clientId: DISCORD_CLIENT_ID });
  let state = '';
  if (c.showSite) {
    const m = mediaTabId != null ? findTab(mediaTabId) : null;
    const w = [...windows].find(x => !x.isPrivate && !x.win.isDestroyed() && x.win.isFocused()) || [...windows].find(x => !x.isPrivate);
    if (m && m.t.audible && !m.w.isPrivate) state = `${/youtube|twitch|netflix|disney|prime/i.test(hostOfUrl(m.t.url)) ? 'Schaut' : 'Hört'}: ${(m.t.mediaTitle || m.t.title || '').slice(0, 90)}`;
    else if (w && w.active && /^https?:/i.test(w.active.url)) state = 'Auf ' + hostOfUrl(w.active.url);
  }
  discord.set({ details: 'Surft mit Sakura', state, start: discordStart }).catch(() => {});
}

// ---------------------------------------------------------------- Webseite als App
// Eigenes schlichtes Fenster (ohne Tabs und Adressleiste) für eine Seite, gestartet über eine Verknüpfung.
const webApps = () => (Array.isArray(store.data.webApps) ? store.data.webApps : (store.data.webApps = []));
function openWebApp(id) {
  const a = webApps().find(x => x.id === id);
  if (!a) return false;
  const ex = appWindows.get(id);
  if (ex && !ex.isDestroyed()) { if (ex.isMinimized()) ex.restore(); ex.focus(); return true; }
  const b = a.bounds || {};
  const win = new BaseWindow({ width: b.width || 1100, height: b.height || 760, ...(b.x != null ? { x: b.x, y: b.y } : {}), minWidth: 360, minHeight: 300,
    title: a.title, backgroundColor: theme().colors.yoru, ...(a.icon && fs.existsSync(a.icon) ? { icon: a.icon } : { icon: ICON }) });
  prepareSession(session.defaultSession, false);
  const view = new WebContentsView({ webPreferences: { session: session.defaultSession, preload: path.join(__dirname, 'preload-page.js'), sandbox: true, contextIsolation: true } });
  win.contentView.addChildView(view);
  const fit = () => { const r = win.getContentBounds(); view.setBounds({ x: 0, y: 0, width: r.width, height: r.height }); };
  fit(); win.on('resize', fit);
  const wc = view.webContents;
  wc.on('page-title-updated', (e, t) => win.setTitle(t || a.title));
  // Links in neue Fenster: als Tab im normalen Sakura öffnen
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\/(accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|login\.live\.com)\//.test(url)) return { action: 'allow' };
    if (/^https?:/i.test(url)) { const w = [...windows].find(x => !x.isPrivate) || new SakuraWindow(); w.newTab(url); w.win.focus(); }
    return { action: 'deny' };
  });
  wc.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    const c = i.control || i.meta, k = i.key.toLowerCase();
    const h = wc.navigationHistory;
    if (k === 'f5' || (c && k === 'r')) wc.reload();
    else if (i.alt && k === 'arrowleft') { if (h.canGoBack()) h.goBack(); }
    else if (i.alt && k === 'arrowright') { if (h.canGoForward()) h.goForward(); }
    else if (c && (k === '+' || k === '=')) wc.setZoomLevel(Math.min(5, wc.getZoomLevel() + .5));
    else if (c && k === '-') wc.setZoomLevel(Math.max(-5, wc.getZoomLevel() - .5));
    else if (c && k === '0') wc.setZoomLevel(0);
    else if (k === 'f11') win.setFullScreen(!win.isFullScreen());
    else return;
    e.preventDefault();
  });
  win.on('close', () => { a.bounds = win.getBounds(); store.save(); });
  win.on('closed', () => { appWindows.delete(id); if (!wc.isDestroyed()) wc.close(); });
  appWindows.set(id, win);
  wc.loadURL(a.url).catch(() => {});
  return true;
}
/** Logo der Seite als großes PNG: zuerst das Apple-Touch-Symbol (180 px), sonst das Favicon */
async function webAppIcon(tab, url) {
  const tries = [];
  try { tries.push(new URL('/apple-touch-icon.png', url).href); } catch {}
  if (tab.favicon && /^https?:/i.test(tab.favicon)) tries.push(tab.favicon);
  for (const u of tries) {
    try {
      const r = await net.fetch(u, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) continue;
      const img = nativeImage.createFromBuffer(Buffer.from(await r.arrayBuffer()));
      if (img.isEmpty()) continue;
      return img.resize({ width: 256, height: 256, quality: 'best' }).toPNG();
    } catch {}
  }
  return null;
}
async function installWebApp(w) {
  const t = w.active;
  const url = t ? w.displayUrl(t.url) : '';
  if (!/^https?:/i.test(url) || w.isPrivate) return { error: 'Nur normale Webseiten lassen sich als App installieren.' };
  const exists = webApps().find(x => x.url === url);
  if (exists) { openWebApp(exists.id); return { ok: true, message: `„${exists.title}“ ist schon eine App.` }; }
  const title = String(t.title || hostOfUrl(url)).replace(/\s+[-–|·].*$/, '').slice(0, 50) || hostOfUrl(url);
  const a = { id: M.newId(), url, title, at: Date.now() };
  const png = await webAppIcon(t, url);
  try {
    a.shortcut = WebApps.createShortcut({
      platform: process.platform, shell, execPath: process.execPath, appImage: process.env.APPIMAGE,
      startMenuDir: path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
      appsDir: path.join(app.getPath('home'), '.local', 'share', 'applications'),
      iconDir: path.join(app.getPath('userData'), 'App-Symbole')
    }, a, png);
    if (png) a.icon = path.join(app.getPath('userData'), 'App-Symbole', a.id + (process.platform === 'win32' ? '.ico' : '.png'));
  } catch { a.shortcut = null; }
  webApps().push(a); store.save();
  openWebApp(a.id);
  return { ok: true, message: a.shortcut ? `„${title}“ ist jetzt eine App – du findest sie im Startmenü.` : `„${title}“ ist jetzt eine App (Einstellungen → Web-Apps).` };
}

function urlsFromArgv(argv) { return argv.filter(a => /^https?:\/\//i.test(a)); }

app.on('second-instance', (e, argv) => {
  const appId = WebApps.appIdFromArgv(argv);
  if (appId && openWebApp(appId)) return;
  const urls = urlsFromArgv(argv);
  const w = [...windows].find(x => !x.isPrivate) || new SakuraWindow();
  for (const u of urls) w.newTab(u);
  if (w.win.isMinimized()) w.win.restore();
  w.win.focus();
});

app.whenReady().then(async () => {
  const userDir = app.getPath('userData');
  loadLang();
  if (remoteControl) startRemoteWatch();
  setTimeout(() => { if ((store.data.cookieReportQueue || []).length) flushCookieReports().catch(() => {}); }, 60000); // liegen gebliebene Meldungen
  applySiteTheme();
  blocker = new AdBlocker({ store, baseDir: path.join(__dirname, 'assets'), userDir });
  blocker.onCount = (() => {
    let t = null;
    return () => { clearTimeout(t); t = setTimeout(broadcastState, 250); };
  })();
  blocker.refreshExtended().catch(() => {});
  // Große Filterlisten (wie uBlock Origin): gespeicherte Fassung sofort, frische im Hintergrund
  blocker.build = input => new Promise((resolve, reject) => {
    const child = utilityProcess.fork(path.join(__dirname, 'lib', 'adblock-worker.js'), [], { serviceName: 'Sakura Filterlisten' });
    const timer = setTimeout(() => { child.kill(); reject(new Error('Zeitüberschreitung')); }, 120000);
    child.once('message', m => { clearTimeout(timer); if (m && m.ok) resolve({ bin: new Uint8Array(m.bin), popupBin: new Uint8Array(m.popupBin) }); else reject(new Error((m && m.error) || 'Fehler')); });
    child.once('exit', () => { clearTimeout(timer); reject(new Error('Prozess beendet')); });
    child.postMessage(input);
  });
  const listFetch = (u, o) => net.fetch(u, { ...o, signal: AbortSignal.timeout(60000) });
  setTimeout(() => blocker.loadEngine(listFetch).catch(e => console.warn('Filterlisten:', e.message)), 3000);
  setInterval(() => blocker.loadEngine(listFetch).catch(() => {}), 6 * 3600e3);
  // Ausblende-Regeln und Gegenmittel-Skripte in die Seite bringen (preload der Filterlisten fragt hier an)
  const injectFrame = (frame, r, css) => {
    if (!frame || !r) return;
    try {
      if (css && r.styles) frame.executeJavaScript(`(()=>{const s=document.createElement('style');s.textContent=${JSON.stringify(r.styles)};(document.head||document.documentElement).appendChild(s)})()`).catch(() => {});
      for (const sc of r.scripts) frame.executeJavaScript(sc).catch(() => {});
    } catch {}
  };
  ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', (e, _url, msg) => {
    const f = e.senderFrame;
    if (!f || !/^https?:/.test(f.url)) return;
    const r = blocker.cosmetics(f.url, msg);
    if (!r) return;
    if (r.styles) e.sender.insertCSS(r.styles, { cssOrigin: 'user' }).catch(() => {});
    injectFrame(f, { styles: '', scripts: r.scripts }, false);
  });
  ipcMain.handle('@ghostery/adblocker/is-mutation-observer-enabled', () => !!(blocker.engine && store.prefs().adblock));
  // Eingebettete Rahmen (z. B. Videoplayer) bekommen ihre Regeln direkt vom Hauptprozess
  app.on('web-contents-created', (ev, wc) => {
    const frameOf = (pid, rid) => { try { return webFrameMain.fromId(pid, rid); } catch { return null; } };
    wc.on('did-frame-navigate', (e2, url, code, status, isMain, pid, rid) => {
      if (isMain || !/^https?:/.test(url) || /^sakura:/.test(wc.getURL())) return;
      injectFrame(frameOf(pid, rid), blocker.cosmetics(url), false);
    });
    wc.on('did-frame-finish-load', (e2, isMain, pid, rid) => {
      if (isMain || /^sakura:/.test(wc.getURL())) return;
      const f = frameOf(pid, rid);
      if (!f || !/^https?:/.test(f.url)) return;
      const base = blocker.cosmetics(f.url);
      if (!base) return;
      // Klassen und IDs im Rahmen sammeln → passende allgemeine Ausblende-Regeln (Antwort der Seite: nur Text, begrenzt)
      const strs = (a, n) => (Array.isArray(a) ? a.filter(x => typeof x === 'string' && x.length < 200).slice(0, n) : []);
      f.executeJavaScript(`(()=>{const c=new Set(),i=new Set(),h=new Set();for(const e of document.querySelectorAll('[class],[id],a[href]')){if(c.size>3000)break;for(const x of e.classList)c.add(x);if(e.id)i.add(e.id);if(e.href&&h.size<300)h.add(e.href)}return{classes:[...c],ids:[...i],hrefs:[...h]}})()`)
        .then(dom => blocker.cosmetics(f.url, { classes: strs(dom && dom.classes, 3000), ids: strs(dom && dom.ids, 3000), hrefs: strs(dom && dom.hrefs, 300) }))
        .catch(() => null)
        .then(r2 => injectFrame(f, { styles: base.styles + (r2 && r2.styles ? '\n' + r2.styles : ''), scripts: [] }, true));
    });
  });
  pinLock = new PinLock(store);
  phishGuard = new PhishGuard({ userDir, fetch: u => net.fetch(u) });
  blocker.phish = phishGuard;
  blocker.onPhish = (id, url) => phishPending.set(id, url);
  setInterval(screenTimeTick, 15000);
  setInterval(discordTick, 15000); setTimeout(discordTick, 5000);
  try { for (const ev of ['on-battery', 'on-ac']) powerMonitor.on(ev, () => broadcastState()); } catch {}
  // Node-fetch statt net.fetch: Chromium gibt den Anmelde-Kopf (Authorization) an mail.tm nicht zuverlässig weiter
  // Über Chromiums Netz (wie Webseiten: Proxy, Zertifikate, IPv4/IPv6) – Nodes eigenes fetch scheitert auf manchen PCs mit „fetch failed“
  // Eigene Sitzung ohne Werbeblocker (die erweiterte Sperrliste darf den E-Mail-Dienst nicht treffen), Nodes fetch als Ersatz
  const mailSes = session.fromPartition('sakura-tempmail');
  tempMail = new TempMail({ store, fetch: async (u, o) => {
    try { return await mailSes.fetch(u, o); } catch (e) {
      try { return await net.fetch(u, o); } catch {} // wie ein normaler Tab
      if (!globalThis.fetch) throw e;
      try { return await globalThis.fetch(u, o); } catch (e2) { const c = e2 && e2.cause && (e2.cause.code || e2.cause.message); throw new Error(`${e && e.message || e} / ${c || (e2 && e2.message)}`); }
    }
  } });
  setInterval(() => { try { archiveTick(); } catch {} }, 10 * 60e3);
  setInterval(seasonTick, 5 * 60e3); seasonTick();
  setInterval(broadcastState, 20 * 60e3); // Tab-Garten: Tabs welken auch ohne Klicks weiter
  blocker.focusCheck = host => Focus.blocks(host, store.data.focus);
  blocker.onFocus = (id, url) => focusPending.set(id, url);
  setInterval(() => { const on = !!Focus.activeUntil(store.data.focus); if (on !== focusWasOn) { focusWasOn = on; broadcastState(); if (on) focusReloadTabs(); } }, 30000);
  setTimeout(() => phishGuard.refresh().catch(() => {}), 15000);
  setInterval(() => phishGuard.refresh().catch(() => {}), 6 * 3600e3);

  favicons = new Favicons({ dir: path.join(userDir, 'Favicons'), store, fetchFn: (u, o) => net.fetch(u, o) });
  downloads = new Downloads({ store, dir: app.getPath('downloads'), shell });
  downloads.on('change', () => { broadcastState(); broadcast('downloads-changed'); });
  downloads.on('started', () => broadcast('download-started'));

  extensions = new Extensions({
    ses: session.defaultSession, store, dir: path.join(userDir, 'Erweiterungen'),
    fetchFn: (u, o) => net.fetch(u, o), confirm: confirmInstall, chromeVersion: process.versions.chrome
  });
  extensions.on('change', () => { broadcastState(); broadcast('extensions-changed'); });
  extensions.onPatch = (id, r) => extLogAdd(id, 'Warnung', r === true ? 'Sakura: Ersatzteile in den Hintergrund eingehängt' : r === false ? 'Sakura: kein Hintergrund zum Einhängen gefunden' : 'Sakura: Ersatzteile nicht eingehängt – ' + r);

  updater = new Updater({ app, autoUpdater });
  updater.on('change', info => { broadcastState(); broadcast('update-status', info); });
  if (!PROFILE) updater.start(); // Updates holt das Hauptprofil, die anderen Profile nutzen dieselbe Installation

  sync = new Sync(store);
  sync.tabsProvider = openTabsForSync;
  sync.on('status', s => broadcast('sync-status', s));
  store.on('change', (kind) => {
    if (kind === 'prefs' || kind === 'all') for (const w of windows) { w.ensureSide(); w.layout(); w.applyTheme(); } // Favoritenleiste, Design (auch per Abgleich)
    if (kind === 'all') deliverInbox(); // Tabs, die andere Geräte geschickt haben
    if (kind !== 'tabs') broadcastState();
  });

  ipcMain.handle('ui', async (e, cmd, arg) => {
    const w = winOf(e.sender);
    const fn = uiCommands[cmd];
    if (!w || !fn) return null;
    return fn(w, arg);
  });
  // Knopf „Zu Sakura hinzufügen“ auf der Web-Store-Seite (preload-page.js)
  ipcMain.handle('webstore', async (e, cmd, id) => {
    let host = '';
    try { host = new URL(e.senderFrame ? e.senderFrame.url : '').hostname; } catch {}
    if (host !== 'chromewebstore.google.com' || !/^[a-p]{32}$/.test(String(id))) return null;
    const w = [...windows].find(x => x.tabs.some(t => t.view.webContents === e.sender));
    if (!w) return null;
    const status = () => ({ installed: extensions.isInstalled(id), busy: extensions.busy.has(id), unavailable: w.isPrivate });
    if (w.isPrivate) return status();
    if (cmd === 'install' && !extensions.isInstalled(id)) await installFromStore(w, id);
    if (cmd === 'remove') {
      const info = extensions.list().find(x => x.id === id);
      if (info) await confirmRemoveExtension(w, info);
    }
    return status();
  });
  // Steam-Infos (preload-page.js → window.sakuraSteam)
  const steam = new Steam((u, o) => net.fetch(u, o));
  ipcMain.handle('steam-info', async (e, appid) => {
    if (!isSteamStore(e.senderFrame ? e.senderFrame.url : '') || store.prefs().steamInfo === false) return null;
    return steam.info(String(appid || ''), store.data.itadKey || '');
  });
  // Emote-Listen für Twitch (preload-page.js → window.sakuraTwitch)
  const emotes = new Emotes((u, o) => net.fetch(u, o));
  ipcMain.handle('twitch-emotes', async (e, login) => {
    if (!isTwitch(e.senderFrame ? e.senderFrame.url : '') || store.prefs().twitchEmotes === false) return {};
    return emotes.forChannel(String(login || ''));
  });
  // Sponsor-Abschnitte für YouTube (preload-page.js → window.sakuraYT)
  const sponsorBlock = new SB.SponsorBlock((u, o) => net.fetch(u, o));
  ipcMain.handle('yt-segments', async (e, id) => {
    if (!SB.isYouTube(e.senderFrame ? e.senderFrame.url : '') || store.prefs().youtube === false || store.prefs().ytSponsor === false) return [];
    return sponsorBlock.segments(id);
  });
  // Lesemodus: Schriftgröße und Farben merken (die Seite meldet sie über preload-page.js)
  ipcMain.on('reader-prefs', (e, d) => {
    let v = null;
    try { v = JSON.parse(String(d || '')); } catch { return; }
    if (!v || typeof v !== 'object') return;
    const patch = {};
    if (Number(v.size) >= 14 && Number(v.size) <= 32) patch.readerSize = Math.round(Number(v.size));
    if (['hell', 'sepia', 'dunkel'].includes(v.theme)) patch.readerTheme = v.theme;
    if (Object.keys(patch).length) store.setPrefs(patch);
  });
  // Passwortmanager: Anmeldung erkannt / Konten anbieten / nach Klick ausfüllen
  ipcMain.on('pw-submit', (e, d) => offerSavePassword(e.sender, e.senderFrame ? e.senderFrame.url : '', d));
  ipcMain.handle('pw-accounts', e => {
    // Im Streamer-Modus keine Benutzernamen unter Anmeldefeldern einblenden
    if (store.prefs().passwordManager === false || store.prefs().passwordFill === false || streamerActive() || !tabOfSender(e.sender)) return [];
    return vault.available ? vault.accountsFor(e.senderFrame ? e.senderFrame.url : '') : [];
  });
  // Link-Vorschau: langes Drücken auf einen Link (preload-page.js)
  ipcMain.on('link-preview', (e, href) => {
    const f = tabOfSender(e.sender);
    if (!f || typeof href !== 'string' || !/^https?:\/\//i.test(href) || href.length > 4000) return;
    if (store.prefs().linkPreview === false) return;
    f.t.w.openLinkPreview(href, f.t.view.webContents.session);
  });
  // Zwei-Faktor-Code auf der Seite einfügen: welche Konten haben einen Code? Code nur nach echtem Klick
  ipcMain.handle('otp-accounts', e => {
    if (store.prefs().passwordManager === false || streamerActive() || !tabOfSender(e.sender) || (pinLock && pinLock.locked())) return [];
    return vault.available ? vault.totpAccountsFor(e.senderFrame ? e.senderFrame.url : '') : [];
  });
  ipcMain.handle('otp-fill', (e, id) => {
    const f = tabOfSender(e.sender);
    if (!f || store.prefs().passwordManager === false || !(f.t.lastInput && Date.now() - f.t.lastInput < 3000) || !vault.available || (pinLock && pinLock.locked())) return null;
    const c = vault.totpCode(String(id), e.senderFrame ? e.senderFrame.url : '');
    return c ? c.code : null;
  });
  // Controller (preload-page.js): Zeiger-Klick, Scrollen, Tabs – nur im aktiven Tab eines Fensters im Vordergrund
  let padHello = false;
  ipcMain.on('pad', (e, m) => {
    const f = tabOfSender(e.sender);
    if (!f || !m || typeof m.act !== 'string' || f.w.active !== f.t || f.w.win.isDestroyed() || !f.w.win.isFocused()) return;
    const w = f.w, wc = f.t.view.webContents;
    const x = Math.round(Number(m.x) || 0), y = Math.round(Number(m.y) || 0);
    switch (m.act) {
      case 'hello':
        if (!padHello) { padHello = true; w.ui.webContents.send('toast', 'Controller verbunden – linker Stick: Zeiger, A: klicken, B: zurück, rechter Stick: scrollen, LB/RB: Tabs.'); }
        break;
      case 'click':
        f.t.lastInput = Date.now();
        wc.sendInputEvent({ type: 'mouseMove', x, y });
        wc.sendInputEvent({ type: 'mouseDown', x, y, button: 'left', clickCount: 1 });
        wc.sendInputEvent({ type: 'mouseUp', x, y, button: 'left', clickCount: 1 });
        break;
      case 'wheel':
        wc.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: -Math.max(-200, Math.min(200, Number(m.dx) || 0)), deltaY: -Math.max(-200, Math.min(200, Number(m.dy) || 0)) });
        break;
      case 'back': if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack(); break;
      case 'reload': wc.reload(); break;
      case 'address': w.ui.webContents.focus(); w.ui.webContents.send('focus-address'); break;
      case 'tab': w.cycle(m.dir < 0 ? -1 : 1); break;
      case 'zoom': w.zoom(m.dir < 0 ? -.5 : .5); break;
      case 'newtab': w.newTab(NEWTAB); break;
      case 'menu': w.ui.webContents.send('open-menu'); break;
    }
  });
  ipcMain.handle('pw-gen-ok', e => store.prefs().passwordManager !== false && !!tabOfSender(e.sender));
  ipcMain.handle('pw-fill', (e, id) => {
    const f = tabOfSender(e.sender);
    // Nur direkt nach einem echten Klick – eine Seite kann Passwörter nicht selbst abrufen
    if (!f || store.prefs().passwordManager === false || !(f.t.lastInput && Date.now() - f.t.lastInput < 3000) || !vault.available) return null;
    const entry = vault.reveal(String(id), e.senderFrame ? e.senderFrame.url : '');
    if (!entry) return null;
    vault.used(entry.id);
    return { username: entry.username, password: entry.password };
  });
  // Popup-Blocker: Was wurde zuletzt angeklickt? (preload-page.js, nur Angaben zum eigenen Klick)
  ipcMain.on('click-intent', (e, d) => {
    if (!d || typeof d !== 'object') return;
    clickIntents.set(e.sender.id, { at: Date.now(), href: typeof d.href === 'string' ? d.href.slice(0, 2000) : null, interactive: !!d.interactive });
  });
  // Videostellen: jede Seite kann nur ihre eigene Adresse lesen und schreiben; privat wird nichts gemerkt
  ipcMain.handle('video-pos', async (e, cmd, arg) => {
    const key = videoKey(e.senderFrame ? e.senderFrame.url : '');
    const w = [...windows].find(x => x.tabs.some(t => t.view.webContents === e.sender));
    if (!key || !w || w.isPrivate || store.prefs().videoResume === false) return null;
    if (cmd === 'get') return store.videoPos(key);
    if (cmd === 'set') store.setVideoPos(key, arg && arg.t, arg && arg.d);
    return null;
  });
  // Benachrichtigungs-Zentrale (preload-page.js): protokollieren, stummgeschaltet oder Ruhemodus → nicht zeigen
  notifyCenter = new Quiet.NotifyCenter(store);
  ipcMain.handle('notify', (e, n) => {
    let host = '';
    try { host = new URL(e.senderFrame ? e.senderFrame.url : '').hostname; } catch {}
    const w = [...windows].find(x => x.tabs.some(t => t.view.webContents === e.sender));
    if (!host || !n || typeof n !== 'object') return false;
    if (w && w.isPrivate) return !quietActive() && !notifyCenter.muted.includes(host.replace(/^www\./, ''));
    const show = notifyCenter.add(host, n, quietActive() || (streamerActive() && streamCfg().mute));
    broadcast('notify-changed');
    return show;
  });
  setInterval(pauseTick, 60e3);
  // Passkeys mit Windows Hello (preload-page.js leitet navigator.credentials hierher um).
  // Herkunft und clientDataJSON bestimmt allein der Hauptprozess; nur der sichtbare Tab darf fragen.
  let winHelloOwner = null;
  ipcMain.handle('webauthn', async (e, kind, opts) => {
    let host = '';
    try { host = new URL(e.senderFrame ? e.senderFrame.url : '').hostname; } catch {}
    if (kind === 'create' || kind === 'get') winHelloLast = { host, kind, step: 'angefragt', msg: '', at: Date.now() };
    if (winHello === undefined) winHello = WinHello.open();
    if (!winHello) { if (winHelloLast && winHelloLast.step === 'angefragt') winHelloLast.step = 'nicht verfügbar'; return { fallback: true }; }
    const w = [...windows].find(x => x.tabs.some(t => t.view.webContents === e.sender));
    const tab = w && w.tabs.find(t => t.view.webContents === e.sender);
    if (!tab || !e.senderFrame || e.senderFrame !== e.sender.mainFrame) { if (winHelloLast && winHelloLast.step === 'angefragt') winHelloLast.step = 'kein Tab'; return { fallback: true }; }
    if (kind === 'uvpa') return { value: await winHello.available() };
    if (kind === 'cancel') { if (winHelloOwner === e.sender.id) winHello.cancel(); return {}; }
    if (kind !== 'create' && kind !== 'get') return { error: { name: 'NotSupportedError', message: '' } };
    let mine = false;
    try {
      if (w.activeId !== tab.id && !(w.splitPair() || []).includes(tab)) throw WebAuthnCore.err('NotAllowedError', 'Der Tab ist nicht sichtbar');
      const { origin, host } = WebAuthnCore.originOf(e.senderFrame.url);
      const handle = w.win.getNativeWindowHandle();
      const hwnd = handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0));
      if (winHello.busy) throw WebAuthnCore.err('NotAllowedError', 'Es läuft schon eine Anmeldung');
      winHelloOwner = e.sender.id; mine = true;
      const value = kind === 'create'
        ? await winHello.create(hwnd, origin, WebAuthnCore.normalizeCreate(opts, host), !!w.isPrivate)
        : await winHello.get(hwnd, origin, WebAuthnCore.normalizeGet(opts, host), !!w.isPrivate);
      winHelloLast.step = 'ok';
      return { value };
    } catch (x) {
      if (winHelloLast) { winHelloLast.step = 'Fehler'; winHelloLast.msg = String((x.domName || '') + ' ' + (x.message || '')).slice(0, 200); }
      return { error: { name: WebAuthnCore.domName(x.domName || ''), message: String(x.message || '').slice(0, 200) } };
    } finally { if (mine) winHelloOwner = null; }
  });
  // Seite verlassen oder Tab geschlossen: laufende Windows-Hello-Abfrage abbrechen
  app.on('web-contents-created', (ev, wc) => {
    const id = wc.id;
    const stop = () => { if (winHello && winHelloOwner === id) winHello.cancel(); };
    wc.on('did-start-navigation', d => { if (d.isMainFrame && !d.isSameDocument) stop(); });
    wc.once('destroyed', stop);
  });
  // AniList: eine Anime-Folge wurde (fast) zu Ende geschaut (preload-page.js)
  anilist = new AniListLib.AniList({ store, fetch: (u, o) => net.fetch(u, o), safe: safeStorage });
  // Rückfall für Seiten mit eingebettetem Fremd-Player: 18 Minuten Ton auf einer Anime-Seite = Folge gesehen
  setInterval(() => {
    if (!anilist.connected) return;
    for (const w of windows) {
      if (w.isPrivate) continue;
      for (const t of w.tabs) {
        const url = w.displayUrl(t.url).split('#')[0];
        let host = ''; try { host = new URL(url).hostname; } catch {}
        if (!AniListLib.SITES.test(host)) continue;
        if (t.animeUrl !== url) { t.animeUrl = url; t.animeSec = 0; t.animeDone = false; }
        if (t.audible && !t.animeDone) t.animeSec += 30;
        if (t.animeSec >= 18 * 60 && !t.animeDone) {
          t.animeDone = true;
          anilist.watched(String(t.title || ''), host).then(r => { if (r && r.text && !r.skipped) w.ui.webContents.send('toast', r.text); }).catch(() => {});
        }
      }
    }
  }, 30000);
  ipcMain.on('anime-watched', async (e, title) => {
    const w = [...windows].find(x => x.tabs.some(t => t.view.webContents === e.sender));
    if (!w || w.isPrivate || !anilist.connected) return;
    let host = ''; try { host = new URL(e.senderFrame ? e.senderFrame.url : '').hostname; } catch {}
    const tab = w.tabs.find(t => t.view.webContents === e.sender);
    if (tab) { if (tab.animeDone && tab.animeUrl === e.sender.getURL().split('#')[0]) return; tab.animeUrl = e.sender.getURL().split('#')[0]; tab.animeDone = true; }
    try { const r = await anilist.watched(String(title || '').slice(0, 300), host); if (r && r.text && !r.skipped) w.ui.webContents.send('toast', r.text); }
    catch (err) { w.ui.webContents.send('toast', err.message); }
  });
  // Gemeinsam schauen: Ereignisse des Videos im Raum-Tab verschicken, alle 15 Sekunden den Stand abgleichen
  ipcMain.on('party-event', (e, st) => {
    if (!party || e.sender !== partyTabWc() || !st || typeof st.time !== 'number') return;
    party.room.send({ t: 'state', host: party.host, why: st.why === 'beat' ? 'beat' : String(st.why || ''), url: e.sender.getURL(), playing: !!st.playing, time: Number(st.time), rate: Number(st.rate) || 1 });
  });
  setInterval(() => { const wc = partyTabWc(); if (wc) wc.send('party', 'ping'); else if (party) partyStop(); }, 15000);
  ipcMain.handle('page', async (e, cmd, arg) => {
    const fn = pageCommands[cmd];
    const url = e.senderFrame ? e.senderFrame.url : '';
    if (!fn || !url.startsWith('sakura://')) return null;
    return fn(e.sender, arg, { url, top: !e.senderFrame || !e.senderFrame.parent });
  });

  vault = new Passwords.Vault({ dir: userDir, safeStorage });
  // Sync 2.0: Passwörter im verschlüsselten Sync-Paket mitnehmen
  sync.passwords = { list: () => vault.available && !vault.broken ? vault.syncList() : null, apply: list => vault.applySync(list) };
  vault.onChange = () => store.emit('change', 'passwords', true);
  liveWatch = new LiveWatch({ store, fetch: (u, o) => net.fetch(u, o), notify: liveNotify });
  setTimeout(() => liveWatch.check().catch(() => {}), 20000);
  setInterval(() => liveWatch.check().catch(() => {}), 3 * 60000);
  watcher = new Watcher({ store, extract: extractPage });
  timeTravel = new TimeTravel(path.join(app.getPath('userData'), 'zeitreise'));
  watcher.on('change', (w, change) => { if (watcher.shouldNotify(w, change)) watchNotify(w, change); broadcast('watches-changed'); });
  // Alle 10 Minuten nachsehen, welche Seiten wieder dran sind
  const watchTick = () => watcher.checkDue(Number(store.prefs().watchHours) || 3).then(n => { if (n) broadcast('watches-changed'); }).catch(() => {});
  setTimeout(watchTick, 60000);
  setInterval(watchTick, 10 * 60000);

  // Erweiterungen vor den ersten Tabs laden, damit ihre Skripte sofort greifen
  prepareSession(session.defaultSession, false);
  await extensions.init().catch(err => console.error('Erweiterungen:', err));

  // Start über eine App-Verknüpfung: nur das App-Fenster öffnen
  const startApp = WebApps.appIdFromArgv(process.argv);
  if (startApp && openWebApp(startApp)) return;
  const first = urlsFromArgv(process.argv);
  const saved = store.prefs().restoreSession && Array.isArray(store.data.session) ? store.data.session : [];
  if (saved.length) for (const s of saved) new SakuraWindow({ restore: s });
  if (!saved.length || first.length) {
    const w = [...windows][0] || new SakuraWindow({ url: first[0] });
    const rest = saved.length ? first : first.slice(1);
    for (const u of rest) w.newTab(u);
  }
  if (firstRun && !store.data.welcomed) {
    store.data.welcomed = true; store.save();
    const w = [...windows][0];
    if (w) { const t = w.active; if (t && String(t.url).startsWith(NEWTAB)) t.view.webContents.loadURL('sakura://welcome/'); else w.newTab('sakura://welcome/'); }
  }

  if (sync.configured) setTimeout(() => sync.syncNow(), 1500);
  setInterval(() => autoSleepTick().catch(() => {}), 30000);

  // Gaming-Modus: läuft ein Spiel, arbeitet Sakura mit niedrigerer Priorität
  gameWatch = new Gaming.GameWatch({
    getPrefs: () => store.prefs(),
    setPriority: low => Gaming.setProcessPriority([process.pid, ...(app.getAppMetrics ? app.getAppMetrics().map(m => m.pid) : [])], low)
  });
  // Streamer-Modus: läuft OBS & Co., werden private Daten unscharf
  gameWatch.onProcs = procs => {
    const name = Gaming.findStreamer(procs);
    if (name !== streamerApp) { streamerApp = name; broadcastState(); applyStreamerAll(); }
  };
  gameWatch.on('change', ({ started }) => {
    if (started && store.prefs().gamingSleep !== false) for (const w of windows) for (const t of [...w.tabs]) w.sleepTab(t.id);
    broadcastState();
  });
  if (process.platform === 'win32') gameWatch.start();
  // Einmal pro Woche Erweiterungen aktualisieren
  if (Date.now() - (store.data.extensionsCheckedAt || 0) > 7 * 864e5) {
    setTimeout(() => extensions.checkUpdates().catch(() => {}), 30000);
  }
});

app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch {} });
app.on('before-quit', () => {
  saveSession();
  quitting = true;
  store.flush();
});
app.on('window-all-closed', () => {
  store.flush();
  app.quit();
});
