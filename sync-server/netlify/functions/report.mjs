// Sakura-Meldungen: Seiten, auf denen der Cookie-Banner nicht automatisch abgelehnt wurde.
// Gespeichert wird nur der Seitenname (z. B. "beispiel.de"), wie oft und wann gemeldet wurde – keine Nutzer, keine IP.
//   POST /api/report  { kind: "cookie", host: "beispiel.de", v: "1.0.130" }
//   GET  /api/report  → Liste für das wöchentliche Update (öffentlich: nur Seitennamen und Anzahl)
const json = (body, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": "*" }
});
const HOST = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const MAX_HOSTS = 3000;

/** Eigentliche Logik – store ist ein Netlify-Blobs-Speicher (im Test ein Nachbau) */
export async function handle(req, store) {
  if (req.method === "GET") {
    const list = (await store.get("cookie", { type: "json" })) || {};
    const hosts = Object.entries(list).map(([host, r]) => ({ host, count: r.count || 1, first: r.first || 0, last: r.last || 0 }))
      .sort((a, b) => b.count - a.count || b.last - a.last);
    return json({ kind: "cookie", hosts });
  }
  if (req.method === "POST") {
    const text = await req.text();
    if (text.length > 2000) return json({ error: "Zu groß" }, 413);
    let b; try { b = JSON.parse(text); } catch { return json({ error: "Ungültige Daten" }, 400); }
    if (!b || b.kind !== "cookie") return json({ error: "Unbekannte Meldung" }, 400);
    const host = String(b.host || "").toLowerCase().replace(/^www\./, "").trim();
    if (!HOST.test(host)) return json({ error: "Ungültige Seite" }, 400);
    const list = (await store.get("cookie", { type: "json" })) || {};
    const now = Date.now();
    const cur = list[host];
    if (!cur && Object.keys(list).length >= MAX_HOSTS) return json({ error: "Liste voll" }, 429);
    list[host] = { count: Math.min(9999, (cur ? cur.count : 0) + 1), first: cur ? cur.first : now, last: now, v: String(b.v || "").slice(0, 20) };
    await store.setJSON("cookie", list);
    return json({ ok: true });
  }
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST", "access-control-allow-headers": "content-type" } });
  return json({ error: "Nicht erlaubt" }, 405);
}

export default async (req) => {
  const { getStore } = await import("@netlify/blobs");
  return handle(req, getStore({ name: "sakura-reports", consistency: "strong" }));
};

export const config = { path: "/api/report" };
