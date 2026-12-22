package com.rapid.browser

import android.app.Notification
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.media.MediaScannerConnection
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.IBinder
import android.os.PowerManager
import android.webkit.MimeTypeMap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.FileProvider
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import org.mozilla.geckoview.WebResponse
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

class Files : FileProvider()

/** One piece of a file: bytes from..to, of which everything before `at` is on disk. */
class Piece(val from: Long, @Volatile var to: Long, @Volatile var at: Long = from, @Volatile var busy: Boolean = false)

class Item(val id: Long, val kind: String, var url: String, name: String) {
    var name by mutableStateOf(name)
    var state by mutableStateOf("wait")      // wait, run, join, pause, net, done, error, cancel
    var note by mutableStateOf("")
    var size by mutableLongStateOf(0)
    var got by mutableLongStateOf(0)
    var speed by mutableLongStateOf(0)
    var lines by mutableIntStateOf(0)
    var mime = ""
    var tag = ""                             // proves that the file on the server is still the same
    var cookie = ""; var agent = ""; var referer = ""
    var at = System.currentTimeMillis()
    var height = 0; var audio = ""; var group = ""; var login = false
    val pieces = CopyOnWriteArrayList<Piece>()
    @Volatile var stop = false
    @Volatile var running = false
    val live get() = state in LIVE
    val dir get() = File(Downloads.folder, group).also { it.mkdirs() }
    val file get() = File(dir, name)
    val part get() = File(dir, "$name.part")
    val percent get() = if (size > 0) (got * 100 / size).toInt().coerceIn(0, 100) else 0

    fun json() = JSONObject().put("kind", kind).put("url", url).put("name", name).put("state", state).put("note", note).put("size", size).put("got", got).put("mime", mime).put("tag", tag)
        .put("secret", if (cookie.isEmpty()) "" else Vault.seal(cookie)).put("agent", agent).put("referer", referer).put("at", at).put("height", height).put("audio", audio).put("group", group).put("login", login)
        .put("pieces", JSONArray(pieces.map { JSONArray(listOf(it.from, it.to, it.at)) }))
    fun save() = Store.saveDownload(id, json().toString())
    companion object {
        val LIVE = setOf("wait", "run", "join", "net")
        fun read(id: Long, s: String): Item = JSONObject(s).run {
            Item(id, getString("kind"), getString("url"), getString("name")).also { i ->
                i.state = getString("state"); i.note = optString("note"); i.size = getLong("size"); i.got = getLong("got"); i.mime = optString("mime"); i.tag = optString("tag")
                i.cookie = optString("secret").let { if (it.isEmpty()) "" else Vault.open(it).orEmpty() }; i.agent = optString("agent"); i.referer = optString("referer"); i.at = getLong("at"); i.height = optInt("height"); i.audio = optString("audio"); i.group = optString("group"); i.login = optBoolean("login")
                getJSONArray("pieces").let { a -> for (k in 0 until a.length()) a.getJSONArray(k).let { p -> i.pieces += Piece(p.getLong(0), p.getLong(1), p.getLong(2)) } }
            }
        }
    }
}

/** The download manager: several connections per file, pause and resume that survive a restart, and carrying on after the network returns. */
object Downloads {
    val list = mutableStateListOf<Item>()
    val folder: File get() = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Rapid").also { it.mkdirs() }
    val active get() = list.count { it.live }
    private const val FILES_AT_ONCE = 3
    private const val VIDEOS_AT_ONCE = 2
    private const val MOST = 16
    private const val SMALLEST = 1L shl 20
    private var ids = System.currentTimeMillis()

