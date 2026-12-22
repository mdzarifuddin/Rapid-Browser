package com.rapid.browser

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap

class Quality(val height: Int, val size: Long)
class Clip(val url: String, val title: String, val qualities: List<Quality>, val sound: Long)
class PlayList(val title: String, val videos: List<Pair<String, String>>)

/** What the download panel shows for the video that was tapped. */
class Look(val url: String, val src: String) {
    var clip by mutableStateOf<Clip?>(null)
    var error by mutableStateOf("")
    var signIn by mutableStateOf(false)
    var login = false
    var list by mutableStateOf<PlayList?>(null)
    var listError by mutableStateOf("")
    val hasList = Video.isPlaylist(url)
}

/** Finds and saves videos with the open-source yt-dlp, which ships inside the app. It cannot open copy-protected video, and Rapid does not try to. */
object Video {
    private var set = false
    private const val SIGN_IN = "The site asks you to sign in for this video."
    private val seen = ConcurrentHashMap<String, Pair<Long, Clip>>()
    fun folder(id: Long) = File(app.getExternalFilesDir(null) ?: app.filesDir, "video/$id")
    @Synchronized private fun ready() {
        if (set) return
        YoutubeDL.getInstance().init(app); FFmpeg.getInstance().init(app); set = true
    }
    /** Video sites change often, so a newer tool is fetched every three days, but not while a video is being saved. */
    fun update(now: Boolean = false, f: (String) -> Unit = {}) = background {
        if (!now && System.currentTimeMillis() - Prefs.videoToolChecked < 3 * 86_400_000L) return@background
        if (Downloads.list.any { it.kind == "video" && it.running }) return@background
        ready()
        val r = runCatching { YoutubeDL.getInstance().updateYoutubeDL(app, YoutubeDL.UpdateChannel.STABLE) }
        if (r.isSuccess) onMain { Prefs.videoToolChecked = System.currentTimeMillis() } else note("Video tool update", r.exceptionOrNull())
        onMain { f(if (r.isSuccess) "Video tool: " + YoutubeDL.getInstance().versionName(app).orEmpty().ifEmpty { "up to date" } else "The video tool could not be updated now") }
    }

    fun isPlaylist(url: String) = Regex("(^|\\.)youtube\\.com$").containsMatchIn(hostOf(url)) && Regex("[?&]list=([^&#]+)").find(url)?.groupValues?.get(1)?.let { !it.startsWith("RD") && !it.startsWith("WL") && !it.startsWith("LL") } ?: false

    fun choose(url: String, src: String) {
        if (!url.startsWith("http") || Rules.badUrl(url)) return
        val l = Look(url, src); Ui.look = l; find(l)
    }
    fun find(l: Look) {
        l.error = ""; l.signIn = false
        val go = { cookies: String -> background {
            val r = runCatching { info(l.url, l.login, cookies) }
            onMain { r.onSuccess { l.clip = it }.onFailure { e -> l.error = e.message.orEmpty(); l.signIn = e.message == SIGN_IN && !l.login } }
        } }
        if (l.login) Engine.headersFor(l.url) { c, _, _ -> go(c) } else go("")
        if (l.hasList && l.list == null) background { val r = runCatching { list(l.url) }; onMain { r.onSuccess { l.list = it }.onFailure { l.listError = "This playlist could not be read." } } }
    }

