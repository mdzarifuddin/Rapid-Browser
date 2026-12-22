import { app, ipcMain, Menu, nativeTheme, protocol, session, type MenuItemConstructorOptions } from 'electron'
import { spawn } from 'child_process'
import { basename, join } from 'path'
import { getDomain } from 'tldts-experimental'
import { settings } from './settings'
import { ProfileContext, type Host } from './profile'
import { BrowserWin, type SavedTab } from './window'
import { serveRapid } from './protocol'
import { applyCustomFilters, blocker, checkDns, familyBlock, isDnsFiltered, loadProtection, shieldOnFor, updateLists, warmDns } from './protection'
import { check, classifier } from './blur'
import { install, listExtensions } from './extensions'
import { translateTexts } from './translate'
import { sponsorSegments } from './sponsor'
import { registerIpc } from './ipc'
import { formFound, formGone, lockPasswords, typed, userTyped, watchScreenLock } from './passwords'
import { isPlaylist, playlistInfo, updateVideoTool, videoInfo } from './video'
import { look, take, videoAddress } from './grab'
import { vpn } from './vpn'
import { updater } from './updater'
import { hostOf } from '../shared/url'
import { PAGE_BLOCK_SCORE, hostMatches, scorePage } from '../shared/family'

protocol.registerSchemesAsPrivileged([{ scheme: 'rapid', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } }])
if (process.env.RAPID_DATA_DIR) app.setPath('userData', process.env.RAPID_DATA_DIR)
app.setAppUserModelId('com.rapidbrowser.app')
app.enableSandbox()
// Present as the Chromium version this really is, without app names that make sites unique to us.
app.userAgentFallback = app.userAgentFallback.replace(/\s(?:Electron|rapid-browser|RapidBrowser|Rapid Browser)\/\S+/gi, '')

const contexts = new Map<string, ProfileContext>()
let quitting = false
const urlFrom = (argv: string[]) => argv.slice(1).find((a) => /^https?:\/\//i.test(a))

const host: Host = {
  blockPage(wc, url, reason) { const f = BrowserWin.byWebContents(wc.id); if (f?.tab) setImmediate(() => f.win.block(f.tab!, url, reason)) },
  countBlocked(id) { const f = BrowserWin.byWebContents(id); if (f?.tab) { f.tab.blocked++; f.win.ctx.store.addBlocked(); f.win.push() } },
  foundMedia(id, url, type, size) {
    const f = BrowserWin.byWebContents(id)
    // Short pieces of a stream are not complete files, and YouTube's terms do not allow saving its videos.
    if (!f?.tab || (size && size < 200_000) || /\.(ts|m4s)(\?|$)/i.test(url) || hostMatches(hostOf(f.tab.wc?.getURL() ?? ''), ['youtube.com']) || f.tab.media.some((m) => m.url === url)) return
    let name = 'media'
    try { name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'media') } catch { /* odd name */ }
    f.tab.media = [...f.tab.media, { url, name, type, size }].slice(-30); f.win.push()
  },
  ask(wc, h, what) { const f = BrowserWin.byWebContents(wc.id); return f?.tab ? f.win.ask(f.tab.id, h, what) : Promise.resolve(false) },
  changed(ctx) { for (const w of BrowserWin.all) if (w.ctx === ctx) { w.uiSend('downloads'); w.tabs.forEach((t) => { if (t.url.startsWith('rapid://downloads')) t.wc?.send('ui:event', 'downloads') }) } },
}

const saveTimers = new Map<ProfileContext, NodeJS.Timeout>()
function saveNow(ctx: ProfileContext) {
  clearTimeout(saveTimers.get(ctx)); saveTimers.delete(ctx)
  const wins = [...BrowserWin.all].filter((w) => w.ctx === ctx && w.tabs.length)
  if (!ctx.isPrivate && wins.length) ctx.store.set('session', wins.map((w) => w.savedTabs()))
}
const hooks = {
  saveSession(ctx: ProfileContext) { if (!quitting && !ctx.isPrivate && !saveTimers.has(ctx)) saveTimers.set(ctx, setTimeout(() => saveNow(ctx), 1000)) },
  openWindow(ctx: ProfileContext, url: string) { newWindow(ctx, [{ url, title: '', pinned: false }]) },
  onClosed(w: BrowserWin) {
    clearTimeout(saveTimers.get(w.ctx)); saveTimers.delete(w.ctx)
    if ([...BrowserWin.all].some((x) => x.ctx === w.ctx)) saveNow(w.ctx)
    else if (w.ctx.isPrivate) void w.ctx.dispose()
  },
}
function newWindow(ctx: ProfileContext, tabs: SavedTab[] = []) { const w = new BrowserWin(ctx, tabs, hooks); w.setToast(updateNoteShown()); return w }
const updateNoteShown = () => updater.state.status === 'ready' && !updater.state.dismissed
function updateChanged() {
  const show = updateNoteShown()
  for (const w of BrowserWin.all) {
    w.setToast(show); w.toastSend('update', updater.state)
    w.tabs.forEach((t) => { if (t.url.startsWith('rapid://settings')) t.wc?.send('ui:event', 'update', updater.state) })
  }
}

