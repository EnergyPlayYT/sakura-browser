package de.ali.sakura

import android.content.Context
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/** Blockiert Anfragen an bekannte Werbe- und Tracker-Domains (auch alle Subdomains). */
class AdBlocker(private val ctx: Context, private val store: Store) {
    @Volatile private var base: Set<String> = emptySet()
    @Volatile private var extended: Set<String> = emptySet()
    /** Werbe-Adressen aus den großen Filterlisten (EasyList, uBlock Origin …), wie am PC */
    @Volatile private var lists: Set<String> = emptySet()
    private val extFile = File(ctx.filesDir, "filter-erweitert.txt")
    private val listFile = File(ctx.filesDir, "filterlisten-hosts.txt")
    private val io = Executors.newSingleThreadExecutor()

    // Werte, die der Hintergrund-Thread von WebView lesen darf (werden vom UI-Thread aktualisiert)
    @Volatile var enabled = true
    @Volatile var useExtended = false
    @Volatile var allow: Set<String> = emptySet()

    init {
        syncPrefs()
        io.execute {
            base = parse(ctx.assets.open("blocklist.txt").bufferedReader().use { it.readText() })
            if (extFile.exists()) extended = parse(extFile.readText())
            if (listFile.exists()) lists = listFile.readLines().filter { it.contains('.') }.toHashSet()
        }
    }

    fun syncPrefs() {
        val p = store.prefs()
        enabled = p.optBoolean("adblock", true)
        useExtended = p.optBoolean("adblockExtended", false)
        val a = p.optJSONArray("adblockAllow")
        allow = if (a == null) emptySet() else (0 until a.length()).map { a.optString(it) }.toSet()
    }

    val size get() = base.size + lists.size + if (useExtended) extended.size else 0

    private fun parse(text: String): Set<String> {
        val set = HashSet<String>()
        for (raw in text.lineSequence()) {
            val line = raw.substringBefore('#').trim()
            if (line.isEmpty()) continue
            val parts = line.split(Regex("\\s+"))
            val d = (if (parts.size > 1) parts[1] else parts[0]).lowercase()
            if (d.contains('.') && d != "0.0.0.0" && d != "localhost") set.add(d)
        }
        return set
    }

    /** Lädt die große Liste neu, wenn sie älter als eine Woche ist. done(Fehlermeldung oder null) auf Hintergrund-Thread. */
    fun refreshExtended(force: Boolean, done: (String?) -> Unit = {}) {
        if (!useExtended) { done(null); return }
        io.execute {
            try {
                if (!force && extFile.exists() && System.currentTimeMillis() - extFile.lastModified() < 7 * 86_400_000L && extended.isNotEmpty()) {
                    done(null); return@execute
                }
                val c = URL("https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts").openConnection() as HttpURLConnection
                c.connectTimeout = 15000; c.readTimeout = 30000
                val text = c.inputStream.bufferedReader().use { it.readText() }
                extFile.writeText(text)
                extended = parse(text)
                done(null)
            } catch (e: Exception) {
                done("Die erweiterte Liste konnte nicht geladen werden.")
            }
        }
    }

    /** Große Filterlisten alle 4 Tage laden; daraus nur Regeln für ganze Adressen (||adresse^) übernehmen */
    fun refreshLists(force: Boolean = false) {
        io.execute {
            try {
                if (!force && listFile.exists() && System.currentTimeMillis() - listFile.lastModified() < 4 * 86_400_000L && lists.isNotEmpty()) return@execute
                val hosts = HashSet<String>(); val except = HashSet<String>()
                var okCount = 0
                for (u in LIST_URLS) {
                    val text = try {
                        val c = URL(u).openConnection() as HttpURLConnection
                        c.connectTimeout = 15000; c.readTimeout = 40000
                        c.inputStream.bufferedReader().use { it.readText() }
                    } catch (_: Exception) { continue }
                    okCount++
                    parseRules(text, hosts, except)
                }
                if (okCount < 3) return@execute // Netz weg: alte Fassung behalten
                hosts.removeAll(except)
                listFile.writeText(hosts.joinToString("\n"))
                lists = hosts
            } catch (_: Exception) { }
        }
    }

    fun isBlocked(host: String): Boolean {
        var h = host.lowercase()
        val ext = useExtended
        val l = lists
        while (h.contains('.')) {
            if (base.contains(h) || l.contains(h) || (ext && extended.contains(h))) return true
            h = h.substring(h.indexOf('.') + 1)
        }
        return false
    }

    /** pageHost = Seite, auf der der Tab gerade ist (für Ausnahmen) */
    fun check(host: String?, pageHost: String?): Boolean {
        if (!enabled || host == null) return false
        if (pageHost != null && allow.contains(pageHost.removePrefix("www."))) return false
        return isBlocked(host)
    }

    companion object {
        private const val P = "https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets"
        val LIST_URLS = listOf(
            "$P/easylist/easylist.txt", "$P/peter-lowe/serverlist.txt", "$P/ublock-origin/badware.txt",
            "$P/ublock-origin/filters.txt", "$P/ublock-origin/filters-2024.txt", "$P/ublock-origin/filters-2023.txt",
            "$P/easylist/easyprivacy.txt", "$P/ublock-origin/privacy.txt",
            "https://easylist.to/easylistgermany/easylistgermany.txt"
        )
        private val RULE = Regex("^\\|\\|([a-z0-9.-]+\\.[a-z0-9-]+)\\^(?:\\$(.*))?$")
        // Nur Regeln ohne Einschränkung auf einzelne Seiten (domain=), Umleitungen o. Ä.
        private val OK_OPTS = setOf("popup", "popunder", "all", "doc", "document", "important", "third-party", "3p", "script", "subdocument", "frame",
            "image", "xmlhttprequest", "xhr", "media", "other", "ping", "websocket", "object", "stylesheet", "css", "font")

        /** Liest „||adresse^“-Regeln aus einer Filterliste (Adblock-Format) */
        fun parseRules(text: String, hosts: MutableSet<String>, except: MutableSet<String>) {
            for (raw in text.lineSequence()) {
                val line = raw.trim()
                if (line.startsWith("@@")) { RULE.matchEntire(line.substring(2))?.let { if (it.groupValues[2].isEmpty()) except.add(it.groupValues[1]) }; continue }
                val m = RULE.matchEntire(line) ?: continue
                val opts = m.groupValues[2]
                if (opts.isEmpty() || opts.split(',').all { it in OK_OPTS }) hosts.add(m.groupValues[1])
            }
        }
    }

    fun emptyResponse() = WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))
}
