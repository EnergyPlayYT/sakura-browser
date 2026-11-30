package de.ali.sakura

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.Locale

/** Live-Benachrichtigungen (wie desktop/lib/live.js): gemerkte Twitch- und YouTube-Kanäle prüfen, ob sie live sind */
class LiveWatch(private val store: Store) {
    companion object {
        private val TWITCH_LOGIN = Regex("^[a-z0-9_]{3,25}$")
        private val YT_ID = Regex("^UC[\\w-]{22}$")
        private val YT_HANDLE = Regex("^@[\\w.-]{3,40}$")
        private val NOT_CHANNEL = setOf("directory", "videos", "settings", "downloads", "jobs", "p", "search", "subscriptions", "inventory", "wallet", "drops", "turbo", "friends", "messages", "moderator", "popout", "embed")

        /** Kanal aus einer Adresse ableiten (Twitch-Kanal, YouTube per @Name oder /channel/UC…) */
        fun channelFromUrl(url: String): JSONObject? {
            val u = try { Uri.parse(url) } catch (_: Exception) { return null }
            if (u.scheme != "https") return null
            val host = u.host?.lowercase(Locale.ROOT) ?: return null
            val parts = u.pathSegments ?: emptyList()
            if (host == "twitch.tv" || host.endsWith(".twitch.tv")) {
                val login = (parts.firstOrNull() ?: "").lowercase(Locale.ROOT)
                if (!TWITCH_LOGIN.matches(login) || login in NOT_CHANNEL) return null
                return JSONObject().put("kind", "twitch").put("key", "twitch:$login").put("name", login).put("url", "https://www.twitch.tv/$login")
            }
            if (host == "youtube.com" || host.endsWith(".youtube.com")) {
                val p0 = parts.firstOrNull() ?: ""
                if (YT_HANDLE.matches(p0)) return JSONObject().put("kind", "youtube").put("key", "youtube:" + p0.lowercase(Locale.ROOT)).put("name", p0).put("url", "https://www.youtube.com/$p0")
                if (p0 == "channel" && YT_ID.matches(parts.getOrNull(1) ?: "")) return JSONObject().put("kind", "youtube").put("key", "youtube:" + parts[1]).put("name", parts[1]).put("url", "https://www.youtube.com/channel/" + parts[1])
            }
            return null
        }

        private fun decode(s: String) = s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").take(140)

        /** Ist der Kanal laut HTML der öffentlichen Seite live? */
        fun parseLive(kind: String, html: String): Pair<Boolean, String> {
            if (kind == "twitch") {
                val live = Regex("\"isLiveBroadcast\"\\s*:\\s*true").containsMatchIn(html)
                val m = Regex("<meta[^>]+property=\"og:description\"[^>]+content=\"([^\"]*)\"", RegexOption.IGNORE_CASE).find(html)
                return live to if (live && m != null) decode(m.groupValues[1]) else ""
            }
            val live = Regex("\"isLiveNow\"\\s*:\\s*true").containsMatchIn(html) ||
                (Regex("<link rel=\"canonical\" href=\"https://www\\.youtube\\.com/watch\\?v=[\\w-]{11}\"").containsMatchIn(html) && Regex("\"isLive\"\\s*:\\s*true").containsMatchIn(html))
            val m = Regex("<meta name=\"title\" content=\"([^\"]*)\"", RegexOption.IGNORE_CASE).find(html) ?: Regex("<title>([^<]*)</title>", RegexOption.IGNORE_CASE).find(html)
            return live to if (live && m != null) decode(m.groupValues[1]).removeSuffix(" - YouTube") else ""
        }
    }

    fun list(): JSONArray = store.data.optJSONArray("liveChannels") ?: JSONArray().also { store.data.put("liveChannels", it) }
    fun has(key: String) = (0 until list().length()).any { list().optJSONObject(it)?.optString("key") == key }
    fun add(ch: JSONObject): Boolean {
        if (has(ch.optString("key")) || list().length() >= 50) return false
        list().put(JSONObject(ch.toString()).put("live", false).put("title", "").put("checked", 0)); store.save(); return true
    }
    fun remove(key: String) {
        val a = list(); store.data.put("liveChannels", JSONArray((0 until a.length()).mapNotNull { a.optJSONObject(it) }.filter { it.optString("key") != key })); store.save()
    }

