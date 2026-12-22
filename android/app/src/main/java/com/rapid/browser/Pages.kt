package com.rapid.browser

import android.app.role.RoleManager
import android.content.Intent
import android.os.Build
import android.provider.Settings
import android.text.format.DateUtils
import android.view.ViewGroup
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.grid.items as gridItems
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.Slider
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import org.mozilla.geckoview.GeckoSession.ContentDelegate.ContextElement
import org.mozilla.geckoview.GeckoView
import org.mozilla.geckoview.StorageController
import org.mozilla.geckoview.WebExtensionController

@Composable fun PageOf(p: String) = when (p) {
    "tabs" -> TabList(); "downloads" -> DownloadList(); "history" -> HistoryList(); "bookmarks" -> BookmarkList()
    "vpn" -> VpnPage(); "passwords" -> PasswordList(); "permissions" -> PermissionList(); "extensions" -> ExtensionList(); else -> SettingsPage()
}

@Composable private fun Frame(title: String, name: String, end: @Composable () -> Unit = {}, f: @Composable ColumnScope.() -> Unit) = Column(Modifier.fillMaxSize()) {
    Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 4.dp), verticalAlignment = Alignment.CenterVertically) { Tap("back", "Back") { Ui.pages.remove(name) }; Text(title, Modifier.weight(1f).padding(start = 6.dp), color = P.text, fontSize = 19.sp, fontWeight = FontWeight.SemiBold); end() }
    f()
}
@Composable private fun Filter(q: String, set: (String) -> Unit, what: String) = Row(Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 4.dp).height(44.dp).clip(RoundedCornerShape(13.dp)).background(P.field).padding(horizontal = 14.dp), Arrangement.spacedBy(10.dp), Alignment.CenterVertically) {
    Ico("search", 18.dp, P.dim); BasicTextField(q, set, Modifier.weight(1f), singleLine = true, textStyle = TextStyle(P.text, 15.sp), cursorBrush = SolidColor(P.accent), decorationBox = { b -> if (q.isEmpty()) Text(what, color = P.dim, fontSize = 15.sp); b() })
}
private fun open(u: String) { Ui.home(); Tabs.current?.load(u) ?: Tabs.open(u) }

// ---- Tabs
@Composable private fun TabList() {
    var private by remember { mutableStateOf(Ui.privateOpen) }; val l = Tabs.all.filter { it.isPrivate == private }
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().height(56.dp).padding(horizontal = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Tap("back", "Back") { Ui.pages.remove("tabs") }
            Row(Modifier.weight(1f), Arrangement.Center) { for ((n, on) in listOf("Tabs" to false, "Private" to true)) Text(n, Modifier.clip(RoundedCornerShape(12.dp)).background(if (private == on) P.field else Color.Transparent).clickable(role = Role.Tab) { private = on }.padding(horizontal = 20.dp, vertical = 9.dp), color = if (private == on) P.text else P.dim, fontSize = 15.sp, fontWeight = FontWeight.Medium) }
            Tap("trash", "Close all", size = 20.dp, enabled = l.isNotEmpty()) { Ui.ask(Ask("Close ${l.size} tabs?", yes = "Close", icon = "trash") { Tabs.closeAll(private) }) }
        }
        LazyVerticalGrid(GridCells.Adaptive(156.dp), Modifier.weight(1f).padding(horizontal = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            gridItems(l, { it.id }) { t ->
                val now = t === Tabs.current
                Column(Modifier.height(212.dp).clip(RoundedCornerShape(16.dp)).background(P.card).border(if (now) 2.dp else 1.dp, if (now) P.accent else P.line, RoundedCornerShape(16.dp)).clickable(role = Role.Button) { Tabs.select(t); Ui.pages.remove("tabs") }) {
                    Row(Modifier.fillMaxWidth().height(40.dp).padding(start = 10.dp), verticalAlignment = Alignment.CenterVertically) { if (t.url.isEmpty()) Ico("star", 16.dp, P.accent) else Mark(t.host, 18.dp); Text(t.name, Modifier.weight(1f).padding(horizontal = 8.dp), color = P.text, fontSize = 13.sp, maxLines = 1, overflow = TextOverflow.Ellipsis); if (t.playing) Ico("sound", 16.dp, P.accent); Tap("close", "Close ${t.name}", size = 16.dp, tint = P.dim) { Tabs.close(t) } }
                    val b = t.thumb
                    if (b != null) Image(b.asImageBitmap(), null, Modifier.fillMaxSize(), Alignment.TopCenter, ContentScale.Crop) else Box(Modifier.fillMaxSize().background(P.field), Alignment.Center) { if (t.url.isEmpty()) Ico("search", 26.dp, P.dim) else Mark(t.host, 38.dp) }
                }
            }
        }
        Row(Modifier.fillMaxWidth().padding(14.dp), Arrangement.spacedBy(10.dp)) { Solid("Reopen", Modifier.weight(1f), "reopen", true) { Tabs.reopen(); Ui.pages.remove("tabs") }; Solid(if (private) "New private tab" else "New tab", Modifier.weight(1.5f), if (private) "mask" else "plus") { Tabs.open(private = private); Ui.pages.remove("tabs") } }
    }
}

