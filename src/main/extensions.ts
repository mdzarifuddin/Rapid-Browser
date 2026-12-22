import { BrowserWindow, dialog, type WebContents } from 'electron'
import { existsSync, readFileSync } from 'fs'
import { join, normalize, sep } from 'path'
import { installChromeWebStore, installExtension, uninstallExtension, updateExtensions } from 'electron-chrome-web-store'
import { settings } from './settings'
import type { ProfileContext } from './profile'
import { BrowserWin } from './window'
import type { ExtensionInfo } from '../shared/types'

const FOLDERS = 'ext:folders', ORDER = 'ext:order', HIDDEN = 'ext:hidden'
/** An extension can read pages and undo the blur, so a family PIN also guards adding one. */
const guard = () => { if (settings.view().hasPin && !settings.unlocked) throw new Error('PIN_REQUIRED') }

/** Loads the profile's extensions and makes "Add to Chrome" work on the Chrome Web Store itself.
 *  Store extensions update at start and every 5 hours. */
export async function loadExtensions(ctx: ProfileContext) {
  if (ctx.isPrivate) return
  await installChromeWebStore({ session: ctx.ses, extensionsPath: ctx.extensionsPath, loadExtensions: true, autoUpdate: !process.env.RAPID_NO_UPDATE, beforeInstall: confirmInstall })
    .catch((e) => console.error('Extensions failed to load', e))
  for (const dir of ctx.store.get<string[]>(FOLDERS, [])) await ctx.ses.extensions.loadExtension(dir).catch((e) => console.error('Extension folder failed to load', dir, e))
}
export const refreshExtensions = (ctx: ProfileContext) => ctx.ses.extensions.getAllExtensions().length ? updateExtensions(ctx.ses).catch((e: unknown) => console.error('Extension update failed', e)) : Promise.resolve()

const inside = (root: string, file: string) => { const p = normalize(join(root, file)); return p.startsWith(normalize(root) + sep) && existsSync(p) ? p : null }
const popupOf = (m: any): string | undefined => m.action?.default_popup ?? m.browser_action?.default_popup
const optionsOf = (m: any): string | undefined => m.options_ui?.page ?? m.options_page

