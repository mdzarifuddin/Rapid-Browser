import { app, safeStorage, session, type Session } from 'electron'
import { spawn, type ChildProcess } from 'child_process'
import { EventEmitter } from 'events'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { rm } from 'fs/promises'
import { connect as tcp, createServer } from 'net'
import { join } from 'path'
import { settings, writeAtomic } from './settings'
import { bundled } from './protection'
import { parseWireGuard, wireproxyConfig } from '../shared/wireguard'
import { ROTATE_MS, TOR_COUNTRIES, type VpnMode, type VpnState } from '../shared/types'

const NOWHERE = 'socks5://127.0.0.1:9'
const freePort = () => new Promise<number>((ok, no) => { const s = createServer().once('error', no).listen(0, '127.0.0.1', () => { const { port } = s.address() as { port: number }; s.close(() => ok(port)) }) })
const slashes = (p: string) => p.replace(/\\/g, '/')

/**
 * Sends all browser traffic through Tor or the person's own WireGuard server.
 * Once connected, traffic never falls back to the normal connection by itself: if the tunnel
 * drops, pages stop loading until it is back or the person turns the VPN off.
 */
class Vpn extends EventEmitter {
  state: VpnState = { mode: 'off', status: 'off', progress: 0, ip: '', country: '', want: '', note: '', file: '', held: false, rotate: true, nextAt: 0, changing: false }
  /** The address that reports which IP the outside world sees. IPv4 only, no cookies. */
  traceUrls = ['https://1.1.1.1/cdn-cgi/trace', 'https://www.cloudflare.com/cdn-cgi/trace']
  private sessions = new Set<Session>()
  private rules = ''
  /** For helper programs: names are looked up inside the tunnel too. */
  get proxy() { return this.rules.replace('socks5:', 'socks5h:') }
  private child: ChildProcess | null = null
  private run = 0
  private drops = 0
  private probe: Session | null = null
  /** Tor's control port, used to change the exit country without restarting it. */
  private controlPort = 0
  private rotateTimer: NodeJS.Timeout | null = null
  /** How long each country took to answer, and countries that recently failed. */
  private speed = new Map<string, number>()
  private failedUntil = new Map<string, number>()
  private get dir() { return join(app.getPath('userData'), 'vpn') }
  private bin(name: string) { return bundled(join('vpn', name)) }
  /** True while traffic must not use the normal connection. */
  get protecting() { return !!this.rules }

  init() {
    mkdirSync(this.dir, { recursive: true })
    this.state.file = settings.s.vpnFile
    this.state.want = settings.s.vpnCountry
    this.state.rotate = settings.s.vpnRotate
    app.on('session-created', (s) => this.track(s))
    this.track(session.defaultSession)
    // It was on last time: hold all traffic until the tunnel is ready.
    if (settings.s.vpn !== 'off') { void this.route(NOWHERE); void this.connect(settings.s.vpn, settings.s.vpnCountry) }
  }
  private track(s: Session) { if (s === this.probe) return; this.sessions.add(s); if (this.rules) void s.setProxy({ mode: 'fixed_servers', proxyRules: this.rules }) }
  private async route(rules: string) {
    this.rules = rules
    // The tunnel looks up site names itself. Pages can still ask for early lookups, which would tell the normal
    // DNS server where you are going, so while the VPN is on every local lookup is sent to an address that never answers.
    app.configureHostResolver(rules ? { enableBuiltInResolver: true, secureDnsMode: 'secure', secureDnsServers: ['https://127.0.0.1:9/dns-query'] } : { enableBuiltInResolver: true, secureDnsMode: 'automatic', secureDnsServers: [] })
    await Promise.all([...this.sessions].map(async (s) => { await s.setProxy(rules ? { mode: 'fixed_servers', proxyRules: rules } : { mode: 'system' }); await s.closeAllConnections() }))
    this.emit('route')
  }
  private set(patch: Partial<VpnState>) { const next = { ...this.state, ...patch }; this.state = { ...next, held: this.protecting && next.status !== 'on' && next.status !== 'off' }; this.emit('change') }

  async connect(mode: Exclude<VpnMode, 'off'>, want = '') {
    const run = ++this.run
    this.kill()
    want = /^[A-Z]{2}$/.test(want) ? want : ''
    this.set({ mode, want, status: 'connecting', progress: 0, ip: '', country: '', note: '' })
    settings.update({ vpn: mode, vpnCountry: want })
    try {
      const port = await freePort()
      if (run !== this.run) return
      await (mode === 'tor' ? this.startTor(port, want, run) : this.startWireGuard(port, run))
      const where = await this.locate(port)
      if (run !== this.run) return
      await this.route(`socks5://127.0.0.1:${port}`)
      if (run !== this.run) return
      this.drops = 0
      this.set({ status: 'on', progress: 100, changing: false, ...where })
      this.schedule()
    } catch (e) {
      if (run !== this.run) return
      this.kill()
      console.error('VPN did not connect:', (e as Error).message)
      this.set({ status: 'error', note: (e as Error).message })
    }
  }
  async turnOff() {
    this.run++; this.kill(); this.drops = 0; this.schedule()
    settings.update({ vpn: 'off' })
    await this.route('')
    this.set({ mode: 'off', status: 'off', progress: 0, ip: '', country: '', note: '' })
  }
  /** Tor changes its exit now and then, so the location is asked again when the panel opens. */
  async refresh() {
    if (this.state.status !== 'on') return
    const run = this.run
    try { const where = await this.locate(0); if (run === this.run) this.set({ ...where, note: '' }) }
    catch { if (run === this.run) this.set({ note: 'The VPN is not answering right now.' }) }
  }
  stop() { this.run++; this.kill() }
  private kill() { const c = this.child; this.child = null; this.controlPort = 0; c?.removeAllListeners('exit'); c?.kill(); this.clearTimer() }
  private clearTimer() { if (this.rotateTimer) clearTimeout(this.rotateTimer); this.rotateTimer = null }

