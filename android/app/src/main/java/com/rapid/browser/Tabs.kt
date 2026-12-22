package com.rapid.browser

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject
import org.mozilla.geckoview.AllowOrDeny
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoSession.PermissionDelegate.ContentPermission
import org.mozilla.geckoview.GeckoSessionSettings
import org.mozilla.geckoview.MediaSession
import org.mozilla.geckoview.SlowScriptResponse
import org.mozilla.geckoview.WebExtension
import org.mozilla.geckoview.WebRequestError
import org.mozilla.geckoview.WebResponse
import java.io.File

class Tab(val isPrivate: Boolean, val profile: String = Prefs.profile) {
    val id = ++count
    /** Empty while the new tab page is shown. */
    var url by mutableStateOf("")
    var title by mutableStateOf("")
    var progress by mutableFloatStateOf(1f)
    var canBack by mutableStateOf(false)
    var canForward by mutableStateOf(false)
    var secure by mutableStateOf(false)
    var issuer by mutableStateOf("")
    /** The address that was stopped because it is an adult site. */
    var blocked by mutableStateOf("")
    var error by mutableStateOf("")
    var login by mutableStateOf<Passwords.Bar?>(null)
    var hasVideo by mutableStateOf(false)
    var language by mutableStateOf("")
    var translated by mutableStateOf(false)
    var desktop by mutableStateOf(false)
    var playing by mutableStateOf(false)
    var fullscreen by mutableStateOf(false)
    var thumb by mutableStateOf<Bitmap?>(null)
    var session by mutableStateOf<GeckoSession?>(null)
    var media: MediaSession? = null
    var state: String? = null
    var used = System.currentTimeMillis()
    var loginStep = "password"
    var loginUser: Pair<String, String>? = null
    var typed: Passwords.Typed? = null
    private var port: WebExtension.Port? = null
    val host get() = shortHost(url)
    val name get() = title.ifBlank { if (url.isEmpty()) "New tab" else host }

    fun load(to: String) {
        error = ""; blocked = ""
        if (Rules.badUrl(to)) { block(to); return }
        url = to; title = ""; progress = 0.05f
        Engine.whenReady { wake(false).loadUri(to) }
    }
    fun block(address: String) { blocked = address; progress = 1f; hasVideo = false; if (url.isEmpty()) url = address; session?.stop() }
    fun reload() { if (url.isEmpty()) return; if (blocked.isNotEmpty() || error.isNotEmpty() || session == null) load(url) else session?.reload() }
    fun back() {
        when {
            fullscreen -> session?.exitFullScreen()
            blocked.isNotEmpty() || error.isNotEmpty() -> { val stay = session != null && lastGood.isNotEmpty(); blocked = ""; error = ""; if (stay) { url = lastGood } else home() }
            canBack -> session?.goBack()
            else -> home()
        }
    }
    fun home() { sleep(); url = ""; title = ""; state = null; blocked = ""; error = ""; canBack = false; canForward = false; hasVideo = false; login = null; language = ""; lastGood = "" }
    private var lastGood = ""

    /** The running page. A tab that was asleep gets its page back where it was left. */
    fun wake(restore: Boolean = true): GeckoSession {
        session?.takeIf { it.isOpen }?.let { return it }
        val s = GeckoSession(settings())
        wire(s); s.open(Engine.runtime); session = s
        if (restore && url.isNotEmpty() && blocked.isEmpty()) state?.let { GeckoSession.SessionState.fromString(it) }?.let { s.restoreState(it) } ?: s.loadUri(url)
        return s
    }
    fun sleep() { val s = session ?: return; port = null; media = null; playing = false; fullscreen = false; session = null; s.close(); MediaService.refresh() }
    private fun settings() = GeckoSessionSettings.Builder().usePrivateMode(isPrivate).contextId(if (profile == "default" || isPrivate) null else profile)
        .useTrackingProtection(true).suspendMediaWhenInactive(false).allowJavascript(true)
        .userAgentMode(if (desktop) GeckoSessionSettings.USER_AGENT_MODE_DESKTOP else GeckoSessionSettings.USER_AGENT_MODE_MOBILE)
        .viewportMode(if (desktop) GeckoSessionSettings.VIEWPORT_MODE_DESKTOP else GeckoSessionSettings.VIEWPORT_MODE_MOBILE).build()
    fun desktopSite(on: Boolean) {
        desktop = on
        session?.settings?.apply { userAgentMode = if (on) GeckoSessionSettings.USER_AGENT_MODE_DESKTOP else GeckoSessionSettings.USER_AGENT_MODE_MOBILE; viewportMode = if (on) GeckoSessionSettings.VIEWPORT_MODE_DESKTOP else GeckoSessionSettings.VIEWPORT_MODE_MOBILE }
        session?.reload()
    }
    /** For a page opened by another page, the engine opens the session itself. */
    fun unopened(address: String): GeckoSession { url = address; return GeckoSession(settings()).also { wire(it); session = it } }