// ---- Downloads
@Composable private fun DownloadList() = Frame("Downloads", "downloads", { Tap("folder", "Open the folder") { runCatching { Ui.activity?.startActivity(Intent(android.app.DownloadManager.ACTION_VIEW_DOWNLOADS)) } } }) {
    if (Downloads.list.isEmpty()) return@Frame Empty("download", "No downloads yet", "Files are saved in Download/Rapid on this phone.")
    LazyColumn(Modifier.fillMaxSize()) { items(Downloads.list, { it.id }) { i ->
        Column(Modifier.clickable(i.state == "done") { Ui.activity?.let { Downloads.open(it, i) } }) {
            Row(Modifier.fillMaxWidth().padding(start = 18.dp, end = 4.dp, top = 8.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
                Ico(when { i.audio.isNotEmpty() || i.mime.startsWith("audio") -> "music"; i.mime.startsWith("video") -> "media"; i.mime.startsWith("image") -> "image"; else -> "download" }, tint = if (i.state == "error") P.bad else P.accent)
                Column(Modifier.weight(1f)) {
                    Text(i.name, color = P.text, fontSize = 15.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    val part = size(i.got).ifEmpty { "0 KB" } + if (i.size > 0) " of ${size(i.size)}" else ""
                    Text(when (i.state) { "done" -> listOf(size(i.size), i.group, if (i.file.exists()) "" else "moved or deleted").filter { it.isNotEmpty() }.joinToString(", "); "run" -> part + (if (i.speed > 0) ", ${size(i.speed)}/s" else "") + (if (i.speed > 0 && i.size > i.got) ", " + left((i.size - i.got) / i.speed) else "") + if (i.lines > 1) ", ${i.lines} connections" else ""; "join" -> "Putting it together"; "wait" -> "Waiting"; "net" -> "Waiting for the internet, $part"; "pause" -> "Paused, $part"; else -> i.note }, color = if (i.state == "error") P.bad else P.dim, fontSize = 13.sp, maxLines = 3)
                }
                if (i.live) Tap("pause", "Pause ${i.name}", tint = P.dim) { Downloads.pause(i) } else if (i.state != "done") Tap("play", "Resume ${i.name}", tint = P.accent) { Downloads.resume(i) } else Tap("share", "Share ${i.name}", size = 19.dp, tint = P.dim) { Ui.activity?.let { Downloads.share(it, i) } }
                Tap("close", "Remove ${i.name}", size = 18.dp, tint = P.dim) { if (i.state == "done") Ui.ask(Ask("Remove ${i.name}?", yes = "Go on", icon = "trash", choices = listOf(Ask.Choice("Only from this list", "list"), Ask.Choice("Delete the file too", "file"))) { Downloads.remove(i, it.picked[0] == "file") }) else Ui.ask(Ask("Stop this download?", "What has arrived so far is deleted.", yes = "Stop", noText = "Keep", icon = "trash") { Downloads.cancel(i) }) }
            }
            if (i.state != "done") LinearProgressIndicator({ i.percent / 100f }, Modifier.fillMaxWidth().padding(start = 54.dp, end = 18.dp, top = 6.dp, bottom = 6.dp).height(3.dp).clip(CircleShape), if (i.live) P.accent else P.dim, P.line, gapSize = 0.dp, drawStopIndicator = {})
        }
    } }
}
private fun left(s: Long) = when { s < 60 -> "$s s left"; s < 3600 -> "${s / 60} min left"; else -> "${s / 3600} h ${s % 3600 / 60} min left" }

// ---- History and bookmarks
@Composable private fun HistoryList() = Frame("History", "history", { Tap("trash", "Clear history", size = 20.dp) { Ui.ask(Ask("Clear history?", "Visited pages and searches of this profile are deleted.", yes = "Clear", icon = "trash") { Store.clearHistory() }) } }) {
    var q by remember { mutableStateOf("") }; val v = Store.version; val l = remember(q, v) { Store.history(q) }
    Filter(q, { q = it }, "Search history")
    if (l.isEmpty()) Empty("clock", "Nothing here", "Pages you visit are listed here.") else LazyColumn { l.groupBy { DateUtils.getRelativeTimeSpanString(it.at, System.currentTimeMillis(), DateUtils.DAY_IN_MILLIS).toString() }.forEach { (day, all) -> item(day) { Head(day) }; items(all, { it.id }) { s -> Line(title = s.title.ifBlank { shortHost(s.url) }, sub = shortHost(s.url), mark = shortHost(s.url), run = { open(s.url) }) { Tap("close", "Remove", size = 16.dp, tint = P.dim) { Store.forget(s.url) } } } } }
}
@Composable private fun BookmarkList() = Frame("Bookmarks", "bookmarks", { Tap("folder", "Import bookmarks") { importBookmarks() } }) {
    var q by remember { mutableStateOf("") }; val v = Store.version; val l = remember(q, v) { Store.bookmarks(q) }
    Filter(q, { q = it }, "Search bookmarks")
    if (l.isEmpty()) Column(Modifier.fillMaxSize(), Arrangement.Center, Alignment.CenterHorizontally) { Ico("star", 40.dp, P.dim); Text("No bookmarks yet", Modifier.padding(12.dp), color = P.text, fontSize = 17.sp); Solid("Import from another browser", icon = "folder", quiet = true) { importBookmarks() } }
    else LazyColumn(Modifier.fillMaxSize()) {
        // Folders start closed; the ones left open stay open. A search looks inside all of them.
        if (q.isEmpty()) l.filter { it.folder.isNotEmpty() }.groupBy { it.folder }.toSortedMap(String.CASE_INSENSITIVE_ORDER).forEach { (name, all) ->
            val shown = Prefs.openFolders.split('\n'); val open = name in shown
            item("folder $name") { Line("folder", name, if (all.size == 1) "1 bookmark" else "${all.size} bookmarks", tint = P.accent, run = { Prefs.openFolders = (if (open) shown - name else shown + name).filter { it.isNotEmpty() }.joinToString("\n") }) { Ico(if (open) "down" else "next", 18.dp, P.dim) } }
            if (open) items(all, { it.id }) { BookmarkLine(it, Modifier.holdToMove(it.id) { n -> moveMark(all, it, n) }.padding(start = 26.dp)) }
        }
        val loose = if (q.isEmpty()) l.filter { it.folder.isEmpty() } else l
        items(loose, { it.id }) { BookmarkLine(it, if (q.isEmpty()) Modifier.holdToMove(it.id) { n -> moveMark(loose, it, n) } else Modifier) }
    }
}
private fun moveMark(l: List<Site>, s: Site, by: Int) { val i = l.indexOf(s); if (i >= 0) Store.move("marks", Store.bookmarks().map { it.url }, s.url, l[(i + by).coerceIn(l.indices)].url, by > 0) }
@Composable private fun BookmarkLine(s: Site, m: Modifier = Modifier) = Line(title = s.title, sub = shortHost(s.url), modifier = m, mark = shortHost(s.url), run = { open(s.url) }) {
    Tap("pencil", "Rename", size = 17.dp, tint = P.dim) { Ui.ask(Ask("Name", yes = "Save", fields = listOf(Ask.Field("", s.title))) { if (it.texts[0].isNotBlank()) Store.rename(s.id, it.texts[0].trim()) }) }; Tap("close", "Remove", size = 16.dp, tint = P.dim) { Store.unbookmark(s.url) }
}
private fun importBookmarks() = Ui.ask(Ask("Import bookmarks", "In Chrome, Brave, Edge or Firefox on a computer, export the bookmarks to an HTML file and bring it to this phone. Then choose it here.", yes = "Choose the file", icon = "bookmarks") {
    Ui.files(emptyList(), false, false) { l -> l.firstOrNull()?.let { u -> background { val s = app.contentResolver.openInputStream(u)!!.use { it.readBytes() }.toString(Charsets.UTF_8); val n = Store.importBookmarks(s); Ui.say(if (n > 0) "$n bookmarks added" else "No new bookmarks in this file") } } }
})

// ---- VPN
@OptIn(ExperimentalLayoutApi::class)
@Composable private fun VpnPage() = Frame("VPN", "vpn") {
    LaunchedEffect(Unit) { Vpn.refresh() }
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        val on = Vpn.status
        Column(Modifier.fillMaxWidth().padding(18.dp).clip(RoundedCornerShape(20.dp)).background(P.card).border(1.dp, P.line, RoundedCornerShape(20.dp)).padding(20.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) { Ico("vpn", 30.dp, when (on) { "on" -> P.good; "error" -> P.bad; "connecting" -> P.warm; else -> P.dim }); Column(Modifier.padding(start = 14.dp).weight(1f)) {
                Text(when (on) { "on" -> "Connected" + Vpn.nameOf(Vpn.country).let { if (it.isEmpty()) "" else " to $it" }; "connecting" -> "Connecting" + if (Prefs.vpn == "tor") ", ${Vpn.progress}%" else ""; "error" -> "Not connected"; else -> "Off" }, color = P.text, fontSize = 19.sp, fontWeight = FontWeight.SemiBold)
                Text(when { Vpn.note.isNotEmpty() -> Vpn.note; on == "on" -> "Sites see the address ${Vpn.ip}"; on == "off" -> "Sites see your real address."; else -> "Pages wait until it is ready. Nothing is sent outside it." }, color = P.dim, fontSize = 13.sp, lineHeight = 18.sp)
            } }
            if (on == "connecting") LinearProgressIndicator({ Vpn.progress / 100f }, Modifier.fillMaxWidth().padding(top = 14.dp).height(4.dp).clip(CircleShape), P.accent, P.line, gapSize = 0.dp, drawStopIndicator = {})
            Row(Modifier.padding(top = 16.dp), Arrangement.spacedBy(10.dp)) { if (on == "off") Solid("Turn on", icon = "vpn") { Vpn.connect("tor", Prefs.vpnCountry) } else { Solid("Turn off", quiet = true) { Vpn.off() }; if (on != "connecting") Solid(if (on == "on") "New location" else "Try again", icon = "reload") { Vpn.connect(Prefs.vpn, Prefs.vpnCountry) } } }
        }
        Head("Free, through Tor"); Text("No account needed. It is slower than a normal connection, and some sites refuse it.", Modifier.padding(horizontal = 18.dp), color = P.dim, fontSize = 13.sp)
        FlowRow(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), Arrangement.spacedBy(8.dp), Arrangement.spacedBy(8.dp)) { Vpn.countries.forEach { (c, n) -> val now = Prefs.vpnCountry == c; Text(n, Modifier.clip(RoundedCornerShape(11.dp)).background(if (now) P.accent else P.field).clickable(role = Role.Button) { Prefs.vpnCountry = c; if (on != "off" && Prefs.vpn == "tor") Vpn.connect("tor", c) }.padding(horizontal = 14.dp, vertical = 10.dp), color = if (now) P.onAccent else P.text, fontSize = 14.sp) } }
        Head("My VPN service"); Line("key", if (Prefs.vpnFile.isEmpty()) "Open a WireGuard file" else Prefs.vpnFile, "From Proton VPN, Mullvad and others. Faster than Tor. Only Rapid uses it, not your other apps.", lines = 2, run = { Ui.files(emptyList(), false, false) { l -> l.firstOrNull()?.let { u -> runCatching { Vpn.importFile(u.lastPathSegment.orEmpty().substringAfterLast('/').ifEmpty { "WireGuard" }, app.contentResolver.openInputStream(u)!!.use { it.readBytes() }.take(20_000).toByteArray().toString(Charsets.UTF_8)) }.onSuccess { Ui.say("File added") }.onFailure { Ui.say("This is not a complete WireGuard file") } } } })
        if (Prefs.vpnFile.isNotEmpty()) Solid("Connect with this file", Modifier.padding(horizontal = 18.dp), "vpn") { val i = Vpn.permission; if (i == null) Vpn.connect("wireguard", "") else Ui.activity?.begin(i) { code, _ -> if (code == android.app.Activity.RESULT_OK) Vpn.connect("wireguard", "") else Ui.say("The VPN needs that permission") } }
    }
}

