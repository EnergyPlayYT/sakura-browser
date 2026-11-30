/* Sakura – Vorlesen: Haupttext der Seite (oder die Auswahl) in Sätzen vorlesen, mit kleiner Steuerleiste.
 * PC: spricht selbst (speechSynthesis). Android: holt nur den Text (window.__sakuraReadText()), sprechen übernimmt die App.
 * Gemeinsame Datei: nach android/app/src/main/assets/ kopieren! */
(function () {
  // Haupttext finden: Auswahl > <article>/<main> > größter Textblock
  function mainText() {
    const sel = String(window.getSelection ? window.getSelection() : '').trim();
    if (sel.length > 40) return sel;
    const skip = 'nav,header,footer,aside,form,button,script,style,noscript,figure figcaption,[aria-hidden=true],[role=navigation],[role=banner],[role=contentinfo]';
    const textOf = root => {
      const parts = [];
      for (const el of root.querySelectorAll('h1,h2,h3,p,li,blockquote')) {
        if (el.closest(skip)) continue;
        const t = el.innerText.replace(/\s+/g, ' ').trim();
        if (t.length > 25 || /^H\d$/.test(el.tagName)) parts.push(t);
      }
      return parts.join('\n');
    };
    const cands = [...document.querySelectorAll('article, main, [role=main]')];
    let best = '';
    for (const c of cands) { const t = textOf(c); if (t.length > best.length) best = t; }
    if (best.length < 400) {
      // größter Block mit vielen Absätzen
      let top = null, n = 0;
      for (const d of document.querySelectorAll('div, section')) { const k = d.querySelectorAll(':scope > p').length; if (k > n) { n = k; top = d; } }
      const t = top ? textOf(top) : '';
      if (t.length > best.length) best = t;
    }
    const title = (document.querySelector('h1') || {}).innerText || document.title || '';
    if (best && title && !best.startsWith(title.trim())) best = title.trim() + '\n' + best;
    return best.slice(0, 60000);
  }
  // In Sätze teilen (lange Sätze an Kommas), damit die Stimme nicht mittendrin abbricht
  function sentences(text) {
    const out = [];
    for (const line of text.split(/\n+/)) {
      for (let s of line.match(/[^.!?…]+[.!?…]*["“”»«)]*\s*/g) || []) {
        s = s.trim();
        while (s.length > 220) { const i = s.lastIndexOf(',', 200); const cut = i > 60 ? i + 1 : 200; out.push(s.slice(0, cut).trim()); s = s.slice(cut).trim(); }
        if (s) out.push(s);
      }
    }
    return out;
  }
  window.__sakuraReadText = () => JSON.stringify({ lang: document.documentElement.lang || '', parts: sentences(mainText()) });

  if (!window.speechSynthesis || window.__sakuraRead) return;
  const synth = window.speechSynthesis;
  let parts = [], i = 0, rate = 1, playing = false, bar = null, label = null, playBtn = null;
  const lang = (document.documentElement.lang || navigator.language || 'de').slice(0, 2).toLowerCase();
  const voice = () => {
    const vs = synth.getVoices().filter(v => v.lang && v.lang.toLowerCase().startsWith(lang));
    return vs.find(v => /natural|neural|online/i.test(v.name)) || vs.find(v => v.localService) || vs[0] || null;
  };
  function speak() {
    synth.cancel();
    if (i >= parts.length) { stop(); return; }
    const u = new SpeechSynthesisUtterance(parts[i]);
    const v = voice(); if (v) u.voice = v; u.lang = v ? v.lang : lang; u.rate = rate;
    u.onend = () => { if (!playing) return; i++; paint(); speak(); };
    u.onerror = e => { if (e.error !== 'interrupted' && e.error !== 'canceled') { i++; if (playing) speak(); } };
    synth.speak(u);
  }
  function paint() {
    if (!bar) return;
    label.textContent = parts.length ? `Satz ${Math.min(i + 1, parts.length)} von ${parts.length}` : '';
    playBtn.textContent = playing ? 'Pause' : 'Weiter';
  }
  function stop() { playing = false; synth.cancel(); if (bar) { bar.remove(); bar = null; } window.__sakuraRead.active = false; }
  function ui() {
    const host = document.createElement('div');
    host.setAttribute('data-sakura-read', '');
    const root = host.attachShadow({ mode: 'closed' });
    // Ohne innerHTML gebaut: Seiten mit „Trusted Types“ (Google, YouTube …) verbieten das
    const st = document.createElement('style'); st.textContent = `
      .b{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;gap:6px;padding:6px 8px 6px 14px;border-radius:24px;
        background:rgba(28,26,51,.92);color:#EEE7E2;font:13px/1 "Segoe UI",system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.35),inset 0 1px 0 rgba(255,255,255,.12);backdrop-filter:blur(14px)}
      .s{width:22px;height:22px;display:grid;place-items:center;border-radius:6px;background:#D9566F;color:#fff;font:600 13px/1 "Segoe UI Variable Display", "Segoe UI", Roboto, system-ui, -apple-system, sans-serif;margin-right:4px}
      span.l{color:#A59EB8;min-width:118px}
      button{all:unset;cursor:pointer;padding:7px 11px;border-radius:16px;background:rgba(238,231,226,.1)} button:hover{background:rgba(238,231,226,.18)}
      button.p{background:#F2B3C5;color:#16142A;font-weight:600}`;
    const box = document.createElement('div'); box.className = 'b';
    const el = (tag, cls, text, a) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; if (a) { e.dataset.a = a; } return e; };
    const back = el('button', '', '‹', 'back'); back.title = 'Satz zurück';
    const fwd = el('button', '', '›', 'fwd'); fwd.title = 'Satz weiter';
    const rb = el('button', '', '', 'rate'); rb.title = 'Tempo';
    box.append(el('span', 's', '桜'), el('span', 'l'), back, el('button', 'p', '', 'play'), fwd, rb, el('button', '', 'Beenden', 'stop'));
    root.append(st, box);
    label = root.querySelector('.l'); playBtn = root.querySelector('[data-a=play]');
    const rateBtn = root.querySelector('[data-a=rate]'); rateBtn.textContent = rate + '×';
    root.addEventListener('click', e => {
      const a = e.target.dataset && e.target.dataset.a;
      if (a === 'play') { playing = !playing; if (playing) speak(); else synth.cancel(); }
      if (a === 'back') { i = Math.max(0, i - 1); if (playing) speak(); }
      if (a === 'fwd') { i = Math.min(parts.length - 1, i + 1); if (playing) speak(); }
      if (a === 'rate') { rate = rate >= 2 ? 0.75 : Math.round((rate + 0.25) * 100) / 100; rateBtn.textContent = rate + '×'; if (playing) speak(); }
      if (a === 'stop') stop();
      paint();
    });
    document.documentElement.appendChild(host);
    return host;
  }
  window.__sakuraRead = function () {
    if (window.__sakuraRead.active) { stop(); return 'stopped'; }
    parts = sentences(mainText());
    if (!parts.length) return 'empty';
    i = 0; playing = true; window.__sakuraRead.active = true;
    bar = ui(); paint();
    if (!synth.getVoices().length) synth.onvoiceschanged = () => { synth.onvoiceschanged = null; if (playing) speak(); };
    speak();
    return 'started';
  };
  addEventListener('pagehide', stop);
})();