    fun start() {
        Store.downloads().forEach { (id, s) -> runCatching { Item.read(id, s) }.getOrNull()?.let { list += it } }
        // Whatever was running when the app was closed carries on.
        list.filter { it.live }.forEach { it.state = "wait" }
        later(2500) { pump() }
        app.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { later(1500) { list.filter { it.state == "net" }.forEach { it.state = "wait" }; pump() } }
        })
    }

    private val HEAD = Regex("filename\\*\\s*=\\s*(?:UTF-8|utf-8)''([^;]+)|filename\\s*=\\s*\"((?:[^\"\\\\]|\\\\.)*)\"|filename\\s*=\\s*([^;]+)", RegexOption.IGNORE_CASE)
    fun nameFor(url: String, disposition: String, mime: String): String {
        val m = HEAD.findAll(disposition).sortedByDescending { it.groupValues[1].isNotEmpty() }.firstOrNull()
        val raw = m?.let { decode(it.groupValues[1]).ifEmpty { it.groupValues[2].ifEmpty { it.groupValues[3] } } }?.trim().orEmpty().ifEmpty { decode(url.substringBefore('?').substringBefore('#').trimEnd('/').substringAfterLast('/')) }
        var n = clean(raw).ifEmpty { "download" }
        val type = mime.substringBefore(';').trim()
        if (!Regex("\\.[A-Za-z0-9]{1,8}$").containsMatchIn(n)) MimeTypeMap.getSingleton().getExtensionFromMimeType(type)?.let { n += ".$it" }
        return n
    }
    fun clean(s: String) = s.replace(Regex("[\\\\/:*?\"<>|\\p{Cntrl}]"), " ").replace(Regex("\\s+"), " ").trim().trimStart('.').let { if (it.length > 120) it.take(100).trim() + it.takeLast(12).substringAfterLast('.', "").let { e -> if (e.isEmpty()) "" else ".$e" } else it }
    private fun free(name: String, group: String): String {
        val dir = File(folder, group); val base = name.substringBeforeLast('.', name); val end = name.substringAfterLast('.', "").let { if (it.isEmpty() || base == name) "" else ".$it" }
        var n = name; var i = 1
        while (File(dir, n).exists() || File(dir, "$n.part").exists() || list.any { it.name == n && it.group == group && it.state != "done" }) n = "$base (${i++})$end"
        return n
    }

    /** The engine met something that is not a page. */
    fun fromPage(t: Tab, r: WebResponse) {
        val head = { n: String -> r.headers.entries.find { it.key.equals(n, true) }?.value.orEmpty() }
        val type = head("content-type"); val length = head("content-length").toLongOrNull() ?: 0
        if (Rules.badUrl(r.uri)) { r.body?.close(); return }
        if ("xpinstall" in type || r.uri.substringBefore('?').endsWith(".xpi")) { r.body?.close(); Engine.runtime.webExtensionController.install(r.uri).accept({ Engine.refreshExtensions() }, { Ui.say("This extension could not be added") }); return }
        val name = nameFor(r.uri, head("content-disposition"), type)
        withStorage {
            if (!r.uri.startsWith("http")) { fromStream(name, type, length, r.uri, r.body); return@withStorage }
            Engine.headersFor(r.uri) { cookie, agent, _ -> add(r.uri, name, type, length, cookie, agent, if (t.isPrivate) "" else t.url, r.body) }
        }
    }
    fun withStorage(f: () -> Unit) = if (Build.VERSION.SDK_INT < 30) Ui.system(listOf(android.Manifest.permission.WRITE_EXTERNAL_STORAGE)) { if (it) f() else Ui.say("Downloads need the storage permission") } else f()

    /** A link chosen by the person. */
    fun link(url: String, page: String) = withStorage { if (Rules.badUrl(url)) Ui.say("An adult site was blocked") else Engine.headersFor(url) { c, a, _ -> add(url, nameFor(url, "", ""), "", 0, c, a, page, null) } }

    fun add(url: String, name: String, mime: String, size: Long, cookie: String, agent: String, referer: String, body: InputStream?) {
        // The same file, not finished before: carry on with the new address instead of starting again.
        val old = list.find { it.kind == "file" && it.state in setOf("pause", "error", "net") && (it.url == url || (size > 0 && it.size == size && it.name.substringBeforeLast('.').startsWith(name.substringBeforeLast('.').take(20)))) }
        if (old != null) { old.url = url; old.cookie = cookie; old.agent = agent; old.referer = referer; body?.close(); resume(old); Ui.say("Carrying on: ${old.name}"); return }
        val i = Item(++ids, "file", url, free(name, "")).apply { this.mime = mime; this.size = size; this.cookie = cookie; this.agent = agent.ifEmpty { Net.AGENT }; this.referer = referer }
        i.spare = body
        put(i); Ui.say("Downloading ${i.name}", "Show") { Ui.go("downloads") }
    }
    private var Item.spare: InputStream?
        get() = spares[id]
        set(v) { if (v != null) spares[id] = v else spares.remove(id) }
    private val spares = java.util.concurrent.ConcurrentHashMap<Long, InputStream>()

    /** Saves something Rapid made itself, such as a PDF of a page. */
    fun keep(name: String, mime: String, body: InputStream) = fromStream(name, mime, 0, "", body)
    private fun fromStream(name: String, mime: String, size: Long, url: String, body: InputStream?) {
        body ?: return Ui.say("This file could not be saved")
        val i = Item(++ids, "once", url.take(100), free(name, "")).apply { this.mime = mime; this.size = size }
        i.spare = body; put(i); Ui.say("Downloading ${i.name}", "Show") { Ui.go("downloads") }
    }
    fun video(url: String, title: String, height: Int, audio: String, group: String = "", login: Boolean = false, quiet: Boolean = false) {
        val same = list.find { it.kind == "video" && it.url == url && it.height == height && it.audio == audio && it.state != "cancel" }
        if (same != null && (same.state != "done" || same.file.exists())) { if (!same.live && same.state != "done") resume(same); if (!quiet) Ui.say(if (same.state == "done") "Already saved" else "Carrying on"); return }
        val i = Item(++ids, "video", url, free(clean(title).ifEmpty { "Video" } + if (audio.isEmpty()) ".mp4" else ".$audio", clean(group))).apply { this.height = height; this.audio = audio; this.group = clean(group); this.login = login; mime = if (audio.isEmpty()) "video/mp4" else "audio/mpeg" }
        put(i); if (!quiet) Ui.say("Downloading ${i.name}", "Show") { Ui.go("downloads") }
    }
    /** Progress is shown in a notification, so the first download asks for that. */
    private fun askNotices() { if (Prefs.welcomed || Build.VERSION.SDK_INT < 33) return; Prefs.welcomed = true; later(600) { Ui.system(listOf(android.Manifest.permission.POST_NOTIFICATIONS)) {} } }
    private fun put(i: Item) { list.add(0, i); i.save(); pump(); askNotices() }

    /** Starts waiting downloads, a few at a time. */
    fun pump() {
        for (kind in listOf("file", "video")) {
            val room = (if (kind == "video") VIDEOS_AT_ONCE else FILES_AT_ONCE) - list.count { (it.kind == "video") == (kind == "video") && it.running }
            list.filter { it.state == "wait" && !it.running && (it.kind == "video") == (kind == "video") }.sortedBy { it.id }.take(maxOf(0, room)).forEach(::go)
        }
        DownloadService.refresh()
    }
    private fun go(i: Item) {
        i.stop = false; i.running = true; i.state = "run"; i.note = ""
        Thread({
            val end = try { when (i.kind) { "video" -> Video.save(i); "once" -> { whole(i, i.spare ?: throw IOException("This file has to be downloaded again from its page.")); finish(i) }; else -> { fetch(i); finish(i) } }; "done" }
            catch (e: Throwable) {
                if (i.stop) null else { note("Download stopped", e); i.speed = 0
                    if (!online()) "net" else { i.note = (e as? IOException)?.message?.takeIf { it.length < 140 && ' ' in it } ?: "This download stopped. Try again."; "error" } }
            }
            i.spare?.runCatching { close() }; i.spare = null
            onMain { i.running = false; i.lines = 0; i.speed = 0; if (end != null) i.state = end; i.save(); if (end == "done") DownloadService.finished(i); if (i.state == "cancel") wipe(i); pump() }
        }, "download-${i.id}").start()
    }
    private fun online() = app.getSystemService(ConnectivityManager::class.java).activeNetwork != null

    fun pause(i: Item) { i.stop = true; i.state = "pause"; if (i.kind == "video") Video.stop(i); i.save(); DownloadService.refresh() }
    fun resume(i: Item) { if (i.live) return; i.state = "wait"; i.note = ""; i.save(); if (!i.running) pump() }
    fun cancel(i: Item) { i.stop = true; i.state = "cancel"; if (i.kind == "video") Video.stop(i); if (!i.running) wipe(i); DownloadService.refresh() }
    private fun wipe(i: Item) { i.part.delete(); Video.folder(i.id).deleteRecursively(); list.remove(i); Store.deleteDownload(i.id) }
    /** Takes it off the list; the file itself stays unless asked. */
    fun remove(i: Item, file: Boolean) { if (i.live) return cancel(i); if (file) i.file.delete(); wipe(i) }

    private fun finish(i: Item) {
        if (i.stop) throw IOException("stopped")
        if (!i.part.renameTo(i.file)) throw IOException("The finished file could not be put in the Downloads folder.")
        i.size = i.file.length(); i.got = i.size; i.pieces.clear()
        shown(i)
    }
    fun shown(i: Item) { MediaScannerConnection.scanFile(app, arrayOf(i.file.path), null, null) }

    private fun request(i: Item, range: String?, same: Boolean = true) = Request.Builder().url(i.url).header("User-Agent", i.agent.ifEmpty { Net.AGENT }).header("Accept", "*/*").header("Accept-Encoding", "identity").apply {
        if (i.cookie.isNotEmpty()) header("Cookie", i.cookie)
        if (i.referer.startsWith("http")) header("Referer", i.referer)
        if (range != null) { header("Range", range); if (same && i.tag.isNotEmpty() && !i.tag.startsWith("W/")) header("If-Range", i.tag) }
    }.build()

    private fun fetch(i: Item) {
        // Ask for the first part: the answer shows whether the server can send pieces, and how long the file is.
        val probe = Net.files.newCall(request(i, "bytes=0-0", false)).execute()
        val total = Regex("/(\\d+)$").find(probe.header("Content-Range").orEmpty())?.groupValues?.get(1)?.toLong() ?: 0
        val tag = probe.header("ETag") ?: probe.header("Last-Modified").orEmpty(); val pieces = probe.code == 206 && total > 0
        val bad = probe.code !in listOf(200, 206) || (i.mime.isNotEmpty() && !i.mime.startsWith("text/html") && probe.header("Content-Type").orEmpty().startsWith("text/html"))
        val code = probe.code
        if (pieces || bad) probe.close()
        if (bad) {
            val s = i.spare
            // The link works only once: use the answer the page already got.
            if (s != null && i.got == 0L) return whole(i, s)
            throw IOException(when (code) { 401, 403, 404, 410, 200 -> "The link has expired. Tap the download again on its page and it carries on from here."; else -> "The server answered with error $code." })
        }
        if (!pieces) { i.pieces.clear(); i.got = 0; probe.body.contentLength().let { if (it > 0) i.size = it }; return whole(i, probe.body.byteStream()) }
        i.spare?.runCatching { close() }; i.spare = null
        if (i.pieces.isEmpty() || i.size != total || i.tag != tag || !i.part.exists()) {
            i.pieces.clear(); i.size = total; i.tag = tag; i.got = 0; i.part.delete()
            val n = minOf(8, maxOf(1, (total / SMALLEST).toInt()))
            for (k in 0 until n) i.pieces += Piece(total * k / n, total * (k + 1) / n - 1)
        }
        if (folder.usableSpace < total - i.got + (20 shl 20)) throw IOException("There is not enough free space on this phone.")
        RandomAccessFile(i.part, "rw").use { f -> f.setLength(total); Crew(i, f.channel).run() }
    }

    /** Several connections at work on one file. A connection that finishes takes over half of the longest piece left. */
    private class Crew(val i: Item, val out: FileChannel) {
        val alive = AtomicInteger(); val done = AtomicLong(i.pieces.sumOf { it.at - it.from }); @Volatile var trouble: IOException? = null
        @Volatile var most = 8; private var eased = 0L; private var calm = 0
        // Nobody is at work yet, so no piece may still be marked as taken from before a pause.
        init { i.pieces.forEach { it.busy = false } }
        private fun left() = i.pieces.any { it.at <= it.to }
        @Synchronized fun next(): Piece? {
            if (i.stop) return null
            i.pieces.firstOrNull { !it.busy && it.at <= it.to }?.let { it.busy = true; return it }
            val long = i.pieces.filter { it.busy }.maxByOrNull { it.to - it.at } ?: return null
            if (long.to - long.at < 2 * SMALLEST) return null
            val mid = long.at + (long.to - long.at) / 2
            return Piece(mid + 1, long.to, busy = true).also { long.to = mid; i.pieces += it }
        }
        /** Fewer connections after a failure, but one short cut that hits all of them counts once. */
        @Synchronized private fun ease(e: IOException) {
            trouble = e; calm = 0; val now = System.nanoTime()
            if (eased == 0L || now - eased > 3_000_000_000) { eased = now; most = maxOf(1, minOf(most, alive.get()) - 1) }
        }
        private fun worker() {
            alive.incrementAndGet()
            Thread({
                try {
                    var p = next()
                    while (p != null && !i.stop) { try { piece(p) } finally { p.busy = false }; if (alive.get() > most) break; p = next() }
                } catch (e: IOException) { ease(e) } finally { alive.decrementAndGet() }
            }, "piece-${i.id}").start()
        }
        private fun piece(p: Piece) {
            var tries = 0
            while (p.at <= p.to && !i.stop) try {
                Net.files.newCall(request(i, "bytes=${p.at}-${p.to}")).execute().use { r ->
                    if (r.code == 200) throw IOException("The file on the server has changed. Start it again.")
                    if (r.code != 206) throw IOException("The server answered with error ${r.code}.")
                    val s = r.body.byteStream(); val b = ByteArray(64 * 1024)
                    while (!i.stop && p.at <= p.to) {
                        val n = s.read(b, 0, minOf(b.size.toLong(), p.to - p.at + 1).toInt()); if (n < 0) throw IOException("The connection was cut.")
                        val w = ByteBuffer.wrap(b, 0, n); var at = p.at; while (w.hasRemaining()) at += out.write(w, at)
                        p.at = at; done.addAndGet(n.toLong()); tries = 0
                    }
                }
            } catch (e: IOException) { if (i.stop) return; if (++tries > 5 || (tries > 1 && alive.get() > 1)) throw e; Thread.sleep(400L * tries * tries) }
        }
        fun run() {
            repeat(minOf(most, maxOf(1, i.pieces.count { it.at <= it.to }))) { worker() }
            var last = done.get(); var t = System.nanoTime(); var best = 0L; var ticks = 0; var dead = 0
            while (true) {
                Thread.sleep(500)
                val now = System.nanoTime(); val d = done.get(); val v = ((d - last) * 1e9 / (now - t)).toLong(); last = d; t = now
                val smooth = if (i.speed == 0L) v else (i.speed * 3 + v) / 4
                onMain { i.got = d; i.speed = smooth; i.lines = alive.get() }
                if (i.stop) { while (alive.get() > 0) Thread.sleep(50); i.got = done.get(); return }
                if (!left()) break
                if (++ticks % 4 == 0) Store.saveDownload(i.id, i.json().toString())
                // More connections are added only while that makes it faster.
                if (ticks % 6 == 0 && trouble == null && most < MOST && smooth > best * 1.12) { best = smooth; most += 4 }
                // After ten quiet seconds one more connection is tried again.
                if (trouble != null && v > 0 && ++calm >= 20) { calm = 0; if (most < MOST) most++ }
                if (alive.get() < most && next(true)) worker()
                if (alive.get() == 0) { if (++dead > 6) throw trouble ?: IOException("The server stopped answering."); Thread.sleep(1000L * dead); worker() } else if (v > 0) dead = 0
            }
            while (alive.get() > 0) Thread.sleep(20)
            out.force(true)
        }
        /** Whether there is work for one more connection. */
        @Synchronized private fun next(@Suppress("UNUSED_PARAMETER") look: Boolean) = i.pieces.any { !it.busy && it.at <= it.to } || i.pieces.any { it.busy && it.to - it.at >= 2 * SMALLEST }
    }

    /** One connection from start to end, for servers that cannot send pieces. */
    private fun whole(i: Item, s: InputStream) {
        i.got = 0; var last = 0L; var t = System.nanoTime(); var got = 0L
        s.use { input -> i.part.outputStream().use { o ->
            val b = ByteArray(64 * 1024)
            while (!i.stop) {
                val n = input.read(b); if (n < 0) break
                o.write(b, 0, n); got += n
                val now = System.nanoTime(); if (now - t > 500_000_000) { val v = ((got - last) * 1e9 / (now - t)).toLong(); val g = got; last = got; t = now; onMain { i.got = g; i.speed = v; i.lines = 1 } }
            }
        } }
        if (!i.stop && i.size > 0 && got < i.size && i.kind == "file") throw IOException("The connection was cut.")
    }

    fun open(c: Context, i: Item) {
        if (!i.file.exists()) return Ui.say("The file is no longer there")
        val uri = FileProvider.getUriForFile(c, "com.rapid.browser.files", i.file)
        val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(i.name.substringAfterLast('.').lowercase()) ?: i.mime.substringBefore(';').ifEmpty { "*/*" }
        runCatching { c.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) }.onFailure { Ui.say("No app on this phone opens this kind of file") }
    }
    fun share(c: Context, i: Item) {
        if (!i.file.exists()) return Ui.say("The file is no longer there")
        val uri = FileProvider.getUriForFile(c, "com.rapid.browser.files", i.file)
        c.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType(i.mime.substringBefore(';').ifEmpty { "*/*" }).putExtra(Intent.EXTRA_STREAM, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION), null))
    }
}

