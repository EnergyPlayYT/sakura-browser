package de.ali.sakura

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.SecureRandom
import java.util.Calendar
import java.util.Locale

/* Funktionen wie am PC (gleiche Regeln wie desktop/lib/focus.js, watch.js, timetravel.js, tempmail.js) */

// ================================================================ Fokus-Modus
object Focus {
    val DEFAULT_SITES = listOf("tiktok.com", "instagram.com", "facebook.com", "x.com", "twitter.com", "reddit.com", "snapchat.com")

    fun cleanSite(s: String): String {
        val h = s.trim().lowercase(Locale.ROOT).replace(Regex("^[a-z]+://"), "").removePrefix("www.").split('/', '?', '#')[0]
        return if (Regex("^[a-z0-9.-]+\\.[a-z]{2,}$").matches(h)) h else ""
    }

    private fun time(v: String?): String? = if (v != null && Regex("^([01]\\d|2[0-3]):[0-5]\\d$").matches(v)) v else null

    fun normalize(c: JSONObject?): JSONObject {
        val cfg = c ?: JSONObject()
        val sites = cfg.optJSONArray("sites")?.let { a -> (0 until a.length()).map { cleanSite(a.optString(it)) }.filter { it.isNotEmpty() }.take(200) } ?: DEFAULT_SITES
        val days = cfg.optJSONArray("days")?.let { a -> (0 until a.length()).map { a.optInt(it, -1) }.filter { it in 0..6 } } ?: listOf(1, 2, 3, 4, 5)
        return JSONObject().put("sites", JSONArray(sites)).put("scheduled", cfg.optBoolean("scheduled", false))
            .put("days", JSONArray(days)).put("from", time(cfg.optString("from")) ?: "08:00").put("to", time(cfg.optString("to")) ?: "15:00")
            .put("until", cfg.optLong("until", 0))
    }

    private fun minutes(hhmm: String): Int { val p = hhmm.split(":"); return p[0].toInt() * 60 + p[1].toInt() }

    /** Bis wann ist der Fokus aktiv? 0 = nicht aktiv */
    fun activeUntil(c: JSONObject?, now: Long = System.currentTimeMillis()): Long {
        val cfg = normalize(c)
        var until = if (cfg.optLong("until") > now) cfg.optLong("until") else 0L
        if (cfg.optBoolean("scheduled")) {
            val cal = Calendar.getInstance().apply { timeInMillis = now }
            val cur = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
            val a = minutes(cfg.optString("from")); val b = minutes(cfg.optString("to"))
            val inRange = if (a < b) cur in a until b else cur >= a || cur < b
            val dow = cal.get(Calendar.DAY_OF_WEEK) - 1 // 0 = Sonntag wie in JavaScript
            val day = if (a < b || cur >= a) dow else (dow + 6) % 7
            val days = cfg.optJSONArray("days")!!
            if (inRange && (0 until days.length()).any { days.optInt(it) == day }) {
                val end = Calendar.getInstance().apply { timeInMillis = now; set(Calendar.HOUR_OF_DAY, b / 60); set(Calendar.MINUTE, b % 60); set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0) }
                if (end.timeInMillis <= now) end.add(Calendar.DAY_OF_MONTH, 1)
                until = maxOf(until, end.timeInMillis)
            }
        }
        return until
    }

    fun blocks(host: String?, c: JSONObject?, now: Long = System.currentTimeMillis()): Boolean {
        val h = host?.lowercase(Locale.ROOT)?.removePrefix("www.") ?: return false
        if (activeUntil(c, now) == 0L) return false
        val sites = normalize(c).optJSONArray("sites")!!
        return (0 until sites.length()).any { val s = sites.optString(it); h == s || h.endsWith(".$s") }
    }
}

// ================================================================ Preiswecker
class Watches(private val store: Store) {
    private fun all(): JSONArray = store.data.optJSONArray("watches") ?: JSONArray().also { store.data.put("watches", it) }
    private fun objects() = SyncModel.objects(all())

    fun find(url: String) = objects().firstOrNull { it.optString("url") == url }
    fun has(url: String) = find(url) != null

    fun list(): JSONArray = JSONArray(objects().map { w ->
        val h = w.optJSONArray("history") ?: JSONArray()
        val prices = (0 until h.length()).mapNotNull { h.optJSONObject(it)?.takeIf { p -> p.has("price") && !p.isNull("price") }?.optDouble("price") }
        val cur = w.optString("currency")
        JSONObject(w.toString()).put("priceText", fmt(w.opt("price"), cur)).put("lowText", fmt(prices.minOrNull(), cur))
            .put("low", prices.minOrNull() ?: JSONObject.NULL)
    })

    /** Neue Beobachtung aus dem Ergebnis von watch.js; null = ok, sonst Fehlertext */
    fun add(url: String, r: JSONObject): String? {
        if (!url.startsWith("http")) return "Nur Webseiten lassen sich beobachten."
        if (r.isNull("price") && r.isNull("available")) return "Auf dieser Seite wurde kein Preis und keine Verfügbarkeit gefunden."
        if (has(url)) return null
        if (all().length() >= 100) return "Du beobachtest schon 100 Seiten."
        val now = System.currentTimeMillis()
        all().put(JSONObject().put("id", SyncModel.newId()).put("url", url).put("title", r.optString("title").ifBlank { url }.take(200))
            .put("price", r.opt("price") ?: JSONObject.NULL).put("currency", r.optString("currency")).put("available", r.opt("available") ?: JSONObject.NULL)
            .put("addedAt", now).put("lastCheck", now)
            .put("history", JSONArray().put(JSONObject().put("at", now).put("price", r.opt("price") ?: JSONObject.NULL).put("available", r.opt("available") ?: JSONObject.NULL))))
        store.save()
        return null
    }