    /** Speaks to the script Rapid runs in the page. Only the page's top frame listens. */
    fun tell(ch: String, vararg args: Any) { port?.postMessage(JSONObject().put("ch", ch).put("args", JSONArray(args.toList()))) }
    fun wireExtensions() {
        val s = session ?: return
        for (x in Engine.extensions) {
            s.webExtensionController.setActionDelegate(x, object : WebExtension.ActionDelegate {
                override fun onBrowserAction(extension: WebExtension, session: GeckoSession?, action: WebExtension.Action) { if (Tabs.current === this@Tab) Engine.actions[extension.id] = action }
            })
            s.webExtensionController.setTabDelegate(x, object : WebExtension.SessionTabDelegate {
                override fun onCloseTab(source: WebExtension?, session: GeckoSession): GeckoResult<AllowOrDeny> { Tabs.close(this@Tab); return GeckoResult.allow() }
                override fun onUpdateTab(extension: WebExtension, session: GeckoSession, details: WebExtension.UpdateTabDetails): GeckoResult<AllowOrDeny> = GeckoResult.allow()
            })
        }
    }

    private fun fromPage(m: JSONObject, frame: Boolean): Any? {
        val a = m.optJSONArray("args") ?: JSONArray()
        when (m.optString("ch")) {
            "page:adult" -> { block(url); note("Blocked by its words") }
            "page:icon" -> Icons.fetch(host, a.optString(0), isPrivate)
            "page:lang" -> { language = a.optString(0).takeIf { it !in Prefs.translateNever.split(',') }.orEmpty(); translated = false; if (Prefs.translate && language.isNotEmpty()) translate(true) }
            "video:here" -> hasVideo = true
            "video:choose" -> Video.choose(a.optString(0), a.optString(1))
            "media:save" -> if (!isPrivate) Store["media:$host"] = a.optJSONObject(0)?.toString()
            "media:get" -> return if (isPrivate) null else Store["media:$host"]?.let { JSONObject(it) }
            "login:form" -> if (!frame) Passwords.formFound(this, a.optString(0))
            "login:user" -> if (!frame) Passwords.userTyped(this, a.optString(0))
            "login:typed" -> if (!frame) Passwords.typed(this, a.optString(0), a.optString(1))
            "login:gone" -> if (!frame) Passwords.formGone(this)
        }
        return null
    }
    fun translate(on: Boolean) { translated = on; tell("page:translate", on) }

