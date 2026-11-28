// Lesezeichen aufräumen: doppelte Einträge (gleiche Seite, auch mit/ohne www, Schrägstrich, Tracking-Anhängsel) und tote Links finden.
/** Vergleichsform einer Adresse */
function normUrl(u) {
  try {
    const x = new URL(u);
    x.hash = '';
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|ref$|ref_src$|si$)/i.test(k)) x.searchParams.delete(k);
    const host = x.hostname.toLowerCase().replace(/^www\./, '');
    const p = x.pathname.replace(/\/+$/, '') || '';
    return (x.protocol === 'http:' ? 'https:' : x.protocol) + '//' + host + (x.port ? ':' + x.port : '') + p + (x.search || '');
  } catch { return String(u || ''); }
}
/** Gruppen gleicher Seiten: { keep, remove: [...] } – behalten wird das älteste (meist mit Ordner/Namen gepflegt) */
function duplicates(list) {
  const m = new Map();
  for (const b of list || []) { if (!b || b.deleted || !b.url) continue; const k = normUrl(b.url); if (!m.has(k)) m.set(k, []); m.get(k).push(b); }
  return [...m.values()].filter(g => g.length > 1).map(g => {
    const s = [...g].sort((a, b) => (b.folder ? 1 : 0) - (a.folder ? 1 : 0) || (a.createdAt || 0) - (b.createdAt || 0));
    return { keep: s[0], remove: s.slice(1) };
  });
}
/** Tote Links prüfen. fetch(url, {method, signal}) → { status }. Ergebnis: [{ id, url, title, reason }] */
async function deadLinks(list, fetch, { limit = 300, parallel = 6, timeout = 8000 } = {}) {
  const todo = (list || []).filter(b => b && !b.deleted && /^https?:\/\//i.test(b.url)).slice(0, limit);
  const out = [];
  let i = 0;
  const check = async b => {
    const ask = async method => {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), timeout);
      try { return await fetch(b.url, { method, signal: ac.signal, redirect: 'follow' }); } finally { clearTimeout(t); }
    };
    try {
      let r = await ask('HEAD');
      if ([403, 405, 501].includes(r.status)) r = await ask('GET');
      if (r.status === 404 || r.status === 410) out.push({ id: b.id, url: b.url, title: b.title, reason: 'Seite gibt es nicht mehr (' + r.status + ')' });
    } catch (e) {
      const msg = String((e && (e.cause && e.cause.code)) || (e && e.message) || '');
      if (/ENOTFOUND|NAME_NOT_RESOLVED|EAI_AGAIN/i.test(msg)) out.push({ id: b.id, url: b.url, title: b.title, reason: 'Adresse existiert nicht mehr' });
      // Zeitüberschreitung, Verbindungsfehler: lieber nicht als tot melden
    }
  };
  const worker = async () => { while (i < todo.length) await check(todo[i++]); };
  await Promise.all(Array.from({ length: Math.min(parallel, todo.length) }, worker));
  return out;
}
module.exports = { normUrl, duplicates, deadLinks };
