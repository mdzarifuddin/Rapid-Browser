import { app, dialog, net, shell, type Session } from 'electron'
import { existsSync } from 'fs'
import { open, rename, rm, stat, writeFile, type FileHandle } from 'fs/promises'
import { basename, extname, join } from 'path'
import { execFile } from 'child_process'
import { runVideo, videoTemp, type Playlist } from './video'
import { mkdirSync } from 'fs'
import type { Store } from './db'
import { hostOf } from '../shared/url'
import { vpn } from './vpn'
import http from 'http'
import https from 'https'
import type { DownloadItem } from '../shared/types'

const RISKY = new Set(['.exe', '.msi', '.bat', '.cmd', '.com', '.ps1', '.scr', '.vbs', '.vbe', '.js', '.jse', '.wsf', '.jar', '.lnk', '.hta', '.reg', '.dll', '.iso', '.img', '.msix', '.appx', '.url'])
const START = 8, MOST = 16, PIECE = 1024 * 1024, MIN_SPLIT = 4 * 1024 * 1024, RETRIES = 6, SAMPLE = 65536

/** Everything needed to continue a split download, also after a restart. */
/** `source` is the link the person clicked; `url` is where it led, which on many sites stops working after a while. */
interface Plan { url: string; source: string; referrer: string; tag: string; piece: number; done: number[]; partial: Record<number, number>; direct: boolean }
interface Part { status: number; header(name: string): string | null; body: AsyncIterable<Uint8Array>; drop(): void }
class Refused extends Error {}
class Changed extends Error {}
/** Chromium shares six connections, or a single HTTP/2 one, per site. These give every piece its own. */
const AGENTS = { 'http:': new http.Agent({ keepAlive: true, maxSockets: 32 }), 'https:': new https.Agent({ keepAlive: true, maxSockets: 32 }) }
export interface VideoChoice { url: string; height: number; audio: '' | 'mp3' | 'm4a'; login: boolean; list?: string }
type Saved = DownloadItem & { plan?: Plan; video?: VideoChoice }
/** A stretch of the file one connection is filling, counted in pieces. `end` moves closer when another connection takes over the tail. */
interface Run { next: number; end: number }
interface Live { info: Saved; native?: Electron.DownloadItem; abort?: AbortController; samples: [number, number][]; again?: boolean }

/** Downloads one file in pieces over several connections at once, like a download manager. */
export class Downloads {
  private live = new Map<number, Live>()
  private lastNotice = 0

  constructor(private ses: Session, private store: Store, private changed: () => void) {
    // Playlists that were still running last time carry on.
    setTimeout(() => { try { this.pump() } catch { /* profile closed */ } }, 6000).unref()
    ses.on('will-download', (_e, item, wc) => {
      const info: Saved = this.create(item.getURL(), item.getFilename(), item.getTotalBytes())
      item.setSavePath(info.path)
      const d: Live = { info, native: item, samples: [] }
      this.live.set(info.id, d)
      this.save(d)
      this.follow(d, item)
      const page = wc && !wc.isDestroyed() ? wc.getURL() : ''
      void this.trySplit(d, item, /^https?:/.test(page) ? page : '')
    })
  }
  private create(url: string, name: string, total: number, dir = app.getPath('downloads')): Saved {
    const clean = basename(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '').slice(-180) || 'download'
    const ext = extname(clean), stem = basename(clean, ext)
    const busy = new Set([...this.live.values()].map((d) => d.info.path))
    let path = join(dir, clean)
    for (let i = 1; existsSync(path) || existsSync(path + '.rapidpart') || busy.has(path); i++) path = join(dir, `${stem} (${i})${ext}`)
    return { id: Date.now() * 100 + Math.floor(Math.random() * 100), name: basename(path), path, url, total, received: 0, state: 'active', started: Date.now(), risky: RISKY.has(ext.toLowerCase()), speed: 0, connections: 1 }
  }
  private save(d: Live) { if (this.closed) return; try { this.store.saveDownload(d.info) } catch { /* profile closed */ } this.changed() }
  private tick(d: Live) {
    const now = Date.now()
    d.samples.push([now, d.info.received])
    while (d.samples.length > 2 && now - d.samples[0][0] > 3000) d.samples.shift()
    const [t, r] = d.samples[0]
    d.info.speed = now > t ? Math.max(0, Math.round(((d.info.received - r) * 1000) / (now - t))) : 0
    if (now - this.lastNotice > 250) { this.lastNotice = now; this.changed() }
  }
  private async finish(d: Live, state: DownloadItem['state']) {
    d.info.state = state; d.info.speed = 0
    this.live.delete(d.info.id)
    // Mark the file as coming from the internet so Windows SmartScreen checks it.
    if (state === 'done') { delete d.info.plan; await writeFile(d.info.path + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {}) }
    this.save(d)
  }

