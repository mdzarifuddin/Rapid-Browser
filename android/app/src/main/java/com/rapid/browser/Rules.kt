package com.rapid.browser

import android.content.Context
import java.net.URI
import java.net.URLDecoder
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Adult-site rules, the same as in src/shared/family.ts. The engine extension checks every request;
 * this second copy checks pages and downloads, so blocking holds even while that extension restarts.
 * There is deliberately no setting, list or PIN that skips it.
 */
object Rules {
    private val NOT_ADULT = setOf("b-cdn.net", "ekstrabladet.dk", "kinopoisk.ru", "yandex.by", "1337x.to", "rutracker.org")
    private val ENDINGS = Regex("\\.(xxx|porn|sex|adult|sexy|cam)$")
    private val WORDS = Regex("(porn|xvideo|xnxx|xhamster|hentai|sexcam|camgirl|milf|nsfw|onlyfans|chaturbate|redtube|youporn|rule34|desisex|sexvideo|nudes?(?:$|[^a-z]))")
    private val FINE = Regex("(antiporn|stopporn|quitporn|nofap|fightthenewdrug|pornaddiction)")
    private val PROXY = Regex("(croxy|web-?proxy|proxy-?site|unblock(?:ed|er)?-?(?:site|video|proxy|web)|proxyium|blockaway)")
    private val CARRIERS = Regex("(^|\\.)(archive\\.(org|ph|today|is|li|vn|fo|md)|translate\\.google\\.[a-z.]+|translate\\.yandex\\.com|webcache\\.googleusercontent\\.com)$")
    private var adult = LongArray(0)
    private var known = LongArray(0)
    private val loaded = CountDownLatch(1)

    /** Names are kept as 64-bit numbers: 90,000 of them take under a megabyte. */
    private fun mark(s: String): Long { var h = -0x340d631b7bdddcdbL; for (c in s) { h = h xor c.code.toLong(); h *= 0x100000001b3L }; return h }
    private fun read(c: Context, vararg files: String): LongArray {
        val out = ArrayList<Long>(100_000)
        for (f in files) c.assets.open(f).bufferedReader().useLines { lines ->
            for (raw in lines) {
                val line = raw.substringBefore('#').trim().lowercase().removePrefix("0.0.0.0 ").removePrefix("127.0.0.1 ").removePrefix("www.")
                if ('.' in line && ' ' !in line && line !in NOT_ADULT) out += mark(line)
            }
        }
        return out.toLongArray().also { it.sort() }
    }
    fun load(c: Context) = background {
        try { adult = read(c, "rapid/adult-domains.txt", "rapid/adult-extra.txt"); known = read(c, "known-sites.txt") } finally { loaded.countDown() }
        note("Rules: ${adult.size} adult sites, ${known.size} known sites")
    }

    private fun listed(list: LongArray, host: String): Boolean {
        var h = host
        while ('.' in h) { if (list.binarySearch(mark(h)) >= 0) return true; h = h.substringAfter('.') }
        return false
    }
    fun badHost(name: String): Boolean {
        val h = name.lowercase().trimEnd('.')
        if (h.isEmpty()) return false
        loaded.await(5, TimeUnit.SECONDS)
        return listed(adult, h) || (!FINE.containsMatchIn(h) && (ENDINGS.containsMatchIn(h) || WORDS.containsMatchIn(h))) || PROXY.containsMatchIn(h)
    }
    fun badUrl(url: String): Boolean {
        val h = hostOf(url).lowercase()
        if (badHost(h)) return true
        if (h.endsWith(".translate.goog") && badHost(h.removeSuffix(".translate.goog").replace("--", "\u0000").replace('-', '.').replace('\u0000', '-'))) return true
        // Sites opened through a translator, an archive or a cache carry the real address inside.
        if (CARRIERS.containsMatchIn(h)) Regex("https?(?::|%3A)(?:/|%2F){1,2}([^/%?&]+)", RegexOption.IGNORE_CASE).findAll(url.drop(minOf(url.length, h.length + 8))).forEach { if (badHost(it.groupValues[1])) return true }
        return false
    }

