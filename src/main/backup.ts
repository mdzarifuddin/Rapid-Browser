import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'crypto'
import { settings } from './settings'
import { exportLogins, importLogins, loginHost } from './passwords'
import { install } from './extensions'
import type { ProfileContext } from './profile'
import type { ImportNode } from '../shared/bookmarks'
import type { HistoryItem, Settings } from '../shared/types'

/** Settings a backup carries. The VPN key file and the PIN stay on the PC they belong to. */
const CARRIED: (keyof Settings)[] = ['shield', 'shieldOff', 'customFilters', 'skip', 'translateAlways', 'translateNever', 'blockMixed', 'blur', 'blurLevel', 'blurOff', 'engine', 'suggestions', 'theme', 'bookmarkBar', 'httpsFirst', 'stripTracking', 'restore', 'clearOnExit', 'savePasswords', 'autoLogin', 'passPin', 'vpnRotate']
/** Profile data kept as key and value: site permissions, the bar and extension order, volume per site, sites never to save passwords for. */
const KV = ['perm:', 'barOrder', 'ext:order', 'ext:hidden', 'media:', 'nopass:']

export interface BackupData {
  format: 'rapid-profile'; version: 1; created: number; profile: { name: string; color: string }
  bookmarks: ImportNode[]; history: HistoryItem[]; searches: { q: string; last: number }[]
  logins: { host: string; user: string; pass: string }[]; kv: [string, unknown][]; extensions: string[]; settings: Partial<Settings>
}
export interface BackupSummary { bookmarks: number; history: number; passwords: number; extensions: number }

const count = (n: ImportNode[]): number => n.reduce((a, x) => a + (x.children ? count(x.children) : 1), 0)
const N = 2 ** 15

export function collect(ctx: ProfileContext): BackupData {
  const { store } = ctx
  return {
    format: 'rapid-profile', version: 1, created: Date.now(), profile: { name: ctx.profile.name, color: ctx.profile.color },
    bookmarks: store.bookmarkTree(), history: store.allHistory(), searches: store.allSearches(),
    logins: store.logins().length ? exportLogins(store) : [], kv: store.kvWith(KV),
    // Only store installs: a folder someone picked is not in the file.
    extensions: ctx.ses.extensions.getAllExtensions().filter((x) => x.path.startsWith(ctx.extensionsPath)).map((x) => x.id),
    settings: Object.fromEntries(CARRIED.map((k) => [k, settings.s[k]])),
  }
}

/** The file holds passwords, so it is always locked with a password of its own (scrypt and AES-256-GCM). */
export function seal(data: BackupData, password: string) {
  if (password.length < 6) throw new Error('Use a backup password of at least 6 characters')
  const salt = randomBytes(16), iv = randomBytes(12), key = scryptSync(password, salt, 32, { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 })
  const c = createCipheriv('aes-256-gcm', key, iv), body = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()])
  return JSON.stringify({ format: 'rapid-backup', version: 1, kdf: { name: 'scrypt', N, r: 8, p: 1, salt: salt.toString('base64') }, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: body.toString('base64') })
}
export function open(text: string, password: string): BackupData {
  let f: any
  try { f = JSON.parse(text) } catch { throw new Error('This is not a Rapid backup file') }
  if (f?.format !== 'rapid-backup' || f.version !== 1 || f.kdf?.name !== 'scrypt') throw new Error('This is not a Rapid backup file')
  try {
    const key = scryptSync(password, Buffer.from(f.kdf.salt, 'base64'), 32, { N: f.kdf.N, r: f.kdf.r, p: f.kdf.p, maxmem: 64 * 1024 * 1024 })
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(f.iv, 'base64'))
    d.setAuthTag(Buffer.from(f.tag, 'base64'))
    const data = JSON.parse(Buffer.concat([d.update(Buffer.from(f.data, 'base64')), d.final()]).toString('utf8'))
    if (data?.format !== 'rapid-profile') throw new Error()
    return data
  } catch { throw new Error('Wrong password, or the file is damaged') }
}