fun size(n: Long): String = when { n <= 0 -> ""; n < 1_000_000 -> "${maxOf(1, n / 1000)} KB"; n < 1_000_000_000 -> "%.1f MB".format(n / 1e6); else -> "%.2f GB".format(n / 1e9) }

/** Keeps downloads going while Rapid is not on the screen. */
class DownloadService : Service() {
    private var lock: PowerManager.WakeLock? = null
    override fun onBind(i: Intent?): IBinder? = null
    override fun onCreate() { super.onCreate(); here = this; lock = getSystemService(PowerManager::class.java).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "rapid:downloads").apply { acquire(6 * 3600_000L) } }
    override fun onDestroy() { here = null; lock?.takeIf { it.isHeld }?.release(); main.removeCallbacks(tick); super.onDestroy() }
    override fun onStartCommand(i: Intent?, flags: Int, id: Int): Int {
        show()
        if (i?.action == "pause") Downloads.list.filter { it.live }.forEach(Downloads::pause)
        main.removeCallbacks(tick); main.post(tick)
        return START_NOT_STICKY
    }
    // The system limits this kind of work to some hours a day; the rest waits for the next opening.
    override fun onTimeout(startId: Int, fgsType: Int) { Downloads.list.filter { it.live }.forEach(Downloads::pause); stopSelf() }
    private fun show() {
        val l = Downloads.list.filter { it.live }; val all = l.sumOf { it.size }; val got = l.sumOf { it.got }
        val open = PendingIntent.getActivity(this, 1, Intent(this, MainActivity::class.java).setAction("downloads"), PendingIntent.FLAG_IMMUTABLE)
        val pause = PendingIntent.getService(this, 2, Intent(this, DownloadService::class.java).setAction("pause"), PendingIntent.FLAG_IMMUTABLE)
        val n = NotificationCompat.Builder(this, "downloads").setSmallIcon(R.drawable.note).setOngoing(true).setOnlyAlertOnce(true).setContentIntent(open).setColor(0xFF0B7285.toInt())
            .setContentTitle(if (l.size == 1) l[0].name else "${l.size} downloads").setContentText(listOf(size(got) + if (all > 0) " of ${size(all)}" else "", size(l.sumOf { it.speed }).let { if (it.isEmpty()) "" else "$it/s" }).filter { it.isNotBlank() }.joinToString(", "))
            .setProgress(100, if (all > 0) (got * 100 / all).toInt() else 0, all <= 0).addAction(0, "Pause", pause).build()
        try { ServiceCompat.startForeground(this, 11, n, if (Build.VERSION.SDK_INT >= 29) android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0) } catch (e: Exception) { note("Download notice", e) }
    }
    private val tick = object : Runnable { override fun run() { if (Downloads.active == 0) { stopForeground(STOP_FOREGROUND_REMOVE); stopSelf() } else { show(); main.postDelayed(this, 1000) } } }
    companion object {
        private var here: DownloadService? = null
        fun refresh() { if (Downloads.active > 0 && here == null) runCatching { app.startForegroundService(Intent(app, DownloadService::class.java)) }.onFailure { note("Downloads go on without a notice", it) } }
        fun finished(i: Item) {
            Ui.say("Saved ${i.name}", "Open") { Ui.activity?.let { a -> Downloads.open(a, i) } }
            if (Ui.visible) return
            val open = PendingIntent.getActivity(app, 1, Intent(app, MainActivity::class.java).setAction("downloads"), PendingIntent.FLAG_IMMUTABLE)
            val n: Notification = NotificationCompat.Builder(app, "finished").setSmallIcon(R.drawable.note).setContentTitle(i.name).setContentText("Download finished").setContentIntent(open).setAutoCancel(true).setColor(0xFF0B7285.toInt()).build()
            app.getSystemService(android.app.NotificationManager::class.java).notify(i.id.toInt(), n)
        }
    }
}
