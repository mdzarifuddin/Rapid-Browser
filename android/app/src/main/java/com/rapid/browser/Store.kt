package com.rapid.browser

import android.content.ContentValues
import android.content.Context
import android.database.Cursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.text.Html
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.setValue
import java.io.ByteArrayOutputStream

data class Site(val id: Long, val url: String, val title: String, val at: Long = 0, val folder: String = "")
data class Login(val id: Long, val host: String, val user: String, val secret: String)
data class Permit(val host: String, val kind: String, val allow: Boolean)

/** Everything Rapid remembers, kept only on this phone. Each profile has its own rows. */
object Store {
    private lateinit var db: SQLiteDatabase
    /** Changes when a list changes, so screens showing it are drawn again. */
    var version by mutableIntStateOf(0)
    val icons = mutableStateMapOf<String, Bitmap>()
    private val me get() = Prefs.profile

    fun open(c: Context) {
        db = object : SQLiteOpenHelper(c, "rapid.db", null, 1) {
            override fun onCreate(d: SQLiteDatabase) = listOf(
                "CREATE TABLE history(profile TEXT, url TEXT, title TEXT, at INTEGER, n INTEGER DEFAULT 1, PRIMARY KEY(profile, url))",
                "CREATE INDEX history_at ON history(profile, at)",
                "CREATE TABLE bookmarks(id INTEGER PRIMARY KEY, profile TEXT, url TEXT, title TEXT, folder TEXT DEFAULT '', at INTEGER, UNIQUE(profile, url))",
                "CREATE TABLE searches(profile TEXT, q TEXT, at INTEGER, PRIMARY KEY(profile, q))",
                "CREATE TABLE logins(id INTEGER PRIMARY KEY, profile TEXT, host TEXT, user TEXT, secret TEXT, last INTEGER, UNIQUE(profile, host, user))",
                "CREATE TABLE permits(profile TEXT, host TEXT, kind TEXT, allow INTEGER, PRIMARY KEY(profile, host, kind))",
                "CREATE TABLE kv(profile TEXT, k TEXT, v TEXT, PRIMARY KEY(profile, k))",
                "CREATE TABLE icons(host TEXT PRIMARY KEY, png BLOB)",
                "CREATE TABLE downloads(id INTEGER PRIMARY KEY, data TEXT)",
            ).forEach { d.execSQL(it) }
            override fun onUpgrade(d: SQLiteDatabase, oldVersion: Int, newVersion: Int) {}
        }.apply { setWriteAheadLoggingEnabled(true) }.writableDatabase
        background {
            for ((h, b) in query("SELECT host, png FROM icons") { it.getString(0) to it.getBlob(1) }) BitmapFactory.decodeByteArray(b, 0, b.size)?.let { bmp -> onMain { icons[h] = bmp } }
        }
    }
    private fun <T> query(sql: String, vararg a: Any, f: (Cursor) -> T): List<T> = db.rawQuery(sql, a.map { it.toString() }.toTypedArray()).use { c -> buildList { while (c.moveToNext()) add(f(c)) } }
    private fun run(sql: String, vararg a: Any) { db.execSQL(sql, a); onMain { version++ } }
    private fun like(q: String) = "%" + q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%"

    // History
    fun visit(url: String, title: String) = run("INSERT INTO history VALUES(?,?,?,?,1) ON CONFLICT(profile, url) DO UPDATE SET at=excluded.at, n=n+1, title=CASE WHEN excluded.title='' THEN title ELSE excluded.title END", me, url, title, System.currentTimeMillis())
    fun titled(url: String, title: String) = run("UPDATE history SET title=? WHERE profile=? AND url=?", title, me, url)
    private fun site(c: Cursor) = Site(c.getLong(0), c.getString(1), c.getString(2) ?: "", c.getLong(3))
    fun history(q: String = "", limit: Int = 400) = query("SELECT rowid, url, title, at FROM history WHERE profile=? AND (url LIKE ? ESCAPE '\\' OR title LIKE ? ESCAPE '\\') ORDER BY at DESC LIMIT $limit", me, like(q), like(q), f = ::site)
    /** Sites opened lately, one entry each. */
    fun recentSites(n: Int): List<Site> {
        val seen = HashSet<String>()
        return query("SELECT rowid, url, title, at FROM history WHERE profile=? ORDER BY at DESC LIMIT 200", me, f = ::site).filter { s -> shortHost(s.url).let { it.isNotEmpty() && seen.add(it) } }.take(n)
    }
    fun forget(url: String) = run("DELETE FROM history WHERE profile=? AND url=?", me, url)
    fun forgetSite(host: String) = history(host, 5000).filter { shortHost(it.url) == host }.forEach { forget(it.url) }
    fun clearHistory() { run("DELETE FROM history WHERE profile=?", me); run("DELETE FROM searches WHERE profile=?", me) }