export function openProfile(id: string, url?: string) {
  const p = settings.profiles.find((x) => x.id === id) ?? settings.profiles[0]
  let ctx = contexts.get(p.id)
  if (!ctx) { ctx = new ProfileContext(p, false, host); contexts.set(p.id, ctx) }
  const open = [...BrowserWin.all].find((w) => w.ctx === ctx)
  if (open) { if (url) open.open(url); open.base.show(); open.base.focus(); return }
  const saved = settings.s.restore && settings.s.onboarded ? ctx.store.get<SavedTab[][]>('session', []) : []
  const sets = saved.filter((s) => s.length)
  if (!sets.length) newWindow(ctx, url ? [{ url, title: '', pinned: false }] : [])
  else sets.forEach((s, i) => { const w = newWindow(ctx!, s); if (url && i === 0) w.open(url) })
}
export const openPrivate = (ctx: ProfileContext) => newWindow(new ProfileContext(ctx.profile, true, host))
export const openSameProfile = (ctx: ProfileContext) => newWindow(ctx)
export async function deleteProfile(id: string) {
  if (settings.profiles.length < 2) throw new Error('Keep at least one profile')
  const p = settings.profiles.find((x) => x.id === id)
  if (!p) return
  const ctx = contexts.get(id) ?? new ProfileContext(p, false, host)
  for (const w of [...BrowserWin.all]) if (w.ctx === ctx) w.base.close()
  contexts.delete(id)
  settings.removeProfile(id)
  await ctx.dispose(true)
}

/** Keyboard shortcuts. The menu itself is hidden; Electron still handles its keys everywhere. */
function buildMenu() {
  const win = () => [...BrowserWin.all].find((w) => w.base.isFocused())
  const item = (label: string, keys: string | string[], run: (w: BrowserWin) => void): MenuItemConstructorOptions[] =>
    [keys].flat().map((accelerator) => ({ label, accelerator, click: () => { const w = win(); if (w) run(w) } }))
  Menu.setApplicationMenu(Menu.buildFromTemplate([{ label: 'Rapid', submenu: [
    ...item('New tab', 'Ctrl+T', (w) => { w.open(undefined, { after: false }) }),
    ...item('New window', 'Ctrl+N', (w) => { openSameProfile(w.ctx) }),
    ...item('New private window', 'Ctrl+Shift+N', (w) => { openPrivate(w.ctx) }),
    ...item('Close tab', ['Ctrl+W', 'Ctrl+F4'], (w) => w.close(w.activeId)),
    ...item('Reopen tab', 'Ctrl+Shift+T', (w) => w.reopen()),
    ...item('Next tab', ['Ctrl+Tab', 'Ctrl+PageDown'], (w) => w.step(1)),
    ...item('Previous tab', ['Ctrl+Shift+Tab', 'Ctrl+PageUp'], (w) => w.step(-1)),
    ...[1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => item(`Tab ${n}`, `Ctrl+${n}`, (w) => { const t = w.tabs[n - 1]; if (t) w.activate(t.id) })),
    ...item('Last tab', 'Ctrl+9', (w) => w.activate(w.tabs[w.tabs.length - 1].id)),
    ...item('Address bar', ['Ctrl+L', 'Alt+D', 'F6'], (w) => w.focusUi('focus-address')),
    ...item('Find', 'Ctrl+F', (w) => w.openFind()),
    ...item('Reload', ['Ctrl+R', 'F5'], (w) => w.active?.wc?.reload()),
    ...item('Reload without cache', ['Ctrl+Shift+R', 'Ctrl+F5'], (w) => w.active?.wc?.reloadIgnoringCache()),
    ...item('Back', 'Alt+Left', (w) => w.active?.wc?.navigationHistory.goBack()),
    ...item('Forward', 'Alt+Right', (w) => w.active?.wc?.navigationHistory.goForward()),
    ...item('Home', 'Alt+Home', (w) => w.go('rapid://newtab/')),
    ...item('Zoom in', ['Ctrl+Plus', 'Ctrl+='], (w) => w.zoom(1)),
    ...item('Zoom out', 'Ctrl+-', (w) => w.zoom(-1)),
    ...item('Actual size', 'Ctrl+0', (w) => w.zoom(0)),
    ...item('Picture in picture', 'Alt+P', (w) => w.pip()),
    ...item('Print', 'Ctrl+P', (w) => w.printPreview()),
    ...item('Bookmark page', 'Ctrl+D', (w) => w.uiSend('toggle-bookmark')),
    ...item('Bookmarks', 'Ctrl+Shift+O', (w) => w.internal('bookmarks')),
    ...item('Show bookmarks bar', 'Ctrl+Shift+B', () => settings.update({ bookmarkBar: !settings.s.bookmarkBar })),
    ...item('History', 'Ctrl+H', (w) => w.internal('history')),
    ...item('Downloads', 'Ctrl+J', (w) => w.internal('downloads')),
    ...item('Full screen', 'F11', (w) => w.base.setFullScreen(!w.base.isFullScreen())),
    ...item('Developer tools', ['F12', 'Ctrl+Shift+I'], (w) => {
      // The tools can show a password that was filled in.
      const wc = w.active?.wc
      if (wc && !wc.isDevToolsOpened() && settings.view().hasPin && w.ctx.store.logins().length) w.withPin(() => wc.openDevTools()); else wc?.toggleDevTools()
    }),
    ...item('Quit', 'Ctrl+Shift+Q', () => app.quit()),
  ] }]))
}

