/* Sakura – Designs (Farben für Oberfläche, Startseite und Titelleiste)
 * Gemeinsame Datei für PC (main.js, sakura://newtab) und Android (newtab.html, manage.html).
 * Nach Änderungen nach android/app/src/main/assets/ kopieren! */
(function (root) {
  // yoru = Grundfläche, kasumi = Leisten, fukai = Eingabefelder, washi = Text, usuzumi = Nebentext,
  // accent = Akzent, pop = Menüs, panel = Seitenleiste, sky = Himmel der Startseite (oben, Mitte, unten)
  const THEMES = [
    { id: 'sakura', label: 'Sakura', dark: true, yoru: '#1C1A33', kasumi: '#28254A', fukai: '#16142A', washi: '#EEE7E2', usuzumi: '#A59EB8', accent: '#F2B3C5', pop: '#2C2950', panel: '#221F3E', sky: ['#16142C', '#25214A', '#3A2B55'], moon: '#F1E6DC', hill: '#100E22', branch: '#0E0C1D' },
    { id: 'yoru', label: 'Yoru – Mitternacht', dark: true, yoru: '#10152A', kasumi: '#1A2142', fukai: '#0B0F20', washi: '#E6EAF4', usuzumi: '#8F99B8', accent: '#8FB8F2', pop: '#212A50', panel: '#181F3C', sky: ['#060914', '#111A38', '#22305A'], moon: '#E8EEF8', hill: '#070A18', branch: '#05070F' },
    { id: 'momiji', label: 'Momiji – Herbst', dark: true, yoru: '#271815', kasumi: '#382320', fukai: '#1E110E', washi: '#F3E7DD', usuzumi: '#BBA195', accent: '#F0905F', pop: '#45291F', panel: '#321E1A', sky: ['#1C100D', '#3A1F19', '#62301F'], moon: '#F6DFC4', hill: '#160C0A', branch: '#120806' },
    { id: 'matcha', label: 'Matcha', dark: true, yoru: '#17221B', kasumi: '#213127', fukai: '#111A14', washi: '#EAF0E4', usuzumi: '#9CB09E', accent: '#A9D68C', pop: '#2A3D30', panel: '#1D2B22', sky: ['#0E1812', '#1B2D21', '#304A35'], moon: '#EEF2DC', hill: '#0B140E', branch: '#08100A' },
    { id: 'fuji', label: 'Fuji – Lila', dark: true, yoru: '#211A35', kasumi: '#30264B', fukai: '#19132A', washi: '#F0E9F6', usuzumi: '#ADA1C4', accent: '#C6A8F4', pop: '#3A2E5C', panel: '#2A2143', sky: ['#160F2A', '#2B2052', '#4A366C'], moon: '#F1EAF8', hill: '#120C22', branch: '#0D0918' },
    { id: 'sumi', label: 'Sumi – Schwarz-Weiß', dark: true, yoru: '#151515', kasumi: '#232323', fukai: '#0D0D0D', washi: '#EDEDED', usuzumi: '#9B9B9B', accent: '#E6E6E6', pop: '#2B2B2B', panel: '#1E1E1E', sky: ['#0A0A0A', '#191919', '#2C2C2C'], moon: '#F2F2F2', hill: '#080808', branch: '#050505' },
    { id: 'washi', label: 'Washi – Hell', dark: false, yoru: '#EAE2D8', kasumi: '#F8F4EE', fukai: '#FFFFFF', washi: '#2B2433', usuzumi: '#6F6678', accent: '#C94A6E', pop: '#FFFFFF', panel: '#F8F4EE', sky: ['#F7EDE6', '#F3DDE2', '#E9C9D5'], moon: '#FFFFFF', hill: '#D9C4CC', branch: '#4A3A40' },
    { id: 'yuki', label: 'Yuki – Winter', dark: true, yoru: '#151C2B', kasumi: '#1F293D', fukai: '#0F1520', washi: '#EEF3F8', usuzumi: '#9AA8BD', accent: '#BFDDF5', pop: '#26324A', panel: '#1A2334', sky: ['#0C111C', '#1A2438', '#2E3D58'], moon: '#F4F8FC', hill: '#0A0E17', branch: '#070A11' },
    { id: 'natsu', label: 'Natsu – Sommer', dark: true, yoru: '#12202A', kasumi: '#1B2E3A', fukai: '#0D1820', washi: '#EAF3F2', usuzumi: '#93ADB0', accent: '#7FD6C2', pop: '#223845', panel: '#172832', sky: ['#0A1620', '#163042', '#2B5060'], moon: '#FFF1C9', hill: '#08121A', branch: '#050D12' },
    { id: 'umi', label: 'Umi – Ozean', dark: true, yoru: '#0E1E2E', kasumi: '#163045', fukai: '#0A1622', washi: '#E6F1F6', usuzumi: '#8FAABA', accent: '#FF8A7A', pop: '#1C3A52', panel: '#13293B', sky: ['#06121D', '#0F2A40', '#1D4A66'], moon: '#F2F6F8', hill: '#071420', branch: '#040C14' },
    { id: 'yuyake', label: 'Yūyake – Abendrot', dark: true, yoru: '#2A1626', kasumi: '#3B1F33', fukai: '#20101D', washi: '#FBEDE6', usuzumi: '#C7A2AE', accent: '#FFB067', pop: '#4A2840', panel: '#331B2D', sky: ['#24102A', '#6B2A48', '#E0795A'], moon: '#FFE3B8', hill: '#1A0C1A', branch: '#120812' },
    { id: 'kohaku', label: 'Kohaku – Bernstein', dark: true, yoru: '#211A12', kasumi: '#30261A', fukai: '#18120C', washi: '#F5EBDC', usuzumi: '#B8A68C', accent: '#F2C14E', pop: '#3D3020', panel: '#2A2117', sky: ['#140E08', '#2E2214', '#4E3A1E'], moon: '#FFF0C8', hill: '#100B06', branch: '#0B0804' },
    { id: 'ajisai', label: 'Ajisai – Hortensie', dark: true, yoru: '#191C38', kasumi: '#252A50', fukai: '#12142B', washi: '#ECEDFA', usuzumi: '#A1A6CC', accent: '#9DB4FF', pop: '#2E3462', panel: '#1F2344', sky: ['#0F1230', '#232A5C', '#4A3F80'], moon: '#F0F0FF', hill: '#0D0F26', branch: '#080A1A' },
    { id: 'hisui', label: 'Hisui – Jade', dark: true, yoru: '#0F2223', kasumi: '#173233', fukai: '#0A1919', washi: '#E4F4F0', usuzumi: '#8DB3AC', accent: '#5FE0B8', pop: '#1D3E3E', panel: '#132A2B', sky: ['#071415', '#11302F', '#1E4D47'], moon: '#EFFFF8', hill: '#061111', branch: '#040B0B' },
    { id: 'kuro', label: 'Kuro – Tiefschwarz (OLED)', dark: true, yoru: '#000000', kasumi: '#111111', fukai: '#000000', washi: '#F2F2F2', usuzumi: '#8C8C8C', accent: '#F2B3C5', pop: '#161616', panel: '#0B0B0B', sky: ['#000000', '#050505', '#101010'], moon: '#F2F2F2', hill: '#000000', branch: '#000000' },
    { id: 'sora', label: 'Sora – Hell Blau', dark: false, yoru: '#DCE6F2', kasumi: '#F2F6FB', fukai: '#FFFFFF', washi: '#1F2A3A', usuzumi: '#5E6D82', accent: '#2F6FD6', pop: '#FFFFFF', panel: '#F2F6FB', sky: ['#EAF2FC', '#D6E6F8', '#BFD6F2'], moon: '#FFFFFF', hill: '#B9CBE2', branch: '#33435A' },
    { id: 'haru', label: 'Haru – Hell Rosa', dark: false, yoru: '#F2DCE3', kasumi: '#FCF2F5', fukai: '#FFFFFF', washi: '#3A2430', usuzumi: '#7E6170', accent: '#D6457A', pop: '#FFFFFF', panel: '#FCF2F5', sky: ['#FDF1F4', '#F8DDE6', '#F0C4D3'], moon: '#FFFFFF', hill: '#E6BFCD', branch: '#5A3343' },
    { id: 'neon', label: 'Neon – Synthwave', dark: true, yoru: '#150B28', kasumi: '#231042', fukai: '#0D061A', washi: '#F6EAFF', usuzumi: '#A992CB', accent: '#FF4FD8', pop: '#2E1656', panel: '#1E0E3A', sky: ['#0A0320', '#2A0B4C', '#7A1C72'], moon: '#FFD36E', hill: '#0B0418', branch: '#07020F' }
  ];
  const BY_ID = Object.fromEntries(THEMES.map(t => [t.id, t]));
  // „Jahreszeiten“: Frühling Sakura, Sommer Natsu, Herbst Momiji, Winter Yuki – nachts etwas dunkler
  const SEASONS = { spring: 'sakura', summer: 'natsu', autumn: 'momiji', winter: 'yuki' };
  function seasonOf(now) {
    const m = new Date(now == null ? Date.now() : now).getMonth() + 1;
    return m >= 3 && m <= 5 ? 'spring' : m >= 6 && m <= 8 ? 'summer' : m >= 9 && m <= 11 ? 'autumn' : 'winter';
  }
  function isNight(now) { const h = new Date(now == null ? Date.now() : now).getHours(); return h >= 21 || h < 6; }

  const isHex = c => /^#[0-9a-f]{6}$/i.test(String(c || ''));
  const rgb = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  const hex = a => '#' + a.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
  const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
  const rgbStr = c => rgb(c).join(', ');

  /** Fertiges Design aus den Einstellungen: { id, dark, colors, vars, scene } */
  function resolve(prefs, now) {
    prefs = prefs || {};
    const auto = prefs.theme === 'jahreszeit';
    const season = auto ? seasonOf(now) : prefs.theme === 'momiji' ? 'autumn' : prefs.theme === 'yuki' ? 'winter' : prefs.theme === 'natsu' ? 'summer' : 'spring';
    let t = auto ? BY_ID[SEASONS[season]] : (BY_ID[prefs.theme] || BY_ID.sakura);
    const night = (auto && isNight(now)) || prefs.quietNight === true; // Ruhemodus: ruhigere, dunklere Farben
    if (night) { // Nacht: Flächen und Himmel dunkler, wärmerer Mond
      const d = c => mix(c, '#000000', .28);
      t = { ...t, yoru: d(t.yoru), kasumi: d(t.kasumi), fukai: d(t.fukai), pop: d(t.pop), panel: d(t.panel), sky: t.sky.map(d), moon: mix(t.moon, '#FFD9A0', .35) };
    }
    const accent = isHex(prefs.accent) ? prefs.accent.toUpperCase() : t.accent;
    const err = t.dark ? '#FFB4C0' : '#B3263F';
    const vars = {
      '--yoru': t.yoru, '--kasumi': t.kasumi, '--fukai': t.fukai, '--washi': t.washi, '--usuzumi': t.usuzumi,
      '--sakura': accent, '--pop': t.pop, '--panel': t.panel, '--err': err,
      '--washi-rgb': rgbStr(t.washi), '--sakura-rgb': rgbStr(accent), '--fukai-rgb': rgbStr(t.fukai), '--yoru-rgb': rgbStr(t.yoru),
      '--kasumi-rgb': rgbStr(t.kasumi), '--pop-rgb': rgbStr(t.pop), '--panel-rgb': rgbStr(t.panel)
    };
    // Blütenfarben: Akzent, heller und dunkler
    const scene = {
      sky: t.sky, moon: t.moon, hill: t.hill, branch: t.branch, star: t.dark ? '#EEE7E2' : '#FFFFFF',
      petals: [accent, mix(accent, '#FFFFFF', .45), mix(accent, t.dark ? '#7A1E3C' : '#5A1028', .35)],
      center: mix(accent, '#5A1028', .55),
      // Was auf der Startseite fällt: Blüten, Glühwürmchen, Ahornblätter oder Schnee
      fall: season === 'summer' ? 'fireflies' : season === 'autumn' ? 'leaves' : season === 'winter' ? 'snow' : 'petals',
      night
    };
    return { id: auto ? 'jahreszeit' : t.id, label: t.label, dark: t.dark, accent, colors: { ...t, accent }, vars, scene };
  }

  /** Setzt die Farben als CSS-Variablen (z. B. auf document.documentElement) */
  function apply(el, prefs) {
    const r = resolve(prefs);
    for (const [k, v] of Object.entries(r.vars)) el.style.setProperty(k, v);
    el.style.colorScheme = r.dark ? 'dark' : 'light';
    return r;
  }

  const list = THEMES.map(t => ({ id: t.id, label: t.label, accent: t.accent, yoru: t.yoru }));
  list.splice(1, 0, { id: 'jahreszeit', label: 'Jahreszeiten – wechselt von selbst', accent: BY_ID[SEASONS[seasonOf()]].accent, yoru: BY_ID[SEASONS[seasonOf()]].yoru });
  const api = { list, resolve, apply, isHex, seasonOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SakuraThemes = api;
})(this);
