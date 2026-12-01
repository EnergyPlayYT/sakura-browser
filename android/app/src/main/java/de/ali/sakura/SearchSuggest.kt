package de.ali.sakura

import org.json.JSONArray
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder

/**
 * Suchvorschläge der gewählten Suchmaschine (wie am PC: desktop/lib/searchsuggest.js).
 * Alle nutzen das OpenSearch-Format ["eingabe", ["vorschlag", …]]. Startpage hat keine offene Schnittstelle.
 */
object SearchSuggest {
    private val URLS = mapOf(
        "google" to "https://suggestqueries.google.com/complete/search?client=firefox&hl=%l&q=%s",
        "duckduckgo" to "https://duckduckgo.com/ac/?type=list&q=%s",
        "bing" to "https://api.bing.com/osjson.aspx?query=%s",
        "ecosia" to "https://ac.ecosia.org/autocomplete?type=list&q=%s"
    )
    private val SCHEME = Regex("^[a-z][a-z0-9+.-]*://", RegexOption.IGNORE_CASE)
    private val LOCAL = Regex("^(localhost|\\d{1,3}(\\.\\d{1,3}){3})(:\\d+)?(/|$)", RegexOption.IGNORE_CASE)
    private val DOMAIN = Regex("^[^\\s/]+\\.[a-z]{2,}(:\\d+)?(/.*)?$", RegexOption.IGNORE_CASE)

    /** Adresse für die Abfrage oder null (keine Vorschläge für Adressen, sehr kurze oder sehr lange Eingaben) */
    fun url(engine: String, q: String, lang: String): String? {
        val s = q.trim()
        if (s.length < 2 || s.length > 120) return null
        if (SCHEME.containsMatchIn(s) || LOCAL.containsMatchIn(s)) return null
        if (!s.contains(Regex("\\s")) && DOMAIN.matches(s)) return null
        val t = URLS[engine] ?: return null
        return t.replace("%s", URLEncoder.encode(s, "UTF-8").replace("+", "%20")).replace("%l", URLEncoder.encode(lang.take(5), "UTF-8"))
    }

    /** Antwort lesen → bis zu max Vorschläge */
    fun parse(text: String, q: String, max: Int = 5): List<String> {
        val list = try { JSONArray(text).optJSONArray(1) } catch (_: Exception) { null } ?: return emptyList()
        val seen = HashSet<String>().apply { add(q.trim().lowercase()) }
        val out = ArrayList<String>()
        for (i in 0 until list.length()) {
            val s = (list.opt(i) as? String)?.trim() ?: continue
            if (s.isEmpty() || s.length > 200 || !seen.add(s.lowercase())) continue
            out.add(s)
            if (out.size >= max) break
        }
        return out
    }

    /** Abfrage (auf einem Hintergrund-Thread aufrufen) */
    fun fetch(engine: String, q: String, lang: String): List<String> {
        val u = url(engine, q, lang) ?: return emptyList()
        return try {
            val c = URL(u).openConnection() as HttpURLConnection
            c.connectTimeout = 2000; c.readTimeout = 2000
            c.setRequestProperty("Accept", "application/json")
            if (c.responseCode != 200) return emptyList()
            parse(c.inputStream.bufferedReader().use { it.readText() }, q)
        } catch (_: Exception) { emptyList() }
    }
}
