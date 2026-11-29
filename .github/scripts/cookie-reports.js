// Wöchentlich: gemeldete Seiten (Cookie-Banner nicht abgelehnt) vom Sakura-Server holen und in
// desktop/assets/cookie-reject.js (und die Android-Kopie) eintragen. Dort arbeitet Sakura dann gründlicher.
// Ausgabe: neue Seiten (eine pro Zeile) in neu.txt – leer, wenn nichts dazukam.
const fs = require('fs');
const FILES = ['desktop/assets/cookie-reject.js', 'android/app/src/main/assets/cookie-reject.js'];
const HOST = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const MARK = /\/\*HARD-START\*\/([\s\S]*?)\/\*HARD-END\*\//;

function merge(src, hosts) {
  const m = MARK.exec(src);
  if (!m) throw new Error('Markierung HARD-START/HARD-END fehlt');
  const old = JSON.parse('[' + m[1].trim().replace(/,\s*$/, '') + ']');
  const all = [...new Set([...old, ...hosts])].filter(h => HOST.test(h)).sort().slice(0, 3000);
  const added = all.filter(h => !old.includes(h));
  const body = all.length ? '\n    ' + all.map(h => JSON.stringify(h)).join(',\n    ') + '\n  ' : ' ';
  return { text: src.replace(MARK, `/*HARD-START*/${body}/*HARD-END*/`), added };
}

async function main() {
  const r = await fetch(process.env.REPORT_URL || 'https://sakura-sync.netlify.app/api/report');
  if (!r.ok) throw new Error('Server antwortet nicht: ' + r.status);
  const d = await r.json();
  const hosts = (d.hosts || []).map(x => String(x.host || '').toLowerCase()).filter(h => HOST.test(h));
  let added = [];
  for (const f of FILES) {
    if (!fs.existsSync(f)) continue;
    const res = merge(fs.readFileSync(f, 'utf8'), hosts);
    fs.writeFileSync(f, res.text);
    if (f.startsWith('desktop')) added = res.added;
  }
  fs.writeFileSync('neu.txt', added.join('\n'));
  console.log(`${hosts.length} gemeldete Seiten, ${added.length} neu eingetragen`);
}

if (require.main === module) main().catch(e => { console.error(e.message); fs.writeFileSync('neu.txt', ''); });
module.exports = { merge };