    private fun wire(s: GeckoSession) {
        Engine.own?.let { x ->
            s.webExtensionController.setMessageDelegate(x, object : WebExtension.MessageDelegate {
                override fun onConnect(p: WebExtension.Port) {
                    port = p
                    p.setDelegate(object : WebExtension.PortDelegate {
                        override fun onPortMessage(message: Any, p2: WebExtension.Port) { (message as? JSONObject)?.let { fromPage(it, false) } }
                        override fun onDisconnect(p2: WebExtension.Port) { if (port === p2) port = null }
                    })
                }
                override fun onMessage(nativeApp: String, message: Any, sender: WebExtension.MessageSender): GeckoResult<Any>? = (message as? JSONObject)?.let { fromPage(it, !sender.isTopLevel) }?.let { GeckoResult.fromValue(it) }
            }, "rapid")
        }
        wireExtensions()
        s.navigationDelegate = object : GeckoSession.NavigationDelegate {
            override fun onLocationChange(session: GeckoSession, url: String?, perms: MutableList<ContentPermission>, hasUserGesture: Boolean) {
                if (url == null || url == "about:blank" || blocked.isNotEmpty()) return
                if (Rules.badUrl(url)) { block(url); return }
                val moved = url != this@Tab.url
                this@Tab.url = url; lastGood = url
                if (moved) { hasVideo = false; error = "" }
                if (!isPrivate && url.startsWith("http")) Store.visit(url, "")
                Tabs.save()
            }
            override fun onCanGoBack(session: GeckoSession, canGoBack: Boolean) { canBack = canGoBack }
            override fun onCanGoForward(session: GeckoSession, canGoForward: Boolean) { canForward = canGoForward }
            override fun onLoadRequest(session: GeckoSession, request: GeckoSession.NavigationDelegate.LoadRequest): GeckoResult<AllowOrDeny>? {
                val u = request.uri
                if (Rules.badUrl(u)) { block(u); return GeckoResult.deny() }
                if (Regex("^(https?|data|blob|moz-extension|about):").containsMatchIn(u)) {
                    if (u.startsWith("about:") && u != "about:blank" && u != "about:srcdoc") return GeckoResult.deny()
                    error = ""
                    return GeckoResult.allow()
                }
                if (request.hasUserGesture || request.isDirectNavigation) otherApp(u)
                return GeckoResult.deny()
            }
            override fun onSubframeLoadRequest(session: GeckoSession, request: GeckoSession.NavigationDelegate.LoadRequest): GeckoResult<AllowOrDeny> = if (Rules.badUrl(request.uri)) GeckoResult.deny() else GeckoResult.allow()
            override fun onNewSession(session: GeckoSession, uri: String): GeckoResult<GeckoSession>? = if (Rules.badUrl(uri)) { Ui.say("An adult site was blocked"); null } else Tabs.adopt(uri, isPrivate)?.let { GeckoResult.fromValue(it) }
            override fun onLoadError(session: GeckoSession, uri: String?, e: WebRequestError): GeckoResult<String>? {
                progress = 1f
                if (blocked.isNotEmpty() || uri == null) return null
                if (Tabs.wasBlocked(uri)) { block(uri); return null }
                url = uri; error = Errors.text(e)
                if (e.code == WebRequestError.ERROR_UNKNOWN_HOST) Net.familyBlocks(hostOf(uri)) { if (it && url == uri) block(uri) }
                return null
            }
        }
        s.progressDelegate = object : GeckoSession.ProgressDelegate {
            override fun onPageStart(session: GeckoSession, url: String) { progress = 0.1f; language = ""; translated = false; if (login?.kind != "save") login = null }
            override fun onPageStop(session: GeckoSession, success: Boolean) { progress = 1f }
            override fun onProgressChange(session: GeckoSession, p: Int) { progress = p / 100f }
            override fun onSecurityChange(session: GeckoSession, i: GeckoSession.ProgressDelegate.SecurityInformation) { secure = i.isSecure; issuer = i.certificate?.issuerX500Principal?.name?.let { Regex("O=\"?([^,\"]+)").find(it)?.groupValues?.get(1) }.orEmpty() }
            override fun onSessionStateChange(session: GeckoSession, st: GeckoSession.SessionState) { if (url.isNotEmpty()) { state = st.toString(); Tabs.save() } }
        }
        s.contentDelegate = object : GeckoSession.ContentDelegate {
            override fun onTitleChange(session: GeckoSession, t: String?) { if (blocked.isNotEmpty()) return; title = t.orEmpty(); if (!isPrivate && title.isNotEmpty() && url.startsWith("http")) Store.titled(url, title); Tabs.save() }
            override fun onFullScreen(session: GeckoSession, on: Boolean) { fullscreen = on }
            override fun onCloseRequest(session: GeckoSession) { Tabs.close(this@Tab) }
            override fun onContextMenu(session: GeckoSession, x: Int, y: Int, e: GeckoSession.ContentDelegate.ContextElement) { if (e.linkUri != null || e.srcUri != null) Ui.held = Held(e.linkUri.orEmpty(), e.srcUri.orEmpty(), e.type, e.linkText ?: e.title ?: e.altText ?: "") }
            override fun onExternalResponse(session: GeckoSession, r: WebResponse) = Downloads.fromPage(this@Tab, r)
            // The system stops pages when memory is short. The tab comes back by itself when it is looked at.
            override fun onCrash(session: GeckoSession) = gone()
            override fun onKill(session: GeckoSession) = gone()
            private fun gone() { note("A page stopped"); sleep(); if (Tabs.current === this@Tab && Ui.visible) later(300) { if (session == null) wake() } }
            override fun onSlowScript(session: GeckoSession, script: String): GeckoResult<SlowScriptResponse> = GeckoResult<SlowScriptResponse>().also { r -> Ui.ask(Ask("This page is slow", "A script on ${host} is taking long.", yes = "Stop it", noText = "Wait", no = { r.complete(SlowScriptResponse.CONTINUE) }) { r.complete(SlowScriptResponse.STOP) }) }
        }
        s.permissionDelegate = Permissions(this)
        s.promptDelegate = Prompts(this)
        s.mediaSessionDelegate = object : MediaSession.Delegate {
            override fun onActivated(session: GeckoSession, m: MediaSession) { media = m; MediaService.of(this@Tab) }
            override fun onDeactivated(session: GeckoSession, m: MediaSession) { media = null; playing = false; MediaService.refresh() }
            override fun onMetadata(session: GeckoSession, m: MediaSession, meta: MediaSession.Metadata) = MediaService.about(this@Tab, meta)
            override fun onPlay(session: GeckoSession, m: MediaSession) { media = m; playing = true; MediaService.of(this@Tab) }
            override fun onPause(session: GeckoSession, m: MediaSession) { playing = false; MediaService.refresh() }
            override fun onStop(session: GeckoSession, m: MediaSession) { playing = false; MediaService.refresh() }
            override fun onPositionState(session: GeckoSession, m: MediaSession, p: MediaSession.PositionState) = MediaService.at(this@Tab, p)
            override fun onFullscreen(session: GeckoSession, m: MediaSession, on: Boolean, e: MediaSession.ElementMetadata?) { Ui.videoShape = if (on && e != null && e.width > 0) e.width.toInt() to e.height.toInt() else null }
        }
    }
    private fun otherApp(u: String) {
        val i = runCatching { if (u.startsWith("intent:")) Intent.parseUri(u, Intent.URI_INTENT_SCHEME) else Intent(Intent.ACTION_VIEW, Uri.parse(u)) }.getOrNull() ?: return
        // A page may only open the public door of another app.
        i.addCategory(Intent.CATEGORY_BROWSABLE).setComponent(null).setSelector(null); i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        i.flags = i.flags and (Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION).inv()
        val instead = i.getStringExtra("browser_fallback_url")?.takeIf { it.startsWith("https://") }
        Ui.ask(Ask("Open another app?", "${host} wants to open a link outside Rapid.", yes = "Open", icon = "open", no = { instead?.let { load(it) } }) {
            runCatching { app.startActivity(i) }.onFailure { if (instead != null) load(instead) else Ui.say("No app on this phone can open it") }
        })
    }
    companion object { private var count = 0L }
}

