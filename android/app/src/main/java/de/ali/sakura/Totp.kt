package de.ali.sakura

import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec

/** Zwei-Faktor-Codes (TOTP, RFC 6238) – genau wie desktop/lib/totp.js, damit PC und Handy dieselben Codes zeigen */
object Totp {
    private const val B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"
    data class Cfg(val secret: String, val algo: String, val digits: Int, val period: Int)

    fun base32(s: String): ByteArray? {
        val clean = s.uppercase().replace(Regex("[\\s=-]"), "")
        if (clean.isEmpty() || Regex("[^A-Z2-7]").containsMatchIn(clean)) return null
        val bits = StringBuilder()
        for (ch in clean) bits.append(Integer.toBinaryString(B32.indexOf(ch)).padStart(5, '0'))
        val out = ArrayList<Byte>()
        var i = 0
        while (i + 8 <= bits.length) { out.add(Integer.parseInt(bits.substring(i, i + 8), 2).toByte()); i += 8 }
        return if (out.size >= 10) out.toByteArray() else null
    }

    fun parse(text: String): Cfg? {
        val t = text.trim()
        if (Regex("^otpauth://totp/", RegexOption.IGNORE_CASE).containsMatchIn(t)) {
            val q = t.substringAfter('?', "").split('&').mapNotNull { kv -> kv.split('=', limit = 2).takeIf { it.size == 2 }?.let { it[0].lowercase() to java.net.URLDecoder.decode(it[1], "UTF-8") } }.toMap()
            val secret = (q["secret"] ?: "").uppercase().replace(Regex("[\\s=]"), "")
            if (base32(secret) == null) return null
            val algo = (q["algorithm"] ?: "SHA1").uppercase().takeIf { it in listOf("SHA1", "SHA256", "SHA512") } ?: "SHA1"
            val digits = q["digits"]?.toIntOrNull()?.takeIf { it in 6..8 } ?: 6
            val period = q["period"]?.toIntOrNull()?.takeIf { it in 10..120 } ?: 30
            return Cfg(secret, algo, digits, period)
        }
        val secret = t.uppercase().replace(Regex("[\\s=-]"), "")
        return if (base32(secret) != null) Cfg(secret, "SHA1", 6, 30) else null
    }

    fun store(c: Cfg): String = if (c.algo == "SHA1" && c.digits == 6 && c.period == 30) c.secret
        else "otpauth://totp/Sakura?secret=${c.secret}&algorithm=${c.algo}&digits=${c.digits}&period=${c.period}"

    /** Aktueller Code und Sekunden, die er noch gilt */
    fun code(stored: String, now: Long = System.currentTimeMillis()): Pair<String, Int>? {
        val c = parse(stored) ?: return null
        val key = base32(c.secret) ?: return null
        val counter = now / 1000 / c.period
        val msg = ByteArray(8) { i -> (counter ushr (8 * (7 - i))).toByte() }
        val mac = Mac.getInstance("Hmac" + c.algo); mac.init(SecretKeySpec(key, "Hmac" + c.algo))
        val h = mac.doFinal(msg)
        val o = h[h.size - 1].toInt() and 15
        val bin = ((h[o].toInt() and 0x7f) shl 24) or ((h[o + 1].toInt() and 0xff) shl 16) or ((h[o + 2].toInt() and 0xff) shl 8) or (h[o + 3].toInt() and 0xff)
        var mod = 1; repeat(c.digits) { mod *= 10 }
        return (bin % mod).toString().padStart(c.digits, '0') to (c.period - ((now / 1000) % c.period).toInt())
    }
}