    // Searches
    fun searched(q: String) = run("INSERT OR REPLACE INTO searches VALUES(?,?,?)", me, q, System.currentTimeMillis())
    fun searches(q: String, n: Int) = query("SELECT q FROM searches WHERE profile=? AND q LIKE ? ESCAPE '\\' ORDER BY at DESC LIMIT $n", me, like(q)) { it.getString(0) }
    fun unsearch(q: String) = run("DELETE FROM searches WHERE profile=? AND q=?", me, q)

    // Bookmarks, in the order the person dragged them to, else the most visited first
    fun bookmarks(q: String = "") = query("SELECT b.id, b.url, b.title, b.at, b.folder FROM bookmarks b LEFT JOIN history h ON h.profile=b.profile AND h.url=b.url WHERE b.profile=? AND (b.url LIKE ? ESCAPE '\\' OR b.title LIKE ? ESCAPE '\\') ORDER BY COALESCE(h.n,0) DESC, b.id", me, like(q), like(q)) { Site(it.getLong(0), it.getString(1), it.getString(2) ?: "", it.getLong(3), it.getString(4) ?: "") }.let { l -> ordered("marks", l) { it.url } }
    /** Sorts by the remembered order; what is not in it yet comes after. */
    fun <T> ordered(k: String, l: List<T>, key: (T) -> String): List<T> { val o = this["order $k"]?.split('\n') ?: return l; val at = HashMap<String, Int>(); o.forEachIndexed { i, s -> at[s] = i }; return l.sortedBy { at[key(it)] ?: Int.MAX_VALUE } }
    /** Puts one entry right before or after another and remembers the whole order. */
    fun move(k: String, all: List<String>, what: String, to: String, after: Boolean) {
        if (what == to || what !in all || to !in all) return
        val l = (all - what).toMutableList(); l.add(l.indexOf(to) + (if (after) 1 else 0), what); this["order $k"] = l.joinToString("\n"); version++
    }
    fun isSaved(host: String) = listOf("bookmarks", "history").any { t -> query("SELECT 1 FROM $t WHERE profile=? AND (url LIKE ? OR url LIKE ?) LIMIT 1", me, "%://$host/%", "%://www.$host/%") { 1 }.isNotEmpty() }
    fun isBookmarked(url: String) = query("SELECT 1 FROM bookmarks WHERE profile=? AND url=?", me, url) { 1 }.isNotEmpty()
    fun bookmark(url: String, title: String, folder: String = "") = run("INSERT OR IGNORE INTO bookmarks(profile,url,title,folder,at) VALUES(?,?,?,?,?)", me, url, title.ifBlank { shortHost(url) }, folder, System.currentTimeMillis())
    fun rename(id: Long, title: String) = run("UPDATE bookmarks SET title=? WHERE id=?", title, id)
    fun unbookmark(url: String) = run("DELETE FROM bookmarks WHERE profile=? AND url=?", me, url)
    /** Reads the bookmark file that every browser can export. Returns how many were added. */
    fun importBookmarks(html: String): Int {
        val before = bookmarks().size; val folders = ArrayDeque<String>(); var next = ""
        db.beginTransaction()
        try {
            for (m in Regex("<H3[^>]*>(.*?)</H3>|<A\\s[^>]*?HREF=\"([^\"]+)\"[^>]*>(.*?)</A>|<DL|</DL>", setOf(RegexOption.IGNORE_CASE, RegexOption.DOT_MATCHES_ALL)).findAll(html)) {
                val t = m.value.take(4).uppercase()
                when {
                    t == "<H3>" || t == "<H3 " -> next = plain(m.groupValues[1])
                    t.startsWith("<DL") -> { folders.addLast(next); next = "" }
                    t == "</DL" -> folders.removeLastOrNull()
                    else -> { val u = plain(m.groupValues[2]); if (u.startsWith("http") && !Rules.badUrl(u)) bookmark(u, plain(m.groupValues[3]), folders.lastOrNull().orEmpty()) }
                }
            }
            db.setTransactionSuccessful()
        } finally { db.endTransaction() }
        // Lists drawn while this was still going on have not seen the new rows.
        onMain { version++ }
        return bookmarks().size - before
    }
    private fun plain(s: String) = Html.fromHtml(s, Html.FROM_HTML_MODE_LEGACY).toString().trim()

