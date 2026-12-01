package de.ali.sakura

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.Dialog
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.ColorDrawable
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Message
import android.text.Editable
import android.text.TextWatcher
import android.view.Gravity
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputMethodManager
import android.webkit.*
import android.widget.*
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.ProfileStore
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import org.json.JSONArray
import org.json.JSONObject

class Tab(val id: Int, val web: WebView, val isPrivate: Boolean, val openerId: Int?) {
    /** Konto-Tab 1–5 mit eigenen Cookies und Anmeldungen (0 = normaler Tab) */
    var account = 0
    var title = "Neuer Tab"
    var url = MainActivity.NEWTAB
    @Volatile var pageHost: String? = null
    var blocked = 0
    var progress = 100
    var desktop = false
    var pendingUrl: String? = null
    var noteShownFor: String? = null
    var group: String? = null
    var lastActive = System.currentTimeMillis()
    /** Datensparmodus: auf dieser Seite (Host) trotzdem Bilder laden */
    var imagesHost: String? = null
    /** Vorschaubild für die Tab-Übersicht (nur im Speicher) */
    var thumb: Bitmap? = null
    /** Frisch von einer Seite geöffnetes Fenster: wird beim ersten Laden geprüft (Werbefenster, Klickfallen) */
    var popupFrom: Tab? = null
    var popupSuspect = false
    /** Letztes Antippen der Seite: Zeit und Link-Ziel (falls ein Link getroffen wurde) */
    var tapAt = 0L
    var tapHref: String? = null
    /** Wann diese Seite zuletzt ein Fenster geöffnet hat (Werbetrick: Fenster öffnen und die Seite selbst umleiten) */
    var lastPopupAt = 0L
    /** Erwartetes Ziel eines frisch geöffneten Fensters (angetippter Link) */
    var popupExpect: String? = null
}

class TabGroup(val id: String, var name: String, var color: String, var collapsed: Boolean = false)

@SuppressLint("RequiresFeature")
class MainActivity : ComponentActivity() {
    companion object {
        const val ORIGIN = "https://appassets.androidplatform.net"
        const val ASSETS = "$ORIGIN/assets/"
        const val NEWTAB = "${ASSETS}newtab.html"
        const val MANAGE = "${ASSETS}manage.html"
        const val PRIVATE_PROFILE = "sakura_privat"
        /** Auf Webseiten: Anmeldeformular melden, beim Absenden Benutzername + Passwort zum Speichern anbieten */
        const val PW_PAGE_JS = """(function () {
  if (window.__sakuraPw || !window.sakuraPw) return; window.__sakuraPw = 1;
  var send = function (m) { try { sakuraPw.postMessage(JSON.stringify(m)); } catch (e) {} };
  var asked = false;
  var userOf = function (p) {
    var scope = p.form || document;
    var c = Array.prototype.filter.call(scope.querySelectorAll('input[type=email],input[type=text],input[type=tel],input:not([type])'), function (i) { return i.offsetParent !== null; });
    var before = c.filter(function (i) { return i.compareDocumentPosition(p) & 4; });
    return (before[before.length - 1] || c[0] || { value: '' }).value || '';
  };
  var scan = function () { if (!asked && document.querySelector('input[type=password]')) { asked = true; send({ t: 'form' }); } };
  var grab = function () {
    var p = Array.prototype.find.call(document.querySelectorAll('input[type=password]'), function (x) { return x.value; });
    if (p) send({ t: 'save', u: userOf(p), p: p.value });
  };
  document.addEventListener('submit', grab, true);
  document.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('button,input[type=submit],[role=button]')) setTimeout(grab, 0); }, true);
  document.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target && e.target.type === 'password') grab(); }, true);
  scan();
  var mo = new MutationObserver(scan); mo.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(function () { mo.disconnect(); }, 15000);
  // Zwei-Faktor-Code: Sakura bietet beim Tippen in ein Code-Feld den Code an
  var OTP = /one-time|otp|totp|2fa|mfa|two.?factor|verif|security.?code|auth.*code|einmal|bestätigungs|sicherheitscode|^code$|pin.?code/i, otpAsked = null;
  document.addEventListener('focusin', function (e) {
    var el = e.target;
    if (!(el instanceof HTMLInputElement) || el.type === 'password' || el === otpAsked) return;
    var hint = [el.name, el.id, el.placeholder, el.getAttribute('aria-label')].join(' ');
    if (/one-time-code/.test(el.autocomplete || '') || (OTP.test(hint) && (el.maxLength < 0 || el.maxLength <= 10)) || (el.maxLength === 1 && el.inputMode === 'numeric')) { otpAsked = el; send({ t: 'otp' }); }
  }, true);
})();"""
        /** Zwei-Faktor-Code einfügen – auch in einzelne Kästchen (ein Feld pro Ziffer) */
        const val OTP_FILL_JS = """function (code) {
  var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  var put = function (el, v) { el.focus(); setter.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  var f = document.activeElement instanceof HTMLInputElement ? document.activeElement : document.querySelector('input[autocomplete=one-time-code]');
  if (!f) return;
  if (f.maxLength === 1) {
    var scope = f.form || f.parentElement.parentElement || document;
    var boxes = Array.prototype.filter.call(scope.querySelectorAll('input'), function (i) { return i.maxLength === 1 && i.offsetParent !== null; });
    var start = Math.max(0, boxes.indexOf(f));
    code.split('').forEach(function (d, i) { if (boxes[start + i]) put(boxes[start + i], d); });
  } else put(f, code);
}"""
        /** Benutzername und Passwort einfügen (wie Tippen, damit die Seite es mitbekommt) */
        const val PW_FILL_JS = """function (u, pw) {
  var vis = function (x) { return x.offsetParent !== null; };
  var ps = Array.prototype.filter.call(document.querySelectorAll('input[type=password]'), vis);
  var p = ps[0] || document.querySelector('input[type=password]');
  if (!p) return;
  var setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  var put = function (el, v) { el.focus(); setter.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); };
  var scope = p.form || document;
  var c = Array.prototype.filter.call(scope.querySelectorAll('input[type=email],input[type=text],input[type=tel],input:not([type])'), vis);
  var before = c.filter(function (i) { return i.compareDocumentPosition(p) & 4; });
  var user = before[before.length - 1] || c[0];
  if (user && u) put(user, u);
  put(p, pw);
}"""
    }

