// Werbe- und Trackerblocker auf Domain-Ebene
const fs = require('fs');
const path = require('path');

const EXTENDED_URL = 'https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts';
// Große Filterlisten wie bei uBlock Origin (EasyList, uBlock-Listen, EasyPrivacy) plus deutsche Liste.
// Damit erkennt Sakura auch Werbung, die ständig neue Adressen nutzt, und blendet Werbeflächen in der Seite aus.
const ENGINE_FILE = 'filter-engine.bin';
const ENGINE_MAX_AGE = 4 * 864e5; // alle 4 Tage frisch laden
const EXTRA_LISTS = ['https://easylist.to/easylistgermany/easylistgermany.txt'];
let Ghostery = null;
/** Regeln nur für Werbefenster ($popup) – die Bibliothek ignoriert sie, Sakura prüft sie selbst (ohne „popup“) */
function popupRules(text) {
  const out = [];
  for (const line of text.split(/\r?\n/)) {
    const i = line.lastIndexOf('$');
    if (i < 1 || line.startsWith('!') || line.includes('##') || line.includes('#@#')) continue;
    const opts = line.slice(i + 1).split(',');
    if (!opts.includes('popup')) continue;
    const rest = opts.filter(o => o !== 'popup' && o !== 'popunder');
    out.push(line.slice(0, i) + (rest.length ? '$' + rest.join(',') : ''));
  }
  return out.join('\n');
}
const ghostery = () => (Ghostery = Ghostery || require('@ghostery/adblocker-electron'));