    fun remove(id: String) { store.data.put("watches", JSONArray(objects().filter { it.optString("id") != id })); store.save() }

    fun setTarget(id: String, value: String) {
        val w = objects().firstOrNull { it.optString("id") == id } ?: return
        val p = value.replace(",", ".").trim().toDoubleOrNull()
        if (p != null && p > 0) w.put("target", Math.round(p * 100) / 100.0) else w.remove("target")
        store.save()
    }

    fun due(hours: Int = 3): List<JSONObject> = objects().filter { System.currentTimeMillis() - it.optLong("lastCheck") >= hours * 3_600_000L }

    /** Neues Ergebnis eintragen; liefert den Text für eine Nachricht oder null */
    fun update(w: JSONObject, r: JSONObject?): String? {
        val now = System.currentTimeMillis()
        w.put("lastCheck", now)
        if (r == null || (r.isNull("price") && r.isNull("available"))) { w.put("error", "Preis nicht gefunden"); store.save(); return null }
        w.put("error", "")
        val oldPrice = if (w.isNull("price")) null else w.optDouble("price")
        val newPrice = if (r.isNull("price")) null else r.optDouble("price")
        val oldAvail = if (w.isNull("available")) null else w.optBoolean("available")
        val newAvail = if (r.isNull("available")) null else r.optBoolean("available")
        val cur = r.optString("currency").ifBlank { w.optString("currency") }
        var kind: String? = null; var text: String? = null
        if (oldAvail == false && newAvail == true) { kind = "back"; text = "Wieder verfügbar" + (newPrice?.let { " – " + fmt(it, cur) } ?: "") }
        else if (oldPrice != null && newPrice != null && Math.abs(oldPrice - newPrice) >= 0.01) {
            val down = newPrice < oldPrice
            kind = if (down) "down" else "up"
            text = I18n.t(if (down) "Preis gesunken: {0} → {1}" else "Preis gestiegen: {0} → {1}", fmt(oldPrice, cur), fmt(newPrice, cur))
        } else if (oldAvail == true && newAvail == false) { kind = "gone"; text = "Nicht mehr verfügbar" }
        if (newPrice != null) w.put("price", newPrice)
        if (cur.isNotBlank()) w.put("currency", cur)
        if (newAvail != null) w.put("available", newAvail)
        val h = w.optJSONArray("history") ?: JSONArray().also { w.put("history", it) }
        val last = h.optJSONObject(h.length() - 1)
        if (kind != null || last == null || now - last.optLong("at") > 20 * 3_600_000L) {
            h.put(JSONObject().put("at", now).put("price", newPrice ?: JSONObject.NULL).put("available", newAvail ?: JSONObject.NULL))
            while (h.length() > 120) h.remove(0)
        }
        var notify: String? = null
        if (kind != null) {
            val target = if (w.has("target")) w.optDouble("target") else null
            if (kind == "down" && target != null && newPrice != null && newPrice <= target) text = "Wunschpreis erreicht: " + fmt(newPrice, cur)
            w.put("last", JSONObject().put("kind", kind).put("text", text)).put("lastChange", now)
            if (kind == "back" || (kind == "down" && (target == null || (newPrice != null && newPrice <= target)))) notify = text
        }
        store.save()
        return notify
    }

    companion object {
        fun fmt(p: Any?, cur: String): String {
            val v = (p as? Number)?.toDouble() ?: return ""
            return String.format(Locale.GERMANY, "%,.2f", v) + if (cur.isNotBlank()) " $cur" else ""
        }
    }
}

// ================================================================ Zeitreise (frühere Stände von Seiten, nur auf diesem Handy)
class TimeTravel(private val dir: File) {
    private val index = File(dir, "index.json")
    var items: MutableList<JSONObject> = try { SyncModel.objects(JSONArray(index.readText())).toMutableList() } catch (_: Exception) { mutableListOf() }
        private set

    private fun saveIndex() { dir.mkdirs(); index.writeText(JSONArray(items).toString()) }
    private fun key(url: String) = url.substringBefore('#')

    fun wants(url: String, now: Long = System.currentTimeMillis()): Boolean {
        if (!url.startsWith("http")) return false
        val host = try { java.net.URI(url).host ?: "" } catch (_: Exception) { "" }
        if (SKIP.containsMatchIn(host)) return false
        val last = items.filter { it.optString("url") == key(url) }.maxByOrNull { it.optLong("at") }
        return last == null || now - last.optLong("at") >= GAP
    }

    fun newFile(): File { dir.mkdirs(); return File(dir, "${System.currentTimeMillis()}-${SyncModel.newId().take(8)}.mht") }