export function listExtensions(ctx: ProfileContext): ExtensionInfo[] {
  const order = ctx.store.get<string[]>(ORDER, []), hidden = ctx.store.get<string[]>(HIDDEN, []), at = (id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i }
  return ctx.ses.extensions.getAllExtensions().sort((a, b) => at(a.id) - at(b.id)).map((x) => {
    const m = x.manifest, sizes = Object.keys(m.icons ?? {}).map(Number).sort((a, b) => a - b)
    const file = sizes.length ? inside(x.path, m.icons[sizes.find((s) => s >= 32) ?? sizes[sizes.length - 1]]) : null
    const sites = [...(m.host_permissions ?? []), ...(m.content_scripts ?? []).flatMap((c: any) => c.matches ?? []), ...(m.permissions ?? []).filter((p: string) => /:\/\/|<all_urls>/.test(p))]
    return {
      id: x.id, name: x.name, version: x.version, description: String(m.description ?? '').startsWith('__MSG_') ? '' : String(m.description ?? ''),
      icon: file && /\.png$/i.test(file) ? 'data:image/png;base64,' + readFileSync(file).toString('base64') : '',
      popup: !!popupOf(m), shown: !!popupOf(m) && !hidden.includes(x.id), options: !!optionsOf(m), allSites: sites.some((s) => s === '<all_urls>' || /^(\*|https?):\/\/\*\//.test(s)),
      permissions: (m.permissions ?? []).filter((p: unknown) => typeof p === 'string' && !p.includes('://')),
    }
  })
}

/** Drag and drop. Dropping beside an icon on the toolbar also shows it there. */
export function moveExtension(ctx: ProfileContext, id: string, to: string, after: boolean) {
  const ids = listExtensions(ctx).map((x) => x.id)
  if (id === to || !ids.includes(id) || !ids.includes(to)) return
  const row = ids.filter((x) => x !== id); row.splice(row.indexOf(to) + (after ? 1 : 0), 0, id)
  ctx.store.set(ORDER, row)
}
/** Shows or hides its icon on the toolbar; it keeps working either way. */
export function showExtension(ctx: ProfileContext, id: string, on: boolean) {
  const rest = ctx.store.get<string[]>(HIDDEN, []).filter((x) => x !== id)
  ctx.store.set(HIDDEN, on ? rest : [...rest, id])
}

/** "Add to Chrome" on the store page: the same question and PIN as adding by link. */
type BeforeInstall = NonNullable<NonNullable<Parameters<typeof installChromeWebStore>[0]>['beforeInstall']>
const confirmInstall: BeforeInstall = async (d) => {
  const win = BrowserWin.byWebContents(webContentsOf(d.frame)?.id ?? -1)?.win
  if (!win || win.ctx.isPrivate) return { action: 'deny' }
  if (settings.view().hasPin && !settings.unlocked) {
    const ok = await new Promise<boolean>((done) => { const t = setTimeout(() => done(false), 120_000); win.withPin(() => { clearTimeout(t); done(true) }) })
    if (!ok) return { action: 'deny' }
  }
  const { response } = await dialog.showMessageBox(win.base, {
    type: 'question', title: 'Add extension?', message: `Add "${d.localizedName}"?`, icon: d.icon.isEmpty() ? undefined : d.icon,
    detail: 'Extensions can read and change pages you open, including passwords you type. Add only ones you trust. Some Chrome extensions do not fully work in Rapid.',
    buttons: ['Cancel', 'Add extension'], defaultId: 0, cancelId: 0,
  })
  return { action: response === 1 ? 'allow' : 'deny' }
}
const webContentsOf = (f: Electron.WebFrameMain): WebContents | null => { for (const w of BrowserWin.all) for (const t of w.tabs) if (t.wc && !t.wc.isDestroyed() && t.wc.mainFrame === f.top) return t.wc; return null }

export async function addFromStore(win: BrowserWin, input: string) {
  const id = /(?:^|[/=])([a-p]{32})(?:$|[/?#])/.exec(input.trim())?.[1]
  if (!id) throw new Error('Paste a Chrome Web Store link or a 32-letter extension ID')
  guard()
  if (win.ctx.isPrivate) throw new Error('Extensions cannot be added in a private window')
  if (win.ctx.ses.extensions.getExtension(id)) throw new Error('That extension is already added')
  const { response } = await dialog.showMessageBox(win.base, {
    type: 'question', title: 'Add extension?', message: 'Add this extension from the Chrome Web Store?',
    detail: `${id}\n\nExtensions can read and change pages you open, including passwords you type. Add only ones you trust. Some Chrome extensions do not fully work in Rapid.`,
    buttons: ['Cancel', 'Add'], defaultId: 0, cancelId: 0,
  })
  if (response !== 1) return null
  return (await install(win.ctx, id)).name
}
/** The package checks the store's signature on the file before unpacking it. */
export const install = (ctx: ProfileContext, id: string) => installExtension(id, { session: ctx.ses, extensionsPath: ctx.extensionsPath })

export async function addFromFolder(win: BrowserWin) {
  guard()
  if (win.ctx.isPrivate) throw new Error('Extensions cannot be added in a private window')
  const { filePaths: [dir] } = await dialog.showOpenDialog(win.base, { title: 'Choose the folder that holds manifest.json', properties: ['openDirectory'] })
  if (!dir) return null
  const x = await win.ctx.ses.extensions.loadExtension(dir)
  win.ctx.store.set(FOLDERS, [...new Set([...win.ctx.store.get<string[]>(FOLDERS, []), dir])])
  return x.name
}

export async function removeExtension(ctx: ProfileContext, id: string) {
  guard()
  const x = ctx.ses.extensions.getExtension(id)
  if (!x) return
  const folders = ctx.store.get<string[]>(FOLDERS, [])
  // A folder the user picked stays on disk; only store installs are deleted.
  if (folders.some((d) => normalize(d) === normalize(x.path))) { ctx.ses.extensions.removeExtension(id); ctx.store.set(FOLDERS, folders.filter((d) => normalize(d) !== normalize(x.path))) }
  else await uninstallExtension(id, { session: ctx.ses, extensionsPath: ctx.extensionsPath })
}

export function openExtension(win: BrowserWin, id: string, page: 'popup' | 'options') {
  const x = win.ctx.ses.extensions.getExtension(id)
  const path = x && (page === 'popup' ? popupOf(x.manifest) : optionsOf(x.manifest))
  if (!x || !path) return
  const url = new URL(path, x.url).toString()
  if (page === 'options') { win.open(url); return }
  const { x: left, y: top, width } = win.base.getContentBounds()
  const pop = new BrowserWindow({ parent: win.base as BrowserWindow, width: 400, height: 560, x: left + width - 420, y: top + 84, title: x.name, frame: false, skipTaskbar: true, resizable: false, show: false, webPreferences: { session: win.ctx.ses, sandbox: true, contextIsolation: true } })
  pop.webContents.setWindowOpenHandler((d) => { if (/^https?:/.test(d.url)) win.open(d.url); return { action: 'deny' } })
  pop.once('ready-to-show', () => pop.show())
  pop.on('blur', () => { if (!pop.isDestroyed()) pop.close() })
  void pop.loadURL(url)
}