  // ---- one connection, handled by Chromium ----------------------------------
  private follow(d: Live, item: Electron.DownloadItem) {
    item.on('updated', (_e, state) => {
      if (d.native !== item) return
      d.info.received = item.getReceivedBytes(); d.info.total = item.getTotalBytes()
      d.info.state = item.isPaused() || state === 'interrupted' ? 'paused' : 'active'
      this.tick(d)
    })
    item.once('done', (_e, state) => {
      if (d.native !== item) return
      d.info.received = item.getReceivedBytes()
      void this.finish(d, state === 'completed' ? 'done' : state === 'cancelled' ? 'cancelled' : 'failed')
    })
  }

  // ---- several connections --------------------------------------------------
  /** Switches to several connections when the server clearly supports it; otherwise the normal download just continues. */
  private async trySplit(d: Live, item: Electron.DownloadItem, referrer: string) {
    const total = item.getTotalBytes(), url = item.getURL(), strong = item.getETag() || item.getLastModifiedTime(), tag = strong.startsWith('W/') ? '' : strong
    if (total < MIN_SPLIT || !/^https?:/.test(url)) return
    try {
      const works = async (direct: boolean) => {
        const r = await this.fetchRange({ url, referrer, tag, direct }, 0, 0, AbortSignal.timeout(6000))
        r.drop()
        return r.status === 206 && !r.header('content-encoding') && Number(r.header('content-range')?.split('/')[1]) === total
      }
      const direct = await works(true).catch(() => false)
      if (!direct && !await works(false)) return
      if (d.info.state !== 'active' || item.getState() !== 'progressing' || item.getReceivedBytes() > total * 0.6) return
      const plan: Plan = { url, source: item.getURLChain()[0] ?? url, referrer, tag, piece: Math.max(PIECE, Math.ceil(total / 4000)), done: [], partial: {}, direct }
      d.native = undefined
      item.cancel()
      // The same file, half finished earlier: carry on with that one through the new link.
      const old = await this.unfinished(d.info, plan)
      if (old) {
        this.live.delete(d.info.id); this.store.removeDownload(d.info.id)
        Object.assign(old.plan!, { url, source: plan.source, referrer, tag, direct }); old.url = url
        const again: Live = { info: old, samples: [] }
        this.live.set(old.id, again)
        return void await this.split(again)
      }
      d.info.plan = plan
      d.info.received = 0; d.samples = []
      await this.split(d)
    } catch (e) { console.error('Kept one connection:', (e as Error).message) }
  }
  private async fetchRange(p: Pick<Plan, 'url' | 'referrer' | 'tag' | 'direct'>, from: number, to: number, signal: AbortSignal): Promise<Part> {
    // With a VPN or an office proxy, everything stays inside Chromium so nothing goes around it.
    if (p.direct && !vpn.protecting && await this.ses.resolveProxy(p.url) === 'DIRECT') return this.ownConnection(p, from, to, signal)
    const r = await this.ses.fetch(p.url, { headers: { Range: `bytes=${from}-${to}`, ...(p.tag && { 'If-Range': p.tag }), 'Accept-Encoding': 'identity' }, referrer: p.referrer, cache: 'no-store', credentials: 'include', signal } as RequestInit)
    return { status: r.status, header: (n) => r.headers.get(n), body: r.body as unknown as AsyncIterable<Uint8Array>, drop: () => { void r.body?.cancel().catch(() => {}) } }
  }
  private async ownConnection(p: Pick<Plan, 'url' | 'referrer' | 'tag'>, from: number, to: number, signal: AbortSignal): Promise<Part> {
    const url = new URL(p.url), cookies = await this.ses.cookies.get({ url: p.url })
    const headers: Record<string, string> = { Range: `bytes=${from}-${to}`, ...(p.tag && { 'If-Range': p.tag }), 'Accept-Encoding': 'identity', Accept: '*/*', 'User-Agent': this.ses.getUserAgent() }
    if (cookies.length) headers.Cookie = cookies.map((c) => `${c.name}=${c.value}`).join('; ')
    // Other sites learn only which site the link was on, never the full page address.
    if (p.referrer) { const page = new URL(p.referrer); if (!(page.protocol === 'https:' && url.protocol === 'http:')) headers.Referer = page.origin === url.origin ? page.href.split('#')[0] : page.origin + '/' }
    return new Promise((ok, no) => {
      const secure = url.protocol === 'https:'
      const req = (secure ? https : http).get(url, { agent: AGENTS[secure ? 'https:' : 'http:'], headers, signal }, (res) => ok({ status: res.statusCode ?? 0, header: (n) => { const v = res.headers[n]; return v === undefined ? null : String(v) }, body: res, drop: () => { res.destroy() } }))
      req.setTimeout(20_000, () => req.destroy(new Error('The connection went quiet')))
      req.on('error', no)
    })
  }
  /** The VPN was switched: carry on over the new route. */
  reroute() {
    for (const d of this.live.values()) if (d.abort && d.info.state === 'active' && !vpn.state.held) { d.again = true; d.abort.abort('pause') }
  }
  /** Compares a small part we already have with the server's copy, so two different files are never joined. */
  private async sameFile(info: Saved, at: Pick<Plan, 'url' | 'referrer' | 'tag' | 'direct'>) {
    const p = info.plan!, i = p.done[p.done.length - 1] ?? Object.keys(p.partial).map(Number).find((k) => p.partial[k] >= SAMPLE)
    // Nothing to compare means nothing proves it is the same file.
    if (i === undefined) return false
    const from = i * p.piece, want = Math.min(SAMPLE, info.total - from), mine = Buffer.alloc(want), file = await open(info.path + '.rapidpart', 'r')
    try { await file.read(mine, 0, want, from) } finally { await file.close() }
    const r = await this.fetchRange(at, from, from + want - 1, AbortSignal.timeout(15_000))
    if (r.status !== 206) { r.drop(); return false }
    const theirs: Uint8Array[] = []
    for await (const c of r.body) theirs.push(c)
    return mine.equals(Buffer.concat(theirs))
  }
  private async unfinished(fresh: Saved, plan: Plan) {
    const plain = (n: string) => n.replace(/ \(\d+\)(?=\.[^.]*$|$)/, '')
    for (const x of this.store.downloads() as Saved[]) {
      if (x.id === fresh.id || !x.plan || this.live.has(x.id) || x.state === 'done' || x.total !== fresh.total || plain(x.name) !== plain(fresh.name) || !existsSync(x.path + '.rapidpart')) continue
      if (await this.sameFile(x, plan).catch(() => false)) return x
    }
    return null
  }
  /** Asks for the first byte and reports where the link finally led. */
  private trace(from: string, referrer: string) {
    return new Promise<{ url: string; status: number; range: string; tag: string }>((ok, no) => {
      let url = from
      const req = net.request({ url: from, session: this.ses, credentials: 'include', useSessionCookies: true, referrerPolicy: 'strict-origin-when-cross-origin', headers: { Range: 'bytes=0-0', 'Accept-Encoding': 'identity', ...(referrer && { Referer: referrer }) } })
      const timer = setTimeout(() => { req.abort(); no(new Error('No answer')) }, 15_000)
      req.on('redirect', (_s, _m, next) => { url = next })
      req.on('response', (res) => { clearTimeout(timer); const h = (n: string) => String(res.headers[n] ?? ''); ok({ url, status: res.statusCode, range: h('content-range'), tag: h('etag') || h('last-modified') }); req.abort() })
      req.on('error', (e) => { clearTimeout(timer); no(e) })
      req.end()
    })
  }
  /** The stored address no longer works. The original link usually leads to a fresh one, even weeks later. */
  private async renew(d: Live) {
    const p = d.info.plan!
    try {
      const r = await this.trace(p.source ?? p.url, p.referrer)
      if (r.status !== 206 || Number(r.range.split('/')[1]) !== d.info.total) return false
      const at = { url: r.url, referrer: p.referrer, tag: r.tag.startsWith('W/') ? '' : r.tag, direct: p.direct }
      if (!await this.sameFile(d.info, at)) return false
      Object.assign(p, at)
      return true
    } catch (e) { console.error('Link not renewed:', (e as Error).message); return false }
  }