    fun add(url: String, title: String, file: File) {
        if (!file.exists()) return
        items.add(JSONObject().put("id", file.nameWithoutExtension).put("url", key(url)).put("title", title.take(300))
            .put("at", System.currentTimeMillis()).put("size", file.length()))
        prune()
        saveIndex()
    }

    private fun prune() {
        val drop = mutableSetOf<JSONObject>()
        items.groupBy { it.optString("url") }.values.forEach { l -> l.sortedByDescending { it.optLong("at") }.drop(PER_URL).forEach { drop.add(it) } }
        var total = 0L
        for (x in items.sortedByDescending { it.optLong("at") }) { if (x in drop) continue; total += x.optLong("size"); if (total > MAX_BYTES) drop.add(x) }
        drop.forEach { fileOf(it).delete() }
        items.removeAll(drop)
    }

    fun fileOf(x: JSONObject) = File(dir, x.optString("id") + ".mht")
    fun find(id: String) = items.firstOrNull { it.optString("id") == id }
    fun list(url: String?, limit: Int = 200): JSONArray =
        JSONArray(items.filter { url == null || it.optString("url") == key(url) }.sortedByDescending { it.optLong("at") }.take(limit))
    fun remove(id: String) { find(id)?.let { fileOf(it).delete(); items.remove(it); saveIndex() } }
    fun clear() { items.forEach { fileOf(it).delete() }; items.clear(); saveIndex() }
    val bytes get() = items.sumOf { it.optLong("size") }

    companion object {
        const val GAP = 12 * 3_600_000L
        const val PER_URL = 20
        const val MAX_BYTES = 300L * 1024 * 1024
        val SKIP = Regex("(^|\\.)(accounts\\.google\\.com|login\\.|signin\\.|auth\\.|paypal\\.com|klarna\\.com|mail\\.google\\.com|outlook\\.(live|office)\\.com|web\\.whatsapp\\.com|banking\\.|sparkasse\\.de|volksbank|commerzbank\\.de|dkb\\.de|ing\\.de|n26\\.com|comdirect\\.de|postbank\\.de|deutsche-bank\\.de)", RegexOption.IGNORE_CASE)
    }
}

// ================================================================ Wegwerf-E-Mail über mail.tm (Hintergrund-Thread aufrufen!)
class TempMail(private val store: Store) {
    // Zwei baugleiche Dienste: lehnt einer ab, nimmt Sakura den anderen
    private val apis = listOf("https://api.mail.tm", "https://api.mail.gw")
    private val rnd = SecureRandom()
    private fun pick(n: Int, abc: String) = (1..n).map { abc[rnd.nextInt(abc.length)] }.joinToString("")
    val acc: JSONObject? get() = store.data.optJSONObject("tempMail")?.takeIf { it.optString("address").isNotEmpty() }

    class Gone : Exception("gone")