type FrameEvent = { senderFrame: Electron.WebFrameMain | null; sender: Electron.WebContents }
const frameUrl = (e: FrameEvent) => { try { return e.senderFrame?.url ?? '' } catch { return '' } }
const topHost = (e: FrameEvent) => { try { return hostOf(e.senderFrame?.top?.url ?? '') } catch { return '' } }

/** Messages from website frames. Treated as untrusted: types checked, addresses taken from the frame itself. */
function registerPageIpc() {
  const cosmetics = (url: string, dom?: { classes: string[]; ids: string[]; hrefs: string[] }) => {
    const engine = blocker(), h = hostOf(url)
    if (!engine || !h) return { styles: '', scripts: [] as string[] }
    return engine.getCosmeticsFilters({ url, hostname: h, domain: getDomain(h) ?? h, ...dom, getBaseRules: !dom, getInjectionRules: !dom, getExtendedRules: false, getRulesFromHostname: !dom, getRulesFromDOM: !!dom } as any)
  }
  ipcMain.on('page:config', (e) => {
    const url = frameUrl(e), top = topHost(e) || hostOf(url), s = settings.s
    const shield = shieldOnFor(top)
    let css = '', scripts: string[] = []
    if (shield) try { const c = cosmetics(url); css = c.styles; scripts = c.scripts } catch (err) { console.error('Cosmetic rules failed', err) }
    e.returnValue = { blur: s.blur && !hostMatches(top, s.blurOff), shield, popups: shield && s.quietPopups, css, scripts, media: BrowserWin.byWebContents(e.sender.id)?.win.ctx.store.get(`media:${hostOf(url)}`, null) ?? null }
  })
  const strings = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length < 1000).slice(0, 5000) : []
  ipcMain.on('page:cosmetics', (e, dom) => {
    if (!dom || !shieldOnFor(topHost(e))) return
    try { const c = cosmetics(frameUrl(e), { classes: strings(dom.classes), ids: strings(dom.ids), hrefs: strings(dom.hrefs) }); if (c.styles) e.senderFrame?.send('page:css', c.styles) } catch { /* frame is gone */ }
  })
  ipcMain.on('media:save', (e, m) => {
    const h = hostOf(frameUrl(e)), ctx = BrowserWin.byWebContents(e.sender.id)?.win.ctx
    if (!h || !ctx || typeof m?.muted !== 'boolean' || !(m.volume >= 0 && m.volume <= 1) || !(m.rate >= 0.1 && m.rate <= 16)) return
    ctx.store.set(`media:${h}`, { volume: m.volume, muted: m.muted, rate: m.rate })
  })
  ipcMain.on('video:here', (e) => { const f = BrowserWin.byWebContents(e.sender.id); if (f?.tab && !f.tab.hasVideo) { f.tab.hasVideo = true; f.win.push() } })
  ipcMain.on('video:choose', (e, url) => { const f = BrowserWin.byWebContents(e.sender.id); if (f?.tab) { f.tab.videoUrl = videoAddress(url, frameUrl(e)); f.win.focusUi('choose-video') } })
  ipcMain.on('video:downloads', (e) => BrowserWin.byWebContents(e.sender.id)?.win.internal('downloads'))
  ipcMain.handle('video:look', (e, url, src) => { const f = BrowserWin.byWebContents(e.sender.id); return f?.tab ? look(f.win.ctx, videoAddress(url, frameUrl(e)), src) : {} })
  ipcMain.handle('video:playlist', async (e, url) => { const f = BrowserWin.byWebContents(e.sender.id), u = videoAddress(url, frameUrl(e)); if (!f?.tab || !isPlaylist(u)) return null; const p = await playlistInfo(f.win.ctx.ses, u); return { title: p.title, count: p.videos.length } })
  ipcMain.handle('video:take', (e, o) => { const f = BrowserWin.byWebContents(e.sender.id); return f?.tab && o ? take(f.win.ctx, videoAddress(o.url, frameUrl(e)), { height: Number(o.height) || 0, audio: String(o.audio ?? ''), playlist: o.playlist === true, src: o.src }) : 0 })
  ipcMain.handle('video:progress', (e, id, whole) => BrowserWin.byWebContents(e.sender.id)?.win.ctx.downloads.progress(Number(id), whole === true) ?? null)
  ipcMain.on('page:warm', (e, url) => {
    const f = BrowserWin.byWebContents(e.sender.id)
    if (!f?.tab || f.win.ctx.isPrivate || typeof url !== 'string' || !/^https?:\/\//.test(url) || url.length > 4096) return
    const h = hostOf(url)
    if (!h || familyBlock(h)) return
    warmDns(h)
    try { f.win.ctx.ses.preconnect({ url: new URL(url).origin, numSockets: 1 }) } catch { /* odd address */ }
  })
  // A site's own print button opens the same preview as Ctrl+P.
  ipcMain.on('page:print', (e) => { const f = BrowserWin.byWebContents(e.sender.id); if (f?.tab) f.win.printPreview(false, e.sender) })
  ipcMain.on('page:dirty', (e) => { const f = BrowserWin.byWebContents(e.sender.id); if (f?.tab) f.tab.dirty = true })
  /** Only a tab's own page may use passwords, never a frame inside it. */
  const own = (e: Electron.IpcMainEvent) => { const f = BrowserWin.byWebContents(e.sender.id); return f?.tab && e.senderFrame === e.sender.mainFrame ? { win: f.win, tab: f.tab, url: frameUrl(e) } : null }
  ipcMain.on('login:form', (e, step) => { const f = own(e); if (f) formFound(f.win, f.tab, step === 'user' ? 'user' : 'password') })
  ipcMain.on('login:typed', (e, user, pass) => { const f = own(e); if (f) typed(f.win, f.tab, f.url, user, pass) })
  ipcMain.on('login:user', (e, user) => { const f = own(e); if (f) userTyped(f.tab, f.url, user) })
  ipcMain.on('login:gone', (e) => { const f = own(e); if (f) formGone(f.win, f.tab) })
  ipcMain.on('page:lang', (e, lang) => { const f = BrowserWin.byWebContents(e.sender.id); if (f?.tab && e.senderFrame === e.sender.mainFrame && typeof lang === 'string') f.win.offerTranslate(f.tab, lang) })
  ipcMain.handle('translate:text', (e, texts) => {
    const f = BrowserWin.byWebContents(e.sender.id)
    // Text leaves the PC only after the person turned translation on for this tab.
    return f?.tab?.translate?.state === 'on' ? translateTexts(f.win.ctx.ses, strings(texts).slice(0, 100)) : null
  })
  ipcMain.on('page:text', (e, title, text) => {
    const f = BrowserWin.byWebContents(e.sender.id), url = frameUrl(e), h = hostOf(url)
    if (!f?.tab || typeof title !== 'string' || typeof text !== 'string' ) return
    // Large general sites discuss every topic; their own pages are handled by SafeSearch and blur.
    if (hostMatches(h, ['google.com', 'bing.com', 'duckduckgo.com', 'wikipedia.org', 'youtube.com', 'facebook.com', 'reddit.com', 'x.com', 'instagram.com'])) return
    if (scorePage(title, text) >= PAGE_BLOCK_SCORE) f.win.block(f.tab, url, 'words')
  })
  ipcMain.handle('sponsor:get', (e, id) => typeof id === 'string' && hostMatches(hostOf(frameUrl(e)), ['youtube.com', 'youtube-nocookie.com']) ? sponsorSegments(id) : [])
  ipcMain.handle('blur:check', (e, req) => {
    if (!req || (req.kind !== 'image' && req.kind !== 'video')) return 'failed'
    return check(e.sender.session, req, frameUrl(e))
  })
}