// ---- Passwords and permissions
@Composable private fun PasswordList() = Frame("Passwords", "passwords") {
    val v = Store.version; val l = remember(v) { Store.logins() }
    LazyColumn {
        item { Flip("key", "Offer to save passwords", "Asked after you sign in.", Prefs.savePasswords) { Prefs.savePasswords = it } }
        item { Flip("user", "Sign in by itself", "Once for each site after a start, so a wrong password does not repeat.", Prefs.autoLogin) { Prefs.autoLogin = it } }
        item { Flip("lock", "Ask for the PIN first", "Once after each start and after the phone was locked.", Prefs.passPin) { x -> Ui.pin("Change password protection") { Prefs.passPin = x } } }
        item { Head(if (l.isEmpty()) "No saved passwords yet" else "Saved, ${l.size}") }
        items(l, { it.id }) { x -> Line(title = x.host, sub = x.user.ifEmpty { "No user name" }, mark = x.host) { Tap("copy", "Copy the password", size = 18.dp, tint = P.dim) { Ui.pin("Copy this password") { Passwords.read(x)?.let { p -> secretCopy(p) } ?: Ui.say("This password can no longer be read") } }; Tap("close", "Delete", size = 16.dp, tint = P.dim) { Ui.pin("Delete this password") { Store.deleteLogin(x.id) } } } }
        item { Text("Passwords are encrypted with a key in this phone's secure hardware. They are never shown on the screen.", Modifier.padding(18.dp), color = P.dim, fontSize = 13.sp, lineHeight = 18.sp) }
    }
}
/** Copies without showing the text in the copy preview, and empties the clipboard after a minute. */
private fun secretCopy(p: String) {
    val c = app.getSystemService(android.content.ClipboardManager::class.java)
    c.setPrimaryClip(android.content.ClipData.newPlainText("", p).apply { description.extras = android.os.PersistableBundle().apply { putBoolean("android.content.extra.IS_SENSITIVE", true) } })
    Ui.say("Copied for one minute"); later(60_000) { if (Build.VERSION.SDK_INT >= 28) runCatching { c.clearPrimaryClip() } }
}
@Composable private fun PermissionList() = Frame("Site permissions", "permissions") {
    val v = Store.version; val l = remember(v) { Store.permits() }
    if (l.isEmpty()) Empty("camera", "No answers yet", "When a site asks for the camera, microphone, location or notifications, your answer is kept here.")
    else LazyColumn { items(l) { p -> PermitLine(p, p.host) } }
}
@Composable private fun PermitLine(p: Permit, title: String) = Line(Permissions.KINDS[p.kind]?.first ?: "info", title, p.kind.replaceFirstChar { it.uppercase() } + if (p.allow) ", allowed" else ", blocked") { Switch(p.allow, { Permissions.change(p.host, p.kind, it) }); Tap("close", "Ask again next time", size = 16.dp, tint = P.dim) { Permissions.change(p.host, p.kind, null) } }