    private fun http(method: String, path: String, body: JSONObject? = null, token: String? = null, api: String? = null): Pair<Int, String> {
        val base = api ?: acc?.optString("api")?.takeIf { it.isNotEmpty() } ?: apis[0]
        val c = URL(base + path).openConnection() as HttpURLConnection
        c.connectTimeout = 15000; c.readTimeout = 20000
        c.requestMethod = method
        c.setRequestProperty("Accept", "application/json")
        if (token != null) c.setRequestProperty("Authorization", "Bearer $token")
        if (body != null) {
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.outputStream.use { it.write(body.toString().toByteArray()) }
        }
        val code = c.responseCode
        val text = (if (code in 200..299) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
        c.disconnect()
        return code to text
    }

    private fun check(r: Pair<Int, String>): String {
        if (r.first == 429) throw IllegalStateException("Zu viele Anfragen – warte kurz und versuch es noch einmal.")
        if (r.first !in 200..299) throw IllegalStateException("Der E-Mail-Dienst antwortet gerade nicht (${r.first}).")
        return r.second
    }

    private fun members(text: String): JSONArray {
        val t = text.trim()
        if (t.startsWith("[")) return JSONArray(t)
        val o = JSONObject(t)
        return o.optJSONArray("hydra:member") ?: o.optJSONArray("member") ?: JSONArray()
    }

    private fun login() {
        val a = acc ?: return
        val r = http("POST", "/token", JSONObject().put("address", a.optString("address")).put("password", a.optString("password")))
        if (r.first == 401) throw Gone()
        a.put("token", JSONObject(check(r)).optString("token"))
        store.save()
    }

    fun create(): JSONObject {
        var last: Exception? = null
        for (api in apis) {
            try { return createAt(api) } catch (e: Exception) { last = e }
        }
        throw last ?: IllegalStateException("Der E-Mail-Dienst antwortet gerade nicht.")
    }

    private fun createAt(api: String): JSONObject {
        val domains = members(check(http("GET", "/domains", api = api)))
        val domain = (0 until domains.length()).mapNotNull { domains.optJSONObject(it) }
            .filter { it.optString("domain").isNotEmpty() && it.optBoolean("isActive", true) && !it.optBoolean("isPrivate", false) }
            .map { it.optString("domain") }.firstOrNull()
            ?: throw IllegalStateException("Der E-Mail-Dienst hat gerade keine Adressen frei.")
        val address = "sakura." + pick(10, "abcdefghijkmnpqrstuvwxyz23456789") + "@" + domain
        val password = pick(24, "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789")
        check(http("POST", "/accounts", JSONObject().put("address", address).put("password", password), api = api))
        val prev = store.data.optJSONObject("tempMail")
        store.data.put("tempMail", JSONObject().put("address", address).put("password", password).put("token", "").put("createdAt", System.currentTimeMillis()).put("api", api))
        try { login() } catch (e: Exception) {
            if (prev != null) store.data.put("tempMail", prev) else store.data.remove("tempMail")
            throw if (e is Gone) IllegalStateException("Der E-Mail-Dienst lehnt die Anmeldung ab (401).") else e
        }
        return info()
    }

    fun info(): JSONObject = acc?.let { JSONObject().put("address", it.optString("address")).put("createdAt", it.optLong("createdAt")) } ?: JSONObject()

    private fun authed(path: String): String {
        if (acc!!.optString("token").isEmpty()) login()
        var r = http("GET", path, token = acc!!.optString("token"))
        if (r.first == 401) { login(); r = http("GET", path, token = acc!!.optString("token")) }
        return check(r)
    }

    /** Posteingang; ist die Adresse beim Dienst abgelaufen, wird eine neue angelegt (renewed = true) */
    fun inbox(): JSONObject {
        if (acc == null) return JSONObject().put("list", JSONArray())
        val text = try { authed("/messages") } catch (_: Gone) { create(); return JSONObject().put("list", JSONArray()).put("renewed", true) }
        val l = members(text)
        val out = JSONArray()
        for (i in 0 until minOf(50, l.length())) {
            val m = l.optJSONObject(i) ?: continue
            val from = m.optJSONObject("from")
            out.put(JSONObject().put("id", m.optString("id")).put("from", from?.optString("name")?.ifBlank { from.optString("address") } ?: "")
                .put("subject", m.optString("subject").ifBlank { "(ohne Betreff)" }).put("intro", m.optString("intro")).put("at", m.optString("createdAt")))
        }
        return JSONObject().put("list", out)
    }

    fun message(id: String): JSONObject {
        if (acc == null || !Regex("^[\\w-]{1,64}$").matches(id)) return JSONObject()
        val m = JSONObject(authed("/messages/$id"))
        val htmlArr = m.optJSONArray("html")
        val html = if (htmlArr != null) (0 until htmlArr.length()).joinToString("\n") { htmlArr.optString(it) } else m.optString("html")
        var text = m.optString("text").trim()
        if (text.isEmpty()) text = html.replace(Regex("(?is)<style.*?</style>|<script.*?</script>"), "").replace(Regex("<[^>]+>"), " ").replace("&nbsp;", " ").replace(Regex("[ \\t]+"), " ").trim()
        val links = (Regex("href=\"(https?://[^\"]+)\"", RegexOption.IGNORE_CASE).findAll(html).map { it.groupValues[1].replace("&amp;", "&") } +
            Regex("https?://[^\\s<>\"')\\]]+").findAll(text).map { it.value }).distinct().take(20).toList()
        return JSONObject().put("id", m.optString("id")).put("from", m.optJSONObject("from")?.optString("address") ?: "")
            .put("subject", m.optString("subject")).put("text", text.take(20000)).put("links", JSONArray(links))
    }

    fun forget() { store.data.remove("tempMail"); store.save() }
}

// ================================================================ Gaming-Deals (gleiche Regeln wie desktop/lib/deals.js; im Hintergrund aufrufen)
object GameDeals {
    private const val API = "https://www.gamerpower.com/api/giveaways?type=game&sort-by=date"
    private val STORES = Regex("epic|steam|gog|prime|ubisoft|ea app|origin|itch", RegexOption.IGNORE_CASE)
    private var cacheAt = 0L
    private var cache = JSONArray()

    @Synchronized fun list(): JSONArray {
        val now = System.currentTimeMillis()
        if (now - cacheAt < 3 * 3_600_000L && cache.length() > 0) return cache
        val c = URL(API).openConnection() as HttpURLConnection
        c.connectTimeout = 15000; c.readTimeout = 20000
        c.setRequestProperty("Accept", "application/json")
        if (c.responseCode !in 200..299) { c.disconnect(); throw IllegalStateException("Liste nicht erreichbar") }
        val raw = JSONArray(c.inputStream.bufferedReader().use { it.readText() })
        c.disconnect()
        val fmt = java.text.SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.ROOT)
        val out = (0 until raw.length()).mapNotNull { raw.optJSONObject(it) }.filter { g ->
            g.optString("title").isNotEmpty() && g.optString("open_giveaway_url").startsWith("https://") &&
                STORES.containsMatchIn(g.optString("platforms")) && g.optString("status") != "Expired"
        }.map { g ->
            val end = try { fmt.parse(g.optString("end_date"))?.time ?: 0L } catch (_: Exception) { 0L }
            val store = (STORES.find(g.optString("platforms"))?.value ?: "").replaceFirstChar { it.uppercase() }.replace("Gog", "GOG").replace("Ea app", "EA")
            JSONObject().put("id", g.optString("id"))
                .put("title", g.optString("title").replace(Regex("\\s+Giveaway$", RegexOption.IGNORE_CASE), "").take(80))
                .put("store", store).put("worth", if (g.optString("worth").startsWith("$")) g.optString("worth") else "")
                .put("end", if (end > now) end else 0L).put("url", g.optString("open_giveaway_url"))
                .put("image", g.optString("thumbnail").takeIf { it.startsWith("https://") } ?: "")
        }.sortedBy { if (it.optLong("end") > 0) it.optLong("end") else Long.MAX_VALUE }.take(6)
        cache = JSONArray(out); cacheAt = now
        return cache
    }
}