function parseList(text, set) {
  for (let line of text.split(/\r?\n/)) {
    line = line.replace(/#.*$/, '').trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    const dom = (parts.length > 1 ? parts[1] : parts[0]).toLowerCase();
    if (dom && dom.includes('.') && dom !== 'localhost' && dom !== '0.0.0.0') set.add(dom);
  }
}

class AdBlocker {
  constructor({ store, baseDir, userDir }) {
    this.store = store;
    this.userDir = userDir;
    this.base = new Set();
    this.extended = new Set();
    this.counts = new Map(); // webContentsId → Anzahl
    this.hosts = new Map();  // webContentsId → Map(Domain → Anzahl) für die Tracker-Übersicht
    this.total = Number(store.data && store.data.blockedTotal) || 0; // insgesamt, bleibt erhalten
    this.onCount = () => {};
    this.phish = null; this.onPhish = () => {}; // Phishing-Schutz (lib/phishing.js)
    this.focusCheck = null; this.onFocus = () => {}; // Fokus-Modus (lib/focus.js)
    parseList(fs.readFileSync(path.join(baseDir, 'blocklist.txt'), 'utf8'), this.base);
    // Eigene Ergänzungen: %APPDATA%/Sakura/eigene-filter.txt
    try { parseList(fs.readFileSync(path.join(userDir, 'eigene-filter.txt'), 'utf8'), this.base); } catch {}
    this.extendedFile = path.join(userDir, 'filter-erweitert.txt');
    this.build = null; // optional: (lists) => Promise<Uint8Array> – baut die Filterlisten außerhalb des Hauptprozesses
    try { parseList(fs.readFileSync(this.extendedFile, 'utf8'), this.extended); } catch {}
  }

  /** Lädt die große Liste (ca. 80.000 Domains) herunter; einmal pro Woche. */
  async refreshExtended(force = false) {
    if (!this.store.prefs().adblockExtended) return;
    try {
      const st = fs.statSync(this.extendedFile);
      if (!force && Date.now() - st.mtimeMs < 7 * 864e5 && this.extended.size) return;
    } catch {}
    const res = await fetch(EXTENDED_URL);
    if (!res.ok) throw new Error('Filterliste nicht erreichbar (' + res.status + ')');
    const text = await res.text();
    const set = new Set();
    parseList(text, set);
    this.extended = set;
    fs.writeFileSync(this.extendedFile, text);
  }

  /** Filterlisten laden: zuerst die gespeicherte Fassung, danach (wenn alt) neu bauen. fetchImpl = net.fetch */
  async loadEngine(fetchImpl, force = false) {
    const G = ghostery();
    const file = path.join(this.userDir, ENGINE_FILE);
    let fresh = false;
    if (!this.engine || force) {
      try {
        const st = fs.statSync(file);
        this.engine = G.ElectronBlocker.deserialize(new Uint8Array(fs.readFileSync(file)));
        try { this.popupEngine = G.ElectronBlocker.deserialize(new Uint8Array(fs.readFileSync(file + '.popups'))); } catch { this.popupEngine = null; }
        fresh = Date.now() - st.mtimeMs < ENGINE_MAX_AGE;
      } catch { /* noch keine oder veraltete Fassung */ }
    }
    if (fresh && !force) return this.engine;
    // Hauptlisten müssen klappen; Zusatzlisten dürfen fehlen (z. B. wenn ein Netz sie sperrt)
    const [main, extra, resources] = await Promise.all([
      G.fetchLists(fetchImpl, G.adsAndTrackingLists),
      Promise.all(EXTRA_LISTS.map(u => G.fetchLists(fetchImpl, [u]).then(x => x[0]).catch(() => ''))),
      G.fetchResources(fetchImpl).catch(() => undefined)
    ]);
    const config = { loadCosmeticFilters: true, enableMutationObserver: true, guessRequestTypeFromUrl: true };
    const text = [...main, ...extra].join('\n');
    const popupText = popupRules(text);
    let engine, popups;
    if (this.build) { // eigener Prozess (main.js), damit Sakura dabei nicht hängt
      try {
        const r = await this.build({ text, popupText, resources, config });
        engine = G.ElectronBlocker.deserialize(r.bin); popups = G.ElectronBlocker.deserialize(r.popupBin);
      } catch (e) { console.warn('Filterlisten im eigenen Prozess fehlgeschlagen:', e.message); }
    }
    if (!engine) {
      engine = G.ElectronBlocker.parse(text, config);
      if (resources !== undefined) engine.updateResources(resources, '' + resources.length);
      popups = G.ElectronBlocker.parse(popupText, { loadCosmeticFilters: false });
    }
    this.engine = engine; this.popupEngine = popups;
    try { fs.writeFileSync(file, Buffer.from(engine.serialize())); fs.writeFileSync(file + '.popups', Buffer.from(popups.serialize())); } catch {}
    return engine;
  }

  /** Seite auf der Ausnahmeliste? */
  allowed(pageUrl) {
    try { return (this.store.prefs().adblockAllow || []).includes(new URL(pageUrl).hostname.replace(/^www\./, '')); } catch { return false; }
  }

  /** Netzwerk-Regeln der Filterlisten: { cancel } oder { redirect } oder null */
  matchRequest(url, type, sourceUrl) {
    if (!this.engine) return null;
    try {
      const req = ghostery().Request.fromRawDetails({ url, type: type || 'other', sourceUrl: sourceUrl || '' });
      if (req.type === 'other') req.guessTypeOfRequest();
      const { match, redirect } = this.engine.match(req);
      if (redirect) return { redirect: redirect.dataUrl };
      return match ? { cancel: true } : null;
    } catch { return null; }
  }

  /** Werbe-Popup laut Filterlisten ($popup-Regeln)? */
  isPopupAd(url, opener) {
    try {
      const R = ghostery().Request;
      if (this.popupEngine && this.popupEngine.match(R.fromRawDetails({ url, type: 'other', sourceUrl: opener || '' })).match) return true;
      // Adressen, die die Listen ganz sperren (z. B. ||werbung.example^), sind auch als Fenster Werbung
      return !!(this.engine && this.engine.match(R.fromRawDetails({ url, type: 'other', sourceUrl: opener || '' })).match);
    } catch { return false; }
  }

  /** Ausblende-Regeln und Skript-Gegenmittel für eine Seite: { styles, scripts } */
  cosmetics(url, msg) {
    if (!this.engine || !this.store.prefs().adblock || this.allowed(url)) return null;
    const { parse } = require('tldts-experimental');
    const pr = parse(url);
    const first = msg === undefined;
    const r = this.engine.getCosmeticsFilters({
      url, hostname: pr.hostname || '', domain: pr.domain || '',
      classes: msg && msg.classes, hrefs: msg && msg.hrefs, ids: msg && msg.ids,
      getBaseRules: first, getInjectionRules: first, getExtendedRules: false, getRulesFromHostname: first, getRulesFromDOM: !first
    });
    return r && r.active !== false ? { styles: r.styles || '', scripts: r.scripts || [] } : null;
  }

  get size() { return this.base.size + (this.store.prefs().adblockExtended ? this.extended.size : 0); }

  isBlocked(host) {
    const ext = this.store.prefs().adblockExtended;
    let h = host.toLowerCase();
    while (h.includes('.')) {
      if (this.base.has(h) || (ext && this.extended.has(h))) return true;
      h = h.slice(h.indexOf('.') + 1);
    }
    return false;
  }

  attach(ses, getPageUrl) {
    ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (d, cb) => {
      const p = this.store.prefs();
      if (d.resourceType === 'mainFrame') {
        // Betrugsseiten: Laden abbrechen, Sakura zeigt dann die Warnseite
        if (this.phish && p.phishWarn !== false) {
          let h = '';
          try { h = new URL(d.url).hostname; } catch {}
          if (h && this.phish.isPhishing(h)) { this.onPhish(d.webContentsId, d.url); return cb({ cancel: true }); }
        }
        // Fokus-Modus: gesperrte Seiten während der Fokus-Zeit
        if (this.focusCheck) {
          let h = '';
          try { h = new URL(d.url).hostname; } catch {}
          if (h && this.focusCheck(h)) { this.onFocus(d.webContentsId, d.url); return cb({ cancel: true }); }
        }
        return cb({});
      }
      if (!p.adblock) return cb({});
      let host;
      try { host = new URL(d.url).hostname; } catch { return cb({}); }
      let verdict = this.isBlocked(host) ? { cancel: true } : null;
      // Filterlisten: Herkunft ist die Seite bzw. der Rahmen der Anfrage (z. B. ein eingebetteter Videoplayer)
      if (!verdict && this.engine && d.webContentsId) {
        const src = d.referrer || '';
        if (!/^sakura:/.test(src)) verdict = this.matchRequest(d.url, d.resourceType, src);
      }
      if (!verdict) return cb({});
      const page = getPageUrl(d.webContentsId);
      if (page && (this.allowed(page) || /^sakura:/.test(page))) return cb({});
      if (d.webContentsId) {
        this.counts.set(d.webContentsId, (this.counts.get(d.webContentsId) || 0) + 1);
        let hm = this.hosts.get(d.webContentsId);
        if (!hm) this.hosts.set(d.webContentsId, hm = new Map());
        if (hm.size < 500 || hm.has(host)) hm.set(host, (hm.get(host) || 0) + 1);
        this.onCount(d.webContentsId);
      }
      this.total++;
      if (this.store.data) this.store.data.blockedTotal = this.total;
      cb(verdict.redirect ? { redirectURL: verdict.redirect } : { cancel: true });
    });
  }

  reset(id) { this.counts.set(id, 0); this.hosts.delete(id); }
  forget(id) { this.counts.delete(id); this.hosts.delete(id); }
  /** Blockierte Domains einer Seite, häufigste zuerst */
  details(id, max = 12) {
    const hm = this.hosts.get(id);
    return hm ? [...hm].sort((a, b) => b[1] - a[1]).slice(0, max).map(([host, n]) => ({ host, n })) : [];
  }
  count(id) { return this.counts.get(id) || 0; }
}

module.exports = AdBlocker;
module.exports.popupRules = popupRules;
