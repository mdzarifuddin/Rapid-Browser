package com.rapid.browser

import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.ContentBlocking
import org.mozilla.geckoview.GeckoPreferenceController
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoRuntime
import org.mozilla.geckoview.GeckoRuntimeSettings
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.WebExtension
import org.mozilla.geckoview.WebExtensionController

const val AD_BLOCKER = "uBlock0@raymondhill.net"
private const val OWN = "rapid@rapid.browser"
private const val AD_BLOCKER_FILE = "https://addons.mozilla.org/firefox/downloads/latest/ublock-origin/latest.xpi"

/** The browser engine (GeckoView, the one in Firefox) and the parts of Rapid that live inside it. */
object Engine {
    lateinit var runtime: GeckoRuntime; private set
    /** Pages are opened only after the built-in protection answered, so nothing loads unprotected. */
    var ready by mutableStateOf(false); private set
    var failed by mutableStateOf(""); private set
    val started get() = ::runtime.isInitialized
    var own: WebExtension? = null; private set
    val extensions = mutableStateListOf<WebExtension>()
    val actions = androidx.compose.runtime.mutableStateMapOf<String, WebExtension.Action>()
    var model by mutableStateOf(""); private set
    private var port: WebExtension.Port? = null
    private val waiting = ArrayList<() -> Unit>()
    private val answers = HashMap<Int, (JSONObject) -> Unit>()
    private var ids = 0

    fun whenReady(f: () -> Unit) { if (ready) f() else waiting += f }

    fun start(c: Context) {
        val blocking = ContentBlocking.Settings.Builder()
            .antiTracking(ContentBlocking.AntiTracking.AD or ContentBlocking.AntiTracking.ANALYTIC or ContentBlocking.AntiTracking.SOCIAL or ContentBlocking.AntiTracking.CRYPTOMINING or ContentBlocking.AntiTracking.FINGERPRINTING or ContentBlocking.AntiTracking.STP)
            .safeBrowsing(ContentBlocking.SafeBrowsing.DEFAULT)
            .cookieBehavior(ContentBlocking.CookieBehavior.ACCEPT_FIRST_PARTY_AND_ISOLATE_OTHERS)
            .cookieBehaviorPrivateMode(ContentBlocking.CookieBehavior.ACCEPT_FIRST_PARTY_AND_ISOLATE_OTHERS)
            .enhancedTrackingProtectionLevel(ContentBlocking.EtpLevel.STRICT)
            .queryParameterStrippingEnabled(true).cookiePurging(true).build()
        val settings = GeckoRuntimeSettings.Builder()
            .contentBlocking(blocking)
            .globalPrivacyControlEnabled(true)
            // Names are looked up through the family filter, over an encrypted connection.
            .trustedRecursiveResolverMode(GeckoRuntimeSettings.TRR_MODE_FIRST)
            .trustedRecursiveResolverUri("https://family.cloudflare-dns.com/dns-query")
            .extensionsWebAPIEnabled(true)
            .loginAutofillEnabled(false)
            .aboutConfigEnabled(false)
            .forceUserScalableEnabled(true)
            .fontSizeFactor(Prefs.textSize / 100f)
            .automaticFontSizeAdjustment(false)
            .remoteDebuggingEnabled(BuildConfig.DEBUG)
            .consoleOutput(BuildConfig.DEBUG)
            .preferredColorScheme(scheme())
            .build()
        runtime = GeckoRuntime.create(c, settings)
        pref("dom.security.https_first", true)
        // A page may not learn the phone's own network address.
        pref("media.peerconnection.ice.default_address_only", true)
        pref("network.trr.bootstrapAddr", "1.1.1.3")
        val ctl = runtime.webExtensionController
        ctl.setPromptDelegate(ExtensionPrompts)
        ctl.setAddonManagerDelegate(object : WebExtensionController.AddonManagerDelegate {
            override fun onInstalled(extension: WebExtension) = refreshExtensions()
            override fun onUninstalled(extension: WebExtension) = refreshExtensions()
            override fun onEnabled(extension: WebExtension) = refreshExtensions()
            override fun onDisabled(extension: WebExtension) = refreshExtensions()
        })
        ctl.setExtensionProcessDelegate(object : WebExtensionController.ExtensionProcessDelegate { override fun onDisabledProcessSpawning() { ctl.enableExtensionProcessSpawning() } })
        ctl.ensureBuiltIn("resource://android/assets/rapid/", OWN).accept({ x -> if (x != null) attach(x) }, { e -> failed = "The protection inside Rapid did not start. Close and open the app again."; note("Built-in extension", e) })
        runtime.webNotificationDelegate = Notices
        runtime.serviceWorkerDelegate = GeckoRuntime.ServiceWorkerDelegate { url -> Tabs.open(url)?.session.let { GeckoResult.fromValue(it) } }
    }