  // ---- changing country by itself ------------------------------------------
  /** Fixed keeps the country it has now; changing starts the five minute clock. */
  setRotate(on: boolean) {
    const keep = !on && this.state.mode === 'tor' && TOR_COUNTRIES.includes(this.state.country) ? this.state.country : this.state.want
    settings.update({ vpnRotate: on, ...(on ? {} : { vpnCountry: keep }) })
    this.state.rotate = on
    if (!on) this.state.want = keep
    this.schedule()
    this.emit('change')
  }
  private schedule() {
    this.clearTimer()
    const due = this.state.rotate && this.state.mode === 'tor' && this.state.status === 'on' && !!this.controlPort
    this.state.nextAt = due ? Date.now() + ROTATE_MS : 0
    if (due) this.rotateTimer = setTimeout(() => void this.next(), ROTATE_MS)
  }
  /** One of the better countries, not the current one: untried ones first, then the fastest few. */
  private pick() {
    const now = Date.now()
    const list = TOR_COUNTRIES.filter((c) => c !== this.state.country && (this.failedUntil.get(c) ?? 0) < now)
    const ranked = list.sort((a, b) => (this.speed.get(a) ?? 0) - (this.speed.get(b) ?? 0)).slice(0, 4)
    return ranked[Math.floor(Math.random() * ranked.length)] ?? ''
  }
  /** Moves to another country through the running Tor, so pages never pause. Falls back to any country if none answers. */
  async next() {
    if (this.state.mode !== 'tor' || this.state.status !== 'on' || this.state.changing || !this.controlPort) return
    const run = this.run
    this.clearTimer()
    this.set({ changing: true, note: '' })
    try {
      for (let i = 0; i < 3; i++) {
        const c = this.pick()
        if (!c) break
        try {
          await this.control([`SETCONF ExitNodes={${c.toLowerCase()}} StrictNodes=1`, 'SIGNAL NEWNYM'])
          const t0 = Date.now()
          await this.probe?.closeAllConnections()
          const where = await this.locate(0, 12_000)
          if (run !== this.run) return
          this.speed.set(c, Date.now() - t0)
          this.set({ ...where, changing: false })
          return
        } catch {
          if (run !== this.run) return
          this.failedUntil.set(c, Date.now() + 30 * 60_000)
        }
      }
      await this.control(['RESETCONF ExitNodes StrictNodes', 'SIGNAL NEWNYM']).catch(() => {})
      await this.probe?.closeAllConnections()
      const where = await this.locate(0).catch(() => null)
      if (run === this.run) this.set({ ...(where ?? {}), changing: false, note: where ? '' : 'The VPN is not answering right now.' })
    } finally {
      if (run === this.run) { if (this.state.changing) this.set({ changing: false }); this.schedule(); this.emit('change') }
    }
  }
  /** Sends commands to Tor's control port, signing in with the cookie file Tor wrote. */
  private control(cmds: string[]) {
    return new Promise<void>((ok, no) => {
      if (!this.controlPort) return no(new Error('Tor is not running'))
      let cookie: string
      try { cookie = readFileSync(join(this.dir, 'control_auth_cookie')).toString('hex') } catch { return no(new Error('Tor is not ready')) }
      const lines = [`AUTHENTICATE ${cookie}`, ...cmds, 'QUIT']
      const s = tcp(this.controlPort, '127.0.0.1')
      let buf = '', got = 0
      s.setTimeout(10_000, () => { s.destroy(); no(new Error('Tor did not answer')) })
      s.on('error', no)
      s.on('data', (d) => {
        buf += String(d)
        for (let i = buf.indexOf('\r\n'); i >= 0; i = buf.indexOf('\r\n')) {
          const line = buf.slice(0, i); buf = buf.slice(i + 2)
          if (!/^\d{3} /.test(line)) continue
          if (!line.startsWith('250')) { s.destroy(); return no(new Error(line)) }
          if (++got === lines.length) { s.end(); ok() }
        }
      })
      s.write(lines.join('\r\n') + '\r\n')
    })
  }

