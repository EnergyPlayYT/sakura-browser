// Wegwerf-E-Mail über mail.tm (kostenlos, ohne Anmeldung): Adresse erzeugen, Posteingang lesen.
// Zugangsdaten der Adresse bleiben nur auf diesem PC (store.data.tempMail).
// Zwei baugleiche Dienste: lehnt einer ab, nimmt Sakura den anderen
const APIS = ['https://api.mail.tm', 'https://api.mail.gw'];
// Dritter Dienst, wenn beide nicht wollen: Guerrilla Mail – Adresse ohne Konto, nur mit Sitzungsschlüssel
const GM = 'https://api.guerrillamail.com/ajax.php';
const crypto = require('crypto');
const rnd = (n, abc) => Array.from(crypto.randomBytes(n), b => abc[b % abc.length]).join('');

/** HTML der Mail für die Anzeige: Skripte, Rahmen, Formular-Ziele und Weiterleitungen entfernen (angezeigt wird zusätzlich
 * in einem abgeschotteten Rahmen ohne Skripte). Zu groß → nur Text. */
function mailHtml(html) {
  html = String(html || '');
  if (!html.trim() || html.length > 400000) return '';
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<(iframe|frame|frameset|object|embed|applet)\b[\s\S]*?(<\/\1>|>)/gi, '').replace(/<\/(iframe|frame|frameset|object|embed|applet)\s*>/gi, '')
    .replace(/<meta[^>]+http-equiv[^>]*>/gi, '').replace(/<base\b[^>]*>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["']?)\s*javascript:[^"'\s>]*\2/gi, '$1="#"');
}
/** Bilder blockieren (Zählpixel): Bildquellen und CSS-Adressen unschädlich machen; zählt, wie viele es waren */
function blockImages(html) {
  let n = 0;
  const out = String(html || '')
    .replace(/(<img\b[^>]*?)\s(src|srcset)\s*=/gi, (m, a, b) => { n++; return `${a} data-sakura-${b}=`; })
    .replace(/\sbackground\s*=\s*("[^"]*"|'[^']*')/gi, () => { n++; return ''; })
    .replace(/url\(\s*(['"]?)(?!data:)[^)]*\1\s*\)/gi, () => { n++; return 'none'; })
    .replace(/@import[^;]+;/gi, '');
  return { html: out, blocked: n };
}

class TempMail {
  constructor({ store, fetch }) { this.store = store; this.fetch = fetch; }
  get acc() { const a = this.store.data.tempMail; return a && a.address ? a : null; }
  async json(path, opt = {}) {
    const headers = { Accept: 'application/json', 'Content-Type': 'application/json', ...(opt.token ? { Authorization: 'Bearer ' + opt.token } : {}) };
    const api = opt.api || (this.acc && this.acc.api) || APIS[0];
    const req = () => this.fetch(api + path, { method: opt.method || 'GET', headers, body: opt.body ? JSON.stringify(opt.body) : undefined });
    let r;
    try { r = await req(); } catch (e) {
      // Netz-Aussetzer: einmal kurz warten und noch einmal versuchen, dann verständlich melden
      await new Promise(res => setTimeout(res, 800));
      try { r = await req(); } catch (e2) {
        const why = String((e2 && e2.message) || e2 || '').replace(/\s+/g, ' ').slice(0, 160);
        throw new Error('Keine Verbindung zum E-Mail-Dienst – prüf dein Internet und versuch es gleich noch einmal.' + (why ? ` (${new URL(api).host}: ${why})` : ''));
      }
    }
    if (r.status === 401 && opt.retry !== false && this.acc) { await this.login(); return this.json(path, { ...opt, token: this.acc.token, retry: false }); }
    if (!r.ok) throw new Error(r.status === 429 ? 'Zu viele Anfragen – warte kurz und versuch es noch einmal.' : 'Der E-Mail-Dienst antwortet gerade nicht (' + r.status + ').');
    return r.status === 204 ? null : r.json();
  }
  async login() {
    const a = this.acc;
    const t = await this.json('/token', { method: 'POST', body: { address: a.address, password: a.password }, retry: false, api: a.api });
    a.token = t.token;
    this.store.save();
  }
  /** Neue Adresse anlegen (ersetzt die alte) */
  async create(avoid) {
    // Zugang, der zuletzt nicht antwortete, nur noch als letzten Versuch
    avoid = avoid || (this.down && Date.now() - this.down.at < 30 * 60e3 ? this.down.api : null);
    const errs = [];
    for (const api of APIS.filter(x => x !== avoid).concat(avoid ? [avoid] : [], [GM])) {
      try { return await this.createAt(api); } catch (e) {
        if (/^Keine Verbindung/.test(e.message)) this.down = { api, at: Date.now() };
        // bei welchem Dienst es hakt, steht vorne dran
        errs.push(/^Keine Verbindung/.test(e.message) ? e : new Error(new URL(api).host + ': ' + e.message));
      }
    }
    // alle Gründe nennen, nicht nur den letzten
    if (errs.length > 1) throw new Error(errs.map(e => e.message).filter((m, i, a) => a.indexOf(m) === i).join(' · '));
    throw errs[0];
  }
  /** Guerrilla Mail: einfache Abrufe mit Sitzungsschlüssel (sid_token) */
  async gm(params) {
    const url = GM + '?' + new URLSearchParams({ ...params, agent: 'Sakura' });
    let r;
    try { r = await this.fetch(url, { headers: { Accept: 'application/json' } }); } catch (e) {
      await new Promise(res => setTimeout(res, this.fast ? 1 : 800));
      try { r = await this.fetch(url, { headers: { Accept: 'application/json' } }); } catch (e2) {
        throw new Error('Keine Verbindung zum E-Mail-Dienst – prüf dein Internet und versuch es gleich noch einmal. (api.guerrillamail.com: ' + String(e2 && e2.message || e2).slice(0, 120) + ')');
      }
    }
    if (!r.ok) throw new Error('Der E-Mail-Dienst antwortet gerade nicht (' + r.status + ').');
    return r.json();
  }
  async createGuerrilla() {
    const d = await this.gm({ f: 'get_email_address', lang: 'de' });
    if (!d || !d.email_addr || !d.sid_token) throw new Error('Der E-Mail-Dienst hat gerade keine Adressen frei.');
    this.store.data.tempMail = { address: String(d.email_addr), kind: 'guerrilla', api: GM, sid: String(d.sid_token), createdAt: Date.now() };
    this.store.save();
    return this.info();
  }
  async createAt(api) {
    if (api === GM) return this.createGuerrilla();
    const d = await this.json('/domains', { api });
    const list = (d && (d['hydra:member'] || d.member || d)) || [];
    const ok = (Array.isArray(list) ? list : []).filter(x => x && x.domain && x.isActive !== false && x.isPrivate !== true);
    const domain = ok.map(x => x.domain)[0];
    if (!domain) throw new Error('Der E-Mail-Dienst hat gerade keine Adressen frei.');
    const address = `sakura.${rnd(10, 'abcdefghijkmnpqrstuvwxyz23456789')}@${domain}`;
    const password = rnd(24, 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789');
    await this.json('/accounts', { method: 'POST', body: { address, password }, retry: false, api });
    const prev = this.store.data.tempMail;
    this.store.data.tempMail = { address, password, token: '', createdAt: Date.now(), api };
    // Ein frisch angelegtes Konto kennt der Dienst manchmal erst nach ein paar Sekunden (Anmeldung → 401): kurz warten, erneut
    let err = null;
    for (const wait of [0, 1500, 3000, 5000]) {
      if (wait) await new Promise(r => setTimeout(r, this.fast ? 1 : wait));
      try { await this.login(); err = null; break; } catch (e) { err = e; if (!/\(401\)/.test(e.message)) break; }
    }
    if (err) { this.store.data.tempMail = prev; throw err; }
    this.store.save();
    return this.info();
  }
  info() { const a = this.acc; return a ? { address: a.address, createdAt: a.createdAt } : null; }
  async inbox() {
    const a = this.acc;
    if (!a) return [];
    if (a.kind === 'guerrilla') {
      const g = await this.gm({ f: 'get_email_list', offset: 0, sid_token: a.sid });
      if (g && g.sid_token) a.sid = String(g.sid_token);
      // Sitzung abgelaufen → Guerrilla vergibt eine neue Adresse
      if (g && g.email && g.email !== a.address) { a.address = String(g.email); this.renewed = 'expired'; }
      this.store.save();
      return (Array.isArray(g && g.list) ? g.list : []).slice(0, 50).map(m => ({
        id: String(m.mail_id || ''), from: String(m.mail_from || ''), subject: String(m.mail_subject || '(ohne Betreff)'),
        intro: String(m.mail_excerpt || ''), at: Number(m.mail_timestamp) * 1000 || 0, seen: String(m.mail_read) === '1'
      }));
    }
    let d;
    try {
      if (!a.token) await this.login();
      d = await this.json('/messages', { token: this.acc.token });
    } catch (e) {
      // Adresse gibt es beim Dienst nicht mehr (Anmeldung abgelehnt): neue anlegen statt Fehler zeigen
      if (/\(401\)/.test(e.message)) { await this.create(); this.renewed = 'expired'; return []; }
      // Zugang der Adresse nicht erreichbar: mail.tm und mail.gw teilen sich die Adressen – erst dieselbe Adresse
      // über den anderen Zugang anmelden (Post bleibt), sonst neue Adresse beim anderen Dienst
      if (/^Keine Verbindung/.test(e.message)) {
        const dead = a.api || APIS[0];
        this.down = { api: dead, at: Date.now() };
        const tries = [];
        for (const api of APIS.filter(x => x !== dead)) {
          try {
            const t = await this.json('/token', { method: 'POST', body: { address: a.address, password: a.password }, retry: false, api });
            if (t && t.token) {
              a.api = api; a.token = t.token; this.store.save();
              d = await this.json('/messages', { token: a.token });
              return this.list(d);
            }
          } catch (x) { tries.push(new URL(api).host + ': ' + x.message); }
        }
        const prev = this.store.data.tempMail;
        let why = '';
        try { await this.create(dead); } catch (e2) { why = e2.message; }
        if (this.acc && this.acc.api !== dead) { this.renewed = 'down'; return []; }
        this.store.data.tempMail = prev; this.store.save();
        throw new Error([e.message, ...tries, why].filter((m, i, l) => m && l.indexOf(m) === i).join(' · '));
      }
      throw e;
    }
    return this.list(d);
  }
  list(d) {
    const list = (d && (d['hydra:member'] || d.member || d)) || [];
    return (Array.isArray(list) ? list : []).slice(0, 50).map(m => ({
      id: String(m.id || ''), from: String((m.from && (m.from.name || m.from.address)) || ''), subject: String(m.subject || '(ohne Betreff)'),
      intro: String(m.intro || ''), at: Date.parse(m.createdAt) || 0, seen: !!m.seen
    }));
  }
  async message(id) {
    if (!this.acc || !/^[\w-]{1,64}$/.test(String(id))) return null;
    if (this.acc.kind === 'guerrilla') {
      const g = await this.gm({ f: 'fetch_email', email_id: String(id), sid_token: this.acc.sid });
      if (!g || !g.mail_id) return null;
      const html = String(g.mail_body || '');
      const text = html.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, '').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').trim();
      const hrefs = [...html.matchAll(/href="(https?:\/\/[^"]+)"/gi)].map(x => x[1].replace(/&amp;/g, '&'));
      const links = [...new Set([...hrefs, ...(text.match(/https?:\/\/[^\s<>"')\]]+/g) || [])])].slice(0, 20);
      return { id: String(g.mail_id), from: String(g.mail_from || ''), subject: String(g.mail_subject || ''), text: text.slice(0, 20000), links, html: mailHtml(html) };
    }
    const m = await this.json('/messages/' + id, { token: this.acc.token });
    // nur Text – HTML-Mails werden nicht als Seite angezeigt
    const text = String(m.text || '').trim() || String((m.html && m.html.join ? m.html.join('\n') : m.html) || '').replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/[ \t]+/g, ' ').trim();
    const html = String((m.html && m.html.join ? m.html.join('\n') : m.html) || '');
    const hrefs = [...html.matchAll(/href="(https?:\/\/[^"]+)"/gi)].map(x => x[1].replace(/&amp;/g, '&'));
    const links = [...new Set([...hrefs, ...(text.match(/https?:\/\/[^\s<>"')\]]+/g) || [])])].slice(0, 20);
    return { id: String(m.id), from: String((m.from && m.from.address) || ''), subject: String(m.subject || ''), text: text.slice(0, 20000), links, html: mailHtml(html) };
  }
  forget() { delete this.store.data.tempMail; this.store.save(); }
}

module.exports = { blockImages, mailHtml, TempMail };