    /** Alle Kanäle prüfen (im Hintergrund aufrufen). notify bekommt Kanäle, die gerade live gegangen sind. */
    fun check(notify: (JSONObject) -> Unit, save: Boolean = false) {
        val a = list()
        for (i in 0 until a.length()) {
            val c = a.optJSONObject(i) ?: continue
            val kind = c.optString("kind")
            val url = if (kind == "twitch") c.optString("url") else c.optString("url") + "/live"
            val r = try {
                val conn = URL(url).openConnection() as HttpURLConnection
                conn.connectTimeout = 15000; conn.readTimeout = 20000
                conn.setRequestProperty("Accept-Language", "de-DE,de;q=0.9")
                conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36")
                if (kind == "youtube") conn.setRequestProperty("Cookie", "SOCS=CAI")
                if (conn.responseCode != 200) continue
                parseLive(kind, conn.inputStream.bufferedReader().use { it.readText() })
            } catch (_: Exception) { continue }
            val wasLive = c.optBoolean("live")
            c.put("live", r.first).put("title", r.second).put("checked", System.currentTimeMillis())
            if (r.first && !wasLive && c.has("notifiedAt")) notify(c)
            if (r.first && !wasLive) c.put("notifiedAt", System.currentTimeMillis())
            if (!c.has("notifiedAt")) c.put("notifiedAt", 0) // erste Prüfung: nur merken, nicht melden
        }
        if (save) store.save()
    }
}

/** Prüft alle 30 Minuten im Hintergrund – auch wenn Sakura geschlossen ist (Android entscheidet über den genauen Zeitpunkt) */
class LiveJob : JobService() {
    companion object {
        private const val ID = 4711
        fun schedule(ctx: Context, on: Boolean) {
            val js = ctx.getSystemService(JobScheduler::class.java) ?: return
            if (!on) { js.cancel(ID); return }
            if (js.getPendingJob(ID) != null) return
            js.schedule(JobInfo.Builder(ID, ComponentName(ctx, LiveJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(30 * 60_000L).setPersisted(false).build())
        }

        fun notifyLive(ctx: Context, c: JSONObject) {
            if (Quiet.active(Store(ctx).data.optJSONObject("quiet"))) return
            try {
                val nm = ctx.getSystemService(NotificationManager::class.java)
                if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(NotificationChannel("live", I18n.t("Live-Kanäle"), NotificationManager.IMPORTANCE_DEFAULT))
                val open = Intent(Intent.ACTION_VIEW, Uri.parse(c.optString("url")), ctx, MainActivity::class.java)
                val pi = PendingIntent.getActivity(ctx, c.optString("key").hashCode(), open, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
                val n = Notification.Builder(ctx, "live").setSmallIcon(R.drawable.ic_search)
                    .setContentTitle(I18n.t("{0} ist jetzt live", c.optString("name")))
                    .setContentText(c.optString("title").ifEmpty { I18n.t(if (c.optString("kind") == "twitch") "Auf Twitch" else "Auf YouTube") })
                    .setContentIntent(pi).setAutoCancel(true).build()
                nm.notify(c.optString("key").hashCode(), n)
            } catch (_: Exception) { }
        }
    }

    override fun onStartJob(params: JobParameters?): Boolean {
        Thread {
            try {
                val store = Store(this)
                I18n.load(this, store.data.optString("language", "auto"))
                val w = LiveWatch(store)
                if (w.list().length() > 0) {
                    w.check(notify = { c -> notifyLive(this, c) })
                    // Nur den Live-Stand zurückschreiben, alles andere frisch aus der Datei (Sakura kann inzwischen gespeichert haben)
                    val fresh = Store(this); fresh.data.put("liveChannels", w.list()); fresh.save()
                }
            } catch (_: Exception) { }
            jobFinished(params, false)
        }.start()
        return true
    }
    override fun onStopJob(params: JobParameters?) = true
}