// ================================================================ Bildschirmzeit (wie desktop/lib/screentime.js, nur auf diesem Handy)
class ScreenTime(private val store: Store) {
    private fun data(): JSONObject = store.data.optJSONObject("screenTime") ?: JSONObject().also { store.data.put("screenTime", it) }
    private fun dayKey(ts: Long): String = java.text.SimpleDateFormat("yyyy-MM-dd", Locale.ROOT).format(java.util.Date(ts))
    var off: Boolean
        get() = store.data.optBoolean("screenTimeOff", false)
        set(v) { store.data.put("screenTimeOff", v); store.save() }

    fun add(host: String, seconds: Double, now: Long = System.currentTimeMillis()) {
        val h = host.lowercase(Locale.ROOT).removePrefix("www.")
        if (h.isEmpty() || seconds <= 0 || off) return
        val d = data(); val k = dayKey(now)
        val day = d.optJSONObject(k) ?: JSONObject().also { d.put(k, it) }
        day.put(h, Math.round(day.optDouble(h, 0.0) + seconds))
        if (day.length() > 400) { // sehr viele Seiten: die kleinsten verwerfen
            val small = day.keys().asSequence().toList().sortedBy { day.optLong(it) }.take(100)
            small.forEach { day.remove(it) }
        }
        val cut = dayKey(now - 30 * 864e5.toLong())
        d.keys().asSequence().toList().filter { it < cut }.forEach { d.remove(it) }
    }

    /** heute (Seiten sortiert) und die letzten 7 Tage – gleiches Format wie am PC */
    fun summary(now: Long = System.currentTimeMillis()): JSONObject {
        val d = data()
        val today = d.optJSONObject(dayKey(now)) ?: JSONObject()
        val sites = today.keys().asSequence().map { it to today.optLong(it) }.sortedByDescending { it.second }.toList()
        val week = JSONArray()
        val cal = Calendar.getInstance()
        for (i in 6 downTo 0) {
            val ts = now - i * 864e5.toLong()
            val day = d.optJSONObject(dayKey(ts)) ?: JSONObject()
            cal.timeInMillis = ts
            week.put(JSONObject().put("day", cal.get(Calendar.DAY_OF_WEEK) - 1)
                .put("seconds", day.keys().asSequence().sumOf { day.optLong(it) }).put("today", i == 0))
        }
        return JSONObject().put("total", sites.sumOf { it.second })
            .put("sites", JSONArray(sites.take(15).map { JSONObject().put("host", it.first).put("seconds", it.second) }))
            .put("week", week).put("off", off)
    }
    fun clear() { store.data.put("screenTime", JSONObject()); store.save() }
}

// ================================================================ Warnung vor Betrugsseiten (wie desktop/lib/phishing.js)
class PhishGuard(private val dir: File) {
    private val file = File(dir, "phishing-liste.txt")
    @Volatile private var set: Set<String> = emptySet()
    private val allowed = HashSet<String>() // „Trotzdem öffnen“ – bis zum Neustart der App
    init { Thread { try { if (file.exists()) set = parse(file.readText()) } catch (_: Exception) { } }.start() }

    private fun parse(text: String): Set<String> = text.lineSequence().map { it.trim().lowercase(Locale.ROOT) }
        .filter { it.isNotEmpty() && it[0] != '#' && it[0] != '!' && Regex("^[a-z0-9.-]+\\.[a-z0-9-]+$").matches(it) }.toHashSet()

    val size get() = set.size

    /** Domain oder eine übergeordnete Domain steht auf der Liste */
    fun isPhishing(host: String?): Boolean {
        var h = (host ?: return false).lowercase(Locale.ROOT).trimEnd('.')
        if (h.isEmpty() || synchronized(allowed) { allowed.contains(h) }) return false
        while (h.contains('.')) { if (set.contains(h)) return true; h = h.substringAfter('.') }
        return false
    }
    fun allow(host: String) { synchronized(allowed) { allowed.add(host.lowercase(Locale.ROOT)) } }

    /** Höchstens einmal am Tag neu laden (im Hintergrund aufrufen) */
    fun refresh() {
        if (set.isNotEmpty() && System.currentTimeMillis() - file.lastModified() < 864e5) return
        for (url in URLS) {
            try {
                val c = URL(url).openConnection() as HttpURLConnection
                c.connectTimeout = 15000; c.readTimeout = 30000
                if (c.responseCode != 200) continue
                val text = c.inputStream.bufferedReader().use { it.readText() }
                val s = parse(text)
                if (s.size < 100) continue // offensichtlich kaputt
                set = s; file.writeText(text); return
            } catch (_: Exception) { }
        }
    }
    companion object {
        val URLS = listOf("https://malware-filter.gitlab.io/malware-filter/phishing-filter-domains.txt",
            "https://curbengh.github.io/phishing-filter/phishing-filter-domains.txt")
    }
}

