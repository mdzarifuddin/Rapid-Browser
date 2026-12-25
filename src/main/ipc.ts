import { setMenuIcons } from './menuicons'
import { wantIcons } from './icons'
import * as passwords from './passwords'
import { permissionLabel } from './profile'
import { clipboard, app, dialog, ipcMain, shell } from 'electron'
import { readFile, writeFile } from 'fs/promises'
import { basename } from 'path'
import { BrowserWin, type Tab } from './window'
import { settings } from './settings'
import { SIGN_IN, isPlaylist, playlistInfo, videoInfo } from './video'
import { vpn } from './vpn'
import { updater } from './updater'
import { cleanPrintPatch } from './print'
import * as backup from './backup'
import { check } from './blur'
import { familyBlock, isDnsFiltered, updateLists, warmDns } from './protection'
import { findSources, readSource } from './importer'
import { deleteProfile, openPrivate, openProfile, openSameProfile } from './index'
import { ENGINES, hostOf, isLocalHost, resolveInput } from '../shared/url'
import { isAdultQuery } from '../shared/family'
import { parseBookmarkHtml, toBookmarkHtml } from '../shared/bookmarks'
import { addFromFolder, addFromStore, listExtensions, moveExtension, openExtension, removeExtension, showExtension } from './extensions'
import type { Settings, Suggestion } from '../shared/types'