// ---- Extensions
@Composable private fun ExtensionList() = Frame("Extensions", "extensions") {
    val v = Store.version; val now = Engine.extensions.toList(); val list = remember(v, now) { Store.ordered("extensions", now) { it.id } }
    LazyColumn {
        items(list, { it.id }) { x ->
            Line("puzzle", x.metaData.name ?: x.id, listOfNotNull(if (x.id == AD_BLOCKER) "Blocks ads. Comes with Rapid" else x.metaData.description, "version ${x.metaData.version}").joinToString(", "), Modifier.holdToMove(x.id) { n -> val i = list.indexOf(x); if (i >= 0) Store.move("extensions", list.map { it.id }, x.id, list[(i + n).coerceIn(list.indices)].id, n > 0) }, lines = 2, run = { Ui.pages.remove("extensions"); Engine.actions[x.id]?.click() ?: x.metaData.optionsPageUrl?.let { open(it) } }) {
                x.metaData.optionsPageUrl?.let { u -> Tap("settings", "Options", size = 19.dp, tint = P.dim) { open(u) } }
                Switch(x.metaData.enabled, { on -> Engine.runtime.webExtensionController.run { if (on) enable(x, WebExtensionController.EnableSource.USER) else disable(x, WebExtensionController.EnableSource.USER) }.accept({ Engine.refreshExtensions() }, {}) })
                if (x.id != AD_BLOCKER) Tap("trash", "Remove", size = 18.dp, tint = P.dim) { Ui.ask(Ask("Remove ${x.metaData.name}?", yes = "Remove", icon = "trash") { Engine.runtime.webExtensionController.uninstall(x).accept({ Engine.refreshExtensions() }, {}) }) }
            }
        }
        if (Engine.fetchingAdBlocker) item { Line("download", "Getting the ad blocker", "This happens once.") { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp) } }
        item { Line("plus", "Add extensions", "Opens Mozilla's store of extensions for phones.", tint = P.accent, run = { open("https://addons.mozilla.org/android/") }) }
    }
}