  private launch(exe: string, args: string[], run: number) {
    if (!existsSync(this.bin(exe))) throw new Error('A part of the VPN is missing. Install Rapid again.')
    const c = spawn(this.bin(exe), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], cwd: this.dir })
    this.child = c
    c.on('exit', () => {
      if (run !== this.run || this.child !== c) return
      this.child = null
      if (this.state.status !== 'on') return
      // It stopped by itself. Pages stay blocked while it is started again.
      if (++this.drops > 3) this.set({ status: 'error', note: 'The VPN keeps stopping.' })
      else { this.set({ status: 'connecting', progress: 0 }); setTimeout(() => { if (run === this.run && this.state.mode !== 'off') void this.connect(this.state.mode, this.state.want) }, 1500) }
    })
    return c
  }

  private async startTor(port: number, want: string, run: number) {
    const file = join(this.dir, 'torrc'), control = await freePort()
    // Changing by itself starts anywhere, which connects fastest; the first change comes after five minutes.
    if (settings.s.vpnRotate) want = ''
    await rm(join(this.dir, 'control_auth_cookie'), { force: true })
    writeFileSync(file, [
      `SocksPort 127.0.0.1:${port}`, `DataDirectory "${slashes(join(this.dir, 'tor'))}"`, `GeoIPFile "${slashes(this.bin('geoip'))}"`, `GeoIPv6File "${slashes(this.bin('geoip6'))}"`,
      'ClientOnly 1', 'AvoidDiskWrites 1', `ControlPort 127.0.0.1:${control}`, 'CookieAuthentication 1', `CookieAuthFile "${slashes(join(this.dir, 'control_auth_cookie'))}"`, 'Log notice stdout', `__OwningControllerProcess ${process.pid}`, ...(want ? [`ExitNodes {${want.toLowerCase()}}`, 'StrictNodes 1'] : []), '',
    ].join('\n'))
    const c = this.launch('tor.exe', ['-f', file, '--defaults-torrc', join(this.dir, 'none'), '--ignore-missing-torrc'], run)
    return new Promise<void>((ok, no) => {
      let quiet: NodeJS.Timeout
      const wait = () => { clearTimeout(quiet); quiet = setTimeout(() => { no(new Error(want ? 'No server answered in that country. Try Automatic.' : 'Tor could not be reached. This network may block it.')) }, 60_000) }
      wait()
      c.once('error', no)
      c.once('exit', () => { clearTimeout(quiet); no(new Error('Tor stopped while starting.')) })
      c.stdout!.on('data', (d) => {
        const n = Number(/.*Bootstrapped (\d+)%/s.exec(String(d))?.[1] ?? -1)
        if (n < 0) return
        wait()
        if (run === this.run && this.state.status === 'connecting') this.set({ progress: n })
        if (n === 100) { clearTimeout(quiet); this.controlPort = control; ok() }
      })
    })
  }

  private get saved() { return join(this.dir, 'wireguard.bin') }
  /** The file holds a private key, so it is kept encrypted with the Windows account. */
  importFile(name: string, text: string) {
    parseWireGuard(text)
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows could not encrypt the VPN key')
    writeAtomic(this.saved, safeStorage.encryptString(text))
    settings.update({ vpnFile: name.slice(0, 60) })
    this.set({ file: name.slice(0, 60) })
  }
  private async startWireGuard(port: number, run: number) {
    if (!existsSync(this.saved)) throw new Error('Choose a WireGuard file first.')
    const conf = wireproxyConfig(parseWireGuard(safeStorage.decryptString(readFileSync(this.saved))), port)
    const file = join(this.dir, 'run.conf')
    writeFileSync(file, conf, { mode: 0o600 })
    try {
      const c = this.launch('wireproxy.exe', ['-s', '-c', file], run)
      await new Promise<void>((ok, no) => { c.once('error', no); c.once('exit', () => no(new Error('This WireGuard file did not work.'))); setTimeout(ok, 1200) })
    } finally { await rm(file, { force: true }) }
  }

  private async locate(port: number, wait = 15_000) {
    if (!this.probe) { this.probe = session.fromPartition('vpn-check'); this.sessions.delete(this.probe) }
    if (port) { await this.probe.setProxy({ mode: 'fixed_servers', proxyRules: `socks5://127.0.0.1:${port}` }); await this.probe.closeAllConnections() }
    for (const url of this.traceUrls) {
      try {
        const r = await this.probe.fetch(url, { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(wait) })
        const text = await r.text(), ip = /^ip=([\da-f.:]+)$/m.exec(text)?.[1]
        if (r.ok && ip) return { ip, country: this.countryOf(ip) || (/^loc=([A-Z]{2})$/m.exec(text)?.[1] ?? '') }
      } catch { /* try the next one */ }
    }
    throw new Error('The VPN server did not answer.')
  }
  private countryOf(ip: string) {
    const p = ip.split('.').map(Number)
    if (p.length !== 4) return ''
    const n = ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]
    try {
      for (const line of readFileSync(this.bin('geoip'), 'latin1').split('\n')) {
        const [from, to, code] = line.split(',')
        if (n >= Number(from) && n <= Number(to) && code) return code.trim().slice(0, 2)
      }
    } catch { /* the check page also names the country */ }
    return ''
  }
}
export const vpn = new Vpn()
