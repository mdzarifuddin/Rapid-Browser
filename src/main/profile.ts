import { app, session, desktopCapturer, dialog, type Session, type WebContents } from 'electron'
import { rm } from 'fs/promises'
import { join } from 'path'
import { randomBytes } from 'crypto'
import { Store } from './db'
import { Downloads } from './downloads'
import { settings } from './settings'
import { blocker, dnsBlocks, familyBlock, familyBlockUrl, shieldOnFor } from './protection'
import { serveRapid, PRELOAD } from './protocol'
import { loadExtensions } from './extensions'
import { hostOf, isLocalHost, stripTracking } from '../shared/url'
import { isYouTube, safeSearchUrl } from '../shared/family'
import type { Profile } from '../shared/types'

/** What the browser window layer provides to a profile. */
export interface Host {
  blockPage(wc: WebContents, url: string, reason: string): void
  countBlocked(webContentsId: number): void
  foundMedia(webContentsId: number, url: string, type: string, size: number): void
  ask(wc: WebContents, host: string, what: string): Promise<boolean>
  changed(p: ProfileContext): void
}

const PERMISSIONS: Record<string, string> = { audio: 'Microphone', video: 'Camera', notifications: 'Notifications', geolocation: 'Location', 'clipboard-read': 'Clipboard', midi: 'MIDI devices', midiSysex: 'MIDI devices', 'display-capture': 'Screen sharing', 'storage-access': 'Cookies inside other sites', 'top-level-storage-access': 'Cookies inside other sites' }
export const permissionLabel = (kind: string) => PERMISSIONS[kind] ?? kind

export class ProfileContext {
  readonly ses: Session
  readonly store: Store
  readonly downloads: Downloads
  /** Sites that failed over HTTPS and were opened over HTTP by the user, this run only. */
  readonly httpAllowed = new Set<string>()

  constructor(readonly profile: Profile, readonly isPrivate: boolean, private host: Host) {
    this.ses = isPrivate ? session.fromPartition('private-' + randomBytes(8).toString('hex')) : session.fromPartition('persist:profile-' + profile.id)
    this.store = new Store(isPrivate ? null : ProfileContext.dir(profile.id))
    this.downloads = new Downloads(this.ses, this.store, () => this.host.changed(this))
    this.setup()
    void loadExtensions(this).then(() => this.host.changed(this))
  }
  get extensionsPath() { return join(ProfileContext.dir(this.profile.id), 'extensions') }
  static dir(id: string) { return join(app.getPath('userData'), 'profiles', id) }

  private setup() {
    const { ses } = this
    serveRapid(ses)
    ses.registerPreloadScript({ type: 'frame', filePath: PRELOAD })
    ses.setSpellCheckerLanguages(['en-US'])
    this.setupRequests()
    this.setupPermissions()
  }

  private setupRequests() {
    const wr = this.ses.webRequest
    wr.onBeforeRequest((d, cb) => {
      const url = d.url
      if (!/^(https?|wss?):/.test(url)) return cb({})
      const host = hostOf(url)
      const s = settings.s
      const main = d.resourceType === 'mainFrame'
      const reason = familyBlock(host) ?? (main || d.resourceType === 'subFrame' ? familyBlockUrl(url) : null)
      if (reason) {
        cb({ cancel: true })
        if (main && d.webContents) this.host.blockPage(d.webContents, url, reason)
        return
      }
      if (main || d.resourceType === 'subFrame') {
        { const safe = safeSearchUrl(url); if (safe) return cb({ redirectURL: safe }) }
      }
      if (main) {
        if (s.stripTracking && d.method === 'GET') { const clean = stripTracking(url); if (clean) return cb({ redirectURL: clean }) }
        if (s.httpsFirst && d.method === 'GET' && url.startsWith('http:') && !isLocalHost(host) && !this.httpAllowed.has(host)) return cb({ redirectURL: 'https' + url.slice(4) })
        const verdict = dnsBlocks(host)
        if (verdict === false) return cb({})
        const done = (bad: boolean) => { cb(bad ? { cancel: true } : {}); if (bad && d.webContents) this.host.blockPage(d.webContents, url, 'dns') }
        if (verdict === true) done(true); else void verdict.then(done)
        return
      }
      const page = hostOf(d.webContents && !d.webContents.isDestroyed() ? d.webContents.getURL() : d.referrer)
      const engine = blocker()
      if (!engine || !shieldOnFor(page)) return cb({})
      engine.onBeforeRequest(d as any, (r: any) => {
        if ((r.cancel || r.redirectURL) && d.webContentsId !== undefined) this.host.countBlocked(d.webContentsId)
        cb(r)
      })
    })
    wr.onBeforeSendHeaders((d, cb) => {
      const h = d.requestHeaders
      h['Sec-GPC'] = '1'
      if (isYouTube(hostOf(d.url))) h['YouTube-Restrict'] = 'Moderate'
      cb({ requestHeaders: h })
    })
    wr.onHeadersReceived((d, cb) => {
      const type = String(Object.entries(d.responseHeaders ?? {}).find(([k]) => k.toLowerCase() === 'content-type')?.[1]?.[0] ?? '').split(';')[0].toLowerCase()
      if (/^(video|audio)\//.test(type) && d.webContentsId !== undefined && d.statusCode < 300) {
        const h = (n: string) => Object.entries(d.responseHeaders ?? {}).find(([k]) => k.toLowerCase() === n)?.[1]?.[0]
        this.host.foundMedia(d.webContentsId, d.url, type, Number(h('content-range')?.split('/')[1] ?? h('content-length') ?? 0) || 0)
      }
      const engine = blocker()
      const page = d.resourceType === 'mainFrame' ? hostOf(d.url) : hostOf(d.webContents && !d.webContents.isDestroyed() ? d.webContents.getURL() : d.referrer)
      if (!engine || !/^http/.test(d.url) || !shieldOnFor(page)) return cb({})
      engine.onHeadersReceived(d as any, cb as any)
    })
  }

