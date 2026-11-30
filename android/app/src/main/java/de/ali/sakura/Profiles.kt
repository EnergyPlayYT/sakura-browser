package de.ali.sakura

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

/**
 * Profile wie am PC: mehrere Menschen auf einem Handy, jedes Profil mit eigenen Lesezeichen, Verlauf, Passwörtern,
 * Tabs, Sync und Anmeldungen (eigenes WebView-Profil). Das Hauptprofil hat die Kennung "" und nutzt die alten Orte.
 */
object Profiles {
    private const val SP = "profiles"
    const val MAX = 6

    private fun sp(ctx: Context) = ctx.getSharedPreferences(SP, Context.MODE_PRIVATE)

    /** Alle Profile; das Hauptprofil steht immer vorn */
    fun list(ctx: Context): JSONArray {
        val raw = try { JSONArray(sp(ctx).getString("list", "[]")) } catch (_: Exception) { JSONArray() }
        val out = JSONArray().put(JSONObject().put("id", "").put("name", sp(ctx).getString("mainName", "") ?: "").put("color", sp(ctx).getString("mainColor", "sakura")))
        for (i in 0 until raw.length()) raw.optJSONObject(i)?.takeIf { it.optString("id").matches(Regex("^[a-z0-9]{6,16}$")) }?.let { out.put(it) }
        return out
    }

    fun current(ctx: Context): String = sp(ctx).getString("current", "")?.takeIf { id -> id.isEmpty() || (0 until list(ctx).length()).any { list(ctx).getJSONObject(it).optString("id") == id } } ?: ""

    /** Ordner für die Daten des aktuellen Profils */
    fun dir(ctx: Context): File = current(ctx).let { if (it.isEmpty()) ctx.filesDir else File(ctx.filesDir, "profil-$it").apply { mkdirs() } }

    /** Name der SharedPreferences (Tabs, Sync) für das aktuelle Profil */
    fun prefsName(ctx: Context, base: String): String = current(ctx).let { if (it.isEmpty()) base else "$base-$it" }

    /** WebView-Profil für normale Tabs (null = Standard) und für Konto-Tabs */
    fun webProfile(ctx: Context): String? = current(ctx).takeIf { it.isNotEmpty() }?.let { "sakura_profil_$it" }
    fun accountProfile(ctx: Context, k: Int): String = "sakura_konto_" + current(ctx).ifEmpty { "haupt" } + "_" + k

    fun add(ctx: Context, name: String, color: String): String? {
        val raw = try { JSONArray(sp(ctx).getString("list", "[]")) } catch (_: Exception) { JSONArray() }
        if (raw.length() + 1 >= MAX) return null
        val id = SyncModel.newId().lowercase().replace(Regex("[^a-z0-9]"), "").take(12).padEnd(6, '0')
        raw.put(JSONObject().put("id", id).put("name", name.trim().take(30)).put("color", color))
        sp(ctx).edit().putString("list", raw.toString()).apply()
        return id
    }

    fun rename(ctx: Context, id: String, name: String) {
        if (id.isEmpty()) { sp(ctx).edit().putString("mainName", name.trim().take(30)).apply(); return }
        val raw = try { JSONArray(sp(ctx).getString("list", "[]")) } catch (_: Exception) { JSONArray() }
        for (i in 0 until raw.length()) raw.optJSONObject(i)?.takeIf { it.optString("id") == id }?.put("name", name.trim().take(30))
        sp(ctx).edit().putString("list", raw.toString()).apply()
    }

    fun switchTo(ctx: Context, id: String) { sp(ctx).edit().putString("current", id).commit() }

    /** Profil mit allen Daten löschen (nicht das aktuelle, nicht das Hauptprofil) */
    fun remove(ctx: Context, id: String): Boolean {
        if (id.isEmpty() || id == current(ctx)) return false
        val raw = try { JSONArray(sp(ctx).getString("list", "[]")) } catch (_: Exception) { JSONArray() }
        val keep = JSONArray()
        for (i in 0 until raw.length()) raw.optJSONObject(i)?.takeIf { it.optString("id") != id }?.let { keep.put(it) }
        sp(ctx).edit().putString("list", keep.toString()).apply()
        File(ctx.filesDir, "profil-$id").deleteRecursively()
        for (base in listOf("tabs", "sync")) ctx.deleteSharedPreferences("$base-$id")
        return true
    }
}