object Errors {
    fun text(e: WebRequestError) = when (e.code) {
        WebRequestError.ERROR_OFFLINE -> "There is no internet connection."
        WebRequestError.ERROR_UNKNOWN_HOST -> "This site could not be found. Check the address and your internet."
        WebRequestError.ERROR_NET_TIMEOUT -> "The site took too long to answer."
        WebRequestError.ERROR_CONNECTION_REFUSED, WebRequestError.ERROR_NET_RESET, WebRequestError.ERROR_NET_INTERRUPT -> "The connection to the site was cut."
        WebRequestError.ERROR_PROXY_CONNECTION_REFUSED, WebRequestError.ERROR_UNKNOWN_PROXY_HOST -> "The VPN is not connected yet. Nothing is sent outside it. Wait, or turn the VPN off."
        WebRequestError.ERROR_SECURITY_SSL, WebRequestError.ERROR_SECURITY_BAD_CERT, WebRequestError.ERROR_BAD_HSTS_CERT -> "This site could not prove who it is, so Rapid did not open it."
        WebRequestError.ERROR_SAFEBROWSING_MALWARE_URI, WebRequestError.ERROR_SAFEBROWSING_UNWANTED_URI, WebRequestError.ERROR_SAFEBROWSING_HARMFUL_URI, WebRequestError.ERROR_SAFEBROWSING_PHISHING_URI, WebRequestError.ERROR_HARMFULADDON_URI -> "This site is on a list of dangerous sites, so Rapid did not open it."
        WebRequestError.ERROR_REDIRECT_LOOP -> "The site keeps sending the browser in circles."
        else -> "This page did not open."
    }
}