  private setupPermissions() {
    const always = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock', 'window-placement', 'speaker-selection'])
    const names: Record<string, string> = { notifications: 'show notifications', geolocation: 'know your location', 'clipboard-read': 'read your clipboard', openExternal: 'open another app on this PC', midi: 'use MIDI devices', midiSysex: 'use MIDI devices', 'display-capture': 'share your screen', 'storage-access': 'use its cookies on this page', 'top-level-storage-access': 'use its cookies on this page' }
    const key = (origin: string, p: string) => `perm:${origin}:${p}`
    const originOf = (u: string) => { try { return new URL(u).origin } catch { return '' } }

    this.ses.setPermissionRequestHandler((wc, permission, cb, details: any) => {
      if (always.has(permission)) return cb(true)
      const origin = originOf(details.requestingUrl || wc.getURL())
      if (!origin || (!origin.startsWith('https:') && !isLocalHost(hostOf(origin)))) return cb(false)
      const kinds: string[] = permission === 'media' ? (details.mediaTypes?.length ? details.mediaTypes : ['audio', 'video']) : [permission]
      const what = permission === 'media' ? `use your ${kinds.map((k) => k === 'video' ? 'camera' : 'microphone').sort().join(' and ')}` : names[permission]
      if (!what) return cb(false)
      const saved = kinds.map((k) => this.store.get<string>(key(origin, k), ''))
      if (saved.includes('deny')) return cb(false)
      if (permission !== 'openExternal' && saved.every((x) => x === 'allow')) return cb(true)
      this.host.ask(wc, hostOf(origin), what).then((ok) => {
        if (permission !== 'openExternal') kinds.forEach((k) => this.store.set(key(origin, k), ok ? 'allow' : 'deny'))
        cb(ok)
      }, () => cb(false))
    })
    this.ses.setPermissionCheckHandler((_wc, permission, origin, details: any) => {
      if (always.has(permission)) return true
      const o = originOf(origin)
      const kinds = permission === 'media' ? [details.mediaType === 'video' ? 'video' : 'audio'] : [permission]
      return kinds.every((k) => this.store.get<string>(key(o, k), '') === 'allow')
    })
    this.ses.setDevicePermissionHandler(() => false)
    this.ses.setDisplayMediaRequestHandler(async (_req, cb) => {
      try {
        const sources = (await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })).slice(0, 9)
        const { response } = await dialog.showMessageBox({ type: 'question', title: 'Share your screen', message: 'What do you want to share?', buttons: [...sources.map((s) => s.name.slice(0, 60)), 'Cancel'], cancelId: sources.length, defaultId: sources.length, noLink: false })
        if (sources[response]) cb({ video: sources[response] }); else (cb as any)(null)
      } catch { try { (cb as any)(null) } catch { /* request is gone */ } }
    })
  }

  async clearData() {
    this.store.clearHistory(); this.store.clearPrefix('icon:')
    await this.ses.clearStorageData()
    await this.ses.clearCache()
  }
  async dispose(remove = false) {
    this.downloads.stop()
    if (this.isPrivate || remove) await this.ses.clearStorageData().catch(() => {})
    this.store.close()
    if (remove) await rm(ProfileContext.dir(this.profile.id), { recursive: true, force: true })
  }
}
