package com.rapid.browser

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import org.json.JSONObject
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec

/** The PIN, and encryption with a key that never leaves this phone's secure hardware. */
object Vault {
    private val random = SecureRandom()
    private fun bytes(n: Int) = ByteArray(n).also(random::nextBytes)
    private fun b64(b: ByteArray) = Base64.encodeToString(b, Base64.NO_WRAP)
    private fun raw(s: String) = Base64.decode(s, Base64.NO_WRAP)
    private val key: SecretKey by lazy {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey("rapid", null) as? SecretKey) ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply {
            init(KeyGenParameterSpec.Builder("rapid", KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build())
        }.generateKey()
    }
    fun seal(text: String): String = Cipher.getInstance("AES/GCM/NoPadding").run { init(Cipher.ENCRYPT_MODE, key); b64(iv + doFinal(text.toByteArray())) }
    fun open(sealed: String): String? = runCatching { raw(sealed).let { b -> Cipher.getInstance("AES/GCM/NoPadding").run { init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, b, 0, 12)); String(doFinal(b, 12, b.size - 12)) } } }.getOrNull()

    // ---- PIN. Kept only as a slow hash, inside the same encryption. Five wrong tries make the next one wait.
    var hasPin by mutableStateOf(false); private set
    private var until = 0L
    /** After a start or a locked screen the PIN is asked once before passwords are filled in. */
    var passwordsOpen by mutableStateOf(false); private set
    val unlocked get() = System.currentTimeMillis() < until
    private fun data() = Prefs.sp.getString("pin", null)?.let { open(it) }?.let { JSONObject(it) }
    private fun save(j: JSONObject) { Prefs.sp.edit().putString("pin", seal(j.toString())).commit() }
    private fun hash(v: String, salt: ByteArray) = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(PBEKeySpec(v.toCharArray(), salt, 120_000, 256)).encoded
    fun load() { hasPin = Prefs.sp.contains("pin") }
    /** Returns a recovery code that is shown once. */
    fun setPin(pin: String): String {
        check(!hasPin || unlocked)
        val salt = bytes(16); val code = bytes(10).joinToString("") { "%02X".format(it) }.chunked(5).joinToString("-")
        val vault = data()?.optString("vault").orEmpty().ifEmpty { b64(bytes(16)) }
        save(JSONObject().put("salt", b64(salt)).put("pin", b64(hash(pin, salt))).put("code", b64(hash(code, salt))).put("vault", vault))
        hasPin = true; opened()
        return code
    }
    /** Null when it was right, otherwise what to tell the person. */
    fun tryPin(entry: String): String? {
        val j = data() ?: return "The PIN could not be read on this phone."
        val wait = j.optLong("retry") - System.currentTimeMillis()
        if (wait > 0) return "Too many tries. Wait ${wait / 1000 + 1} seconds."
        val h = hash(entry.trim().uppercase(), raw(j.getString("salt")))
        if (MessageDigest.isEqual(h, raw(j.getString("pin"))) || MessageDigest.isEqual(h, raw(j.getString("code")))) { save(j.put("fails", 0).put("retry", 0)); opened(); return null }
        val fails = j.optInt("fails") + 1
        j.put("fails", fails); if (fails >= 5) j.put("retry", System.currentTimeMillis() + minOf(3600L, 30L shl minOf(fails - 5, 7)) * 1000)
        save(j)
        return if (fails >= 5) "Too many tries. Wait a little." else "That PIN is not right."
    }
    fun opened() { until = System.currentTimeMillis() + 5 * 60_000; passwordsOpen = true; onMain { Tabs.all.forEach { Passwords.unlocked(it) } } }
    fun lock() { until = 0; passwordsOpen = false }
    /** Saved passwords are tied to the PIN data: deleting it makes them unreadable instead of open. */
    val vaultId get() = data()?.optString("vault").orEmpty()
}

