package com.rapid.browser

import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.FileProvider
import okhttp3.Request
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

/**
 * New versions come from the same GitHub releases as the Windows app. One is downloaded in the background and checked
 * (same app, newer version, same signature), then a note offers to install it. Android always asks before installing.
 */
object Updater {
    private const val REPO = "mdzarifuddin/Rapid-Browser"
    /** The version that is downloaded and ready, or null. */
    var ready by mutableStateOf<String?>(null)
    var dismissed by mutableStateOf(false)
    private var file: File? = null
    private var busy = false

    fun start() {
        val every = 4 * 3_600_000L
        fun loop() { check(false); later(every) { loop() } }
        later(20_000) { loop() }
    }

    fun check(manual: Boolean) {
        if (busy || ready != null) { if (manual && ready != null) { dismissed = false }; return }
        busy = true
        background {
            try {
                val j = JSONObject(Net.text("https://api.github.com/repos/$REPO/releases/latest") ?: throw Exception("GitHub did not answer"))
                val v = j.getString("tag_name").removePrefix("v")
                if (!newer(v, BuildConfig.VERSION_NAME)) { if (manual) Ui.say("Rapid is up to date"); return@background }
                val assets = j.getJSONArray("assets")
                val a = (0 until assets.length()).map { assets.getJSONObject(it) }.firstOrNull { it.getString("name").endsWith("-android.apk") } ?: throw Exception("This release has no Android app")
                val dir = File(app.cacheDir, "update").apply { mkdirs() }
                dir.listFiles()?.forEach { if (it.name != "Rapid-$v.apk") it.delete() }
                val f = File(dir, "Rapid-$v.apk")
                if (f.length() != a.getLong("size")) {
                    Net.files.newCall(Request.Builder().url(a.getString("browser_download_url")).header("User-Agent", "Rapid-Browser").build()).execute().use { r ->
                        if (!r.isSuccessful) throw Exception("The download failed (${r.code})")
                        f.outputStream().use { o -> r.body.byteStream().copyTo(o) }
                    }
                }
                if (!trusted(f)) { f.delete(); throw Exception("The downloaded app is not signed like this one, so it was not kept") }
                onMain { file = f; ready = v; dismissed = false }
            } catch (e: Throwable) {
                note("Update check failed", e)
                if (manual) Ui.say("Could not check for updates: ${e.message}")
            } finally { busy = false }
        }
    }

    /** Opens Android's installer. The first time, Android asks to allow Rapid to install apps. */
    fun install() {
        val c = Ui.activity ?: return
        val f = file ?: return
        if (Build.VERSION.SDK_INT >= 26 && !c.packageManager.canRequestPackageInstalls()) {
            Ui.say("Allow Rapid to install apps, then tap Install again")
            c.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${c.packageName}")))
            return
        }
        val uri = FileProvider.getUriForFile(c, "com.rapid.browser.files", f)
        c.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    private fun newer(a: String, b: String): Boolean {
        val x = a.split('.').map { it.toIntOrNull() ?: 0 }; val y = b.split('.').map { it.toIntOrNull() ?: 0 }
        for (i in 0 until maxOf(x.size, y.size)) { val d = x.getOrElse(i) { 0 } - y.getOrElse(i) { 0 }; if (d != 0) return d > 0 }
        return false
    }

    /** The same package, a higher version, and signed with the same key as the installed app. */
    @Suppress("DEPRECATION")
    private fun trusted(f: File): Boolean {
        val pm = app.packageManager
        val flag = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val new = pm.getPackageArchiveInfo(f.path, flag) ?: return false
        val now = pm.getPackageInfo(app.packageName, flag)
        if (new.packageName != app.packageName || code(new) <= code(now)) return false
        val a = signers(new); val b = signers(now)
        return a.isNotEmpty() && a == b
    }
    @Suppress("DEPRECATION")
    private fun code(p: PackageInfo) = if (Build.VERSION.SDK_INT >= 28) p.longVersionCode else p.versionCode.toLong()
    @Suppress("DEPRECATION")
    private fun signers(p: PackageInfo): Set<String> {
        val sigs = if (Build.VERSION.SDK_INT >= 28) p.signingInfo?.apkContentsSigners else p.signatures
        return sigs.orEmpty().map { MessageDigest.getInstance("SHA-256").digest(it.toByteArray()).joinToString("") { b -> "%02x".format(b) } }.toSet()
    }
}
