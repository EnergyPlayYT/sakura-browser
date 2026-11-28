// Profile: mehrere Nutzer auf einem PC. Jedes Profil ist ein eigener Sakura-Prozess mit eigenem Datenordner
// (Lesezeichen, Verlauf, Passwörter, Anmeldungen, Sync). Das Hauptprofil liegt wie bisher direkt im Datenordner.
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const ID = /^[a-z0-9]{6,32}$/;
const COLORS = ['sakura', 'sora', 'matcha', 'yamabuki', 'fuji', 'momiji', 'sumi'];
/** --sakura-profile=<id> aus den Startargumenten ('' = Hauptprofil) */
function fromArgv(argv) {
  for (const a of argv || []) { const m = /^--sakura-profile=([a-z0-9]+)$/.exec(String(a)); if (m && ID.test(m[1])) return m[1]; }
  return '';
}
const dirOf = (base, id) => path.join(base, 'Profile', id);

class Profiles {
  constructor(base) { this.base = base; this.file = path.join(base, 'profile.json'); }
  read() {
    try { const j = JSON.parse(fs.readFileSync(this.file, 'utf8')); return Array.isArray(j.list) ? j.list.filter(p => p && (p.id === 'main' || ID.test(p.id))) : []; } catch { return []; }
  }
  write(list) { fs.mkdirSync(this.base, { recursive: true }); fs.writeFileSync(this.file, JSON.stringify({ list })); }
  /** Alle Profile, das Hauptprofil zuerst */
  list(mainName = 'Hauptprofil') {
    const main = (this.read().find(p => p.id === 'main') || {});
    return [{ id: '', name: main.name || mainName, color: main.color || 'sakura', main: true }, ...this.read().filter(p => p.id !== 'main')];
  }
  add(name, color) {
    name = String(name || '').trim().slice(0, 30);
    if (!name) throw new Error('Gib dem Profil einen Namen.');
    const list = this.read();
    if (list.filter(p => p.id !== 'main').length >= 10) throw new Error('Höchstens 10 Profile.');
    const p = { id: crypto.randomBytes(5).toString('hex'), name, color: COLORS.includes(color) ? color : COLORS[list.length % COLORS.length], createdAt: Date.now() };
    list.push(p); this.write(list);
    return p;
  }
  update(id, patch = {}) {
    const list = this.read();
    let p = list.find(x => x.id === (id || 'main'));
    if (!p) { if (id) return null; p = { id: 'main' }; list.push(p); }
    if (typeof patch.name === 'string' && patch.name.trim()) p.name = patch.name.trim().slice(0, 30);
    if (COLORS.includes(patch.color)) p.color = patch.color;
    this.write(list);
    return p;
  }
  /** Profil und seine Daten löschen (nicht das Hauptprofil) */
  remove(id) {
    if (!ID.test(String(id))) return false;
    this.write(this.read().filter(p => p.id !== id));
    fs.rmSync(dirOf(this.base, id), { recursive: true, force: true });
    return true;
  }
  find(id) { return this.list().find(p => p.id === (id || '')) || null; }
}

module.exports = { Profiles, fromArgv, dirOf, COLORS };
