import type { EngineId } from './url'
import type { Trust } from './trust'
export interface Settings {
  onboarded: boolean
  shield: boolean; shieldOff: string[]; customFilters: string; quietPopups: boolean
  skip: string[]
  translateAlways: string[]; translateNever: string[]
  blockMixed: boolean
  blur: boolean; blurLevel: 'normal' | 'strict'; blurOff: string[]
  engine: EngineId; suggestions: boolean
  theme: 'system' | 'light' | 'dark'; bookmarkBar: boolean
  httpsFirst: boolean; stripTracking: boolean
  restore: boolean; clearOnExit: boolean
  savePasswords: boolean; autoLogin: boolean; passPin: boolean
  vpn: VpnMode; vpnCountry: string; vpnFile: string; vpnRotate: boolean
}
export type VpnMode = 'off' | 'tor' | 'wireguard'
export interface VpnState {
  mode: VpnMode; status: 'off' | 'connecting' | 'on' | 'error'; progress: number; ip: string; country: string; want: string; note: string; file: string; held: boolean
  /** Tor only: change to another good country every few minutes. */
  rotate: boolean; nextAt: number; changing: boolean
}
/** Countries with many fast Tor exits, offered in the panel and used when the VPN changes by itself. */
export const TOR_COUNTRIES = ['US', 'DE', 'NL', 'FR', 'GB', 'SE', 'CH', 'CA', 'SG', 'JP']
export const ROTATE_MS = 5 * 60_000
export interface UpdateState { status: 'idle' | 'checking' | 'latest' | 'downloading' | 'ready' | 'error'; version: string; progress: number; error: string; dismissed: boolean }
export interface SettingsView extends Settings { hasPin: boolean; unlocked: boolean }
export interface TabState {
  id: number; url: string; display: string; title: string; favicon: string; loading: boolean
  canBack: boolean; canForward: boolean; pinned: boolean; muted: boolean; audible: boolean
  blocked: number; bookmarked: boolean; zoom: number; trust: Trust; media: MediaFile[]; hasVideo: boolean; translate: { lang: string; name: string; state: 'offer' | 'on' } | null
  login: LoginAsk | null
}
export interface LoginAsk { kind: 'save' | 'unlock' | 'pick'; host: string; user: string; users: string[]; update?: boolean }
export interface SitePermission { origin: string; kind: string; label: string; allow: boolean }
export interface MediaFile { url: string; name: string; type: string; size: number }
export interface PermissionAsk { id: number; host: string; what: string }
export interface FindState { open: boolean; active: number; total: number }
export interface Profile { id: string; name: string; color: string }
export interface WindowState {
  tabs: TabState[]; activeId: number; profile: Profile; isPrivate: boolean
  permission: PermissionAsk | null; find: FindState; vpn: VpnState; settings: SettingsView; print: PrintState | null
}
export interface PrintOptions {
  /** A printer name, or 'pdf' to save. */
  dest: string; copies: number; layout: 'portrait' | 'landscape'; color: boolean; pages: string
  paper: 'A4' | 'A3' | 'A5' | 'Letter' | 'Legal' | 'Tabloid'; margins: 'default' | 'none' | 'minimum'; scale: number
  headers: boolean; background: boolean; duplex: 'simplex' | 'longEdge' | 'shortEdge'; perSheet: number
}
export interface PrintState { title: string; options: PrintOptions; printers: { name: string; label: string }[]; pages: number; busy: boolean; printing: boolean; error: string }
export interface Suggestion { kind: 'url' | 'search' | 'recent' | 'history' | 'bookmark' | 'suggest'; text: string; url: string; sub?: string }
export interface Bookmark { id: number; parent: number; title: string; url: string | null; pos: number }
export interface ExtensionInfo { id: string; name: string; version: string; description: string; icon: string; popup: boolean; shown: boolean; options: boolean; allSites: boolean; permissions: string[] }
export interface HistoryItem { url: string; title: string; visits: number; last: number }
export interface DownloadItem { id: number; name: string; path: string; url: string; total: number; received: number; state: 'active' | 'paused' | 'done' | 'cancelled' | 'failed'; started: number; risky: boolean; speed: number; connections: number; note?: string }
export interface VideoInfo { url: string; title: string; login: boolean; qualities: { height: number; size: number }[]; audio: number }