  /**
   * Fills the file over many connections. Each takes the largest untouched stretch; when none is left it takes over
   * the second half of the busiest one, so no connection sits idle and the last part is not left to a slow one.
   * More connections are added while that makes the download faster.
   */
  private async split(d: Live, renewed = false): Promise<void> {
    const p = d.info.plan!, total = d.info.total, part = d.info.path + '.rapidpart', abort = new AbortController()
    d.abort = abort; d.again = false; d.info.state = 'active'; d.info.note = ''; d.info.connections = START
    let file: FileHandle | null = null, timer: NodeJS.Timeout | undefined
    // Written to the disk first and only then noted as finished, so a power cut cannot leave holes.
    const keep = async () => {
      const now = { ...d.info, plan: { ...p, done: [...p.done], partial: { ...p.partial } } }
      await file?.datasync().catch(() => {})
      try { if (this.live.get(d.info.id) === d) this.store.saveDownload(now) } catch { /* profile closed */ }
    }
    try {
      const fresh = !existsSync(part)
      if (fresh) {
        p.done = []; p.partial = {}
        await (await open(part, 'w')).close()
        // Without this, writing near the end of a large file makes Windows fill everything before it first.
        await new Promise<void>((r) => execFile('fsutil', ['sparse', 'setflag', part], { windowsHide: true, timeout: 3000 }, () => r()))
      }
      file = await open(part, 'r+')
      const out = file
      if (fresh) await out.truncate(total)
      const pieces = Math.ceil(total / p.piece), have = new Set(p.done), free: Run[] = [], busy = new Set<Run>()
      for (let i = 0; i < pieces; i++) if (!have.has(i)) { const last = free[free.length - 1]; if (last?.end === i) last.end++; else free.push({ next: i, end: i + 1 }) }
      const startOf = (i: number) => Math.min(total, i * p.piece)
      d.info.received = p.done.reduce((n, i) => n + startOf(i + 1) - startOf(i), 0) + Object.values(p.partial).reduce((n, x) => n + x, 0)
      this.save(d)
      if (!fresh && !p.tag && d.info.received >= SAMPLE * START && !await this.sameFile(d.info, p)) throw new Changed('The file on the server is different now')

      const size = (r: Run) => r.end - r.next
      const claim = (): Run | null => {
        free.sort((a, b) => size(b) - size(a))
        const longest = [...busy].sort((a, b) => size(b) - size(a))[0]
        let run: Run | undefined
        if (free.length && (!longest || size(free[0]) * 2 >= size(longest) || size(longest) < 2)) run = free.shift()
        else if (longest && size(longest) >= 2) { const middle = longest.next + Math.ceil(size(longest) / 2); run = { next: middle, end: longest.end }; longest.end = middle }
        if (run) busy.add(run)
        return run ?? null
      }
      let working = 0, refused = false, retire = 0
      const count = (n: number) => { working += n; d.info.connections = Math.max(1, working) }
      const worker = async () => {
        let tries = 0
        for (let run = claim(); run; run = claim()) {
          let moved = false
          try {
            let at = startOf(run.next) + (p.partial[run.next] ?? 0)
            const r = await this.fetchRange(p, at, startOf(run.end) - 1, abort.signal)
            if (r.status === 200) { r.drop(); throw new Changed('The file on the server is different now') }
            if (r.status !== 206) { r.drop(); throw new Refused(`Server answered ${r.status}`) }
            for await (let chunk of r.body) {
              const limit = startOf(run.end)
              if (at + chunk.length > limit) chunk = chunk.subarray(0, Math.max(0, limit - at))
              await out.write(chunk, 0, chunk.length, at)
              at += chunk.length; d.info.received += chunk.length; moved = true
              while (run.next < run.end && at >= startOf(run.next + 1)) { delete p.partial[run.next]; p.done.push(run.next++) }
              if (run.next < run.end && at > startOf(run.next)) p.partial[run.next] = at - startOf(run.next)
              this.tick(d)
              if (at >= startOf(run.end)) break
              if (retire > 0) { retire--; busy.delete(run); free.push(run); count(-1); return }
            }
            if (run.next < run.end) throw new Error('Connection ended early')
            busy.delete(run); tries = 0
          } catch (e) {
            busy.delete(run)
            if (run.next < run.end) free.push(run)
            if (abort.signal.aborted || e instanceof Changed) throw e
            tries = moved ? 0 : tries + 1
            // Many servers allow only a few connections. The others take this part, and we carry on with fewer.
            if (working > 1 && (e instanceof Refused || tries > 2)) { refused = true; count(-1); return }
            if (tries > RETRIES || (e instanceof Refused && tries > 2)) throw e
            await new Promise((r) => setTimeout(r, Math.min(15_000, 500 * 2 ** tries)))
          }
        }
        count(-1)
      }
      const jobs: Promise<void>[] = []
      let bad: unknown
      const add = () => { count(1); jobs.push(worker().catch((e) => { bad ??= e; abort.abort(e) })) }
      for (let i = 0; i < Math.min(START, pieces); i++) add()

      // Try more connections, and keep them only when they really help.
      let beats = 0, before = 0
      timer = setInterval(() => {
        void keep()
        if (refused || !working || total - d.info.received < 32 * 1024 * 1024) return
        beats++
        if (beats === 1) { before = d.info.speed; for (let i = working; i < MOST; i++) add() }
        else if (beats === 2 && d.info.speed < before * 1.12) retire = Math.max(0, working - START)
      }, 5000)
      for (let n = 0; n < jobs.length;) { n = jobs.length; await Promise.all(jobs) }
      clearInterval(timer)
      if (bad) throw bad
      if (p.done.length !== pieces) throw new Error('Connection ended early')
      await out.sync(); file = null; await out.close()
      if ((await stat(part)).size !== total) throw new Error('Size does not match')
      await rename(part, d.info.path)
      d.info.received = total
      await this.finish(d, 'done')
    } catch (e) {
      clearInterval(timer)
      await keep(); await file?.close().catch(() => {})
      const wanted = abort.signal.reason
      if (wanted === 'cancel') { await rm(part, { force: true }).catch(() => {}); await this.finish(d, 'cancelled'); return }
      if (wanted === 'pause') { await this.finish(d, 'paused'); if (d.again) void this.action(d.info.id, 'resume'); return }
      console.error('Download stopped:', (e as Error)?.message)
      const link = e instanceof Refused || e instanceof Changed
      if (link && !renewed && await this.renew(d)) return this.split(d, true)
      // What has arrived is kept, so Resume continues instead of starting over.
      d.info.note = e instanceof Changed ? 'changed' : link ? 'expired' : 'offline'
      await this.finish(d, 'paused')
      if (!link) this.whenOnline(d.info.id)
    }
  }
  private closed = false
  /** The internet went away: carry on by itself when it is back. */
  private whenOnline(id: number, wait = 5000) {
    setTimeout(() => {
      if (this.closed || this.live.has(id)) return
      const x = this.store.downloads().find((y) => y.id === id)
      if (x?.state !== 'paused' || x.note !== 'offline') return
      if (net.isOnline() && !vpn.state.held) void this.action(id, 'resume'); else this.whenOnline(id, 15_000)
    }, wait).unref()
  }

