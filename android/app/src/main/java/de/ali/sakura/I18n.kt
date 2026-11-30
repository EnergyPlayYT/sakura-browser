package de.ali.sakura

import android.app.Dialog
import android.content.Context
import android.view.View
import android.view.ViewGroup
import android.view.ViewTreeObserver
import android.widget.EditText
import android.widget.TextView
import org.json.JSONObject
import java.util.Locale

/**
 * Sprachen der Handy-Oberfläche. Die App ist auf Deutsch geschrieben; wie am PC (pages/i18n.js) ersetzt
 * diese Datei sichtbare deutsche Texte durch die gewählte Sprache. Wörterbücher: assets/lang/<code>.js
 * (dieselben Dateien wie am PC). Nicht unterstützte Sprachen → Englisch.
 */
object I18n {
    val LANGS = listOf("de" to "Deutsch", "en" to "English", "es" to "Español", "fr" to "Français",
        "ar" to "العربية", "zh" to "中文", "ru" to "Русский", "tr" to "Türkçe")
    private val CODES = LANGS.map { it.first }

    var lang = "de"; private set
    private val exact = HashMap<String, String>()
    private class Pat(val re: Regex, val idx: List<Int>, val v: String, val len: Int)
    private val pats = ArrayList<Pat>()
    private val pre = ArrayList<Pair<String, String>>()
    private val cache = HashMap<String, String?>()
    /** Texte, die schon übersetzt sind – damit sie beim nächsten Durchgang nicht noch einmal angefasst werden */
    private val done = HashSet<String>()

    /** Gewählte Sprache: eigene Wahl („auto“ = Gerät); nicht unterstützt → Englisch */
    fun pick(pref: String?): String {
        if (pref != null && pref in CODES) return pref
        val sys = Locale.getDefault().language.lowercase()
        return if (sys in CODES) sys else "en"
    }

    fun load(ctx: Context, pref: String?) {
        lang = pick(pref)
        exact.clear(); pats.clear(); pre.clear(); cache.clear(); done.clear()
        if (lang == "de") return
        val dict = try {
            val js = ctx.assets.open("lang/$lang.js").bufferedReader().use { it.readText() }
            val start = js.indexOf('{', js.indexOf("const d"))
            JSONObject(js.substring(start, js.indexOf("};", start) + 1))
        } catch (e: Exception) { return }
        val keys = dict.keys()
        while (keys.hasNext()) {
            val k = keys.next(); val v = dict.optString(k)
            if (v.isEmpty()) continue
            exact[k] = v; done.add(v)
            if (Regex("\\{\\d\\}").containsMatchIn(k)) {
                // zu allgemeine Muster (z. B. „{0} von {1}“) würden fremde Sätze treffen
                val lit = k.replace(Regex("\\{\\d\\}|\\s"), "")
                if (lit.length >= 5 || (lit.length >= 2 && !lit.matches(Regex("^[a-zäöüß]+$")))) {
                    val idx = ArrayList<Int>()
                    val src = k.split(Regex("(?=\\{\\d\\})|(?<=\\{\\d\\})")).joinToString("") { part ->
                        val m = Regex("^\\{(\\d)\\}$").find(part)
                        if (m != null) { idx.add(m.groupValues[1].toInt()); "(.+?)" } else Regex.escape(part)
                    }
                    pats.add(Pat(Regex("^$src$", RegexOption.DOT_MATCHES_ALL), idx, v, k.length))
                }
            } else if (k.endsWith(":")) pre.add(k to v)
        }
        pats.sortByDescending { it.len }
        pre.sortByDescending { it.first.length }
    }

    private fun fill(s: String, vars: Array<out Any?>) = Regex("\\{(\\d)\\}").replace(s) { m ->
        val i = m.groupValues[1].toInt(); if (i < vars.size) vars[i].toString() else m.value
    }

    /** Für Code: t("Cache von {0} geleert", host) */
    fun t(s: String, vararg vars: Any?): String = fill(exact[s] ?: s, vars)

    /** Übersetzung eines fertigen Textes (auch „Tab 3 von 5“ über Muster) – sonst der Text selbst */
    fun tr(text: String): String = find(text) ?: text

    private fun find(text: String, deep: Boolean = false): String? {
        if (lang == "de") return null
        val core = text.trim()
        if (core.isEmpty() || core.length > 600 || core in done) return null
        if (cache.containsKey(core)) return cache[core]?.let { keep(text, it) }
        var v = exact[core]
        if (v == null) for (p in pats) {
            val m = p.re.find(core) ?: continue
            v = Regex("\\{(\\d)\\}").replace(p.v) { x ->
                val j = p.idx.indexOf(x.groupValues[1].toInt())
                if (j < 0) x.value else { val c = m.groupValues[j + 1]; (if (!deep) find(c, true) else null) ?: c }
            }
            break
        }
        if (v == null) for ((k, value) in pre) if (core.startsWith(k)) { v = value + core.substring(k.length); break }
        cache[core] = v
        if (v != null) done.add(v)
        return v?.let { keep(text, it) }
    }
    private fun keep(text: String, v: String) = text.substring(0, text.length - text.trimStart().length) + v + text.substring(text.trimEnd().length)

    /** Alle Texte einer Ansicht übersetzen (Beschriftungen, Hinweise) – Eingaben und Seiteninhalte bleiben */
    fun walk(v: View?) {
        if (v == null || lang == "de" || v.tag == RAW) return
        if (v is TextView) {
            if (v !is EditText) { val s = v.text; if (s != null && s !is android.text.Spanned) find(s.toString())?.let { v.text = it } }
            v.hint?.toString()?.let { h -> find(h)?.let { v.hint = it } }
        }
        v.contentDescription?.toString()?.let { d -> find(d)?.let { v.contentDescription = it } }
        if (v is ViewGroup && v !is android.webkit.WebView) for (i in 0 until v.childCount) walk(v.getChildAt(i))
    }

    /** Ansicht übersetzen und auch später erscheinende Texte (nach jedem Layout) */
    fun watch(root: View) {
        if (lang == "de") return
        walk(root)
        root.viewTreeObserver.addOnGlobalLayoutListener(ViewTreeObserver.OnGlobalLayoutListener { walk(root) })
    }

    /** Für Fenster (Dialoge): nach dem Anzeigen übersetzen */
    fun <D : Dialog> dialog(d: D): D { d.window?.decorView?.let { watch(it) }; return d }

    /** Markierung für Ansichten mit fremdem Inhalt (Seitentitel usw.), die nie übersetzt werden */
    const val RAW = "sakura-raw"
}