    private fun base(url: String) = YoutubeDLRequest(url).apply {
        addOption("--ignore-config"); addOption("--no-warnings"); addOption("--socket-timeout", "20")
        Vpn.socks?.let { addOption("--proxy", "socks5h://127.0.0.1:$it") }
    }
    /** Sign-in cookies of this one site, only after the person asked to use them. Removed right after. */
    private fun jar(url: String, cookies: String): File? {
        if (cookies.isBlank()) return null
        val site = "." + hostOf(url).split('.').takeLast(2).joinToString(".")
        return File.createTempFile("c", ".txt", app.cacheDir).apply { writeText("# Netscape HTTP Cookie File\n" + cookies.split(';').mapNotNull { c -> c.trim().split('=', limit = 2).takeIf { it.size == 2 }?.let { (k, v) -> listOf(site, "TRUE", "/", "TRUE", "0", k, v).joinToString("\t") } }.joinToString("\n") + "\n") }
    }
    private fun reason(e: Throwable): IOException {
        val lines = e.message.orEmpty().trim().lines(); val line = lines.lastOrNull { it.startsWith("ERROR:") } ?: lines.last()
        note("Video tool: ${line.take(300)}")
        return IOException(when {
            Regex("DRM", RegexOption.IGNORE_CASE).containsMatchIn(line) -> "This video is copy-protected, so it cannot be saved."
            Regex("log.?in|logged|sign in|--cookies|private video|registered users|confirm your age", RegexOption.IGNORE_CASE).containsMatchIn(line) -> SIGN_IN
            Regex("Unsupported URL|no video|There is no|No media|not found", RegexOption.IGNORE_CASE).containsMatchIn(line) -> "No video was found here. Open the video on its own page and try again."
            Regex("403|429|blocked").containsMatchIn(line) -> "The site refused the request. Try again in a little while."
            else -> "This video could not be read. Try again later."
        })
    }
    private fun run(r: YoutubeDLRequest, id: String? = null, f: ((String) -> Unit)? = null): String = try { YoutubeDL.getInstance().execute(r, id) { _, _, line -> f?.invoke(line) }.out } catch (e: InterruptedException) { throw e } catch (e: Exception) { throw reason(e) }

    fun info(url: String, login: Boolean, cookies: String): Clip {
        seen["$login$url"]?.takeIf { it.first > System.currentTimeMillis() }?.let { return it.second }
        ready()
        val file = if (login) jar(url, cookies) else null
        try {
            var j = JSONObject(run(base(url).apply { addOption("--no-playlist"); addOption("--playlist-items", "1"); addOption("-J"); file?.let { addOption("--cookies", it.path) } }).let { it.substring(it.indexOf('{')) })
            j.optJSONArray("entries")?.let { j = it.optJSONObject(0) ?: throw IOException("No video was found here. Open the video on its own page and try again.") }
            if (j.optBoolean("is_live")) throw IOException("This is live now. It can be saved after it ends.")
            val a = j.optJSONArray("formats") ?: throw IOException("No video was found here. Open the video on its own page and try again.")
            val f = (0 until a.length()).map { a.getJSONObject(it) }; fun size(x: JSONObject) = x.optLong("filesize", 0).takeIf { it > 0 } ?: x.optDouble("filesize_approx", 0.0).let { if (it.isNaN()) 0 else it.toLong() }
            val picture = f.filter { it.optString("vcodec") != "none" }
            val sound = f.filter { it.optString("vcodec") == "none" && it.optString("acodec", "none").let { c -> c != "none" && c != "null" } && it.optInt("audio_channels", 2) <= 2 }.maxOfOrNull(::size) ?: 0
            var q = picture.map { it.optInt("height") }.filter { it >= 144 }.distinct().sortedDescending().take(10).map { h -> val s = picture.filter { it.optInt("height") == h }.maxOf(::size); Quality(h, if (s > 0) s + sound else 0) }
            if (q.isEmpty() && picture.isNotEmpty()) q = listOf(Quality(0, 0))
            return Clip(url, j.optString("title", "Video").take(200), q, sound).also { seen["$login$url"] = System.currentTimeMillis() + 300_000 to it }
        } finally { file?.delete() }
    }
    private fun list(url: String): PlayList {
        ready()
        val key = Regex("[?&]list=([^&#]+)").find(url)!!.groupValues[1]
        val j = JSONObject(run(base("https://www.youtube.com/playlist?list=$key").apply { addOption("--yes-playlist"); addOption("--flat-playlist"); addOption("--playlist-items", "1:500"); addOption("-J") }).let { it.substring(it.indexOf('{')) })
        val a = j.optJSONArray("entries")
        val v = (0 until (a?.length() ?: 0)).mapNotNull { a!!.optJSONObject(it) }.filter { Regex("^[\\w-]{11}$").matches(it.optString("id")) && !Regex("^(\\[(Private|Deleted) video]|null|)$").matches(it.optString("title")) }.map { "https://www.youtube.com/watch?v=" + it.getString("id") to it.getString("title") }
        if (v.isEmpty()) throw IOException("empty")
        return PlayList(j.optString("title", "Playlist").take(100), v)
    }
    fun saveList(l: PlayList, height: Int, audio: String) = Downloads.withStorage { l.videos.asReversed().forEach { (u, t) -> Downloads.video(u, t, height, audio, l.title, quiet = true) }; Ui.say("Saving ${l.videos.size} videos", "Show") { Ui.go("downloads") } }

