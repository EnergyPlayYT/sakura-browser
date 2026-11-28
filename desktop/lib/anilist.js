// AniList: gesehene Anime-Folgen automatisch eintragen. Anmeldung über AniLists eigene Seite (Implicit Grant),
// Sakura bekommt nur ein Zugangs-Token – das Passwort sieht Sakura nie. Token liegt verschlüsselt (safeStorage) auf dem PC.
const CLIENT_ID = '58386';
const API = 'https://graphql.anilist.co';
const AUTH_URL = `https://anilist.co/api/v2/oauth/authorize?client_id=${CLIENT_ID}&response_type=token`;
const PIN_URL = 'https://anilist.co/api/v2/oauth/pin';
// Seiten, auf denen Sakura Folgen erkennt
const SITES = /(^|\.)(crunchyroll\.com|aniworld\.to|hianime\.to|aniwatch\.to|9anime\.\w+|gogoanime\.\w+|animeflv\.net|animationdigitalnetwork\.(fr|de)|wakanim\.tv|anime-loads\.org|animepahe\.\w+|bs\.to|s\.to)$/i;

/** Token aus der Weiterleitung: …/oauth/pin#access_token=…&expires_in=… */
function tokenFromUrl(url) {
  const m = /^https:\/\/anilist\.co\/api\/v2\/oauth\/pin#(.+)$/.exec(String(url || ''));
  if (!m) return null;
  const p = new URLSearchParams(m[1]);
  const t = p.get('access_token');
  return t ? { token: t, expires: Date.now() + (Number(p.get('expires_in')) || 31536000) * 1000 } : null;
}

/** Titel und Folge aus dem Seitentitel, z. B. „Frieren – Folge 5“, „Watch Frieren Episode 5 – …“, „One Piece E1071“ */
function parseEpisode(title) {
  let t = String(title || '').replace(/\s+/g, ' ').trim();
  t = t.replace(/^(watch|schaue?|anschauen|stream)\s+/i, '').replace(/\s*[|–—-]\s*(crunchyroll|aniworld|hianime|anime\w*|bs\.to|s\.to).*$/i, '');
  const m = /^(.*?)[\s:,–—-]*(?:\(?\s*(?:staffel|season|s)\s*(\d+)\s*\)?[\s:,–—-]*)?(?:folge|episode|ep\.?|e)\s*(\d{1,4})\b/i.exec(t);
  if (!m) return null;
  const name = m[1].replace(/[\s:,–—-]+$/, '').replace(/\s*\(?(?:staffel|season)\s*\d+\)?$/i, '').trim();
  const ep = Number(m[3]);
  if (!name || name.length < 2 || !(ep > 0)) return null;
  return { name, season: m[2] ? Number(m[2]) : 1, episode: ep };
}

class AniList {
  constructor({ store, fetch, safe }) { this.store = store; this.fetch = fetch; this.safe = safe; }
  get cfg() { return this.store.data.anilist || null; }
  get connected() { const c = this.cfg; return !!(c && c.token && (c.expires || 0) > Date.now()); }
  token() {
    const c = this.cfg; if (!c || !c.token) return null;
    try { return this.safe && c.enc ? this.safe.decryptString(Buffer.from(c.token, 'base64')) : c.token; } catch { return null; }
  }
  async gql(query, variables) {
    const tok = this.token();
    const r = await this.fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify({ query, variables }) });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 || r.status === 400 && /token/i.test(JSON.stringify(j.errors || ''))) { this.logout(); throw new Error('Die AniList-Anmeldung ist abgelaufen – bitte neu verbinden.'); }
    if (!r.ok || j.errors) throw new Error('AniList antwortet gerade nicht.');
    return j.data;
  }
  async connect({ token, expires }) {
    const canEnc = this.safe && this.safe.isEncryptionAvailable();
    this.store.data.anilist = { token: canEnc ? this.safe.encryptString(token).toString('base64') : token, enc: !!canEnc, expires, name: '' };
    try { const d = await this.gql('query { Viewer { name } }'); this.store.data.anilist.name = d.Viewer.name; } catch (e) { this.logout(); throw e; }
    this.store.save();
    return this.info();
  }
  logout() { delete this.store.data.anilist; this.store.save(); }
  info() { const c = this.cfg; return { connected: this.connected, name: c ? c.name : '', log: (this.store.data.anilistLog || []).slice(0, 20) }; }

  /** Folge gesehen: passenden Anime suchen und Fortschritt erhöhen (nie verringern) */
  async watched(pageTitle, host) {
    if (!this.connected || !SITES.test(host || '')) return null;
    const p = parseEpisode(pageTitle);
    if (!p) return null;
    const search = p.season > 1 ? `${p.name} ${p.season}` : p.name;
    const d = await this.gql(`query ($s: String) { Media(search: $s, type: ANIME) { id episodes title { romaji english } mediaListEntry { progress status } } }`, { s: search });
    const m = d && d.Media;
    if (!m) return { ok: false, text: `„${p.name}“ wurde auf AniList nicht gefunden.` };
    const title = (m.title && (m.title.english || m.title.romaji)) || p.name;
    const cur = m.mediaListEntry ? m.mediaListEntry.progress || 0 : 0;
    if (p.episode <= cur) return { ok: true, skipped: true, text: `${title}: Folge ${p.episode} steht schon auf AniList.` };
    const done = m.episodes && p.episode >= m.episodes;
    await this.gql(`mutation ($id: Int, $p: Int, $st: MediaListStatus) { SaveMediaListEntry(mediaId: $id, progress: $p, status: $st) { id progress } }`, { id: m.id, p: p.episode, st: done ? 'COMPLETED' : 'CURRENT' });
    const text = `${title}: Folge ${p.episode} auf AniList eingetragen${done ? ' – Serie abgeschlossen' : ''}.`;
    this.store.data.anilistLog = [{ at: Date.now(), text }, ...(this.store.data.anilistLog || [])].slice(0, 50);
    this.store.save();
    return { ok: true, text };
  }
}

module.exports = { AniList, parseEpisode, tokenFromUrl, AUTH_URL, PIN_URL, SITES, CLIENT_ID };