    private fun attach(x: WebExtension) {
        own = x
        x.setMessageDelegate(object : WebExtension.MessageDelegate {
            override fun onConnect(p: WebExtension.Port) {
                port = p
                p.setDelegate(object : WebExtension.PortDelegate {
                    override fun onPortMessage(message: Any, p2: WebExtension.Port) { (message as? JSONObject)?.let(::fromInside) }
                    override fun onDisconnect(p2: WebExtension.Port) { if (port === p2) port = null }
                })
                configure()
            }
        }, "rapid")
        runtime.webExtensionController.setAllowedInPrivateBrowsing(x, true)
    }
    private fun fromInside(m: JSONObject) {
        when (m.optString("t")) {
            "ready" -> {
                note("Protection ready: ${m.optInt("sites")} sites")
                if (!ready) { ready = true; waiting.toList().forEach { it() }; waiting.clear(); refreshExtensions(); later(1500) { adBlocker() } }
            }
            "model" -> { model = m.optString("engine"); note("Picture model: $model") }
            "note" -> note(m.optString("text").take(300))
            "blocked" -> Tabs.blockedAddress(m.optString("url"))
            "stopped" -> Prefs.stopped += m.optLong("n")
            "safe", "headers" -> answers.remove(m.optInt("id"))?.invoke(m)
        }
    }
    /** Sends the settings that work inside pages. */
    fun configure() {
        val c = JSONObject().put("blur", Prefs.blur).put("level", Prefs.blurLevel).put("strip", Prefs.stripTracking).put("skip", JSONArray(Prefs.skip.split(',').filter { it.isNotEmpty() }))
        port?.postMessage(JSONObject().put("t", "config").put("config", c))
    }
    fun forgetProfile() { port?.postMessage(JSONObject().put("t", "forget")) }
    /** The cookies and browser name that the engine used for an address. */
    fun headersFor(url: String, f: (cookie: String, agent: String, referer: String) -> Unit) {
        val p = port ?: return f("", "", "")
        val id = ++ids; var done = false
        val answer = { m: JSONObject? -> if (!done) { done = true; answers.remove(id); f(m?.optString("cookie").orEmpty(), m?.optString("agent").orEmpty(), m?.optString("referer").orEmpty()) } }
        answers[id] = { answer(it) }
        p.postMessage(JSONObject().put("t", "headers").put("id", id).put("url", url)); later(1500) { answer(null) }
    }

    /** Whether a picture passed the check for naked pictures. No answer counts as no. */
    fun isSafe(url: String, f: (Boolean) -> Unit) {
        val p = port ?: return f(false); val id = ++ids; var done = false
        val answer = { ok: Boolean -> if (!done) { done = true; answers.remove(id); f(ok) } }
        answers[id] = { answer(it.optBoolean("ok")) }
        p.postMessage(JSONObject().put("t", "safe").put("id", id).put("url", url)); later(15_000) { answer(false) }
    }

    fun <T : Any> pref(name: String, value: T) {
        val r = when (value) {
            is Boolean -> GeckoPreferenceController.setGeckoPref(name, value, GeckoPreferenceController.PREF_BRANCH_USER)
            is Int -> GeckoPreferenceController.setGeckoPref(name, value, GeckoPreferenceController.PREF_BRANCH_USER)
            else -> GeckoPreferenceController.setGeckoPref(name, value.toString(), GeckoPreferenceController.PREF_BRANCH_USER)
        }
        r.accept({}, { e -> note("Setting $name was refused", e) })
    }
    private fun scheme() = when (Prefs.theme) { "light" -> GeckoRuntimeSettings.COLOR_SCHEME_LIGHT; "dark" -> GeckoRuntimeSettings.COLOR_SCHEME_DARK; else -> GeckoRuntimeSettings.COLOR_SCHEME_SYSTEM }
    fun applyTheme() { runtime.settings.setPreferredColorScheme(scheme()); runtime.configurationChanged(app.resources.configuration) }

