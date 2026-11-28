// Gemeinsam schauen: Videos mit Freunden synchron abspielen.
// Nachrichten laufen über den freien Dienst ntfy.sh – vorher mit einem Schlüssel aus dem Raum-Code verschlüsselt
// (AES-256-GCM). ntfy sieht nur einen zufälligen Kanalnamen und Datensalat, nie Video, Zeit oder Code.
const crypto = require('crypto');

const SERVER = 'https://ntfy.sh';
const ABC = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'; // ohne 0/O, 1/I/L
function newCode() { return Array.from(crypto.randomBytes(8), b => ABC[b % ABC.length]).join('').replace(/^(.{4})/, '$1-'); }
function normCode(c) { const s = String(c || '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1'); return /^[0-9A-Z]{8}$/.test(s) ? s.slice(0, 4) + '-' + s.slice(4) : null; }
function derive(code) {
  const c = normCode(code);
  if (!c) return null;
  const raw = c.replace('-', '');
  return {
    code: c,
    topic: 'sakura_' + crypto.createHash('sha256').update('sakura-watch-topic:' + raw).digest('hex').slice(0, 32),
    key: crypto.createHash('sha256').update('sakura-watch-key:' + raw).digest()
  };
}
function seal(key, obj) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return 'w1:' + Buffer.concat([iv, c.getAuthTag(), enc]).toString('base64');
}
function open(key, text) {
  try {
    if (!String(text).startsWith('w1:')) return null;
    const b = Buffer.from(String(text).slice(3), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch { return null; }
}

/** Wo sollte das Video jetzt sein? (Absender-Zeit + vergangene Zeit, wenn es läuft) */
function expectedTime(s, now = Date.now()) {
  if (!s || typeof s.time !== 'number') return null;
  return s.playing ? s.time + Math.max(0, now - (s.at || now)) / 1000 * (s.rate || 1) : s.time;
}
/** Was muss das eigene Video tun, um zum fremden Stand zu passen? */
function plan(local, remote, now = Date.now()) {
  const want = expectedTime(remote, now);
  if (want == null) return null;
  const p = {};
  if (remote.playing !== local.playing) p.playing = remote.playing;
  if (local.time == null || Math.abs(local.time - want) > 1.5) p.time = want;
  if (remote.rate && remote.rate !== (local.rate || 1)) p.rate = remote.rate;
  return Object.keys(p).length ? p : null;
}

/** Ein Raum: abonniert den Kanal (Server-Sent Events) und verschickt verschlüsselte Nachrichten */
class Party {
  constructor({ code, fetch, onMessage, onStatus, server = SERVER }) {
    const d = derive(code);
    if (!d) throw new Error('Der Raum-Code stimmt nicht. Er hat 8 Zeichen, z. B. K7QM-4ZX9.');
    Object.assign(this, d, { fetch, onMessage, onStatus, server, id: crypto.randomBytes(6).toString('hex'), closed: false, peers: new Map() });
  }
  async send(msg) {
    if (this.closed) return;
    const body = seal(this.key, { ...msg, from: this.id, at: Date.now() });
    const r = await this.fetch(`${this.server}/${this.topic}`, { method: 'POST', body, headers: { 'Content-Type': 'text/plain' } }).catch(() => null);
    if (r && r.status === 429) this.onStatus && this.onStatus('Zu viele Nachrichten – kurz warten.');
  }
  /** Eingehende Rohnachricht (ein Ereignis des Kanals) verarbeiten */
  receive(raw) {
    let ev; try { ev = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return; }
    if (!ev || ev.event !== 'message' || typeof ev.message !== 'string') return;
    const m = open(this.key, ev.message);
    if (!m || m.from === this.id) return;
    this.peers.set(m.from, Date.now());
    if (m.t === 'bye') this.peers.delete(m.from);
    this.onMessage && this.onMessage(m);
  }
  get people() { const cut = Date.now() - 45000; for (const [k, t] of this.peers) if (t < cut) this.peers.delete(k); return this.peers.size + 1; }
  /** Kanal lesen, bis der Raum geschlossen wird (mit Neuverbindung) */
  async listen() {
    while (!this.closed) {
      this.ctrl = new AbortController();
      try {
        const r = await this.fetch(`${this.server}/${this.topic}/json?since=30s`, { signal: this.ctrl.signal });
        if (!r.ok || !r.body) throw new Error('status ' + r.status);
        this.onStatus && this.onStatus('');
        const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let i; while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (line) this.receive(line); }
        }
      } catch (e) {
        if (this.closed) return;
        this.onStatus && this.onStatus('Verbindung unterbrochen – verbinde neu …');
        await new Promise(r => setTimeout(r, 3000));
      }
    }
  }
  close() { if (this.closed) return; this.send({ t: 'bye' }).catch(() => {}); this.closed = true; try { this.ctrl && this.ctrl.abort(); } catch {} }
}

module.exports = { Party, newCode, normCode, derive, seal, open, plan, expectedTime };
