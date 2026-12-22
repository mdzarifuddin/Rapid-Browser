package com.rapid.browser

import android.app.PictureInPictureParams
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.CancellationSignal
import android.provider.MediaStore
import android.util.Rational
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import org.mozilla.geckoview.GeckoResult
import org.mozilla.geckoview.GeckoRuntime
import java.io.File

class MainActivity : ComponentActivity() {
    private var asked: ((Boolean) -> Unit)? = null
    private var picked: ((List<Uri>) -> Unit)? = null
    private var ended: ((Int, Intent?) -> Unit)? = null
    private var photo: Uri? = null
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { r -> asked?.also { asked = null }?.invoke(r.values.all { it }) }
    private val anything = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { r -> ended?.also { ended = null }?.invoke(r.resultCode, r.data) }

    fun ask(p: List<String>, f: (Boolean) -> Unit) {
        val need = p.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (need.isEmpty()) return f(true)
        asked?.invoke(false); asked = f; permissions.launch(need.toTypedArray())
    }
    fun begin(i: Intent, f: (Int, Intent?) -> Unit) { ended = f; try { anything.launch(i) } catch (e: ActivityNotFoundException) { ended = null; f(RESULT_CANCELED, null) } }
    fun files(types: List<String>, many: Boolean, camera: Boolean, f: (List<Uri>) -> Unit) {
        picked?.invoke(emptyList()); picked = f
        val open = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType(types.singleOrNull() ?: "*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, many).apply { if (types.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray()) }
        val go = { withCamera: Boolean ->
            var i = open
            if (withCamera) { val u = FileProvider.getUriForFile(this, "com.rapid.browser.files", File(cacheDir, "camera").apply { mkdirs() }.let { File(it, "photo-${System.currentTimeMillis()}.jpg") }); photo = u; i = Intent.createChooser(open, null).putExtra(Intent.EXTRA_INITIAL_INTENTS, arrayOf(Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, u).addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION))) }
            begin(i) { code, d ->
                val clip = d?.clipData; val l = if (code != RESULT_OK) emptyList() else if (clip != null) (0 until clip.itemCount).map { clip.getItemAt(it).uri } else listOfNotNull(d?.data ?: photo)
                photo = null; picked?.also { picked = null }?.invoke(l)
            }
        }
        if (camera) ask(listOf(android.Manifest.permission.CAMERA)) { go(it) } else go(false)
    }
    /** The phone's own fingerprint or face check, when the person turned it on. */
    fun finger(why: String, f: () -> Unit) {
        if (Build.VERSION.SDK_INT < 30 || getSystemService(BiometricManager::class.java).canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG) != BiometricManager.BIOMETRIC_SUCCESS) return
        BiometricPrompt.Builder(this).setTitle(why).setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG).setNegativeButton("Use PIN", mainExecutor) { _, _ -> }.build()
            .authenticate(CancellationSignal(), mainExecutor, object : BiometricPrompt.AuthenticationCallback() { override fun onAuthenticationSucceeded(r: BiometricPrompt.AuthenticationResult?) = f() })
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(); super.onCreate(savedInstanceState)
        Ui.activity = this
        Engine.runtime.activityDelegate = GeckoRuntime.ActivityDelegate { i ->
            val r = GeckoResult<Intent?>()
            ended = { code, d -> if (code == RESULT_OK) r.complete(d) else r.completeExceptionally(IllegalStateException("cancelled")) }
            anythingSender.launch(androidx.activity.result.IntentSenderRequest.Builder(i.intentSender).build()); r
        }
        Tabs.restore()
        if (savedInstanceState == null) take(intent)
        setContent { Rapid() }
        later(20_000) { Video.update() }
    }
    private val anythingSender = registerForActivityResult(ActivityResultContracts.StartIntentSenderForResult()) { r -> ended?.also { ended = null }?.invoke(r.resultCode, r.data) }

    override fun onNewIntent(intent: Intent) { super.onNewIntent(intent); setIntent(intent); take(intent) }
    private fun take(i: Intent?) {
        when (i?.action) {
            Intent.ACTION_VIEW -> i.dataString?.takeIf { it.startsWith("http://") || it.startsWith("https://") }?.let { Ui.home(); Tabs.open(it) }
            Intent.ACTION_WEB_SEARCH -> i.getStringExtra("query")?.let { Ui.home(); Tabs.open(resolve(it)) }
            Intent.ACTION_SEND -> i.getStringExtra(Intent.EXTRA_TEXT)?.let { t -> Ui.home(); Tabs.open(Regex("https?://\\S+").find(t)?.value ?: resolve(t.take(300))) }
            "downloads" -> { Ui.home(); Ui.go("downloads") }
            "playing" -> MediaService.tab?.let { if (it in Tabs.all) { Ui.home(); Tabs.select(it) } }
            "notice" -> i.getStringExtra("key")?.let { Notices.tapped(it) }
        }
    }
    override fun onStart() { super.onStart(); Ui.visible = true; Tabs.current?.let { t -> if (t.url.isNotEmpty() && t.blocked.isEmpty() && t.session == null) Tabs.select(t) else t.session?.setActive(true) } }
    override fun onStop() {
        super.onStop(); Ui.visible = false
        // A page that plays keeps running; the others rest.
        Tabs.all.forEach { t -> if (!t.playing) t.session?.takeIf { it.isOpen }?.setActive(false) else t.session?.setActive(true) }
        Tabs.saveNow()
    }
    override fun onDestroy() { if (Ui.activity === this) Ui.activity = null; super.onDestroy() }

    private fun small(): PictureInPictureParams = PictureInPictureParams.Builder().apply { Ui.videoShape?.let { (w, h) -> if (h > 0 && w.toFloat() / h in 0.42f..2.38f) setAspectRatio(Rational(w, h)) } }.build()
    fun pip() { runCatching { enterPictureInPictureMode(small()) }.onFailure { Ui.say("This phone does not allow a small window") } }
    override fun onUserLeaveHint() { super.onUserLeaveHint(); val t = Tabs.current; if (t != null && t.playing && t.fullscreen) pip() }
    override fun onPictureInPictureModeChanged(on: Boolean, c: Configuration) { super.onPictureInPictureModeChanged(on, c); Ui.pip = on }

    /** A video fills the screen, sideways when it is wider than tall. */
    fun full(on: Boolean) {
        val c = WindowCompat.getInsetsController(window, window.decorView)
        if (on) { c.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE; c.hide(WindowInsetsCompat.Type.systemBars()); requestedOrientation = if (Ui.videoShape?.let { it.second > it.first } == true) ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT else ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE; window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
        else { c.show(WindowInsetsCompat.Type.systemBars()); requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED; window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    }
    /** Private pages and passwords do not appear in screenshots or in the list of open apps. */
    fun secret(on: Boolean) { if (on) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE) else window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE) }
}
