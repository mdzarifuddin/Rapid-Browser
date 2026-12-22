package com.rapid.browser

import android.content.Context
import android.content.SharedPreferences
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONArray
import org.json.JSONObject
import kotlin.properties.ReadWriteProperty
import kotlin.reflect.KProperty

data class Profile(val id: String, val name: String, val color: Long)

/** Settings. The screen redraws by itself when one changes. Adult blocking is not here: it is always on. */
object Prefs {
    lateinit var sp: SharedPreferences
    private val loads = mutableListOf<() -> Unit>()

    private class Saved<T : Any>(val first: T) : ReadWriteProperty<Any?, T> {
        var state by mutableStateOf(first)
        lateinit var name: String
        operator fun provideDelegate(thisRef: Any?, p: KProperty<*>): Saved<T> { name = p.name; loads += ::load; return this }
        @Suppress("UNCHECKED_CAST")
        fun load() { state = (sp.all[name]?.takeIf { it::class == first::class } ?: first) as T }
        override fun getValue(thisRef: Any?, property: KProperty<*>) = state
        override fun setValue(thisRef: Any?, property: KProperty<*>, value: T) {
            state = value
            sp.edit().apply { when (value) { is Boolean -> putBoolean(name, value); is Int -> putInt(name, value); is Long -> putLong(name, value); else -> putString(name, value.toString()) } }.apply()
        }
    }

    var welcomed by Saved(false)
    var theme by Saved("system")
    var searchEngine by Saved("google")
    var hints by Saved(true)
    var bookmarkBar by Saved(true)
    var openFolders by Saved("")
    var blur by Saved(false)
    var blurLevel by Saved("normal")
    var skip by Saved("sponsor,selfpromo,interaction")
    var stripTracking by Saved(true)
    var translate by Saved(true)
    var translateNever by Saved("bn")
    var savePasswords by Saved(true)
    var autoLogin by Saved(true)
    var passPin by Saved(true)
    var finger by Saved(false)
    var restoreTabs by Saved(true)
    var textSize by Saved(100)
    var profile by Saved("default")
    var vpn by Saved("off")
    var vpnCountry by Saved("")
    var vpnFile by Saved("")
    var stopped by Saved(0L)
    var videoToolChecked by Saved(0L)
    private var profileList by Saved("")

    var profiles: List<Profile>
        get() = runCatching { JSONArray(profileList).let { a -> (0 until a.length()).map { i -> a.getJSONObject(i).run { Profile(getString("id"), getString("name"), getLong("color")) } } } }.getOrDefault(emptyList())
            .ifEmpty { listOf(Profile("default", "Personal", 0xFF0B7285)) }
        set(v) { profileList = JSONArray(v.map { JSONObject().put("id", it.id).put("name", it.name).put("color", it.color) }).toString() }
    val profileNow get() = profiles.find { it.id == profile } ?: profiles[0]

    fun open(c: Context) { sp = c.getSharedPreferences("rapid", Context.MODE_PRIVATE); loads.forEach { it() } }
}
