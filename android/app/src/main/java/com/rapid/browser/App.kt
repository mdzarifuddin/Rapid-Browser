package com.rapid.browser

import android.app.Application
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Configuration
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import java.io.File
import java.util.concurrent.Executors

/** Work that may wait goes to [io]; anything touching the engine or the screen runs on [main]. */
val main = Handler(Looper.getMainLooper())
val io = Executors.newCachedThreadPool { r -> Thread(r).apply { isDaemon = true } }!!
fun later(ms: Long = 0, f: () -> Unit) { main.postDelayed(f, ms) }
fun onMain(f: () -> Unit) { if (Looper.myLooper() == Looper.getMainLooper()) f() else main.post(f) }
fun background(f: () -> Unit) { io.execute { try { f() } catch (e: Throwable) { note("Background work failed", e) } } }
fun note(what: String, e: Throwable? = null) { if (e != null) Log.e("Rapid", what, e) else Log.i("Rapid", what) }

lateinit var app: App

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        // The engine's helper processes start this class too, and must not open the data a second time.
        if (processName() != packageName) return
        app = this
        val n = getSystemService(NotificationManager::class.java)
        n.createNotificationChannel(NotificationChannel("downloads", "Downloads", NotificationManager.IMPORTANCE_LOW))
        n.createNotificationChannel(NotificationChannel("finished", "Finished downloads", NotificationManager.IMPORTANCE_DEFAULT))
        n.createNotificationChannel(NotificationChannel("media", "Playing", NotificationManager.IMPORTANCE_LOW))
        Prefs.open(this)
        Store.open(this)
        Vault.load()
        Rules.load(this)
        Vpn.start()
        Engine.start(this)
        Downloads.start()
        Updater.start()
        registerReceiver(object : BroadcastReceiver() { override fun onReceive(c: Context, i: Intent) { Vault.lock() } }, IntentFilter(Intent.ACTION_SCREEN_OFF))
    }

    private fun processName(): String =
        if (Build.VERSION.SDK_INT >= 28) getProcessName()
        else runCatching { File("/proc/self/cmdline").readText().trim('\u0000') }.getOrDefault(packageName)

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (Engine.started && level >= TRIM_MEMORY_RUNNING_LOW && level != TRIM_MEMORY_UI_HIDDEN) Tabs.sleepExtra(1)
    }

    override fun onConfigurationChanged(newConfig: Configuration) { super.onConfigurationChanged(newConfig); if (Engine.started) Engine.applyTheme() }
}

fun Context.isNight() = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