interface Ctx { win: BrowserWin; tab: Tab | null }
type Handler = (c: Ctx, ...a: any[]) => unknown
const str = (v: unknown, max = 8192) => { if (typeof v !== 'string' || v.length > max) throw new Error('Bad value'); return v }
const webUrl = (v: unknown) => { const u = str(v); if (!/^https?:\/\//i.test(u)) throw new Error('Only web addresses can be used'); return u }

async function remoteSuggest(c: Ctx, q: string): Promise<string[]> {
  // Private windows, addresses and anything that looks like a login never leave the PC.
  if (!settings.s.suggestions || c.win.ctx.isPrivate || q.length < 2 || q.length > 100 || /[:/@\\]/.test(q)) return []
  try {
    const r = await c.win.ctx.ses.fetch(ENGINES[settings.s.engine].suggest + encodeURIComponent(q), { credentials: 'omit', signal: AbortSignal.timeout(1200) })
    const j = JSON.parse(new TextDecoder().decode(await r.arrayBuffer()))
    return Array.isArray(j?.[1]) ? j[1].filter((x: unknown) => typeof x === 'string').slice(0, 8) : []
  } catch { return [] }
}
function recentSites(c: Ctx, limit: number) {
  const seen = new Set<string>()
  return c.win.ctx.store.recentSites(400).filter((h) => { const x = hostOf(h.url); return !!x && !familyBlock(x) && !seen.has(x) && !!seen.add(x) }).slice(0, limit)
}
/** While typing, the likely page gets its connection and family check ready, so pressing Enter loads it sooner. */
function warmUp(c: Ctx, s: Suggestion | undefined) {
  if (!s || c.win.ctx.isPrivate || !/^https?:/.test(s.url)) return
  const h = hostOf(s.url)
  if (familyBlock(h)) return
  if (s.kind !== 'search') warmDns(h)
  try { c.win.ctx.ses.preconnect({ url: new URL(s.url).origin, numSockets: 1 }) } catch { /* not a full address yet */ }
}
/** Address bar hints: saved items first, then live search ideas. */
async function suggest(c: Ctx, raw: string, remote: boolean): Promise<Suggestion[]> {
  const q = raw.trim(), { store } = c.win.ctx, engine = ENGINES[settings.s.engine]
  const okText = (t: string) => !isAdultQuery(t)
  const okUrl = (u: string) => !familyBlock(hostOf(u))
  const search = (kind: 'recent' | 'suggest' | 'search', text: string): Suggestion => ({ kind, text, url: engine.search + encodeURIComponent(text) })
  if (!q) return [
    ...recentSites(c, 5).map((h): Suggestion => ({ kind: 'history', text: h.title || h.url, url: h.url, sub: hostOf(h.url) })),
    ...store.searches('', 5).filter(okText).map((t) => search('recent', t)),
  ]
  const target = resolveInput(q, settings.s.engine)
  const out: Suggestion[] = [target.startsWith(engine.search) ? { ...search('search', q), sub: `Search ${engine.name}` } : { kind: 'url', text: q, url: target, sub: 'Open site' }]
  out.push(...store.matchBookmarks(q, 2).filter((b) => okUrl(b.url!)).map((b): Suggestion => ({ kind: 'bookmark', text: b.title, url: b.url!, sub: hostOf(b.url!) })))
  out.push(...store.matchHistory(q, 3).filter((h) => okUrl(h.url) && okText(h.title)).map((h): Suggestion => ({ kind: 'history', text: h.title || h.url, url: h.url, sub: hostOf(h.url) })))
  out.push(...store.searches(q, 3).filter(okText).map((t) => search('recent', t)))
  if (remote) out.push(...(await remoteSuggest(c, q)).filter(okText).map((t) => search('suggest', t)))
  warmUp(c, out[0])
  const seen = new Set<string>()
  return out.filter((s) => { const k = s.kind === 'history' || s.kind === 'bookmark' || s.kind === 'url' ? s.url : s.text.toLowerCase(); return !seen.has(k) && !!seen.add(k) }).slice(0, 10)
}

const handlers: Record<string, Handler> = {
  state: (c) => c.win.state(),
  settings: () => settings.view(),
  layout: (c, top: number) => c.win.setTop(Number(top)),
  'update:state': () => updater.state,
  'update:check': () => updater.check(),
  'update:install': () => updater.install(),
  'update:dismiss': () => updater.dismiss(),
  overlay: (c, on: boolean) => c.win.setOverlay(!!on),
  suggest: (c, q: string, remote: boolean) => suggest(c, str(q, 2000), !!remote),
  'suggest:forget': (c, q: string) => c.win.ctx.store.deleteSearch(str(q)),

  navigate: (c, input: string) => c.win.navigate(str(input)),
  go: (c, url: string) => c.win.go(str(url)),
  back: (c) => c.win.active?.wc?.navigationHistory.goBack(),
  forward: (c) => c.win.active?.wc?.navigationHistory.goForward(),
  reload: (c) => c.win.active?.wc?.reload(),
  stop: (c) => c.win.active?.wc?.stop(),
  'menu:icons': (_c, icons: unknown) => setMenuIcons(icons),
  zoom: (c, d: number) => c.win.zoom(Math.sign(Number(d))),
  pip: (c) => c.win.pip(),
  print: (c) => c.win.printPreview(),
  pdf: (c) => c.win.printPreview(true),
  'print:set': (c, patch: Record<string, unknown>) => { if (patch && typeof patch === 'object') c.win.preview?.set(cleanPrintPatch(patch)) },
  'print:area': (c, r: { x: number; y: number; width: number; height: number }) => c.win.preview?.setArea(r ?? { x: 0, y: 0, width: 0, height: 0 }),
  'print:go': (c) => c.win.preview?.print(),
  'print:system': (c) => c.win.preview?.system(),
  'print:close': (c) => c.win.closePreview(),
  page: (c, p: string) => { if (['settings', 'history', 'bookmarks', 'downloads', 'extensions', 'newtab'].includes(p)) c.win.internal(p) },
  'tab:new': (c, url?: string) => { c.win.open(url ? webUrl(url) : undefined, { after: !!url }) },
  'tab:activate': (c, id: number) => c.win.activate(id),
  'tab:close': (c, id: number) => c.win.close(id),
  'tab:move': (c, id: number, to: number) => c.win.move(id, Number(to)),
  'tab:pin': (c, id: number) => c.win.pin(id),
  'tab:mute': (c, id: number) => c.win.mute(id),
  'tab:reopen': (c) => c.win.reopen(),
  'window:new': (c) => { openSameProfile(c.win.ctx) },
  'window:private': (c) => { openPrivate(c.win.ctx) },
  'find:open': (c) => c.win.openFind(),
  'find:next': (c, t: string, fwd: boolean) => c.win.findNext(str(t, 500), fwd !== false),
  'find:close': (c) => c.win.closeFind(),
  permission: (c, id: number, ok: boolean) => c.win.answer(id, ok === true),
  login: (c, u?: string, p?: string) => c.win.answerLogin(u, p),
  quit: () => app.quit(),

  'settings:update': (_c, patch: Partial<Settings>) => settings.update(patch),
  'pin:set': (_c, pin: string) => settings.setPin(str(pin, 20)),
  'pin:unlock': (c, pin: string) => { const r = settings.unlock(str(pin, 64)); if (r.ok) c.win.unlocked(); return r },
  'pin:lock': () => settings.lock(),
  'lists:update': () => updateLists(true),
  'dns:status': () => isDnsFiltered(),
  'default-browser': async () => {
    // The installer lists Rapid with Windows; the person makes the final choice there.
    if (!app.isPackaged) throw new Error('Install Rapid first, then set it as default')
    await shell.openExternal('ms-settings:defaultapps?registeredAppUser=Rapid%20Browser')
  },
  version: () => ({ app: app.getVersion(), chromium: process.versions.chrome }),
  /** Error page button for sites that only work without encryption. */
  'http:continue': (c, url: string) => { const h = hostOf(webUrl(url)); c.win.ctx.httpAllowed.add(h); c.win.go('http://' + url.replace(/^https?:\/\//i, '')) },
  'site:local': (_c, url: string) => isLocalHost(hostOf(str(url))),

  'profiles': () => settings.profiles,
  'profile:open': (_c, id: string) => openProfile(str(id)),
  'profile:add': (_c, name: string) => { const p = settings.addProfile(str(name, 100)); openProfile(p.id) },
  'profile:rename': (_c, id: string, name: string) => settings.renameProfile(str(id), str(name, 100)),
  'profile:delete': async (c, id: string) => {
    const p = settings.profiles.find((x) => x.id === id)
    if (!p) return
    const { response } = await dialog.showMessageBox(c.win.base, { type: 'warning', title: 'Delete profile?', message: `Delete “${p.name}”?`, detail: 'Its bookmarks, history and sign-ins on this PC will be removed. This cannot be undone.', buttons: ['Cancel', 'Delete'], defaultId: 0, cancelId: 0 })
    if (response === 1) await deleteProfile(p.id)
  },

  'login:answer': (c, answer: string) => { const t = c.win.active; if (t && (answer === 'save' || answer === 'never' || answer === 'no')) passwords.answerSave(c.win, t, answer) },
  'login:unlock': (c) => passwords.unlock(c.win),
  'login:pick': (c, user: string) => { const t = c.win.active; if (t?.login?.kind === 'pick') { passwords.fill(c.win, t, str(user, 300), false); t.login = null; c.win.push() } },
  /** The list never carries passwords. */
  logins: (c) => c.win.ctx.store.logins().map((l) => ({ id: l.id, host: l.host, user: l.user, readable: passwords.read(l) !== null })),
  'login:reveal': async (c, id: number, copy: boolean) => {
    if (!settings.unlocked) throw new Error('PIN_REQUIRED')
    const l = c.win.ctx.store.logins().find((x) => x.id === id), pass = l ? passwords.read(l) : null
    if (pass === null) throw new Error('This password cannot be opened')
    if (!copy) return pass
    await clipboard.writeText(pass)
    setTimeout(async () => { if (await clipboard.readText() === pass) await clipboard.clear() }, 30_000)
    return ''
  },
  'login:delete': (c, id: number) => { if (!settings.unlocked) throw new Error('PIN_REQUIRED'); c.win.ctx.store.removeLogin(Number(id)) },

  permissions: (c, url?: string) => {
    let only = ''
    try { only = url ? new URL(url).origin : '' } catch { return [] }
    return c.win.ctx.store.permissions().map(([k, v]) => { const i = k.lastIndexOf(':'), kind = k.slice(i + 1); return { origin: k.slice(0, i), kind, label: permissionLabel(kind), allow: v === 'allow' } }).filter((p) => !only || p.origin === only)
  },
  /** allow, deny, or forget so the site has to ask again. Open pages of the site reload, so a running camera stops at once. */
  'permission:set': (c, origin: string, kind: string, to: string) => {
    const { store } = c.win.ctx, k = `perm:${str(origin, 300)}:${str(kind, 40)}`, old = store.get(k, '')
    if (!old) return
    if (to === 'forget') store.remove(k); else store.set(k, to === 'allow' ? 'allow' : 'deny')
    if (old === 'allow' && to !== 'allow') for (const w of BrowserWin.all) if (w.ctx === c.win.ctx) for (const t of w.tabs) { try { if (t.wc && new URL(t.wc.getURL()).origin === origin) t.wc.reload() } catch { /* no address yet */ } }
  },

  'site:reset': async (c) => {
    const t = c.win.active
    if (!t || !/^https?:/.test(t.url)) return
    const { origin } = new URL(t.url)
    c.win.ctx.store.clearPrefix(`perm:${origin}:`)
    await c.win.ctx.ses.clearStorageData({ origin })
    t.wc?.reload()
  },

  history: (c, q = '') => c.win.ctx.store.history(str(q, 200)),
  'history:delete': (c, url: string) => c.win.ctx.store.deleteHistory(str(url)),
  'history:clear': async (c, all: boolean) => { if (all) await c.win.ctx.clearData(); else c.win.ctx.store.clearHistory(Date.now() - 3_600_000) },
  /** One tile per site, the latest visit first. */
  recents: (c) => recentSites(c, 8),
  'recents:forget': (c, host: string) => { const { store } = c.win.ctx; for (const h of store.history(str(host, 300), 5000)) if (hostOf(h.url) === host) store.deleteHistory(h.url) },
  stats: (c) => ({ blocked: c.win.ctx.store.blockedTotal() }),

  'vpn:on': (_c, mode: string, country = '') => { if (mode === 'tor' || mode === 'wireguard') void vpn.connect(mode, str(country, 2)) },
  'vpn:off': () => vpn.turnOff(),
  'vpn:refresh': () => vpn.refresh(),
  'vpn:rotate': (_c, on: boolean) => vpn.setRotate(on === true),
  'vpn:next': () => vpn.next(),
  'vpn:file': async (c) => {
    const { filePaths: [file] } = await dialog.showOpenDialog(c.win.base, { title: 'Choose the WireGuard file from your VPN service', filters: [{ name: 'WireGuard', extensions: ['conf'] }], properties: ['openFile'] })
    if (!file) return false
    vpn.importFile(basename(file), await readFile(file, 'utf8')); return true
  },
  icons: (c) => c.win.ctx.store.icons(),
  'icons:want': (c, hosts: unknown) => { if (Array.isArray(hosts)) wantIcons(c.win.ctx, hosts.filter((h): h is string => typeof h === 'string' && h.length < 254).slice(0, 300)) },

  bookmarks: (c) => c.win.ctx.store.bookmarks(),
  bar: (c) => barList(c),
  /** Drag and drop on the bar. From then on it keeps this order. */
  'bar:move': (c, url: string, to: string, after: boolean) => {
    const l = barList(c).map((b) => b.url)
    if (url === to || !l.includes(url) || !l.includes(to)) return
    const row = l.filter((u) => u !== url); row.splice(row.indexOf(to) + (after ? 1 : 0), 0, url)
    c.win.ctx.store.set('barOrder', row); bookmarksChanged(c)
  },
  /** A link dragged from a page onto the bar or the star. On the bar it lands where it was dropped. */
  'bookmark:drop': (c, url: string, title: string, to: string | null, after: boolean) => {
    const u = webUrl(url), { store } = c.win.ctx
    if (familyBlock(hostOf(u))) throw new Error('That site is blocked by family protection')
    if (!store.isBookmarked(u)) store.addBookmark(str(title, 500).trim().slice(0, 200) || hostOf(u), u)
    if (typeof to === 'string') {
      const row = barList(c).map((b) => b.url).filter((x) => x !== u), at = row.indexOf(to)
      row.splice(at < 0 ? row.length : at + (after ? 1 : 0), 0, u)
      store.set('barOrder', row)
    }
    bookmarksChanged(c)
  },
  'bookmark:move': (c, id: number, parent: number, before: number | null) => { c.win.ctx.store.moveBookmark(Number(id), Number(parent), before === null ? null : Number(before)); bookmarksChanged(c) },
  'bookmark:toggle': (c) => {
    const t = c.win.active, { store } = c.win.ctx
    if (!t || !/^https?:/.test(t.url)) return
    if (store.isBookmarked(t.url)) store.removeBookmarkUrl(t.url); else store.addBookmark(t.title || t.url, t.url)
    bookmarksChanged(c)
  },
  'bookmark:folder': (c, name: string) => { c.win.ctx.store.addBookmark(str(name, 200).trim() || 'New folder', null); bookmarksChanged(c) },
  'bookmark:update': (c, id: number, title: string, url: string | null) => { c.win.ctx.store.updateBookmark(Number(id), str(title, 500), url === null ? null : webUrl(url)); bookmarksChanged(c) },
  'bookmark:remove': (c, id: number) => { c.win.ctx.store.removeBookmark(Number(id)); bookmarksChanged(c) },
  // ---- backup and moving to other browsers
  'backup:export': async (c, password: string) => {
    if (c.win.ctx.isPrivate) throw new Error('Use a normal window to back up a profile')
    const data = backup.collect(c.win.ctx), text = backup.seal(data, str(password, 200))
    const day = new Date().toISOString().slice(0, 10), name = c.win.ctx.profile.name.replace(/[<>:"/\\|?*]/g, '_')
    const { filePath } = await dialog.showSaveDialog(c.win.base, { title: 'Save the backup', defaultPath: `Rapid ${name} ${day}.rapidbackup`, filters: [{ name: 'Rapid backup', extensions: ['rapidbackup'] }] })
    if (!filePath) return null
    await writeFile(filePath, text, 'utf8')
    return backup.summary(data)
  },
  'backup:pick': async (c) => {
    const { filePaths: [file] } = await dialog.showOpenDialog(c.win.base, { title: 'Choose a Rapid backup', filters: [{ name: 'Rapid backup', extensions: ['rapidbackup'] }], properties: ['openFile'] })
    picked.set(c.win, file ?? '')
    return file ? basename(file) : null
  },
  'backup:import': async (c, password: string) => {
    if (c.win.ctx.isPrivate) throw new Error('Use a normal window to restore a backup')
    const file = picked.get(c.win)
    if (!file) throw new Error('Choose the backup file first')
    const data = backup.open(await readFile(file, 'utf8'), str(password, 200))
    if (data.logins?.length && !settings.unlocked) throw new Error('PIN_REQUIRED')
    const r = backup.restore(c.win.ctx, data)
    picked.delete(c.win); bookmarksChanged(c); extensionsChanged(c)
    return r
  },
  'passwords:export': async (c) => {
    const csv = backup.loginsCsv(c.win.ctx)
    const { filePath } = await dialog.showSaveDialog(c.win.base, { title: 'Save passwords for another browser', defaultPath: 'Rapid passwords.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] })
    if (!filePath) return null
    await writeFile(filePath, csv, 'utf8')
    return csv.split('\r\n').length - 2
  },
  'passwords:import': async (c) => {
    if (!settings.unlocked) throw new Error('PIN_REQUIRED')
    const { filePaths: [file] } = await dialog.showOpenDialog(c.win.base, { title: 'Choose a passwords file exported from a browser', filters: [{ name: 'CSV', extensions: ['csv'] }], properties: ['openFile'] })
    if (!file) return null
    const list = backup.loginsFromCsv(await readFile(file, 'utf8'))
    return { found: list.length, added: backup.importLogins(c.win.ctx.store, list) }
  },
  'import:sources': () => findSources().map(({ id, name }) => ({ id, name })),
  'import:run': (c, id: string) => { const r = c.win.ctx.store.importBookmarks(readSource(str(id))); bookmarksChanged(c); return r },
  'import:file': async (c) => {
    const { filePaths } = await dialog.showOpenDialog(c.win.base, { title: 'Choose a bookmarks file', filters: [{ name: 'Bookmarks', extensions: ['html', 'htm'] }], properties: ['openFile'] })
    if (!filePaths[0]) return null
    const r = c.win.ctx.store.importBookmarks(parseBookmarkHtml(await readFile(filePaths[0], 'utf8'))); bookmarksChanged(c); return r
  },
  'export:file': async (c) => {
    const { filePath } = await dialog.showSaveDialog(c.win.base, { defaultPath: 'rapid-bookmarks.html', filters: [{ name: 'Bookmarks', extensions: ['html'] }] })
    if (!filePath) return false
    await writeFile(filePath, toBookmarkHtml(c.win.ctx.store.bookmarkTree())); return true
  },

  extensions: (c) => listExtensions(c.win.ctx),
  'ext:add': (c, input: string) => addFromStore(c.win, str(input, 500)),
  'ext:folder': (c) => addFromFolder(c.win),
  'ext:remove': (c, id: string) => removeExtension(c.win.ctx, str(id, 64)),
  'ext:move': (c, id: string, to: string, after: boolean) => { moveExtension(c.win.ctx, id, to, after); extensionsChanged(c) },
  'ext:show': (c, id: string, on: boolean) => { showExtension(c.win.ctx, str(id, 64), !!on); extensionsChanged(c) },
  'ext:open': (c, id: string, page: string) => openExtension(c.win, str(id, 64), page === 'options' ? 'options' : 'popup'),

  downloads: (c) => c.win.ctx.downloads.list(),
  download: (c, id: number, action: string) => c.win.ctx.downloads.action(Number(id), str(action, 20)),
  'download:add': (c, url: string) => {
    if (familyBlock(hostOf(webUrl(url)))) throw new Error('That site is blocked by family protection')
    c.win.ctx.downloads.add(url)
  },
  /** The page the file came from, so a fresh link can be clicked there. */
  'download:page': (c, id: number) => { const u = c.win.ctx.downloads.pageOf(Number(id)); if (/^https?:/.test(u)) c.win.open(u) },
  'video:info': async (c, login: boolean) => {
    const t = c.win.active, url = t ? t.videoUrl || t.url : ''
    if (!/^https?:/.test(url) || familyBlock(hostOf(url))) throw new Error('No video was found here')
    try { return { info: await videoInfo(c.win.ctx.ses, url, login === true), error: '', signIn: false } } catch (e) { const m = (e as Error).message; return { info: null, error: m, signIn: m === SIGN_IN } }
  },
  'video:list': async (c) => { const t = c.win.active, url = t ? t.videoUrl || t.url : ''; if (!isPlaylist(url)) return null; const p = await playlistInfo(c.win.ctx.ses, url); return { url, title: p.title, count: p.videos.length } },
  'video:savelist': async (c, url: string, height: number, audio: string) => { if (isPlaylist(str(url))) c.win.ctx.downloads.playlist(await playlistInfo(c.win.ctx.ses, url), Number(height) || 0, audio === 'mp3' ? 'mp3' : '') },
  'download:clearqueue': (c) => c.win.ctx.downloads.clearQueue(),
  'video:save': async (c, url: string, height: number, audio: string, login: boolean) => {
    if (familyBlock(hostOf(webUrl(url)))) return
    const v = await videoInfo(c.win.ctx.ses, url, login === true), h = Number(height) || 0
    c.win.ctx.downloads.video({ url, height: h, audio: audio === 'mp3' || audio === 'm4a' ? audio : '', login: login === true }, v.title, audio ? v.audio : v.qualities.find((q) => q.height === h)?.size ?? 0)
  },
  'media:download': async (c, url: string) => {
    if (!c.win.active?.media.some((m) => m.url === url)) return
    const unsafe = settings.s.blur && /^video/.test(c.win.active.media.find((m) => m.url === url)!.type) && await check(c.win.ctx.ses, { kind: 'video', url }, c.win.active.url) === 'unsafe'
    if (unsafe) c.win.withPin(() => c.win.ctx.downloads.add(url)); else c.win.ctx.downloads.add(url)
  },
  translate: (c, to: string) => { if (c.win.active && (to === 'on' || to === 'original' || to === 'close')) c.win.translate(c.win.active, to) },
  'translate:rule': (c, rule: string) => {
    const t = c.win.active, lang = t?.translate?.lang
    if (!t || !lang) return
    const without = (l: string[]) => l.filter((x) => x !== lang)
    if (rule === 'always') { settings.update({ translateAlways: [...without(settings.s.translateAlways), lang], translateNever: without(settings.s.translateNever) }); c.win.translate(t, 'on') }
    if (rule === 'never') { settings.update({ translateNever: [...without(settings.s.translateNever), lang], translateAlways: without(settings.s.translateAlways) }); c.win.translate(t, 'close') }
  },
}
const picked = new WeakMap<BrowserWin, string>()
/** The bar under the address: as many bookmarks as fit whole, in the order the person dragged them to, else the most opened first.
 *  With fewer than five it is filled up with the most visited sites. The rest are under the dots. */
function barList(c: Ctx) {
  const { store } = c.win.ctx, visits = store.visits(), ok = (u: string) => !familyBlock(hostOf(u))
  const top = store.bookmarks().filter((b) => b.url && ok(b.url)).map((b, i) => ({ title: b.title, url: b.url!, n: visits.get(b.url!) ?? 0, i })).filter((b, i, l) => l.findIndex((x) => x.url === b.url) === i)
  const seen = new Set(top.map((b) => hostOf(b.url)))
  for (const h of store.topSites(40)) {
    const host = hostOf(h.url)
    if (top.length >= 5) break
    if (h.visits > 1 && !seen.has(host) && ok(h.url)) { seen.add(host); top.push({ title: host.replace(/^www\./, ''), url: h.url, n: h.visits, i: 1e9 }) }
  }
  const order = new Map((store.get<string[]>('barOrder', [])).map((u, i) => [u, i]))
  const at = (u: string) => order.get(u) ?? Infinity
  return top.sort((a, b) => (at(a.url) === at(b.url) ? b.n - a.n || a.i - b.i : at(a.url) - at(b.url))).slice(0, 40).map(({ title, url }) => ({ title, url }))
}
const extensionsChanged = (c: Ctx) => BrowserWin.all.forEach((w) => { if (w.ctx === c.win.ctx) w.uiSend('extensions') })
function bookmarksChanged(c: Ctx) {
  for (const w of BrowserWin.all) if (w.ctx === c.win.ctx) { w.push(); w.uiSend('bookmarks'); w.tabs.forEach((t) => { if (t.url.startsWith('rapid://')) t.wc?.send('ui:event', 'bookmarks') }) }
}

// The blocked and error/problem pages render an attacker-chosen URL from their query
// string, so even though they are rapid:// pages they must not reach the full API.
// They only ever need to navigate, so they are limited to this tiny allowlist.
const RESTRICTED_PAGE = /^rapid:\/\/(blocked|error|problem)(\/|\?|$)/i
const RESTRICTED_OK = new Set(['go', 'http:continue'])

/** Only the browser's own top-level rapid:// pages may call these. */
export function registerIpc() {
  ipcMain.handle('rapid', (e, name: unknown, ...args: unknown[]) => {
    const f = e.senderFrame
    if (!f || f !== e.sender.mainFrame || !f.url.startsWith('rapid://')) throw new Error('Not allowed')
    const c = BrowserWin.byWebContents(e.sender.id)
    if (!c || typeof name !== 'string' || !Object.hasOwn(handlers, name)) throw new Error('Unknown request')
    if (RESTRICTED_PAGE.test(f.url) && !RESTRICTED_OK.has(name)) throw new Error('Not allowed')
    return handlers[name](c, ...args)
  })
}
