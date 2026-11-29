/* Sakura – Sprachen. Die Oberfläche ist auf Deutsch geschrieben; diese Datei ersetzt sichtbare deutsche Texte
 * (Textknoten und title/placeholder/aria-label) durch die gewählte Sprache – auch Texte, die später erscheinen.
 * Wörterbücher: pages/lang/<code>.js ({ "Deutscher Text": "Übersetzung" }; {0}, {1} … sind Platzhalter).
 * Gemeinsame Datei: nach android/app/src/main/assets/ kopieren (mit dem Ordner lang/)! */
(function (root) {
  const LANGS = [['de', 'Deutsch'], ['en', 'English'], ['es', 'Español'], ['fr', 'Français'], ['ar', 'العربية'], ['zh', '中文'], ['ru', 'Русский'], ['tr', 'Türkçe']];
  const CODES = LANGS.map(l => l[0]);
  /** Gewählte Sprache: eigene Wahl, sonst die des Systems; nicht unterstützt → Englisch */
  function pick(pref, sys) {
    if (CODES.includes(pref)) return pref;
    const s = String(sys || '').toLowerCase().slice(0, 2);
    return CODES.includes(s) ? s : (s ? 'en' : 'de');
  }
  let lang = 'de', exact = new Map(), pats = [], pre = [];
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  /** Wörterbuch übernehmen */
  function use(code, dict) {
    lang = code; exact = new Map(); pats = []; pre = [];
    if (code === 'de' || !dict) return;
    for (const [k, v] of Object.entries(dict)) {
      if (!v || typeof v !== 'string') continue;
      exact.set(k, v); // auch Muster: t('… {0} …', x) braucht sie
      if (/\{\d\}/.test(k)) {
        const idx = [];
        const src = k.split(/(\{\d\})/).map(part => { const m = /^\{(\d)\}$/.exec(part); if (m) { idx.push(Number(m[1])); return '(.+?)'; } return esc(part); }).join('');
        // zu allgemeine Muster (z. B. „{0} von {1}“) würden fremde Sätze treffen
        const lit = k.replace(/\{\d\}|\s/g, '');
        if (lit.length >= 5 || (lit.length >= 2 && !/^[a-zäöüß]+$/.test(lit))) pats.push({ re: new RegExp('^' + src + '$', 's'), idx, v, len: k.length });
      } else if (/[:：]$/.test(k)) pre.push([k, v]);
    }
    pats.sort((a, b) => b.len - a.len);
    pre.sort((a, b) => b[0].length - a[0].length);
  }
  const fill = (s, vars) => s.replace(/\{(\d)\}/g, (m, i) => (vars[i] !== undefined ? String(vars[i]) : m));
  /** Für Code: t('Cache von {0} geleert', host) */
  function t(s, ...vars) { return fill(exact.get(s) || s, vars); }
  /** Übersetzung eines angezeigten Textes, oder null */
  function tr(text, deep) {
    if (lang === 'de' || typeof text !== 'string') return null;
    const core = text.trim();
    if (!core || core.length > 600) return null;
    let v = exact.get(core);
    if (v == null) for (const p of pats) {
      const m = p.re.exec(core);
      if (m) { v = p.v.replace(/\{(\d)\}/g, (x, i) => { const j = p.idx.indexOf(Number(i)); if (j < 0) return x; const c = m[j + 1]; return (!deep && tr(c, true)) || c; }); break; }
    }
    if (v == null) for (const [k, val] of pre) if (core.startsWith(k)) { v = val + core.slice(k.length); break; }
    // Tastenkürzel wie „Strg+Umschalt+T“
    if (v == null && /^(?:(?:Strg|Umschalt|Alt|Entf|[A-Z0-9]|F\d+|Esc|Enter|[←→↑↓])\+?)+$/.test(core) && /Strg|Umschalt|Entf/.test(core)) v = core.replace(/Strg|Umschalt|Entf/g, w => exact.get(w) || w);
    if (v == null) return null;
    return text.slice(0, text.length - text.trimStart().length) + v + text.slice(text.trimEnd().length);
  }

  // ---------- Seiten übersetzen
  const SKIP = 'script,style,textarea,code,pre,[contenteditable=""],[contenteditable="true"],[data-no-i18n],#tabs .title,.tab .title';
  const ATTRS = ['title', 'placeholder', 'aria-label'];
  function attrs(el) {
    if (!el.getAttribute || (el.closest && el.closest('[data-no-i18n]'))) return;
    for (const a of ATTRS) { const cur = el.getAttribute(a); if (cur) { const v = tr(cur); if (v != null && v !== cur) el.setAttribute(a, v); } }
  }
  function text(n) {
    const p = n.parentElement;
    if (!p || p.closest(SKIP)) return;
    const v = tr(n.nodeValue);
    if (v != null && v !== n.nodeValue) n.nodeValue = v;
  }
  function walk(rootNode) {
    if (!rootNode) return;
    if (rootNode.nodeType === 3) return text(rootNode);
    if (rootNode.nodeType !== 1 && rootNode.nodeType !== 9 && rootNode.nodeType !== 11) return;
    const doc = rootNode.ownerDocument || rootNode;
    const w = doc.createTreeWalker(rootNode, 4); let n;
    while ((n = w.nextNode())) text(n);
    if (rootNode.nodeType === 1) attrs(rootNode);
    if (rootNode.querySelectorAll) for (const el of rootNode.querySelectorAll('[title],[placeholder],[aria-label]')) attrs(el);
  }
  let obs = null;
  function apply(doc) {
    doc = doc || root.document;
    if (!doc) return;
    doc.documentElement.lang = lang;
    doc.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    if (lang === 'de') return;
    walk(doc.documentElement);
    if (obs || !root.MutationObserver) return;
    obs = new MutationObserver(list => {
      for (const m of list) {
        if (m.type === 'childList') m.addedNodes.forEach(walk);
        else if (m.type === 'characterData') text(m.target);
        else if (m.type === 'attributes') attrs(m.target);
      }
    });
    obs.observe(doc.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  }
  /** Sprache wählen und die Seite übersetzen (lädt pages/lang/<code>.js nach) */
  function start(code, base) {
    code = pick(code, root.navigator && root.navigator.language);
    const doc = root.document;
    if (code === 'de' || !doc) { use('de'); if (doc) apply(doc); return Promise.resolve(code); }
    const have = root.SakuraLang && root.SakuraLang[code];
    if (have) { use(code, have); apply(doc); return Promise.resolve(code); }
    doc.documentElement.style.visibility = 'hidden'; // kein kurzes Aufblitzen der deutschen Texte
    return new Promise(resolve => {
      const s = doc.createElement('script');
      const done = () => { clearTimeout(tm); doc.documentElement.style.visibility = ''; use(code, root.SakuraLang && root.SakuraLang[code]); apply(doc); resolve(code); };
      const tm = setTimeout(done, 1500);
      s.src = (base || '') + 'lang/' + code + '.js';
      s.onload = s.onerror = done;
      (doc.head || doc.documentElement).appendChild(s);
    });
  }

  const api = { LANGS, CODES, pick, use, t, tr, start, lang: () => lang };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.SakuraI18n = api;
    // Rückfragen der Seiten (confirm/alert) ebenfalls übersetzen
    for (const k of ['confirm', 'alert', 'prompt']) {
      const f = root[k];
      if (typeof f === 'function') root[k] = function (m, ...rest) { return f.call(root, tr(String(m == null ? '' : m)) || m, ...rest); };
    }
    // Von selbst starten: Sakura nennt die Sprache über die Brücke, sonst (z. B. Android) die des Geräts
    const cur = document.currentScript;
    const base = cur && cur.src ? cur.src.replace(/[^/]*$/, '') : '';
    const wanted = (CODES.includes(root.SakuraLangOverride) && root.SakuraLangOverride) || (root.chrome2 && root.chrome2.lang) || (root.sakura && root.sakura.lang) || (root.navigator && root.navigator.language);
    root.SakuraI18nReady = start(wanted, base);
  }
})(this);
