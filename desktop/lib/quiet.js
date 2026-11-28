// Ruhemodus: zu festen Zeiten Benachrichtigungen sammeln statt zeigen, ruhigere Farben, Pausen-Erinnerung.
// Benachrichtigungs-Zentrale: Protokoll aller Webseiten-Benachrichtigungen, einzelne Seiten stummschalten.
const time = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '') ? v : null;
const minutes = hhmm => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

function normalize(c) {
  c = c && typeof c === 'object' ? c : {};
  return { on: c.on === true, from: time(c.from) || '22:00', to: time(c.to) || '07:00', pause: [0, 30, 45, 60, 90].includes(Number(c.pause)) ? Number(c.pause) : 0 };
}
/** Ist gerade Ruhezeit? (auch über Mitternacht) */
function active(c, now = Date.now()) {
  c = normalize(c);
  if (!c.on) return false;
  const d = new Date(now), cur = d.getHours() * 60 + d.getMinutes(), a = minutes(c.from), b = minutes(c.to);
  return a === b ? true : a < b ? cur >= a && cur < b : cur >= a || cur < b;
}

const LOG_MAX = 200;
class NotifyCenter {
  constructor(store) { this.store = store; }
  get log() { if (!Array.isArray(this.store.data.notifyLog)) this.store.data.notifyLog = []; return this.store.data.notifyLog; }
  get muted() { if (!Array.isArray(this.store.data.notifyMuted)) this.store.data.notifyMuted = []; return this.store.data.notifyMuted; }
  /** Eine Benachrichtigung einer Seite: protokollieren, Ergebnis = zeigen ja/nein */
  add(host, n, quiet = false) {
    host = String(host || '').replace(/^www\./, '').slice(0, 200);
    const muted = this.muted.includes(host);
    const show = !muted && !quiet;
    this.log.unshift({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), host, title: String(n.title || '').slice(0, 200), body: String(n.body || '').slice(0, 500), at: Date.now(), shown: show, why: muted ? 'stumm' : quiet ? 'ruhe' : '' });
    if (this.log.length > LOG_MAX) this.log.length = LOG_MAX;
    this.store.save();
    return show;
  }
  setMuted(host, on) {
    host = String(host || '').replace(/^www\./, '');
    const m = this.muted.filter(h => h !== host);
    if (on && host) m.push(host);
    this.store.data.notifyMuted = m; this.store.save();
  }
  clear() { this.store.data.notifyLog = []; this.store.save(); }
  list() { return { log: this.log.slice(), muted: this.muted.slice() }; }
}

module.exports = { normalize, active, NotifyCenter };