if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', (_e, argv) => {
    const w = [...BrowserWin.all].find((x) => !x.ctx.isPrivate)
    if (w) { const u = urlFrom(argv); if (u) w.open(u, { after: false }); if (w.base.isMinimized()) w.base.restore(); w.base.focus() } else openProfile('default', urlFrom(argv))
  })
  app.on('certificate-error', (_e, _wc, _url, _err, _cert, cb) => cb(false))
  app.on('web-contents-created', (_e, wc) => { wc.on('will-attach-webview', (ev) => ev.preventDefault()) })
  app.whenReady().then(() => {
    settings.load()
    nativeTheme.themeSource = settings.s.theme
    loadProtection()
    vpn.init()
    vpn.on('change', () => BrowserWin.all.forEach((w) => w.push()))
    vpn.on('route', () => contexts.forEach((c) => c.downloads.reroute()))
    vpn.on('change', () => { if (vpn.state.status === 'on' || vpn.state.status === 'off') BrowserWin.rerouted() })
    serveRapid(session.fromPartition('rapid-ui'))
    registerPageIpc()
    registerIpc()
    buildMenu()
    let last = JSON.stringify(settings.s)
    settings.on('change', () => {
      const now = JSON.stringify(settings.s)
      if (now !== last) {
        last = now
        nativeTheme.themeSource = settings.s.theme
        applyCustomFilters()
      }
      BrowserWin.all.forEach((w) => { w.push(); w.tabs.forEach((t) => { if (t.url.startsWith('rapid://')) t.wc?.send('ui:event', 'settings', settings.view()) }) })
    })
    nativeTheme.on('updated', () => BrowserWin.all.forEach((w) => w.retheme()))
    openProfile(settings.profiles[0].id, urlFrom(process.argv))
    watchScreenLock()
    updater.on('change', updateChanged)
    if (!process.env.RAPID_NO_UPDATE) updater.init()
    void checkDns()
    if (!process.env.RAPID_NO_UPDATE) { setTimeout(() => { void updateLists(); void updateVideoTool() }, 15_000); setInterval(() => { void updateLists(); void updateVideoTool() }, 6 * 3_600_000) }
    setInterval(() => BrowserWin.saveMemory(), 30_000)
    if (process.env.RAPID_TEST && !app.isPackaged) Object.assign(globalThis, { rapidTest: { BrowserWin, settings, contexts, classifier, isDnsFiltered, familyBlock, videoInfo, playlistInfo, isPlaylist, install, listExtensions, vpn, lockPasswords, openSameProfile } })
    // Lets a test run inside the app, for sites that behave differently under an outside test driver.
    if (process.env.RAPID_SCRIPT && !app.isPackaged) void import(process.env.RAPID_SCRIPT)
  })
  // The hidden picture checker is also a window, so quit when the last real one closes.
  hooks.onClosed = ((orig) => (w: BrowserWin) => { orig(w); if (!BrowserWin.all.size && !quitting) app.quit() })(hooks.onClosed)
  app.on('window-all-closed', () => app.quit())
  // Now and then the engine stays behind for a minute after everything is saved and closed, using memory and keeping
  // Rapid from opening again. A small helper ends this process if it is still here after four seconds.
  app.on('quit', () => {
    const sys = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
    spawn(join(sys, 'cmd.exe'), ['/d', '/s', '/c', `""${sys}\\ping.exe" -n 5 127.0.0.1 >nul & "${sys}\\taskkill.exe" /F /FI "PID eq ${process.pid}" /FI "IMAGENAME eq ${basename(process.execPath)}" >nul"`],
      { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref()
  })
  let cleaned = false
  app.on('before-quit', (e) => {
    if (!quitting) { contexts.forEach((c) => saveNow(c)); quitting = true; contexts.forEach((c) => c.downloads.stop()) }
    classifier.stop(); vpn.stop()
    if (cleaned || !settings.s?.clearOnExit) return
    e.preventDefault(); cleaned = true
    Promise.race([Promise.all([...contexts.values()].map((c) => c.clearData())), new Promise((r) => setTimeout(r, 5000))]).finally(() => app.quit())
  })
}