    // ---- The trust sign
    private val BRANDS = mapOf("facebook" to "facebook.com", "instagram" to "instagram.com", "whatsapp" to "whatsapp.com", "google" to "", "youtube" to "youtube.com", "gmail" to "gmail.com", "microsoft" to "microsoft.com", "paypal" to "paypal.com", "amazon" to "", "netflix" to "netflix.com", "binance" to "binance.com", "telegram" to "telegram.org", "twitter" to "twitter.com", "linkedin" to "linkedin.com", "tiktok" to "tiktok.com", "bkash" to "bkash.com", "daraz" to "", "discord" to "discord.com", "coinbase" to "coinbase.com", "outlook" to "outlook.com", "roblox" to "roblox.com")
    private val LOOKALIKE = mapOf('а' to 'a', 'е' to 'e', 'о' to 'o', 'р' to 'p', 'с' to 'c', 'у' to 'y', 'х' to 'x', 'і' to 'i', 'ѕ' to 's', '0' to 'o', '1' to 'l', '3' to 'e', '5' to 's')
    private fun plain(s: String) = java.text.Normalizer.normalize(java.net.IDN.toUnicode(s), java.text.Normalizer.Form.NFKD).replace(Regex("\\p{Mn}"), "").map { LOOKALIKE[it] ?: it }.joinToString("").replace("rn", "m").replace("vv", "w")
    private fun near(a: String, b: String): Boolean {
        if (a == b || kotlin.math.abs(a.length - b.length) > 1) return false
        val i = a.commonPrefixWith(b).length; val j = a.drop(i).commonSuffixWith(b.drop(i)).length
        return maxOf(a.length, b.length) - i - j <= 1 || (a.length == b.length && a.length - i - j == 2 && a[i] == b[i + 1] && a[i + 1] == b[i])
    }
    fun imitates(host: String): String? {
        val parts = host.split('.'); if (parts.size < 2) return null
        val two = parts.size > 2 && parts[parts.size - 2].length <= 3 && parts.last().length == 2
        val name = parts[parts.size - if (two) 3 else 2]; val domain = parts.takeLast(if (two) 3 else 2).joinToString(".")
        for ((brand, own) in BRANDS) {
            if (domain == own) return null
            if (name == brand) continue
            if (plain(name) == plain(brand) || (brand.length >= 6 && near(name, brand))) return brand
            if (own.isNotEmpty() && name.split('-').contains(brand) && Regex("login|secure|verify|account|support|update|wallet|signin|bonus|gift|offer").containsMatchIn(name)) return brand
        }
        return null
    }
    data class Trust(val level: String, val text: String)
    fun trust(url: String): Trust {
        val h = hostOf(url).lowercase()
        if (!url.startsWith("http")) return Trust("none", "")
        if (local(h)) return Trust("none", "This page is on your own network.")
        val isKnown = listed(known, h)
        val brand = if (isKnown) null else imitates(h)
        return when {
            brand != null -> Trust("danger", "This address looks like $brand, but it is not the usual $brand site. Do not type a password here.")
            url.startsWith("http:") -> Trust("danger", "This connection is not encrypted. Others on the network can read what you type.")
            isKnown -> Trust("known", "This is a widely used site and the connection is encrypted.")
            else -> Trust("secure", "The connection is encrypted, but Rapid does not know this site. Encryption alone does not mean a site is honest.")
        }
    }
    fun local(h: String) = h == "localhost" || h.endsWith(".local") || Regex("^(127|10)\\.|^192\\.168\\.|^172\\.(1[6-9]|2\\d|3[01])\\.").containsMatchIn(h) || '.' !in h
}

fun hostOf(url: String): String = runCatching { URI(url.substringBefore('?').substringBefore('#').replace(" ", "%20")).host }.getOrNull()
    ?: Regex("^[a-z]+://(?:[^/@]*@)?([^/:?#]+)", RegexOption.IGNORE_CASE).find(url)?.groupValues?.get(1)?.lowercase() ?: ""
fun shortHost(url: String) = hostOf(url).removePrefix("www.").removePrefix("m.")
fun decode(s: String): String = runCatching { URLDecoder.decode(s, "UTF-8") }.getOrDefault(s)

class SearchEngine(val name: String, val search: String, val hints: String)
val ENGINES = mapOf(
    "google" to SearchEngine("Google", "https://www.google.com/search?q=", "https://suggestqueries.google.com/complete/search?client=chrome&q="),
    "duckduckgo" to SearchEngine("DuckDuckGo", "https://duckduckgo.com/?q=", "https://duckduckgo.com/ac/?type=list&q="),
    "bing" to SearchEngine("Bing", "https://www.bing.com/search?q=", "https://api.bing.com/osjson.aspx?query="),
)
val engineNow get() = ENGINES[Prefs.searchEngine] ?: ENGINES.getValue("google")

/** Turns what was typed into an address or a search. */
fun resolve(input: String): String {
    val s = input.trim()
    if (Regex("^https?://\\S+$", RegexOption.IGNORE_CASE).matches(s)) return s
    val host = Regex("^([^\\s/?#:]+)(:\\d+)?([/?#]\\S*)?$").find(s)?.groupValues?.get(1)
    if (host != null) {
        if (host == "localhost" || Regex("^\\d{1,3}(\\.\\d{1,3}){3}$").matches(host)) return "http://$s"
        if (Regex("^[^\\s.]+(\\.[^\\s.]+)*\\.\\p{L}{2,}$").matches(host)) return "https://$s"
    }
    return engineNow.search + java.net.URLEncoder.encode(s, "UTF-8")
}