export const summary = (d: BackupData): BackupSummary => ({ bookmarks: count(d.bookmarks ?? []), history: d.history?.length ?? 0, passwords: d.logins?.length ?? 0, extensions: d.extensions?.length ?? 0 })

/** Adds a backup to this profile. Nothing already here is deleted. */
export function restore(ctx: ProfileContext, d: BackupData) {
  const { store } = ctx, arr = <T>(v: unknown): T[] => (Array.isArray(v) ? v : [])
  const marks = store.importBookmarks(arr<ImportNode>(d.bookmarks))
  const history = arr<HistoryItem>(d.history).filter((h) => typeof h?.url === 'string' && /^https?:/.test(h.url) && typeof h.title === 'string' && Number.isFinite(h.visits) && Number.isFinite(h.last))
  store.mergeHistory(history, arr<{ q: string; last: number }>(d.searches).filter((s) => typeof s?.q === 'string' && Number.isFinite(s.last)))
  const logins = arr<{ host: string; user: string; pass: string }>(d.logins).filter((l) => typeof l?.host === 'string' && typeof l.user === 'string' && typeof l.pass === 'string')
  const passwords = logins.length ? importLogins(store, logins) : 0
  for (const [k, v] of arr<[string, unknown]>(d.kv)) if (typeof k === 'string' && KV.some((p) => k.startsWith(p))) store.set(k, v)
  // Family settings change only while unlocked with the PIN.
  const locked: string[] = settings.unlocked ? [] : ['blockMixed', 'blur', 'blurLevel', 'blurOff', 'passPin']
  const s = d.settings && typeof d.settings === 'object' ? Object.fromEntries(Object.entries(d.settings).filter(([k]) => CARRIED.includes(k as keyof Settings) && !locked.includes(k))) : {}
  settings.update(s as Partial<Settings>)
  const missing = arr<string>(d.extensions).filter((id) => /^[a-p]{32}$/.test(id) && !ctx.ses.extensions.getExtension(id))
  // Extensions come again from the Chrome Web Store, in the background.
  void (async () => { for (const id of missing) await install(ctx, id).catch((e) => console.error('Extension from backup failed', id, e)) })()
  return { bookmarks: marks.added, history: history.length, passwords, extensions: missing.length }
}

// ---- other browsers ----------------------------------------------------------

const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
/** The CSV Chrome, Edge, Brave and Firefox can import: name, url, username, password. */
export function loginsCsv(ctx: ProfileContext) {
  return ['name,url,username,password', ...exportLogins(ctx.store).map((l) => [l.host, `https://${l.host}/`, l.user, l.pass].map(cell).join(','))].join('\r\n') + '\r\n'
}
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = [], v = '', q = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { v += '"'; i++ } else q = false } else v += ch }
    else if (ch === '"') q = true
    else if (ch === ',') { row.push(v); v = '' }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(v); rows.push(row); row = []; v = '' }
    else v += ch
  }
  if (v || row.length) { row.push(v); rows.push(row) }
  return rows.filter((r) => r.some((x) => x.trim()))
}
/** Reads a passwords CSV from Chrome, Edge, Brave, Firefox, Bitwarden or Rapid itself. */
export function loginsFromCsv(text: string) {
  const [head, ...rows] = parseCsv(text.replace(/^\uFEFF/, ''))
  const h = (head ?? []).map((x) => x.trim().toLowerCase())
  const col = (...names: string[]) => h.findIndex((x) => names.includes(x))
  const u = col('url', 'login_uri', 'website', 'origin'), n = col('username', 'login_username', 'user', 'email'), p = col('password', 'login_password')
  if (u < 0 || p < 0) throw new Error('The file needs url and password columns, as browsers export them')
  return rows.map((r) => ({ host: loginHost((r[u] ?? '').trim()), user: n >= 0 ? (r[n] ?? '').trim() : '', pass: r[p] ?? '' })).filter((l) => l.host && l.pass)
}
export { importLogins }