    private lateinit var store: Store
    private lateinit var sync: SyncClient
    private lateinit var blocker: AdBlocker
    private lateinit var assetLoader: WebViewAssetLoader
    private lateinit var updates: UpdateCheck
    private lateinit var watches: Watches
    private lateinit var screenTime: ScreenTime
    private lateinit var pad: PadCursor
    private lateinit var anilist: AniList
    private lateinit var live: LiveWatch
    /** Gemeinsam schauen: ein Raum, an den ein Tab gebunden ist */
    private var party: Party? = null
    private var partyTab: Tab? = null
    private var partyHost = false
    private var partyStatus = ""
    private var partyPending: JSONObject? = null
    private val partyBeat = object : Runnable {
        override fun run() {
            val t = partyTab
            if (party == null || t == null) return
            if (!tabs.contains(t)) { partyStop(); return }
            t.web.evaluateJavascript("window.__sakuraParty && __sakuraParty('ping')", null)
            content.postDelayed(this, 15000)
        }
    }
    private lateinit var phish: PhishGuard
    private val stHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private var stLast = 0L
    private var stTicks = 0
    private val stTick = object : Runnable {
        override fun run() { screenTimeTick(); stHandler.postDelayed(this, 15000) }
    }
    private lateinit var timeTravel: TimeTravel
    private lateinit var tempMail: TempMail
    private lateinit var vault: PasswordVault
    /** Passwörter in der Verwaltung: nach Entsperren mit der Bildschirmsperre 5 Minuten offen */
    private var pwUnlockedUntil = 0L
    private var pwUnlockWait: ((Boolean) -> Unit)? = null
    private val pwUnlock = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        val ok = res.resultCode == RESULT_OK
        if (ok) pwUnlockedUntil = System.currentTimeMillis() + 5 * 60_000L
        pwUnlockWait?.invoke(ok); pwUnlockWait = null
    }
    private val bg = java.util.concurrent.Executors.newSingleThreadExecutor()

    private val tabs = mutableListOf<Tab>()
    private val groups = LinkedHashMap<String, TabGroup>()
    private var groupCounter = 0
    private val groupColors = linkedMapOf(
        "sakura" to ("Rosa" to 0xFFF2B3C5.toInt()), "sora" to ("Blau" to 0xFF8CB8E8.toInt()),
        "matcha" to ("Grün" to 0xFF9CCB8F.toInt()), "yamabuki" to ("Gelb" to 0xFFE9C46A.toInt()),
        "fuji" to ("Lila" to 0xFFB9A3E3.toInt()), "momiji" to ("Rot" to 0xFFE5677F.toInt()), "sumi" to ("Grau" to 0xFFA59EB8.toInt())
    )
    private var active: Tab? = null
    /** Beim Profilwechsel nichts mehr speichern (die Tabs gehören schon dem alten Profil) */
    private var switchingProfile = false
    private var tabCounter = 0

    private lateinit var content: FrameLayout
    private lateinit var address: EditText
    private lateinit var btnStar: ImageButton
    private lateinit var btnReload: ImageButton
    private lateinit var btnBack: ImageButton
    private lateinit var btnForward: ImageButton
    private lateinit var shieldBadge: TextView
    private lateinit var shieldIcon: ImageView
    private lateinit var tabCount: TextView
    private lateinit var progress: ProgressBar
    private lateinit var topBar: View
    private lateinit var bottomBar: View
    private lateinit var fullscreen: FrameLayout
    private lateinit var findBar: View
    private lateinit var findInput: EditText
    private lateinit var findCount: TextView

    private var customView: View? = null
    private var customCallback: WebChromeClient.CustomViewCallback? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    private val profilesSupported by lazy { WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE) }

    private val fileChooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data))
        fileCallback = null
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()
    private val yoru get() = getColor(R.color.yoru)

    // ================================================================ Start
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        store = Store(this)
        I18n.load(this, store.data.optString("language", "auto"))
        setContentView(R.layout.activity_main)
        I18n.watch(window.decorView)
        sync = SyncClient(this, store)
        blocker = AdBlocker(this, store)
        store.onChange = { kind, synced ->
            sync.noteChange(kind, synced)
            if (kind == "prefs" || kind == "all") { blocker.syncPrefs(); applyDarkAll(); refreshStartPages() } // Design auf der Startseite übernehmen
            updateUi()
        }
        sync.onMerged = { refreshStartPages(); deliverInbox() }
        sync.tabsProvider = { Pair(deviceName(), openTabsForSync()) }
        blocker.refreshExtended(false)
        blocker.refreshLists()
        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        if (profilesSupported) {
            try { ProfileStore.getInstance().deleteProfile(PRIVATE_PROFILE) } catch (_: Exception) { }
        }

        updates = UpdateCheck(this)
        watches = Watches(store)
        screenTime = ScreenTime(store)
        anilist = AniList(store)
        live = LiveWatch(store)
        LiveJob.schedule(this, live.list().length() > 0)
        phish = PhishGuard(filesDir)
        bg.execute { phish.refresh(); flushCookieReports() }
        timeTravel = TimeTravel(java.io.File(Profiles.dir(this), "zeitreise"))
        tempMail = TempMail(store)
        vault = PasswordVault(this)
        sync.passwords = vault
        vault.onChange = { sync.noteChange("passwords", true) }
        bindViews()
        applyInsets()

        val start = intentUrl(intent)
        if (!restoreTabs()) newTab(start ?: NEWTAB)
        else if (start != null) newTab(start)

        if (intent?.action == SearchWidget.ACTION_SEARCH) searchFromWidget()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = goBackOrLeave()
        })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (intent.action == SearchWidget.ACTION_SEARCH) { searchFromWidget(); return }
        intentUrl(intent)?.let { newTab(it) }
    }

    /** Vom Startbildschirm-Widget: neuer Tab, Adressleiste mit Tastatur */
    private fun searchFromWidget() {
        val a = active
        if (a == null || !a.url.startsWith(NEWTAB)) newTab(NEWTAB)
        address.post {
            address.requestFocus()
            (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(address, InputMethodManager.SHOW_IMPLICIT)
        }
    }

    /** Bildschirmzeit: Zeit für die Seite im aktiven Tab gutschreiben (nur solange Sakura sichtbar ist, nie in privaten Tabs) */
    private fun screenTimeTick() {
        val now = System.currentTimeMillis()
        val dt = if (stLast == 0L) 0.0 else ((now - stLast) / 1000.0).coerceAtMost(60.0)
        stLast = now
        pauseTick(dt)
        val t = active ?: return
        if (t.isPrivate || dt <= 0) return
        val u = realUrl(t)
        if (!u.startsWith("http")) return
        screenTime.add(Uri.parse(u).host ?: return, dt, now)
        if (++stTicks % 4 == 0) store.save()
    }

    /** Ruhemodus: nach X Minuten am Stück an eine Pause erinnern (wie am PC) */
    private var pauseSec = 0.0
    private var pausedAt = 0L
    private fun pauseTick(dt: Double) {
        val mins = Quiet.normalize(store.data.optJSONObject("quiet")).optInt("pause")
        if (mins == 0) { pauseSec = 0.0; return }
        pauseSec += dt
        if (pauseSec >= mins * 60) {
            pauseSec = 0.0
            Toast.makeText(this, I18n.t("Du bist seit {0} Minuten am Bildschirm – Zeit für eine kurze Pause. Schau ein paar Sekunden in die Ferne.", mins), Toast.LENGTH_LONG).show()
        }
    }

    override fun onResume() {
        super.onResume()
        if (pausedAt > 0 && System.currentTimeMillis() - pausedAt > 5 * 60_000) pauseSec = 0.0 // Pause gemacht
        stLast = System.currentTimeMillis(); stHandler.removeCallbacks(stTick); stHandler.postDelayed(stTick, 15000)
        active?.web?.onResume()
        if (sync.configured) sync.syncNow()
        updates.checkDaily { offerUpdate(it) }
        checkWatches()
    }

    override fun onDestroy() {
        tts?.shutdown()
        super.onDestroy()
    }

    override fun onPause() {
        pausedAt = System.currentTimeMillis()
        screenTimeTick(); stLast = 0L; stHandler.removeCallbacks(stTick)
        super.onPause()
        active?.web?.onPause()
        saveTabs()
        store.save()
        CookieManager.getInstance().flush()
    }

    private fun intentUrl(i: Intent?): String? {
        if (i == null) return null
        if (i.action == Intent.ACTION_WEB_SEARCH) {
            val q = i.getStringExtra("query") ?: return null
            return SyncModel.toUrl(q, store.prefs().optString("searchEngine"))
        }
        if (i.action == Intent.ACTION_VIEW) return i.dataString
        return null
    }

    private fun bindViews() {
        content = findViewById(R.id.content)
        pad = PadCursor(this, content, { active?.web }) { act -> padAction(act) }
        address = findViewById(R.id.address)
        btnStar = findViewById(R.id.btnStar)
        btnReload = findViewById(R.id.btnReload)
        btnBack = findViewById(R.id.btnBack)
        btnForward = findViewById(R.id.btnForward)
        shieldBadge = findViewById(R.id.shieldBadge)
        shieldIcon = findViewById(R.id.shieldIcon)
        tabCount = findViewById(R.id.tabCount)
        progress = findViewById(R.id.progress)
        topBar = findViewById(R.id.topBar)
        bottomBar = findViewById(R.id.bottomBar)
        fullscreen = findViewById(R.id.fullscreen)
        findBar = findViewById(R.id.findBar)
        findInput = findViewById(R.id.findInput)
        findCount = findViewById(R.id.findCount)
        findInput.addTextChangedListener(object : TextWatcher {
            override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}
            override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}
            override fun afterTextChanged(s: Editable?) {
                val q = s?.toString().orEmpty()
                if (q.isEmpty()) { active?.web?.clearMatches(); findCount.text = "" } else active?.web?.findAllAsync(q)
            }
        })
        findInput.setOnEditorActionListener { _, _, _ -> active?.web?.findNext(true); true }
        findViewById<View>(R.id.findNext).setOnClickListener { active?.web?.findNext(true) }
        findViewById<View>(R.id.findPrev).setOnClickListener { active?.web?.findNext(false) }
        findViewById<View>(R.id.findClose).setOnClickListener { closeFind() }
        setupSwipes()
        applyBar()

        address.setOnEditorActionListener { _, action, _ ->
            if (action == EditorInfo.IME_ACTION_GO || action == EditorInfo.IME_ACTION_DONE) {
                navigate(address.text.toString()); true
            } else false
        }
        address.setOnFocusChangeListener { _, has ->
            if (!has) { hideSuggest(); active?.let { address.setText(displayUrl(it.url)) } }
        }
        // Vorschläge beim Tippen: Suchmaschine, Lesezeichen, Verlauf (wie am PC)
        address.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(e: android.text.Editable?) {
                suggestHandler.removeCallbacks(suggestRun)
                if (!address.hasFocus() || e.isNullOrBlank()) { hideSuggest(); return }
                suggestHandler.postDelayed(suggestRun, 120)
            }
            override fun beforeTextChanged(a: CharSequence?, b: Int, c: Int, d: Int) {}
            override fun onTextChanged(a: CharSequence?, b: Int, c: Int, d: Int) {}
        })
        btnStar.setOnClickListener {
            val t = active ?: return@setOnClickListener
            val u = realUrl(t)
            if (u.isNotEmpty()) {
                val added = store.toggleBookmark(u, t.title)
                toast(if (added) "Lesezeichen gespeichert" else "Lesezeichen entfernt")
            }
        }
        btnReload.setOnClickListener {
            val t = active ?: return@setOnClickListener
            if (t.progress < 100) t.web.stopLoading() else t.web.reload()
        }
        btnBack.setOnClickListener { active?.web?.let { if (it.canGoBack()) it.goBack() } }
        btnForward.setOnClickListener { active?.web?.let { if (it.canGoForward()) it.goForward() } }
        findViewById<View>(R.id.btnHome).setOnClickListener { active?.web?.loadUrl(NEWTAB) }
        findViewById<View>(R.id.btnTabs).setOnClickListener { showTabs() }
        findViewById<View>(R.id.btnMenu).setOnClickListener { showMenu(it) }
        findViewById<View>(R.id.btnShield).setOnClickListener { showShield() }
    }

    private fun applyInsets() {
        val column = findViewById<View>(R.id.column)
        ViewCompat.setOnApplyWindowInsetsListener(column) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, maxOf(bars.bottom, ime.bottom))
            // Bei offener Tastatur die untere Leiste ausblenden, damit mehr Platz bleibt
            bottomBar.visibility = if (ime.bottom > 0) View.GONE else View.VISIBLE
            WindowInsetsCompat.CONSUMED
        }
    }

    // ================================================================ Tabs
    @SuppressLint("SetJavaScriptEnabled")
    private fun newTab(url: String?, isPrivate: Boolean = false, background: Boolean = false, opener: Tab? = null, lazy: Boolean = false, load: Boolean = true, account: Int = opener?.account ?: 0): Tab {
        val web = WebView(this)
        // Eigene Cookies und Anmeldungen: privat, Konto-Tab oder ein anderes Sakura-Profil
        val acc = if (isPrivate || !profilesSupported) 0 else account.coerceIn(0, 5)
        val webProfile = when {
            isPrivate -> PRIVATE_PROFILE
            acc > 0 -> Profiles.accountProfile(this, acc)
            else -> Profiles.webProfile(this)
        }
        if (webProfile != null && profilesSupported) {
            try {
                ProfileStore.getInstance().getOrCreateProfile(webProfile)
                WebViewCompat.setProfile(web, webProfile)
            } catch (_: Exception) { }
        }
        web.setBackgroundColor(if (url == null || url.startsWith(ASSETS)) yoru else Color.WHITE)
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = false
            mediaPlaybackRequiresUserGesture = true
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            if (isPrivate) cacheMode = WebSettings.LOAD_NO_CACHE
            // Ohne „wv“-Kennung, damit z. B. Google-Anmeldungen funktionieren
            userAgentString = userAgentString.replace("; wv)", ")").replace(Regex("Version/\\d+\\.\\d+ "), "")
        }
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, !isPrivate)
        // Passkeys (Anmelden ohne Passwort): WebView gibt Anfragen der Seite an Androids Passwort-/Passkey-Dienst weiter
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)) {
            try { WebSettingsCompat.setWebAuthenticationSupport(web.settings, WebSettingsCompat.WEB_AUTHENTICATION_SUPPORT_FOR_BROWSER) } catch (_: Exception) { }
        }
        applyDark(web)

        val tab = Tab(++tabCounter, web, isPrivate, opener?.id)
        // Werbeschutz: merken, worauf zuletzt getippt wurde (Link-Ziel), um umgeleitete Klicks zu erkennen
        @SuppressLint("ClickableViewAccessibility")
        web.setOnTouchListener { _, e ->
            if (e.actionMasked == MotionEvent.ACTION_UP) {
                val r = web.hitTestResult
                tab.tapAt = System.currentTimeMillis()
                tab.tapHref = if (r.type == WebView.HitTestResult.SRC_ANCHOR_TYPE || r.type == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE) r.extra else null
            }
            false
        }
        tab.account = acc
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "sakuraNative", setOf(ORIGIN)) { _, message, _, isMainFrame, reply ->
                if (isMainFrame) handleBridge(tab, message.data ?: "", reply)
            }
        }
        // Eigene Seiten (Startseite, Verwaltung) in derselben Sprache wie die App
        if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            WebViewCompat.addDocumentStartJavaScript(web, "window.SakuraLangOverride=${JSONObject.quote(I18n.lang)};", setOf(ORIGIN))
        }
        // Gemeinsam schauen und AniList: das Video der Seite meldet sich (nur Hauptrahmen, nur wenn Sakura das Skript einsetzt)
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "sakuraPage", setOf("*")) { _, message, _, isMainFrame, reply ->
                if (isMainFrame) onPageMessage(tab, message.data ?: "", reply)
            }
        }
        // Passwortmanager: Anmeldeformulare melden sich (Herkunft prüft Android, nicht die Seite)
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            WebViewCompat.addWebMessageListener(web, "sakuraPw", setOf("*")) { _, message, sourceOrigin, isMainFrame, _ ->
                if (isMainFrame) onPasswordMessage(tab, sourceOrigin.toString(), message.data ?: "")
            }
        }
        web.setOnLongClickListener { longPress(tab) }
        web.webViewClient = PageClient(tab)
        web.webChromeClient = ChromeClient(tab)
        web.setDownloadListener { dlUrl, ua, disposition, mime, _ -> download(dlUrl, ua, disposition, mime) }
        web.setFindListener { activeMatch, total, done ->
            if (tab === active && done) findCount.text = if (total == 0) "0 Treffer" else "${activeMatch + 1}/$total"
        }

        val index = if (opener != null) tabs.indexOf(opener) + 1 else tabs.size
        tab.group = opener?.group?.takeIf { groups.containsKey(it) && opener.isPrivate == isPrivate }
        tabs.add(index.coerceIn(0, tabs.size), tab)
        normalizeGroups()
        val target = url ?: NEWTAB
        if (!load) tab.url = "about:blank"
        else if (lazy) { tab.pendingUrl = target; tab.url = target } else web.loadUrl(target)
        if (!background || active == null) activate(tab) else updateUi()
        if (!isPrivate) sync.noteChange("tabs", true)
        return tab
    }

    // ---------- Wischgesten: über die Adressleiste = Tab wechseln, über die untere Leiste = zurück/vor
    // (die Bildschirmränder gehören bei vielen Handys schon der System-Zurück-Geste)
    @SuppressLint("ClickableViewAccessibility")
    private fun onSwipe(v: View, action: (Int) -> Unit) {
        var x0 = 0f
        var y0 = 0f
        v.setOnTouchListener { _, e ->
            when (e.actionMasked) {
                MotionEvent.ACTION_DOWN -> { x0 = e.rawX; y0 = e.rawY; false }
                MotionEvent.ACTION_UP -> {
                    val dx = e.rawX - x0
                    val dy = e.rawY - y0
                    if (kotlin.math.abs(dx) > dp(70) && kotlin.math.abs(dx) > kotlin.math.abs(dy) * 2) { action(if (dx > 0) 1 else -1); true } else false
                }
                else -> false
            }
        }
    }

    private var navSwipe: (Int) -> Unit = {}

    // ---------- Untere Leiste anpassen: bis zu 6 Knöpfe nach Wahl, Adressleiste oben oder unten
    private class BarAction(val id: String, val label: String, val icon: Int)
    private val barActions = listOf(
        BarAction("back", "Zurück", R.drawable.ic_back), BarAction("forward", "Vorwärts", R.drawable.ic_forward),
        BarAction("home", "Startseite", R.drawable.ic_home), BarAction("tabs", "Tabs", 0), BarAction("menu", "Menü", R.drawable.ic_menu),
        BarAction("newtab", "Neuer Tab", R.drawable.ic_plus), BarAction("private", "Neuer privater Tab", R.drawable.ic_private),
        BarAction("reload", "Neu laden", R.drawable.ic_reload), BarAction("ki", "KI fragen", R.drawable.ic_ki),
        BarAction("tempmail", "Wegwerf-E-Mail", R.drawable.ic_mail), BarAction("bookmarks", "Lesezeichen", R.drawable.ic_star),
        BarAction("history", "Verlauf", R.drawable.ic_history), BarAction("readlist", "Leseliste und Notizen", R.drawable.ic_book),
        BarAction("passwords", "Passwörter", R.drawable.ic_key), BarAction("downloads", "Downloads", R.drawable.ic_down),
        BarAction("share", "Teilen", R.drawable.ic_share), BarAction("screenshot", "Bildschirmfoto", R.drawable.ic_camera),
        BarAction("find", "Auf der Seite suchen", R.drawable.ic_search), BarAction("readaloud", "Vorlesen", R.drawable.ic_speaker),
        BarAction("translate", "Seite übersetzen", R.drawable.ic_translate), BarAction("screentime", "Bildschirmzeit", R.drawable.ic_hourglass),
        BarAction("focus", "Fokus-Modus", R.drawable.ic_focus))
    private val BAR_DEFAULT = listOf("back", "forward", "home", "tabs", "menu")
    private val fixedBarViews = HashMap<String, View>()

    private fun barConfig(): JSONObject = store.data.optJSONObject("mobileBar") ?: JSONObject()
    private fun barButtons(): List<String> {
        val a = barConfig().optJSONArray("buttons")
        var list = (if (a == null) BAR_DEFAULT else (0 until a.length()).map { a.optString(it) })
            .filter { id -> barActions.any { it.id == id } }.distinct().take(6)
        if ("menu" !in list) list = (if (list.size >= 6) list.take(5) else list) + "menu" // das Menü bleibt immer erreichbar
        return list
    }

    private fun runBarAction(id: String) {
        val t = active
        when (id) {
            "newtab" -> { newTab(NEWTAB); address.requestFocus() }
            "private" -> newTab(NEWTAB, isPrivate = true)
            "reload" -> t?.web?.reload()
            "ki" -> showKi()
            "tempmail", "bookmarks", "history", "readlist", "passwords", "downloads", "screentime", "focus" -> openManage(id)
            "share" -> t?.let { startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, it.title).putExtra(Intent.EXTRA_TEXT, realUrl(it)), I18n.t("Teilen"))) }
            "screenshot" -> t?.let { if (realUrl(it).startsWith("http")) takeShot(it) else toast("Auf dieser Seite geht kein Bildschirmfoto.") }
            "find" -> openFind()
            "readaloud" -> t?.let { readAloud(it) }
            "translate" -> t?.let { translate(it) }
        }
    }

    /** Leiste nach der Einstellung aufbauen und die Adressleiste oben oder unten anordnen */
    private fun applyBar() {
        val bar = bottomBar as LinearLayout
        if (fixedBarViews.isEmpty()) {
            fixedBarViews["back"] = btnBack; fixedBarViews["forward"] = btnForward
            fixedBarViews["home"] = findViewById(R.id.btnHome); fixedBarViews["tabs"] = findViewById(R.id.btnTabs); fixedBarViews["menu"] = findViewById(R.id.btnMenu)
        }
        bar.removeAllViews()
        for (id in barButtons()) {
            val a = barActions.first { it.id == id }
            val v = fixedBarViews[id] ?: ImageButton(this).apply {
                setImageResource(a.icon); setBackgroundResource(R.drawable.ripple); scaleType = ImageView.ScaleType.CENTER
                setOnClickListener { runBarAction(id) }
            }.also { fixedBarViews[id] = it }
            v.contentDescription = I18n.t(a.label)
            if (id != "tabs") v.setOnLongClickListener { openManage("settings-bar"); true } // gedrückt halten = Leiste anpassen
            (v.parent as? ViewGroup)?.removeView(v)
            bar.addView(v, LinearLayout.LayoutParams(0, -1, 1f))
            onSwipe(v, navSwipe)
        }
        // Adressleiste oben (Standard) oder unten über den Knöpfen
        val col = findViewById<LinearLayout>(R.id.column)
        val bottom = barConfig().optBoolean("addressBottom", false)
        val order = if (bottom) listOf<View>(content, findBar, progress, topBar, bottomBar) else listOf<View>(topBar, progress, content, findBar, bottomBar)
        if ((0 until col.childCount).map { col.getChildAt(it) } != order) {
            col.removeAllViews()
            for (v in order) col.addView(v)
        }
        updateUi()
    }

    private fun setupSwipes() {
        // Adressleiste: nach links wischen = nächster Tab, nach rechts = vorheriger (nur solange nicht getippt wird)
        val tabSwipe: (Int) -> Unit = { dir ->
            val t = active
            if (t != null && !address.hasFocus()) {
                val list = tabs.filter { it.isPrivate == t.isPrivate }
                val i = list.indexOf(t) - dir
                if (i in list.indices) { activate(list[i]); toast("Tab ${i + 1} von ${list.size}") }
            }
        }
        onSwipe(address, tabSwipe)
        onSwipe(findViewById(R.id.addressBox), tabSwipe)
        // Untere Leiste: nach rechts wischen = zurück, nach links = vor
        navSwipe = { dir ->
            val w = active?.web
            if (w != null) {
                if (dir > 0 && w.canGoBack()) w.goBack()
                if (dir < 0 && w.canGoForward()) w.goForward()
            }
        }
        onSwipe(bottomBar, navSwipe)
        (bottomBar as? ViewGroup)?.let { g -> for (i in 0 until g.childCount) onSwipe(g.getChildAt(i), navSwipe) }
    }

    private fun activate(tab: Tab) {
        if (findBar.visibility == View.VISIBLE) closeFind()
        tab.group?.let { groups[it]?.collapsed = false }
        active?.let { if (it !== tab) { captureThumb(it); it.web.onPause(); it.lastActive = System.currentTimeMillis() } }
        tab.lastActive = System.currentTimeMillis()
        active = tab
        content.removeAllViews()
        (tab.web.parent as? ViewGroup)?.removeView(tab.web)
        content.addView(tab.web, FrameLayout.LayoutParams(-1, -1))
        if (::pad.isInitialized) pad.reattach()
        // sanfter Übergang beim Tab-Wechsel
        tab.web.alpha = 0.35f
        tab.web.animate().alpha(1f).setDuration(200).start()
        tab.web.onResume()
        tab.pendingUrl?.let { tab.pendingUrl = null; tab.web.loadUrl(it) }
        address.clearFocus()
        address.setText(displayUrl(tab.url))
        updateUi()
    }

    private fun closeTab(tab: Tab) {
        val i = tabs.indexOf(tab)
        if (i < 0) return
        tabs.removeAt(i)
        if (active === tab) {
            content.removeAllViews()
            active = null
        }
        tab.web.stopLoading()
        tab.web.destroy()
        if (!tab.isPrivate) sync.noteChange("tabs", true)
        if (tab.isPrivate && tabs.none { it.isPrivate } && profilesSupported) {
            // Letzter privater Tab zu → alle privaten Cookies und Daten löschen
            content.postDelayed({
                try { ProfileStore.getInstance().deleteProfile(PRIVATE_PROFILE) } catch (_: Exception) { }
            }, 500)
        }
        normalizeGroups()
        if (tabs.isEmpty()) { newTab(NEWTAB); return }
        if (active == null) {
            val opener = tabs.firstOrNull { it.id == tab.openerId }
            activate(opener ?: tabs[minOf(i, tabs.size - 1)])
        } else updateUi()
    }

    private fun goBackOrLeave() {
        when {
            customView != null -> customCallback?.onCustomViewHidden()
            findBar.visibility == View.VISIBLE -> closeFind()
            address.hasFocus() -> { address.clearFocus(); hideKeyboard() }
            active?.web?.canGoBack() == true -> active!!.web.goBack()
            active?.openerId != null -> closeTab(active!!)
            else -> moveTaskToBack(true)
        }
    }

    private fun saveTabs() {
        if (switchingProfile) return
        val list = tabs.filter { !it.isPrivate }
        val arr = JSONArray()
        val tabGroups = JSONArray()
        val times = JSONArray()
        val accounts = JSONArray()
        list.forEach { arr.put(it.web.url ?: it.pendingUrl ?: it.url); tabGroups.put(it.group ?: ""); times.put(it.lastActive); accounts.put(it.account) }
        val gs = JSONArray()
        for (g in groups.values) gs.put(JSONObject().put("id", g.id).put("name", g.name).put("color", g.color).put("collapsed", g.collapsed))
        getSharedPreferences(Profiles.prefsName(this, "tabs"), MODE_PRIVATE).edit()
            .putString("urls", arr.toString())
            .putString("tabGroups", tabGroups.toString())
            .putString("lastActive", times.toString())
            .putString("accounts", accounts.toString())
            .putString("groups", gs.toString())
            .putInt("active", list.indexOf(active).coerceAtLeast(0))
            .apply()
    }

    private fun restoreTabs(): Boolean {
        val sp = getSharedPreferences(Profiles.prefsName(this, "tabs"), MODE_PRIVATE)
        val arr = try { JSONArray(sp.getString("urls", "[]")) } catch (_: Exception) { JSONArray() }
        if (arr.length() == 0) return false
        val act = sp.getInt("active", 0)
        val gs = try { JSONArray(sp.getString("groups", "[]")) } catch (_: Exception) { JSONArray() }
        for (g in SyncModel.objects(gs)) {
            val id = g.optString("id")
            if (id.isEmpty()) continue
            groups[id] = TabGroup(id, g.optString("name"), g.optString("color", "sakura"), g.optBoolean("collapsed"))
            id.removePrefix("g").toIntOrNull()?.let { groupCounter = maxOf(groupCounter, it) }
        }
        val tg = try { JSONArray(sp.getString("tabGroups", "[]")) } catch (_: Exception) { JSONArray() }
        val times = try { JSONArray(sp.getString("lastActive", "[]")) } catch (_: Exception) { JSONArray() }
        val accs = try { JSONArray(sp.getString("accounts", "[]")) } catch (_: Exception) { JSONArray() }
        val created = (0 until arr.length()).map { i ->
            newTab(arr.optString(i), background = true, lazy = true, account = accs.optInt(i, 0)).also { t ->
                t.group = tg.optString(i).takeIf { it.isNotEmpty() && groups.containsKey(it) }
                times.optLong(i, 0L).takeIf { it > 0 }?.let { t.lastActive = it }
            }
        }
        normalizeGroups()
        activate(created[act.coerceIn(0, created.size - 1)])
        created.forEachIndexed { i, t -> if (t !== active) times.optLong(i, 0L).takeIf { it > 0 }?.let { t.lastActive = it } }
        return true
    }

    private fun navigate(input: String) {
        val url = SyncModel.toUrl(input, store.prefs().optString("searchEngine")) ?: return
        hideSuggest()
        address.clearFocus()
        hideKeyboard()
        active?.web?.loadUrl(url)
    }

    // ---------- Suchen auf der Seite
    private fun openFind() {
        findBar.visibility = View.VISIBLE
        findInput.requestFocus()
        (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(findInput, 0)
        if (findInput.text.isNotEmpty()) active?.web?.findAllAsync(findInput.text.toString())
    }

    private fun closeFind() {
        findBar.visibility = View.GONE
        active?.web?.clearMatches()
        findCount.text = ""
        (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(findInput.windowToken, 0)
    }

    // ---------- Webseiten abdunkeln
    private fun applyDark(web: WebView, host: String? = Uri.parse(web.url ?: "").host) {
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(web.settings, store.prefs().optString("siteTheme") == "force" || isDarkSite(host))
        }
    }
    private fun siteKey(host: String?) = host?.lowercase()?.removePrefix("www.") ?: ""
    private fun isDarkSite(host: String?): Boolean {
        val a = store.data.optJSONArray("darkSites") ?: return false
        val h = siteKey(host); return h.isNotEmpty() && (0 until a.length()).any { a.optString(it) == h }
    }
    private fun siteTextZoom(host: String?): Int = store.data.optJSONObject("textZoomSites")?.optInt(siteKey(host), 100) ?: 100

    private fun applyDarkAll() = tabs.forEach { applyDark(it.web) }

    // ---------- Leseliste und Notizen (wie am PC, nur auf diesem Gerät)
    private val readlistScript: String by lazy {
        try {
            val lib = assets.open("readability.js").bufferedReader().use { it.readText() }
            val grab = assets.open("readlist-grab.js").bufferedReader().use { it.readText() }
            "(function(){\n$lib\n;window.__sakuraReadability = Readability;})();\n$grab"
        } catch (_: Exception) { "" }
    }

    private fun addToReadlist(t: Tab) {
        val url = realUrl(t)
        if (!url.startsWith("http")) { toast("Diese Seite kann nicht gespeichert werden"); return }
        if (readlistScript.isEmpty()) { toast(store.readlistAdd(url, t.title, null)); return }
        t.web.evaluateJavascript(readlistScript) { res ->
            val grab = try { JSONObject(res) } catch (_: Exception) { null }
            toast(store.readlistAdd(url, t.title, grab))
        }
    }

    private fun editNote(t: Tab) {
        val url = realUrl(t)
        if (store.noteKey(url) == null) { toast("Notizen gehen nur auf normalen Webseiten"); return }
        val old = store.noteFor(url)?.optString("text") ?: ""
        val input = EditText(this).apply {
            setText(old)
            hint = "Schreib hier etwas – Sakura zeigt es dir beim nächsten Besuch wieder."
            minLines = 4
            gravity = Gravity.TOP or Gravity.START
            setPadding(dp(16), dp(12), dp(16), dp(12))
        }
        val b = AlertDialog.Builder(this).setTitle("Notiz zu dieser Seite").setView(input)
            .setPositiveButton("Speichern") { _, _ -> store.noteSet(url, t.title, input.text.toString()); toast(if (input.text.isBlank()) "Notiz gelöscht" else "Notiz gespeichert") }
            .setNegativeButton("Abbrechen", null)
        if (old.isNotEmpty()) b.setNeutralButton("Löschen") { _, _ -> store.noteSet(url, t.title, ""); toast("Notiz gelöscht") }
        I18n.dialog(b.show())
    }

    /** Beim Laden einer Seite mit Notiz kurz daran erinnern (einmal pro Adresse und Tab) */
    private fun remindNote(t: Tab, url: String) {
        if (t.isPrivate || t.noteShownFor == url) return
        val n = store.noteFor(url) ?: return
        t.noteShownFor = url
        if (t === active) Toast.makeText(this, I18n.tr("Deine Notiz: " + n.optString("text").take(120)), Toast.LENGTH_LONG).show()
    }

    // ---------- Cookie-Banner automatisch ablehnen (assets/cookie-reject.js, gleiche Datei wie am PC)
    private val cookieScript: String by lazy {
        try { assets.open("cookie-reject.js").bufferedReader().use { it.readText() } } catch (_: Exception) { "" }
    }

    private fun cookieAllowList(): Set<String> {
        val a = store.prefs().optJSONArray("cookieAllow") ?: return emptySet()
        return (0 until a.length()).map { a.optString(it) }.toSet()
    }

    private fun runCookieReject(view: WebView, url: String) {
        if (!url.startsWith("http://") && !url.startsWith("https://")) return
        if (!store.prefs().optBoolean("cookieReject", true) || cookieScript.isEmpty()) return
        val host = hostOf(url) ?: return
        if (host in cookieAllowList()) return
        // Gemeldete Seiten: gründlicher ablehnen und den Banner notfalls ausblenden (wie am PC)
        val top = host.removePrefix("www.")
        val hard = cookieHard().any { top == it || top.endsWith(".$it") }
        view.evaluateJavascript((if (hard) "window.__sakuraCookieHard = true;\n" else "") + cookieScript, null)
    }

    // ---------- Langes Drücken auf Links und Bilder (wie das Rechtsklick-Menü am PC)
    private fun copyToClipboard(text: String, done: String) {
        (getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager)
            .setPrimaryClip(android.content.ClipData.newPlainText("Sakura", text))
        toast(done)
    }

    private fun longPress(t: Tab): Boolean {
        val r = t.web.hitTestResult
        val extra = r.extra ?: return false
        when (r.type) {
            WebView.HitTestResult.SRC_ANCHOR_TYPE -> { linkMenu(t, extra, null); return true }
            WebView.HitTestResult.IMAGE_TYPE -> { linkMenu(t, null, extra); return true }
            WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE -> {
                // Bild mit Link: die Linkadresse holt WebView getrennt
                val h = android.os.Handler(mainLooper) { m -> linkMenu(t, m.data.getString("url")?.takeIf { it.startsWith("http") }, extra); true }
                t.web.requestFocusNodeHref(h.obtainMessage()); return true
            }
        }
        return false
    }

    private fun linkMenu(t: Tab, link: String?, image: String?) {
        val items = mutableListOf<Pair<String, () -> Unit>>()
        if (link != null && link.startsWith("http")) {
            items += "Vorschau" to { linkPreview(t, link) }
            items += "In neuem Tab öffnen" to { newTab(link, isPrivate = t.isPrivate, background = true, opener = t); toast("Im Hintergrund geöffnet") }
            if (!t.isPrivate) items += "In privatem Tab öffnen" to { newTab(link, isPrivate = true); Unit }
            if (profilesSupported && !t.isPrivate) items += "In Konto-Tab öffnen …" to { chooseAccount(link) }
            items += "Link kopieren" to { copyToClipboard(link, "Link kopiert") }
            items += "Link teilen …" to { startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link), I18n.t("Teilen"))) }
        }
        if (image != null && (image.startsWith("http") || image.startsWith("data:"))) {
            if (image.startsWith("http")) items += "Bild in neuem Tab öffnen" to { newTab(image, isPrivate = t.isPrivate, background = true, opener = t); toast("Im Hintergrund geöffnet") }
            items += "Bild speichern" to { download(image, t.web.settings.userAgentString, null, null) }
            if (image.startsWith("http")) {
                items += "Bildadresse kopieren" to { copyToClipboard(image, "Bildadresse kopiert") }
                val enc = Uri.encode(image)
                items += "Bild rückwärts suchen: Google Lens" to { newTab("https://lens.google.com/uploadbyurl?url=$enc", isPrivate = t.isPrivate, opener = t); Unit }
                items += "Bild rückwärts suchen: Bing" to { newTab("https://www.bing.com/images/search?view=detailv2&iss=sbi&q=imgurl:$enc", isPrivate = t.isPrivate, opener = t); Unit }
                items += "Bild rückwärts suchen: Yandex" to { newTab("https://yandex.com/images/search?rpt=imageview&url=$enc", isPrivate = t.isPrivate, opener = t); Unit }
            }
        }
        if (items.isEmpty()) return
        val title = (link ?: image ?: "").let { if (it.startsWith("data:")) I18n.t("Bild") else it.take(120) }
        I18n.dialog(AlertDialog.Builder(this).setTitle(title)
            .setItems(items.map { I18n.t(it.first) }.toTypedArray()) { _, i -> items[i].second() }.show())
    }

    // ---------- Bild-in-Bild: Video schwebt über anderen Apps weiter (per Menü oder beim Verlassen im Vollbild)
    private fun pipParams(): android.app.PictureInPictureParams? = if (Build.VERSION.SDK_INT >= 26)
        android.app.PictureInPictureParams.Builder().setAspectRatio(android.util.Rational(16, 9)).build() else null

    private fun startPip(t: Tab) {
        if (Build.VERSION.SDK_INT < 26 || !packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE)) { toast("Bild-in-Bild geht auf diesem Handy nicht."); return }
        // Video der Seite in den Vollbildmodus holen, dann schweben lassen
        t.web.evaluateJavascript("""(function(){var v=[].slice.call(document.querySelectorAll('video')).sort(function(a,b){return (b.paused?0:1e9)+b.clientWidth*b.clientHeight-((a.paused?0:1e9)+a.clientWidth*a.clientHeight);})[0];
          if(!v)return 'none'; if(v.paused)v.play().catch(function(){}); var f=v.requestFullscreen||v.webkitRequestFullscreen; if(f){f.call(v).catch(function(){});} return 'ok';})()""") { r ->
            if (r?.contains("none") == true) { toast("Auf dieser Seite läuft kein Video."); return@evaluateJavascript }
            content.postDelayed({ try { pipParams()?.let { enterPictureInPictureMode(it) } } catch (_: Exception) { } }, 600)
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        // Video läuft im Vollbild und du gehst zum Startbildschirm → als Bild-in-Bild weiterlaufen lassen
        if (customView != null && Build.VERSION.SDK_INT >= 26 && packageManager.hasSystemFeature(android.content.pm.PackageManager.FEATURE_PICTURE_IN_PICTURE)) {
            try { pipParams()?.let { enterPictureInPictureMode(it) } } catch (_: Exception) { }
        }
    }

    // ---------- Textmarker (wie am PC, assets/highlight.js): markierten Text gelb hinterlegen, bleibt beim nächsten Besuch
    private val hlScript: String by lazy { try { assets.open("highlight.js").bufferedReader().use { it.readText() } } catch (_: Exception) { "" } }
    private val hlCss = "::highlight(sakura-gelb){background-color:rgba(255,214,10,.5)}::highlight(sakura-rosa){background-color:rgba(242,140,175,.5)}::highlight(sakura-gruen){background-color:rgba(120,220,140,.45)}::highlight(sakura-blau){background-color:rgba(120,180,255,.45)}"
    private fun hlPrefix() = "(function(){if(!document.getElementById('sakura-hl-css')){var s=document.createElement('style');s.id='sakura-hl-css';s.textContent=${JSONObject.quote(hlCss)};(document.head||document.documentElement).appendChild(s);}})();\n$hlScript\n"
    private fun hlList(url: String): JSONArray? = store.noteKey(url)?.let { store.data.optJSONObject("highlights")?.optJSONArray(it) }

    private fun paintHighlights(tab: Tab, view: WebView, url: String) {
        if (tab.isPrivate || hlScript.isEmpty()) return
        val list = hlList(url) ?: return
        if (list.length() == 0) return
        view.evaluateJavascript(hlPrefix() + ";window.__sakuraHL && __sakuraHL.paint($list)", null)
    }

    private fun highlightSelection(t: Tab) {
        val url = realUrl(t)
        val key = store.noteKey(url)
        if (t.isPrivate || key == null || hlScript.isEmpty()) { toast("Markieren geht hier leider nicht."); return }
        t.web.evaluateJavascript(hlPrefix() + ";JSON.stringify(window.__sakuraHL ? __sakuraHL.addSelection('gelb') : null)") { res ->
            val r = try { JSONObject(org.json.JSONTokener(res).nextValue() as String) } catch (_: Exception) { null }
            if (r == null || r.optString("text").isEmpty()) { toast("Markieren geht hier leider nicht."); return@evaluateJavascript }
            val all = store.data.optJSONObject("highlights") ?: JSONObject().also { store.data.put("highlights", it) }
            val list = all.optJSONArray(key) ?: JSONArray().also { all.put(key, it) }
            list.put(JSONObject().put("id", SyncModel.newId()).put("text", r.optString("text").take(5000)).put("prefix", r.optString("prefix").take(40))
                .put("suffix", r.optString("suffix").take(40)).put("color", "gelb").put("url", url).put("title", t.title).put("at", System.currentTimeMillis()))
            store.save()
            toast("Markiert")
        }
    }

    /** Beim Markieren von Text auf einer Webseite: „Markieren“ und „KI fragen“ zu Kopieren/Teilen dazulegen */
    override fun onActionModeStarted(mode: android.view.ActionMode) {
        super.onActionModeStarted(mode)
        val t = active ?: return
        if (currentFocus !is WebView || !realUrl(t).startsWith("http")) return
        if (!t.isPrivate) mode.menu.add(I18n.t("Markieren")).setOnMenuItemClickListener { highlightSelection(t); mode.finish(); true }
        mode.menu.add(I18n.t("KI fragen")).setOnMenuItemClickListener {
            t.web.evaluateJavascript("String(window.getSelection())") { res ->
                val text = try { org.json.JSONTokener(res).nextValue() as String } catch (_: Exception) { "" }
                if (text.isNotBlank()) kiAsk(t, "ask", text)
            }
            mode.finish(); true
        }
    }

    // ---------- KI-Fenster (am PC die KI-Seitenleiste): ChatGPT, Gemini oder Mistral mit dem eigenen Konto
    private val kiProviders = listOf(
        Triple("chatgpt", "ChatGPT", "https://chatgpt.com/" to "https://chatgpt.com/?q="),
        Triple("gemini", "Google Gemini", "https://gemini.google.com/app" to null),
        Triple("mistral", "Mistral", "https://chat.mistral.ai/chat" to "https://chat.mistral.ai/chat?q="))
    private var kiWeb: WebView? = null
    private fun kiProvider() = kiProviders.firstOrNull { it.first == store.data.optJSONObject("ki")?.optString("provider") } ?: kiProviders[0]

    @SuppressLint("SetJavaScriptEnabled")
    private fun showKi(loadUrl: String? = null) {
        val web = kiWeb ?: WebView(this).also { w ->
            w.settings.javaScriptEnabled = true; w.settings.domStorageEnabled = true
            w.settings.userAgentString = w.settings.userAgentString.replace("; wv)", ")").replace(Regex("Version/\\d+\\.\\d+ "), "")
            w.webViewClient = WebViewClient()
            kiWeb = w
            w.loadUrl(kiProvider().third.first)
        }
        if (loadUrl != null) web.loadUrl(loadUrl)
        (web.parent as? ViewGroup)?.removeView(web)
        val dlg = Dialog(this)
        val wrap = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundResource(R.drawable.sheet_bg); setPadding(dp(10), dp(10), dp(10), dp(10)) }
        val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val title = TextView(this).apply { text = kiProvider().second; textSize = 17f; typeface = Typeface.DEFAULT; setTextColor(getColor(R.color.washi)); setPadding(dp(8), 0, 0, 0) }
        bar.addView(title, LinearLayout.LayoutParams(0, -2, 1f))
        fun chip(label: String, onClick: () -> Unit) = TextView(this).apply {
            text = I18n.t(label); textSize = 13.5f; setTextColor(getColor(R.color.washi)); setBackgroundResource(R.drawable.glass_card)
            setPadding(dp(12), dp(8), dp(12), dp(8)); setOnClickListener { onClick() }
        }
        bar.addView(chip("Seite zusammenfassen") { active?.let { kiAsk(it, "summary", "") } }, LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(6) })
        bar.addView(chip("Anbieter") {
            I18n.dialog(AlertDialog.Builder(this).setTitle("Anbieter").setItems(kiProviders.map { it.second }.toTypedArray()) { _, i ->
                store.data.put("ki", JSONObject().put("provider", kiProviders[i].first)); store.save()
                title.text = kiProviders[i].second; web.loadUrl(kiProviders[i].third.first)
            }.show())
        }, LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(6) })
        bar.addView(chip("✕") { dlg.dismiss() })
        wrap.addView(bar, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })
        wrap.addView(web, LinearLayout.LayoutParams(-1, 0, 1f))
        dlg.setContentView(wrap)
        dlg.window?.apply {
            setBackgroundDrawableResource(android.R.color.transparent)
            setLayout(-1, (resources.displayMetrics.heightPixels * 0.85).toInt())
            setGravity(Gravity.BOTTOM)
        }
        dlg.setOnDismissListener { (web.parent as? ViewGroup)?.removeView(web) }
        I18n.dialog(dlg.apply { show() })
    }

    /** Frage oder Zusammenfassung an den gewählten Anbieter (ChatGPT/Mistral über die Adresse, Gemini über die Zwischenablage) */
    private fun kiAsk(t: Tab, kind: String, text: String) {
        val url = realUrl(t)
        if (kind == "summary" && !url.startsWith("http")) { toast("Öffne zuerst eine Webseite."); return }
        val go = { prompt: String ->
            val p = kiProvider()
            if (p.third.second != null) showKi(p.third.second + Uri.encode(prompt))
            else { copyToClipboard(prompt, I18n.t("Text kopiert – füge ihn bei {0} ein.", p.second)); showKi() }
        }
        if (kind == "summary") t.web.evaluateJavascript("(document.body ? document.body.innerText : '').replace(/\\s+/g, ' ').trim().slice(0, 3500)") { res ->
            val body = try { org.json.JSONTokener(res).nextValue() as String } catch (_: Exception) { "" }
            go(I18n.t("Fasse diese Webseite kurz auf Deutsch zusammen (Stichpunkte):\n{0}\n{1}\n\n{2}", t.title, url, body))
        } else go(I18n.t("Erkläre mir das bitte kurz auf Deutsch:\n\n{0}\n\n(Quelle: {1})", text.take(3500), url))
    }

    // ---------- Ansicht, Video und Ton (wie die Medien-Leiste am PC, assets/media.js)
    private val mediaScript: String by lazy { try { assets.open("media.js").bufferedReader().use { it.readText() } } catch (_: Exception) { "" } }
    private fun siteMedia(host: String?): JSONObject = store.data.optJSONObject("mediaSites")?.optJSONObject(siteKey(host)) ?: JSONObject()
    private fun mediaApply(t: Tab, patch: JSONObject) {
        if (mediaScript.isEmpty() || !realUrl(t).startsWith("http")) return
        t.web.evaluateJavascript("$mediaScript\n;window.__sakuraMedia && __sakuraMedia.apply($patch)", null)
    }
    private fun applySiteMedia(tab: Tab, view: WebView, url: String) {
        if (!url.startsWith("http")) return
        val m = siteMedia(Uri.parse(url).host)
        if (m.length() > 0 && mediaScript.isNotEmpty()) view.evaluateJavascript("$mediaScript\n;window.__sakuraMedia && __sakuraMedia.apply($m)", null)
    }
    private fun saveSiteMedia(host: String?, key: String, value: Any) {
        val h = siteKey(host); if (h.isEmpty()) return
        val all = store.data.optJSONObject("mediaSites") ?: JSONObject().also { store.data.put("mediaSites", it) }
        val m = all.optJSONObject(h) ?: JSONObject().also { all.put(h, it) }
        m.put(key, value)
        if (m.optInt("brightness", 100) == 100 && m.optInt("bass", 0) == 0 && !m.optBoolean("dialog")) all.remove(h)
        store.save()
    }

    private var sleepRun: Runnable? = null
    private fun setSleep(minutes: Int, t: Tab?) {
        sleepRun?.let { content.removeCallbacks(it) }; sleepRun = null
        for (x in tabs) if (realUrl(x).startsWith("http") && mediaScript.isNotEmpty()) x.web.evaluateJavascript("$mediaScript\n;window.__sakuraMedia && __sakuraMedia.sleepAtEnd(false)", null)
        when {
            minutes > 0 -> {
                val r = Runnable { for (x in tabs) if (realUrl(x).startsWith("http") && mediaScript.isNotEmpty()) x.web.evaluateJavascript("$mediaScript\n;window.__sakuraMedia && __sakuraMedia.pauseAll()", null); toast("Sleep-Timer: Wiedergabe angehalten. Gute Nacht!") }
                sleepRun = r; content.postDelayed(r, minutes * 60_000L)
                toast(I18n.t("Hält in {0} Min. an", minutes))
            }
            minutes == -1 && t != null -> { t.web.evaluateJavascript("$mediaScript\n;window.__sakuraMedia && __sakuraMedia.sleepAtEnd(true)", null); toast("Hält am Ende der Folge an") }
        }
    }

    private fun showViewSheet(t: Tab) {
        val host = Uri.parse(realUrl(t)).host
        val dlg = Dialog(this)
        val wrap = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundResource(R.drawable.sheet_bg); setPadding(dp(18), dp(14), dp(18), dp(18)) }
        fun label(s: String, big: Boolean = false) = TextView(this).apply { text = s; setTextColor(getColor(if (big) R.color.washi else R.color.usuzumi)); textSize = if (big) 20f else 13.5f; if (big) typeface = Typeface.DEFAULT; setPadding(0, dp(if (big) 0 else 12), 0, dp(4)) }
        fun slider(min: Int, max: Int, value: Int, fmt: (Int) -> String, onSet: (Int) -> Unit): View {
            val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
            val v = TextView(this).apply { text = fmt(value); setTextColor(getColor(R.color.washi)); textSize = 14f; minWidth = dp(56) }
            val bar = SeekBar(this).apply { this.max = max - min; progress = value - min
                setOnSeekBarChangeListener(object : SeekBar.OnSeekBarChangeListener {
                    override fun onProgressChanged(sb: SeekBar?, p: Int, user: Boolean) { v.text = fmt(p + min); if (user) onSet(p + min) }
                    override fun onStartTrackingTouch(sb: SeekBar?) {}
                    override fun onStopTrackingTouch(sb: SeekBar?) {}
                }) }
            row.addView(bar, LinearLayout.LayoutParams(0, -2, 1f)); row.addView(v); return row
        }
        fun switch(text: String, on: Boolean, onSet: (Boolean) -> Unit) = Switch(this).apply { this.text = text; isChecked = on; setTextColor(getColor(R.color.washi)); textSize = 15f; setPadding(0, dp(8), 0, dp(8)); setOnCheckedChangeListener { _, b -> onSet(b) } }
        wrap.addView(label(I18n.t("Ansicht, Video und Ton"), true))
        wrap.addView(label(I18n.t("Textgröße auf {0}", siteKey(host))))
        wrap.addView(slider(50, 200, siteTextZoom(host), { "$it %" }) { z ->
            val all = store.data.optJSONObject("textZoomSites") ?: JSONObject().also { store.data.put("textZoomSites", it) }
            if (z == 100) all.remove(siteKey(host)) else all.put(siteKey(host), z)
            store.save(); t.web.settings.textZoom = z
        })
        wrap.addView(switch(I18n.t("Diese Seite dunkel anzeigen"), isDarkSite(host)) { on ->
            val set = (store.data.optJSONArray("darkSites")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: emptyList()).toMutableSet()
            if (on) set.add(siteKey(host)) else set.remove(siteKey(host))
            store.data.put("darkSites", JSONArray(set.toList())); store.save(); applyDark(t.web, host); t.web.reload()
        })
        val m = siteMedia(host)
        wrap.addView(label(I18n.t("Video")))
        wrap.addView(switch(I18n.t("Kino-Modus – alles außer dem Video abdunkeln"), false) { on -> mediaApply(t, JSONObject().put("cinema", on)) })
        wrap.addView(label(I18n.t("Helligkeit")))
        wrap.addView(slider(30, 200, m.optInt("brightness", 100), { "$it %" }) { b -> saveSiteMedia(host, "brightness", b); mediaApply(t, JSONObject().put("brightness", b)) })
        wrap.addView(label(I18n.t("Lautstärke")))
        wrap.addView(slider(0, 200, 100, { "$it %" }) { v -> mediaApply(t, JSONObject().put("volume", v)) })
        wrap.addView(switch(I18n.t("Dialog-Verstärker – Stimmen deutlicher"), m.optBoolean("dialog")) { on -> saveSiteMedia(host, "dialog", on); mediaApply(t, JSONObject().put("dialog", on)) })
        wrap.addView(label(I18n.t("Sleep-Timer")))
        val chips = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for ((v, l) in listOf(0 to "Aus", 15 to "15 Min.", 30 to "30 Min.", 60 to "1 Std.", -1 to "Ende der Folge")) {
            chips.addView(TextView(this).apply { text = I18n.t(l); textSize = 13f; setTextColor(getColor(R.color.washi)); setBackgroundResource(R.drawable.glass_card)
                setPadding(dp(10), dp(8), dp(10), dp(8)); setOnClickListener { setSleep(v, t); dlg.dismiss() } },
                LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(6) })
        }
        wrap.addView(HorizontalScrollView(this).apply { isHorizontalScrollBarEnabled = false; addView(chips) })
        dlg.setContentView(ScrollView(this).apply { addView(wrap) })
        dlg.window?.apply { setBackgroundDrawableResource(android.R.color.transparent); setLayout(-1, -2); setGravity(Gravity.BOTTOM) }
        I18n.dialog(dlg.apply { show() })
    }

    // ---------- Twitch: Emotes von 7TV/BTTV/FFZ im Chat (assets/twitch.js wie am PC)
    private val twitchScript: String by lazy { try { assets.open("twitch.js").bufferedReader().use { it.readText() } } catch (_: Exception) { "" } }
    private fun runTwitch(tab: Tab, view: WebView, url: String) {
        val host = Uri.parse(url).host ?: return
        if (!(host == "twitch.tv" || host.endsWith(".twitch.tv")) || twitchScript.isEmpty() || !store.prefs().optBoolean("twitchEmotes", true)) return
        val shim = """(function(){ if (window.sakuraTwitch || !window.sakuraPage) return; var n = 0, w = {};
  sakuraPage.addEventListener('message', function(e){ try { var m = JSON.parse(e.data); if (m && w[m.id]) { w[m.id](m.emotes || {}); delete w[m.id]; } } catch (x) {} });
  window.sakuraTwitch = { emotes: function(login){ return new Promise(function(res){ var id = ++n; w[id] = res; sakuraPage.postMessage(JSON.stringify({ kind: 'emotes', login: login, id: id })); }); } };
})();"""
        view.evaluateJavascript("$shim\nwindow.__sakuraTwitchConfig = { emotes: true, points: false };\n$twitchScript", null)
    }

    // ---------- Live-Benachrichtigungen für Twitch- und YouTube-Kanäle
    private fun toggleLive(t: Tab) {
        val ch = LiveWatch.channelFromUrl(realUrl(t)) ?: return
        if (live.has(ch.optString("key"))) { live.remove(ch.optString("key")); toast(I18n.t("Keine Live-Meldungen mehr für {0}", ch.optString("name"))); LiveJob.schedule(this, live.list().length() > 0); return }
        if (!live.add(ch)) { toast("Mehr Kanäle gehen nicht."); return }
        LiveJob.schedule(this, true)
        toast(I18n.t("Sakura meldet sich, wenn {0} live geht.", ch.optString("name")))
        bg.execute { live.check({ c -> LiveJob.notifyLive(this, c) }); runOnUiThread { store.save() } }
    }

    // ---------- Bildschirmfoto: sichtbaren Bereich aufnehmen und im Editor (assets/screenshot.html, wie am PC) bearbeiten
    private var pendingShot: String? = null
    private fun takeShot(t: Tab) {
        val w = t.web.width; val h = t.web.height
        if (w <= 0 || h <= 0) return
        val bmp = try { android.graphics.Bitmap.createBitmap(w, h, android.graphics.Bitmap.Config.ARGB_8888) } catch (_: OutOfMemoryError) { toast("Auf dieser Seite geht kein Bildschirmfoto."); return }
        t.web.draw(android.graphics.Canvas(bmp))
        val out = java.io.ByteArrayOutputStream()
        bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, out); bmp.recycle()
        pendingShot = "data:image/png;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP)
        newTab("${ASSETS}screenshot.html", opener = t)
    }
    /** Bild in „Bilder/Sakura“ speichern – Ergebnis: Adresse für Teilen/Kopieren */
    private fun saveShot(data: String): Uri? {
        if (!data.startsWith("data:image/png;base64,") || data.length > 60_000_000) return null
        val bytes = try { android.util.Base64.decode(data.substringAfter(','), android.util.Base64.DEFAULT) } catch (_: Exception) { return null }
        val name = "Sakura " + java.text.SimpleDateFormat("yyyy-MM-dd HH.mm.ss", java.util.Locale.ROOT).format(java.util.Date()) + ".png"
        return try {
            val values = android.content.ContentValues().apply {
                put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, name)
                put(android.provider.MediaStore.Images.Media.MIME_TYPE, "image/png")
                if (Build.VERSION.SDK_INT >= 29) put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, android.os.Environment.DIRECTORY_PICTURES + "/Sakura")
            }
            val uri = contentResolver.insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: return null
            contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
            uri
        } catch (_: Exception) { null }
    }

    // ---------- Controller und TV-Fernbedienung (PadCursor.kt): Zeiger über der Seite, Knöpfe für Tabs und Menü
    override fun dispatchGenericMotionEvent(ev: MotionEvent): Boolean = (::pad.isInitialized && pad.onMotion(ev)) || super.dispatchGenericMotionEvent(ev)

    override fun dispatchKeyEvent(ev: KeyEvent): Boolean {
        if (!::pad.isInitialized) return super.dispatchKeyEvent(ev)
        val fromPad = ev.isFromSource(android.view.InputDevice.SOURCE_DPAD) || ev.isFromSource(android.view.InputDevice.SOURCE_GAMEPAD) || ev.isFromSource(android.view.InputDevice.SOURCE_JOYSTICK) || KeyEvent.isGamepadButton(ev.keyCode)
        val f = currentFocus
        if (fromPad && f is EditText) {
            // In der Adressleiste: nach unten = zurück zur Seite
            if (ev.keyCode == KeyEvent.KEYCODE_DPAD_DOWN && f === address) { if (ev.action == KeyEvent.ACTION_UP) { hideKeyboard(); active?.web?.requestFocus(); pad.onKey(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_CENTER)) }; return true }
            return super.dispatchKeyEvent(ev)
        }
        if (fromPad && customView == null && (f == null || f is WebView || f === content) && pad.onKey(ev)) return true
        return super.dispatchKeyEvent(ev)
    }

    private fun padAction(act: String): Boolean {
        val t = active ?: return false
        when (act) {
            "back" -> onBackPressedDispatcher.onBackPressed()
            "reload" -> t.web.reload()
            "address", "top" -> { address.requestFocus(); (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(address, 0) }
            "prevTab", "nextTab" -> {
                val list = tabs.filter { it.isPrivate == t.isPrivate }
                if (list.size > 1) { val i = list.indexOf(t); activate(list[(i + (if (act == "nextTab") 1 else -1) + list.size) % list.size]) }
            }
            "zoomIn", "zoomOut" -> {
                val z = (t.web.settings.textZoom + if (act == "zoomIn") 10 else -10).coerceIn(50, 200)
                t.web.settings.textZoom = z; toast(I18n.t("Textgröße {0} %", z))
            }
            "menu" -> showMenu(address)
            "tabs" -> showTabs()
            else -> return false
        }
        return true
    }

    // ---------- Webseite als App: Verknüpfung auf dem Startbildschirm (wie „Webseite als App“ am PC)
    private fun pinWebApp(t: Tab) {
        val url = realUrl(t)
        if (!url.startsWith("http")) { toast("Diese Seite kann nicht gespeichert werden"); return }
        if (Build.VERSION.SDK_INT < 26) { toast("Das geht erst ab Android 8."); return }
        val sm = getSystemService(android.content.pm.ShortcutManager::class.java)
        if (sm == null || !sm.isRequestPinShortcutSupported) { toast("Dein Startbildschirm unterstützt keine Verknüpfungen."); return }
        val label = t.title.trim().ifEmpty { hostOf(url) ?: "Sakura" }.take(30)
        val icon = t.web.favicon?.takeIf { it.width >= 16 }?.let { android.graphics.drawable.Icon.createWithBitmap(android.graphics.Bitmap.createScaledBitmap(it, 192, 192, true)) }
            ?: android.graphics.drawable.Icon.createWithResource(this, R.mipmap.ic_launcher)
        val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url), this, MainActivity::class.java)
        val info = android.content.pm.ShortcutInfo.Builder(this, "web-" + url.hashCode()).setShortLabel(label).setIcon(icon).setIntent(intent).build()
        sm.requestPinShortcut(info, null)
    }

    // ---------- Link-Vorschau: Seite in einem Fenster von unten ansehen, ohne den Tab zu wechseln
    @SuppressLint("SetJavaScriptEnabled")
    private fun linkPreview(t: Tab, link: String) {
        val web = WebView(this)
        web.settings.javaScriptEnabled = true; web.settings.domStorageEnabled = true
        web.settings.userAgentString = t.web.settings.userAgentString
        web.webViewClient = WebViewClient()
        if (t.isPrivate || t.account > 0) {
            // gleiche Anmeldung wie der Tab (privat bzw. Konto)
            val name = if (t.isPrivate) PRIVATE_PROFILE else Profiles.accountProfile(this, t.account)
            if (profilesSupported) try { WebViewCompat.setProfile(web, name) } catch (_: Exception) { }
        } else Profiles.webProfile(this)?.let { if (profilesSupported) try { WebViewCompat.setProfile(web, it) } catch (_: Exception) { } }
        web.loadUrl(link)
        val dlg = Dialog(this)
        val wrap = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundResource(R.drawable.sheet_bg); setPadding(dp(10), dp(10), dp(10), dp(10)) }
        val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        bar.addView(TextView(this).apply { text = hostOf(link) ?: link; tag = I18n.RAW; textSize = 15f; setTextColor(getColor(R.color.washi)); maxLines = 1; setPadding(dp(8), 0, 0, 0) }, LinearLayout.LayoutParams(0, -2, 1f))
        bar.addView(TextView(this).apply { text = I18n.t("Als Tab öffnen"); textSize = 13.5f; setTextColor(getColor(R.color.washi)); setBackgroundResource(R.drawable.glass_card)
            setPadding(dp(12), dp(8), dp(12), dp(8)); setOnClickListener { dlg.dismiss(); newTab(web.url ?: link, isPrivate = t.isPrivate, opener = t) } },
            LinearLayout.LayoutParams(-2, -2).apply { marginEnd = dp(6) })
        bar.addView(TextView(this).apply { text = "✕"; textSize = 15f; setTextColor(getColor(R.color.washi)); setBackgroundResource(R.drawable.glass_card)
            setPadding(dp(12), dp(8), dp(12), dp(8)); setOnClickListener { dlg.dismiss() } })
        wrap.addView(bar, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })
        wrap.addView(web, LinearLayout.LayoutParams(-1, 0, 1f))
        dlg.setContentView(wrap)
        dlg.window?.apply { setBackgroundDrawableResource(android.R.color.transparent); setLayout(-1, (resources.displayMetrics.heightPixels * 0.8).toInt()); setGravity(Gravity.BOTTOM) }
        dlg.setOnDismissListener { web.destroy() }
        I18n.dialog(dlg.apply { show() })
    }

    // ---------- Konto-Tabs: bis zu fünf getrennte Anmeldungen (z. B. zwei Google-Konten)
    private fun accountName(k: Int): String =
        store.prefs().optJSONArray("containerNames")?.optString(k - 1)?.trim()?.takeIf { it.isNotEmpty() && it != "null" } ?: I18n.t("Konto {0}", k)

    private fun chooseAccount(url: String?) {
        val labels = (1..5).map { accountName(it) }.toTypedArray()
        I18n.dialog(AlertDialog.Builder(this).setTitle(if (url == null) "Neuer Konto-Tab" else "In Konto-Tab öffnen")
            .setItems(labels) { _, i -> newTab(url ?: NEWTAB, account = i + 1); if (url == null) address.requestFocus() }
            .setNegativeButton("Abbrechen", null).show())
    }

    // ---------- Gemeinsam schauen (wie am PC) und AniList
    private val partyPageJs = """(function(){
  if (window.__sakuraParty) return;
  var vid = null, on = false, quietUntil = 0, timer = null, EV = ['play','pause','seeked','ratechange'];
  function pick(){ var a = [].slice.call(document.querySelectorAll('video')).filter(function(v){ return v.readyState > 0 || v.currentSrc; });
    a.sort(function(x, y){ return ((y.paused?0:1e9) + y.clientWidth*y.clientHeight) - ((x.paused?0:1e9) + x.clientWidth*x.clientHeight); }); return a[0] || null; }
  function state(){ return vid ? { playing: !vid.paused, time: vid.currentTime, rate: vid.playbackRate } : null; }
  function report(why){ if (!on || Date.now() < quietUntil || !window.sakuraPage) return; var st = state(); if (st) { st.why = why; sakuraPage.postMessage(JSON.stringify({ kind: 'party', st: st })); } }
  var h = {}; EV.forEach(function(e){ h[e] = function(){ report(e); }; });
  function attach(){ var v = pick(); if (v === vid) return; if (vid) EV.forEach(function(e){ vid.removeEventListener(e, h[e]); }); vid = v; if (vid) EV.forEach(function(e){ vid.addEventListener(e, h[e]); }); }
  window.__sakuraParty = function(cmd, r){
    if (cmd === 'start') { on = true; attach(); clearInterval(timer); timer = setInterval(attach, 2000); }
    else if (cmd === 'stop') { on = false; clearInterval(timer); }
    else if (cmd === 'ping') { attach(); report('beat'); }
    else if (cmd === 'remote' && on && r && typeof r.time === 'number') {
      attach(); if (!vid) return;
      var want = r.playing ? r.time + Math.max(0, Date.now() - (r.at || Date.now())) / 1000 * (r.rate || 1) : r.time;
      quietUntil = Date.now() + 800;
      if (r.rate && vid.playbackRate !== r.rate) vid.playbackRate = r.rate;
      if (Math.abs(vid.currentTime - want) > 1.5) vid.currentTime = want;
      if (r.playing && vid.paused) vid.play().catch(function(){});
      if (!r.playing && !vid.paused) vid.pause();
    }
  };
})();"""

    private val animePageJs = """(function(){
  if (window.__sakuraAnime) return; window.__sakuraAnime = 1; var sent = '';
  document.addEventListener('timeupdate', function(e){
    var v = e.target; if (!(v instanceof HTMLVideoElement) || !(v.duration > 600) || v.currentTime / v.duration < 0.85) return;
    var key = location.href.split('#')[0]; if (sent === key || !window.sakuraPage) return; sent = key;
    sakuraPage.postMessage(JSON.stringify({ kind: 'anime', title: document.title || ((document.querySelector('h1') || {}).textContent || '') }));
  }, true);
})();"""

    private fun runPartyAndAnime(tab: Tab, view: WebView, url: String) {
        if (!url.startsWith("http")) return
        if (party != null && tab === partyTab) {
            view.evaluateJavascript(partyPageJs + "\n__sakuraParty('start');", null)
            partyPending?.let { m -> partyPending = null; content.postDelayed({ view.evaluateJavascript("__sakuraParty('remote', $m)", null) }, 1500) }
        }
        if (!tab.isPrivate && anilist.connected && AniList.SITES.containsMatchIn(Uri.parse(url).host ?: "")) view.evaluateJavascript(animePageJs, null)
    }

    private fun onPageMessage(tab: Tab, data: String, reply: JavaScriptReplyProxy) {
        val m = try { JSONObject(data) } catch (_: Exception) { return }
        when (m.optString("kind")) {
            "emotes" -> {
                // Twitch-Emotes für den Kanal der Seite (nur auf twitch.tv)
                val host = Uri.parse(realUrl(tab)).host ?: ""
                if (!(host == "twitch.tv" || host.endsWith(".twitch.tv")) || store.prefs().optBoolean("twitchEmotes", true).not()) return
                val login = m.optString("login").lowercase(); val id = m.optInt("id")
                bg.execute {
                    val map = try { Emotes.forChannel(login) } catch (_: Exception) { JSONObject() }
                    runOnUiThread { try { reply.postMessage(JSONObject().put("id", id).put("emotes", map).toString()) } catch (_: Exception) { } }
                }
            }
            "party" -> {
                val room = party ?: return
                if (tab !== partyTab) return
                val st = m.optJSONObject("st") ?: return
                if (!st.has("time")) return
                room.send(JSONObject().put("t", "state").put("host", partyHost).put("why", st.optString("why").take(20))
                    .put("url", realUrl(tab)).put("playing", st.optBoolean("playing")).put("time", st.optDouble("time")).put("rate", st.optDouble("rate", 1.0)))
            }
            "anime" -> {
                if (tab.isPrivate || !anilist.connected) return
                val host = Uri.parse(realUrl(tab)).host ?: return
                val title = m.optString("title").take(300)
                bg.execute {
                    val r = try { anilist.watched(title, host) } catch (e: Exception) { false to (e.message ?: "") }
                    if (r != null && r.second.isNotEmpty()) runOnUiThread { toast(r.second) }
                }
            }
        }
    }

    private fun partyStart(tab: Tab, code: String, host: Boolean): String? {
        partyStop()
        val room = try {
            Party(code, onMessage = { m -> runOnUiThread { partyReceive(m) } }, onStatus = { st -> runOnUiThread { partyStatus = st } })
        } catch (e: Exception) { return e.message }
        party = room; partyTab = tab; partyHost = host; partyStatus = I18n.t("Verbinde …")
        room.listen()
        tab.web.evaluateJavascript(partyPageJs + "\n__sakuraParty('start');", null)
        room.send(JSONObject().put("t", "hello"))
        content.removeCallbacks(partyBeat); content.postDelayed(partyBeat, 15000)
        return null
    }

    private fun partyReceive(m: JSONObject) {
        val t = partyTab ?: return
        if (party == null) return
        when (m.optString("t")) {
            "hello" -> t.web.evaluateJavascript("window.__sakuraParty && __sakuraParty('ping')", null)
            "state" -> {
                val here = realUrl(t).substringBefore('#'); val there = m.optString("url").substringBefore('#')
                // Anderes Video? Dann dorthin wechseln (nur Webseiten)
                if (m.optBoolean("host") && !partyHost && there.startsWith("http") && there != here) { partyPending = m; t.web.loadUrl(there); return }
                if (there.isNotEmpty() && there != here) return
                t.web.evaluateJavascript("window.__sakuraParty && __sakuraParty('remote', $m)", null)
            }
        }
    }

    private fun partyStop() {
        val t = partyTab
        party?.close(); party = null; partyTab = null; partyPending = null
        content.removeCallbacks(partyBeat)
        t?.web?.evaluateJavascript("window.__sakuraParty && __sakuraParty('stop')", null)
    }

    /** Menü → Gemeinsam schauen */
    private fun showParty(t: Tab) {
        val room = party
        if (room != null) {
            val msg = I18n.t("Raum-Code: {0}", room.code) + "\n" + I18n.t("{0} im Raum. Wer beitritt, bekommt automatisch dieses Video. Abspielen, Pause und Spulen gelten für alle.",
                if (room.people == 1) I18n.t("1 Person") else I18n.t("{0} Personen", room.people)) + (if (partyStatus.isNotEmpty()) "\n\n$partyStatus" else "")
            I18n.dialog(AlertDialog.Builder(this).setTitle("Gemeinsam schauen").setMessage(msg)
                .setPositiveButton("Code teilen") { _, _ ->
                    startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain")
                        .putExtra(Intent.EXTRA_TEXT, I18n.t("Schau mit mir in Sakura! Raum-Code: {0}", room.code)), I18n.t("Teilen")))
                }
                .setNegativeButton("Raum verlassen") { _, _ -> partyStop(); toast("Raum verlassen") }
                .setNeutralButton("Schließen", null).show())
            return
        }
        I18n.dialog(AlertDialog.Builder(this).setTitle("Gemeinsam schauen")
            .setMessage("Schaut Videos zusammen – auch zwischen Handy und PC. Abspielen, Pause und Spulen gelten für alle. Die Nachrichten sind Ende-zu-Ende-verschlüsselt.")
            .setPositiveButton("Raum öffnen") { _, _ ->
                val err = partyStart(t, Party.newCode(), true)
                if (err != null) toast(err) else showParty(t)
            }
            .setNeutralButton("Beitreten …") { _, _ ->
                askText("Raum-Code", "") { code ->
                    val err = partyStart(t, code, false)
                    if (err != null) toast(err) else toast(I18n.t("Du bist im Raum {0}.", party?.code ?: ""))
                }
            }
            .setNegativeButton("Abbrechen", null).show())
    }

    private fun anilistDone(tab: Tab, url: String) {
        val tok = AniList.tokenFromUrl(url)
        if (tabs.contains(tab) && tabs.size > 1) closeTab(tab) else tab.web.loadUrl(NEWTAB)
        if (tok == null) { toast("AniList hat keinen Zugangsschlüssel geschickt. Trag bei deinem AniList-API-Client als „Redirect URL“ genau https://anilist.co/api/v2/oauth/pin ein, speichere und versuch es noch einmal."); return }
        bg.execute {
            val r = try { anilist.connect(tok.first, tok.second); I18n.t("Mit AniList verbunden.") } catch (e: Exception) { e.message ?: "" }
            runOnUiThread { toast(r); refreshManagePages() }
        }
    }

    private fun refreshManagePages() { for (t in tabs) if (t.url.startsWith("${ASSETS}manage.html")) t.web.evaluateJavascript("window.route && route()", null) }

    // ---------- Cookie-Banner melden: Seitenname + Version an den Sakura-Server, fließt ins wöchentliche Update ein
    private fun cookieHard(): List<String> = store.data.optJSONArray("cookieHard")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: emptyList()

    private fun cookieReport(t: Tab) {
        val host = hostOf(displayUrl(t.url))?.removePrefix("www.")
        if (host == null || t.isPrivate) { toast("Auf dieser Seite nicht möglich."); return }
        store.data.put("cookieHard", JSONArray((cookieHard() + host).distinct().takeLast(500)))
        val q = store.data.optJSONArray("cookieReportQueue")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: emptyList()
        store.data.put("cookieReportQueue", JSONArray((q + host).distinct().takeLast(100)))
        store.save()
        runCookieReject(t.web, realUrl(t)) // gleich noch einmal, jetzt gründlicher
        bg.execute {
            val left = flushCookieReports()
            runOnUiThread { toast(if (host in left) I18n.t("Gemeldet – wird gesendet, sobald du online bist.") else I18n.t("Danke! {0} ist gemeldet und wird mit dem nächsten Update verbessert.", host)) }
        }
    }

    /** Warteschlange senden (im Hintergrund) – Ergebnis: was noch nicht gesendet werden konnte */
    private fun flushCookieReports(): List<String> {
        val q = store.data.optJSONArray("cookieReportQueue")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: return emptyList()
        if (q.isEmpty()) return emptyList()
        val left = ArrayList<String>()
        for (host in q) {
            try {
                val c = java.net.URL("https://sakura-sync.netlify.app/api/report").openConnection() as java.net.HttpURLConnection
                c.requestMethod = "POST"; c.doOutput = true; c.connectTimeout = 15000; c.readTimeout = 15000
                c.setRequestProperty("Content-Type", "application/json")
                c.outputStream.use { it.write(JSONObject().put("kind", "cookie").put("host", host).put("v", BuildConfig.VERSION_NAME).toString().toByteArray()) }
                if (c.responseCode >= 500) left.add(host) // 4xx: Meldung ungültig, nicht wiederholen
            } catch (_: Exception) { left.add(host) }
        }
        runOnUiThread { store.data.put("cookieReportQueue", JSONArray(left)); store.save() }
        return left
    }

    // ---------- YouTube: Werbung und Sponsoren überspringen, Qualität (assets/youtube.js + youtube.css, wie am PC)
    private val ytScript: String by lazy {
        try { assets.open("youtube.js").bufferedReader().use { it.readText() } } catch (_: Exception) { "" }
    }
    private val ytCss: String by lazy {
        try { assets.open("youtube.css").bufferedReader().use { it.readText() } } catch (_: Exception) { "" }
    }

    private fun runYouTube(view: WebView, url: String) {
        val host = hostOf(url) ?: return
        if (!url.startsWith("https://") || !(host == "youtube.com" || host.endsWith(".youtube.com"))) return
        val p = store.prefs()
        if (!p.optBoolean("youtube", true) || ytScript.isEmpty()) return
        val cfg = JSONObject().put("quality", p.optString("ytQuality", "hd1080")).put("sponsorblock", p.optBoolean("ytSponsor", true))
        val css = JSONObject.quote(ytCss)
        view.evaluateJavascript(
            "(function(){if(!document.getElementById('sakura-yt-css')){var s=document.createElement('style');s.id='sakura-yt-css';" +
                "s.textContent=$css;(document.head||document.documentElement).appendChild(s);}})();\n" +
                "window.__sakuraYTConfig = $cfg;\n$ytScript", null)
    }

    // ---------- Videos und Serien: weiterschauen, Intro überspringen, nächste Folge (assets/video.js, wie am PC)
    private val videoScript: String by lazy {
        try { assets.open("video.js").bufferedReader().use { it.readText() } } catch (_: Exception) { "" }
    }

    private fun runVideoHelper(view: WebView, url: String) {
        if (!url.startsWith("http://") && !url.startsWith("https://")) return
        val p = store.prefs()
        val resume = p.optBoolean("videoResume", true)
        val intro = p.optBoolean("skipIntro", true)
        val next = p.optBoolean("autoNext", true)
        if ((!resume && !intro && !next) || videoScript.isEmpty()) return
        // Private Tabs merken sich keine Stellen
        val priv = tabs.firstOrNull { it.web === view }?.isPrivate == true
        val cfg = JSONObject().put("resume", resume && !priv).put("intro", intro).put("next", next)
        view.evaluateJavascript("window.__sakuraVideoConfig = $cfg;\n$videoScript", null)
    }

    // ---------- Eigene Skripte
    private fun runUserScripts(view: WebView, url: String) {
        if (!url.startsWith("http://") && !url.startsWith("https://")) return
        for (s in SyncModel.scriptsFor(store.data.optJSONArray("scripts"), url)) {
            val label = JSONObject.quote("[Sakura-Skript] " + s.optString("name"))
            view.evaluateJavascript("(function(){try{\n" + s.optString("code") + "\n}catch(e){console.error($label, e)}})();", null)
        }
    }

    // ---------- Geräte
    private fun deviceName(): String {
        val m = Build.MODEL ?: "Android"
        val man = Build.MANUFACTURER ?: ""
        return if (m.lowercase().startsWith(man.lowercase())) m else "$man $m".trim()
    }

    private fun openTabsForSync(): JSONArray {
        val arr = JSONArray()
        for (t in tabs) {
            if (t.isPrivate) continue
            val u = realUrl(t)
            if (u.startsWith("http")) arr.put(JSONObject().put("url", u).put("title", t.title))
        }
        return arr
    }

    private fun translate(t: Tab) {
        val u = realUrl(t)
        if (u.startsWith("http")) t.web.loadUrl("https://translate.google.com/translate?sl=auto&tl=de&u=" + Uri.encode(u))
    }

    /** Tabs, die andere Geräte hierher geschickt haben, im Hintergrund öffnen */
    private fun deliverInbox() {
        val items = store.takeInbox()
        if (items.isEmpty()) return
        for ((url, _, _) in items) newTab(url, background = true)
        val (_, title, from) = items.last()
        toast(if (items.size == 1) "Tab von $from: ${title.take(60)}" else "${items.size} Tabs von anderen Geräten geöffnet")
        updateUi()
    }

    /** Liste der anderen Geräte zum Senden des aktuellen Tabs */
    private fun sendToDevice(t: Tab) {
        val devs = SyncModel.objects(store.otherDevices())
        if (devs.isEmpty()) { toast("Keine anderen Geräte – richte zuerst den Sync ein"); return }
        val names = devs.map { it.optString("name").ifBlank { "Gerät" } + if (it.optString("platform") == "windows") " (PC)" else "" }
        AlertDialog.Builder(this).setTitle("An Gerät senden")
            .setItems(names.toTypedArray()) { _, i ->
                val d = devs[i]
                if (store.sendTab(d.optString("id"), realUrl(t), t.title)) toast("An ${d.optString("name").ifBlank { "das Gerät" }} gesendet")
                else toast("Diese Seite kann nicht gesendet werden")
            }
            .setNegativeButton("Abbrechen", null).show().also { I18n.dialog(it) }
    }

    private fun refreshStartPages() {
        for (t in tabs) if (t.url.startsWith(NEWTAB)) t.web.evaluateJavascript("window.sakuraRefresh && sakuraRefresh()", null)
    }

    // ================================================================ Anzeige
    private fun displayUrl(u: String?): String {
        if (u == null) return ""
        if (u.startsWith(NEWTAB) || u.startsWith(MANAGE) || u == "about:blank") return ""
        if (u.startsWith("${ASSETS}error.html")) return Uri.parse(u).getQueryParameter("u") ?: ""
        return try { Uri.decode(u) } catch (_: Exception) { u }
    }

    /** Echte (nicht dekodierte) Adresse der Seite – so wird sie gespeichert, wie auf dem PC */
    private fun realUrl(t: Tab): String {
        val u = t.url
        if (u.startsWith(NEWTAB) || u.startsWith(MANAGE) || u == "about:blank") return ""
        if (u.startsWith("${ASSETS}error.html")) return Uri.parse(u).getQueryParameter("u") ?: ""
        return u
    }

    private fun hostOf(u: String?): String? = try { Uri.parse(u).host?.removePrefix("www.") } catch (_: Exception) { null }
    /** Grobe „Seite“ einer Adresse: letzte zwei Teile (bei z. B. co.uk drei) – wie am PC (lib/popups.js) */
    private fun siteOf(u: String?): String {
        val p = (hostOf(u) ?: return "").split('.')
        return if (p.size > 2 && p[p.size - 2].length <= 3 && p.last().length == 2) p.takeLast(3).joinToString(".") else p.takeLast(2).joinToString(".")
    }

    /**
     * Umgeleiteter Klick: Du tippst auf einen Link, die Seite will aber zu einer ganz anderen Seite
     * (oder öffnet ein Fenster und leitet sich selbst um). Nur bei Werbeblocker an und Seite nicht auf der Ausnahmeliste.
     */
    private fun hijacked(t: Tab, url: String, gesture: Boolean, redirect: Boolean): Boolean {
        if (redirect || !blocker.enabled || t.popupFrom != null) return false
        if (t.pageHost?.let { blocker.allow.contains(it.removePrefix("www.")) } == true) return false
        val now = System.currentTimeMillis()
        val site = siteOf(url); val here = siteOf(t.url)
        if (site.isEmpty() || site == here || here.isEmpty()) return false
        // Fenster geöffnet und gleich danach die Seite selbst ohne Tippen umgeleitet
        if (!gesture && now - t.lastPopupAt < 3000) return true
        // Link angetippt, aber Ziel ist eine dritte Seite
        val href = t.tapHref
        if (gesture && href != null && now - t.tapAt < 2500 && href.startsWith("http")) {
            val want = siteOf(href)
            if (want.isNotEmpty() && site != want) return true
        }
        return false
    }

    /**
     * Erstes Laden eines Fensters, das eine Seite geöffnet hat: Werbe-Adresse oder Klickfalle (Fläche angetippt,
     * fremde Seite) → Fenster schließen und zurück. true = blockiert.
     */
    private fun popupCheck(t: Tab, url: String): Boolean {
        val from = t.popupFrom ?: return false
        if (!url.startsWith("http")) return false
        t.popupFrom = null
        if (!blocker.enabled || from.pageHost?.let { blocker.allow.contains(it.removePrefix("www.")) } == true) return false
        val ad = blocker.check(Uri.parse(url).host, from.pageHost)
        val site = siteOf(url)
        // Klickfalle: Fläche angetippt und fremde Seite – oder Link angetippt, aber das Fenster will ganz woanders hin
        val expect = t.popupExpect?.let { siteOf(it) }
        val trap = (t.popupSuspect && site != siteOf(from.url)) || (expect != null && expect.isNotEmpty() && site != expect && site != siteOf(from.url))
        if (!ad && !trap) return false
        window.decorView.post { // nicht mitten im Rückruf der WebView schließen
            if (tabs.contains(t)) closeTab(t)
            if (tabs.contains(from)) activate(from)
            toast("Werbefenster blockiert")
        }
        return true
    }

    private fun updateUi() {
        val t = active ?: return
        val shown = displayUrl(t.url)
        if (!address.hasFocus()) address.setText(shown)
        btnBack.isEnabled = t.web.canGoBack(); btnBack.alpha = if (btnBack.isEnabled) 1f else .3f
        btnForward.isEnabled = t.web.canGoForward(); btnForward.alpha = if (btnForward.isEnabled) 1f else .3f
        btnStar.visibility = if (shown.isEmpty()) View.GONE else View.VISIBLE
        val real = realUrl(t)
        btnStar.setImageResource(if (real.isNotEmpty() && store.findBookmark(real) != null) R.drawable.ic_star_filled else R.drawable.ic_star)
        btnReload.setImageResource(if (t.progress < 100) R.drawable.ic_close else R.drawable.ic_reload)
        progress.visibility = if (t.progress < 100) View.VISIBLE else View.INVISIBLE
        progress.progress = t.progress
        val host = hostOf(shown)
        val paused = !blocker.enabled || (host != null && blocker.allow.contains(host))
        shieldIcon.alpha = if (paused) .35f else 1f
        shieldBadge.visibility = if (!paused && t.blocked > 0) View.VISIBLE else View.GONE
        shieldBadge.text = if (t.blocked > 99) "99+" else t.blocked.toString()
        tabCount.text = if (tabs.size > 99) ":D" else tabs.size.toString()
        val bar = if (t.isPrivate) getColor(R.color.private_bar) else yoru
        topBar.setBackgroundColor(bar)
        findViewById<View>(R.id.root).setBackgroundColor(bar)
        // Liquid Glass: schwebende Glas-Leiste unten, im privaten Tab rötlich getönt
        if (bottomBar.tag != t.isPrivate) { bottomBar.tag = t.isPrivate; bottomBar.setBackgroundResource(if (t.isPrivate) R.drawable.glass_pill_private else R.drawable.glass_pill) }
        address.hint = if (t.isPrivate) "Privat suchen oder Adresse eingeben" else "Suchen oder Adresse eingeben"
    }

    private fun toast(s: String) = Toast.makeText(this, I18n.tr(s), Toast.LENGTH_SHORT).show()

    private fun hideKeyboard() {
        (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).hideSoftInputFromWindow(address.windowToken, 0)
    }

    // ---------- Vorschläge unter (bzw. über) der Adressleiste
    private class Suggestion(val text: String, val url: String?, val kind: String) // kind: typed | search | bookmark | history
    private var suggestPopup: PopupWindow? = null
    private var suggestSeq = 0
    private val suggestHandler = android.os.Handler(android.os.Looper.getMainLooper())
    private val suggestIo = java.util.concurrent.Executors.newSingleThreadExecutor()
    private val suggestRun = Runnable { updateSuggest() }

    private fun hideSuggest() { suggestSeq++; suggestPopup?.dismiss(); suggestPopup = null }

    private fun localSuggest(q: String): List<Suggestion> {
        val ql = q.trim().lowercase()
        val out = ArrayList<Suggestion>(); val seen = HashSet<String>()
        val bm = store.bookmarks()
        for (i in 0 until bm.length()) {
            val b = bm.optJSONObject(i) ?: continue
            val u = b.optString("url"); val t = b.optString("title")
            if (u.isEmpty() || !(t.lowercase().contains(ql) || u.lowercase().contains(ql)) || !seen.add(u)) continue
            out.add(Suggestion(t.ifEmpty { u }, u, "bookmark")); if (out.size >= 2) break
        }
        val h = store.history(ql, 30)
        for (i in 0 until h.length()) {
            if (out.size >= 4) break
            val x = h.optJSONObject(i) ?: continue
            val u = x.optString("url")
            if (u.isEmpty() || !seen.add(u)) continue
            out.add(Suggestion(x.optString("title").ifEmpty { u }, u, "history"))
        }
        return out
    }

    private fun updateSuggest() {
        val q = address.text.toString()
        if (!address.hasFocus() || q.isBlank()) { hideSuggest(); return }
        val seq = ++suggestSeq
        val local = localSuggest(q)
        showSuggest(listOf(Suggestion(q.trim(), null, "typed")) + local)
        val t = active
        if (store.prefs().optBoolean("searchSuggest", true) && t != null && !t.isPrivate) {
            val engine = store.prefs().optString("searchEngine", "google")
            val lang = store.data.optString("language").ifEmpty { java.util.Locale.getDefault().language }
            suggestIo.execute {
                val words = SearchSuggest.fetch(engine, q, lang)
                if (words.isEmpty()) return@execute
                runOnUiThread {
                    if (seq != suggestSeq || address.text.toString() != q || !address.hasFocus()) return@runOnUiThread
                    showSuggest(listOf(Suggestion(q.trim(), null, "typed")) + words.take(5).map { Suggestion(it, null, "search") } + local)
                }
            }
        }
    }

    private fun showSuggest(items: List<Suggestion>) {
        val anchor = findViewById<View>(R.id.addressBox)
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.popup_bg)
            setPadding(dp(6), dp(6), dp(6), dp(6))
        }
        for (s in items) {
            val row = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                setBackgroundResource(R.drawable.ripple)
                setPadding(dp(10), dp(9), dp(4), dp(9))
            }
            row.addView(ImageView(this).apply {
                setImageResource(when (s.kind) { "bookmark" -> R.drawable.ic_star; "history" -> R.drawable.ic_history; else -> R.drawable.ic_search })
                alpha = 0.75f
            }, LinearLayout.LayoutParams(dp(20), dp(20)).apply { marginEnd = dp(12) })
            val texts = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
            texts.addView(TextView(this).apply {
                text = s.text; tag = I18n.RAW
                setTextColor(getColor(R.color.washi)); textSize = 15f; maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            })
            if (s.url != null) texts.addView(TextView(this).apply {
                text = displayUrl(s.url).removePrefix("https://").removePrefix("www."); tag = I18n.RAW
                setTextColor(getColor(R.color.usuzumi)); textSize = 12f; maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            })
            row.addView(texts, LinearLayout.LayoutParams(0, -2, 1f))
            // Pfeil: Vorschlag ins Feld übernehmen und weiter tippen
            if (s.kind == "search" || s.kind == "typed") row.addView(ImageButton(this).apply {
                setImageResource(R.drawable.ic_up); rotation = -45f; alpha = 0.6f
                setBackgroundResource(R.drawable.ripple)
                contentDescription = I18n.t("Übernehmen")
                setOnClickListener { address.setText(s.text + if (s.kind == "search") " " else ""); address.setSelection(address.text.length) }
            }, LinearLayout.LayoutParams(dp(40), dp(40)))
            row.setOnClickListener { navigate(s.url ?: s.text) }
            box.addView(row, LinearLayout.LayoutParams(-1, -2))
        }
        val width = anchor.width.takeIf { it > 0 } ?: (resources.displayMetrics.widthPixels - dp(24))
        val bottom = barConfig().optBoolean("addressBottom", false)
        box.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY), View.MeasureSpec.UNSPECIFIED)
        val old = suggestPopup
        if (old != null && old.isShowing) {
            old.contentView = box
            old.update(anchor, 0, if (bottom) -(anchor.height + box.measuredHeight + dp(6)) else dp(6), width, box.measuredHeight)
            return
        }
        val pw = PopupWindow(box, width, ViewGroup.LayoutParams.WRAP_CONTENT, false).apply {
            isOutsideTouchable = true
            inputMethodMode = PopupWindow.INPUT_METHOD_NEEDED
            elevation = dp(8).toFloat()
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
        }
        suggestPopup = pw
        try { pw.showAsDropDown(anchor, 0, if (bottom) -(anchor.height + box.measuredHeight + dp(6)) else dp(6)) } catch (_: Exception) { suggestPopup = null }
    }

    // ================================================================ Seiten-Client
    private inner class PageClient(val tab: Tab) : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            assetLoader.shouldInterceptRequest(request.url)?.let { return it }
            if (!request.isForMainFrame && blocker.check(request.url.host, tab.pageHost)) {
                content.post { tab.blocked++; if (tab === active) updateUi() }
                return blocker.emptyResponse()
            }
            return null
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            val scheme = uri.scheme?.lowercase() ?: return false
            if ((scheme == "http" || scheme == "https") && request.isForMainFrame) {
                if (popupCheck(tab, uri.toString())) return true
                // Seite springt ohne Tippen (oder per Weiterleitung) zu einer Werbe-Adresse → abbrechen
                if ((!request.hasGesture() || request.isRedirect) && blocker.check(uri.host, tab.pageHost)) {
                    tab.blocked++; if (tab === active) { updateUi(); toast("Werbung blockiert") }
                    return true
                }
                if (hijacked(tab, uri.toString(), request.hasGesture(), request.isRedirect)) {
                    tab.blocked++; if (tab === active) { updateUi(); toast("Werbung blockiert") }
                    return true
                }
            }
            if (scheme == "http" || scheme == "https" || scheme == "about" || scheme == "data" || scheme == "blob") return false
            try {
                val intent = if (scheme == "intent") Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
                    .apply { addCategory(Intent.CATEGORY_BROWSABLE); component = null; selector = null }
                else Intent(Intent.ACTION_VIEW, uri)
                startActivity(intent)
            } catch (e: ActivityNotFoundException) {
                if (scheme == "intent") {
                    val fallback = try { Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME).getStringExtra("browser_fallback_url") } catch (_: Exception) { null }
                    if (fallback != null && fallback.startsWith("http")) view.loadUrl(fallback) else toast("Keine App für diesen Link gefunden")
                } else toast("Keine App für diesen Link gefunden")
            } catch (_: Exception) { }
            return true
        }

        override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
            // Eigene Sakura-Seiten dunkel, alle anderen Webseiten mit weißem Grund (viele setzen keinen eigenen)
            view.setBackgroundColor(if (url.startsWith(ASSETS)) yoru else Color.WHITE)
            if (url.startsWith(AniList.PIN_URL)) { view.stopLoading(); anilistDone(tab, url); return }
            if (popupCheck(tab, url)) { view.stopLoading(); return }
            if (url.startsWith("http") && store.prefs().optBoolean("phishWarn", true) && phish.isPhishing(Uri.parse(url).host)) {
                // Bekannte Betrugsseite → Warnseite (gleiche wie am PC)
                view.stopLoading()
                view.loadUrl("${ASSETS}error.html?u=${Uri.encode(url)}&c=phish")
                return
            }
            if (url.startsWith("http") && Focus.blocks(Uri.parse(url).host, store.data.optJSONObject("focus"))) {
                // Fokus-Modus: gesperrte Seite → Hinweisseite (gleiche wie am PC)
                val until = java.text.SimpleDateFormat("HH:mm", java.util.Locale.GERMANY).format(java.util.Date(Focus.activeUntil(store.data.optJSONObject("focus"))))
                view.stopLoading()
                view.loadUrl("${ASSETS}error.html?u=${Uri.encode(url)}&c=focus&t=${Uri.encode(until)}")
                return
            }
            val host = hostOf(url)
            applyDataSaver(tab, host)
            if (url.startsWith("http")) { view.settings.textZoom = siteTextZoom(host); applyDark(view, host) }
            if (host != tab.pageHost) tab.blocked = 0
            tab.pageHost = host
            tab.url = url
            tab.progress = 5
            if (tab === active) updateUi()
        }

        override fun onPageFinished(view: WebView, url: String) {
            runCookieReject(view, url)
            runYouTube(view, url)
            runVideoHelper(view, url)
            runUserScripts(view, url)
            runPartyAndAnime(tab, view, url)
            runTwitch(tab, view, url)
            paintHighlights(tab, view, url)
            applySiteMedia(tab, view, url)
            remindNote(tab, url)
            timeTravelSnap(tab, url)
            if (url.startsWith("http") && store.prefs().optBoolean("passwordManager", true)) view.evaluateJavascript(PW_PAGE_JS, null)
            tab.progress = 100
            view.title?.let { if (it.isNotBlank()) tab.title = it }
            if (tab === active) updateUi()
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String, isReload: Boolean) {
            tab.url = url
            tab.pageHost = hostOf(url)
            if (!tab.isPrivate && !isReload) store.visit(url, view.title)
            if (tab === active) updateUi()
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (!request.isForMainFrame) return
            val code = when (error.errorCode) {
                ERROR_HOST_LOOKUP -> -105
                ERROR_CONNECT -> -102
                ERROR_TIMEOUT -> -7
                else -> 0
            }
            showError(view, request.url.toString(), error.description?.toString() ?: "", code)
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            val code = if (error.primaryError == SslError.SSL_EXPIRED || error.primaryError == SslError.SSL_DATE_INVALID) -201 else -200
            showError(view, error.url, "Zertifikatsfehler", code)
        }

        private fun showError(view: WebView, url: String, desc: String, code: Int) {
            view.loadUrl("${ASSETS}error.html?u=${Uri.encode(url)}&d=${Uri.encode(desc)}&c=$code")
        }
    }

    // ================================================================ Chrome-Client (Fenster, Vollbild, Dateien)
    private inner class ChromeClient(val tab: Tab) : WebChromeClient() {
        override fun onProgressChanged(view: WebView, p: Int) {
            tab.progress = p
            if (tab === active) updateUi()
        }

        override fun onReceivedTitle(view: WebView, title: String?) {
            if (!title.isNullOrBlank()) {
                tab.title = title
                if (!tab.isPrivate) view.url?.let { store.updateTitle(it, title) }
            }
        }

        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            if (!isUserGesture) return false // Pop-ups ohne Klick werden blockiert
            // Klick auf einen Link → normales Fenster. Klick auf eine Fläche oder ein Video, das ein volles Fenster öffnet → verdächtig (Klickfalle)
            val ht = view.hitTestResult.type
            val viaLink = ht == WebView.HitTestResult.SRC_ANCHOR_TYPE || ht == WebView.HitTestResult.SRC_IMAGE_ANCHOR_TYPE
            val expect = if (viaLink) view.hitTestResult.extra else null
            tab.lastPopupAt = System.currentTimeMillis()
            val t = newTab(null, isPrivate = tab.isPrivate, opener = tab, load = false)
            t.popupFrom = tab
            t.popupSuspect = !viaLink && !isDialog
            t.popupExpect = expect
            (resultMsg.obj as WebView.WebViewTransport).webView = t.web
            resultMsg.sendToTarget()
            return true
        }

        override fun onCloseWindow(window: WebView) {
            tabs.firstOrNull { it.web === window }?.let { closeTab(it) }
        }

        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (customView != null) { callback.onCustomViewHidden(); return }
            customView = view
            customCallback = callback
            fullscreen.addView(view, FrameLayout.LayoutParams(-1, -1))
            fullscreen.visibility = View.VISIBLE
            WindowCompat.getInsetsController(window, fullscreen).apply {
                hide(WindowInsetsCompat.Type.systemBars())
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            }
        }

        override fun onHideCustomView() {
            fullscreen.removeAllViews()
            fullscreen.visibility = View.GONE
            customView = null
            customCallback = null
            WindowCompat.getInsetsController(window, fullscreen).show(WindowInsetsCompat.Type.systemBars())
        }

        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            return try { fileChooser.launch(params.createIntent()); true } catch (_: Exception) { fileCallback = null; false }
        }

        override fun onPermissionRequest(request: PermissionRequest) {
            // Nur geschützte Medien (z. B. Streaming-Dienste) erlauben; Kamera und Mikrofon bleiben aus
            val ok = request.resources.filter { it == PermissionRequest.RESOURCE_PROTECTED_MEDIA_ID }
            if (ok.isNotEmpty()) request.grant(ok.toTypedArray()) else request.deny()
        }

        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
            callback.invoke(origin, false, false)
        }
    }

    private fun download(url: String, ua: String, disposition: String?, mime: String?) {
        if (!url.startsWith("http")) { toast("Dieser Download wird nicht unterstützt"); return }
        try {
            val name = URLUtil.guessFileName(url, disposition, mime)
            val req = DownloadManager.Request(Uri.parse(url))
                .setMimeType(mime)
                .addRequestHeader("User-Agent", ua)
                .setTitle(name)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                .setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name)
            CookieManager.getInstance().getCookie(url)?.let { req.addRequestHeader("Cookie", it) }
            (getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(req)
            toast("Download gestartet: $name – siehe Menü → Downloads")
        } catch (e: Exception) {
            toast("Download nicht möglich")
        }
    }

    // ---------- Downloads-Übersicht (Verwaltung → Downloads)
    private val downloadManager get() = getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager

    /** Alle Downloads, die Sakura gestartet hat (die Downloadverwaltung zeigt jeder App nur ihre eigenen) */
    private fun downloadsList(): JSONArray {
        val out = mutableListOf<JSONObject>()
        try {
            downloadManager.query(DownloadManager.Query()).use { c ->
                val iId = c.getColumnIndex(DownloadManager.COLUMN_ID)
                val iTitle = c.getColumnIndex(DownloadManager.COLUMN_TITLE)
                val iStatus = c.getColumnIndex(DownloadManager.COLUMN_STATUS)
                val iTotal = c.getColumnIndex(DownloadManager.COLUMN_TOTAL_SIZE_BYTES)
                val iDone = c.getColumnIndex(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR)
                val iTime = c.getColumnIndex(DownloadManager.COLUMN_LAST_MODIFIED_TIMESTAMP)
                while (c.moveToNext()) {
                    val state = when (c.getInt(iStatus)) {
                        DownloadManager.STATUS_SUCCESSFUL -> "done"
                        DownloadManager.STATUS_FAILED -> "failed"
                        DownloadManager.STATUS_PAUSED -> "paused"
                        else -> "running"
                    }
                    out.add(JSONObject().put("id", c.getLong(iId).toString()).put("title", c.getString(iTitle) ?: "")
                        .put("state", state).put("total", c.getLong(iTotal)).put("received", c.getLong(iDone)).put("at", c.getLong(iTime)))
                }
            }
        } catch (_: Exception) { }
        return JSONArray(out.sortedByDescending { it.optLong("at") })
    }

    private fun openDownload(id: Long) {
        val uri = try { downloadManager.getUriForDownloadedFile(id) } catch (_: Exception) { null }
        if (uri == null) { toast("Die Datei gibt es nicht mehr"); return }
        val mime = downloadManager.getMimeTypeForDownloadedFile(id) ?: "*/*"
        // APKs installiert Sakura nicht selbst (dafür bräuchte es ein Recht, das Google Play Protect als gefährlich einstuft) –
        // stattdessen die Download-Übersicht des Handys öffnen, dort lässt sich die APK antippen
        if (mime == "application/vnd.android.package-archive") {
            try { startActivity(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) } catch (_: ActivityNotFoundException) { }
            toast("Tippe die APK in der Download-Übersicht an, um sie zu installieren")
            return
        }
        try {
            startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: ActivityNotFoundException) {
            toast("Keine App zum Öffnen dieser Datei gefunden")
        }
    }

    // ================================================================ Brücke zu den eigenen Seiten (Startseite, Verwaltung)
    private fun handleBridge(tab: Tab, data: String, reply: JavaScriptReplyProxy) {
        val msg = try { JSONObject(data) } catch (_: Exception) { return }
        val id = msg.opt("id")
        val arg = msg.opt("arg")
        fun send(result: Any?) {
            try { reply.postMessage(JSONObject().put("id", id).put("result", result ?: JSONObject.NULL).toString()) } catch (_: Exception) { }
        }
        val obj = arg as? JSONObject ?: JSONObject()
        val str = (arg as? String) ?: ""
        when (msg.optString("cmd")) {
            "platform" -> send("android")
            "quietGet" -> send(JSONObject().put("cfg", Quiet.normalize(store.data.optJSONObject("quiet"))).put("now", Quiet.active(store.data.optJSONObject("quiet"))))
            "quietSet" -> { store.data.put("quiet", Quiet.normalize(obj)); store.save(); refreshStartPages()
                send(JSONObject().put("cfg", Quiet.normalize(store.data.optJSONObject("quiet"))).put("now", Quiet.active(store.data.optJSONObject("quiet")))) }
            "profiles" -> send(JSONObject().put("list", Profiles.list(this)).put("current", Profiles.current(this)).put("supported", profilesSupported).put("max", Profiles.MAX))
            "profileAdd" -> {
                if (!profilesSupported) { send(JSONObject().put("error", I18n.t("Dein Android System WebView ist zu alt für getrennte Profile – aktualisiere es im Play Store."))); return }
                val id = Profiles.add(this, obj.optString("name").ifBlank { I18n.t("Neues Profil") }, obj.optString("color", "sora"))
                send(if (id == null) JSONObject().put("error", I18n.t("Mehr Profile gehen nicht.")) else JSONObject().put("ok", true).put("id", id))
            }
            "profileRename" -> { Profiles.rename(this, obj.optString("id"), obj.optString("name")); send(true) }
            "profileSwitch" -> {
                val id = str
                if ((0 until Profiles.list(this).length()).none { Profiles.list(this).getJSONObject(it).optString("id") == id }) { send(false); return }
                send(true)
                content.postDelayed({
                    saveTabs(); store.save()
                    switchingProfile = true
                    for (t in tabs.toList()) t.web.destroy()
                    tabs.clear(); active = null
                    Profiles.switchTo(this, id)
                    recreate()
                }, 150)
            }
            "profileRemove" -> {
                val id = str
                val ok = Profiles.remove(this, id)
                if (ok && profilesSupported) {
                    for (name in listOf("sakura_profil_$id") + (1..5).map { "sakura_konto_${id}_$it" }) try { ProfileStore.getInstance().deleteProfile(name) } catch (_: Exception) { }
                }
                send(ok)
            }
            "sessions" -> {
                val a = store.data.optJSONArray("savedSessions") ?: JSONArray()
                send(JSONArray((0 until a.length()).mapNotNull { a.optJSONObject(it) }.map { x ->
                    val ts = x.optJSONObject("snap")?.optJSONArray("tabs") ?: JSONArray()
                    JSONObject().put("id", x.optString("id")).put("name", x.optString("name")).put("at", x.optLong("at")).put("count", ts.length())
                        .put("titles", JSONArray((0 until minOf(4, ts.length())).map { ts.optJSONObject(it)?.let { t -> t.optString("title").ifEmpty { t.optString("url") } } ?: "" }))
                }))
            }
            "sessionSave" -> {
                val list = tabs.filter { !it.isPrivate && realUrl(it).startsWith("http") }
                if (list.isEmpty()) { send(JSONObject().put("error", I18n.t("Es sind keine Webseiten offen."))); return }
                val ts = JSONArray(list.map { JSONObject().put("url", realUrl(it)).put("title", it.title) })
                val name = str.trim().take(60).ifEmpty { java.text.DateFormat.getDateTimeInstance(java.text.DateFormat.SHORT, java.text.DateFormat.SHORT).format(java.util.Date()) }
                val old = store.data.optJSONArray("savedSessions") ?: JSONArray()
                val next = JSONArray().put(JSONObject().put("id", SyncModel.newId()).put("name", name).put("at", System.currentTimeMillis()).put("snap", JSONObject().put("tabs", ts)))
                for (i in 0 until minOf(49, old.length())) next.put(old.opt(i))
                store.data.put("savedSessions", next); store.save()
                send(true)
            }
            "sessionOpen" -> {
                val a = store.data.optJSONArray("savedSessions") ?: JSONArray()
                val x = (0 until a.length()).mapNotNull { a.optJSONObject(it) }.firstOrNull { it.optString("id") == str }
                val ts = x?.optJSONObject("snap")?.optJSONArray("tabs")
                if (ts != null) for (i in 0 until ts.length()) ts.optJSONObject(i)?.optString("url")?.takeIf { it.startsWith("http") }?.let { newTab(it, background = true, lazy = true) }
                if (ts != null) toast(I18n.t("{0} Tabs geöffnet", ts.length()))
                send(true)
            }
            "sessionRemove" -> {
                val a = store.data.optJSONArray("savedSessions") ?: JSONArray()
                store.data.put("savedSessions", JSONArray((0 until a.length()).mapNotNull { a.optJSONObject(it) }.filter { it.optString("id") != str })); store.save()
                send(true)
            }
            "bmDeadCheck" -> bg.execute {
                // Tote Links: 404/410 oder Adresse existiert nicht mehr. Bei anderen Fehlern (Zeitüberschreitung …) lieber behalten.
                val online = try { val t = java.net.URL("https://www.google.com/generate_204").openConnection() as java.net.HttpURLConnection; t.connectTimeout = 6000; t.readTimeout = 6000; t.responseCode in 200..399 } catch (_: Exception) { false }
                if (!online) { runOnUiThread { send(JSONObject().put("error", I18n.t("Keine Internetverbindung – versuche es später erneut."))) }; return@execute }
                val bms = store.bookmarks()
                val items = (0 until bms.length()).mapNotNull { bms.optJSONObject(it) }.filter { it.optString("url").startsWith("http") }.take(400)
                val pool = java.util.concurrent.Executors.newFixedThreadPool(6)
                val dead = java.util.Collections.synchronizedList(ArrayList<String>())
                for (b in items) pool.execute {
                    try {
                        val c = java.net.URL(b.optString("url")).openConnection() as java.net.HttpURLConnection
                        c.requestMethod = "HEAD"; c.connectTimeout = 8000; c.readTimeout = 8000; c.instanceFollowRedirects = true
                        c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) Sakura")
                        var code = c.responseCode
                        if (code == 405 || code == 403) { c.disconnect(); val g = java.net.URL(b.optString("url")).openConnection() as java.net.HttpURLConnection; g.connectTimeout = 8000; g.readTimeout = 8000; code = g.responseCode; g.disconnect() }
                        if (code == 404 || code == 410) dead.add(b.optString("id"))
                    } catch (_: java.net.UnknownHostException) { dead.add(b.optString("id")) } catch (_: Exception) { }
                }
                pool.shutdown(); pool.awaitTermination(90, java.util.concurrent.TimeUnit.SECONDS)
                runOnUiThread { send(JSONArray(dead.toList())) }
            }
            "liveList" -> send(live.list())
            "liveRemove" -> { live.remove(str); LiveJob.schedule(this, live.list().length() > 0); send(live.list()) }
            "anilistInfo" -> send(anilist.info())
            "anilistConnect" -> { newTab(AniList.AUTH_URL); send(true) }
            "anilistLogout" -> { anilist.logout(); send(anilist.info()) }
            "shotData" -> send(if (tab.url.startsWith("${ASSETS}screenshot.html") && pendingShot != null) JSONObject().put("img", pendingShot).put("canShare", true) else null)
            "shotSave" -> { val u = saveShot(str); send(if (u != null) JSONObject().put("ok", true).put("where", I18n.t("Bilder/Sakura")) else JSONObject().put("error", I18n.t("Speichern ging nicht."))) }
            "shotShare" -> { val u = saveShot(str); if (u != null) startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("image/png").putExtra(Intent.EXTRA_STREAM, u).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), I18n.t("Teilen"))); send(u != null) }
            "shotCopy" -> {
                val u = saveShot(str)
                if (u != null) (getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager).setPrimaryClip(android.content.ClipData.newUri(contentResolver, "Sakura", u))
                send(u != null)
            }
            "barGet" -> send(JSONObject().put("buttons", JSONArray(barButtons())).put("addressBottom", barConfig().optBoolean("addressBottom", false))
                .put("all", JSONArray(barActions.map { JSONObject().put("id", it.id).put("label", it.label) })))
            "barSet" -> {
                val list = obj.optJSONArray("buttons")?.let { a -> (0 until a.length()).map { a.optString(it) } } ?: barButtons()
                store.data.put("mobileBar", JSONObject().put("buttons", JSONArray(list.filter { id -> barActions.any { it.id == id } }.distinct().take(6)))
                    .put("addressBottom", if (obj.has("addressBottom")) obj.optBoolean("addressBottom") else barConfig().optBoolean("addressBottom", false)))
                store.save(); applyBar()
                send(JSONObject().put("buttons", JSONArray(barButtons())).put("addressBottom", barConfig().optBoolean("addressBottom", false)))
            }
            "screenTime" -> send(screenTime.summary())
            "screenTimeClear" -> { screenTime.clear(); send(true) }
            "screenTimeOff" -> { screenTime.off = arg == true; send(true) }
            "phishAllow" -> {
                val h = Uri.parse(str).host
                if (h != null && str.startsWith("http") && tab.url.startsWith("${ASSETS}error.html")) { phish.allow(h); send(true) } else send(false)
            }
            "phishInfo" -> send(JSONObject().put("size", phish.size))
            "pwLeakCheck" -> {
                if (System.currentTimeMillis() >= pwUnlockedUntil) { send(JSONObject().put("locked", true)); return }
                bg.execute {
                    val r = try { vault.leakCheck() } catch (e: Exception) { JSONObject().put("error", I18n.t("Die Prüfung ist gerade nicht möglich. Prüf deine Internetverbindung.")) }
                    runOnUiThread { send(r) }
                }
            }
            "langGet" -> send(JSONObject().put("choice", store.data.optString("language", "auto")).put("current", I18n.lang)
                .put("langs", JSONArray(I18n.LANGS.map { JSONArray().put(it.first).put(it.second) })))
            "langSet" -> {
                val code = str.takeIf { it == "auto" || I18n.LANGS.any { l -> l.first == it } } ?: return send(false)
                store.data.put("language", code); store.save()
                send(true)
                // Neu aufbauen, damit Menüs, Fenster und Seiten die neue Sprache zeigen (Tabs bleiben erhalten)
                content.postDelayed({ toast(I18n.t("Sakura startet neu, damit die neue Sprache überall gilt.")); recreate() }, 150)
            }
            "isPrivate" -> send(tab.isPrivate)
            "shortcuts" -> send(store.shortcuts())
            "builtinBackgrounds" -> send(JSONArray((assets.list("backgrounds") ?: emptyArray())
                .filter { Regex("(?i)^[\\w .()-]+\\.(jpe?g|png|webp)$").matches(it) }.sorted()))
            "saveShortcut" -> {
                val url = SyncModel.toUrl(obj.optString("url"), "google")
                if (url == null || !url.startsWith("http") || url.startsWith("https://www.google.com/search?q=")) {
                    send(JSONObject().put("error", "Bitte eine gültige Adresse eingeben, z. B. youtube.com")); return
                }
                val title = obj.optString("title").trim().ifEmpty { hostOf(url) ?: url }
                store.saveShortcut(obj.optString("id").takeIf { it.isNotEmpty() && it != "null" }, title, url)
                send(store.shortcuts())
            }
            "deleteShortcut" -> { store.deleteShortcut(str); send(store.shortcuts()) }
            "orderShortcuts" -> { (arg as? JSONArray)?.let { store.orderShortcuts(it) }; send(store.shortcuts()) }
            "prefs" -> {
                val p = JSONObject(store.prefs().toString())
                p.put("engines", JSONArray(SyncModel.ENGINES.keys.toList())).put("blocklistSize", blocker.size)
                    .put("privateProfiles", profilesSupported).put("quietNight", Quiet.active(store.data.optJSONObject("quiet")))
                send(p)
            }
            "setPrefs" -> {
                store.setPrefs(obj)
                blocker.syncPrefs()
                if (obj.optBoolean("adblockExtended", false)) {
                    blocker.refreshExtended(true) { err ->
                        runOnUiThread { send(JSONObject().put("ok", err == null).put("error", err ?: JSONObject.NULL).put("blocklistSize", blocker.size)) }
                    }
                } else send(JSONObject().put("ok", true).put("blocklistSize", blocker.size))
            }
            "setWidgetPrefs" -> {
                // Startseite darf nur die eigenen Widget-Einstellungen ändern
                val p = JSONObject()
                if (obj.has("weatherCity")) p.put("weatherCity", obj.optString("weatherCity").trim().take(60))
                if (obj.has("ntWidgets")) p.put("ntWidgets", obj.optBoolean("ntWidgets"))
                if (obj.has("gameDeals")) p.put("gameDeals", obj.optBoolean("gameDeals"))
                if (obj.has("ntTodo")) p.put("ntTodo", obj.optBoolean("ntTodo"))
                obj.optJSONArray("ntLayout")?.let { a ->
                    val l = JSONArray()
                    for (i in 0 until minOf(a.length(), 20)) { val x = a.optString(i); if (Regex("^!?[a-z]{2,12}$").matches(x)) l.put(x) }
                    p.put("ntLayout", l)
                }
                if (obj.has("ntNote")) p.put("ntNote", obj.optString("ntNote").take(2000))
                if (obj.has("theme") && Regex("^[a-z]{2,12}$").matches(obj.optString("theme"))) p.put("theme", obj.optString("theme"))
                store.setPrefs(p)
                send(JSONObject().put("ok", true))
            }
            "navigate" -> {
                SyncModel.toUrl(str, store.prefs().optString("searchEngine"))?.let { tab.web.loadUrl(it) }
                send(null)
            }
            // Startseite: Suchfeld in der Mitte gibt an die obere Leiste ab (mit dem schon Getippten)
            "focusAddress" -> {
                if (tab === active) {
                    address.requestFocus()
                    if (str.isNotEmpty()) { address.setText(str.take(500)); address.setSelection(address.text.length) } else address.selectAll()
                    (getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager).showSoftInput(address, InputMethodManager.SHOW_IMPLICIT)
                }
                send(true)
            }
            "openUrl" -> { if (str.startsWith("http")) tab.web.loadUrl(str); send(null) }
            "openUrlInNewTab" -> { if (str.startsWith("http")) newTab(str, isPrivate = tab.isPrivate); send(null) }
            "bookmarks" -> send(store.bookmarks())
            "updateBookmark" -> {
                val patch = obj.optJSONObject("patch") ?: JSONObject()
                store.updateBookmark(obj.optString("id"), patch.optString("title", null), patch.optString("url", null))
                send(null)
            }
            "removeBookmark" -> { store.removeBookmark(str); send(null) }
            "history" -> send(store.history(str))
            "removeHistory" -> { store.removeHistory(str); send(null) }
            "downloads" -> send(downloadsList())
            "readlist" -> send(store.readlist())
            "readlistItem" -> send(store.readlistItem(str))
            "readlistMark" -> { store.readlistMark(obj.optString("id"), obj.optBoolean("read", true)); send(null) }
            "readlistRemove" -> { store.readlistRemove(str); send(null) }
            "notes" -> send(store.notes())
            "noteRemove" -> { store.noteRemove(str); send(null) }
            "downloadOpen" -> { str.toLongOrNull()?.let { openDownload(it) }; send(null) }
            "downloadRemove" -> { str.toLongOrNull()?.let { try { downloadManager.remove(it) } catch (_: Exception) { } }; send(null) }
            "downloadsFolder" -> {
                try { startActivity(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
                catch (_: ActivityNotFoundException) { toast("Öffne den Ordner „Download“ in der Dateien-App") }
                send(null)
            }
            "clearHistory" -> {
                store.clearHistory()
                tabs.forEach { it.web.clearHistory(); it.web.clearCache(true) }
                if (obj.optBoolean("cookies")) {
                    CookieManager.getInstance().removeAllCookies(null)
                    WebStorage.getInstance().deleteAllData()
                }
                send(null)
            }
            "scripts" -> send(store.scripts())
            "saveScript" -> { store.saveScript(obj); send(store.scripts()) }
            "setScriptEnabled" -> { store.setScriptEnabled(obj.optString("id"), obj.optBoolean("enabled", true)); send(null) }
            "deleteScript" -> { store.deleteScript(str); send(null) }
            "devices" -> send(store.otherDevices())
            "currentHost" -> send(lastHost)
            "updateInfo" -> send(JSONObject().put("current", BuildConfig.VERSION_NAME).put("repo", updates.repo)
                .put("webview", WebViewCompat.getCurrentWebViewPackage(this)?.versionName ?: ""))
            "updateCheck" -> updates.check(true, { offerUpdate(it) }) { msg -> send(JSONObject().put("message", msg ?: JSONObject.NULL)) }
            "syncInfo" -> send(sync.info())
            "syncLogin" -> sync.login(obj.optString("apiKey"), obj.optString("projectId"), obj.optString("email"),
                obj.optString("password"), obj.optBoolean("create"), obj.optString("syncPassword")) { err ->
                send(if (err == null) sync.info() else sync.info().put("state", "error").put("message", err).put("email", ""))
            }
            "syncUnlock" -> sync.unlock(obj.optString("password"), obj.optBoolean("reset")) { err ->
                send(if (err == null) sync.info() else sync.info().put("message", err).put("failed", true))
            }
            "syncChangePassword" -> sync.changePassword(str) { err ->
                send(if (err == null) sync.info() else sync.info().put("message", err).put("failed", true))
            }
            "syncLogout" -> { sync.logout(); send(sync.info()) }
            "syncCreateCode" -> sync.createCode { err -> send(if (err == null) sync.info() else sync.info().put("message", err).put("failed", true)) }
            "syncConnectCode" -> sync.connectCode(str) { err -> send(if (err == null) sync.info() else sync.info().put("message", err).put("failed", true)) }
            "syncNow" -> { sync.syncNow(); send(sync.info()) }
            "syncScan" -> try {
                val opts = com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions.Builder()
                    .setBarcodeFormats(com.google.mlkit.vision.barcode.common.Barcode.FORMAT_QR_CODE).build()
                com.google.mlkit.vision.codescanner.GmsBarcodeScanning.getClient(this, opts).startScan()
                    .addOnSuccessListener { b -> send(b.rawValue ?: "") }
                    .addOnCanceledListener { send(null) }
                    .addOnFailureListener { send(JSONObject().put("error", "Der QR-Scanner ist auf diesem Handy gerade nicht verfügbar. Tipp den Code einfach ein.")) }
                Unit
            } catch (e: Exception) { send(JSONObject().put("error", "Der QR-Scanner ist auf diesem Handy nicht verfügbar. Tipp den Code einfach ein.")) }
            // Passwörter (Sync 2.0)
            "pwState" -> send(JSONObject().put("count", vault.count()).put("broken", vault.broken).put("unlocked", System.currentTimeMillis() < pwUnlockedUntil)
                .put("manager", store.prefs().optBoolean("passwordManager", true)).put("sync", store.prefs().optBoolean("passwordSync", true)).put("syncOn", sync.configured))
            "pwUnlock" -> unlockPasswords { ok -> send(ok) }
            "pwList" -> send(if (System.currentTimeMillis() < pwUnlockedUntil) vault.list() else JSONObject().put("locked", true))
            "pwTotpSet" -> {
                if (System.currentTimeMillis() >= pwUnlockedUntil) { send(JSONObject().put("locked", true)); return }
                val err = vault.setTotp(obj.optString("id"), obj.optString("text").take(1000))
                send(if (err == null) JSONObject().put("ok", true) else JSONObject().put("error", err))
            }
            "pwTotpCode" -> {
                val c = if (System.currentTimeMillis() < pwUnlockedUntil) vault.totpCode(str) else null
                send(c?.let { JSONObject().put("code", it.first).put("left", it.second) })
            }
            "pwTotpCopy" -> {
                val c = if (System.currentTimeMillis() < pwUnlockedUntil) vault.totpCode(str) else null
                if (c != null) (getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager).setPrimaryClip(android.content.ClipData.newPlainText("Sakura", c.first))
                send(c?.let { JSONObject().put("code", it.first).put("left", it.second) })
            }
            "pwCopy", "pwReveal" -> {
                val e = if (System.currentTimeMillis() < pwUnlockedUntil) vault.reveal(str) else null
                if (e != null && msg.optString("cmd") == "pwCopy") {
                    (getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager)
                        .setPrimaryClip(android.content.ClipData.newPlainText("Passwort", e.optString("password")).apply {
                            if (Build.VERSION.SDK_INT >= 24) description.extras = android.os.PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) }
                        })
                    send(true)
                } else send(e?.optString("password"))
            }
            "pwRemove" -> { if (System.currentTimeMillis() < pwUnlockedUntil) vault.remove(str); send(vault.list()) }
            "pwPrefs" -> {
                val p = JSONObject()
                if (obj.has("manager")) p.put("passwordManager", obj.optBoolean("manager"))
                if (obj.has("sync")) p.put("passwordSync", obj.optBoolean("sync"))
                store.setPrefs(p); send(true)
            }
            // Preiswecker
            "watches" -> send(watches.list())
            "watchRemove" -> { watches.remove(str); send(watches.list()) }
            "watchTarget" -> { watches.setTarget(obj.optString("id"), obj.optString("price")); send(watches.list()) }
            "watchCheckNow" -> { checkWatches(force = true) { send(watches.list()) } }
            // Zeitreise
            "ttList" -> {
                val url = lastPageUrl ?: ""
                send(JSONObject().put("enabled", store.data.optBoolean("timeTravel")).put("count", timeTravel.items.size).put("bytes", timeTravel.bytes)
                    .put("url", url).put("page", if (url.startsWith("http")) timeTravel.list(url) else JSONArray()).put("recent", timeTravel.list(null, 60)))
            }
            "ttSet" -> { store.data.put("timeTravel", arg == true); store.save(); send(true) }
            "ttRemove" -> { timeTravel.remove(str); send(true) }
            "ttClear" -> { timeTravel.clear(); send(true) }
            "ttOpen" -> {
                val x = timeTravel.find(str)
                if (x != null) {
                    val nt = newTab(null, load = false)
                    nt.web.settings.allowFileAccess = true // nur für diesen Tab: gespeicherte Seite aus dem App-Ordner öffnen
                    nt.web.loadUrl(Uri.fromFile(timeTravel.fileOf(x)).toString())
                }
                send(x != null)
            }
            // Fokus-Modus
            "focusGet" -> send(JSONObject().put("cfg", Focus.normalize(store.data.optJSONObject("focus"))).put("until", Focus.activeUntil(store.data.optJSONObject("focus"))))
            "focusSet" -> {
                val cur = Focus.normalize(store.data.optJSONObject("focus"))
                for (k in listOf("sites", "scheduled", "days", "from", "to")) if (obj.has(k)) cur.put(k, obj.get(k))
                store.data.put("focus", Focus.normalize(cur)); store.save(); send(true)
            }
            "focusStart" -> {
                val min = (arg as? Number)?.toInt()?.coerceIn(5, 480) ?: 25
                store.data.put("focus", Focus.normalize(store.data.optJSONObject("focus")).put("until", System.currentTimeMillis() + min * 60_000L))
                store.save(); send(true)
            }
            "focusStop" -> { store.data.put("focus", Focus.normalize(store.data.optJSONObject("focus")).put("until", 0)); store.save(); send(true) }
            // Wegwerf-E-Mail (Netzwerk im Hintergrund)
            "tempMail" -> send(if (tempMail.acc != null) tempMail.info() else null)
            "tempMailForget" -> { tempMail.forget(); send(true) }
            "tempMailCopy" -> {
                tempMail.acc?.let { (getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager)
                    .setPrimaryClip(android.content.ClipData.newPlainText("E-Mail", it.optString("address"))) }
                send(tempMail.acc != null)
            }
            "dataSaverGet" -> send(store.data.optString("dataSaver", "off"))
            "dataSaverSet" -> {
                store.data.put("dataSaver", if (str in listOf("off", "mobile", "on")) str else "off"); store.save()
                active?.let { applyDataSaver(it, hostOf(realUrl(it))) }
                send(true)
            }
            "todo" -> {
                if (tab.isPrivate) { send(null); return }
                send(when (obj.optString("cmd")) {
                    "list" -> store.todos()
                    "add" -> store.todoAdd(obj.optString("arg"))
                    "set" -> obj.optJSONObject("arg")?.let { store.todoSet(it.optString("id"), it) } ?: store.todos()
                    "clearDone" -> store.todoClearDone()
                    else -> null
                })
            }
            "gameDeals" -> bg.execute {
                val r: Any = try { GameDeals.list() } catch (e: Exception) { JSONObject().put("error", "Die Liste der Gratis-Spiele ist gerade nicht erreichbar.") }
                content.post { send(r) }
            }
            "tempMailCreate", "tempMailInbox", "tempMailMessage" -> {
                val cmd = msg.optString("cmd")
                bg.execute {
                    val r: Any? = try {
                        when (cmd) { "tempMailCreate" -> tempMail.create(); "tempMailInbox" -> tempMail.inbox(); else -> tempMail.message(str) }
                    } catch (e: Exception) { JSONObject().put("error", e.message ?: "Fehler") }
                    content.post { send(r) }
                }
            }
            "syncRenewCode" -> sync.renewCode { err -> send(if (err == null) sync.info() else sync.info().put("message", err).put("failed", true)) }
            "syncDeleteCode" -> sync.deleteCode(obj.optBoolean("wipe")) { err -> send(if (err == null) sync.info() else sync.info().put("message", err).put("failed", true)) }
            else -> send(null)
        }
    }

    // ================================================================ Dialoge
    // ---------- Datensparmodus: Bilder erst auf Wunsch laden ("off" | "mobile" = nur mit mobilen Daten | "on")
    private fun dataSaverActive(): Boolean {
        val mode = store.data.optString("dataSaver", "off")
        if (mode == "on") return true
        if (mode != "mobile") return false
        val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as android.net.ConnectivityManager
        return cm.isActiveNetworkMetered
    }
    private fun applyDataSaver(tab: Tab, host: String?) {
        val block = dataSaverActive() && host != null && host != tab.imagesHost && !tab.url.startsWith(ASSETS)
        if (tab.web.settings.blockNetworkImage != block) tab.web.settings.blockNetworkImage = block
    }
    private fun loadImagesHere(t: Tab) {
        t.imagesHost = hostOf(realUrl(t))
        t.web.settings.blockNetworkImage = false
        t.web.reload()
    }

    // ---------- Vorlesen: Text holt assets/readaloud.js (wie am PC), sprechen übernimmt Android
    private var tts: android.speech.tts.TextToSpeech? = null
    private var ttsReady = false
    private var ttsParts = listOf<String>()
    private var ttsIndex = 0
    private var ttsPlaying = false
    private var ttsRate = 1f
    private var ttsBar: LinearLayout? = null
    private var ttsLabel: TextView? = null
    private var ttsPlayBtn: TextView? = null
    private var ttsLocale: java.util.Locale = java.util.Locale.GERMAN
    private val readScript by lazy { try { assets.open("readaloud.js").bufferedReader().use { it.readText() } } catch (_: Exception) { "" } }

    private fun readAloud(t: Tab) {
        t.web.evaluateJavascript("$readScript\n;window.__sakuraReadText ? window.__sakuraReadText() : ''") { res ->
            val json = try { org.json.JSONArray("[$res]").optString(0) } catch (_: Exception) { "" }
            val o = try { JSONObject(json) } catch (_: Exception) { null }
            val parts = o?.optJSONArray("parts")?.let { a -> (0 until a.length()).map { a.optString(it) }.filter { it.isNotBlank() } } ?: emptyList()
            if (parts.isEmpty()) { toast("Auf dieser Seite gibt es keinen Text zum Vorlesen."); return@evaluateJavascript }
            ttsLocale = o?.optString("lang")?.takeIf { it.isNotBlank() }?.let { java.util.Locale.forLanguageTag(it) } ?: java.util.Locale.GERMAN
            ttsParts = parts; ttsIndex = 0; ttsPlaying = true
            showTtsBar()
            if (tts == null) {
                tts = android.speech.tts.TextToSpeech(this) { status ->
                    ttsReady = status == android.speech.tts.TextToSpeech.SUCCESS
                    if (!ttsReady) { toast("Die Sprachausgabe deines Handys ist nicht verfügbar."); stopTts() }
                    else tts?.setOnUtteranceProgressListener(object : android.speech.tts.UtteranceProgressListener() {
                        override fun onStart(id: String?) {}
                        override fun onDone(id: String?) { content.post { if (ttsPlaying && id == "s$ttsIndex") { ttsIndex++; speakTts() } } }
                        @Deprecated("Deprecated in Java") override fun onError(id: String?) { content.post { if (ttsPlaying) { ttsIndex++; speakTts() } } }
                    })
                    if (ttsReady) speakTts()
                }
            } else if (ttsReady) speakTts()
        }
    }

    private fun speakTts() {
        val e = tts ?: return
        paintTts()
        if (!ttsPlaying) { e.stop(); return }
        if (ttsIndex >= ttsParts.size) { stopTts(); return }
        e.language = ttsLocale
        e.setSpeechRate(ttsRate)
        e.speak(ttsParts[ttsIndex], android.speech.tts.TextToSpeech.QUEUE_FLUSH, null, "s$ttsIndex")
    }

    private fun paintTts() {
        ttsLabel?.text = "Satz ${minOf(ttsIndex + 1, ttsParts.size)} von ${ttsParts.size}"
        ttsPlayBtn?.text = if (ttsPlaying) "Pause" else "Weiter"
    }

    private fun stopTts() {
        ttsPlaying = false
        tts?.stop()
        ttsBar?.let { (it.parent as? ViewGroup)?.removeView(it) }
        ttsBar = null
    }

    private fun showTtsBar() {
        if (ttsBar != null) { paintTts(); return }
        val bar = LinearLayout(this).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundResource(R.drawable.glass_pill)
            elevation = dp(10).toFloat()
            setPadding(dp(14), dp(4), dp(6), dp(4))
        }
        fun btn(label: String, primary: Boolean = false, onClick: () -> Unit) = TextView(this).apply {
            text = label; gravity = Gravity.CENTER; textSize = 14f
            setTextColor(getColor(if (primary) R.color.fukai else R.color.washi))
            setBackgroundResource(if (primary) R.drawable.glass_button_primary else R.drawable.glass_button)
            setPadding(dp(12), 0, dp(12), 0)
            setOnClickListener { onClick() }
        }
        val label = TextView(this).apply { setTextColor(getColor(R.color.usuzumi)); textSize = 12.5f }
        bar.addView(label, LinearLayout.LayoutParams(0, -2, 1f))
        val lp = { LinearLayout.LayoutParams(-2, dp(38)).apply { marginStart = dp(5) } }
        bar.addView(btn("‹") { ttsIndex = maxOf(0, ttsIndex - 1); speakTts() }, lp())
        val play = btn("Pause", true) { ttsPlaying = !ttsPlaying; speakTts() }
        bar.addView(play, lp())
        bar.addView(btn("›") { ttsIndex = minOf(ttsParts.size - 1, ttsIndex + 1); speakTts() }, lp())
        val rateBtn = btn("1×") {}
        rateBtn.setOnClickListener {
            ttsRate = if (ttsRate >= 2f) 0.75f else ttsRate + 0.25f
            rateBtn.text = (if (ttsRate % 1f == 0f) ttsRate.toInt().toString() else ttsRate.toString().replace('.', ',')) + "×"
            if (ttsPlaying) speakTts()
        }
        bar.addView(rateBtn, lp())
        bar.addView(btn("✕") { stopTts() }, lp())
        ttsLabel = label; ttsPlayBtn = play; ttsBar = bar
        findViewById<FrameLayout>(R.id.root).addView(bar, FrameLayout.LayoutParams(-1, dp(56)).apply {
            gravity = Gravity.BOTTOM; leftMargin = dp(14); rightMargin = dp(14); bottomMargin = dp(84)
        })
        paintTts()
    }

    // ---------- Passwortmanager auf Webseiten (Sync 2.0)
    private fun unlockPasswords(done: (Boolean) -> Unit) {
        if (System.currentTimeMillis() < pwUnlockedUntil) { done(true); return }
        val km = getSystemService(Context.KEYGUARD_SERVICE) as android.app.KeyguardManager
        if (!km.isDeviceSecure) {
            // Ohne Bildschirmsperre kein Schutz möglich – dann ohne Abfrage öffnen
            pwUnlockedUntil = System.currentTimeMillis() + 5 * 60_000L; done(true); return
        }
        @Suppress("DEPRECATION")
        val i = km.createConfirmDeviceCredentialIntent("Passwörter anzeigen", "Entsperre dein Handy, um deine Passwörter zu sehen.")
        if (i == null) { done(false); return }
        pwUnlockWait = done
        pwUnlock.launch(i)
    }

    private val pwAsked = HashMap<Int, String>() // pro Tab: zuletzt angebotenes Speichern (nicht doppelt fragen)
    private fun onPasswordMessage(tab: Tab, source: String, data: String) {
        val origin = PasswordVault.originOf(source) ?: return
        if (PasswordVault.originOf(tab.web.url) != origin || !store.prefs().optBoolean("passwordManager", true)) return
        val m = try { JSONObject(data) } catch (_: Exception) { return }
        val host = PasswordVault.hostOf(origin)
        when (m.optString("t")) {
            "form" -> {
                if (!store.prefs().optBoolean("passwordFill", true)) return
                val accounts = vault.accountsFor(origin)
                if (accounts.isEmpty() || tab !== active) return
                val names = accounts.map { it.optString("username").ifBlank { "(ohne Benutzername)" } }.toTypedArray()
                AlertDialog.Builder(this).setTitle("Bei $host anmelden")
                    .setItems(names) { _, i ->
                        val e = accounts[i]
                        if (PasswordVault.originOf(tab.web.url) != origin) return@setItems
                        tab.web.evaluateJavascript("($PW_FILL_JS)(${JSONObject.quote(e.optString("username"))}, ${JSONObject.quote(e.optString("password"))})", null)
                    }
                    .setNegativeButton("Nicht jetzt", null).show().also { I18n.dialog(it) }
            }
            "otp" -> {
                val accounts = vault.totpAccountsFor(origin)
                if (accounts.isEmpty() || tab !== active) return
                val names = accounts.map { I18n.t("Code einfügen") + (it.optString("username").takeIf { u -> u.isNotEmpty() }?.let { u -> " – $u" } ?: "") }.toTypedArray()
                AlertDialog.Builder(this).setTitle(I18n.t("Zwei-Faktor-Code für {0}", host))
                    .setItems(names) { _, i ->
                        if (PasswordVault.originOf(tab.web.url) != origin) return@setItems
                        val c = vault.totpCode(accounts[i].optString("id"), origin) ?: return@setItems
                        tab.web.evaluateJavascript("($OTP_FILL_JS)(${JSONObject.quote(c.first)})", null)
                    }
                    .setNegativeButton("Nicht jetzt", null).show().also { I18n.dialog(it) }
            }
            "save" -> {
                if (tab.isPrivate || !store.prefs().optBoolean("passwordSave", true) || vault.broken || vault.isNever(origin)) return
                val user = m.optString("u").take(300); val pass = m.optString("p").take(1000)
                if (pass.isEmpty()) return
                val state = vault.check(origin, user, pass)
                val key = "$origin|$user|${pass.hashCode()}"
                if (state == "same" || pwAsked[tab.id] == key) return
                pwAsked[tab.id] = key
                AlertDialog.Builder(this)
                    .setTitle(if (state == "update") "Passwort für $host aktualisieren?" else "Passwort für $host speichern?")
                    .setMessage(if (user.isNotEmpty()) "Konto: $user" else null)
                    .setPositiveButton(if (state == "update") "Aktualisieren" else "Speichern") { _, _ -> vault.upsert(origin, user, pass); toast("Passwort gespeichert") }
                    .setNeutralButton("Nie für diese Seite") { _, _ -> vault.addNever(origin) }
                    .setNegativeButton("Nicht jetzt", null).show().also { I18n.dialog(it) }
            }
        }
    }

    // ---------- Preiswecker: Preis und Verfügbarkeit (assets/watch.js, gleich wie am PC)
    private val watchScript by lazy { try { assets.open("watch.js").bufferedReader().use { it.readText() } } catch (_: Exception) { "" } }
    private fun parseJs(res: String?): JSONObject? = try { JSONObject(res ?: "") } catch (_: Exception) { null }

    private fun watchPage(t: Tab) {
        val url = realUrl(t)
        if (!url.startsWith("http")) { toast("Öffne zuerst eine Produktseite"); return }
        t.web.evaluateJavascript(watchScript) { res ->
            val r = parseJs(res) ?: JSONObject()
            val err = watches.add(url, r)
            if (err != null) { toast(err); return@evaluateJavascript }
            val w = watches.find(url)
            val p = w?.let { Watches.fmt(it.opt("price"), it.optString("currency")) } ?: ""
            Toast.makeText(this, if (p.isNotEmpty()) I18n.t("Preis wird beobachtet – gerade {0}. Sakura meldet sich, wenn er sinkt oder das Produkt wieder da ist.", p) else I18n.t("Preis wird beobachtet. Sakura meldet sich, wenn er sinkt oder das Produkt wieder da ist."), Toast.LENGTH_LONG).show()
            askNotifyPermission()
        }
    }

    private fun askNotifyPermission() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED)
            requestPermissions(arrayOf(android.Manifest.permission.POST_NOTIFICATIONS), 7)
    }

    /** Fällige Produktseiten nacheinander in einer unsichtbaren Seite prüfen (beim Öffnen der App, höchstens alle 3 Std.) */
    private var watchRunning = false
    private fun checkWatches(force: Boolean = false, done: (() -> Unit)? = null) {
        if (watchRunning) { done?.invoke(); return }
        val queue = ArrayDeque(if (force) watches.due(0) else watches.due(3))
        if (queue.isEmpty()) { done?.invoke(); return }
        watchRunning = true
        val probe = WebView(this)
        probe.settings.javaScriptEnabled = true
        probe.settings.domStorageEnabled = true
        probe.settings.userAgentString = probe.settings.userAgentString.replace("; wv)", ")").replace(Regex("Version/\\d+\\.\\d+ "), "")
        var current: JSONObject? = null
        lateinit var next: () -> Unit
        val timeout = Runnable { current?.let { watches.update(it, null) }; next() }
        next = {
            content.removeCallbacks(timeout)
            val w = queue.removeFirstOrNull()
            current = w
            if (w == null) { probe.destroy(); watchRunning = false; done?.invoke() }
            else { probe.loadUrl(w.optString("url")); content.postDelayed(timeout, 30_000) }
        }
        probe.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                val w = current ?: return
                content.removeCallbacks(timeout)
                content.postDelayed({
                    if (current !== w) return@postDelayed
                    view.evaluateJavascript(watchScript) { res ->
                        if (current !== w) return@evaluateJavascript
                        val note = watches.update(w, parseJs(res))
                        if (note != null) notifyWatch(w, note)
                        current = null
                        next()
                    }
                }, 3000)
            }
        }
        next()
    }

    private fun notifyWatch(w: JSONObject, text: String) {
        val title = w.optString("title")
        if (Quiet.active(store.data.optJSONObject("quiet"))) return // Ruhemodus: steht trotzdem im Preiswecker
        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as android.app.NotificationManager
            if (Build.VERSION.SDK_INT >= 26) nm.createNotificationChannel(android.app.NotificationChannel("preiswecker", "Preiswecker", android.app.NotificationManager.IMPORTANCE_DEFAULT))
            val open = Intent(Intent.ACTION_VIEW, Uri.parse(w.optString("url")), this, MainActivity::class.java)
            val pi = android.app.PendingIntent.getActivity(this, w.optString("id").hashCode(), open, android.app.PendingIntent.FLAG_IMMUTABLE or android.app.PendingIntent.FLAG_UPDATE_CURRENT)
            val n = android.app.Notification.Builder(this, "preiswecker").setSmallIcon(R.drawable.ic_search).setContentTitle(I18n.tr(text))
                .setContentText(title).setContentIntent(pi).setAutoCancel(true).build()
            nm.notify(w.optString("id").hashCode(), n)
        } catch (_: Exception) { }
        toast("$text – ${title.take(40)}")
    }

    // ---------- Zeitreise: nach dem Laden einen Stand der Seite aufheben (nur wenn eingeschaltet)
    private fun timeTravelSnap(tab: Tab, url: String) {
        if (tab.isPrivate || !store.data.optBoolean("timeTravel") || !timeTravel.wants(url)) return
        content.postDelayed({
            if (tab.web.url != url || !timeTravel.wants(url)) return@postDelayed
            tab.web.evaluateJavascript("!!document.querySelector('input[type=password]')") { hasPw ->
                if (hasPw == "true") return@evaluateJavascript
                val f = timeTravel.newFile()
                tab.web.saveWebArchive(f.path, false) { path -> if (path != null) timeTravel.add(url, tab.title, java.io.File(path)) }
            }
        }, 4000)
    }

    private fun showShield() {
        val t = active ?: return
        val host = hostOf(displayUrl(t.url))
        val allowed = host != null && blocker.allow.contains(host)
        val text = when {
            !blocker.enabled -> "Der Werbeblocker ist ausgeschaltet."
            host == null -> "Auf dieser Seite gibt es nichts zu blockieren."
            allowed -> "Auf $host ist der Werbeblocker pausiert."
            t.blocked == 0 -> "Auf $host wurde noch nichts blockiert."
            else -> "${t.blocked} Werbe- und Tracker-Anfragen auf $host blockiert."
        }
        val b = AlertDialog.Builder(this).setTitle("Werbeblocker").setMessage(text)
            .setNegativeButton("Schließen", null)
        if (!blocker.enabled) {
            b.setPositiveButton("Einschalten") { _, _ -> store.setPrefs(JSONObject().put("adblock", true)); blocker.syncPrefs(); t.web.reload() }
        } else if (host != null) {
            b.setPositiveButton(if (allowed) "Hier wieder blockieren" else "Auf dieser Seite pausieren") { _, _ ->
                val set = blocker.allow.toMutableSet()
                if (allowed) set.remove(host) else set.add(host)
                store.setPrefs(JSONObject().put("adblockAllow", JSONArray(set.toList())))
                blocker.syncPrefs()
                t.web.reload()
            }
        }
        // Ausnahme für Cookie-Banner auf dieser Seite
        if (host != null && store.prefs().optBoolean("cookieReject", true)) {
            val ckAllowed = host in cookieAllowList()
            b.setNeutralButton("Cookie-Banner …") { _, _ ->
                val labels = mutableListOf<String>()
                if (!ckAllowed && !t.isPrivate) labels.add(I18n.t(if (host.removePrefix("www.") in cookieHard()) "Gemeldet – wird beim nächsten Update nachgebessert" else "Banner nicht weggegangen? Seite melden"))
                labels.add(I18n.t(if (ckAllowed) "Cookie-Banner wieder ablehnen" else "Cookie-Banner hier zeigen"))
                I18n.dialog(AlertDialog.Builder(this).setTitle("Cookie-Banner").setItems(labels.toTypedArray()) { _, i ->
                    if (labels.size == 2 && i == 0) { if (host.removePrefix("www.") !in cookieHard()) cookieReport(t); return@setItems }
                    val set = cookieAllowList().toMutableSet()
                    if (ckAllowed) set.remove(host) else set.add(host)
                    store.setPrefs(JSONObject().put("cookieAllow", JSONArray(set.toList())))
                    t.web.reload()
                }.setNegativeButton("Abbrechen", null).show())
            }
        }
        I18n.dialog(b.show())
    }

    /** Menü (drei Striche): geordnet in Gruppen wie am PC, als Glas-Blatt von unten */
    private fun showMenu(@Suppress("UNUSED_PARAMETER") anchor: View) {
        val t = active
        val page = t != null && realUrl(t).isNotEmpty()
        val priv = t?.isPrivate == true
        val dlg = Dialog(this)
        val sections = mutableListOf<Pair<String, List<Pair<String, () -> Unit>>>>()
        sections.add("Neu" to listOf(
            "Neuer Tab" to { newTab(NEWTAB); address.requestFocus(); Unit },
            "Neuer privater Tab" to { newTab(NEWTAB, isPrivate = true); Unit }) +
            (if (profilesSupported) listOf("Neuer Konto-Tab …" to { chooseAccount(null) }) else emptyList()))
        if (page && t != null) {
            val items = mutableListOf<Pair<String, () -> Unit>>(
                "Auf der Seite suchen" to { openFind() },
                "Vorlesen" to { readAloud(t) },
                "Seite übersetzen" to { translate(t) },
                "Teilen …" to {
                    startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain")
                        .putExtra(Intent.EXTRA_SUBJECT, t.title).putExtra(Intent.EXTRA_TEXT, realUrl(t)), "Teilen"))
                })
            if (!priv) {
                items.add("An Gerät senden …" to { sendToDevice(t) })
                items.add("Zur Leseliste" to { addToReadlist(t) })
                items.add("Notiz zur Seite …" to { editNote(t) })
                if (profilesSupported) items.add("In Konto-Tab öffnen …" to { chooseAccount(realUrl(t)) })
                items.add("Video schweben lassen" to { startPip(t) })
                LiveWatch.channelFromUrl(realUrl(t))?.let { ch -> items.add((if (live.has(ch.optString("key"))) "Live-Benachrichtigung aus" else "Bei Live benachrichtigen") to { toggleLive(t) }) }
                items.add("Ansicht, Video und Ton …" to { showViewSheet(t) })
                items.add("Bildschirmfoto …" to { takeShot(t) })
                items.add((if (party != null) "Gemeinsam schauen – im Raum" else "Gemeinsam schauen …") to { showParty(t) })
                items.add((if (watches.has(realUrl(t))) "Preiswecker öffnen" else "Preis beobachten") to { if (watches.has(realUrl(t))) openManage("watches") else watchPage(t) })
            }
            if (!priv) items.add("Als App auf den Startbildschirm" to { pinWebApp(t) })
            items.add("Zur Startseite hinzufügen" to {
                val u = realUrl(t)
                store.saveShortcut(null, t.title.take(40).ifBlank { hostOf(u) ?: u }, u)
                toast("Zur Startseite hinzugefügt")
            })
            items.add((if (t.desktop) "Desktop-Version aus" else "Desktop-Version") to { toggleDesktop(t) })
            if (t.web.settings.blockNetworkImage) items.add(0, "Bilder auf dieser Seite laden" to { loadImagesHere(t) })
            sections.add("Diese Seite" to items)
        }
        sections.add("Bibliothek" to listOf(
            "Lesezeichen" to { openManage("bookmarks") },
            "Verlauf" to { openManage("history") },
            "Downloads" to { openManage("downloads") },
            "Leseliste und Notizen" to { openManage("readlist") },
            "Passwörter" to { openManage("passwords") },
            "Preiswecker" to { openManage("watches") },
            "Zeitreise" to { openManage("timetravel") }))
        sections.add("Werkzeuge" to listOf(
            "KI fragen" to { showKi() },
            "Wegwerf-E-Mail" to { openManage("tempmail") },
            "Fokus-Modus" to { openManage("focus") },
            "Bildschirmzeit" to { openManage("screentime") },
            "Eigene Skripte" to { openManage("scripts") }))

        val wrap = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundResource(R.drawable.sheet_bg)
            setPadding(dp(14), dp(10), dp(14), dp(14))
        }
        wrap.addView(View(this).apply { setBackgroundResource(R.drawable.badge_bg); alpha = 0.35f },
            LinearLayout.LayoutParams(dp(40), dp(5)).apply { gravity = Gravity.CENTER_HORIZONTAL; bottomMargin = dp(10) })
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        for ((title, items) in sections) {
            list.addView(TextView(this).apply {
                text = title
                setTextColor(getColor(R.color.usuzumi)); textSize = 13f; typeface = Typeface.DEFAULT
                setPadding(dp(8), dp(12), 0, dp(6))
            })
            val card = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setBackgroundResource(R.drawable.glass_card) }
            items.forEachIndexed { k, (label, action) ->
                if (k > 0) card.addView(View(this).apply { setBackgroundColor(0x14EEE7E2) }, LinearLayout.LayoutParams(-1, 1).apply { marginStart = dp(14); marginEnd = dp(14) })
                card.addView(TextView(this).apply {
                    text = label
                    setTextColor(getColor(R.color.washi)); textSize = 15.5f
                    gravity = Gravity.CENTER_VERTICAL
                    setPadding(dp(16), 0, dp(16), 0)
                    setBackgroundResource(R.drawable.ripple)
                    setOnClickListener { dlg.dismiss(); action() }
                }, LinearLayout.LayoutParams(-1, dp(48)))
            }
            list.addView(card, LinearLayout.LayoutParams(-1, -2))
        }
        val settings = Button(this).apply {
            text = "Einstellungen und Synchronisation"
            isAllCaps = false
            setTextColor(getColor(R.color.fukai))
            setBackgroundResource(R.drawable.glass_button_primary)
            stateListAnimator = null
            setOnClickListener { dlg.dismiss(); openManage("settings") }
        }
        list.addView(settings, LinearLayout.LayoutParams(-1, dp(48)).apply { topMargin = dp(16) })
        wrap.addView(ScrollView(this).apply { addView(list) }, LinearLayout.LayoutParams(-1, 0, 1f))
        dlg.setContentView(wrap)
        dlg.window?.apply {
            setBackgroundDrawable(ColorDrawable(Color.TRANSPARENT))
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, (resources.displayMetrics.heightPixels * 0.78).toInt())
            setGravity(Gravity.BOTTOM)
            setWindowAnimations(R.style.SheetAnim)
            setDimAmount(0.45f)
        }
        I18n.dialog(dlg.apply { show() })
    }

    /** Merkt sich die aktuelle Seite (für „Skript für diese Seite“) und öffnet die Verwaltung */
    private var lastHost: String? = null
    private var lastPageUrl: String? = null
    private fun openManage(section: String) {
        val t = active ?: return
        lastHost = hostOf(realUrl(t))
        lastPageUrl = realUrl(t)
        t.web.loadUrl("$MANAGE#$section")
    }

    // ---------- Updates der Sakura-App
    private fun offerUpdate(r: UpdateCheck.Release) {
        AlertDialog.Builder(this)
            .setTitle("Sakura ${r.version} ist da")
            .setMessage("Die neue Version wird heruntergeladen. Tipp danach auf die Download-Benachrichtigung, um sie zu installieren – deine Tabs, Lesezeichen und Einstellungen bleiben erhalten.\n\nBeim ersten Mal fragt Android, ob Sakura Apps installieren darf.")
            .setPositiveButton("Herunterladen") { _, _ -> download(r.apkUrl, WebSettings.getDefaultUserAgent(this), "attachment; filename=\"Sakura-${r.version}.apk\"", "application/vnd.android.package-archive") }
            .setNegativeButton("Später", null)
            .setNeutralButton("Diese Version überspringen") { _, _ -> updates.skip(r.version) }
            .show().also { I18n.dialog(it) }
    }

    private fun toggleDesktop(t: Tab) {
        t.desktop = !t.desktop
        val s = t.web.settings
        s.userAgentString = if (t.desktop)
            s.userAgentString.replace(Regex("\\(Linux; Android[^)]*\\)"), "(X11; Linux x86_64)").replace(" Mobile", "")
        else null
        if (!t.desktop) s.userAgentString = s.userAgentString.replace("; wv)", ")").replace(Regex("Version/\\d+\\.\\d+ "), "")
        s.loadWithOverviewMode = true
        t.web.reload()
    }

    // ================================================================ Tab-Gruppen
    /** Hält die Tabs einer Gruppe zusammen und entfernt leere Gruppen */
    private fun normalizeGroups() {
        val out = mutableListOf<Tab>()
        val seen = mutableSetOf<String>()
        for (t in tabs) {
            val g = t.group?.takeIf { groups.containsKey(it) }
            t.group = g
            if (g == null) { out.add(t); continue }
            if (!seen.add(g)) continue
            out.addAll(tabs.filter { it.group == g })
        }
        tabs.clear(); tabs.addAll(out)
        groups.keys.retainAll(seen)
    }

    private fun newGroup(t: Tab, name: String) {
        val used = groups.values.map { it.color }
        val color = groupColors.keys.firstOrNull { it !in used } ?: groupColors.keys.elementAt(groups.size % groupColors.size)
        val g = TabGroup("g" + (++groupCounter), name.trim().take(40), color)
        groups[g.id] = g
        t.group = g.id
        normalizeGroups()
    }

    private fun addToGroup(t: Tab, id: String) {
        tabs.remove(t)
        val last = tabs.indexOfLast { it.group == id }
        t.group = id
        tabs.add(if (last < 0) tabs.size else last + 1, t)
        normalizeGroups()
    }

    private fun removeFromGroup(t: Tab) {
        val id = t.group ?: return
        tabs.remove(t)
        val last = tabs.indexOfLast { it.group == id }
        t.group = null
        tabs.add(if (last < 0) tabs.size else last + 1, t)
        normalizeGroups()
    }

    private fun askText(title: String, initial: String, ok: (String) -> Unit) {
        val input = EditText(this).apply {
            setText(initial); setSelection(initial.length); setSingleLine()
            hint = "Name der Gruppe"
            setTextColor(getColor(R.color.washi)); setHintTextColor(getColor(R.color.usuzumi))
        }
        val box = FrameLayout(this).apply { setPadding(dp(20), dp(8), dp(20), 0); addView(input) }
        AlertDialog.Builder(this).setTitle(title).setView(box)
            .setNegativeButton("Abbrechen", null)
            .setPositiveButton("OK") { _, _ -> ok(input.text.toString()) }
            .show().also { I18n.dialog(it) }
        input.requestFocus()
    }

    /** Langes Drücken auf einen Tab */
    private fun tabGroupMenu(t: Tab, refresh: () -> Unit) {
        val others = groups.values.filter { it.id != t.group && tabs.any { x -> x.group == it.id && x.isPrivate == t.isPrivate } }
        val labels = mutableListOf("Zu neuer Gruppe hinzufügen …")
        others.forEach { labels.add(I18n.t("Zu „{0}“ hinzufügen", it.name.ifEmpty { I18n.t("Unbenannte Gruppe") })) }
        if (t.group != null) labels.add("Aus Gruppe entfernen")
        AlertDialog.Builder(this).setTitle(t.title.take(60))
            .setItems(labels.toTypedArray()) { _, i ->
                when {
                    i == 0 -> askText("Neue Gruppe", "") { name -> newGroup(t, name); saveTabs(); refresh() }
                    i <= others.size -> { addToGroup(t, others[i - 1].id); saveTabs(); refresh() }
                    else -> { removeFromGroup(t); saveTabs(); refresh() }
                }
            }.show().also { I18n.dialog(it) }
    }

    /** Langes Drücken auf eine Gruppen-Überschrift */
    private fun groupMenu(g: TabGroup, refresh: () -> Unit, dismiss: () -> Unit) {
        AlertDialog.Builder(this).setTitle(g.name.ifEmpty { "Gruppe" })
            .setItems(arrayOf("Umbenennen …", "Farbe ändern …", "Neuer Tab in dieser Gruppe", "Gruppierung aufheben", "Gruppe schließen")) { _, i ->
                when (i) {
                    0 -> askText("Gruppe umbenennen", g.name) { g.name = it.trim().take(40); saveTabs(); refresh() }
                    1 -> {
                        val keys = groupColors.keys.toList()
                        AlertDialog.Builder(this).setTitle("Farbe")
                            .setSingleChoiceItems(keys.map { groupColors.getValue(it).first }.toTypedArray(), keys.indexOf(g.color)) { d, k ->
                                g.color = keys[k]; saveTabs(); refresh(); d.dismiss()
                            }.show().also { I18n.dialog(it) }
                    }
                    2 -> {
                        val members = tabs.filter { it.group == g.id }
                        val last = members.lastOrNull()
                        val t = newTab(NEWTAB, isPrivate = last?.isPrivate == true, opener = last)
                        t.group = g.id; normalizeGroups(); saveTabs(); dismiss()
                    }
                    3 -> { tabs.filter { it.group == g.id }.forEach { it.group = null }; groups.remove(g.id); saveTabs(); refresh() }
                    4 -> {
                        tabs.filter { it.group == g.id }.toList().forEach { closeTab(it) }
                        saveTabs(); if (tabs.isEmpty()) dismiss() else refresh()
                    }
                }
            }.show().also { I18n.dialog(it) }
    }

    /** Tab-Übersicht als dunkles Blatt von unten */
    /** Vorschaubild des sichtbaren Seitenbereichs (oberer Teil, verkleinert) für die Tab-Übersicht */
    private fun captureThumb(t: Tab) {
        val w = t.web
        if (w.width <= 0 || w.height <= 0 || w.parent == null) return
        try {
            val scale = 0.4f
            val h = minOf(w.height, (w.width * 1.2f).toInt())
            val bmp = Bitmap.createBitmap(maxOf(1, (w.width * scale).toInt()), maxOf(1, (h * scale).toInt()), Bitmap.Config.RGB_565)
            val c = android.graphics.Canvas(bmp)
            c.scale(scale, scale)
            c.translate(-w.scrollX.toFloat(), -w.scrollY.toFloat())
            w.draw(c)
            t.thumb = bmp
        } catch (_: Throwable) { }
    }

    /** Tab-Übersicht als Raster mit Vorschaubildern (wie bei Chrome/Brave am Handy) */
    private fun showTabs() {
        active?.let { captureThumb(it) }
        val dlg = Dialog(this, android.R.style.Theme_DeviceDefault_NoActionBar)
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(yoru)
            setPadding(dp(12), dp(10), dp(12), dp(12))
            fitsSystemWindows = true
        }
        // Kopf: Anzahl, Suche, Schließen
        val top = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL }
        val head = TextView(this).apply {
            text = I18n.t("Tabs") + " · " + tabs.size
            tag = I18n.RAW
            contentDescription = "Tabs. Lange auf einen Tab drücken, um ihn zu gruppieren"
            textSize = 20f
            typeface = Typeface.DEFAULT_BOLD
            setTextColor(getColor(R.color.washi))
            setPadding(dp(6), 0, 0, 0)
        }
        top.addView(head, LinearLayout.LayoutParams(0, -2, 1f))
        top.addView(ImageButton(this).apply {
            setImageResource(R.drawable.ic_close); setBackgroundResource(R.drawable.ripple)
            contentDescription = "Schließen"
            setOnClickListener { dlg.dismiss() }
        }, LinearLayout.LayoutParams(dp(44), dp(44)))
        root.addView(top, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(6) })
        var query = ""
        val search = EditText(this).apply {
            hint = "Tabs durchsuchen"
            setSingleLine(); textSize = 15f
            setTextColor(getColor(R.color.washi)); setHintTextColor(getColor(R.color.usuzumi))
            setBackgroundResource(R.drawable.glass_card)
            setPadding(dp(14), dp(10), dp(14), dp(10))
        }
        if (tabs.size > 3) root.addView(search, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = dp(8) })
        val list = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        val scroll = ScrollView(this).apply { addView(list); isVerticalScrollBarEnabled = false }
        root.addView(scroll, LinearLayout.LayoutParams(-1, 0, 1f))

        // Tab-Garten: lange nicht genutzte Tabs verblassen (12 Std. / 2 Tage / 5 Tage)
        val garden = store.prefs().optBoolean("tabGarden", true)
        fun wilt(t: Tab): Int {
            if (!garden || t === active || t.isPrivate) return 0
            val h = (System.currentTimeMillis() - t.lastActive) / 3_600_000.0
            return if (h >= 120) 3 else if (h >= 48) 2 else if (h >= 12) 1 else 0
        }
        val gap = dp(10)
        val cardW = (resources.displayMetrics.widthPixels - dp(24) - gap) / 2
        val thumbH = (cardW * 1.15f).toInt()
        var activeCard: View? = null

        fun card(t: Tab, groupColor: Int?, refill: () -> Unit): View {
            val isActive = t === active
            val c = LinearLayout(this).apply {
                orientation = LinearLayout.VERTICAL
                background = android.graphics.drawable.GradientDrawable().apply {
                    cornerRadius = dp(18).toFloat()
                    setColor(getColor(R.color.kasumi))
                    val stroke = when { isActive -> getColor(R.color.sakura); t.isPrivate -> getColor(R.color.beni); groupColor != null -> groupColor; else -> 0 }
                    if (stroke != 0) setStroke(dp(if (isActive) 3 else 2), stroke)
                }
                clipToOutline = true
                alpha = when (wilt(t)) { 1 -> 0.85f; 2 -> 0.6f; 3 -> 0.42f; else -> 1f }
                contentDescription = (if (isActive) I18n.t("Aktiver Tab") + ": " else "") + t.title
            }
            // Kopfzeile: Symbol, Titel, Schließen
            val bar = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL; setPadding(dp(10), dp(4), 0, dp(2)) }
            val fav = t.web.favicon?.takeIf { it.width >= 8 && displayUrl(t.url).isNotEmpty() }
            if (fav != null) bar.addView(ImageView(this).apply { setImageBitmap(fav) }, LinearLayout.LayoutParams(dp(18), dp(18)).apply { marginEnd = dp(8) })
            else bar.addView(TextView(this).apply {
                text = if (displayUrl(t.url).isEmpty()) "桜" else (t.title.trim().firstOrNull()?.uppercase() ?: "?")
                gravity = Gravity.CENTER; textSize = 11f
                setTextColor(if (t.isPrivate) Color.WHITE else getColor(R.color.sakura))
                background = android.graphics.drawable.GradientDrawable().apply { cornerRadius = dp(6).toFloat(); setColor(if (t.isPrivate) getColor(R.color.beni) else 0x29F2B3C5) }
            }, LinearLayout.LayoutParams(dp(20), dp(20)).apply { marginEnd = dp(8) })
            bar.addView(TextView(this).apply {
                text = if (displayUrl(t.url).isEmpty()) I18n.t("Neuer Tab") else t.title
                tag = I18n.RAW
                setTextColor(getColor(R.color.washi)); textSize = 13.5f; maxLines = 1
                ellipsize = android.text.TextUtils.TruncateAt.END
            }, LinearLayout.LayoutParams(0, -2, 1f))
            bar.addView(ImageButton(this).apply {
                setImageResource(R.drawable.ic_close); setBackgroundResource(R.drawable.ripple)
                scaleX = 0.85f; scaleY = 0.85f
                contentDescription = "Tab schließen"
                setOnClickListener { closeTab(t); if (tabs.isEmpty()) dlg.dismiss() else { head.text = I18n.t("Tabs") + " · " + tabs.size; refill() } }
            }, LinearLayout.LayoutParams(dp(40), dp(40)))
            c.addView(bar, LinearLayout.LayoutParams(-1, -2))
            // Vorschau: Bild der Seite oder Platzhalter mit Anfangsbuchstabe und Adresse
            val shot = t.thumb
            if (shot != null) {
                c.addView(ImageView(this).apply {
                    setImageBitmap(shot); scaleType = ImageView.ScaleType.CENTER_CROP
                    background = android.graphics.drawable.GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(Color.WHITE) }
                    clipToOutline = true
                }, LinearLayout.LayoutParams(-1, thumbH).apply { setMargins(dp(6), 0, dp(6), dp(6)) })
            } else {
                val ph = LinearLayout(this).apply {
                    orientation = LinearLayout.VERTICAL; gravity = Gravity.CENTER
                    background = android.graphics.drawable.GradientDrawable().apply { cornerRadius = dp(12).toFloat(); setColor(yoru) }
                }
                ph.addView(TextView(this).apply {
                    text = if (displayUrl(t.url).isEmpty()) "桜" else (t.title.trim().firstOrNull()?.uppercase() ?: "?")
                    gravity = Gravity.CENTER; textSize = 30f
                    setTextColor(if (t.isPrivate) getColor(R.color.beni) else getColor(R.color.sakura))
                })
                ph.addView(TextView(this).apply {
                    text = (if (t.isPrivate) I18n.t("Privat") + " – " else if (t.account > 0) accountName(t.account) + " – " else "") + (hostOf(displayUrl(t.url)) ?: I18n.t("Startseite"))
                    tag = I18n.RAW
                    gravity = Gravity.CENTER; textSize = 12f; maxLines = 2
                    setTextColor(getColor(R.color.usuzumi)); setPadding(dp(8), dp(6), dp(8), 0)
                })
                c.addView(ph, LinearLayout.LayoutParams(-1, thumbH).apply { setMargins(dp(6), 0, dp(6), dp(6)) })
            }
            c.setOnClickListener { activate(t); dlg.dismiss() }
            c.setOnLongClickListener { tabGroupMenu(t, refill); true }
            if (isActive) activeCard = c
            return c
        }

        lateinit var fill: () -> Unit
        fill = {
            list.removeAllViews()
            activeCard = null
            val q = query.trim().lowercase()
            var row: LinearLayout? = null
            fun place(v: View) {
                val r = row
                if (r == null || r.childCount >= 2) {
                    val nr = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
                    list.addView(nr, LinearLayout.LayoutParams(-1, -2).apply { bottomMargin = gap })
                    nr.addView(v, LinearLayout.LayoutParams(cardW, -2).apply { marginEnd = gap })
                    row = nr
                } else r.addView(v, LinearLayout.LayoutParams(cardW, -2))
            }
            var prev: String? = null
            for (t in tabs) {
                if (q.isNotEmpty() && !t.title.lowercase().contains(q) && !displayUrl(t.url).lowercase().contains(q)) continue
                val g = t.group?.let { groups[it] }.takeIf { q.isEmpty() }
                if (g?.id != prev) {
                    row = null // neue Gruppe beginnt in einer neuen Zeile
                    if (g != null) {
                        val color = groupColors[g.color]?.second ?: getColor(R.color.sakura)
                        val count = tabs.count { it.group == g.id }
                        val header = LinearLayout(this).apply {
                            orientation = LinearLayout.HORIZONTAL; gravity = Gravity.CENTER_VERTICAL
                            setPadding(dp(6), dp(6), dp(6), dp(8))
                            contentDescription = "Gruppe " + g.name + ", " + count + " Tabs, " + (if (g.collapsed) "eingeklappt" else "aufgeklappt")
                        }
                        header.addView(View(this).apply { background = android.graphics.drawable.GradientDrawable().apply { shape = android.graphics.drawable.GradientDrawable.OVAL; setColor(color) } }, LinearLayout.LayoutParams(dp(12), dp(12)).apply { marginEnd = dp(10) })
                        header.addView(TextView(this).apply { text = g.name.ifEmpty { "Unbenannte Gruppe" }; setTextColor(color); textSize = 15f }, LinearLayout.LayoutParams(0, -2, 1f))
                        header.addView(TextView(this).apply { text = (if (g.collapsed) "▸ " else "▾ ") + count; setTextColor(getColor(R.color.usuzumi)); textSize = 13f })
                        header.setOnClickListener { g.collapsed = !g.collapsed; saveTabs(); fill() }
                        header.setOnLongClickListener { groupMenu(g, fill) { dlg.dismiss() }; true }
                        list.addView(header, LinearLayout.LayoutParams(-1, -2))
                    }
                }
                prev = g?.id
                if (g != null && g.collapsed) continue
                place(card(t, g?.let { groupColors[it.color]?.second }, fill))
            }
        }
        search.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(e: android.text.Editable?) { query = e?.toString() ?: ""; fill() }
            override fun beforeTextChanged(a: CharSequence?, b: Int, c: Int, d: Int) {}
            override fun onTextChanged(a: CharSequence?, b: Int, c: Int, d: Int) {}
        })
        fill()
        // Zum aktiven Tab scrollen
        scroll.post { activeCard?.let { v -> val r = v.parent as? View; scroll.scrollTo(0, maxOf(0, (r?.top ?: 0) - dp(40))) } }

        val faded = tabs.filter { wilt(it) >= 2 }
        if (faded.isNotEmpty()) {
            root.addView(Button(this).apply {
                text = if (faded.size == 1) I18n.t("1 verblühten Tab aufräumen") else I18n.t("{0} verblühte Tabs aufräumen", faded.size)
                isAllCaps = false
                setTextColor(getColor(R.color.sakura)); setBackgroundResource(R.drawable.glass_card); stateListAnimator = null
                setOnClickListener { faded.forEach { closeTab(it) }; toast(if (faded.size == 1) "1 Tab aufgeräumt" else I18n.t("{0} Tabs aufgeräumt", faded.size)); dlg.dismiss() }
            }, LinearLayout.LayoutParams(-1, dp(42)).apply { topMargin = dp(8) })
        }
        val buttons = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL; setPadding(0, dp(10), 0, 0) }
        fun button(label: String, primary: Boolean, onClick: () -> Unit) = Button(this).apply {
            text = label
            isAllCaps = false
            setTextColor(if (primary) getColor(R.color.fukai) else getColor(R.color.washi))
            setBackgroundResource(if (primary) R.drawable.glass_button_primary else R.drawable.glass_button)
            stateListAnimator = null
            setOnClickListener { onClick(); dlg.dismiss() }
        }
        buttons.addView(button("Privater Tab", false) { newTab(NEWTAB, isPrivate = true) }, LinearLayout.LayoutParams(0, dp(46), 1f).apply { marginEnd = dp(8) })
        buttons.addView(button("Neuer Tab", true) { newTab(NEWTAB) }, LinearLayout.LayoutParams(0, dp(46), 1f))
        root.addView(buttons)

        dlg.setContentView(root)
        dlg.window?.apply {
            setBackgroundDrawable(ColorDrawable(yoru))
            setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            setWindowAnimations(R.style.SheetAnim)
            statusBarColor = yoru
            navigationBarColor = yoru
        }
        I18n.dialog(dlg.apply { show() })
    }
}
