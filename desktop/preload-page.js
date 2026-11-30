// Nur die eigenen sakura://-Seiten bekommen Zugriff auf den Browser
const { contextBridge, ipcRenderer } = require('electron');

if (location.protocol === 'sakura:') {
  contextBridge.exposeInMainWorld('sakura', {
    call: (cmd, arg) => ipcRenderer.invoke('page', cmd, arg === undefined ? null : arg),
    lang: ipcRenderer.sendSync('sakura-lang'),
    onTheme: fn => ipcRenderer.on('sakura-theme', () => fn()) // Design wurde geändert
  });
}

// YouTube: Sponsor-Abschnitte (SponsorBlock) holt der Hauptprozess – nur die Abfrage, sonst nichts
if (/(^|\.)youtube\.com$/.test(location.hostname) && location.protocol === 'https:') {
  contextBridge.exposeInMainWorld('sakuraYT', {
    segments: id => ipcRenderer.invoke('yt-segments', String(id || '').slice(0, 20))
  });
}

// Steam-Shop: Spielinfos holt der Hauptprozess
if (location.hostname === 'store.steampowered.com' && location.protocol === 'https:') {
  contextBridge.exposeInMainWorld('sakuraSteam', { info: appid => ipcRenderer.invoke('steam-info', String(appid || '').slice(0, 12)) });
}

// Twitch: Emote-Listen (7TV/BTTV/FFZ) holt der Hauptprozess
if (/(^|\.)twitch\.tv$/.test(location.hostname) && location.protocol === 'https:') {
  contextBridge.exposeInMainWorld('sakuraTwitch', {
    emotes: login => ipcRenderer.invoke('twitch-emotes', String(login || '').slice(0, 30))
  });
}

// Lesemodus: geänderte Schriftgröße/Farben an Sakura melden
if (/^https?:$/.test(location.protocol)) {
  document.addEventListener('sakura-reader-prefs', e => { if (typeof e.detail === 'string' && e.detail.length < 200) ipcRenderer.send('reader-prefs', e.detail); });
}

// Videos: Sakura merkt sich, wo du warst – die Seite kann nur ihre eigene Stelle lesen und schreiben
if (/^https?:$/.test(location.protocol)) {
  contextBridge.exposeInMainWorld('sakuraVideo', {
    get: () => ipcRenderer.invoke('video-pos', 'get'),
    set: (t, d) => ipcRenderer.invoke('video-pos', 'set', { t: t == null ? null : Number(t), d: Number(d) || 0 })
  });
}

// Popup-Blocker: Sakura erfährt, ob du auf einen Link/Knopf geklickt hast oder auf eine leere Fläche
// (Klickfallen öffnen Werbefenster bei Klicks irgendwohin auf die Seite)
if (/^https?:$/.test(location.protocol)) {
  const INTERACTIVE = 'a[href], button, input, select, textarea, label, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [contenteditable=""], [contenteditable="true"]';
  const report = e => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    const a = e.target.closest('a[href]');
    ipcRenderer.send('click-intent', { href: a ? a.href : null, interactive: !!e.target.closest(INTERACTIVE) });
  };
  window.addEventListener('mousedown', report, true);
  window.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') report(e); }, true);
}

// Link-Vorschau: Link lange gedrückt halten (ohne zu ziehen) → Sakura zeigt die Seite in einem schwebenden Fenster
if (/^https?:$/.test(location.protocol) && window.top === window) {
  let lp = null, swallow = false;
  const cancel = () => { if (lp) { clearTimeout(lp.t); lp = null; } };
  window.addEventListener('mousedown', e => {
    if (!e.isTrusted || e.button !== 0 || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey || !(e.target instanceof Element)) return;
    const a = e.target.closest('a[href]');
    if (!a || !/^https?:/i.test(a.href)) return;
    cancel();
    lp = { x: e.clientX, y: e.clientY, t: setTimeout(() => { lp = null; swallow = true; ipcRenderer.send('link-preview', a.href); }, 600) };
  }, true);
  window.addEventListener('mousemove', e => { if (lp && Math.hypot(e.clientX - lp.x, e.clientY - lp.y) > 6) cancel(); }, true);
  window.addEventListener('mouseup', cancel, true);
  window.addEventListener('dragstart', cancel, true);
  // der Klick nach dem langen Drücken soll den Link nicht zusätzlich öffnen
  window.addEventListener('click', e => { if (swallow) { swallow = false; e.preventDefault(); e.stopImmediatePropagation(); } }, true);
}