// ---- Settings
@Composable private fun Choice(icon: String, title: String, now: String, all: List<Pair<String, String>>, set: (String) -> Unit) = Line(icon, title, all.find { it.first == now }?.second ?: now, run = { Ui.ask(Ask(title, choices = all.map { Ask.Choice(it.second, it.first, it.first == now) }) { set(it.picked[0]) }) }) { Ico("forward", 17.dp, P.dim) }
@Composable private fun Go(icon: String, title: String, sub: String, run: () -> Unit) = Line(icon, title, sub, lines = 2, run = run) { Ico("forward", 17.dp, P.dim) }
@Composable private fun SettingsPage() = Frame("Settings", "settings") {
    LazyColumn {
        item { Head("Browsing") }
        item { Choice("search", "Search engine", Prefs.searchEngine, ENGINES.map { it.key to it.value.name }) { Prefs.searchEngine = it } }
        item { Flip("info", "Search hints while typing", "What you type in the address bar goes to ${engineNow.name}. Not in private tabs.", Prefs.hints) { Prefs.hints = it } }
        item { Go("globe", "Make Rapid the default browser", "Links in other apps open here.") { val a = Ui.activity ?: return@Go; val r = if (Build.VERSION.SDK_INT >= 29) a.getSystemService(RoleManager::class.java) else null; if (r != null && r.isRoleAvailable(RoleManager.ROLE_BROWSER) && !r.isRoleHeld(RoleManager.ROLE_BROWSER)) a.begin(r.createRequestRoleIntent(RoleManager.ROLE_BROWSER)) { _, _ -> } else runCatching { a.startActivity(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS)) } } }
        item { Flip("reopen", "Open the last tabs again", "After Rapid was closed.", Prefs.restoreTabs) { Prefs.restoreTabs = it } }
        item { Flip("translate", "Translate pages to English", "Page text goes to Google Translate, without the address or cookies.", Prefs.translate) { Prefs.translate = it } }
        item { val never = Prefs.translateNever.split(',').filter { it.isNotEmpty() }; Go("translate", "Languages left as they are", never.joinToString(", ") { java.util.Locale(it).getDisplayLanguage(java.util.Locale.ENGLISH) }.ifEmpty { "None" }) { Ui.ask(Ask("Do not translate", yes = "Save", many = true, choices = (listOf("bn", "hi", "ar", "ur", "es", "fr", "de", "ru", "ja", "ko", "zh", "tr", "id") + never).distinct().map { Ask.Choice(java.util.Locale(it).getDisplayLanguage(java.util.Locale.ENGLISH), it, it in never) }) { Prefs.translateNever = it.picked.joinToString(",") }) } }
        item { Head("Look") }
        item { Choice("theme", "Theme", Prefs.theme, listOf("system" to "Like the phone", "light" to "Light", "dark" to "Dark")) { Prefs.theme = it; Engine.applyTheme() } }
        item { Flip("bar", "Bookmarks bar", "The five most used, under the address bar.", Prefs.bookmarkBar) { Prefs.bookmarkBar = it } }
        item { TextSize() }
        item { Head("Protection") }
        item { Line("shield", "Adult sites are blocked", "Always on. No setting or PIN opens them.", lines = 2) }
        item { Go("block", "Ads and trackers", if (Engine.hasAdBlocker) "Blocked by uBlock Origin. Tap for its own controls." else if (Engine.fetchingAdBlocker) "The ad blocker is being fetched." else "The ad blocker is off or not fetched yet.") { Ui.go("extensions") } }
        item { Flip("eye", "Blur naked pictures", "Checked on this phone. Turning it off needs the PIN." + if (Engine.model.startsWith("failed")) " The checker did not start, so pictures stay blurred." else "", Prefs.blur) { x -> if (x) { Prefs.blur = true; Engine.configure() } else Ui.pin("Turn off the blur") { Prefs.blur = false; Engine.configure() } } }
        item { Flip("level", "Strict blur", "Also blurs swimwear and underwear.", Prefs.blurLevel == "strict") { x -> if (x) { Prefs.blurLevel = "strict"; Engine.configure() } else Ui.pin("Use the normal blur") { Prefs.blurLevel = "normal"; Engine.configure() } } }
        item { Flip("link", "Remove tracking codes from links", "Such as utm and fbclid.", Prefs.stripTracking) { Prefs.stripTracking = it; Engine.configure() } }
        item { Go("vpn", "VPN", if (Vpn.status == "on") "Connected to ${Vpn.nameOf(Vpn.country)}" else "Off") { Ui.go("vpn") } }
        item { Head("Videos") }
        item { val all = listOf("sponsor" to "Sponsors", "selfpromo" to "Self-promotion", "interaction" to "Subscribe reminders", "intro" to "Intros", "outro" to "End screens", "preview" to "Previews", "filler" to "Filler", "music_offtopic" to "Parts without music"); val on = Prefs.skip.split(','); Go("skip", "Parts to skip on YouTube", all.filter { it.first in on }.joinToString(", ") { it.second }.ifEmpty { "None" }) { Ui.ask(Ask("Skip on YouTube", yes = "Save", many = true, choices = all.map { Ask.Choice(it.second, it.first, it.first in on) }) { Prefs.skip = it.picked.joinToString(","); Engine.configure() }) } }
        item { Go("reload", "Update the video download tool", "Do this when a video cannot be saved.") { Ui.say("Looking for a newer tool"); Video.update(true) { Ui.say(it) } } }
        item { Head("Privacy") }
        item { Go("key", "Passwords", "${remember(Store.version) { Store.logins().size }} saved") { Ui.go("passwords") } }
        item { Go("camera", "Site permissions", "Camera, microphone, location and notifications.") { Ui.go("permissions") } }
        item { Go("lock", if (Vault.hasPin) "Change the PIN" else "Create a PIN", "Protects passwords and the blur.") { if (Vault.hasPin) Ui.pin("Type the PIN you have now") { Ui.ask(Ask("New PIN", "4 to 12 digits.", yes = "Save", fields = listOf(Ask.Field("New PIN", secret = true, digits = true), Ask.Field("Again", secret = true, digits = true))) { a -> if (a.texts[0] != a.texts[1] || !Regex("\\d{4,12}").matches(a.texts[0])) Ui.say("The PIN was not changed: use 4 to 12 digits, twice the same") else background { val c = Vault.setPin(a.texts[0]); onMain { Ui.ask(Ask("Write this code down", "It replaces the old one and is not shown again.\n\n$c", noText = "", yes = "I wrote it down")) } } }) } else Ui.pin("Create a PIN") {} } }
        if (Vault.hasPin) item { Flip("finger", "Fingerprint instead of the PIN", "Anyone whose finger opens this phone can then use it.", Prefs.finger) { x -> if (!x) Prefs.finger = false else Ui.pin("Allow the fingerprint") { Prefs.finger = true } } }
        item { Go("trash", "Clear browsing data", "Cookies, sign-ins to sites, stored files.") { Ui.ask(Ask("Clear what?", yes = "Clear", many = true, icon = "trash", choices = listOf(Ask.Choice("History and searches", "history", true), Ask.Choice("Cookies and site data (signs you out)", "cookies"), Ask.Choice("Stored files", "cache", true))) { a -> if ("history" in a.picked) Store.clearHistory(); var f = 0L; if ("cookies" in a.picked) f = f or StorageController.ClearFlags.SITE_DATA or StorageController.ClearFlags.COOKIES or StorageController.ClearFlags.AUTH_SESSIONS; if ("cache" in a.picked) f = f or StorageController.ClearFlags.ALL_CACHES; if (f != 0L) Engine.runtime.storageController.clearData(f).accept({ Ui.say("Cleared") }, { Ui.say("Not everything could be cleared") }) else Ui.say("Cleared") }) } }
        item { Head("About") }
        item { Go("reload", "Check for updates", Updater.ready?.let { "Version $it is ready to install" } ?: "Rapid looks for a new version every 4 hours.") { if (Updater.ready != null) Updater.install() else { Ui.say("Looking for a new version…"); Updater.check(true) } } }
        item { Go("info", "Rapid Browser ${BuildConfig.VERSION_NAME}", "Engine: GeckoView ${org.mozilla.geckoview.BuildConfig.MOZILLA_VERSION}. Tap for licences.") { Ui.ask(Ask("Licences", "GeckoView: MPL 2.0, by Mozilla.\nuBlock Origin: GPL 3, from Mozilla's store.\nyt-dlp for Android, FFmpeg: GPL 3.\nTor: BSD. \"Tor\" is a trademark of the Tor Project, which does not endorse this app.\nWireGuard: Apache 2.0. A trademark of Jason A. Donenfeld.\nOkHttp, Jetpack Compose: Apache 2.0.\nNSFWJS, TensorFlow.js: MIT and Apache 2.0.\nSponsor times: SponsorBlock, CC BY-NC-SA 4.0.\nKnown sites: Majestic Million, CC BY 3.0.\n\nRapid is not made by or connected to any of them.", noText = "")) } }
    }
}
@Composable private fun TextSize() { var v by remember { mutableStateOf(Prefs.textSize.toFloat()) }; Line("zoom", "Text size, ${v.toInt()}%", "You can also spread two fingers on any page.", lines = 2); Slider(v, { v = it }, Modifier.padding(horizontal = 54.dp), valueRange = 70f..200f, steps = 12, onValueChangeFinished = { Prefs.textSize = v.toInt(); Engine.runtime.settings.setFontSizeFactor(v / 100f) }) }