object Tabs {
    val all = mutableStateListOf<Tab>()
    var current by mutableStateOf<Tab?>(null); private set
    private val closed = ArrayDeque<Pair<String, String?>>()
    private val stopped = LinkedHashSet<String>()
    private val file get() = File(app.filesDir, "tabs-${Prefs.profile}.json")
    private var saving = false

    fun blockedAddress(u: String) { stopped += u; if (stopped.size > 50) stopped.remove(stopped.first()); all.find { it.url == u }?.block(u) }
    fun wasBlocked(u: String) = u in stopped

    fun open(url: String = "", private: Boolean = false, show: Boolean = true): Tab? {
        val t = Tab(private); add(t, show)
        if (url.isNotEmpty()) t.load(url)
        return t
    }
    /** A page opened by another page. */
    fun adopt(url: String, private: Boolean): GeckoSession? = if (!Engine.ready || Rules.badUrl(url)) null else Tab(private).let { t -> t.unopened(url).also { add(t, true) } }
    private fun add(t: Tab, show: Boolean) { val at = all.indexOf(current); if (at >= 0) all.add(at + 1, t) else all.add(t); if (show) select(t) else save() }
    fun select(t: Tab) {
        val old = current
        if (old !== t) { old?.session?.takeIf { it.isOpen && !old.playing }?.setActive(false); old?.used = System.currentTimeMillis() }
        t.used = System.currentTimeMillis(); current = t
        if (t.url.isNotEmpty() && t.blocked.isEmpty() && t.session == null) Engine.whenReady { if (current === t && t.session == null && t.url.isNotEmpty()) t.wake() }
        sleepExtra(LIVE); save()
    }
    /** Only a few pages stay in memory; the rest are remembered and come back when opened. */
    private val LIVE get() = if (app.getSystemService(android.app.ActivityManager::class.java).memoryClass >= 384) 5 else 3
    fun sleepExtra(keep: Int) { all.filter { it.session != null && it !== current && !it.playing }.sortedByDescending { it.used }.drop(maxOf(0, keep - 1)).forEach { it.sleep() } }

    fun close(t: Tab) {
        val at = all.indexOf(t); if (at < 0) return
        if (!t.isPrivate && t.url.isNotEmpty()) { closed.addLast(t.url to t.state); if (closed.size > 20) closed.removeFirst() }
        all.remove(t); t.sleep()
        if (current === t) { current = null; val near = all.getOrNull(minOf(at, all.size - 1)); if (near != null) select(near) else open() }
        if (all.none { it.isPrivate }) Ui.privateOpen = false
        save()
    }
    fun closeAll(private: Boolean) { val gone = all.filter { it.isPrivate == private }; gone.forEach { it.sleep() }; all.removeAll(gone); if (current in gone) { current = null; all.lastOrNull()?.let(::select) ?: open() }; save() }
    fun reopen() { val (u, s) = closed.removeLastOrNull() ?: return Ui.say("No closed tab"); val t = Tab(false).apply { url = u; state = s }; add(t, true) }

