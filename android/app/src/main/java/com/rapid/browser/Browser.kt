package com.rapid.browser

import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInParent
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.zIndex
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.text.format.DateFormat
import android.view.ViewGroup
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.systemBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.vector.PathParser
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.mozilla.geckoview.GeckoSession
import org.mozilla.geckoview.GeckoView
import java.util.Date

/** The one view that draws pages. It is handed from tab to tab. */
object Stage { var view: GeckoView? = null
    /** A small picture of the page for the tab list. */
    fun snap() { val t = Tabs.current ?: return; val v = view ?: return; if (t.isPrivate || t.url.isEmpty() || t.blocked.isNotEmpty() || v.session == null || v.width == 0) return
        runCatching { v.capturePixels().accept({ b -> if (b != null && b.width > 0) background { val w = 360; val small = android.graphics.Bitmap.createScaledBitmap(b, w, b.height * w / b.width, true).let { android.graphics.Bitmap.createBitmap(it, 0, 0, w, minOf(it.height, 460)).copy(android.graphics.Bitmap.Config.RGB_565, false) }; b.recycle(); onMain { t.thumb = small } } }, {}) } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable fun Rapid() {
    val t = Tabs.current; val private = t?.isPrivate == true
    Theme(private) {
        val full = (t?.fullscreen == true) || Ui.pip
        LaunchedEffect(full, Ui.videoShape) { if (!Ui.pip) Ui.activity?.full(full) }
        LaunchedEffect(private, Ui.pages.lastOrNull(), Ui.pinAsk) { Ui.activity?.secret(!BuildConfig.DEBUG && (private || Ui.pages.lastOrNull() == "passwords" || Ui.pinAsk != null)) }
        BackHandler { if (t?.url.isNullOrEmpty()) Ui.activity?.moveTaskToBack(true) else t!!.back() }
        Box(Modifier.fillMaxSize().background(if (full) Color.Black else P.ground)) {
            val keys = WindowInsets.isImeVisible
            Column(if (full) Modifier.fillMaxSize() else Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding()) {
                if (!full && t != null) { TopBar(t); if (Prefs.bookmarkBar && !keys) BookmarkBar(t); Strips(t) }
                Box(Modifier.weight(1f).fillMaxWidth()) {
                    if (t != null) Page(t)
                    if (t != null && t.url.isEmpty()) NewTab(t)
                    if (t != null && t.blocked.isNotEmpty()) Stop("shield", "This site is blocked", "Rapid does not open adult sites. There is no setting that changes this.", shortHost(t.blocked), t)
                    else if (t != null && t.error.isNotEmpty()) Stop("warn", "The page did not open", t.error, shortHost(t.url), t, true)
                    if (Engine.failed.isNotEmpty()) Stop("warn", "Rapid could not start fully", Engine.failed, "", null)
                }
                if (!full && t != null && Ui.finding) FindBar(t)
                if (!full && t != null && !keys) BottomBar(t)
            }
            if (Ui.typing && t != null) { BackHandler { Ui.typing = false }; Typing(t) }
            for (p in Ui.pages.toList()) androidx.compose.runtime.key(p) { BackHandler { Ui.pages.remove(p) }; Box(Modifier.fillMaxSize().background(P.ground).clickable(remember { androidx.compose.foundation.interaction.MutableInteractionSource() }, null) {}.systemBarsPadding().imePadding()) { PageOf(p) } }
            Box(Modifier.fillMaxSize().navigationBarsPadding().padding(bottom = if (Ui.pages.isEmpty()) 56.dp else 0.dp), Alignment.BottomCenter) { if (!full) Notice() }
            if (!full) Box(Modifier.fillMaxSize().statusBarsPadding(), Alignment.TopEnd) { UpdateNote() }
        }
        Sheets(t); Questions()
    }
}

@Composable private fun Page(t: Tab) {
    val s = t.session; val ground = P.ground.toArgb()
    AndroidView({ c -> GeckoView(c).apply { layoutParams = ViewGroup.LayoutParams(-1, -1); setAutofillEnabled(false); Stage.view = this } }, Modifier.fillMaxSize(), onRelease = { v -> v.releaseSession(); if (Stage.view === v) Stage.view = null }) { v ->
        if (v.session !== s) { v.releaseSession()?.let { old -> if (Tabs.all.any { it.session === old && it.playing }) old.setActive(true) }; if (s != null) { v.coverUntilFirstPaint(ground); runCatching { v.setSession(s) }.onFailure { note("Page could not be shown", it) }; if (s.isOpen) s.setActive(true) } }
    }
}

// ---- Top
@Composable private fun TopBar(t: Tab) {
    Column {
        Row(Modifier.fillMaxWidth().height(56.dp).padding(start = 10.dp, end = if (Vpn.status == "off" && Downloads.active == 0) 10.dp else 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Row(Modifier.weight(1f).height(44.dp).clip(RoundedCornerShape(14.dp)).background(P.field), verticalAlignment = Alignment.CenterVertically) {
                val trust = remember(t.url) { Rules.trust(t.url) }
                if (t.url.isEmpty()) Box(Modifier.size(44.dp), Alignment.Center) { Ico("search", 19.dp, P.dim) }
                else {
                    val (i, c) = when { t.blocked.isNotEmpty() -> "shield" to P.bad; trust.level == "known" -> "trusted" to P.good; trust.level == "danger" -> "warn" to P.bad; trust.level == "secure" -> "lock" to P.dim; else -> "info" to P.dim }
                    Tap(i, "About this site", size = 19.dp, tint = c) { Ui.sheet = "site" }
                }
                val words = if (t.url.isEmpty()) "Search or type an address" else shownAddress(t)
                Text(words, Modifier.weight(1f).clickable(role = Role.Button) { Ui.typing = true }.padding(vertical = 11.dp), color = if (t.url.isEmpty()) P.dim else P.text, fontSize = 15.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                if (t.isPrivate) Ico("mask", 19.dp, P.accent)
                if (t.hasVideo) Tap("media", "Download the video", size = 21.dp, tint = P.accent) { Video.choose(t.url, "") }
                if (t.url.isNotEmpty()) Tap(if (t.progress < 1f) "close" else "reload", if (t.progress < 1f) "Stop loading" else "Reload", size = 18.dp, tint = P.dim) { if (t.progress < 1f) { t.session?.stop(); t.progress = 1f } else t.reload() }
            }
            if (Vpn.status != "off") Tap("vpn", "VPN, " + if (Vpn.status == "on") "connected to ${Vpn.nameOf(Vpn.country)}" else Vpn.status, tint = when (Vpn.status) { "on" -> P.good; "error" -> P.bad; else -> P.warm }) { Ui.go("vpn") }
            val live = Downloads.active
            if (live > 0) Box(contentAlignment = Alignment.Center) { val l = Downloads.list.filter { it.live && it.size > 0 }; if (l.isNotEmpty()) CircularProgressIndicator({ l.sumOf { it.got }.toFloat() / l.sumOf { it.size } }, Modifier.size(34.dp), P.accent, 2.5.dp, P.line); Tap("download", "Downloads, $live running", size = 18.dp, tint = P.accent) { Ui.go("downloads") } }
        }
        if (t.progress < 1f && t.url.isNotEmpty()) LinearProgressIndicator({ t.progress }, Modifier.fillMaxWidth().height(2.dp), P.accent, Color.Transparent, gapSize = 0.dp, drawStopIndicator = {}) else Spacer(Modifier.height(2.dp))
    }
}
/** The site's name is what matters; a search shows its words. */
private fun shownAddress(t: Tab): String {
    val u = t.blocked.ifEmpty { t.url }
    ENGINES.values.find { u.startsWith(it.search.substringBefore("?")) }?.let { e -> Regex("[?&]q=([^&#]+)").find(u)?.let { return decode(it.groupValues[1]) } }
    return shortHost(u).ifEmpty { u }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable private fun BookmarkBar(t: Tab) {
    val v = Store.version; val l = remember(v, Prefs.profile) { Store.bookmarks() }
    if (l.isEmpty()) return
    Row(Modifier.fillMaxWidth().height(36.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
        // The line is filled with those that fit whole; the rest are under the dots. Hold one and drag it to change the order.
        val spots = remember { HashMap<String, LayoutCoordinates>() }; var held by remember { mutableStateOf("") }; var dx by remember { mutableFloatStateOf(0f) }; val touch = LocalHapticFeedback.current
        androidx.compose.foundation.layout.FlowRow(Modifier.weight(1f), if (l.size > 4) Arrangement.SpaceBetween else Arrangement.Start, maxLines = 1) { l.take(30).forEach { b -> key(b.url) {
            DisposableEffect(Unit) { onDispose { spots.remove(b.url) } }
            Row(Modifier.onGloballyPositioned { spots[b.url] = it }.zIndex(if (held == b.url) 1f else 0f).graphicsLayer { translationX = if (held == b.url) dx else 0f }.widthIn(max = 104.dp).height(34.dp).clip(RoundedCornerShape(8.dp)).background(if (held == b.url) P.field else Color.Transparent)
                .pointerInput(b.url) {
                    detectDragGesturesAfterLongPress({ held = b.url; dx = 0f; touch.performHapticFeedback(HapticFeedbackType.LongPress) }, {
                        fun at(c: LayoutCoordinates) = c.positionInParent().let { it.x + c.size.width / 2 to it.y }
                        val me = spots[b.url]?.let { at(it).first + dx }; val others = spots.filter { it.key != b.url && it.value.isAttached }.mapValues { at(it.value) }.filter { it.value.second < 1f }.toList().sortedBy { it.second.first }
                        held = ""; dx = 0f
                        if (me != null && others.isNotEmpty()) { val next = others.firstOrNull { it.second.first > me }; Store.move("marks", Store.bookmarks().map { it.url }, b.url, (next ?: others.last()).first, next == null) }
                    }, { held = ""; dx = 0f }) { c, d -> c.consume(); dx += d.x }
                }.clickable(role = Role.Button) { if (held.isEmpty()) t.load(b.url) }.padding(horizontal = 7.dp), Arrangement.spacedBy(6.dp), Alignment.CenterVertically) { Mark(shortHost(b.url), 16.dp); Text(b.title, color = P.text, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis) } } } }
        Tap("dots", "More bookmarks", Modifier.width(36.dp), 18.dp, P.dim) { Ui.go("bookmarks") }
    }
}

/** Offers about the page: saved passwords and translation. */
@Composable private fun Strips(t: Tab) {
    t.login?.let { b ->
        Strip("key", when (b.kind) { "save" -> if (b.update) "Update the password for ${b.host}?" else "Save the password for ${b.host}?"; "unlock" -> "Rapid can sign you in to ${b.host}"; else -> "Choose an account" }, { if (b.kind == "save") Passwords.answer(t, "no") else t.login = null }) {
            when (b.kind) {
                "save" -> { Solid(if (b.update) "Update" else "Save") { Passwords.answer(t, "save") }; Solid("Never", quiet = true) { Passwords.answer(t, "never") } }
                "unlock" -> Solid("Unlock") { Ui.pin("Unlock saved passwords") { Vault.opened(); t.login = null } }
                else -> b.users.take(3).forEach { u -> Solid(u.take(18).ifEmpty { "No name" }, quiet = u != b.user) { t.login = null; Passwords.fill(t, u, true) } }
            }
        }
    }
    if (t.language.isNotEmpty() && t.login == null) {
        val name = java.util.Locale(t.language).getDisplayLanguage(java.util.Locale.ENGLISH)
        Strip("translate", if (t.translated) "Translated from $name" else "This page is in $name", { t.language = "" }) {
            Solid(if (t.translated) "Original" else "English", quiet = t.translated) { t.translate(!t.translated) }
            Solid("Never $name", quiet = true) { Prefs.translateNever = (Prefs.translateNever.split(',') + t.language).filter { it.isNotEmpty() }.distinct().joinToString(","); t.translate(false); t.language = "" }
        }
    }
}
@Composable private fun Strip(icon: String, text: String, close: () -> Unit, f: @Composable () -> Unit) = Column(Modifier.fillMaxWidth().background(P.card).padding(start = 16.dp, end = 4.dp, bottom = 8.dp)) {
    Row(verticalAlignment = Alignment.CenterVertically) { Ico(icon, 19.dp, P.accent); Text(text, Modifier.weight(1f).padding(start = 12.dp), color = P.text, fontSize = 14.sp, maxLines = 2); Tap("close", "Close", size = 17.dp, tint = P.dim, run = close) }
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) { f() }
}

// ---- Bottom
@Composable private fun BottomBar(t: Tab) = Row(Modifier.fillMaxWidth().height(54.dp).background(P.ground), Arrangement.SpaceEvenly, Alignment.CenterVertically) {
    Tap("back", "Back", enabled = t.url.isNotEmpty(), hold = { if (t.canForward) t.session?.goForward() }) { t.back() }
    if (t.canForward) Tap("forward", "Forward") { t.session?.goForward() } else Tap("bookmarks", "Bookmarks") { Ui.go("bookmarks") }
    Box(Modifier.size(46.dp, 38.dp).clip(RoundedCornerShape(13.dp)).background(P.accent).combinedClickable(role = Role.Button, onLongClick = { Tabs.open(private = true) }) { if (t.url.isEmpty()) Ui.typing = true else Tabs.open(private = t.isPrivate) }.semantics { contentDescription = if (t.url.isEmpty()) "Search" else "New tab" }, Alignment.Center) { Ico(if (t.url.isEmpty()) "search" else "plus", 21.dp, P.onAccent) }
    val n = Tabs.all.count { it.isPrivate == t.isPrivate }
    Box(Modifier.size(46.dp).clip(CircleShape).combinedClickable(role = Role.Button, onLongClick = { Tabs.close(t) }) { Stage.snap(); Ui.privateOpen = t.isPrivate; Ui.go("tabs") }.semantics { contentDescription = "$n open tabs" }, Alignment.Center) { Box(Modifier.size(23.dp).border(1.8.dp, P.text, RoundedCornerShape(6.dp)), Alignment.Center) { Text(if (n > 99) ":D" else "$n", color = P.text, fontSize = 11.sp, fontWeight = FontWeight.Bold, lineHeight = 11.sp) } }
    Tap("menu", "Menu") { Ui.sheet = "menu" }
}
@Composable private fun FindBar(t: Tab) {
    var q by remember { mutableStateOf("") }; var n by remember { mutableStateOf("") }; val f = remember { FocusRequester() }
    fun find(flags: Int) { if (q.isEmpty()) { t.session?.finder?.clear(); n = ""; return }; t.session?.finder?.apply { displayFlags = GeckoSession.FINDER_DISPLAY_HIGHLIGHT_ALL; find(q, flags).accept({ r -> n = if (r == null || !r.found) "None" else "${r.current} of ${r.total}" }, {}) } }
    fun end() { t.session?.finder?.clear(); Ui.finding = false }
    BackHandler { end() }; LaunchedEffect(Unit) { f.requestFocus() }
    Row(Modifier.fillMaxWidth().background(P.card).padding(start = 16.dp), verticalAlignment = Alignment.CenterVertically) {
        BasicTextField(q, { q = it; find(0) }, Modifier.weight(1f).focusRequester(f), singleLine = true, textStyle = TextStyle(P.text, 16.sp), cursorBrush = SolidColor(P.accent), decorationBox = { b -> if (q.isEmpty()) Text("Find on this page", color = P.dim, fontSize = 16.sp); b() })
        Text(n, color = P.dim, fontSize = 13.sp); Tap("up", "Previous") { find(GeckoSession.FINDER_FIND_BACKWARDS) }; Tap("down", "Next") { find(0) }; Tap("close", "Close") { end() }
    }
}

@Composable private fun Stop(icon: String, title: String, text: String, host: String, t: Tab?, again: Boolean = false) = Column(Modifier.fillMaxSize().background(P.ground).padding(32.dp), Arrangement.Center) {
    Ico(icon, 44.dp, if (again) P.warm else P.accent)
    Text(title, Modifier.padding(top = 16.dp), color = P.text, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
    if (host.isNotEmpty()) Text(host, Modifier.padding(top = 2.dp), color = P.dim, fontSize = 15.sp)
    Text(text, Modifier.padding(top = 12.dp, bottom = 22.dp), color = P.text, fontSize = 15.sp, lineHeight = 22.sp)
    if (t != null) Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) { if (again) Solid("Try again", icon = "reload") { t.reload() }; Solid("Go back", quiet = again) { t.back() } }
}

// ---- New tab
private val HILLS = listOf(
    "M0 640L130 560 235 604 372 500 470 566 610 470 742 580 850 540 985 622 1130 560 1270 616 1400 520 1500 578 1600 530V900H0z" to Color(0xFF8D6F66),
    "M0 700L160 610 300 668 450 590 600 676 760 636 900 700 1040 668 1200 706 1350 610 1480 660 1600 622V900H0z" to Color(0xFF3C5E66),
    "M0 760C200 690 340 728 520 742S860 716 1000 748s360-46 600-24V900H0z" to Color(0xFF1C4652),
    "M1046 744c40 18-70 34-140 56s50 44-6 100h330c-30-60-190-70-160-100s70-38-24-56z" to Color(0xFFB08F6E),
    "M0 812C180 770 420 790 640 826S980 880 1010 900H0zM1600 790c-160 0-330 40-420 110h420z" to Color(0xFF0C2A34),
).map { (d, c) -> PathParser().parsePathString(d).toPath() to c }

/** The same first light over a river valley as on Windows. */
@Composable private fun Scene() = Canvas(Modifier.fillMaxSize()) {
    drawRect(Brush.verticalGradient(0f to Color(0xFF0A2B3A), .42f to Color(0xFF1B5A69), .7f to Color(0xFFC98A5A), .82f to Color(0xFFF0B873)))
    val k = maxOf(size.width / 1600f, size.height * .62f / 900f); val left = size.width * .5f - 1000f * k; val top = size.height - 900f * k
    drawCircle(Brush.radialGradient(listOf(Color(0xD9FFE0A6), Color(0x00FFCF8A)), Offset(left + 1090 * k, top + 600 * k), 330 * k), 330 * k, Offset(left + 1090 * k, top + 600 * k))
    drawCircle(Color(0xFFFFF0CF), 34 * k, Offset(left + 1090 * k, top + 604 * k))
    translate(left.coerceAtMost(0f), top) { scale(k, k, Offset.Zero) { HILLS.forEach { (p, c) -> drawPath(p, c) } } }
}

@Composable private fun NewTab(t: Tab) = Box(Modifier.fillMaxSize()) {
    if (t.isPrivate) Column(Modifier.fillMaxSize().background(P.ground).padding(28.dp), Arrangement.Center) {
        Ico("mask", 44.dp, P.accent); Text("Private tab", Modifier.padding(top = 14.dp), color = P.text, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
        Text("History, searches and sign-ins from here are forgotten when the last private tab closes. Sites and your internet company can still see your visits, unless the VPN is on.", Modifier.padding(top = 8.dp, bottom = 22.dp), color = P.dim, fontSize = 14.sp, lineHeight = 21.sp); SearchBox()
    } else {
        Scene()
        var now by remember { mutableLongStateOf(System.currentTimeMillis()) }; LaunchedEffect(Unit) { while (true) { now = System.currentTimeMillis(); delay(5000) } }
        val v = Store.version; val sites = remember(v, Prefs.profile) { Store.recentSites(8) }
        Column(Modifier.fillMaxSize().padding(horizontal = 20.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Row(Modifier.fillMaxWidth().widthIn(max = 520.dp).padding(top = 18.dp), Arrangement.spacedBy(26.dp)) {
                Count(count(Prefs.stopped), "Ads and trackers blocked", Color(0xFFFFB648)); Count(saved(Prefs.stopped), "Time saved", Color.White)
            }
            Spacer(Modifier.weight(.8f))
            Text(DateFormat.getTimeFormat(app).format(Date(now)), color = Color.White, fontSize = 52.sp, fontWeight = FontWeight.Light)
            Spacer(Modifier.weight(.55f))
            // Sites visited lately sit above the search box.
            Column(Modifier.widthIn(max = 520.dp).fillMaxWidth(), Arrangement.spacedBy(10.dp)) {
                sites.chunked(4).forEach { row -> Row(Modifier.fillMaxWidth()) { row.forEach { s -> SiteTile(s, Modifier.weight(1f)) { t.load(s.url) } }; repeat(4 - row.size) { Spacer(Modifier.weight(1f)) } } }
                Spacer(Modifier.height(4.dp)); SearchBox()
            }
            Spacer(Modifier.weight(2f))
            Row(Modifier.fillMaxWidth().padding(bottom = 8.dp), Arrangement.SpaceEvenly) { for ((i, n, p) in listOf(Triple("clock", "History", "history"), Triple("download", "Downloads", "downloads"), Triple("vpn", "VPN", "vpn"), Triple("settings", "Settings", "settings"))) Tap(i, n, tint = Color.White) { Ui.go(p) } }
        }
    }
}
private fun count(n: Long) = if (n < 10_000) "%,d".format(n) else if (n < 1_000_000) "%.1fK".format(n / 1000.0) else "%.1fM".format(n / 1e6)
/** About 50 milliseconds for each thing that did not have to load, the same estimate Brave uses. */
private fun saved(n: Long): String { val s = n / 20; return when { s < 60 -> "${s}s"; s < 3600 -> "${s / 60} min"; else -> "%.1f h".format(s / 3600.0) } }
@Composable private fun Count(n: String, what: String, c: Color) = Column { Text(n, color = c, fontSize = 25.sp, fontWeight = FontWeight.Medium); Text(what, color = Color(0xE6FFFFFF), fontSize = 12.sp) }
@Composable private fun SearchBox() = Row(Modifier.fillMaxWidth().height(52.dp).clip(RoundedCornerShape(16.dp)).background(P.card).clickable(role = Role.Button) { Ui.typing = true }.padding(horizontal = 16.dp), Arrangement.spacedBy(12.dp), Alignment.CenterVertically) { Ico("search", 20.dp, P.accent); Text("Search with ${engineNow.name}", color = P.dim, fontSize = 15.sp) }
@Composable private fun SiteTile(s: Site, m: Modifier, run: () -> Unit) = Column(m.clip(RoundedCornerShape(12.dp)).combinedClickable(role = Role.Button, onLongClick = { Ui.ask(Ask("Remove ${shortHost(s.url)}?", "Its visits are deleted from your history too.", yes = "Remove", icon = "trash") { Store.forgetSite(shortHost(s.url)) }) }, onClick = run).padding(4.dp), horizontalAlignment = Alignment.CenterHorizontally) {
    Box(Modifier.size(50.dp).clip(RoundedCornerShape(15.dp)).background(Color(0xF2FFFFFF)), Alignment.Center) { val h = shortHost(s.url); if (Store.icons[h] != null) Mark(h, 28.dp) else Text(h.take(1).uppercase(), color = Color(0xFF0B7285), fontSize = 21.sp, fontWeight = FontWeight.SemiBold) }
    Text(shortHost(s.url).substringBeforeLast('.').ifEmpty { shortHost(s.url) }, Modifier.padding(top = 5.dp), color = Color.White, fontSize = 12.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
}

// ---- Typing an address or a search, with live hints
private class Hint(val kind: String, val text: String, val sub: String, val url: String)
@Composable private fun Typing(t: Tab) {
    val first = t.blocked.ifEmpty { t.url }
    var v by remember { mutableStateOf(TextFieldValue(first, TextRange(0, first.length))) }; val f = remember { FocusRequester() }
    var online by remember { mutableStateOf(emptyList<String>()) }; val q = v.text.trim(); val fresh = v.text == first
    LaunchedEffect(Unit) { f.requestFocus() }
    // Nothing typed in a private tab is sent for hints.
    LaunchedEffect(q) { if (q.isEmpty() || fresh || t.isPrivate || !Prefs.hints || q.startsWith("http")) { online = emptyList(); return@LaunchedEffect }; delay(140); online = withContext(Dispatchers.IO) { Net.hints(q) } }
    val ver = Store.version
    val list = remember(q, online, ver) {
        val s = if (fresh) "" else q
        val own = Store.searches(s, if (s.isEmpty()) 8 else 3).map { Hint("search", it, "", engineNow.search + java.net.URLEncoder.encode(it, "UTF-8")) }
        val sites = (if (s.isEmpty()) Store.recentSites(8) else (Store.bookmarks(s).take(3) + Store.history(s, 40)).distinctBy { it.url }.sortedByDescending { shortHost(it.url).startsWith(s, true) }.take(5)).map { Hint("site", it.title.ifBlank { shortHost(it.url) }, it.url.removePrefix("https://").removePrefix("www.").trimEnd('/'), it.url) }
        val net = online.filter { o -> own.none { it.text.equals(o, true) } }.map { Hint("hint", it, "", engineNow.search + java.net.URLEncoder.encode(it, "UTF-8")) }
        if (s.isEmpty()) sites + own else (if (s.length > 1) sites.take(2) else emptyList()) + own + net + sites.drop(2)
    }
    fun go(u: String, words: String = "") { if (words.isNotEmpty() && !t.isPrivate) Store.searched(words); Ui.typing = false; t.load(u) }
    fun enter() { if (q.isEmpty()) return; val u = resolve(q); go(u, if (u.startsWith(engineNow.search) && !q.startsWith("http")) q else "") }
    Column(Modifier.fillMaxSize().background(P.ground).systemBarsPadding().imePadding()) {
        Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) {
            Tap("back", "Close") { Ui.typing = false }
            BasicTextField(v, { v = it }, Modifier.weight(1f).focusRequester(f), singleLine = true, textStyle = TextStyle(P.text, 16.sp), cursorBrush = SolidColor(P.accent), keyboardOptions = KeyboardOptions(autoCorrectEnabled = false, keyboardType = KeyboardType.Uri, imeAction = ImeAction.Go), keyboardActions = KeyboardActions(onGo = { enter() }), decorationBox = { b -> if (v.text.isEmpty()) Text("Search or type an address", color = P.dim, fontSize = 16.sp); b() })
            if (v.text.isNotEmpty()) Tap("close", "Clear", size = 18.dp, tint = P.dim) { v = TextFieldValue("") }
        }
        Box(Modifier.fillMaxWidth().height(1.dp).background(P.line))
        LazyColumn(Modifier.fillMaxSize()) {
            if (!fresh || first.isEmpty()) Unit else item { Row(Modifier.padding(12.dp), Arrangement.spacedBy(8.dp)) { Solid("Copy", icon = "copy", quiet = true) { copy(first); Ui.typing = false }; Solid("Share", icon = "share", quiet = true) { share(first); Ui.typing = false } } }
            items(list) { h -> Line(if (h.kind == "site") "" else if (h.kind == "search") "clock" else "search", h.text, h.sub, mark = if (h.kind == "site") shortHost(h.url) else null, run = { go(h.url, if (h.kind == "site") "" else h.text) }) {
                if (h.kind == "hint") Tap("undo", "Put in the box", size = 17.dp, tint = P.dim) { v = TextFieldValue(h.text + " ", TextRange(h.text.length + 1)) } else Tap("close", "Remove", size = 16.dp, tint = P.dim) { if (h.kind == "search") Store.unsearch(h.text) else if (q.isEmpty() || fresh) Store.forgetSite(shortHost(h.url)) else Store.forget(h.url) }
            } }
        }
    }
}
fun copy(s: String) { app.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("", s)); if (android.os.Build.VERSION.SDK_INT < 33) Ui.say("Copied") }
fun share(s: String) { Ui.activity?.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, s), null)) }