    // Sign-ins
    private fun login(c: Cursor) = Login(c.getLong(0), c.getString(1), c.getString(2), c.getString(3))
    fun logins() = query("SELECT id, host, user, secret FROM logins WHERE profile=? ORDER BY host", me, f = ::login)
    fun logins(host: String) = query("SELECT id, host, user, secret FROM logins WHERE profile=? AND host=? ORDER BY last DESC", me, host, f = ::login)
    fun saveLogin(host: String, user: String, secret: String) = run("INSERT INTO logins(profile,host,user,secret,last) VALUES(?,?,?,?,?) ON CONFLICT(profile,host,user) DO UPDATE SET secret=excluded.secret, last=excluded.last", me, host, user, secret, System.currentTimeMillis())
    fun touchLogin(id: Long) = run("UPDATE logins SET last=? WHERE id=?", System.currentTimeMillis(), id)
    fun deleteLogin(id: Long) = run("DELETE FROM logins WHERE id=?", id)

    // Permissions
    fun permit(host: String, kind: String): Boolean? = query("SELECT allow FROM permits WHERE profile=? AND host=? AND kind=?", me, host, kind) { it.getInt(0) == 1 }.firstOrNull()
    fun permits() = query("SELECT host, kind, allow FROM permits WHERE profile=? ORDER BY host", me) { Permit(it.getString(0), it.getString(1), it.getInt(2) == 1) }
    fun setPermit(host: String, kind: String, allow: Boolean?) = if (allow == null) run("DELETE FROM permits WHERE profile=? AND host=? AND kind=?", me, host, kind) else run("INSERT OR REPLACE INTO permits VALUES(?,?,?,?)", me, host, kind, if (allow) 1 else 0)

    operator fun get(k: String): String? = query("SELECT v FROM kv WHERE profile=? AND k=?", me, k) { it.getString(0) }.firstOrNull()
    operator fun set(k: String, v: String?) = if (v == null) db.execSQL("DELETE FROM kv WHERE profile=? AND k=?", arrayOf(me, k)) else db.execSQL("INSERT OR REPLACE INTO kv VALUES(?,?,?)", arrayOf(me, k, v))

    fun saveIcon(host: String, b: Bitmap) {
        val small = Bitmap.createScaledBitmap(b, 64, 64, true)
        onMain { icons[host] = small }
        val png = ByteArrayOutputStream().also { small.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
        db.insertWithOnConflict("icons", null, ContentValues().apply { put("host", host); put("png", png) }, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun downloads() = query("SELECT id, data FROM downloads ORDER BY id DESC") { it.getLong(0) to it.getString(1) }
    fun saveDownload(id: Long, data: String) = db.execSQL("INSERT OR REPLACE INTO downloads VALUES(?,?)", arrayOf<Any>(id, data))
    fun deleteDownload(id: Long) = db.execSQL("DELETE FROM downloads WHERE id=?", arrayOf<Any>(id))

    fun removeProfile(id: String) { for (t in listOf("history", "bookmarks", "searches", "logins", "permits", "kv")) db.execSQL("DELETE FROM $t WHERE profile=?", arrayOf(id)) }
}
