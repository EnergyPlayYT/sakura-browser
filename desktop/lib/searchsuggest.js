// Suchvorschläge der gewählten Suchmaschine (wie bei Chrome). Alle nutzen das OpenSearch-Format: ["eingabe", ["vorschlag", …]].
// Startpage bietet keine offene Schnittstelle – dort (und in privaten Fenstern) gibt es nur Vorschläge aus Lesezeichen und Verlauf.
const URLS = {
  google: 'https://suggestqueries.google.com/complete/search?client=firefox&hl=%l&q=%s',
  duckduckgo: 'https://duckduckgo.com/ac/?type=list&q=%s',
  bing: 'https://api.bing.com/osjson.aspx?query=%s',
  ecosia: 'https://ac.ecosia.org/autocomplete?type=list&q=%s'
};

/** Adresse für die Abfrage oder null (keine Vorschläge für Adressen, sehr kurze oder sehr lange Eingaben) */
function suggestUrl(engine, q, lang = 'de') {
  const s = String(q || '').trim();
  if (s.length < 2 || s.length > 120) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(s)) return null;
  if (!/\s/.test(s) && /^[^\s/]+\.[a-z]{2,}(:\d+)?(\/.*)?$/i.test(s)) return null; // sieht aus wie eine Adresse
  const t = URLS[engine];
  return t ? t.replace('%s', encodeURIComponent(s)).replace('%l', encodeURIComponent(String(lang || 'de').slice(0, 5))) : null;
}

/** Antwort lesen → bis zu max Vorschläge (Text, ohne Doppelte, ohne die Eingabe selbst) */
function parseSuggest(text, q, max = 5) {
  let j;
  try { j = typeof text === 'string' ? JSON.parse(text) : text; } catch { return []; }
  const list = Array.isArray(j) && Array.isArray(j[1]) ? j[1] : [];
  const out = [], seen = new Set([String(q || '').trim().toLowerCase()]);
  for (const x of list) {
    const s = typeof x === 'string' ? x.trim() : '';
    if (!s || s.length > 200 || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase()); out.push(s);
    if (out.length >= max) break;
  }
  return out;
}

module.exports = { suggestUrl, parseSuggest, URLS };
