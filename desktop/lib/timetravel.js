// Zeitreise: auf Wunsch frühere Stände besuchter Seiten als MHTML-Datei aufheben (nur auf diesem PC).
// Höchstens ein Stand pro Seite alle 12 Stunden, höchstens 20 pro Seite, insgesamt höchstens 500 MB –
// die ältesten Stände fallen zuerst weg.
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const GAP = 12 * 3600e3, PER_URL = 20, MAX_BYTES = 500 * 1024 * 1024;
// Keine Stände von Anmelde-, Bank- und Bezahlseiten oder privaten Postfächern
const SKIP = /(^|\.)(accounts\.google\.com|login\.|signin\.|auth\.|paypal\.com|klarna\.com|mail\.google\.com|outlook\.(live|office)\.com|web\.whatsapp\.com|banking\.|sparkasse\.de|volksbank|commerzbank\.de|dkb\.de|ing\.de|n26\.com|comdirect\.de|postbank\.de|deutsche-bank\.de)/i;

class TimeTravel {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'index.json');
    try { this.items = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { this.items = []; }
    if (!Array.isArray(this.items)) this.items = [];
  }
  saveIndex() { fs.mkdirSync(this.dir, { recursive: true }); fs.writeFileSync(this.file, JSON.stringify(this.items)); }
  static keyOf(url) { return String(url).replace(/#.*$/, ''); }

  /** Lohnt sich ein neuer Stand? */
  wants(url, now = Date.now()) {
    let u;
    try { u = new URL(url); } catch { return false; }
    if (!/^https?:$/.test(u.protocol) || SKIP.test(u.hostname)) return false;
    const key = TimeTravel.keyOf(url);
    const last = this.items.filter(x => x.url === key).sort((a, b) => b.at - a.at)[0];
    return !last || now - last.at >= GAP;
  }
  /** Pfad für einen neuen Stand (die Datei schreibt der Aufrufer, z. B. webContents.savePage) */
  newFile() {
    fs.mkdirSync(this.dir, { recursive: true });
    return path.join(this.dir, Date.now() + '-' + crypto.randomBytes(4).toString('hex') + '.mhtml');
  }
  add(url, title, file, now = Date.now()) {
    let size = 0;
    try { size = fs.statSync(file).size; } catch { return null; }
    const it = { id: path.basename(file, '.mhtml'), url: TimeTravel.keyOf(url), title: String(title || url).slice(0, 300), at: now, size };
    this.items.push(it);
    this.prune();
    this.saveIndex();
    return it;
  }
  prune() {
    const drop = new Set();
    const byUrl = new Map();
    for (const x of this.items) { if (!byUrl.has(x.url)) byUrl.set(x.url, []); byUrl.get(x.url).push(x); }
    for (const list of byUrl.values()) list.sort((a, b) => b.at - a.at).slice(PER_URL).forEach(x => drop.add(x));
    let total = 0;
    for (const x of [...this.items].sort((a, b) => b.at - a.at)) { if (drop.has(x)) continue; total += x.size; if (total > MAX_BYTES) drop.add(x); }
    for (const x of drop) this.unlink(x);
    this.items = this.items.filter(x => !drop.has(x));
  }
  unlink(x) { try { fs.unlinkSync(this.pathOf(x)); } catch {} }
  pathOf(x) { return path.join(this.dir, x.id + '.mhtml'); }
  find(id) { return this.items.find(x => x.id === String(id)) || null; }
  /** Stände einer Seite (neueste zuerst) oder, ohne url, die neuesten insgesamt */
  list(url, limit = 200) {
    const key = url ? TimeTravel.keyOf(url) : null;
    return this.items.filter(x => !key || x.url === key).sort((a, b) => b.at - a.at).slice(0, limit);
  }
  remove(id) { const x = this.find(id); if (x) { this.unlink(x); this.items = this.items.filter(y => y !== x); this.saveIndex(); } }
  clear() { for (const x of this.items) this.unlink(x); this.items = []; this.saveIndex(); }
  get bytes() { return this.items.reduce((n, x) => n + x.size, 0); }
}

module.exports = { TimeTravel, GAP, SKIP };