// ================================================================ Passwort-Leck-Prüfung (Have I Been Pwned, k-Anonymität wie am PC)
object Pwned {
    /** Wie oft das Passwort in Datenlecks vorkommt – gesendet werden nur die ersten 5 Zeichen des SHA-1-Prüfwerts */
    fun count(password: String, cache: HashMap<String, String>): Int {
        val hex = java.security.MessageDigest.getInstance("SHA-1").digest(password.toByteArray(Charsets.UTF_8))
            .joinToString("") { "%02X".format(it) }
        val prefix = hex.substring(0, 5); val rest = hex.substring(5)
        val body = cache.getOrPut(prefix) {
            val c = URL("https://api.pwnedpasswords.com/range/$prefix").openConnection() as HttpURLConnection
            c.setRequestProperty("Add-Padding", "true"); c.connectTimeout = 15000; c.readTimeout = 20000
            if (c.responseCode != 200) throw java.io.IOException("HTTP " + c.responseCode)
            c.inputStream.bufferedReader().use { it.readText() }
        }
        for (line in body.lineSequence()) {
            val p = line.trim().split(':')
            if (p.size == 2 && p[0].equals(rest, ignoreCase = true)) return p[1].trim().toIntOrNull() ?: 0
        }
        return 0
    }
}

// ================================================================ Ruhemodus (wie desktop/lib/quiet.js)
object Quiet {
    private fun time(v: String?): String? = if (v != null && Regex("^([01]\\d|2[0-3]):[0-5]\\d$").matches(v)) v else null
    private fun minutes(hhmm: String) = hhmm.split(':').let { it[0].toInt() * 60 + it[1].toInt() }

    fun normalize(c: JSONObject?): JSONObject {
        val cfg = c ?: JSONObject()
        val pause = cfg.optInt("pause", 0).takeIf { it in listOf(0, 30, 45, 60, 90) } ?: 0
        return JSONObject().put("on", cfg.optBoolean("on", false)).put("from", time(cfg.optString("from")) ?: "22:00")
            .put("to", time(cfg.optString("to")) ?: "07:00").put("pause", pause)
    }

    /** Ist gerade Ruhezeit? (auch über Mitternacht) */
    fun active(c: JSONObject?, now: Long = System.currentTimeMillis()): Boolean {
        val q = normalize(c)
        if (!q.optBoolean("on")) return false
        val cal = Calendar.getInstance().apply { timeInMillis = now }
        val cur = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
        val a = minutes(q.optString("from")); val b = minutes(q.optString("to"))
        return if (a == b) true else if (a < b) cur in a until b else cur >= a || cur < b
    }
}

// ================================================================ AniList (wie desktop/lib/anilist.js): gesehene Folgen eintragen
class AniList(private val store: Store) {
    companion object {
        const val CLIENT_ID = "58386"
        const val API = "https://graphql.anilist.co"
        const val AUTH_URL = "https://anilist.co/api/v2/oauth/authorize?client_id=$CLIENT_ID&response_type=token"
        const val PIN_URL = "https://anilist.co/api/v2/oauth/pin"
        val SITES = Regex("(^|\\.)(crunchyroll\\.com|aniworld\\.to|hianime\\.to|aniwatch\\.to|9anime\\.\\w+|gogoanime\\.\\w+|animeflv\\.net|animationdigitalnetwork\\.(fr|de)|wakanim\\.tv|anime-loads\\.org|animepahe\\.\\w+|bs\\.to|s\\.to)$", RegexOption.IGNORE_CASE)

        /** Token aus der Weiterleitung: …/oauth/pin#access_token=…&expires_in=… */
        fun tokenFromUrl(url: String): Pair<String, Long>? {
            if (!url.startsWith("$PIN_URL#")) return null
            val p = url.substringAfter('#').split('&').mapNotNull { kv -> kv.split('=', limit = 2).takeIf { it.size == 2 }?.let { it[0] to java.net.URLDecoder.decode(it[1], "UTF-8") } }.toMap()
            val t = p["access_token"] ?: return null
            return t to System.currentTimeMillis() + (p["expires_in"]?.toLongOrNull() ?: 31536000L) * 1000
        }

        /** Titel und Folge aus dem Seitentitel, z. B. „Frieren – Folge 5“, „Watch Frieren Episode 5 – …“ */
        fun parseEpisode(title: String): Triple<String, Int, Int>? {
            var t = title.replace(Regex("\\s+"), " ").trim()
            t = t.replace(Regex("^(watch|schaue?|anschauen|stream)\\s+", RegexOption.IGNORE_CASE), "")
                .replace(Regex("\\s*[|–—-]\\s*(crunchyroll|aniworld|hianime|anime\\w*|bs\\.to|s\\.to).*$", RegexOption.IGNORE_CASE), "")
            val m = Regex("^(.*?)[\\s:,–—-]*(?:\\(?\\s*(?:staffel|season|s)\\s*(\\d+)\\s*\\)?[\\s:,–—-]*)?(?:folge|episode|ep\\.?|e)\\s*(\\d{1,4})\\b", RegexOption.IGNORE_CASE).find(t) ?: return null
            val name = m.groupValues[1].replace(Regex("[\\s:,–—-]+$"), "").replace(Regex("\\s*\\(?(?:staffel|season)\\s*\\d+\\)?$", RegexOption.IGNORE_CASE), "").trim()
            val ep = m.groupValues[3].toIntOrNull() ?: 0
            if (name.length < 2 || ep <= 0) return null
            return Triple(name, m.groupValues[2].toIntOrNull() ?: 1, ep)
        }
    }

