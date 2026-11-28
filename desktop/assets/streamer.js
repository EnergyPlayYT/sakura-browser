/* Sakura – Streamer-Modus auf Webseiten: E-Mail-Adressen, Telefonnummern und IBANs im Text markieren (unscharf macht
 * sie das CSS, das Sakura dazu einfügt). Läuft in einer abgeschotteten Welt; baut nur Elemente, kein innerHTML. */
(function () {
  if (window.__sakuraStreamer) { window.__sakuraStreamer(); return; }
  const RE = /([\w.+-]+@[\w-]+(?:\.[\w-]+)+)|(\+?\d[\d ()/-]{7,}\d)|\b([A-Z]{2}\d{2}(?: ?[0-9A-Z]{4}){3,7}(?: ?[0-9A-Z]{1,4})?)\b/g;
  const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEXTAREA|INPUT|CODE|PRE|SVG|MATH)$/;
  function wrap(node) {
    const text = node.nodeValue;
    RE.lastIndex = 0;
    if (!RE.test(text)) return;
    RE.lastIndex = 0;
    const frag = document.createDocumentFragment();
    let last = 0, m;
    while ((m = RE.exec(text))) {
      const hit = m[0];
      // Telefonnummer nur mit mindestens 8 Ziffern (keine Jahreszahlen, Preise …)
      if (m[2] && hit.replace(/\D/g, '').length < 8) continue;
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const s = document.createElement('span');
      s.setAttribute('data-sakura-blur', '');
      s.textContent = hit;
      frag.appendChild(s);
      last = m.index + hit.length;
    }
    if (!last) return;
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    node.parentNode.replaceChild(frag, node);
  }
  function scan(root) {
    if (!root) return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: n => !n.parentElement || SKIP.test(n.parentElement.tagName) || n.parentElement.hasAttribute('data-sakura-blur') || n.parentElement.isContentEditable || n.nodeValue.length < 7 ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    const list = [];
    while (w.nextNode() && list.length < 5000) list.push(w.currentNode);
    list.forEach(wrap);
  }
  let pending = new Set(), t = null;
  const mo = new MutationObserver(ms => {
    for (const m of ms) for (const n of m.addedNodes) pending.add(n.nodeType === 3 ? n.parentNode : n);
    if (!t) t = setTimeout(() => { t = null; const p = pending; pending = new Set(); p.forEach(n => n && n.isConnected && scan(n)); }, 300);
  });
  window.__sakuraStreamer = () => scan(document.body);
  scan(document.body);
  mo.observe(document.documentElement, { childList: true, subtree: true });
})();