/** Saved sign-ins. A password goes only to the exact site it was saved on, over an encrypted connection, and never into a frame. */
object Passwords {
    class Bar(val kind: String, val host: String, val user: String, val users: List<String> = emptyList(), val update: Boolean = false)
    class Typed(val host: String, val user: String, val pass: String, val at: Long, val known: Boolean)
    private val triedNow = HashSet<String>()
    private val never get() = Store["nopass"].orEmpty().split('\n').filter { it.isNotEmpty() }

    fun hostFor(url: String): String {
        val h = hostOf(url); val port = Regex("^https?://[^/]*:(\\d+)").find(url)?.groupValues?.get(1)?.let { ":$it" }.orEmpty()
        return if (url.startsWith("https://") || (url.startsWith("http://") && Rules.local(h))) h.removePrefix("www.") + port else ""
    }
    private fun seal(host: String, user: String, pass: String) = Vault.seal(JSONObject().put("v", Vault.vaultId).put("host", host).put("user", user).put("pass", pass).toString())
    fun read(l: Login): String? = Vault.open(l.secret)?.let { JSONObject(it) }?.takeIf { it.getString("v") == Vault.vaultId && it.getString("host") == l.host && it.getString("user") == l.user }?.getString("pass")
    private val open get() = !Prefs.passPin || Vault.passwordsOpen

    fun formFound(t: Tab, step: String) {
        val host = hostFor(t.url)
        if (host.isEmpty() || t.isPrivate) return
        val list = Store.logins(host)
        if (list.isEmpty()) return
        t.loginStep = step
        if (!open) { if (t.login?.kind != "save") t.login = Bar("unlock", host, ""); return }
        if (list.size > 1) t.login = Bar("pick", host, list[0].user, list.take(5).map { it.user })
        fill(t, list[0].user, list.size == 1)
    }
    fun fill(t: Tab, user: String, submit: Boolean) {
        val host = hostFor(t.url); val l = Store.logins(host).find { it.user == user } ?: return
        if (!open) return
        val pass = if (t.loginStep == "password") read(l) ?: return else ""
        // Signing in by itself is tried once per site and start, so a wrong password or signing out does not loop.
        val go = submit && Prefs.autoLogin && t.loginStep == "password" && triedNow.add("${Prefs.profile} $host")
        t.tell("login:fill", JSONObject().put("step", t.loginStep).put("host", host).put("user", l.user).put("pass", pass).put("submit", go))
    }
    fun unlocked(t: Tab) { if (t.login?.kind == "unlock") { t.login = null; t.tell("login:again") } }

    fun typed(t: Tab, user: String, pass: String) {
        val host = hostFor(t.url)
        if (host.isEmpty() || t.isPrivate || !Prefs.savePasswords || pass.isEmpty() || user.length > 300 || pass.length > 500 || host in never) return
        val name = user.trim().ifEmpty { t.loginUser?.takeIf { it.first == host }?.second.orEmpty() }
        val old = Store.logins(host).find { it.user == name }
        if (old != null && read(old) == pass) { Store.touchLogin(old.id); return }
        t.typed = Typed(host, name, pass, System.currentTimeMillis(), old != null)
    }
    fun userTyped(t: Tab, user: String) { val h = hostFor(t.url); if (h.isNotEmpty() && user.length in 1..300) t.loginUser = h to user.trim() }
    /** The page has no password field any more, so the sign-in probably worked. */
    fun formGone(t: Tab) { val x = t.typed ?: return; if (System.currentTimeMillis() - x.at < 90_000 && t.login?.kind != "save") t.login = Bar("save", x.host, x.user, update = x.known) }
    fun answer(t: Tab, what: String) {
        val x = t.typed
        if (what == "save" && x != null) {
            // Without a PIN anyone could create one and then read the passwords.
            if (!Vault.hasPin) { Ui.pin("Create a PIN to protect saved passwords") { answer(t, "save") }; return }
            Store.saveLogin(x.host, x.user, seal(x.host, x.user, x.pass)); Ui.say("Password saved")
        }
        if (what == "never" && x != null) Store["nopass"] = (never + x.host).joinToString("\n")
        t.typed = null; t.login = null
    }
}
