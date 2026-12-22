package com.rapid.browser

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.ServiceConnection
import android.net.VpnService
import android.os.IBinder
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.wireguard.android.backend.GoBackend
import com.wireguard.android.backend.Tunnel
import com.wireguard.config.Config
import com.wireguard.config.Interface
import okhttp3.OkHttpClient
import okhttp3.Request
import org.torproject.jni.TorService
import java.io.File
import java.io.IOException
import java.net.InetSocketAddress
import java.net.Proxy
import java.util.Locale
import java.util.concurrent.TimeUnit

/**
 * Sends all browser traffic through Tor or the person's own WireGuard server.
 * Traffic never falls back to the normal connection by itself: if the tunnel drops,
 * pages stop loading until it is back or the person turns the VPN off.
 */
object Vpn {
    private const val NOWHERE = 9
    var status by mutableStateOf("off"); private set      // off, connecting, on, error
    var progress by mutableIntStateOf(0); private set
    var ip by mutableStateOf(""); private set
    var country by mutableStateOf(""); private set
    var note by mutableStateOf(""); private set
    /** The local door that traffic must go through, or null for the normal connection. */
    @Volatile var socks: Int? = null; private set
    @Volatile private var run = 0
    private var tor: TorService? = null
    private val file get() = File(app.filesDir, "wireguard.bin")

    val countries = listOf("" to "Automatic", "US" to "United States", "GB" to "United Kingdom", "DE" to "Germany", "NL" to "Netherlands", "FR" to "France", "CH" to "Switzerland", "SE" to "Sweden", "CA" to "Canada", "SG" to "Singapore", "JP" to "Japan", "PL" to "Poland", "RO" to "Romania", "FI" to "Finland", "AT" to "Austria")
    fun nameOf(code: String) = if (code.isEmpty()) "" else Locale("", code).getDisplayCountry(Locale.ENGLISH)

    /** Called before the engine starts. It was on last time: hold all traffic until the tunnel is ready. */
    fun start() { if (Prefs.vpn != "off") { socks = NOWHERE; status = "connecting"; later(400) { route(NOWHERE); connect(Prefs.vpn, Prefs.vpnCountry) } } }

    private fun route(port: Int?) {
        socks = port
        Engine.pref("network.proxy.failover_direct", false)
        Engine.pref("network.proxy.socks", "127.0.0.1"); Engine.pref("network.proxy.socks_port", port ?: 0); Engine.pref("network.proxy.socks_version", 5); Engine.pref("network.proxy.socks_remote_dns", true)
        // Video calls may not go around the tunnel, and names may not be looked up ahead of time outside it.
        Engine.pref("media.peerconnection.ice.proxy_only", port != null); Engine.pref("network.dns.disablePrefetch", port != null)
        Engine.pref("network.proxy.type", if (port != null) 1 else 5)
    }

    fun connect(mode: String, want: String) {
        val me = ++run
        Prefs.vpn = mode; Prefs.vpnCountry = want
        status = "connecting"; progress = 0; ip = ""; country = ""; note = ""
        route(NOWHERE)
        background {
            try {
                val port = if (mode == "tor") { wireOff(); startTor(want, me) } else { stopTor(); startWire(); null }
                if (me != run) return@background
                val (i, c) = where(port)
                onMain { if (me == run) { route(port); ip = i; country = c; progress = 100; status = "on"; Tabs.current?.takeIf { it.error.isNotEmpty() }?.reload() } }
            } catch (e: Exception) { note("VPN did not connect", e); onMain { if (me == run) { status = "error"; note = e.message?.takeIf { ' ' in it } ?: "The VPN did not connect." } } }
        }
    }
    fun off() { run++; Prefs.vpn = "off"; status = "off"; ip = ""; country = ""; note = ""; progress = 0; route(null); background { stopTor(); wireOff() }; Tabs.current?.takeIf { it.error.isNotEmpty() }?.reload() }
    /** Tor changes its exit now and then, so the location is asked again when the panel opens. */
    fun refresh() { if (status != "on") return; val me = run; background { val r = runCatching { where(socks) }; onMain { if (me == run) r.onSuccess { ip = it.first; country = it.second; note = "" }.onFailure { note = "The VPN is not answering right now." } } } }