// ---- Panels from the bottom
@OptIn(ExperimentalLayoutApi::class)
@Composable fun Sheets(t: Tab?) {
    val close = { Ui.sheet = "" }
    if (t != null) when (Ui.sheet) { "menu" -> Sheet(close) { Menu(t) }; "site" -> Sheet(close) { SitePanel(t) }; "profiles" -> Sheet(close) { Profiles() } }
    Ui.look?.let { l -> Sheet({ Ui.look = null }) { VideoPanel(l) } }
    Ui.held?.let { h -> Sheet({ Ui.held = null }) { HeldPanel(h, t) } }
    Ui.popup?.let { (x, s) -> Sheet({ Ui.popup = null; s.close() }) { Text(x.metaData.name ?: "", Modifier.padding(start = 18.dp, bottom = 8.dp), color = P.text, fontWeight = FontWeight.SemiBold); AndroidView({ c -> GeckoView(c).apply { layoutParams = ViewGroup.LayoutParams(-1, -1); setSession(s) } }, Modifier.fillMaxWidth().height(460.dp), onRelease = { it.releaseSession() }) } }
}
@Composable private fun ColumnScope.Menu(t: Tab) {
    val site = t.url.startsWith("http"); val v = Store.version; val star = remember(v, t.url) { site && Store.isBookmarked(t.url) }
    fun shut(f: () -> Unit): () -> Unit = { Ui.sheet = ""; f() }
    Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), Arrangement.SpaceEvenly) {
        Big("forward", "Forward", t.canForward, shut { t.session?.goForward() }); Big(if (star) "bookmarks" else "star", if (star) "Saved" else "Bookmark", site, shut { if (star) Store.unbookmark(t.url) else { Store.bookmark(t.url, t.title); Ui.say("Bookmarked") } }, star)
        Big("share", "Share", site, shut { share(t.url) }); Big("home", "Home", t.url.isNotEmpty(), shut { t.home() }); Big("reload", "Reload", t.url.isNotEmpty(), shut { t.reload() })
    }
    val p = Prefs.profileNow
    Line("user", p.name, "Profile", run = { Ui.sheet = "profiles" }) { Box(Modifier.size(26.dp).clip(CircleShape).background(Color(p.color)), Alignment.Center) { Text(p.name.take(1).uppercase(), color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.SemiBold) } }
    Line("mask", "New private tab", run = shut { Tabs.open(private = true) })
    Line("bookmarks", "Bookmarks", run = { Ui.go("bookmarks") }); Line("clock", "History", run = { Ui.go("history") })
    Line("download", "Downloads", run = { Ui.go("downloads") }) { if (Downloads.active > 0) Text("${Downloads.active}", color = P.accent, fontWeight = FontWeight.SemiBold) }
    Line("vpn", "VPN", run = { Ui.go("vpn") }) { Text(when (Vpn.status) { "on" -> Vpn.nameOf(Vpn.country).ifEmpty { "On" }; "off" -> "Off"; "error" -> "Not connected"; else -> "Connecting" }, color = if (Vpn.status == "on") P.good else P.dim, fontSize = 14.sp) }
    if (site) {
        Line("media", "Download a video from this page", run = shut { Video.choose(t.url, "") })
        Line("search", "Find on this page", run = shut { Ui.finding = true })
        Line("translate", if (t.translated) "Show the original page" else "Translate to English", run = shut { t.translate(!t.translated) })
        Line("desktop", "Computer version", run = { t.desktopSite(!t.desktop) }) { Switch(t.desktop, { t.desktopSite(it) }) }
        if (t.playing) Line("pip", "Small window", run = shut { Ui.activity?.pip() })
        Line("pdf", "Save as PDF", run = shut { t.session?.saveAsPdf()?.accept({ s -> if (s != null) Downloads.withStorage { Downloads.keep(Downloads.clean(t.name) + ".pdf", "application/pdf", s) } }, { Ui.say("This page could not be saved") }) })
    }
    Line("puzzle", "Extensions", run = { Ui.go("extensions") }); Line("settings", "Settings", run = { Ui.go("settings") })
}
@Composable private fun Big(icon: String, name: String, on: Boolean, run: () -> Unit, lit: Boolean = false) = Column(Modifier.clip(RoundedCornerShape(14.dp)).clickable(on, role = Role.Button, onClick = run).padding(horizontal = 9.dp, vertical = 9.dp), horizontalAlignment = Alignment.CenterHorizontally) { val c = (if (lit) P.accent else P.text).copy(alpha = if (on) 1f else .35f); Ico(icon, 23.dp, c); Text(name, Modifier.padding(top = 4.dp), color = c, fontSize = 12.sp) }