    fun save() {
        if (saving) return
        saving = true
        later(1200) { saving = false; saveNow() }
    }
    fun saveNow() {
        val f = file
        val a = JSONArray(all.filter { !it.isPrivate && it.profile == Prefs.profile }.map { JSONObject().put("url", it.url).put("title", it.title).put("state", it.state).put("now", it === current) })
        background { synchronized(this) { val n = File(f.path + ".new"); n.writeText(a.toString()); n.renameTo(f) } }
    }
    fun restore() {
        if (all.isNotEmpty()) return
        var show: Tab? = null
        if (Prefs.restoreTabs) runCatching { JSONArray(file.readText()) }.getOrNull()?.let { a ->
            for (i in 0 until a.length()) { val j = a.getJSONObject(i); if (Rules.badUrl(j.getString("url"))) continue; val t = Tab(false).apply { url = j.getString("url"); title = j.optString("title"); state = j.optString("state").ifEmpty { null } }; all.add(t); if (j.optBoolean("now")) show = t }
        }
        (show ?: all.lastOrNull())?.let(::select) ?: open()
    }
    fun switchProfile(id: String) {
        if (id == Prefs.profile) return
        saveNow(); all.forEach { it.sleep() }; all.clear(); current = null; closed.clear()
        Engine.forgetProfile(); Vault.lock(); Prefs.profile = id; Store.version++; restore()
    }
}

/** What a site may use. An answer is remembered until it is taken back. */
class Permissions(private val tab: Tab) : GeckoSession.PermissionDelegate {
    private fun decide(host: String, kind: String, answer: (Boolean) -> Unit) {
        val known = if (tab.isPrivate) null else Store.permit(host, kind)
        if (known != null) return answer(known)
        val (icon, words) = KINDS[kind] ?: ("info" to "use $kind")
        Ui.ask(Ask("$host wants to $words", "Your answer is remembered. You can change it later from the site sign in the address bar.", yes = "Allow", noText = "Block", icon = icon, dismiss = { answer(false) }, no = { if (!tab.isPrivate) Store.setPermit(host, kind, false); answer(false) }) { if (!tab.isPrivate) Store.setPermit(host, kind, true); answer(true) })
    }
    override fun onAndroidPermissionsRequest(session: GeckoSession, permissions: Array<out String>?, callback: GeckoSession.PermissionDelegate.Callback) { Ui.system(permissions.orEmpty().toList()) { if (it) callback.grant() else callback.reject() } }
    override fun onContentPermissionRequest(session: GeckoSession, perm: ContentPermission): GeckoResult<Int>? {
        val yes = GeckoResult.fromValue(ContentPermission.VALUE_ALLOW); val no = GeckoResult.fromValue(ContentPermission.VALUE_DENY)
        val kind = when (perm.permission) {
            GeckoSession.PermissionDelegate.PERMISSION_GEOLOCATION -> "location"
            GeckoSession.PermissionDelegate.PERMISSION_DESKTOP_NOTIFICATION -> "notifications"
            GeckoSession.PermissionDelegate.PERMISSION_MEDIA_KEY_SYSTEM_ACCESS -> "protected"
            GeckoSession.PermissionDelegate.PERMISSION_AUTOPLAY_INAUDIBLE, GeckoSession.PermissionDelegate.PERMISSION_PERSISTENT_STORAGE -> return yes
            // Sound starts only after a tap, except on sites opened to play something.
            GeckoSession.PermissionDelegate.PERMISSION_AUTOPLAY_AUDIBLE -> return if (Regex("(^|\\.)(youtube|soundcloud|spotify|vimeo|dailymotion)\\.com$").containsMatchIn(hostOf(perm.uri))) yes else no
            GeckoSession.PermissionDelegate.PERMISSION_STORAGE_ACCESS -> return null
            else -> return no
        }
        val r = GeckoResult<Int>()
        decide(shortHost(perm.uri), kind) { ok ->
            val done = { r.complete(if (ok) ContentPermission.VALUE_ALLOW else ContentPermission.VALUE_DENY) }
            if (ok && kind == "notifications" && android.os.Build.VERSION.SDK_INT >= 33) Ui.system(listOf(Manifest.permission.POST_NOTIFICATIONS)) { done() } else done()
        }
        return r
    }
    override fun onMediaPermissionRequest(session: GeckoSession, uri: String, video: Array<out GeckoSession.PermissionDelegate.MediaSource>?, audio: Array<out GeckoSession.PermissionDelegate.MediaSource>?, callback: GeckoSession.PermissionDelegate.MediaCallback) {
        val h = shortHost(uri); val v = video?.firstOrNull { "front" in it.name.orEmpty().lowercase() } ?: video?.firstOrNull(); val a = audio?.firstOrNull()
        fun mic(cam: Boolean) { if (a == null) return finish(callback, if (cam) v else null, null); decide(h, "microphone") { finish(callback, if (cam) v else null, if (it) a else null) } }
        if (v == null) mic(false) else decide(h, "camera") { mic(it) }
    }
    private fun finish(c: GeckoSession.PermissionDelegate.MediaCallback, v: GeckoSession.PermissionDelegate.MediaSource?, a: GeckoSession.PermissionDelegate.MediaSource?) {
        if (v == null && a == null) return c.reject()
        Ui.system(listOfNotNull(if (v != null) Manifest.permission.CAMERA else null, if (a != null) Manifest.permission.RECORD_AUDIO else null)) { if (it) c.grant(v, a) else c.reject() }
    }
    companion object {
        val KINDS = mapOf("camera" to ("camera" to "use your camera"), "microphone" to ("mic" to "use your microphone"), "location" to ("pin" to "know your location"), "notifications" to ("bell" to "send you notifications"), "protected" to ("media" to "play protected video"))
        fun has(p: String) = app.checkSelfPermission(p) == PackageManager.PERMISSION_GRANTED
        /** Takes an answer back, or changes it. A camera that is running stops at once. */
        fun change(host: String, kind: String, allow: Boolean?) {
            Store.setPermit(host, kind, allow)
            val type = mapOf("location" to GeckoSession.PermissionDelegate.PERMISSION_GEOLOCATION, "notifications" to GeckoSession.PermissionDelegate.PERMISSION_DESKTOP_NOTIFICATION, "protected" to GeckoSession.PermissionDelegate.PERMISSION_MEDIA_KEY_SYSTEM_ACCESS)[kind]
            if (type != null && Engine.started) Engine.runtime.storageController.allPermissions.accept { l -> l.orEmpty().filter { it.permission == type && shortHost(it.uri) == host }.forEach { Engine.runtime.storageController.setPermission(it, when (allow) { null -> ContentPermission.VALUE_PROMPT; true -> ContentPermission.VALUE_ALLOW; else -> ContentPermission.VALUE_DENY }) } }
            if (allow != true) Tabs.all.filter { it.host == host && it.session != null }.forEach { it.session?.reload() }
        }
    }
}

