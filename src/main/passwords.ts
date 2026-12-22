import { powerMonitor, safeStorage } from 'electron'
import type { BrowserWin, Tab } from './window'
import type { Store } from './db'
import { settings } from './settings'
import { isLocalHost } from '../shared/url'

/** Saved sign-ins. The password is encrypted by Windows for this Windows user, and tied to this Rapid installation's PIN file:
 *  replacing that file to get rid of the PIN also makes the saved passwords unreadable. */
export interface Login { id: number; host: string; user: string; secret: string; last: number }

/** Every saved sign-in with its password, for a backup or a CSV file. Needs the PIN. */
export function exportLogins(store: Store) {
  if (!settings.unlocked) throw new Error('PIN_REQUIRED')
  return store.logins().map((l) => ({ host: l.host, user: l.user, pass: read(l) })).filter((l): l is { host: string; user: string; pass: string } => l.pass !== null)
}
/** Adds sign-ins from a backup or another browser, encrypted again for this PC. Returns how many were new or changed. */
export function importLogins(store: Store, list: { host: string; user: string; pass: string }[]) {
  if (!settings.unlocked) throw new Error('PIN_REQUIRED')
  let n = 0
  for (const l of list) {
    if (!l.host || !l.pass || l.host.length > 300 || l.user.length > 300 || l.pass.length > 500) continue
    const old = store.logins(l.host).find((x) => x.user === l.user)
    if (old && read(old) === l.pass) continue
    save(store, l.host, l.user, l.pass); n++
  }
  return n
}

/** After a start, or after the PC was locked, the PIN is asked once before anything is filled in. */
let open = false
export const passwordsOpen = () => !settings.s.passPin || open
export const lockPasswords = () => { open = false }
export const watchScreenLock = () => { powerMonitor.on('lock-screen', lockPasswords) }

const triedNow = new Set<string>()

/** The site a page may use passwords for, or nothing: only encrypted pages. */
export function loginHost(url: string) {
  try { const u = new URL(url); return u.protocol === 'https:' || (u.protocol === 'http:' && isLocalHost(u.hostname)) ? u.host.replace(/^www\./, '') : '' } catch { return '' }
}
const canSave = () => safeStorage.isEncryptionAvailable()
const seal = (host: string, user: string, pass: string) => safeStorage.encryptString(JSON.stringify({ v: settings.vault, host, user, pass })).toString('base64')
export function read(l: Login): string | null {
  try { const x = JSON.parse(safeStorage.decryptString(Buffer.from(l.secret, 'base64'))); return x.v === settings.vault && x.host === l.host && x.user === l.user ? x.pass : null } catch { return null }
}
function save(store: Store, host: string, user: string, pass: string) {
  if (!canSave()) throw new Error('Windows could not encrypt the password')
  store.saveLogin(host, user, seal(host, user, pass))
}

/** A sign-in form is on the page. Fills it, or asks for the PIN first. */
export function formFound(win: BrowserWin, tab: Tab, step: 'password' | 'user') {
  const { store, isPrivate } = win.ctx, wc = tab.wc, host = loginHost(wc?.getURL() ?? '')
  if (!wc || !host || isPrivate || wc.isDevToolsOpened()) return
  const list = store.logins(host)
  if (!list.length) return
  if (!passwordsOpen()) { if (tab.login?.kind !== 'save') { tab.login = { kind: 'unlock', host, user: '', users: [] }; win.push() } return }
  tab.loginStep = step
  if (list.length > 1) { tab.login = { kind: 'pick', host, user: list[0].user, users: list.slice(0, 5).map((l) => l.user) }; win.push() }
  fill(win, tab, list[0].user, list.length === 1)
}
export function fill(win: BrowserWin, tab: Tab, user: string, submit: boolean) {
  const wc = tab.wc, host = loginHost(wc?.getURL() ?? ''), l = win.ctx.store.logins(host).find((x) => x.user === user)
  if (!wc || !l || !passwordsOpen() || wc.isDevToolsOpened()) return
  const step = tab.loginStep, pass = step === 'password' ? read(l) : ''
  if (pass === null) return
  // Signing in by itself is tried once per site and run, so a wrong password or signing out does not loop.
  const once = `${win.ctx.profile.id} ${host}`, go = submit && settings.s.autoLogin && step === 'password' && !triedNow.has(once)
  if (go) triedNow.add(once)
  wc.mainFrame.send('login:fill', { step, host, user: l.user, pass, submit: go })
}
export function unlock(win: BrowserWin) {
  if (!settings.unlocked) throw new Error('PIN_REQUIRED')
  open = true
  for (const t of win.tabs) if (t.login?.kind === 'unlock') { t.login = null; t.wc?.mainFrame.send('login:again') }
  win.push()
}

/** Something was typed into a sign-in form and sent. Kept in memory until the sign-in seems to have worked. */
export function typed(win: BrowserWin, tab: Tab, url: string, user: unknown, pass: unknown) {
  const host = loginHost(url), { store, isPrivate } = win.ctx
  if (!host || isPrivate || !settings.s.savePasswords || !canSave() || typeof user !== 'string' || typeof pass !== 'string' || !pass || user.length > 300 || pass.length > 500) return
  const name = user.trim() || (tab.loginUser?.host === host ? tab.loginUser.user : '')
  if (store.get(`nopass:${host}`, false)) return
  const old = store.logins(host).find((l) => l.user === name)
  if (old && read(old) === pass) { store.touchLogin(old.id); return }
  tab.loginTry = { host, user: name, pass, at: Date.now(), known: !!old }
}
export function userTyped(tab: Tab, url: string, user: unknown) {
  const host = loginHost(url)
  if (host && typeof user === 'string' && user && user.length <= 300) tab.loginUser = { host, user: user.trim() }
}
/** The page has no password field any more, so the sign-in probably worked. */
export function formGone(win: BrowserWin, tab: Tab) {
  const t = tab.loginTry
  if (t && Date.now() - t.at < 90_000 && tab.login?.kind !== 'save') { tab.login = { kind: 'save', host: t.host, user: t.user, users: [], update: t.known }; win.push() }
}
export function answerSave(win: BrowserWin, tab: Tab, answer: 'save' | 'never' | 'no') {
  const t = tab.loginTry
  if (answer === 'save' && t) {
    // Without a PIN anyone could create one and then read the passwords.
    if (!settings.view().hasPin) throw new Error('PIN_REQUIRED')
    save(win.ctx.store, t.host, t.user, t.pass)
    if (settings.unlocked) open = true
  }
  if (answer === 'never' && t) win.ctx.store.set(`nopass:${t.host}`, true)
  tab.loginTry = null; tab.login = null; win.push()
}
