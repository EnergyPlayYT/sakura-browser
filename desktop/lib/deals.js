// Gaming-Deals: aktuelle Gratis-Spiele (Epic, Steam, GOG, Prime Gaming …) über die öffentliche GamerPower-Liste.
// Gleiche Regeln wie GameDeals in android/…/Extras.kt.
const API = 'https://www.gamerpower.com/api/giveaways?type=game&sort-by=date';
const STORES = /epic|steam|gog|prime|ubisoft|ea app|origin|itch/i;

/** Rohdaten → höchstens 6 Spiele, die bald enden zuerst */
function normalize(list, now = Date.now()) {
  if (!Array.isArray(list)) return [];
  return list
    .filter(g => g && g.title && /^https:\/\//.test(g.open_giveaway_url || g.gamerpower_url || '') && STORES.test(g.platforms || '') && g.status !== 'Expired')
    .map(g => {
      const end = Date.parse(String(g.end_date || '').replace(' ', 'T'));
      return {
        id: String(g.id), title: String(g.title).replace(/\s*\((Epic Games|Steam|GOG|Prime Gaming)\)?\s*(Giveaway)?$/i, '').replace(/\s+Giveaway$/i, '').slice(0, 80),
        store: (String(g.platforms).match(STORES) || [''])[0].replace(/^./, c => c.toUpperCase()).replace('Gog', 'GOG').replace('Ea app', 'EA'),
        worth: /^\$\d/.test(g.worth || '') ? String(g.worth) : '',
        end: isFinite(end) && end > now ? end : 0,
        url: String(g.open_giveaway_url || g.gamerpower_url),
        image: /^https:\/\//.test(g.thumbnail || '') ? String(g.thumbnail) : ''
      };
    })
    .sort((a, b) => (a.end || 9e15) - (b.end || 9e15))
    .slice(0, 6);
}

let cache = { at: 0, list: [] };
async function gameDeals(fetch, now = Date.now()) {
  if (now - cache.at < 3 * 3600e3 && cache.list.length) return cache.list;
  const r = await fetch(API, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('Die Liste der Gratis-Spiele ist gerade nicht erreichbar.');
  cache = { at: now, list: normalize(await r.json(), now) };
  return cache.list;
}

module.exports = { gameDeals, normalize };