    private val cfg get() = store.data.optJSONObject("anilist")
    val connected get() = cfg?.let { it.optString("token").isNotEmpty() && it.optLong("expires") > System.currentTimeMillis() } == true

    private fun gql(query: String, vars: JSONObject = JSONObject()): JSONObject {
        val c = URL(API).openConnection() as HttpURLConnection
        c.requestMethod = "POST"; c.doOutput = true; c.connectTimeout = 15000; c.readTimeout = 20000
        c.setRequestProperty("Content-Type", "application/json"); c.setRequestProperty("Accept", "application/json")
        cfg?.optString("token")?.takeIf { it.isNotEmpty() }?.let { c.setRequestProperty("Authorization", "Bearer $it") }
        c.outputStream.use { it.write(JSONObject().put("query", query).put("variables", vars).toString().toByteArray()) }
        val code = c.responseCode
        val body = (if (code < 400) c.inputStream else c.errorStream)?.bufferedReader()?.use { it.readText() } ?: ""
        val j = try { JSONObject(body) } catch (_: Exception) { JSONObject() }
        if (code == 401 || (code == 400 && j.optJSONArray("errors")?.toString()?.contains("token", true) == true)) {
            logout(); throw java.io.IOException(I18n.t("Die AniList-Anmeldung ist abgelaufen – bitte neu verbinden."))
        }
        if (code >= 400 || j.has("errors")) throw java.io.IOException(I18n.t("AniList antwortet gerade nicht."))
        return j.optJSONObject("data") ?: JSONObject()
    }

    /** Im Hintergrund aufrufen */
    fun connect(token: String, expires: Long): JSONObject {
        store.data.put("anilist", JSONObject().put("token", token).put("expires", expires).put("name", ""))
        try { cfg?.put("name", gql("query { Viewer { name } }").optJSONObject("Viewer")?.optString("name") ?: "") } catch (e: Exception) { logout(); throw e }
        store.save()
        return info()
    }
    fun logout() { store.data.remove("anilist"); store.save() }
    fun info(): JSONObject = JSONObject().put("connected", connected).put("name", cfg?.optString("name") ?: "")
        .put("log", org.json.JSONArray((store.data.optJSONArray("anilistLog")?.let { a -> (0 until minOf(20, a.length())).map { a.opt(it) } } ?: emptyList<Any>())))

    /** Folge gesehen: passenden Anime suchen und Fortschritt erhöhen (nie verringern). Im Hintergrund aufrufen. */
    fun watched(pageTitle: String, host: String): Pair<Boolean, String>? {
        if (!connected || !SITES.containsMatchIn(host)) return null
        val (name, season, episode) = parseEpisode(pageTitle) ?: return null
        val search = if (season > 1) "$name $season" else name
        val m = gql("query (\$s: String) { Media(search: \$s, type: ANIME) { id episodes title { romaji english } mediaListEntry { progress status } } }", JSONObject().put("s", search)).optJSONObject("Media")
            ?: return false to I18n.t("„{0}“ wurde auf AniList nicht gefunden.", name)
        val title = m.optJSONObject("title")?.let { it.optString("english").takeIf { s -> s.isNotEmpty() && s != "null" } ?: it.optString("romaji") } ?: name
        val cur = m.optJSONObject("mediaListEntry")?.optInt("progress", 0) ?: 0
        if (episode <= cur) return true to ""
        val eps = m.optInt("episodes", 0)
        val done = eps > 0 && episode >= eps
        gql("mutation (\$id: Int, \$p: Int, \$st: MediaListStatus) { SaveMediaListEntry(mediaId: \$id, progress: \$p, status: \$st) { id progress } }",
            JSONObject().put("id", m.optInt("id")).put("p", episode).put("st", if (done) "COMPLETED" else "CURRENT"))
        val text = if (done) I18n.t("{0}: Folge {1} auf AniList eingetragen – Serie abgeschlossen.", title, episode) else I18n.t("{0}: Folge {1} auf AniList eingetragen.", title, episode)
        val log = org.json.JSONArray().put(JSONObject().put("at", System.currentTimeMillis()).put("text", text))
        store.data.optJSONArray("anilistLog")?.let { a -> for (i in 0 until minOf(49, a.length())) log.put(a.opt(i)) }
        store.data.put("anilistLog", log); store.save()
        return true to text
    }
}