  // ---- video sites ----------------------------------------------------------
  /** Saves a video or only its sound in the chosen quality. */
  video(choice: VideoChoice, title: string, size: number) {
    const info: Saved = this.create(choice.url, `${title.replace(/[<>:"/\\|?*]/g, ' ').slice(0, 120).trim()}${choice.height ? ` (${choice.height}p)` : ''}.${choice.audio || 'mp4'}`, size)
    info.video = choice
    this.startVideo({ info, samples: [] })
    return info.id
  }
  /** Every video of a playlist, in its own folder. Two are saved at a time; the rest wait, also after a restart. */
  playlist(p: Playlist, height: number, audio: VideoChoice['audio']) {
    if (!p.videos.length) return 0
    const safe = (n: string) => n.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ').replace(/[. ]+$/, '').trim()
    const dir = join(app.getPath('downloads'), safe(p.title) || 'Playlist'), digits = String(p.videos.length).length, first = Date.now() * 100
    mkdirSync(dir, { recursive: true })
    const already = new Set((this.store.downloads() as Saved[]).filter((x) => x.video?.list === p.key && x.state !== 'cancelled' && x.video.audio === audio && (x.state !== 'done' || existsSync(x.path))).map((x) => x.url))
    p.videos.forEach((v, i) => {
      if (already.has(v.url)) return
      const info = this.create(v.url, `${String(i + 1).padStart(digits, '0')} ${safe(v.title).slice(0, 110)}.${audio || 'mp4'}`, 0, dir)
      // Later videos get lower numbers, so the list shows the first one on top.
      this.store.saveDownload(Object.assign(info, { id: first + p.videos.length - i, state: 'paused' as const, note: 'queued', video: { url: v.url, height, audio, login: false, list: p.key } }))
    })
    this.pump(); this.changed()
    return (this.store.downloads() as Saved[]).find((x) => x.video?.list === p.key)?.id ?? 0
  }
  private pump() {
    if (this.closed || vpn.state.held) return
    let busy = [...this.live.values()].filter((d) => d.info.video?.list).length
    for (const x of this.store.downloads() as Saved[]) {
      if (busy >= 2) break
      if (x.video?.list && x.state === 'paused' && x.note === 'queued' && !this.live.has(x.id)) { busy++; this.startVideo({ info: x, samples: [] }) }
    }
  }
  newest() { return this.store.downloads()[0]?.id ?? 0 }
  async waitNewer(than: number) { for (let i = 0; i < 100; i++) { const id = this.newest(); if (id > than) return id; await new Promise((r) => setTimeout(r, 100)) } return 0 }
  /** For the small popup on a video: this file, or the whole playlist it belongs to. */
  progress(id: number, whole: boolean) {
    const all = this.list(), raw = this.store.downloads() as Saved[], d = all.find((x) => x.id === id)
    if (!d) return null
    const mb = (n: number) => (n / 1e6).toFixed(n > 1e8 ? 0 : 1) + ' MB', speed = (n: number) => n ? `, ${mb(n)}/s` : ''
    const key = raw.find((x) => x.id === id)?.video?.list
    if (whole && key) {
      const ids = new Set(raw.filter((x) => x.video?.list === key).map((x) => x.id)), mine = all.filter((x) => ids.has(x.id) && x.state !== 'cancelled'), done = mine.filter((x) => x.state === 'done').length
      const part = mine.reduce((n, x) => n + (x.state === 'done' ? 1 : x.total ? Math.min(1, x.received / x.total) : 0), 0), active = mine.some((x) => x.state === 'active' || x.note === 'queued')
      return { state: !mine.length ? 'cancelled' : done === mine.length ? 'done' : active ? 'active' : 'paused', percent: Math.round(part / Math.max(1, mine.length) * 100), text: `${done} of ${mine.length} videos saved${speed(mine.reduce((n, x) => n + x.speed, 0))}` }
    }
    return { state: d.state, percent: d.state === 'done' ? 100 : d.total ? Math.min(99, Math.round(d.received / d.total * 100)) : 0, text: d.state === 'done' ? d.name : d.note === 'joining' ? 'Joining picture and sound' : d.state === 'paused' && d.note ? d.note : `${mb(d.received)}${d.total ? ` of ${mb(d.total)}` : ''}${speed(d.speed)}` }
  }
  private startVideo(d: Live) {
    const abort = new AbortController(), { info } = d
    this.live.set(info.id, d)
    d.abort = abort; d.again = false; info.state = 'active'; info.note = ''; info.connections = 1
    this.save(d)
    void runVideo(this.ses, info.id, info.video!, info.path, abort.signal, (got, total, joining) => {
      info.received = got; if (total > info.total) info.total = total
      info.note = joining ? 'joining' : ''
      this.tick(d)
    }).then(async () => {
      info.total = info.received = (await stat(info.path)).size; info.note = ''
      await this.finish(d, 'done')
    }).catch(async (e: Error) => {
      const why = abort.signal.reason
      if (why === 'cancel') { await rm(videoTemp(info.id), { recursive: true, force: true }).catch(() => {}); return this.finish(d, 'cancelled') }
      info.note = why === 'pause' ? '' : e.message.slice(0, 200)
      await this.finish(d, 'paused')
      if (d.again) void this.action(info.id, 'resume')
    }).finally(() => this.pump())
  }

