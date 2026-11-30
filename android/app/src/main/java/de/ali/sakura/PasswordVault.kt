package de.ali.sakura

import android.content.Context
import android.net.Uri
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Passwortmanager am Handy (Sync 2.0). Die Datei ist mit einem Schlüssel aus dem Android-Keystore verschlüsselt
 * (AES-GCM, der Schlüssel verlässt das Gerät nie). Gleiches Format und gleiche Regeln wie desktop/lib/passwords.js,
 * damit der Abgleich über das Ende-zu-Ende-verschlüsselte Sync-Paket funktioniert. Nur vom UI-Thread benutzen.
 */
class PasswordVault(ctx: Context) {
    private val file = File(Profiles.dir(ctx), "passwoerter.bin")
    private var entries = mutableListOf<JSONObject>()
    private var tombs = mutableListOf<JSONObject>()
    private var never = mutableListOf<String>()
    var broken = false; private set
    /** Nach eigenen Änderungen (nicht beim Abgleich) – stößt den Sync an */
    var onChange: (() -> Unit)? = null

    init { load() }

    private fun key(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        g.init(KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
        return g.generateKey()
    }

    private fun load() {
        if (!file.exists()) return
        try {
            val b = file.readBytes()
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, b.copyOfRange(0, 12)))
            val j = JSONObject(String(c.doFinal(b.copyOfRange(12, b.size)), Charsets.UTF_8))
            entries = SyncModel.objects(j.optJSONArray("entries")).toMutableList()
            tombs = SyncModel.objects(j.optJSONArray("tombs")).toMutableList()
            never = j.optJSONArray("never")?.let { a -> (0 until a.length()).map { a.optString(it) } }?.toMutableList() ?: mutableListOf()
        } catch (_: Exception) { broken = true } // nicht lesbar – Datei nicht überschreiben
    }

    private fun save() {
        if (broken) return
        try {
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.ENCRYPT_MODE, key())
            val ct = c.doFinal(JSONObject().put("v", 1).put("entries", JSONArray(entries)).put("tombs", JSONArray(tombs))
                .put("never", JSONArray(never)).toString().toByteArray(Charsets.UTF_8))
            val tmp = File(file.path + ".tmp")
            tmp.writeBytes(c.iv + ct)
            tmp.renameTo(file)
        } catch (_: Exception) { }
    }

    private fun changed() { save(); onChange?.invoke() }
    private fun tomb(id: String) { tombs.removeAll { it.optString("id") == id }; tombs.add(JSONObject().put("id", id).put("deleted", true).put("updatedAt", System.currentTimeMillis())) }

    /** Liste ohne Passwörter */
    fun list(): JSONArray = JSONArray(entries.map { e ->
        JSONObject().put("id", e.optString("id")).put("origin", e.optString("origin")).put("host", hostOf(e.optString("origin")))
            .put("username", e.optString("username")).put("updatedAt", e.optLong("updatedAt")).put("leaked", e.optInt("leaked", 0)).put("totp", e.optString("totp").isNotEmpty())
    }.sortedWith(compareBy<JSONObject>({ it.optString("host") }, { it.optString("username") })))

    fun count() = entries.size
    fun accountsFor(origin: String): List<JSONObject> = entries.filter { it.optString("origin") == origin }
    fun reveal(id: String): JSONObject? = entries.firstOrNull { it.optString("id") == id }
    fun isNever(origin: String) = never.contains(origin)
    fun addNever(origin: String) { if (!never.contains(origin)) { never.add(origin); save() } }

    /** 'new' | 'update' | 'same' */
    fun check(origin: String, username: String, password: String): String {
        val e = entries.firstOrNull { it.optString("origin") == origin && it.optString("username") == username } ?: return "new"
        return if (e.optString("password") == password) "same" else "update"
    }

    fun upsert(origin: String, username: String, password: String) {
        if (password.isEmpty() || broken) return
        val now = System.currentTimeMillis()
        val e = entries.firstOrNull { it.optString("origin") == origin && it.optString("username") == username }
        if (e != null) e.put("password", password.take(1000)).put("updatedAt", now).put("leaked", 0)
        else entries.add(JSONObject().put("id", SyncModel.newId()).put("origin", origin).put("username", username.take(300))
            .put("password", password.take(1000)).put("createdAt", now).put("updatedAt", now))
        changed()
    }

    /** Alle Passwörter gegen Datenlecks prüfen (im Hintergrund aufrufen). Ergebnis: geprüft, betroffen */
    fun leakCheck(): JSONObject {
        val cache = HashMap<String, String>()
        var leaked = 0
        for (e in entries.toList()) {
            val n = Pwned.count(e.optString("password"), cache)
            e.put("leaked", n); if (n > 0) leaked++
        }
        save()
        return JSONObject().put("checked", entries.size).put("leaked", leaked)
    }

    /** Zwei-Faktor-Schlüssel setzen ("" = entfernen). Ergebnis: null = gut, sonst Fehlermeldung */
    fun setTotp(id: String, text: String): String? {
        val e = entries.firstOrNull { it.optString("id") == id } ?: return I18n.t("Eintrag nicht gefunden.")
        if (text.isBlank()) e.remove("totp")
        else e.put("totp", Totp.store(Totp.parse(text) ?: return I18n.t("Das ist kein gültiger Schlüssel. Er steht unter dem QR-Code, meist als „Schlüssel“ oder „Setup-Key“ (Buchstaben A–Z und Zahlen 2–7).")))
        e.put("updatedAt", System.currentTimeMillis())
        changed(); return null
    }
    fun totpCode(id: String, origin: String? = null): Pair<String, Int>? {
        val e = entries.firstOrNull { it.optString("id") == id } ?: return null
        if (origin != null && e.optString("origin") != origin) return null
        return e.optString("totp").takeIf { it.isNotEmpty() }?.let { Totp.code(it) }
    }
    fun totpAccountsFor(origin: String): List<JSONObject> = entries.filter { it.optString("origin") == origin && it.optString("totp").isNotEmpty() }

    fun remove(id: String) {
        if (entries.removeAll { it.optString("id") == id }) { tomb(id); changed() }
    }

    // ---------- Abgleich
    fun syncList(): JSONArray? {
        if (broken) return null
        val cut = System.currentTimeMillis() - 60L * 86_400_000L
        tombs.removeAll { it.optLong("updatedAt") < cut }
        return JSONArray(entries.map { e ->
            JSONObject().put("id", e.optString("id")).put("origin", e.optString("origin")).put("username", e.optString("username"))
                .put("password", e.optString("password")).put("createdAt", e.optLong("createdAt", e.optLong("updatedAt"))).put("updatedAt", e.optLong("updatedAt"))
                .also { o -> e.optString("totp").takeIf { it.isNotEmpty() }?.let { o.put("totp", it) } }
        } + tombs)
    }

    fun applySync(list: JSONArray?) {
        if (broken || list == null) return
        var n = 0
        val tombsBefore = tombs.size
        for (it in SyncModel.objects(list)) {
            val id = it.optString("id")
            if (id.isEmpty()) continue
            val cur = entries.firstOrNull { e -> e.optString("id") == id }
            val at = it.optLong("updatedAt")
            if (it.optBoolean("deleted")) {
                if (cur != null && cur.optLong("updatedAt") <= at) { entries.remove(cur); n++ }
                if (tombs.none { t -> t.optString("id") == id }) tombs.add(JSONObject().put("id", id).put("deleted", true).put("updatedAt", at))
                continue
            }
            val origin = it.optString("origin"); val pw = it.optString("password")
            if (!origin.startsWith("http") || pw.isEmpty()) continue
            if (tombs.any { t -> t.optString("id") == id && t.optLong("updatedAt") >= at }) continue
            if (cur != null) {
                if (at > cur.optLong("updatedAt")) {
                    cur.put("origin", origin).put("username", it.optString("username")).put("password", pw).put("updatedAt", at)
                    if (it.optString("totp").isNotEmpty()) cur.put("totp", it.optString("totp").take(400)) else cur.remove("totp")
                    n++
                }
                continue
            }
            val twin = entries.firstOrNull { e -> e.optString("origin") == origin && e.optString("username") == it.optString("username") }
            if (twin != null) {
                if (at > twin.optLong("updatedAt")) { tomb(twin.optString("id")); entries.remove(twin) }
                else { tombs.add(JSONObject().put("id", id).put("deleted", true).put("updatedAt", System.currentTimeMillis())); continue }
            }
            entries.add(JSONObject().put("id", id).put("origin", origin).put("username", it.optString("username").take(300))
                .put("password", pw.take(1000)).put("createdAt", it.optLong("createdAt", at)).put("updatedAt", at)
                .also { o -> it.optString("totp").takeIf { t -> t.isNotEmpty() }?.let { t -> o.put("totp", t.take(400)) } })
            n++
        }
        if (n > 0 || tombs.size != tombsBefore) save()
    }

    companion object {
        private const val ALIAS = "sakura_passwoerter"
        /** https://host[:port] – gleich wie URL.origin am PC */
        fun originOf(url: String?): String? {
            val u = try { Uri.parse(url ?: return null) } catch (_: Exception) { return null }
            val scheme = u.scheme?.lowercase() ?: return null
            if (scheme != "http" && scheme != "https") return null
            val host = u.host?.lowercase() ?: return null
            val port = u.port
            val showPort = port != -1 && !(scheme == "https" && port == 443) && !(scheme == "http" && port == 80)
            return "$scheme://$host" + if (showPort) ":$port" else ""
        }
        fun hostOf(origin: String) = try { Uri.parse(origin).host?.removePrefix("www.") ?: origin } catch (_: Exception) { origin }
    }
}