object Icons {
    private val asked = HashSet<String>()
    /** Keeps a site's icon, taken once, for lists that show it later. */
    fun fetch(host: String, url: String, private: Boolean) {
        if (private || host.isEmpty() || !url.startsWith("http") || Store.icons.containsKey(host) || !asked.add(host)) return
        background { picture(url)?.let { Store.saveIcon(host, it) } }
    }
    private fun picture(url: String) = Net.bytes(url, 400_000)?.let { b -> BitmapFactory.decodeByteArray(b, 0, b.size) }
    private val pool = java.util.concurrent.Executors.newFixedThreadPool(4)
    private val looked = HashSet<String>()
    /** Looks up the logo of a saved site that was never opened here, from the site itself, so nobody else learns the list. */
    fun want(host: String) {
        if (!host.contains('.') || Store.icons.containsKey(host) || Rules.badHost(host) || !looked.add(host)) return
        pool.execute { runCatching {
            if (!Store.isSaved(host)) return@runCatching
            for (site in listOf("https://$host/", "https://www.$host/")) {
                picture(site + "favicon.ico")?.let { Store.saveIcon(host, it); return@runCatching }
                val html = Net.text(site) ?: continue
                val links = Regex("<link\\b[^>]*>", RegexOption.IGNORE_CASE).findAll(html).map { it.value }.filter { Regex("rel=[\"']?[^\"'>]*icon", RegexOption.IGNORE_CASE).containsMatchIn(it) && !it.contains(".svg") }
                    .mapNotNull { Regex("href=[\"']?([^\"'\\s>]+)", RegexOption.IGNORE_CASE).find(it)?.groupValues?.get(1) }.take(3)
                for (l in links) picture(java.net.URL(java.net.URL(site), l.replace("&amp;", "&")).toString())?.let { Store.saveIcon(host, it); return@runCatching }
            }
        } }
    }
}