  // ---- used by the Downloads page -------------------------------------------
  list(): DownloadItem[] {
    return this.store.downloads().map((saved) => {
      const s = saved as Saved, d = this.live.get(s.id)?.info ?? s
      const { plan, video, ...item } = d
      return this.live.has(s.id) || (item.state !== 'active' && item.state !== 'paused') ? item : { ...item, speed: 0, state: plan || video ? 'paused' as const : 'failed' as const }
    })
  }
  /** Drops everything still waiting in a playlist. */
  clearQueue() { for (const x of this.store.downloads() as Saved[]) if (x.note === 'queued' && !this.live.has(x.id)) this.store.removeDownload(x.id); this.changed() }
  add(url: string) { this.ses.downloadURL(url) }
  /** Where the file came from, to get a new link after the old one expired. */
  pageOf(id: number) { const x = this.store.downloads().find((y) => y.id === id) as Saved | undefined; return x?.plan?.referrer || x?.plan?.source || x?.url || '' }
  private async drop(info: Saved) { await rm(info.path + '.rapidpart', { force: true }).catch(() => {}); if (info.video) await rm(videoTemp(info.id), { recursive: true, force: true }).catch(() => {}) }
  async action(id: number, action: string) {
    const d = this.live.get(id), info = d?.info ?? this.store.downloads().find((x) => x.id === id) as Saved | undefined
    if (!info) return
    if (action === 'pause' && !d && info.note === 'queued') { info.note = ''; this.store.saveDownload(info) }
    else if (action === 'pause') { d?.native?.pause(); d?.abort?.abort('pause') }
    else if (action === 'resume') {
      if (d?.native) d.native.resume()
      else if (!d && info.video) this.startVideo({ info, samples: [] })
      else if (!d && info.plan) { const again: Live = { info, samples: [] }; this.live.set(id, again); void this.split(again) }
    } else if (action === 'cancel') {
      if (d) { d.native?.cancel(); d.abort?.abort('cancel') } else { await this.drop(info); info.state = 'cancelled'; delete info.plan; this.store.saveDownload(info) }
    } else if (action === 'retry' && !d) {
      await this.drop(info); this.store.removeDownload(id)
      if (info.video) this.video(info.video, basename(info.name, extname(info.name)).replace(/ \(\d+p\)( \(\d+\))?$/, ''), info.total); else this.add(info.plan?.source ?? info.url)
    }
    else if (action === 'show') shell.showItemInFolder(info.path)
    else if (action === 'remove' && !d) { if (info.state !== 'done') await this.drop(info); this.store.removeDownload(id) }
    else if (action === 'open' && info.state === 'done') {
      if (info.risky) {
        const { response } = await dialog.showMessageBox({ type: 'warning', title: 'Open this file?', message: `${info.name} can run programs on your PC.`, detail: `It came from ${hostOf(info.url) || 'an unknown site'}. Open it only if you trust that site.`, buttons: ['Cancel', 'Open'], defaultId: 0, cancelId: 0 })
        if (response !== 1) return
      }
      await shell.openPath(info.path)
    }
    this.changed()
  }
  /** Split downloads keep their finished pieces for next time. */
  stop() { this.closed = true; this.live.forEach((d) => { if (d.abort) { this.store.saveDownload({ ...d.info, state: 'paused', ...(d.info.video?.list && { note: 'queued' }) } as Saved); d.abort.abort('pause') } else d.native?.cancel() }) }
}