    // ---- Saving
    fun stop(i: Item) = background { YoutubeDL.getInstance().destroyProcessById("v${i.id}") }
    fun save(i: Item) {
        ready()
        val dir = folder(i.id).also { it.mkdirs() }; var file: File? = null
        if (i.login) { val wait = java.util.concurrent.LinkedBlockingQueue<String>(); onMain { Engine.headersFor(i.url) { c, _, _ -> wait.put(c) } }; file = jar(i.url, wait.poll(5, java.util.concurrent.TimeUnit.SECONDS).orEmpty()) }
        val limit = if (i.height > 0) "[height<=${i.height}]" else ""
        val r = base(i.url).apply {
            addOption("--no-playlist"); addOption("--playlist-items", "1"); addOption("--continue"); addOption("--retries", "20"); addOption("--fragment-retries", "20"); addOption("--concurrent-fragments", "8"); addOption("--http-chunk-size", "10M"); addOption("--newline"); addOption("--no-mtime")
            addOption("--progress-template", "download:RP|%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s"); addOption("--progress-template", "postprocess:RJ|")
            addOption("-o", dir.path + "/v.%(ext)s"); file?.let { addOption("--cookies", it.path) }
            if (i.audio.isNotEmpty()) { addOption("-f", "ba/b"); addOption("-S", "channels:2"); addOption("-x"); addOption("--audio-format", i.audio); addOption("--audio-quality", "0") }
            else { addOption("-f", "bv*$limit+ba/b$limit/bv*+ba/b"); addOption("-S", "res,vcodec:h264,channels:2,acodec:m4a"); addOption("--merge-output-format", "mp4"); addOption("--remux-video", "mp4") }
        }
        var part = ""; var before = 0L; var size = 0L; var got = 0L; var shown = 0L
        try {
            run(r, "v${i.id}") { l ->
                if (l.startsWith("RJ|")) { onMain { if (i.state == "run") i.state = "join" } }
                else if (l.startsWith("RP|")) {
                    val c = l.trim().split('|'); if (c.size < 6) return@run
                    // Picture and sound arrive one after the other; they are shown as one download.
                    if (c[1] != part) { before += maxOf(size, got); part = c[1]; size = 0 }
                    got = c[2].toDoubleOrNull()?.toLong() ?: 0; size = c[3].toDoubleOrNull()?.toLong() ?: c[4].toDoubleOrNull()?.toLong() ?: 0
                    val now = System.currentTimeMillis(); if (now - shown > 300) { shown = now; val g = before + got; val s = before + size; val v = c[5].toDoubleOrNull()?.toLong() ?: 0; onMain { i.got = g; if (s > 0) i.size = maxOf(s, g); i.speed = v } }
                }
            }
        } finally { file?.delete() }
        if (i.stop) throw IOException("stopped")
        val end = if (i.audio.isEmpty()) "mp4" else i.audio
        val made = File(dir, "v.$end").takeIf { it.exists() } ?: throw IOException("This video could not be put together. Try again.")
        if (!made.renameTo(i.file)) made.copyTo(i.file, true)
        i.size = i.file.length(); i.got = i.size
        dir.deleteRecursively(); Downloads.shown(i)
    }
}