// ================================================================ Twitch-Emotes von 7TV, BTTV und FFZ (wie desktop/lib/emotes.js)
object Emotes {
    private val cache = HashMap<String, Pair<Long, JSONObject>>()
    private fun json(url: String): Any {
        val c = URL(url).openConnection() as HttpURLConnection
        c.connectTimeout = 10000; c.readTimeout = 15000; c.setRequestProperty("Accept", "application/json")
        if (c.responseCode != 200) throw java.io.IOException("HTTP " + c.responseCode)
        return org.json.JSONTokener(c.inputStream.bufferedReader().use { it.readText() }).nextValue()
    }
    private fun seven(e: JSONObject): JSONObject? {
        val host = e.optJSONObject("data")?.optJSONObject("host") ?: return null
        val files = host.optJSONArray("files") ?: JSONArray()
        val names = (0 until files.length()).mapNotNull { files.optJSONObject(it)?.optString("name") }
        val file = names.firstOrNull { it == "1x.webp" } ?: names.firstOrNull() ?: "1x.webp"
        return JSONObject().put("url", "https:" + host.optString("url") + "/" + file).put("src", "7tv")
    }
    private fun bttv(e: JSONObject) = JSONObject().put("url", "https://cdn.betterttv.net/emote/${e.optString("id")}/1x").put("src", "bttv")
    private fun ffz(e: JSONObject): JSONObject? {
        val u = e.optJSONObject("urls")?.let { it.optString("1").ifEmpty { it.optString("2") } }?.takeIf { it.isNotEmpty() } ?: return null
        return JSONObject().put("url", if (u.startsWith("//")) "https:$u" else u).put("src", "ffz")
    }
    private fun cached(key: String, ms: Long, fn: () -> JSONObject): JSONObject = synchronized(cache) {
        cache[key]?.takeIf { System.currentTimeMillis() - it.first < ms }?.second
    } ?: (try { fn() } catch (_: Exception) { synchronized(cache) { cache[key]?.second } ?: JSONObject() }).also { synchronized(cache) { cache[key] = System.currentTimeMillis() to it } }

    private fun global(): JSONObject = cached("global", 6 * 3600_000L) {
        val out = JSONObject()
        fun add(n: String?, v: JSONObject?) { if (!n.isNullOrEmpty() && v != null && !out.has(n)) out.put(n, v) }
        try { val a = (json("https://7tv.io/v3/emote-sets/global") as JSONObject).optJSONArray("emotes") ?: JSONArray(); for (i in 0 until a.length()) a.optJSONObject(i)?.let { add(it.optString("name"), seven(it)) } } catch (_: Exception) { }
        try { val a = json("https://api.betterttv.net/3/cached/emotes/global") as JSONArray; for (i in 0 until a.length()) a.optJSONObject(i)?.let { add(it.optString("code"), bttv(it)) } } catch (_: Exception) { }
        try {
            val f = json("https://api.frankerfacez.com/v1/set/global") as JSONObject
            val sets = f.optJSONObject("sets") ?: JSONObject()
            val ids = f.optJSONArray("default_sets")?.let { d -> (0 until d.length()).map { d.opt(it).toString() } } ?: sets.keys().asSequence().toList()
            for (id in ids) sets.optJSONObject(id)?.optJSONArray("emoticons")?.let { em -> for (i in 0 until em.length()) em.optJSONObject(i)?.let { add(it.optString("name"), ffz(it)) } }
        } catch (_: Exception) { }
        out
    }

    private fun channel(login: String): JSONObject {
        if (!Regex("^[a-z0-9_]{2,25}$").matches(login)) return JSONObject()
        return cached("ch:$login", 3600_000L) {
            val out = JSONObject()
            var id: String? = null
            try {
                val f = json("https://api.frankerfacez.com/v1/room/$login") as JSONObject
                id = f.optJSONObject("room")?.opt("twitch_id")?.toString()
                f.optJSONObject("sets")?.let { sets -> for (k in sets.keys()) sets.optJSONObject(k)?.optJSONArray("emoticons")?.let { em -> for (i in 0 until em.length()) em.optJSONObject(i)?.let { e -> ffz(e)?.let { v -> if (!out.has(e.optString("name"))) out.put(e.optString("name"), v) } } } }
            } catch (_: Exception) { }
            if (id == null) try { id = ((json("https://api.ivr.fi/v2/twitch/user?login=$login") as JSONArray).optJSONObject(0))?.optString("id") } catch (_: Exception) { }
            if (id != null && Regex("^\\d+$").matches(id)) {
                val first = JSONObject()
                try { val em = (json("https://7tv.io/v3/users/twitch/$id") as JSONObject).optJSONObject("emote_set")?.optJSONArray("emotes") ?: JSONArray(); for (i in 0 until em.length()) em.optJSONObject(i)?.let { e -> seven(e)?.let { first.put(e.optString("name"), it) } } } catch (_: Exception) { }
                try {
                    val b = json("https://api.betterttv.net/3/cached/users/twitch/$id") as JSONObject
                    for (key in listOf("channelEmotes", "sharedEmotes")) b.optJSONArray(key)?.let { em -> for (i in 0 until em.length()) em.optJSONObject(i)?.let { e -> if (!first.has(e.optString("code"))) first.put(e.optString("code"), bttv(e)) } }
                } catch (_: Exception) { }
                for (k in first.keys()) out.put(k, first.get(k))
            }
            out
        }
    }

    /** Alles für einen Kanal: Kanal-Emotes gewinnen vor globalen. Im Hintergrund aufrufen. */
    fun forChannel(login: String): JSONObject {
        val out = JSONObject(global().toString())
        val c = channel(login.lowercase(Locale.ROOT))
        for (k in c.keys()) out.put(k, c.get(k))
        return out
    }
}
