package com.rapid.browser

import okhttp3.Dns
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Interceptor
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.dnsoverhttps.DnsOverHttps
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.ProxySelector
import java.net.SocketAddress
import java.net.URI
import java.net.UnknownHostException
import java.util.concurrent.TimeUnit

class BlockedSite : IOException("This address belongs to an adult site, so it was not opened.")

/** Connections the app makes by itself: downloads, search hints and site icons. They follow the VPN and the adult rules too. */
object Net {
    const val AGENT = "Mozilla/5.0 (Android 13; Mobile; rv:162.0) Gecko/162.0 Firefox/162.0"
    private val route = object : ProxySelector() {
        override fun select(uri: URI?) = listOf(Vpn.socks?.let { Proxy(Proxy.Type.SOCKS, InetSocketAddress.createUnresolved("127.0.0.1", it)) } ?: Proxy.NO_PROXY)
        override fun connectFailed(uri: URI?, sa: SocketAddress?, ioe: IOException?) {}
    }
    private val rules = Interceptor { c -> if (Rules.badHost(c.request().url.host)) throw BlockedSite(); c.proceed(c.request()) }
    private val plain = OkHttpClient.Builder().proxySelector(route).connectTimeout(15, TimeUnit.SECONDS).build()
    private val family = DnsOverHttps.Builder().client(plain).url("https://family.cloudflare-dns.com/dns-query".toHttpUrl()).bootstrapDnsHosts(InetAddress.getByName("1.1.1.3"), InetAddress.getByName("1.0.0.3")).build()
    /** Names go through the family filter. The network's own lookup is used only when that filter cannot be reached. */
    private val names = object : Dns {
        override fun lookup(hostname: String): List<InetAddress> {
            val list = try { family.lookup(hostname) } catch (e: UnknownHostException) { return Dns.SYSTEM.lookup(hostname) }
            if (list.any { it.isAnyLocalAddress }) throw BlockedSite()
            return list
        }
    }
    /** One connection per request: that is what makes several connections to one server possible. */
    val files: OkHttpClient = plain.newBuilder().dns(names).protocols(listOf(Protocol.HTTP_1_1)).addNetworkInterceptor(rules).readTimeout(30, TimeUnit.SECONDS).build()
    val small: OkHttpClient = plain.newBuilder().dns(names).addNetworkInterceptor(rules).callTimeout(12, TimeUnit.SECONDS).build()

    fun bytes(url: String, max: Long): ByteArray? = runCatching { small.newCall(Request.Builder().url(url).header("User-Agent", AGENT).build()).execute().use { r -> if (!r.isSuccessful) null else r.body.source().let { s -> s.request(max); if (s.buffer.size >= max) null else s.readByteArray() } } }.getOrNull()
    fun text(url: String) = bytes(url, 4_000_000)?.toString(Charsets.UTF_8)

    /** Asks whether the family filter hides this name, to say "blocked" instead of "not found". */
    fun familyBlocks(host: String, f: (Boolean) -> Unit) = background {
        val r = Request.Builder().url("https://family.cloudflare-dns.com/dns-query?type=A&name=$host").header("accept", "application/dns-json").build()
        val bad = runCatching { plain.newCall(r).execute().use { JSONObject(it.body.string()).optJSONArray("Answer") } }.getOrNull()?.let { a -> (0 until a.length()).any { a.getJSONObject(it).optString("data") == "0.0.0.0" } } ?: false
        onMain { f(bad) }
    }
    fun hints(q: String): List<String> = runCatching {
        val a = JSONArray(text(engineNow.hints + java.net.URLEncoder.encode(q, "UTF-8"))).getJSONArray(1)
        (0 until a.length()).map { a.getString(it) }.filter { !it.startsWith("http") }.take(8)
    }.getOrDefault(emptyList())
}
