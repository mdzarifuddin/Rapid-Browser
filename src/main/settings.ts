import { app } from 'electron'
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'fs'
import { join } from 'path'
import { randomBytes, scryptSync, timingSafeEqual } from 'crypto'
import { EventEmitter } from 'events'
import type { Profile, Settings, SettingsView } from '../shared/types'

const DEFAULTS: Settings = {
  onboarded: false,
  shield: true, shieldOff: [], customFilters: '', quietPopups: true,
  skip: ['sponsor', 'selfpromo', 'interaction'],
  translateAlways: [], translateNever: ['bn'],
  blockMixed: false,
  blur: false, blurLevel: 'normal', blurOff: [],
  engine: 'google', suggestions: true,
  theme: 'system', bookmarkBar: true,
  httpsFirst: true, stripTracking: true,
  restore: false, clearOnExit: false,
  savePasswords: true, autoLogin: true, passPin: true,
  vpn: 'off', vpnCountry: '', vpnFile: '', vpnRotate: true,
}
/** Adult site blocking is not a setting: it is always on. These other protections can be changed with the PIN. */
const LOCKED: (keyof Settings)[] = ['blockMixed', 'blur', 'blurLevel', 'blurOff', 'passPin']

interface Secret { salt: string; hash: string }
interface FileData { version: number; settings: Settings; pin: Secret | null; recovery: Secret | null; fails: number; retryAt: number; profiles: Profile[]; vault: string }

const hash = (v: string): Secret => { const salt = randomBytes(16); return { salt: salt.toString('hex'), hash: scryptSync(v, salt, 32).toString('hex') } }
const same = (v: string, s: Secret) => timingSafeEqual(scryptSync(v, Buffer.from(s.salt, 'hex'), 32), Buffer.from(s.hash, 'hex'))

export function writeAtomic(file: string, data: string | Uint8Array) {
  writeFileSync(file + '.tmp', data); renameSync(file + '.tmp', file)
}

class SettingsStore extends EventEmitter {
  private data!: FileData
  private unlockedUntil = 0
  private get file() { return join(app.getPath('userData'), 'settings.json') }
  load() {
    mkdirSync(app.getPath('userData'), { recursive: true })
    let raw: Partial<FileData> = {}
    try { raw = JSON.parse(readFileSync(this.file, 'utf8')) } catch { /* first run */ }
    this.data = {
      version: 2,
      settings: { ...DEFAULTS, ...raw.settings }, pin: raw.pin ?? null, recovery: raw.recovery ?? null,
      vault: raw.vault || randomBytes(16).toString('hex'),
      fails: raw.fails ?? 0, retryAt: raw.retryAt ?? 0,
      profiles: raw.profiles?.length ? raw.profiles : [{ id: 'default', name: 'Personal', color: '#0b7285' }],
    }
    // Version 1 reopened the last tabs by default. Now a start is always fresh unless the person turns that on again.
    const old = (raw.version ?? 1) < 2
    if (old) this.data.settings.restore = false
    if (!raw.vault || old) this.save()
  }
  private save() { writeAtomic(this.file, JSON.stringify(this.data, null, 1)); this.emit('change') }
  get s() { return this.data.settings }
  /** Saved passwords only open together with this file. */
  get vault() { return this.data.vault }
  get profiles() { return this.data.profiles }
  get unlocked() { return Date.now() < this.unlockedUntil }
  view(): SettingsView { return { ...this.s, hasPin: !!this.data.pin, unlocked: this.unlocked } }

  update(patch: Partial<Settings>) {
    const clean: Partial<Settings> = {}
    for (const [k, v] of Object.entries(patch) as [keyof Settings, any][]) {
      const d = DEFAULTS[k]
      if (d === undefined || typeof v !== typeof d || Array.isArray(v) !== Array.isArray(d)) continue
      // Turning the blur on is always allowed; only loosening a protection needs the PIN.
      if (LOCKED.includes(k) && !(k === 'blur' && v === true) && !this.unlocked) throw new Error('PIN_REQUIRED')
      ;(clean as any)[k] = v
    }
    if (clean.engine && !['google', 'duckduckgo', 'bing'].includes(clean.engine)) delete clean.engine
    if (clean.vpn && !['off', 'tor', 'wireguard'].includes(clean.vpn)) delete clean.vpn
    Object.assign(this.s, clean)
    this.save()
  }
  /** First PIN, or a new one after unlocking. Returns a recovery code shown once. */
  setPin(pin: string) {
    if (this.data.pin && !this.unlocked) throw new Error('PIN_REQUIRED')
    if (!/^\d{4,12}$/.test(pin)) throw new Error('PIN must be 4 to 12 digits')
    const code = randomBytes(10).toString('hex').toUpperCase().match(/.{5}/g)!.join('-')
    this.data.pin = hash(pin); this.data.recovery = hash(code); this.data.fails = 0; this.data.retryAt = 0
    this.openLock()
    this.save()
    return code
  }
  unlock(entry: string) {
    if (Date.now() < this.data.retryAt) return { ok: false, wait: Math.ceil((this.data.retryAt - Date.now()) / 1000) }
    const v = entry.trim().toUpperCase().slice(0, 64)
    const ok = !!this.data.pin && (same(v, this.data.pin) || (!!this.data.recovery && same(v, this.data.recovery)))
    if (ok) { this.data.fails = 0; this.openLock() }
    else { this.data.fails++; if (this.data.fails >= 5) this.data.retryAt = Date.now() + Math.min(3600, 30 * 2 ** (this.data.fails - 5)) * 1000 }
    this.save()
    return { ok, wait: Math.max(0, Math.ceil((this.data.retryAt - Date.now()) / 1000)) }
  }
  private openLock() { this.unlockedUntil = Date.now() + 5 * 60_000; setTimeout(() => this.emit('change'), 5 * 60_000 + 50).unref() }
  lock() { this.unlockedUntil = 0; this.emit('change') }

  addProfile(name: string) {
    const colors = ['#0b7285', '#9c36b5', '#2b8a3e', '#d9480f', '#1864ab', '#a61e4d']
    const p = { id: randomBytes(6).toString('hex'), name: name.trim().slice(0, 30) || 'Profile', color: colors[this.data.profiles.length % colors.length] }
    this.data.profiles.push(p); this.save(); return p
  }
  renameProfile(id: string, name: string) { const p = this.profiles.find((x) => x.id === id); if (p && name.trim()) { p.name = name.trim().slice(0, 30); this.save() } }
  removeProfile(id: string) { this.data.profiles = this.profiles.filter((p) => p.id !== id); this.save() }
}
export const settings = new SettingsStore()
