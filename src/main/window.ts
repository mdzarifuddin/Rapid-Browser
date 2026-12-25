import { menuIcon } from './menuicons'
import { BaseWindow, Menu, WebContentsView, clipboard, dialog, nativeTheme, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { writeFile } from 'fs/promises'
import type { ProfileContext } from './profile'
import { PRELOAD } from './protocol'
import { PrintPreview } from './print'
import { settings } from './settings'
import { vpn } from './vpn'
import { freemem, totalmem } from 'os'
import { domainToUnicode } from 'url'
import { trustOf } from '../shared/trust'
import { familyBlock, knownSites } from './protection'
import { hostOf, displayUrl, resolveInput, ENGINES } from '../shared/url'
import type { LoginAsk, FindState, MediaFile, TabState, WindowState } from '../shared/types'

export interface SavedTab { url: string; title: string; pinned: boolean }
interface Hooks { onClosed(w: BrowserWin): void; saveSession(ctx: ProfileContext): void; openWindow(ctx: ProfileContext, url: string): void }
const SLEEP_AFTER = 10 * 60_000
const MAX_AWAKE = 6, MAX_AWAKE_LOW = 3
let tabSeq = 0

export class Tab {
  readonly id = ++tabSeq
  view: WebContentsView | null = null
  url: string; title: string; favicon = ''
  loading = false; pinned: boolean; muted = false
  /** Counts addresses the person opened, and where the page went by itself since the last one. */
  turn = 0; moved = ''
  media: MediaFile[] = []
  /** A video has played here, and the address it can be saved from when that is not the page itself. */
  hasVideo = false; videoUrl = ''
  translate: TabState['translate'] = null
  login: LoginAsk | null = null; loginStep: 'password' | 'user' = 'password'
  loginTry: { host: string; user: string; pass: string; at: number; known: boolean } | null = null
  loginUser: { host: string; user: string } | null = null
  blocked = 0; lastActive = Date.now(); dirty = false; lastInput = 0
  history: { entries: Electron.NavigationEntry[]; index: number } | null = null
  constructor(saved: SavedTab) { this.url = saved.url; this.title = saved.title; this.pinned = saved.pinned }
  get wc(): WebContents | null { const w = this.view?.webContents; return w && !w.isDestroyed() ? w : null }
}

export class BrowserWin {
  static all = new Set<BrowserWin>()
  static byWebContents(id: number): { win: BrowserWin; tab: Tab | null } | null {
    for (const w of BrowserWin.all) {
      if (!w.ui.webContents.isDestroyed() && w.ui.webContents.id === id) return { win: w, tab: null }
      if (w.toast && !w.toast.webContents.isDestroyed() && w.toast.webContents.id === id) return { win: w, tab: null }
      const tab = w.tabs.find((t) => t.wc?.id === id)
      if (tab) return { win: w, tab }
    }
    return null
  }

  readonly base: BaseWindow
  readonly ui: WebContentsView
  /** A small note at the top right, above the page, such as a ready update. */
  private toast: WebContentsView | null = null
  /** The print preview, when open. Its picture of the pages sits above the browser UI. */
  preview: PrintPreview | null = null
  tabs: Tab[] = []
  activeId = 0
  private closed: SavedTab[] = []
  private top = 84
  private overlay = false
  private htmlFullscreen = false
  private find: FindState = { open: false, active: 0, total: 0 }
  private findText = ''
  private asks: { id: number; host: string; what: string; tabId: number; done: (ok: boolean) => void; drop: () => void }[] = []
  private pushTimer: NodeJS.Timeout | null = null
  private afterUnlock: (() => void) | null = null
  private loginCb: ((u?: string, p?: string) => void) | null = null

  constructor(readonly ctx: ProfileContext, saved: SavedTab[], private hooks: Hooks) {
    this.base = new BaseWindow({ width: 1280, height: 840, minWidth: 520, minHeight: 400, show: false, title: 'Rapid Browser', titleBarStyle: 'hidden', titleBarOverlay: this.overlayColors(), backgroundColor: nativeTheme.shouldUseDarkColors ? '#16191d' : '#dfe4e9' })
    this.ui = new WebContentsView({ webPreferences: { preload: PRELOAD, partition: 'rapid-ui', sandbox: true, contextIsolation: true, spellcheck: false } })
    this.ui.setBackgroundColor('#00000000')
    this.base.contentView.addChildView(this.ui)
    const uwc = this.ui.webContents
    uwc.setWindowOpenHandler(() => ({ action: 'deny' }))
    uwc.on('will-navigate', (e) => e.preventDefault())
    uwc.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit' && !this.base.isDestroyed()) { this.overlay = false; this.loadUi() } })
    uwc.once('did-finish-load', () => { if (!this.base.isDestroyed()) this.base.show() })
    this.loadUi()
    this.base.on('resize', () => this.layout())
    const added = () => this.uiSend('extensions'), exts = this.ctx.ses.extensions
    exts.on('extension-loaded', added); exts.on('extension-unloaded', added)
    this.base.on('closed', () => { exts.off('extension-loaded', added); exts.off('extension-unloaded', added); this.destroy() })
    this.base.on('focus', () => { if (!this.overlay) this.active?.wc?.focus() })
    BrowserWin.all.add(this)
    const list = saved.length ? saved : [{ url: 'rapid://newtab/', title: 'New tab', pinned: false }]
    this.tabs = list.map((t) => new Tab(t))
    this.activate(this.tabs[0].id)
  }
  private loadUi() { void this.ui.webContents.loadURL('rapid://ui/').catch(() => {}) }
  private overlayColors() {
    const dark = nativeTheme.shouldUseDarkColors
    return this.ctx.isPrivate ? { color: '#2a2140', symbolColor: '#ffffff', height: 40 } : { color: dark ? '#16191d' : '#dfe4e9', symbolColor: dark ? '#e8eaed' : '#22282e', height: 40 }
  }
  retheme() { this.base.setTitleBarOverlay(this.overlayColors()); this.push() }
  get active() { return this.tabs.find((t) => t.id === this.activeId) }

  // ---- layout -------------------------------------------------------------
  layout() {
    if (this.base.isDestroyed()) return
    const { width, height } = this.base.getContentBounds()
    this.ui.setBounds({ x: 0, y: 0, width, height })
    const y = this.htmlFullscreen ? 0 : this.top
    this.active?.view?.setBounds({ x: 0, y, width, height: Math.max(0, height - y) })
    this.toast?.setBounds({ x: Math.max(0, width - BrowserWin.TOAST_W - 12), y: this.top + 8, width: Math.min(BrowserWin.TOAST_W, width), height: BrowserWin.TOAST_H })
    this.restack()
  }
  private restack() {
    const v = this.active?.view
    if (!v || this.base.isDestroyed()) return
    // The last child is drawn on top: the page normally, the browser UI while a menu is open.
    const order = this.overlay && !this.htmlFullscreen ? [v, this.ui] : [this.ui, v]
    order.forEach((x) => this.base.contentView.addChildView(x))
    if (this.preview) this.base.contentView.addChildView(this.preview.view)
    if (this.toast) {
      // Menus open at the same corner, so the note waits while one is open.
      this.toast.setVisible(!this.overlay && !this.htmlFullscreen && !this.preview)
      this.base.contentView.addChildView(this.toast)
    }
  }
  static readonly TOAST_W = 372
  static readonly TOAST_H = 132
  setToast(on: boolean) {
    if (this.base.isDestroyed() || on === !!this.toast) return
    if (on) {
      const v = new WebContentsView({ webPreferences: { preload: PRELOAD, partition: 'rapid-ui', sandbox: true, contextIsolation: true, spellcheck: false } })
      v.setBackgroundColor('#00000000')
      v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      v.webContents.on('will-navigate', (e) => e.preventDefault())
      void v.webContents.loadURL('rapid://toast/').catch(() => {})
      this.toast = v
      this.layout()
    } else {
      const v = this.toast!
      this.toast = null
      this.base.contentView.removeChildView(v)
      if (!v.webContents.isDestroyed()) v.webContents.close()
    }
  }
  toastSend(event: string, ...args: unknown[]) { if (this.toast && !this.toast.webContents.isDestroyed()) this.toast.webContents.send('ui:event', event, ...args) }
  setTop(px: number) { this.top = Math.max(40, Math.min(400, Math.round(px) || 84)); this.layout() }
  setOverlay(on: boolean, refocus = true) {
    if (this.overlay === on) return
    this.overlay = on; this.restack()
    if (!on && refocus) this.active?.wc?.focus()
  }
  uiSend(event: string, ...args: unknown[]) { if (!this.ui.webContents.isDestroyed()) this.ui.webContents.send('ui:event', event, ...args) }
  focusUi(event: string) { this.ui.webContents.focus(); this.uiSend(event) }

  // ---- tabs ---------------------------------------------------------------
  open(url = 'rapid://newtab/', { background = false, after = true } = {}) {
    const t = new Tab({ url, title: '', pinned: false })
    const at = after && this.active ? this.tabs.indexOf(this.active) + 1 : this.tabs.length
    this.tabs.splice(Math.max(at, this.tabs.filter((x) => x.pinned).length), 0, t)
    if (background) this.wake(t); else this.activate(t.id)
    if (!background && url.startsWith('rapid://newtab')) this.focusUi('focus-address')
    this.changed()
    return t
  }
  private adopt(t: Tab, view: WebContentsView) {
    t.view = view
    view.setBackgroundColor(nativeTheme.shouldUseDarkColors ? '#16191d' : '#ffffff')
    // Give background tabs a real size so pages lay out correctly before they are shown.
    const { width, height } = this.base.getContentBounds()
    view.setBounds({ x: 0, y: this.top, width, height: Math.max(0, height - this.top) })
    this.wire(t, view.webContents)
  }
  private wake(t: Tab) {
    if (t.view) return
    this.adopt(t, new WebContentsView({ webPreferences: { session: this.ctx.ses, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true, webviewTag: false, plugins: true, safeDialogs: true, spellcheck: true } }))
    const wc = t.wc!
    if (t.muted) wc.setAudioMuted(true)
    if (t.history?.entries.length) wc.navigationHistory.restore(t.history).catch(() => {})
    else wc.loadURL(t.url).catch(() => {})
    t.history = null
  }
  activate(id: number) {
    const t = this.tabs.find((x) => x.id === id)
    if (!t) return
    const prev = this.active
    if (prev && prev !== t) {
      prev.lastActive = Date.now()
      this.closeFind()
      if (prev.view) this.base.contentView.removeChildView(prev.view)
    }
    this.activeId = id; t.lastActive = Date.now()
    this.wake(t); this.layout()
    if (!this.overlay) t.wc?.focus()
    this.changed()
  }
  step(delta: number) { const i = this.tabs.findIndex((t) => t.id === this.activeId); this.activate(this.tabs[(i + delta + this.tabs.length) % this.tabs.length].id) }
  private dropAsks(tabId: number) { const gone = this.asks.filter((a) => a.tabId === tabId); this.asks = this.asks.filter((a) => a.tabId !== tabId); gone.forEach((a) => a.drop()) }
  close(id: number) {
    const i = this.tabs.findIndex((t) => t.id === id)
    if (i < 0) return
    const [t] = this.tabs.splice(i, 1)
    if (/^https?:/.test(t.url)) { this.closed.push({ url: t.url, title: t.title, pinned: false }); if (this.closed.length > 25) this.closed.shift() }
    this.dropAsks(id)
    if (t.view) { this.base.contentView.removeChildView(t.view); t.wc?.close() }
    t.view = null
    if (!this.tabs.length) { this.base.close(); return }
    if (this.activeId === id) this.activate(this.tabs[Math.min(i, this.tabs.length - 1)].id)
    this.changed()
  }
  reopen() { const s = this.closed.pop(); if (s) this.open(s.url, { after: false }) }
  move(id: number, to: number) {
    const i = this.tabs.findIndex((t) => t.id === id)
    if (i < 0) return
    const [t] = this.tabs.splice(i, 1)
    const pins = this.tabs.filter((x) => x.pinned).length
    this.tabs.splice(t.pinned ? Math.min(to, pins) : Math.max(to, pins), 0, t)
    this.changed()
  }
  pin(id: number) { const t = this.tabs.find((x) => x.id === id); if (t) { t.pinned = !t.pinned; this.move(id, t.pinned ? this.tabs.length : 0) } }
  mute(id: number) { const t = this.tabs.find((x) => x.id === id); if (t) { t.muted = !t.muted; t.wc?.setAudioMuted(t.muted); this.push() } }
  /** Sleeping would lose nothing: not visible, playing, recording, pinned or half-filled. */
  private canSleep(t: Tab) {
    const wc = t.wc
    return !!wc && t.id !== this.activeId && !t.pinned && !t.dirty && !t.loading && !wc.isCurrentlyAudible() && !wc.isBeingCaptured() && !wc.isDevToolsOpened()
  }
  /** Frees memory across all windows: long-unused tabs always, and the oldest ones sooner when many are open or RAM runs low. */
  static saveMemory(now = Date.now(), lowRam = freemem() / totalmem() < 0.2) {
    const awake = [...BrowserWin.all].flatMap((w) => w.tabs.filter((t) => t.wc).map((t) => ({ w, t }))).sort((a, b) => a.t.lastActive - b.t.lastActive)
    let extra = awake.length - (lowRam ? MAX_AWAKE_LOW : MAX_AWAKE)
    for (const { w, t } of awake) {
      const idle = now - t.lastActive
      if (!w.canSleep(t) || !(idle > SLEEP_AFTER || (extra > 0 && idle > 60_000))) continue
      w.sleep(t); extra--
    }
  }
  private sleep(t: Tab) {
    const wc = t.wc
    if (wc) {
      t.history = { entries: wc.navigationHistory.getAllEntries(), index: wc.navigationHistory.getActiveIndex() }
      const v = t.view!; t.view = null
      this.base.contentView.removeChildView(v); v.webContents.close()
    }
  }

  navigate(input: string) {
    const url = resolveInput(input, settings.s.engine)
    if (url.startsWith(ENGINES[settings.s.engine].search)) this.ctx.store.addSearch(input.trim().slice(0, 300))
    this.go(url)
  }
  go(url: string) {
    const t = this.active
    if (!t || !/^(https?|rapid):/.test(url)) return
    this.wake(t); t.loading = true
    const wc = t.wc!, from = hostOf(wc.getURL()), began = Date.now(), turn = ++t.turn; t.moved = ''
    // A page that moves itself along at this moment (TikTok does) can cancel the address the person chose. That one wins.
    wc.loadURL(url).catch((e) => { if (e?.code === 'ERR_ABORTED' && t.turn === turn && t.moved && from && hostOf(t.moved) === from && from !== hostOf(url) && Date.now() - began < 5000) setTimeout(() => { if (t.turn === turn && !wc.isDestroyed()) { t.loading = true; wc.loadURL(url).catch(() => {}) } }, 100) })
    this.setOverlay(false); t.wc!.focus(); this.push()
  }
  internal(page: string) {
    const url = `rapid://${page}/`
    const open = this.tabs.find((t) => t.url.startsWith(url))
    if (open) this.activate(open.id)
    else if (this.active?.url.startsWith('rapid://newtab')) this.go(url)
    else this.open(url)
  }

  /** Video calls can reveal the real address around a proxy, so that path is closed while the VPN is on. */
  private guardCalls(wc: WebContents) { wc.setWebRTCIPHandlingPolicy(vpn.protecting ? 'disable_non_proxied_udp' : 'default_public_interface_only') }
  /** The route to the internet changed. Pages that failed meanwhile are tried again. */
  static rerouted() {
    for (const w of BrowserWin.all) for (const t of w.tabs) {
      if (!t.wc) continue
      w.guardCalls(t.wc)
      const failed = t.wc.getURL().startsWith('rapid://error') ? new URL(t.wc.getURL()).searchParams.get('u') : null
      if (failed && /^https?:/.test(failed) && vpn.state.status !== 'connecting') t.wc.loadURL(failed).catch(() => {})
    }
  }

  private wire(t: Tab, wc: WebContents) {
    this.guardCalls(wc)
    wc.on('page-title-updated', (_e, title) => { t.title = title; if (/^https?:/.test(t.url)) this.ctx.store.setTitle(t.url, title); this.push() })
    wc.on('page-favicon-updated', (_e, urls) => { void this.loadFavicon(t, urls[0]) })
    wc.on('did-start-loading', () => { t.loading = true; this.push() })
    wc.on('did-stop-loading', () => { t.loading = false; this.push() })
    wc.on('did-start-navigation', (d) => { if (d.isMainFrame) t.moved = d.url; if (d.isMainFrame && !d.isSameDocument) { t.blocked = 0; t.dirty = false; t.media = []; if (t.login?.kind !== 'save') t.login = null; t.hasVideo = false; t.videoUrl = ''; t.translate = null; this.dropAsks(t.id) } })
    const landed = (url: string) => {
      if (hostOf(url) !== hostOf(t.url)) t.favicon = ''
      t.url = url
      if (/^https?:/.test(url)) this.ctx.store.visit(url, wc.getTitle() || url)
      this.changed()
    }
    wc.on('did-navigate', (_e, url) => { t.title = wc.getTitle() || displayUrl(url); landed(url) })
    wc.on('did-navigate-in-page', (_e, url, isMain) => { if (isMain) landed(url) })
    wc.on('did-fail-load', (_e, code, desc, url, isMain) => { // -3 is a stopped load and -20 one we cancelled, which shows its own blocked page.
      if (isMain && code !== -3 && code !== -20 && !url.startsWith('rapid:')) this.showError(t, code, desc, url) })
    wc.on('render-process-gone', (_e, d) => { if (d.reason !== 'clean-exit' && d.reason !== 'killed') this.showError(t, 0, 'crashed', t.url) })
    let asking = false
    wc.on('unresponsive', async () => {
      if (asking || this.base.isDestroyed()) return
      asking = true
      const { response } = await dialog.showMessageBox(this.base, { type: 'warning', title: 'Page not responding', message: `${t.title || hostOf(t.url)} has stopped responding.`, detail: 'Your other tabs are not affected.', buttons: ['Wait', 'Reload page', 'Close tab'], defaultId: 0, cancelId: 0 })
      asking = false
      if (response === 1 && t.wc) { t.wc.forcefullyCrashRenderer(); t.wc.reload() }
      if (response === 2) this.close(t.id)
    })
    const guard = (e: { url: string; preventDefault(): void }) => {
      // An empty URL (a fresh about:blank popup, before any load) is NOT trusted:
      // only a real rapid:// page counts as internal. Treating empty as internal let
      // a blank popup navigate itself to a rapid://, file:// or chrome:// URL and pick
      // up the privileged internal surface. (App-initiated loadURL() does not fire
      // will-navigate, so the browser's own rapid:// pages still load fine.)
      const internal = wc.getURL().startsWith('rapid://')
      if (/^(rapid|file|chrome|devtools|view-source):/i.test(e.url) && !internal) e.preventDefault()
    }
    wc.on('will-navigate', guard)
    wc.on('will-frame-navigate', guard)
    wc.on('will-redirect', (e) => { if (/^(rapid|file|chrome):/i.test(e.url)) e.preventDefault() })
    wc.on('input-event', (_e, i) => { if (['mouseDown', 'mouseUp', 'keyDown', 'rawKeyDown', 'keyUp', 'gestureTap', 'touchEnd'].includes(i.type)) t.lastInput = Date.now() })
    wc.setWindowOpenHandler((d) => {
      if (!/^(https?|about|blob):/.test(d.url || 'about:blank')) return { action: 'deny' }
      // Popups that did not follow a click or key press are ads.
      if (Date.now() - t.lastInput > 3000) { t.blocked++; this.push(); return { action: 'deny' } }
      if (familyBlock(hostOf(d.url))) { this.open(`rapid://blocked/?r=adult&u=${encodeURIComponent(d.url)}`); return { action: 'deny' } }
      if (d.disposition === 'new-window' && !d.features) { this.hooks.openWindow(this.ctx, d.url); return { action: 'deny' } }
      return {
        action: 'allow',
        outlivesOpener: true,
        // Reusing the page Chromium made keeps window.opener, which sign-in popups need.
        createWindow: (options) => {
          const given = (options as { webContents?: WebContents }).webContents
          const view = given ? new WebContentsView({ webContents: given }) : new WebContentsView({ webPreferences: options.webPreferences })
          const child = new Tab({ url: d.url || 'about:blank', title: '', pinned: false })
          this.tabs.splice(this.tabs.indexOf(t) + 1, 0, child)
          this.adopt(child, view)
          if (!given && d.url) view.webContents.loadURL(d.url, { httpReferrer: d.referrer }).catch(() => {})
          if (d.disposition === 'background-tab') this.changed(); else this.activate(child.id)
          return view.webContents
        },
      }
    })
    wc.on('destroyed', () => { if (t.view && this.tabs.includes(t) && !t.wc) this.close(t.id) })
    wc.on('audio-state-changed', () => this.push())
    wc.on('zoom-changed', (_e, dir) => this.zoom(dir === 'in' ? 1 : -1))
    wc.on('found-in-page', (_e, r) => { if (this.find.open) { this.find = { open: true, active: r.activeMatchOrdinal, total: r.matches }; this.push() } })
    wc.on('enter-html-full-screen', () => { this.htmlFullscreen = true; this.base.setFullScreen(true); this.layout() })
    wc.on('leave-html-full-screen', () => { this.htmlFullscreen = false; this.base.setFullScreen(false); this.layout() })
    wc.on('context-menu', (_e, p) => this.contextMenu(wc, p))
    wc.on('login', (e, _d, info, cb) => { e.preventDefault(); this.loginCb?.(); this.loginCb = cb; this.ui.webContents.focus(); this.uiSend('login', info.host) })
  }
  answerLogin(user?: string, pass?: string) { const cb = this.loginCb; this.loginCb = null; if (user === undefined) cb?.(); else cb?.(user, pass ?? '') }

  block(t: Tab, url: string, reason: string) { t.wc?.loadURL(`rapid://blocked/?r=${reason}&u=${encodeURIComponent(url)}`).catch(() => {}) }
  private showError(t: Tab, code: number, desc: string, url: string) {
    t.wc?.loadURL(`rapid://error/?c=${code}&d=${encodeURIComponent(desc)}&u=${encodeURIComponent(url)}`).catch(() => {})
  }
  private async loadFavicon(t: Tab, url?: string) {
    if (!url) return
    try {
      if (url.startsWith('data:image/')) { if (url.length < 100_000) t.favicon = url }
      else if (/^https?:/.test(url)) {
        const page = hostOf(t.url)
        const r = await this.ctx.ses.fetch(url, { signal: AbortSignal.timeout(8000) })
        const type = r.headers.get('content-type')?.split(';')[0] ?? ''
        const b = Buffer.from(await r.arrayBuffer())
        if (r.ok && /^image\/[\w.+-]+$/.test(type) && b.length < 100_000 && page === hostOf(t.url)) t.favicon = `data:${type};base64,${b.toString('base64')}`
      }
      if (t.favicon && /^https?:/.test(t.url)) this.ctx.store.set(`icon:${hostOf(t.url)}`, t.favicon)
      this.push()
    } catch { /* the letter icon is used instead */ }
  }

  private contextMenu(wc: WebContents, p: Electron.ContextMenuParams) {
    const m: MenuItemConstructorOptions[] = []
    const web = (u: string) => /^https?:/.test(u)
    const engine = ENGINES[settings.s.engine]
    if (web(p.linkURL)) m.push(
      { icon: menuIcon('tab'), label: 'Open link in new tab', click: () => this.open(p.linkURL, { background: true }) },
      { icon: menuIcon('link'), label: 'Copy link', click: () => clipboard.writeText(p.linkURL) },
      { icon: menuIcon('download'), label: 'Save link', click: () => wc.downloadURL(p.linkURL) }, { type: 'separator' })
    if (p.mediaType === 'image' || p.mediaType === 'video') {
      if (settings.s.blur) m.push({ icon: menuIcon('eye'), label: `Show blurred ${p.mediaType} (PIN)`, click: () => this.withPin(() => p.frame?.send('blur:reveal', p.srcURL)) })
      if (p.mediaType === 'image') m.push({ icon: menuIcon('copy'), label: 'Copy image', click: () => this.withSafe(() => wc.copyImageAt(p.x, p.y)) })
      if (web(p.srcURL)) m.push({ icon: menuIcon('download'), label: `Save ${p.mediaType}`, click: () => this.withSafe(() => wc.downloadURL(p.srcURL)) })
      if (p.mediaType === 'video') m.push({ icon: menuIcon('pip'), label: 'Picture in picture', click: () => this.pip(p.frame) })
      m.push({ type: 'separator' })
    }
    p.dictionarySuggestions.slice(0, 4).forEach((s) => m.push({ icon: menuIcon('pencil'), label: s, click: () => wc.replaceMisspelling(s) }))
    if (p.isEditable) m.push({ role: 'undo', icon: menuIcon('undo') }, { role: 'redo', icon: menuIcon('redo') }, { type: 'separator' }, { role: 'cut', icon: menuIcon('cut') }, { role: 'copy', icon: menuIcon('copy') }, { role: 'paste', icon: menuIcon('paste') }, { role: 'selectAll', icon: menuIcon('all') })
    else if (p.selectionText.trim()) {
      const q = p.selectionText.trim().slice(0, 200)
      m.push({ role: 'copy', icon: menuIcon('copy') }, { icon: menuIcon('search'), label: `Search ${engine.name} for “${(q.length > 30 ? q.slice(0, 30) + '…' : q).replace(/&/g, '&&')}”`, click: () => this.open(engine.search + encodeURIComponent(q)) })
    }
    if (!m.length) m.push(
      { icon: menuIcon('back'), label: 'Back', enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { icon: menuIcon('forward'), label: 'Forward', enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { icon: menuIcon('reload'), label: 'Reload', click: () => wc.reload() }, { type: 'separator' },
      { icon: menuIcon('print'), label: 'Print…', click: () => this.printPreview() }, { icon: menuIcon('pdf'), label: 'Save as PDF…', click: () => this.printPreview(true) })
    Menu.buildFromTemplate(m).popup({ window: this.base })
  }
  /** Copying or saving a picture would skip the blur, so it needs the PIN while blur is on. */
  private withSafe(run: () => void) { if (settings.s.blur) this.withPin(run); else run() }
  withPin(run: () => void) { if (settings.unlocked) run(); else { this.afterUnlock = run; this.focusUi('ask-pin') } }
  unlocked() { const f = this.afterUnlock; this.afterUnlock = null; f?.() }

  /** Opens the print preview for a tab's page (the active one unless given). Saving as PDF starts with that choice. */
  printPreview(toPdf = false, wc = this.active?.wc) {
    if (!wc || wc.isDestroyed() || this.preview || this.base.isDestroyed()) return
    if (this.active?.wc !== wc) { const t = this.tabs.find((x) => x.wc === wc); if (!t) return; this.activate(t.id) }
    this.preview = new PrintPreview(wc, { base: this.base, push: () => this.push(), closePreview: () => this.closePreview() }, toPdf)
    this.restack(); this.push(); this.ui.webContents.focus()
  }
  closePreview() {
    const p = this.preview
    if (!p) return
    this.preview = null
    if (!this.base.isDestroyed()) this.base.contentView.removeChildView(p.view)
    p.dispose(); this.restack(); this.push()
  }
  zoom(d: number) { const wc = this.active?.wc; if (wc) { wc.setZoomLevel(d === 0 ? 0 : Math.max(-5, Math.min(7, wc.getZoomLevel() + d * 0.5))); this.push() } }

  /** Runs as a user action, which Chromium requires before it opens the small window. */
  pip(frame?: Electron.WebFrameMain | null) {
    const code = `(() => { if (document.pictureInPictureElement) { document.exitPictureInPicture(); return } const all = [...document.querySelectorAll('video')]; (all.find((v) => !v.paused) ?? all[0])?.requestPictureInPicture().catch(() => {}) })()`
    for (const f of frame ? [frame] : this.active?.wc?.mainFrame.framesInSubtree ?? []) f.executeJavaScript(code, true).catch(() => {})
  }

  // ---- translate ----------------------------------------------------------
  offerTranslate(t: Tab, lang: string) {
    if (!/^[a-z]{2,3}$/.test(lang) || lang === 'en' || settings.s.translateNever.includes(lang)) return
    let name = lang
    try { name = new Intl.DisplayNames(['en'], { type: 'language' }).of(lang) ?? lang } catch { return }
    t.translate = { lang, name, state: 'offer' }
    if (settings.s.translateAlways.includes(lang)) this.translate(t, 'on'); else this.push()
  }
  translate(t: Tab, to: 'on' | 'original' | 'close') {
    if (!t.translate) return
    if (to === 'on') { t.translate.state = 'on'; t.wc?.mainFrame.send('page:translate', true) }
    else if (to === 'original') { t.translate.state = 'offer'; t.wc?.mainFrame.send('page:translate', false) }
    else t.translate = null
    this.push()
  }

  // ---- find ---------------------------------------------------------------
  openFind() { this.find = { open: true, active: 0, total: 0 }; this.push(); this.focusUi('focus-find') }
  findNext(text: string, forward = true) {
    const wc = this.active?.wc
    if (!wc) return
    if (!text) { wc.stopFindInPage('clearSelection'); this.find = { open: true, active: 0, total: 0 }; this.findText = ''; this.push(); return }
    wc.findInPage(text, { forward, findNext: text !== this.findText }); this.findText = text
  }
  closeFind() { if (this.find.open) { this.active?.wc?.stopFindInPage('keepSelection'); this.find = { open: false, active: 0, total: 0 }; this.findText = ''; this.push() } }

  // ---- permissions --------------------------------------------------------
  ask(tabId: number, host: string, what: string) {
    return new Promise<boolean>((done, drop) => { this.asks.push({ id: Math.floor(Math.random() * 1e9), host, what, tabId, done, drop }); this.push() })
  }
  answer(id: number, ok: boolean) { const a = this.asks.find((x) => x.id === id); this.asks = this.asks.filter((x) => x.id !== id); a?.done(ok); this.push() }

  // ---- state --------------------------------------------------------------
  private tabState(t: Tab): TabState {
    const wc = t.wc, on = t.id === this.activeId
    return {
      id: t.id, url: t.url, display: displayUrl(t.url), title: t.title || displayUrl(t.url) || 'New tab', favicon: t.favicon, loading: t.loading,
      canBack: wc?.navigationHistory.canGoBack() ?? false, canForward: wc?.navigationHistory.canGoForward() ?? false,
      pinned: t.pinned, muted: t.muted, audible: wc?.isCurrentlyAudible() ?? false, blocked: t.blocked,
      bookmarked: on && this.ctx.store.isBookmarked(t.url), zoom: on && wc ? Math.round(wc.getZoomFactor() * 100) : 100,
      trust: trustOf(displayUrl(t.url) === t.url ? t.url : '', knownSites, domainToUnicode(hostOf(t.url))),
      media: t.media, hasVideo: t.hasVideo, translate: t.translate, login: t.login,
    }
  }
  state(): WindowState {
    const a = this.asks.find((x) => x.tabId === this.activeId)
    return { tabs: this.tabs.map((t) => this.tabState(t)), activeId: this.activeId, profile: this.ctx.profile, isPrivate: this.ctx.isPrivate, permission: a ? { id: a.id, host: a.host, what: a.what } : null, find: this.find, vpn: vpn.state, settings: settings.view(), print: this.preview?.state ?? null }
  }
  push() {
    if (this.pushTimer) return
    this.pushTimer = setTimeout(() => { this.pushTimer = null; if (!this.base.isDestroyed()) this.uiSend('state', this.state()) }, 30)
  }
  private changed() { this.push(); this.hooks.saveSession(this.ctx) }
  savedTabs(): SavedTab[] { return this.tabs.map((t) => ({ url: displayUrl(t.url) || t.url, title: t.title, pinned: t.pinned })).filter((t) => /^(https?|rapid):/.test(t.url)) }
  private destroy() {
    if (this.pushTimer) clearTimeout(this.pushTimer)
    this.asks.forEach((a) => a.drop()); this.asks = []
    BrowserWin.all.delete(this)
    // Views are not closed with a BaseWindow, so close each page here.
    const tabs = this.tabs; this.tabs = []
    tabs.forEach((t) => t.wc?.close())
    if (!this.ui.webContents.isDestroyed()) this.ui.webContents.close()
    if (this.toast && !this.toast.webContents.isDestroyed()) this.toast.webContents.close()
    this.toast = null
    this.preview?.dispose(); this.preview = null
    this.hooks.onClosed(this)
  }
}
