package de.ali.sakura

import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/**
 * Gemeinsam schauen – genau wie am PC (desktop/lib/party.js), damit Handy und PC im selben Raum sein können:
 * Nachrichten laufen über ntfy.sh, vorher mit einem Schlüssel aus dem Raum-Code verschlüsselt (AES-256-GCM).
 * ntfy sieht nur einen zufälligen Kanalnamen und Datensalat.
 */
class Party(code: String, private val onMessage: (JSONObject) -> Unit, private val onStatus: (String) -> Unit) {
    val code: String
    private val topic: String
    private val key: ByteArray
    val id: String = ByteArray(6).also { SecureRandom().nextBytes(it) }.joinToString("") { "%02x".format(it) }
    @Volatile var closed = false; private set
    private val peers = HashMap<String, Long>()
    @Volatile private var conn: HttpURLConnection? = null

    init {
        val c = normCode(code) ?: throw IllegalArgumentException(I18n.t("Der Raum-Code stimmt nicht. Er hat 8 Zeichen, z. B. K7QM-4ZX9."))
        this.code = c
        val raw = c.replace("-", "")
        topic = "sakura_" + sha256("sakura-watch-topic:$raw").joinToString("") { "%02x".format(it) }.take(32)
        key = sha256("sakura-watch-key:$raw")
    }

    val people: Int get() = synchronized(peers) {
        val cut = System.currentTimeMillis() - 45000
        peers.entries.removeAll { it.value < cut }
        peers.size + 1
    }

    /** Nachricht verschicken (im Hintergrund) */
    fun send(msg: JSONObject) {
        if (closed) return
        val body = seal(key, JSONObject(msg.toString()).put("from", id).put("at", System.currentTimeMillis()))
        Thread {
            try {
                val c = URL("$SERVER/$topic").openConnection() as HttpURLConnection
                c.requestMethod = "POST"; c.doOutput = true; c.connectTimeout = 10000; c.readTimeout = 10000
                c.setRequestProperty("Content-Type", "text/plain")
                c.outputStream.use { it.write(body.toByteArray()) }
                if (c.responseCode == 429) onStatus(I18n.t("Zu viele Nachrichten – kurz warten."))
                c.disconnect()
            } catch (_: Exception) { }
        }.start()
    }

    /** Eingehende Zeile des Kanals verarbeiten */
    fun receive(line: String) {
        val ev = try { JSONObject(line) } catch (_: Exception) { return }
        if (ev.optString("event") != "message") return
        val m = open(key, ev.optString("message")) ?: return
        val from = m.optString("from")
        if (from == id) return
        synchronized(peers) { if (m.optString("t") == "bye") peers.remove(from) else peers[from] = System.currentTimeMillis() }
        onMessage(m)
    }

    /** Kanal lesen, bis der Raum geschlossen wird (mit Neuverbindung) */
    fun listen() {
        Thread {
            while (!closed) {
                try {
                    val c = URL("$SERVER/$topic/json?since=30s").openConnection() as HttpURLConnection
                    c.connectTimeout = 15000; c.readTimeout = 90000 // ntfy schickt regelmäßig „keepalive“
                    conn = c
                    if (c.responseCode != 200) throw java.io.IOException("status " + c.responseCode)
                    onStatus("")
                    c.inputStream.bufferedReader().use { r -> while (!closed) { val line = r.readLine() ?: break; if (line.isNotBlank()) receive(line) } }
                } catch (_: Exception) {
                    if (closed) return@Thread
                    onStatus(I18n.t("Verbindung unterbrochen – verbinde neu …"))
                    try { Thread.sleep(3000) } catch (_: InterruptedException) { }
                }
            }
        }.start()
    }

    fun close() {
        if (closed) return
        send(JSONObject().put("t", "bye"))
        closed = true
        try { conn?.disconnect() } catch (_: Exception) { }
    }

    companion object {
        const val SERVER = "https://ntfy.sh"
        private const val ABC = "23456789ABCDEFGHJKMNPQRSTUVWXYZ" // ohne 0/O, 1/I/L

        fun newCode(): String {
            val b = ByteArray(8).also { SecureRandom().nextBytes(it) }
            val s = b.joinToString("") { ABC[(it.toInt() and 0xff) % ABC.length].toString() }
            return s.substring(0, 4) + "-" + s.substring(4)
        }

        fun normCode(c: String?): String? {
            val s = (c ?: "").uppercase().replace(Regex("[^0-9A-Z]"), "").replace('O', '0').replace(Regex("[IL]"), "1")
            return if (Regex("^[0-9A-Z]{8}$").matches(s)) s.substring(0, 4) + "-" + s.substring(4) else null
        }

        private fun sha256(s: String): ByteArray = MessageDigest.getInstance("SHA-256").digest(s.toByteArray(Charsets.UTF_8))

        /** „w1:“ + Base64(IV 12 | Prüfsumme 16 | Daten) – gleiches Format wie am PC */
        fun seal(key: ByteArray, obj: JSONObject): String {
            val iv = ByteArray(12).also { SecureRandom().nextBytes(it) }
            val c = Cipher.getInstance("AES/GCM/NoPadding")
            c.init(Cipher.ENCRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
            val out = c.doFinal(obj.toString().toByteArray(Charsets.UTF_8)) // Java: Daten | Prüfsumme
            val enc = out.copyOfRange(0, out.size - 16); val tag = out.copyOfRange(out.size - 16, out.size)
            return "w1:" + java.util.Base64.getEncoder().encodeToString(iv + tag + enc)
        }

        fun open(key: ByteArray, text: String): JSONObject? = try {
            if (!text.startsWith("w1:")) null else {
                val b = java.util.Base64.getDecoder().decode(text.substring(3))
                val iv = b.copyOfRange(0, 12); val tag = b.copyOfRange(12, 28); val enc = b.copyOfRange(28, b.size)
                val c = Cipher.getInstance("AES/GCM/NoPadding")
                c.init(Cipher.DECRYPT_MODE, SecretKeySpec(key, "AES"), GCMParameterSpec(128, iv))
                JSONObject(String(c.doFinal(enc + tag), Charsets.UTF_8))
            }
        } catch (_: Exception) { null }

        /** Schlüssel eines Raums (für den Test mit dem PC-Format) */
        fun keyFor(code: String): ByteArray? = normCode(code)?.let { sha256("sakura-watch-key:" + it.replace("-", "")) }
    }
}