// Passwortmanager: Anmeldungen erkennen und beim Klick ins Anmeldefeld gespeicherte Konten anbieten.
// Passwörter kommen nur nach einem Klick des Nutzers auf ein Konto auf die Seite – nie automatisch beim Laden.
if (/^https?:$/.test(location.protocol)) {
  const isPw = el => el instanceof HTMLInputElement && el.type === 'password';
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const USER_HINT = /user|mail|login|konto|account|benutzer|name|phone|tel/i;
  function userField(pw) {
    const scope = (pw && pw.form) || document;
    const inputs = [...scope.querySelectorAll('input')].filter(i => ['text', 'email', 'tel', ''].includes(i.type) && visible(i) && !i.readOnly);
    const auto = inputs.find(i => /username|email/.test(i.autocomplete || ''));
    if (auto) return auto;
    const before = pw ? inputs.filter(i => i.compareDocumentPosition(pw) & Node.DOCUMENT_POSITION_FOLLOWING) : inputs;
    return before.reverse().find(i => USER_HINT.test(i.name + ' ' + i.id + ' ' + (i.placeholder || ''))) || before[0] || null;
  }
  const pwFields = () => [...document.querySelectorAll('input[type="password"]')].filter(visible);

  // ---------- Anmeldung erkannt → Sakura fragt „Passwort speichern?“
  let lastSent = '';
  function capture(from) {
    const pw = (isPw(from) && from.value ? from : null) || pwFields().find(p => p.value && (!from || !from.form || p.form === from.form));
    if (!pw || !pw.value) return;
    const pws = pwFields().filter(p => p.value);
    if (pws.length >= 3) return; // Passwort ändern: alt/neu/neu – nicht speichern
    const user = userField(pw);
    const key = (user ? user.value : '') + '\n' + pw.value;
    if (key === lastSent) return;
    lastSent = key;
    setTimeout(() => { if (lastSent === key) lastSent = ''; }, 5000);
    ipcRenderer.send('pw-submit', { username: user ? user.value.slice(0, 300) : '', password: pw.value.slice(0, 1000) });
  }
  window.addEventListener('submit', e => { if (e.isTrusted && e.target.querySelector && e.target.querySelector('input[type="password"]')) capture(e.target.querySelector('input[type="password"]')); }, true);
  window.addEventListener('click', e => {
    if (!e.isTrusted || !(e.target instanceof Element)) return;
    const b = e.target.closest('button, input[type="submit"], [role="button"]');
    if (b && pwFields().some(p => p.value)) capture(b.form ? b : null);
  }, true);
  window.addEventListener('keydown', e => { if (e.isTrusted && e.key === 'Enter' && isPw(e.target)) capture(e.target); }, true);

  // ---------- Auswahl gespeicherter Konten unter dem Anmeldefeld
  let box = null;
  const closeBox = () => { if (box) { box.remove(); box = null; } };
  function setValue(el, v) {
    if (!el) return;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    el.focus();
    set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // ---------- Passwort-Generator: bei Registrierung / neuem Passwort ein starkes vorschlagen
  const NEW_HINT = /new|neu|regist|signup|sign-up|sign_up|create|erstell|confirm|bestät|wiederhol|repeat/i;
  function isNewPw(f) {
    if (!isPw(f)) return false;
    if (/new-password/.test(f.autocomplete || '')) return true;
    if (/current-password/.test(f.autocomplete || '')) return false;
    if (NEW_HINT.test(f.name + ' ' + f.id + ' ' + (f.placeholder || '') + ' ' + (f.getAttribute('aria-label') || ''))) return true;
    const scope = f.form || document;
    if ([...scope.querySelectorAll('input[type="password"]')].filter(visible).length === 2) return true; // Passwort + Wiederholung
    return /regist|signup|sign-up|join|create|konto-erstellen|anmelden\/neu/i.test(location.pathname);
  }
  function strongPassword(len = 18) {
    const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnopqrstuvwxyz', '23456789', '-_.!?#+*'];
    const all = sets.join('');
    const rnd = n => { const a = new Uint32Array(1); let x; do { crypto.getRandomValues(a); x = a[0]; } while (x >= Math.floor(4294967296 / n) * n); return x % n; };
    const out = sets.map(s => s[rnd(s.length)]); // jede Zeichenart mindestens einmal
    while (out.length < len) out.push(all[rnd(all.length)]);
    for (let i = out.length - 1; i > 0; i--) { const j = rnd(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
    return out.join('');
  }

  async function offer(field) {
    const pw = isPw(field) ? field : pwFields().find(p => !p.form || p.form === field.form);
    if (!pw || (!isPw(field) && userField(pw) !== field)) return;
    const gen = isNewPw(field) && !field.value && await ipcRenderer.invoke('pw-gen-ok') ? strongPassword() : null;
    const list = gen ? [] : await ipcRenderer.invoke('pw-accounts');
    if ((!list || !list.length) && !gen) return;
    if (document.activeElement !== field) return;
    closeBox();
    const host = document.createElement('div');
    const r = field.getBoundingClientRect();
    host.style.cssText = `position:fixed;left:${Math.round(r.left)}px;top:${Math.round(r.bottom + 4)}px;z-index:2147483647;`;
    const sr = host.attachShadow({ mode: 'closed' });
    // Ohne innerHTML gebaut: Seiten mit „Trusted Types“ (Google, YouTube …) verbieten das
    const st = document.createElement('style');
    st.textContent = `.b{min-width:${Math.max(220, Math.round(r.width))}px;max-width:360px;background:#2C2950;color:#EEE7E2;border-radius:10px;padding:6px;
        box-shadow:0 0 0 1px rgba(238,231,226,.1),0 12px 30px rgba(4,2,12,.5);font:13px "Segoe UI",Roboto,sans-serif}
      .h{padding:4px 8px 6px;color:#A59EB8;font-size:11.5px} button{all:unset;display:block;box-sizing:border-box;width:100%;padding:8px 10px;border-radius:7px;cursor:pointer;
        white-space:nowrap;overflow:hidden;text-overflow:ellipsis} button:hover,button:focus{background:rgba(242,179,197,.16)}`;
    const b = document.createElement('div'); b.className = 'b';
    const head = document.createElement('div'); head.className = 'h'; head.textContent = gen ? 'Starkes Passwort von Sakura' : 'Gespeichert in Sakura';
    b.appendChild(head);
    sr.append(st, b);
    if (gen) {
      const btn = document.createElement('button');
      btn.textContent = 'Vorschlag verwenden: ';
      const code = document.createElement('b');
      code.textContent = gen;
      code.style.cssText = 'font:600 13px Consolas,"Cascadia Mono",monospace;color:#F2B3C5';
      btn.appendChild(code);
      btn.addEventListener('mousedown', e => {
        e.preventDefault();
        if (!e.isTrusted) return;
        closeBox();
        // in alle leeren Felder für das neue Passwort (auch „wiederholen“)
        const scope = field.form || document;
        for (const f of [...scope.querySelectorAll('input[type="password"]')].filter(visible)) if (f === field || (!f.value && isNewPw(f))) setValue(f, gen);
        field.focus();
      });
      b.appendChild(btn);
      const hint = document.createElement('div');
      hint.className = 'h';
      hint.textContent = 'Sakura bietet nach dem Absenden an, es zu speichern.';
      b.appendChild(hint);
    }
    for (const a of list) {
      const btn = document.createElement('button');
      btn.textContent = a.username || '(ohne Benutzername)';
      btn.addEventListener('mousedown', async e => {
        e.preventDefault();
        if (!e.isTrusted) return;
        const d = await ipcRenderer.invoke('pw-fill', a.id);
        closeBox();
        if (!d) return;
        setValue(userField(pw), d.username);
        setValue(pw, d.password);
      });
      b.appendChild(btn);
    }
    box = host;
    document.documentElement.appendChild(host);
  }
  // ---------- Zwei-Faktor-Code: in Code-Felder den aktuellen Code aus Sakura einfügen (nur nach Klick)
  const OTP_HINT = /one-time|otp|totp|2fa|mfa|two.?factor|verif|security.?code|auth.*code|einmal|bestätigungs|sicherheitscode|^code$|pin.?code/i;
  const isOtp = el => el instanceof HTMLInputElement && !isPw(el) && ['text', 'tel', 'number', ''].includes(el.type) && visible(el) && !el.readOnly &&
    (/one-time-code/.test(el.autocomplete || '') || (OTP_HINT.test([el.name, el.id, el.placeholder, el.getAttribute('aria-label')].join(' ')) && (el.maxLength < 0 || el.maxLength <= 10)) || (el.maxLength === 1 && el.inputMode === 'numeric'));
  function fillOtp(field, code) {
    // Einzelne Kästchen (ein Feld pro Ziffer): der Reihe nach füllen
    if (field.maxLength === 1) {
      const scope = field.form || field.parentElement.parentElement || document;
      const boxes = [...scope.querySelectorAll('input')].filter(i => i.maxLength === 1 && visible(i));
      const start = Math.max(0, boxes.indexOf(field));
      [...code].forEach((d, i) => { if (boxes[start + i]) setValue(boxes[start + i], d); });
      return;
    }
    setValue(field, code);
  }
  async function offerOtp(field) {
    const list = await ipcRenderer.invoke('otp-accounts');
    if (!list || !list.length || document.activeElement !== field) return;
    closeBox();
    const host = document.createElement('div');
    const r = field.getBoundingClientRect();
    host.style.cssText = `position:fixed;left:${Math.round(r.left)}px;top:${Math.round(r.bottom + 4)}px;z-index:2147483647;`;
    const sr = host.attachShadow({ mode: 'closed' });
    const st = document.createElement('style');
    st.textContent = `.b{min-width:220px;max-width:360px;background:#2C2950;color:#EEE7E2;border-radius:10px;padding:6px;box-shadow:0 0 0 1px rgba(238,231,226,.1),0 12px 30px rgba(4,2,12,.5);font:13px "Segoe UI",Roboto,sans-serif}
      .h{padding:4px 8px 6px;color:#A59EB8;font-size:11.5px} button{all:unset;display:block;box-sizing:border-box;width:100%;padding:8px 10px;border-radius:7px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      button:hover,button:focus{background:rgba(242,179,197,.16)}`;
    const b = document.createElement('div'); b.className = 'b';
    const head = document.createElement('div'); head.className = 'h'; head.textContent = 'Zwei-Faktor-Code von Sakura';
    b.appendChild(head);
    for (const a of list) {
      const btn = document.createElement('button');
      btn.textContent = 'Code einfügen' + (a.username ? ' – ' + a.username : '');
      btn.addEventListener('mousedown', async e => {
        e.preventDefault();
        if (!e.isTrusted) return;
        const code = await ipcRenderer.invoke('otp-fill', a.id);
        closeBox();
        if (code) fillOtp(field, code);
      });
      b.appendChild(btn);
    }
    sr.append(st, b);
    box = host;
    document.documentElement.appendChild(host);
  }

  window.addEventListener('focusin', e => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || !e.isTrusted) return;
    if (isOtp(t)) { offerOtp(t); return; }
    if (isPw(t) || pwFields().length) offer(t); else closeBox();
  }, true);
  window.addEventListener('focusout', () => setTimeout(() => { if (box && !box.matches(':focus-within')) closeBox(); }, 150), true);
  window.addEventListener('scroll', closeBox, true);
}

// Passkeys mit Windows Hello: Electron bietet unter Windows kein „Dieses Gerät“ an. Sakura leitet
// navigator.credentials.create()/get() deshalb an den Hauptprozess, der Windows Hello direkt aufruft.
// Die Seite liefert nur ihre Wünsche; Herkunft und clientDataJSON setzt der Hauptprozess selbst.
if (process.platform === 'win32' && window.top === window && /^https?:$/.test(location.protocol)) {
  try {
    contextBridge.executeInMainWorld({ args: [(kind, o) => ipcRenderer.invoke('webauthn', kind, o === undefined ? null : o)], func: call => {
      const C = navigator.credentials, PKC = window.PublicKeyCredential;
      if (!C || !PKC || C.__sakura) return;
      const origCreate = C.create.bind(C), origGet = C.get.bind(C);
      const origUvpa = PKC.isUserVerifyingPlatformAuthenticatorAvailable && PKC.isUserVerifyingPlatformAuthenticatorAvailable.bind(PKC);
      const origCaps = PKC.getClientCapabilities && PKC.getClientCapabilities.bind(PKC);
      const FALLBACK = {};
      const bytes = v => {
        if (v instanceof ArrayBuffer) return new Uint8Array(v);
        if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
        throw new TypeError('BufferSource erwartet');
      };
      const enc = v => { const u = bytes(v); let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
      const dec = s => { const bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/')); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u.buffer; };
      const creds = l => (l == null ? undefined : Array.from(l, c => ({ type: c.type, id: enc(c.id), transports: c.transports ? Array.from(c.transports) : undefined })));
      const prfVals = v => (v ? { first: enc(v.first), second: v.second != null ? enc(v.second) : undefined } : undefined);
      const extIn = e => {
        if (!e) return undefined;
        const o = {};
        if (e.credProps) o.credProps = true;
        if (e.prf) {
          o.prf = {};
          if (e.prf.eval) o.prf.eval = prfVals(e.prf.eval);
          if (e.prf.evalByCredential) { o.prf.evalByCredential = {}; for (const k of Object.keys(e.prf.evalByCredential)) o.prf.evalByCredential[k] = prfVals(e.prf.evalByCredential[k]); }
        }
        return o;
      };
      const createJSON = p => ({
        rp: p.rp && { id: p.rp.id, name: p.rp.name }, user: p.user && { id: enc(p.user.id), name: p.user.name, displayName: p.user.displayName },
        challenge: enc(p.challenge), pubKeyCredParams: p.pubKeyCredParams && Array.from(p.pubKeyCredParams, x => ({ type: x.type, alg: x.alg })),
        timeout: p.timeout, excludeCredentials: creds(p.excludeCredentials), attestation: p.attestation,
        authenticatorSelection: p.authenticatorSelection && { authenticatorAttachment: p.authenticatorSelection.authenticatorAttachment, residentKey: p.authenticatorSelection.residentKey, requireResidentKey: p.authenticatorSelection.requireResidentKey, userVerification: p.authenticatorSelection.userVerification },
        extensions: extIn(p.extensions)
      });
      const getJSON = p => ({ challenge: enc(p.challenge), timeout: p.timeout, rpId: p.rpId, allowCredentials: creds(p.allowCredentials), userVerification: p.userVerification, extensions: extIn(p.extensions) });
      const def = (o, props) => { for (const k of Object.keys(props)) Object.defineProperty(o, k, { value: props[k], enumerable: typeof props[k] !== 'function', configurable: true }); return o; };
      const extOut = x => {
        const o = {};
        if (x.credProps) o.credProps = { ...x.credProps };
        if (x.prf) { o.prf = {}; if ('enabled' in x.prf) o.prf.enabled = x.prf.enabled; if (x.prf.results) { o.prf.results = { first: dec(x.prf.results.first) }; if (x.prf.results.second) o.prf.results.second = dec(x.prf.results.second); } }
        return o;
      };
      const build = (r, kind) => {
        const R = r.response;
        const resp = Object.create((kind === 'create' ? window.AuthenticatorAttestationResponse : window.AuthenticatorAssertionResponse).prototype);
        let json;
        if (kind === 'create') {
          const ad = dec(R.authenticatorData), pk = R.publicKey ? dec(R.publicKey) : null;
          def(resp, {
            clientDataJSON: dec(R.clientDataJSON), attestationObject: dec(R.attestationObject),
            getTransports: () => R.transports.slice(), getAuthenticatorData: () => ad.slice(0),
            getPublicKey: () => (pk ? pk.slice(0) : null), getPublicKeyAlgorithm: () => R.publicKeyAlgorithm
          });
          json = { clientDataJSON: R.clientDataJSON, attestationObject: R.attestationObject, authenticatorData: R.authenticatorData, transports: R.transports.slice(), publicKeyAlgorithm: R.publicKeyAlgorithm };
          if (R.publicKey) json.publicKey = R.publicKey;
        } else {
          def(resp, { clientDataJSON: dec(R.clientDataJSON), authenticatorData: dec(R.authenticatorData), signature: dec(R.signature), userHandle: R.userHandle ? dec(R.userHandle) : null });
          json = { clientDataJSON: R.clientDataJSON, authenticatorData: R.authenticatorData, signature: R.signature };
          if (R.userHandle) json.userHandle = R.userHandle;
        }
        const ext = r.clientExtensionResults || {};
        return def(Object.create(PKC.prototype), {
          id: r.id, rawId: dec(r.rawId), type: 'public-key', response: resp, authenticatorAttachment: r.authenticatorAttachment,
          getClientExtensionResults: () => extOut(ext),
          toJSON: () => ({ id: r.id, rawId: r.rawId, type: 'public-key', authenticatorAttachment: r.authenticatorAttachment, response: { ...json }, clientExtensionResults: JSON.parse(JSON.stringify(ext)) })
        });
      };
      const run = (kind, o, signal) => new Promise((resolve, reject) => {
        const abortErr = () => (signal.reason !== undefined ? signal.reason : new DOMException('Abgebrochen', 'AbortError'));
        if (signal && signal.aborted) return reject(abortErr());
        let done = false;
        const onAbort = () => { if (done) return; done = true; call('cancel'); reject(abortErr()); };
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
        call(kind, o).then(r => {
          if (done) return;
          done = true; if (signal) signal.removeEventListener('abort', onAbort);
          if (!r || r.fallback) return resolve(FALLBACK);
          if (r.error) return reject(r.error.name === 'TypeError' ? new TypeError(r.error.message) : new DOMException(r.error.message || r.error.name, r.error.name));
          resolve(build(r.value, kind));
        }, () => { if (!done) { done = true; reject(new DOMException('Anmeldung fehlgeschlagen', 'NotAllowedError')); } });
      });
      const wrap = (name, fn) => Object.defineProperty(fn, 'name', { value: name });
      Object.defineProperty(C, 'create', { configurable: true, writable: true, value: wrap('create', function (opts) {
        if (!opts || !opts.publicKey) return origCreate(opts);
        let o; try { o = createJSON(opts.publicKey); } catch (e) { return Promise.reject(e); }
        return run('create', o, opts.signal).then(r => (r === FALLBACK ? origCreate(opts) : r));
      }) });
      Object.defineProperty(C, 'get', { configurable: true, writable: true, value: wrap('get', function (opts) {
        // Passkey-Vorschläge im Eingabefeld (conditional) kann Windows nicht – dafür bleibt der normale Weg
        if (!opts || !opts.publicKey || opts.mediation === 'conditional' || opts.mediation === 'immediate') return origGet(opts);
        let o; try { o = getJSON(opts.publicKey); } catch (e) { return Promise.reject(e); }
        return run('get', o, opts.signal).then(r => (r === FALLBACK ? origGet(opts) : r));
      }) });
      Object.defineProperty(C, '__sakura', { value: true });
      const uvpa = () => call('uvpa').then(r => (r && r.value != null ? !!r.value : origUvpa ? origUvpa() : false), () => false);
      PKC.isUserVerifyingPlatformAuthenticatorAvailable = wrap('isUserVerifyingPlatformAuthenticatorAvailable', () => uvpa());
      if (origCaps) PKC.getClientCapabilities = wrap('getClientCapabilities', async () => {
        const [caps, uv] = await Promise.all([origCaps().catch(() => ({})), uvpa()]);
        return { ...caps, userVerifyingPlatformAuthenticator: uv, passkeyPlatformAuthenticator: uv, hybridTransport: true, 'extension:prf': true };
      });
    } });
  } catch (e) { /* ohne Umleitung bleibt alles wie bisher */ }
}

// Benachrichtigungs-Zentrale: Benachrichtigungen der Seite laufen über Sakura (Protokoll, stummgeschaltete Seiten, Ruhemodus).
// Die Seite bekommt einen gleichwertigen Ersatz für window.Notification; angezeigt wird erst, wenn Sakura zustimmt.
if (/^https?:$/.test(location.protocol) && window.top === window) {
  try {
    contextBridge.executeInMainWorld({ func: () => {
      const Real = window.Notification;
      if (!Real || Real.__sakura) return;
      const live = new Map(); let n = 0;
      class Notification extends EventTarget {
        constructor(title, opts = {}) {
          super();
          if (Real.permission !== 'granted') { /* wie im Original: ohne Erlaubnis passiert nichts */ }
          this.title = String(title); this.body = String((opts && opts.body) || ''); this.tag = String((opts && opts.tag) || '');
          this.icon = String((opts && opts.icon) || ''); this.data = opts && opts.data; this.silent = !!(opts && opts.silent);
          this.onclick = this.onshow = this.onclose = this.onerror = null;
          this._id = ++n; live.set(this._id, this);
          window.postMessage({ __sakuraNotify: { id: this._id, title: this.title, body: this.body, tag: this.tag, icon: this.icon, silent: this.silent } }, '*');
        }
        close() { window.postMessage({ __sakuraNotifyClose: this._id }, '*'); }
        static get permission() { return Real.permission; }
        static requestPermission(cb) { return Real.requestPermission(cb); }
        static get maxActions() { return Real.maxActions || 0; }
      }
      Notification.__sakura = true;
      window.addEventListener('message', e => {
        const d = e.source === window && e.data && e.data.__sakuraNotifyEvent;
        const o = d && live.get(d.id);
        if (!o) return;
        const ev = new Event(d.type);
        try { if (typeof o['on' + d.type] === 'function') o['on' + d.type](ev); } catch (x) {}
        o.dispatchEvent(ev);
        if (d.type === 'close' || d.type === 'error') live.delete(d.id);
      });
      Object.defineProperty(window, 'Notification', { value: Notification, writable: true, configurable: true });
    } });
    const shown = new Map();
    window.addEventListener('message', async e => {
      if (e.source !== window || !e.data) return;
      const c = e.data.__sakuraNotifyClose;
      if (c) { const r = shown.get(c); if (r) r.close(); return; }
      const d = e.data.__sakuraNotify;
      if (!d || typeof d.id !== 'number') return;
      const back = type => window.postMessage({ __sakuraNotifyEvent: { id: d.id, type } }, '*');
      const ok = await ipcRenderer.invoke('notify', { title: String(d.title).slice(0, 200), body: String(d.body).slice(0, 500) }).catch(() => true);
      if (!ok || Notification.permission !== 'granted') { back('close'); return; }
      try {
        const r = new Notification(d.title, { body: d.body, tag: d.tag || undefined, icon: d.icon || undefined, silent: d.silent });
        shown.set(d.id, r);
        r.onclick = () => back('click'); r.onshow = () => back('show'); r.onerror = () => back('error');
        r.onclose = () => { back('close'); shown.delete(d.id); };
      } catch (x) { back('error'); }
    });
  } catch (e) { /* ältere Electron-Version: Benachrichtigungen laufen wie bisher */ }
}

// Gemeinsam schauen: das Video dieses Tabs mit anderen synchron halten (nur wenn Sakura den Raum startet)
if (/^https?:$/.test(location.protocol) && window.top === window) {
  let vid = null, on = false, quietUntil = 0, timer = null;
  const EVENTS = ['play', 'pause', 'seeked', 'ratechange'];
  const pick = () => {
    const score = v => (v.paused ? 0 : 1e9) + v.clientWidth * v.clientHeight;
    return [...document.querySelectorAll('video')].filter(v => v.readyState > 0 || v.currentSrc).sort((a, b) => score(b) - score(a))[0] || null;
  };
  const state = () => vid ? { playing: !vid.paused, time: vid.currentTime, rate: vid.playbackRate } : null;
  const report = why => { if (!on || Date.now() < quietUntil) return; const st = state(); if (st) ipcRenderer.send('party-event', { ...st, why }); };
  const handlers = Object.fromEntries(EVENTS.map(e => [e, () => report(e)]));
  const attach = () => {
    const v = pick();
    if (v === vid) return;
    if (vid) EVENTS.forEach(e => vid.removeEventListener(e, handlers[e]));
    vid = v;
    if (vid) EVENTS.forEach(e => vid.addEventListener(e, handlers[e]));
  };
  ipcRenderer.on('party', (e, cmd, r) => {
    if (cmd === 'start') { on = true; attach(); clearInterval(timer); timer = setInterval(attach, 2000); }
    else if (cmd === 'stop') { on = false; clearInterval(timer); }
    else if (cmd === 'ping') { attach(); const st = state(); if (on && st) ipcRenderer.send('party-event', { ...st, why: 'beat' }); }
    else if (cmd === 'remote' && on && r && typeof r.time === 'number') {
      attach();
      if (!vid) return;
      // Wo sollte das Video jetzt sein? Nur bei mehr als 1,5 Sekunden Abstand springen
      const want = r.playing ? r.time + Math.max(0, Date.now() - (r.at || Date.now())) / 1000 * (r.rate || 1) : r.time;
      quietUntil = Date.now() + 800; // eigene Reaktion nicht wieder verschicken
      if (r.rate && vid.playbackRate !== r.rate) vid.playbackRate = r.rate;
      if (Math.abs(vid.currentTime - want) > 1.5) vid.currentTime = want;
      if (r.playing && vid.paused) vid.play().catch(() => {});
      if (!r.playing && !vid.paused) vid.pause();
    }
  });
}

// AniList: auf Anime-Seiten melden, wenn eine Folge fast zu Ende geschaut ist (einmal pro Seite)
if (/^https?:$/.test(location.protocol) && /(^|\.)(crunchyroll\.com|aniworld\.to|hianime\.to|aniwatch\.to|9anime\.\w+|gogoanime\.\w+|animeflv\.net|animationdigitalnetwork\.(fr|de)|wakanim\.tv|anime-loads\.org|animepahe\.\w+|bs\.to|s\.to)$/i.test(location.hostname)) {
  let sent = '';
  document.addEventListener('timeupdate', e => {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement) || !(v.duration > 600) || v.currentTime / v.duration < 0.85) return;
    const key = location.href.split('#')[0];
    if (sent === key) return;
    sent = key;
    let title = document.title;
    try { if (window.top !== window) title = ''; } catch (x) { title = ''; }
    ipcRenderer.send('anime-watched', title || (document.querySelector('h1') || {}).textContent || '');
  }, true);
}

// Controller (Xbox, PlayStation …): läuft hier im geschützten Bereich, nicht in der Seite – eine Webseite kann so keine Klicks vortäuschen.
// Linker Stick / Steuerkreuz: Zeiger · A: klicken · B: zurück · X: neu laden · Y: Adressleiste · rechter Stick: scrollen
// LB/RB: Tab wechseln · LT/RT: verkleinern/vergrößern · Start: Menü · View: neuer Tab
if (window.top === window && /^(https?|sakura):$/.test(location.protocol)) (function () {
  const zoom = () => { try { return require('electron').webFrame.getZoomFactor(); } catch (e) { return 1; } };
  const send = m => { const z = zoom(); ipcRenderer.send('pad', { act: m.act, x: (m.x || 0) * z, y: (m.y || 0) * z, dx: m.dx || 0, dy: m.dy || 0, dir: m.dir || 0 }); };
  let x = innerWidth / 2, y = innerHeight / 2, running = false, prev = [], lastMove = 0, shown = false, el = null, hinted = false;
  const DEAD = 0.18;

  function cursor() {
    if (el && el.isConnected) return el;
    el = document.createElement('div');
    const sr = el.attachShadow({ mode: 'closed' });
    const st = document.createElement('style');
    st.textContent = `.c{position:fixed;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;pointer-events:none;z-index:2147483647;
      background:rgba(242,179,197,.35);box-shadow:0 0 0 2px #F2B3C5,0 0 0 4px rgba(28,26,51,.6),0 4px 14px rgba(0,0,0,.4);transition:transform .12s,opacity .3s}
      .c.press{transform:scale(.75)} .c.hide{opacity:0}`;
    const c = document.createElement('div'); c.className = 'c hide';
    sr.append(st, c);
    el.__dot = c;
    document.documentElement.appendChild(el);
    return el;
  }
  function draw() {
    const d = cursor().__dot;
    d.style.left = x + 'px'; d.style.top = y + 'px';
    d.classList.toggle('hide', !shown);
  }
  const pressed = (pad, i) => !!(pad.buttons[i] && pad.buttons[i].pressed);

  function frame() {
    running = false;
    if (document.hidden) return;
    const pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
    const pad = pads[0];
    if (!pad) return;
    const now = performance.now();
    const ax = v => Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (1 - DEAD);
    let dx = ax(pad.axes[0] || 0), dy = ax(pad.axes[1] || 0);
    if (pressed(pad, 14)) dx = -0.6; if (pressed(pad, 15)) dx = 0.6;
    if (pressed(pad, 12)) dy = -0.6; if (pressed(pad, 13)) dy = 0.6;
    if (dx || dy) {
      const speed = 14 * Math.max(Math.abs(dx), Math.abs(dy)) ** 1.6 + 2;
      const len = Math.hypot(dx, dy) || 1;
      x = Math.max(0, Math.min(innerWidth - 1, x + dx / len * speed));
      y = Math.max(0, Math.min(innerHeight - 1, y + dy / len * speed));
      shown = true; lastMove = now;
      if (!hinted) { hinted = true; send({ act: 'hello' }); }
    }
    const sx = ax(pad.axes[2] || 0), sy = ax(pad.axes[3] || 0);
    if (sx || sy) send({ act: 'wheel', x, y, dx: sx * 28, dy: sy * 40 });
    const edge = i => pressed(pad, i) && !prev[i];
    if (edge(0)) { shown = true; lastMove = now; cursor().__dot.classList.add('press'); send({ act: 'click', x, y }); setTimeout(() => cursor().__dot.classList.remove('press'), 140); }
    if (edge(1)) send({ act: 'back' });
    if (edge(2)) send({ act: 'reload' });
    if (edge(3)) send({ act: 'address' });
    if (edge(4)) send({ act: 'tab', dir: -1 });
    if (edge(5)) send({ act: 'tab', dir: 1 });
    if (edge(6)) send({ act: 'zoom', dir: -1 });
    if (edge(7)) send({ act: 'zoom', dir: 1 });
    if (edge(8)) send({ act: 'newtab' });
    if (edge(9)) send({ act: 'menu' });
    prev = pad.buttons.map(b => b.pressed);
    if (shown && now - lastMove > 6000) shown = false; // nach 6 s ohne Bewegung ausblenden
    draw();
    loop();
  }
  function loop() { if (!running) { running = true; requestAnimationFrame(frame); } }
  addEventListener('gamepadconnected', loop);
  addEventListener('focus', loop);
  document.addEventListener('visibilitychange', loop);
  // Schon verbunden, bevor die Seite geladen war?
  setTimeout(() => { try { if ([...navigator.getGamepads()].some(Boolean)) loop(); } catch (e) {} }, 500);
})()

// Chrome Web Store: „Zu Chrome hinzufügen“ wird zu „Zu Sakura hinzufügen“
if (location.hostname === 'chromewebstore.google.com') {
  const ID_RE = /\/detail\/(?:[^/?#]+\/)?([a-p]{32})(?:[/?#]|$)/;
  const CHROME_BTN = /(zu chrome hinzufügen|aus chrome entfernen|add to chrome|remove from chrome|in chrome verfügbar|switch to chrome|zu chrome wechseln)/i;
  // Neuere Store-Seiten zeigen nur noch „Hinzufügen“ / „Entfernen“ (ausgegraut, weil Sakura nicht Chrome ist)
  const SHORT_BTN = /^(hinzufügen|entfernen|add|remove|installieren|install)$/i;
  const call = (cmd, id) => ipcRenderer.invoke('webstore', cmd, id);
  let state = null, stateId = null, ours = null, timer = null;

  const currentId = () => (ID_RE.exec(location.pathname + '/') || [])[1] || null;

  function style(el, floating) {
    el.setAttribute('style', [
      'all:unset', 'box-sizing:border-box', 'display:inline-flex', 'align-items:center', 'gap:8px', 'cursor:pointer',
      'height:40px', 'padding:0 22px 0 14px', 'border-radius:20px', 'white-space:nowrap',
      'font:500 14px/1 "Google Sans",Roboto,"Segoe UI",sans-serif', 'letter-spacing:.01em',
      'background:#D9566F', 'color:#fff', 'box-shadow:0 1px 2px rgba(0,0,0,.2)',
      floating ? 'position:fixed;inset:auto 24px 24px auto;margin:0;border:0;overflow:visible;z-index:2147483647;height:48px;box-shadow:0 6px 24px rgba(0,0,0,.25)' : ''
    ].join(';'));
  }

  function label() {
    if (!state) return 'Zu Sakura hinzufügen';
    if (state.unavailable) return 'In privaten Fenstern nicht verfügbar';
    if (state.busy) return 'Wird installiert …';
    if (state.installed) return 'Aus Sakura entfernen';
    return 'Zu Sakura hinzufügen';
  }

  function paint() {
    if (!ours) return;
    ours.querySelector('[data-t]').textContent = label();
    const off = !!(state && (state.busy || state.unavailable));
    ours.style.opacity = off ? '.65' : '1';
    ours.style.cursor = off ? 'default' : 'pointer';
    ours.style.background = state && state.installed ? '#5F5873' : '#D9566F';
  }

  function makeButton(floating) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.sakura = '1';
    style(b, floating);
    // Ohne innerHTML: der Store verlangt „Trusted Types“ und würde das blockieren
    const seal = document.createElement('span');
    seal.setAttribute('style', "all:unset;display:inline-grid;place-items:center;width:22px;height:22px;border-radius:3px;background:#fff;color:#D9566F;font:600 14px/1 'Yu Mincho','Noto Serif JP',serif;transform:rotate(-4deg)");
    seal.textContent = '桜';
    const txt = document.createElement('span'); txt.dataset.t = '';
    b.append(seal, txt);
    b.addEventListener('click', async e => {
      e.preventDefault(); e.stopPropagation();
      const id = currentId();
      if (!id || !state || state.busy || state.unavailable) return;
      state = { ...state, busy: !state.installed };
      paint();
      state = await call(state.installed ? 'remove' : 'install', id);
      paint();
    });
    return b;
  }

  // Nur sichtbare, kurze Knöpfe – der Store blendet seinen Knopf für andere Browser teils aus
  // (dann liefe unser Knopf daneben unsichtbar mit) und das Hinweisband „Zu Chrome wechseln“ ist kein Knopf
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 20 && r.height > 10 && getComputedStyle(el).visibility !== 'hidden'; };
  function findChromeButton() {
    for (const el of document.querySelectorAll('button, [role="button"]')) {
      if (el.dataset.sakura) continue;
      const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t.length > 40 || !(CHROME_BTN.test(t) || SHORT_BTN.test(t))) continue;
      if (el.dataset.sakuraHidden || shown(el)) return el;
    }
    return null;
  }

  function place() {
    const id = currentId();
    if (!id) { if (ours) { ours.remove(); ours = null; } return; }
    const original = findChromeButton();
    if (original) {
      if (original.style.display !== 'none') { original.style.display = 'none'; original.dataset.sakuraHidden = '1'; }
      if (!ours || ours.isConnected === false || ours.previousElementSibling !== original || ours.dataset.floating) {
        if (ours) ours.remove();
        ours = makeButton(false);
        original.insertAdjacentElement('afterend', ours);
      }
    } else if ((!ours || !ours.isConnected || ours.dataset.floating) && document.querySelector('main h1, h1')) {
      // Kein Chrome-Knopf (der Store zeigt anderen Browsern keinen): eigene Zeile direkt unter dem Namen der Erweiterung
      const h1 = document.querySelector('main h1') || document.querySelector('h1');
      if (!ours || !ours.isConnected || ours.dataset.floating || !ours.parentElement || ours.parentElement.previousElementSibling !== h1) {
        if (ours) ours.remove();
        ours = makeButton(false);
        const row = document.createElement('div');
        row.dataset.sakura = '1';
        row.setAttribute('style', 'all:unset;display:block;margin:14px 0 6px');
        row.appendChild(ours);
        h1.insertAdjacentElement('afterend', row);
      }
    } else if (!ours || !ours.isConnected) {
      // Weder Knopf noch Überschrift gefunden → schwebender Knopf unten rechts
      ours = makeButton(true);
      ours.dataset.floating = '1';
      document.documentElement.appendChild(ours);
      // In die oberste Ebene legen: Der Store verschiebt sonst „fixed“-Elemente (transform am Seitenrand) ans Seitenende
      try { ours.popover = 'manual'; ours.showPopover(); } catch (e) {}
    }
    paint();
  }

  async function refresh() {
    const id = currentId();
    if (id !== stateId) { state = null; stateId = id; }
    place(); // Knopf sofort zeigen, auch wenn die Abfrage dauert
    if (id) { state = await call('status', id).catch(() => null); }
    place();
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => { place(); }, 120);
  }

  window.addEventListener('DOMContentLoaded', () => {
    refresh();
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    // Der Store ist eine Single-Page-App: Adresse und Status regelmäßig prüfen
    let last = location.href;
    setInterval(() => {
      if (location.href !== last) { last = location.href; refresh(); }
      else if (state && state.busy) refresh();
    }, 700);
    setInterval(refresh, 4000);
  });
}
