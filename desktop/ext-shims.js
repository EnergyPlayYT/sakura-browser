// Ersatzteile für Chrome-Funktionen, die Electron Erweiterungen nicht anbietet (alarms, contextMenus, notifications,
// offscreen, idle, windows, webNavigation, identity, permissions, storage.sync/session, nativeMessaging …).
// Viele Erweiterungen (z. B. Passwortmanager) rufen diese beim Start auf und brechen sonst komplett ab.
// Wird von main.js für die Sitzung als Preload für Service Worker und Seiten eingetragen – wirkt nur in chrome-extension://.
let contextBridge = null;
try { ({ contextBridge } = require('electron')); } catch (e) { /* in Tests ohne Electron */ }

function shim() {
  const c = globalThis.chrome;
  if (!c || !c.runtime || !c.runtime.id || c.__sakuraShim) return;
  try { Object.defineProperty(c, '__sakuraShim', { value: true }); } catch (e) { return; }
  const ev = () => {
    const ls = new Set();
    return { addListener: f => { ls.add(f); }, removeListener: f => { ls.delete(f); }, hasListener: f => ls.has(f), hasListeners: () => ls.size > 0,
      _emit: (...a) => ls.forEach(f => { try { f(...a); } catch (x) { console.error(x); } }) };
  };
  // Rückgabe wie Chrome: mit Callback → Callback, sonst Promise
  const ret = (v, cb) => { if (typeof cb === 'function') { setTimeout(() => cb(v), 0); return undefined; } return Promise.resolve(v); };
  const def = (name, obj) => {
    const cur = c[name];
    if (!cur) {
      try { c[name] = obj; } catch (x) {}
      // Manche Namen hat Electron als leere Eigenschaft angelegt – dann still ignoriert, also fest setzen
      if (c[name] !== obj) { try { Object.defineProperty(c, name, { value: obj, configurable: true, writable: true, enumerable: true }); } catch (y) {} }
      if (c[name] !== obj) extra[name] = obj; // ganz gesperrt: kommt über den Stellvertreter unten
      return;
    }
    const missing = Object.keys(obj).filter(k => cur[k] === undefined);
    for (const k of missing) {
      try { cur[k] = obj[k]; } catch (x) {}
      if (cur[k] === undefined) { try { Object.defineProperty(cur, k, { value: obj[k], configurable: true, writable: true }); } catch (y) {} }
    }
    // Gesperrtes Objekt: Namensraum über einen Stellvertreter ergänzen
    if (missing.some(k => cur[k] === undefined)) extra[name] = view(cur, k => (cur[k] !== undefined ? cur[k] : obj[k]), k => k in cur || k in obj);
  };
  const extra = {};
  // Neuen Tab in Sakura öffnen: Electron kennt tabs.create nicht. Sakura liest diese Konsolen-Zeile und öffnet den Tab
  // (nur http(s) und Seiten dieser Erweiterung).
  const openTab = o => {
    let url = o && o.url ? String(o.url) : '';
    try { if (url && !/^[a-z-]+:/i.test(url)) url = c.runtime.getURL(url.replace(/^\//, '')); } catch (x) {}
    if (url) try { console.info('[Sakura:open] ' + JSON.stringify({ url, active: !o || o.active !== false })); } catch (x) {}
    return { id: Math.floor(Math.random() * 1e6) + 1000, index: 0, windowId: 1, url, pendingUrl: url, active: true, highlighted: true, pinned: false, incognito: false, status: 'loading', discarded: false, autoDiscardable: true, groupId: -1 };
  };
  // Stellvertreter über einem leeren Ziel: gesperrte (nicht änderbare) Eigenschaften des echten Objekts würden
  // bei einem direkten Proxy jede Ersatz-Antwort verbieten
  const view = (real, get, has) => new Proxy(Object.create(null), {
    get: (t, k) => get(k),
    has: (t, k) => has(k),
    ownKeys: () => { try { return Reflect.ownKeys(real); } catch (x) { return []; } },
    getOwnPropertyDescriptor: (t, k) => (has(k) ? { value: get(k), writable: true, enumerable: true, configurable: true } : undefined),
    set: (t, k, v) => { try { real[k] = v; } catch (x) {} return true; },
    getPrototypeOf: () => Object.prototype
  });
  const enumOf = keys => Object.fromEntries(keys.map(k => [k, k]));

  // ---- alarms: über Timer (laufen, solange der Hintergrund der Erweiterung lebt)
  const alarms = new Map(), onAlarm = ev();
  const info = a => ({ name: a.name, scheduledTime: a.scheduledTime, ...(a.periodInMinutes ? { periodInMinutes: a.periodInMinutes } : {}) });
  const clearOne = name => { const a = alarms.get(name); if (a) { clearTimeout(a.t); alarms.delete(name); return true; } return false; };
  def('alarms', {
    onAlarm,
    create(name, o, cb) {
      if (typeof name === 'object') { cb = o; o = name; name = ''; }
      name = name || ''; o = o || {};
      clearOne(name);
      const period = o.periodInMinutes ? Math.max(0.5, o.periodInMinutes) * 60000 : 0;
      const delay = o.when ? Math.max(0, o.when - Date.now()) : (o.delayInMinutes != null ? o.delayInMinutes * 60000 : period);
      const a = { name, scheduledTime: Date.now() + delay, periodInMinutes: o.periodInMinutes };
      const fire = () => { onAlarm._emit(info(a)); if (period) { a.scheduledTime = Date.now() + period; a.t = setTimeout(fire, period); } else alarms.delete(name); };
      a.t = setTimeout(fire, delay);
      alarms.set(name, a);
      return ret(undefined, cb);
    },
    get(name, cb) { if (typeof name === 'function') { cb = name; name = ''; } const a = alarms.get(name || ''); return ret(a ? info(a) : undefined, cb); },
    getAll(cb) { return ret([...alarms.values()].map(info), cb); },
    clear(name, cb) { if (typeof name === 'function') { cb = name; name = ''; } return ret(clearOne(name || ''), cb); },
    clearAll(cb) { const had = alarms.size > 0; [...alarms.keys()].forEach(clearOne); return ret(had, cb); }
  });

  // ---- contextMenus / menus: werden angenommen (Sakura zeigt sie nicht an)
  let menuId = 0;
  const menus = {
    onClicked: ev(), onShown: ev(), onHidden: ev(), ContextType: enumOf(['ALL', 'PAGE', 'FRAME', 'SELECTION', 'LINK', 'EDITABLE', 'IMAGE', 'VIDEO', 'AUDIO', 'ACTION']),
    create(p, cb) { const id = (p && p.id) || ++menuId; if (typeof cb === 'function') setTimeout(cb, 0); return id; },
    update(id, p, cb) { return ret(undefined, cb); }, remove(id, cb) { return ret(undefined, cb); }, removeAll(cb) { return ret(undefined, cb); }, refresh() {}
  };
  def('contextMenus', menus); def('menus', menus);

  // ---- notifications: als Webseiten-Benachrichtigung (läuft durch Sakuras Benachrichtigungs-Zentrale)
  let nId = 0;
  def('notifications', {
    onClicked: ev(), onClosed: ev(), onButtonClicked: ev(), onPermissionLevelChanged: ev(),
    TemplateType: enumOf(['BASIC', 'IMAGE', 'LIST', 'PROGRESS']),
    create(id, o, cb) {
      if (typeof id === 'object') { cb = o; o = id; id = 'n' + (++nId); }
      try {
        if (globalThis.registration && registration.showNotification) registration.showNotification(String(o.title || ''), { body: String(o.message || ''), icon: o.iconUrl, tag: String(id) });
        else if (typeof Notification === 'function') new Notification(String(o.title || ''), { body: String(o.message || ''), icon: o.iconUrl, tag: String(id) });
      } catch (x) {}
      return ret(id, cb);
    },
    update(id, o, cb) { return ret(true, cb); }, clear(id, cb) { return ret(true, cb); }, getAll(cb) { return ret({}, cb); }, getPermissionLevel(cb) { return ret('granted', cb); }
  });

  // ---- idle
  def('idle', { onStateChanged: ev(), queryState(s, cb) { return ret('active', cb); }, setDetectionInterval() {}, getAutoLockDelay(cb) { return ret(0, cb); }, IdleState: enumOf(['ACTIVE', 'IDLE', 'LOCKED']) });

  // ---- offscreen: Hintergrund-Dokument wird als vorhanden gemeldet (Erweiterungen fallen dann auf ihren Hauptteil zurück)
  def('offscreen', {
    Reason: new Proxy({}, { get: (t, k) => String(k) }),
    createDocument(p, cb) { return ret(undefined, cb); }, closeDocument(cb) { return ret(undefined, cb); }, hasDocument(cb) { return ret(false, cb); }
  });

  // ---- action / browserAction: Abzeichen, Symbol, Titel
  const badge = { text: '', color: [0, 0, 0, 0] };
  const action = {
    onClicked: ev(), onUserSettingsChanged: ev(),
    setBadgeText(d, cb) { badge.text = (d && d.text) || ''; return ret(undefined, cb); }, getBadgeText(d, cb) { return ret(badge.text, cb); },
    setBadgeBackgroundColor(d, cb) { return ret(undefined, cb); }, getBadgeBackgroundColor(d, cb) { return ret(badge.color, cb); },
    setBadgeTextColor(d, cb) { return ret(undefined, cb); }, getBadgeTextColor(d, cb) { return ret([255, 255, 255, 255], cb); },
    setIcon(d, cb) { return ret(undefined, cb); }, setTitle(d, cb) { return ret(undefined, cb); }, getTitle(d, cb) { return ret('', cb); },
    setPopup(d, cb) { return ret(undefined, cb); }, getPopup(d, cb) { return ret('', cb); }, enable(t, cb) { return ret(undefined, cb); }, disable(t, cb) { return ret(undefined, cb); },
    isEnabled(t, cb) { return ret(true, cb); }, openPopup(o, cb) { return ret(undefined, cb); }, getUserSettings(cb) { return ret({ isOnToolbar: true }, cb); }
  };
  def('action', action); def('browserAction', action);

  // ---- windows: ein Fenster
  const win = { id: 1, focused: true, top: 0, left: 0, width: 1280, height: 800, incognito: false, type: 'normal', state: 'normal', alwaysOnTop: false };
  def('windows', {
    WINDOW_ID_NONE: -1, WINDOW_ID_CURRENT: -2, onCreated: ev(), onRemoved: ev(), onFocusChanged: ev(), onBoundsChanged: ev(),
    get(id, o, cb) { if (typeof o === 'function') cb = o; return ret(win, cb); }, getCurrent(o, cb) { if (typeof o === 'function') cb = o; return ret(win, cb); },
    getLastFocused(o, cb) { if (typeof o === 'function') cb = o; return ret(win, cb); }, getAll(o, cb) { if (typeof o === 'function') cb = o; return ret([win], cb); },
    create(o, cb) {
      if (typeof o === 'function') { cb = o; o = {}; }
      const tabs = o && o.url ? [].concat(o.url).map(u => openTab({ url: u })) : [];
      return ret({ ...win, id: 2, type: (o && o.type) || 'normal', tabs }, cb);
    },
    update(id, o, cb) { return ret(win, cb); }, remove(id, cb) { return ret(undefined, cb); }
  });

  // ---- webNavigation: Ereignisse ohne Auslöser
  def('webNavigation', Object.fromEntries(['onBeforeNavigate', 'onCommitted', 'onDOMContentLoaded', 'onCompleted', 'onErrorOccurred', 'onCreatedNavigationTarget', 'onReferenceFragmentUpdated', 'onTabReplaced', 'onHistoryStateUpdated']
    .map(k => [k, ev()]).concat([['getFrame', (d, cb) => ret(null, cb)], ['getAllFrames', (d, cb) => ret([], cb)]])));

  // ---- identity: nur die Rückleit-Adresse; Google-Anmeldung über Chrome gibt es nicht
  def('identity', {
    onSignInChanged: ev(),
    getRedirectURL(p) { return `https://${c.runtime.id}.chromiumapp.org/${p || ''}`; },
    getProfileUserInfo(o, cb) { if (typeof o === 'function') cb = o; return ret({ email: '', id: '' }, cb); },
    launchWebAuthFlow(o, cb) { const e = new Error('Anmeldung über den Browser wird in Sakura nicht unterstützt.'); if (typeof cb === 'function') { setTimeout(() => cb(undefined), 0); return undefined; } return Promise.reject(e); },
    getAuthToken(o, cb) { if (typeof cb === 'function') { setTimeout(() => cb(undefined), 0); return undefined; } return Promise.reject(new Error('Nicht verfügbar')); },
    removeCachedAuthToken(o, cb) { return ret(undefined, cb); }, clearAllCachedAuthTokens(cb) { return ret(undefined, cb); }
  });

  // ---- permissions: alles, was im Manifest steht, gilt als erteilt
  def('permissions', {
    onAdded: ev(), onRemoved: ev(),
    contains(p, cb) { return ret(true, cb); }, request(p, cb) { return ret(true, cb); }, remove(p, cb) { return ret(false, cb); },
    getAll(cb) { let m = {}; try { m = c.runtime.getManifest(); } catch (x) {} return ret({ permissions: m.permissions || [], origins: m.host_permissions || [] }, cb); }
  });

  // ---- storage.sync / session / managed
  if (c.storage && c.storage.local) {
    const mem = new Map(), memEv = ev();
    const area = {
      get(keys, cb) {
        if (typeof keys === 'function') { cb = keys; keys = null; }
        const out = {};
        if (keys == null) mem.forEach((v, k) => { out[k] = v; });
        else if (typeof keys === 'string') { if (mem.has(keys)) out[keys] = mem.get(keys); }
        else if (Array.isArray(keys)) keys.forEach(k => { if (mem.has(k)) out[k] = mem.get(k); });
        else Object.keys(keys).forEach(k => { out[k] = mem.has(k) ? mem.get(k) : keys[k]; });
        return ret(JSON.parse(JSON.stringify(out)), cb);
      },
      set(items, cb) { const ch = {}; Object.keys(items || {}).forEach(k => { ch[k] = { oldValue: mem.get(k), newValue: items[k] }; mem.set(k, items[k]); }); memEv._emit(ch, 'session'); return ret(undefined, cb); },
      remove(keys, cb) { [].concat(keys).forEach(k => mem.delete(k)); return ret(undefined, cb); },
      clear(cb) { mem.clear(); return ret(undefined, cb); },
      getBytesInUse(k, cb) { if (typeof k === 'function') cb = k; return ret(0, cb); },
      setAccessLevel(o, cb) { return ret(undefined, cb); }, onChanged: memEv
    };
    if (!c.storage.session) try { c.storage.session = area; } catch (x) {}
    if (!c.storage.sync) try { c.storage.sync = c.storage.local; } catch (x) {}
    if (!c.storage.managed) try { c.storage.managed = { get: (k, cb) => ret({}, typeof k === 'function' ? k : cb), onChanged: ev() }; } catch (x) {}
  }

  // ---- nativeMessaging: keine Verbindung zu Programmen auf dem PC
  if (c.runtime) {
    if (!c.runtime.connectNative) try {
      c.runtime.connectNative = () => { const p = { name: 'native', onMessage: ev(), onDisconnect: ev(), postMessage() {}, disconnect() {} }; setTimeout(() => p.onDisconnect._emit(p), 0); return p; };
    } catch (x) {}
    if (!c.runtime.sendNativeMessage) try { c.runtime.sendNativeMessage = (app, msg, cb) => { if (typeof cb === 'function') { setTimeout(() => cb(undefined), 0); return undefined; } return Promise.reject(new Error('Kein Programm verbunden')); }; } catch (x) {}
    if (!c.runtime.getPlatformInfo) try { c.runtime.getPlatformInfo = cb => ret({ os: 'win', arch: 'x86-64', nacl_arch: 'x86-64' }, cb); } catch (x) {}
  }

  // ---- kleinere: downloads, tabGroups, sidePanel, declarativeNetRequest, cookies
  def('downloads', { onChanged: ev(), onCreated: ev(), onErased: ev(), download(o, cb) { try { if (c.tabs && c.tabs.create) c.tabs.create({ url: o.url }); } catch (x) {} return ret(0, cb); }, search(q, cb) { return ret([], cb); }, setUiOptions(o, cb) { return ret(undefined, cb); } });
  def('tabGroups', { TAB_GROUP_ID_NONE: -1, onCreated: ev(), onUpdated: ev(), onRemoved: ev(), onMoved: ev(), get(id, cb) { return ret(null, cb); }, query(q, cb) { return ret([], cb); }, update(id, p, cb) { return ret(null, cb); } });
  def('sidePanel', { setOptions(o, cb) { return ret(undefined, cb); }, getOptions(o, cb) { return ret({}, cb); }, setPanelBehavior(o, cb) { return ret(undefined, cb); }, getPanelBehavior(cb) { return ret({}, cb); }, open(o, cb) { return ret(undefined, cb); } });
  def('declarativeNetRequest', {
    MAX_NUMBER_OF_DYNAMIC_RULES: 30000, MAX_NUMBER_OF_SESSION_RULES: 5000, onRuleMatchedDebug: ev(),
    updateDynamicRules(o, cb) { return ret(undefined, cb); }, getDynamicRules(o, cb) { if (typeof o === 'function') cb = o; return ret([], cb); },
    updateSessionRules(o, cb) { return ret(undefined, cb); }, getSessionRules(o, cb) { if (typeof o === 'function') cb = o; return ret([], cb); },
    updateEnabledRulesets(o, cb) { return ret(undefined, cb); }, getEnabledRulesets(cb) { return ret([], cb); }, getMatchedRules(o, cb) { if (typeof o === 'function') cb = o; return ret({ rulesMatchedInfo: [] }, cb); },
    isRegexSupported(o, cb) { return ret({ isSupported: true }, cb); }, setExtensionActionOptions(o, cb) { return ret(undefined, cb); }
  });
  // ---- tabs: Ereignisse, die Electron nicht hat (werden nie ausgelöst, Anmelden geht aber)
  if (c.tabs) def('tabs', Object.fromEntries(['onCreated', 'onUpdated', 'onRemoved', 'onActivated', 'onReplaced', 'onMoved', 'onAttached', 'onDetached', 'onHighlighted', 'onZoomChange']
    .map(k => [k, ev()]).concat([['TAB_ID_NONE', -1], ['getCurrent', cb => ret(undefined, cb)], ['create', (o, cb) => ret(openTab(o), cb)], ['duplicate', (id, cb) => ret(undefined, cb)], ['highlight', (o, cb) => ret(win, cb)], ['discard', (id, cb) => ret(undefined, cb)],
      ['getZoom', (id, cb) => ret(1, typeof id === 'function' ? id : cb)], ['detectLanguage', (id, cb) => ret('de', typeof id === 'function' ? id : cb)]])));
  // ---- extension: getViews (andere offene Fenster der Erweiterung), Hintergrundseite
  def('extension', {
    ViewType: enumOf(['TAB', 'POPUP']),
    getViews() { return typeof window !== 'undefined' ? [window] : []; },
    getBackgroundPage() { return null; },
    getURL(p) { return c.runtime.getURL(p); },
    isAllowedIncognitoAccess(cb) { return ret(false, cb); }, isAllowedFileSchemeAccess(cb) { return ret(false, cb); },
    setUpdateUrlData() {}, inIncognitoContext: false, onRequest: ev(), onRequestExternal: ev()
  });
  if (c.runtime && !c.runtime.openOptionsPage) try {
    c.runtime.openOptionsPage = cb => { let m = {}; try { m = c.runtime.getManifest(); } catch (x) {} const pg = (m.options_ui && m.options_ui.page) || m.options_page; if (pg) openTab({ url: pg }); return ret(undefined, cb); };
  } catch (x) {}
  if (c.runtime && !c.runtime.getBackgroundPage) try { c.runtime.getBackgroundPage = cb => ret(null, cb); } catch (x) {}
  // ---- management, bookmarks, history, sessions, topSites: leer, aber vorhanden
  def('management', { onInstalled: ev(), onUninstalled: ev(), onEnabled: ev(), onDisabled: ev(),
    getSelf(cb) { let m = {}; try { m = c.runtime.getManifest(); } catch (x) {} return ret({ id: c.runtime.id, name: m.name, version: m.version, enabled: true, installType: 'normal', type: 'extension' }, cb); },
    getAll(cb) { return ret([], cb); }, get(id, cb) { return ret(null, cb); }, setEnabled(id, on, cb) { return ret(undefined, cb); } });
  def('bookmarks', Object.fromEntries(['onCreated', 'onRemoved', 'onChanged', 'onMoved', 'onChildrenReordered', 'onImportBegan', 'onImportEnded'].map(k => [k, ev()])
    .concat(['get', 'getChildren', 'getRecent', 'getTree', 'getSubTree', 'search'].map(k => [k, (a, cb) => ret([], typeof a === 'function' ? a : cb)]))
    .concat(['create', 'move', 'update', 'remove', 'removeTree'].map(k => [k, (...a) => ret(undefined, a.find(x => typeof x === 'function'))]))));
  def('history', { onVisited: ev(), onVisitRemoved: ev(), search(q, cb) { return ret([], cb); }, getVisits(d, cb) { return ret([], cb); },
    addUrl(d, cb) { return ret(undefined, cb); }, deleteUrl(d, cb) { return ret(undefined, cb); }, deleteRange(d, cb) { return ret(undefined, cb); }, deleteAll(cb) { return ret(undefined, cb); } });
  def('sessions', { onChanged: ev(), MAX_SESSION_RESULTS: 25, getRecentlyClosed(f, cb) { return ret([], typeof f === 'function' ? f : cb); }, getDevices(f, cb) { return ret([], typeof f === 'function' ? f : cb); }, restore(id, cb) { return ret(null, typeof id === 'function' ? id : cb); } });
  def('topSites', { get(cb) { return ret([], cb); } });
  // ---- privacy: Browser-Einstellungen (z. B. „Passwörter speichern“) – Passwortmanager schalten das ab
  const setting = v => { let val = v; const onChange = ev(); return { onChange,
    get(d, cb) { return ret({ value: val, levelOfControl: 'controllable_by_this_extension' }, cb); },
    set(d, cb) { if (d && 'value' in d) { val = d.value; onChange._emit({ value: val, levelOfControl: 'controlled_by_this_extension' }); } return ret(undefined, cb); },
    clear(d, cb) { val = v; return ret(undefined, cb); } }; };
  def('privacy', {
    services: { passwordSavingEnabled: setting(true), autofillEnabled: setting(true), autofillAddressEnabled: setting(true), autofillCreditCardEnabled: setting(true),
      alternateErrorPagesEnabled: setting(false), safeBrowsingEnabled: setting(true), searchSuggestEnabled: setting(true), spellingServiceEnabled: setting(false), translationServiceEnabled: setting(false) },
    network: { networkPredictionEnabled: setting(true), webRTCIPHandlingPolicy: setting('default') },
    websites: { thirdPartyCookiesAllowed: setting(true), hyperlinkAuditingEnabled: setting(false), referrersEnabled: setting(true), doNotTrackEnabled: setting(false), protectedContentEnabled: setting(true) }
  });
  def('cookies', { onChanged: ev(), get(d, cb) { return ret(null, cb); }, getAll(d, cb) { return ret([], cb); }, set(d, cb) { return ret(null, cb); }, remove(d, cb) { return ret(null, cb); }, getAllCookieStores(cb) { return ret([{ id: '0', tabIds: [] }], cb); } });

  // Fenster der Erweiterung schließt sich selbst (z. B. gleich nach „Anmeldung im Tab öffnen“): kurz warten,
  // damit Sakura den Tab-Wunsch noch bekommt
  try {
    if (typeof window !== 'undefined' && typeof window.close === 'function') {
      const close = window.close.bind(window); let closing = false;
      window.close = () => { if (closing) return; closing = true; try { console.warn('[Sakura] Fenster schließt sich selbst'); } catch (x) {} setTimeout(close, 400); };
    }
  } catch (x) {}
  try { console.warn('[Sakura] Ersatzteile für Chrome-Funktionen aktiv (' + (typeof window !== 'undefined' ? 'Fenster' : 'Hintergrund') + ')'); } catch (x) {}
  // Sicherheitsnetz: chrome durch einen Stellvertreter ersetzen. Fehlt ein Ereignis (on…) in einem Namensraum oder ein ganzer
  // Namensraum, bekommt die Erweiterung einen harmlosen Ersatz statt abzustürzen – und das Fehlerprotokoll nennt ihn.
  const said = new Set(), warn = n => { if (!said.has(n)) { said.add(n); try { console.warn('[Sakura] nachgebildet: chrome.' + n); } catch (x) {} } };
  const evs = {}, nss = {};
  const isEvent = p => typeof p === 'string' && /^on[A-Z]/.test(p);
  const wrapNs = (name, ns) => view(ns, p => {
    const v = ns[p];
    if (v !== undefined) return typeof v === 'function' ? v.bind(ns) : v; // eigene Funktionen am echten Objekt aufrufen
    if (isEvent(p)) { const k = name + '.' + p; if (!evs[k]) { evs[k] = ev(); warn(k); } return evs[k]; }
    return v;
  }, p => p in ns || isEvent(p)); // Hilfsbibliotheken (z. B. webextension-polyfill) fragen erst „gibt es das?“
  const stubNs = name => new Proxy({}, {
    has: (t, p) => typeof p === 'string' && p !== 'then',
    get(t, p) {
      if (typeof p !== 'string' || p === 'then' || p === 'toJSON') return undefined;
      if (isEvent(p)) return evs[name + '.' + p] || (evs[name + '.' + p] = ev());
      if (/^[A-Z][A-Z0-9_]*$/.test(p)) return undefined; // Konstanten
      return (...a) => ret(undefined, a.find(x => typeof x === 'function'));
    }
  });
  const root = view(c, k => {
    if (typeof k !== 'string') return c[k];
    if (nss[k]) return nss[k];
    const v = k in extra ? extra[k] : c[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) return (nss[k] = wrapNs(k, v));
    if (v !== undefined) return v;
    if (/^[a-z][a-zA-Z0-9]+$/.test(k) && k !== 'then' && k !== 'toJSON' && !k.startsWith('__')) { warn(k); return (nss[k] = stubNs(k)); }
    return v;
  }, k => k in extra || k in c || (typeof k === 'string' && /^[a-z][a-zA-Z0-9]+$/.test(k) && k !== 'then'));
  // Absturz im Hintergrund: genaue Stelle (Zeile:Spalte) ins Protokoll, damit Sakura den Code dort nachschlagen kann
  try {
    if (typeof window === 'undefined' && typeof self !== 'undefined' && self.addEventListener) {
      self.addEventListener('error', e => { try { console.warn('[Sakura] Fehlerstelle: ' + String(e.error && e.error.stack || e.message).split('\n').slice(0, 4).join(' | ')); } catch (x) {} });
      self.addEventListener('unhandledrejection', e => { try { console.warn('[Sakura] Fehlerstelle (Promise): ' + String(e.reason && e.reason.stack || e.reason).split('\n').slice(0, 4).join(' | ')); } catch (x) {} });
    }
  } catch (x) {}
  try { Object.defineProperty(globalThis, 'chrome', { value: root, configurable: true, writable: true }); } catch (x) { try { globalThis.chrome = root; } catch (y) {} }
  // Neuere Chromium-Versionen bieten dieselben Funktionen auch als „browser“ an – viele Erweiterungen (z. B. NordPass)
  // nehmen bevorzugt diesen Namen. Ohne das gingen die Ersatzteile an ihnen vorbei.
  if (globalThis.browser && globalThis.browser !== root) {
    try { Object.defineProperty(globalThis, 'browser', { value: root, configurable: true, writable: true }); } catch (x) { try { globalThis.browser = root; } catch (y) {} }
  }
}

// In Erweiterungs-Seiten (Fenster, Einstellungen): als Preload; shim() prüft selbst, ob es eine Erweiterung ist (chrome.runtime.id).
// Im Hintergrund (Service Worker) startet Electron keine Preloads – dort legt lib/extensions.js die Ersatzteile als Datei dazu.
try {
  if (contextBridge && typeof contextBridge.executeInMainWorld === 'function' && typeof process !== 'undefined' && process.type === 'renderer') contextBridge.executeInMainWorld({ func: shim });
} catch (e) { /* ältere Electron-Version: ohne Ersatzteile */ }
if (typeof module !== 'undefined' && module.exports) module.exports = { shim };