@Composable private fun SitePanel(t: Tab) {
    val trust = remember(t.url) { Rules.trust(t.url) }; val h = t.host; val v = Store.version; val l = remember(v, h) { Store.permits().filter { it.host == h } }
    Row(Modifier.padding(horizontal = 18.dp, vertical = 4.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) { Mark(h, 34.dp); Column { Text(h, color = P.text, fontSize = 18.sp, fontWeight = FontWeight.SemiBold); if (t.issuer.isNotEmpty() && t.secure) Text("Checked by ${t.issuer}", color = P.dim, fontSize = 12.sp) } }
    Line(when (trust.level) { "known" -> "trusted"; "danger" -> "warn"; "secure" -> "lock"; else -> "info" }, when (trust.level) { "known" -> "Trusted site"; "danger" -> "Be careful"; "secure" -> "Private connection"; else -> "Local page" }, trust.text, lines = 2, tint = when (trust.level) { "known" -> P.good; "danger" -> P.bad; else -> P.dim })
    Line("shield", "Ads and trackers", if (Engine.hasAdBlocker) "uBlock Origin is on. Tap for this site's controls." else "The ad blocker is off.", lines = 2, tint = P.accent, run = { Ui.sheet = ""; Engine.actions[AD_BLOCKER]?.click() ?: Ui.go("extensions") })
    if (l.isNotEmpty()) { Head("Permissions"); l.forEach { PermitLine(it, it.kind.replaceFirstChar { c -> c.uppercase() }) } }
    Line("trash", "Clear this site's data", "Signs you out of it.", run = { Ui.sheet = ""; Engine.runtime.storageController.clearDataFromBaseDomain(h.split('.').takeLast(2).joinToString("."), StorageController.ClearFlags.ALL).accept({ Ui.say("Cleared"); t.session?.reload() }, {}) })
}
@Composable private fun Profiles() {
    Text("Profiles", Modifier.padding(horizontal = 18.dp), color = P.text, fontSize = 18.sp, fontWeight = FontWeight.SemiBold); Text("Each has its own sign-ins, bookmarks, history and passwords.", Modifier.padding(horizontal = 18.dp, vertical = 4.dp), color = P.dim, fontSize = 13.sp)
    Prefs.profiles.forEach { p -> val now = p.id == Prefs.profile
        Row(Modifier.fillMaxWidth().clickable(role = Role.Button) { Ui.home(); Tabs.switchProfile(p.id) }.padding(start = 18.dp, end = 4.dp).height(56.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) {
            Box(Modifier.size(34.dp).clip(CircleShape).background(Color(p.color)), Alignment.Center) { Text(p.name.take(1).uppercase(), color = Color.White, fontWeight = FontWeight.SemiBold) }
            Text(p.name, Modifier.weight(1f), color = P.text, fontSize = 15.sp); if (now) Ico("check", 20.dp, P.accent)
            Tap("pencil", "Rename ${p.name}", size = 18.dp, tint = P.dim) { Ui.ask(Ask("Name of the profile", yes = "Save", fields = listOf(Ask.Field("", p.name))) { a -> if (a.texts[0].isNotBlank()) Prefs.profiles = Prefs.profiles.map { if (it.id == p.id) it.copy(name = a.texts[0].trim().take(30)) else it } }) }
            if (p.id != "default" && !now) Tap("trash", "Delete ${p.name}", size = 18.dp, tint = P.dim) { Ui.ask(Ask("Delete ${p.name}?", "Its bookmarks, history, passwords and sign-ins are deleted.", yes = "Delete", icon = "trash") { Engine.runtime.storageController.clearDataForSessionContext(p.id); Store.removeProfile(p.id); java.io.File(app.filesDir, "tabs-${p.id}.json").delete(); Prefs.profiles = Prefs.profiles.filter { it.id != p.id } }) }
        }
    }
    Line("plus", "Add a profile", tint = P.accent, run = { Ui.ask(Ask("New profile", yes = "Add", icon = "users", fields = listOf(Ask.Field("Name"))) { a -> val n = a.texts[0].trim().take(30).ifEmpty { "Profile" }; val c = listOf(0xFF0B7285, 0xFF9C36B5, 0xFF2B8A3E, 0xFFD9480F, 0xFF1864AB, 0xFFA61E4D); val p = Profile("p" + System.currentTimeMillis().toString(36), n, c[Prefs.profiles.size % c.size]); Prefs.profiles = Prefs.profiles + p; Ui.home(); Tabs.switchProfile(p.id) }) })
}

/** The download choices for a video: the best picture first. */
@Composable private fun VideoPanel(l: Look) {
    val c = l.clip
    fun take(h: Int, audio: String) { Ui.look = null; Downloads.withStorage { Downloads.video(l.url, c!!.title, h, audio, login = l.login) } }
    Text(c?.title ?: "Download video", Modifier.padding(horizontal = 18.dp), color = P.text, fontSize = 17.sp, fontWeight = FontWeight.SemiBold, maxLines = 2, overflow = TextOverflow.Ellipsis)
    when {
        c != null -> {
            c.qualities.forEachIndexed { i, q -> Line("media", if (q.height > 0) "${q.height}p" else "Video", size(q.size), tint = if (i == 0) P.accent else P.dim, run = { take(q.height, "") }) { if (i == 0) Text("Best", Modifier.clip(RoundedCornerShape(7.dp)).background(P.accent).padding(horizontal = 9.dp, vertical = 3.dp), color = P.onAccent, fontSize = 12.sp, fontWeight = FontWeight.SemiBold) } }
            Line("music", "Sound only, MP3", size(c.sound), run = { take(0, "mp3") })
        }
        l.error.isNotEmpty() -> {
            Text(l.error, Modifier.padding(18.dp), color = P.text, fontSize = 14.sp)
            if (l.signIn) Line("key", "Use my sign-in on this site", "Your cookies for this site go only to the site itself.", lines = 2, run = { l.login = true; Video.find(l) })
            if (l.src.startsWith("http")) Line("download", "Save the video file as it is", run = { Ui.look = null; Downloads.link(l.src, l.url) })
            Line("reload", "Try again", run = { Video.find(l) })
        }
        else -> Row(Modifier.padding(18.dp), Arrangement.spacedBy(14.dp), Alignment.CenterVertically) { CircularProgressIndicator(Modifier.size(22.dp), strokeWidth = 2.dp); Text("Looking for qualities. The first time takes longer.", color = P.dim, fontSize = 14.sp) }
    }
    if (l.hasList) { val p = l.list
        Head(if (p != null) "Whole playlist, ${p.videos.size} videos" else l.listError.ifEmpty { "Reading the playlist" })
        if (p != null) { Line("tabs", "All in the best quality", p.title, run = { Ui.look = null; Video.saveList(p, 0, "") }); Line("tabs", "All in 720p", "Smaller files", run = { Ui.look = null; Video.saveList(p, 720, "") }); Line("music", "All as MP3", run = { Ui.look = null; Video.saveList(p, 0, "mp3") }) }
    }
}

@Composable private fun HeldPanel(h: Held, t: Tab?) {
    fun shut(f: () -> Unit): () -> Unit = { Ui.held = null; f() }
    val private = t?.isPrivate == true; val picture = h.type == ContextElement.TYPE_IMAGE && h.src.startsWith("http")
    Text(h.text.ifBlank { shortHost(h.link.ifEmpty { h.src }) }, Modifier.padding(horizontal = 18.dp), color = P.text, fontSize = 15.sp, fontWeight = FontWeight.Medium, maxLines = 2, overflow = TextOverflow.Ellipsis)
    Text(h.link.ifEmpty { h.src }, Modifier.padding(horizontal = 18.dp, vertical = 4.dp), color = P.dim, fontSize = 12.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
    if (h.link.startsWith("http")) {
        Line("tab", "Open in a new tab", run = shut { Tabs.open(h.link, private, false); Ui.say("Opened behind this page", "Show") { Tabs.all.lastOrNull { it.url == h.link }?.let(Tabs::select) } })
        Line("mask", "Open in a private tab", run = shut { Tabs.open(h.link, true) }); Line("link", "Copy the link", run = shut { copy(h.link) }); Line("share", "Share the link", run = shut { share(h.link) }); Line("download", "Download the link", run = shut { Downloads.link(h.link, t?.url.orEmpty()) })
    }
    if (picture) {
        Line("image", "Open the picture", run = shut { Tabs.open(h.src, private) })
        // A blurred picture must not be seen by saving it, so saving needs the picture to pass the same check.
        Line("download", "Save the picture", run = shut { val save = { Downloads.link(h.src, t?.url.orEmpty()) }; if (!Prefs.blur) save() else Engine.isSafe(h.src) { ok -> if (ok) save() else Ui.pin("This picture is blurred") { save() } } })
    }
    if (h.type == ContextElement.TYPE_VIDEO && h.src.startsWith("http")) Line("download", "Save the video file", run = shut { Downloads.link(h.src, t?.url.orEmpty()) })
}