    // ---- Extensions
    fun refreshExtensions() {
        runtime.webExtensionController.list().accept { l ->
            val shown = l.orEmpty().filter { it.id != OWN }
            extensions.clear(); extensions.addAll(shown)
            shown.forEach { x ->
                x.setActionDelegate(object : WebExtension.ActionDelegate {
                    override fun onBrowserAction(extension: WebExtension, session: GeckoSession?, action: WebExtension.Action) { if (session == null || actions[extension.id] == null) actions[extension.id] = action }
                    override fun onOpenPopup(extension: WebExtension, action: WebExtension.Action) = popup(extension)
                    override fun onTogglePopup(extension: WebExtension, action: WebExtension.Action) = popup(extension)
                })
                x.setTabDelegate(object : WebExtension.TabDelegate {
                    override fun onNewTab(source: WebExtension, createDetails: WebExtension.CreateTabDetails): GeckoResult<GeckoSession>? = Tabs.adopt(createDetails.url.orEmpty(), false)?.let { GeckoResult.fromValue(it) }
                    override fun onOpenOptionsPage(source: WebExtension) { source.metaData.optionsPageUrl?.let { Tabs.open(it) } }
                })
            }
            Tabs.all.forEach { it.wireExtensions() }
        }
    }
    private fun popup(x: WebExtension): GeckoResult<GeckoSession> = GeckoSession().let { Ui.showExtension(x, it); GeckoResult.fromValue(it) }

    /** uBlock Origin comes from Mozilla's own store on the first start, and updates itself from there. */
    val hasAdBlocker get() = extensions.any { it.id == AD_BLOCKER && it.metaData.enabled }
    var fetchingAdBlocker by mutableStateOf(false); private set
    fun adBlocker() {
        val ctl = runtime.webExtensionController
        ctl.list().accept { l ->
            val have = l.orEmpty().filter { it.id != OWN }
            // Mozilla checks extensions for safety; newer versions are fetched once a day.
            if (System.currentTimeMillis() - Prefs.sp.getLong("extensionsChecked", 0) > 86_400_000L) { Prefs.sp.edit().putLong("extensionsChecked", System.currentTimeMillis()).apply(); have.forEach { x -> ctl.update(x).accept({}, { e -> note("Extension update", e) }) } }
            if (have.any { it.id == AD_BLOCKER } || fetchingAdBlocker) return@accept
            fetchingAdBlocker = true
            ctl.install(AD_BLOCKER_FILE).accept({ fetchingAdBlocker = false; note("Ad blocker installed"); refreshExtensions() }, { e -> fetchingAdBlocker = false; note("Ad blocker not installed yet", e); later(30_000) { adBlocker() } })
        }
    }
}

private object ExtensionPrompts : WebExtensionController.PromptDelegate {
    private fun words(p: Array<out String>, o: Array<out String>): String {
        val names = mapOf("tabs" to "See your open tabs", "webRequest" to "See what pages load", "webRequestBlocking" to "Stop or change what pages load", "cookies" to "Read cookies", "history" to "Read your history", "bookmarks" to "Read your bookmarks", "downloads" to "Download files", "clipboardRead" to "Read what you copied", "geolocation" to "Know where you are", "proxy" to "Change how you connect", "nativeMessaging" to "Talk to other apps")
        return (p.mapNotNull { names[it] } + if (o.any { "*://" in it || it == "<all_urls>" }) listOf("Read and change the pages you open") else o.take(4).map { "Read and change $it" }).distinct().joinToString("\n") { "• $it" }.ifEmpty { "It needs no special access." }
    }
    override fun onInstallPromptRequest(extension: WebExtension, permissions: Array<out String>, origins: Array<out String>, dataCollectionPermissions: Array<out String>): GeckoResult<WebExtension.PermissionPromptResponse> {
        if (extension.id == AD_BLOCKER) return GeckoResult.fromValue(WebExtension.PermissionPromptResponse(true, true, false))
        val r = GeckoResult<WebExtension.PermissionPromptResponse>()
        Ui.ask(Ask("Add ${extension.metaData.name}?", "It will be able to:\n" + words(permissions, origins), yes = "Add", icon = "puzzle", no = { r.complete(WebExtension.PermissionPromptResponse(false, false, false)) }) { r.complete(WebExtension.PermissionPromptResponse(true, false, false)) })
        return r
    }
    private fun more(x: WebExtension, p: Array<out String>, o: Array<out String>): GeckoResult<AllowOrDeny> {
        if (x.id == AD_BLOCKER) return GeckoResult.allow()
        val r = GeckoResult<AllowOrDeny>()
        Ui.ask(Ask("${x.metaData.name} asks for more", words(p, o), yes = "Allow", icon = "puzzle", no = { r.complete(AllowOrDeny.DENY) }) { r.complete(AllowOrDeny.ALLOW) })
        return r
    }
    override fun onUpdatePrompt(extension: WebExtension, newPermissions: Array<out String>, newOrigins: Array<out String>, newDataCollectionPermissions: Array<out String>) = more(extension, newPermissions, newOrigins)
    override fun onOptionalPrompt(extension: WebExtension, permissions: Array<out String>, origins: Array<out String>, dataCollectionPermissions: Array<out String>) = more(extension, permissions, origins)
}