    // ---- Tor
    private val line = object : ServiceConnection {
        override fun onServiceConnected(n: ComponentName?, b: IBinder?) { tor = (b as TorService.LocalBinder).service }
        override fun onServiceDisconnected(n: ComponentName?) { tor = null }
    }
    private fun startTor(want: String, me: Int): Int {
        if (tor == null) {
            val geo = File(app.filesDir, "geoip"); if (!geo.exists()) app.assets.open("geoip").use { i -> geo.outputStream().use { i.copyTo(it) } }
            TorService.getTorrc(app).apply { parentFile?.mkdirs() }.writeText("GeoIPFile ${geo.path}\nClientOnly 1\nAvoidDiskWrites 1\nSocksPort auto\n")
            onMain { app.bindService(Intent(app, TorService::class.java), line, Context.BIND_AUTO_CREATE) }
        }
        var quiet = 0; var last = -1; var asked = false
        while (me == run) {
            Thread.sleep(400)
            val t = tor; val c = t?.torControlConnection
            if (c != null) {
                if (!asked) { asked = true; if (want.isEmpty()) c.resetConf(listOf("ExitNodes", "StrictNodes")) else c.setConf(listOf("ExitNodes {${want.lowercase()}}", "StrictNodes 1")); c.signal("NEWNYM") }
                val n = Regex("PROGRESS=(\\d+)").find(runCatching { c.getInfo("status/bootstrap-phase") }.getOrNull().orEmpty())?.groupValues?.get(1)?.toInt() ?: 0
                if (n != last) { last = n; quiet = 0; onMain { if (me == run) progress = n } }
                if (n == 100 && t.socksPort > 0) return t.socksPort
            }
            if (++quiet > 150) throw IOException(if (want.isEmpty()) "Tor could not be reached. This network may block it." else "No server answered in that country. Try Automatic.")
        }
        throw IOException("stopped")
    }
    private fun stopTor() { if (tor != null) { onMain { runCatching { app.unbindService(line) } }; tor = null; Thread.sleep(600) } }

    // ---- The person's own WireGuard server. The system tunnel is used for Rapid only, not for other apps.
    private val backend by lazy { GoBackend(app) }
    private val tunnel = object : Tunnel {
        override fun getName() = "rapid"
        override fun onStateChange(s: Tunnel.State) { if (s == Tunnel.State.DOWN && Prefs.vpn == "wireguard" && status == "on") onMain { route(NOWHERE); status = "error"; note = "The VPN stopped." } }
    }
    /** The file holds a private key, so it is kept encrypted. */
    fun importFile(name: String, text: String) {
        Config.parse(text.byteInputStream())
        file.writeText(Vault.seal(text)); Prefs.vpnFile = name.take(60)
    }
    val permission: Intent? get() = VpnService.prepare(app)
    private fun startWire() {
        val c = runCatching { Config.parse(Vault.open(file.readText())!!.byteInputStream()) }.getOrElse { throw IOException("Choose a WireGuard file first.") }
        if (permission != null) throw IOException("Allow the VPN connection first.")
        val i = c.`interface`
        val mine = Interface.Builder().addAddresses(i.addresses).addDnsServers(i.dnsServers).setKeyPair(i.keyPair).includeApplication(app.packageName).apply { i.mtu.ifPresent { setMtu(it) } }.build()
        backend.setState(tunnel, Tunnel.State.UP, Config.Builder().setInterface(mine).addPeers(c.peers).build())
    }
    private fun wireOff() { runCatching { if (backend.getState(tunnel) == Tunnel.State.UP) backend.setState(tunnel, Tunnel.State.DOWN, null) } }

    // ---- Where the outside world sees us
    private fun where(port: Int?): Pair<String, String> {
        val c = OkHttpClient.Builder().callTimeout(20, TimeUnit.SECONDS).proxy(port?.let { Proxy(Proxy.Type.SOCKS, InetSocketAddress.createUnresolved("127.0.0.1", it)) } ?: Proxy.NO_PROXY).build()
        repeat(2) { for (u in listOf("https://1.1.1.1/cdn-cgi/trace", "https://www.cloudflare.com/cdn-cgi/trace")) runCatching {
            val t = c.newCall(Request.Builder().url(u).build()).execute().use { it.body.string() }
            val ip = Regex("(?m)^ip=(.+)$").find(t)!!.groupValues[1]
            return ip to countryOf(ip).ifEmpty { Regex("(?m)^loc=([A-Z]{2})$").find(t)?.groupValues?.get(1).orEmpty().let { if (it == "T1") "" else it } }
        } }
        throw IOException("The VPN server did not answer.")
    }
    private fun countryOf(ip: String): String {
        val p = ip.split('.').map { it.toLongOrNull() ?: return "" }; if (p.size != 4) return ""
        val n = (p[0] shl 24) + (p[1] shl 16) + (p[2] shl 8) + p[3]
        return app.assets.open("geoip").bufferedReader().useLines { l -> l.firstNotNullOfOrNull { s -> s.split(',').takeIf { it.size == 3 && it[0].isNotEmpty() && it[0][0] != '#' && n >= it[0].toLong() && n <= it[1].toLong() }?.get(2) } }?.take(2).orEmpty().replace("??", "")
    }
}
