import { app, net } from 'electron'
import { readFileSync, statSync } from 'fs'
import { join } from 'path'
import { getDomain } from 'tldts-experimental'
import { ElectronBlocker, parseFilters } from '@ghostery/adblocker-electron'
import { DomainSet, MIXED_SITES, hiddenHosts, hostMatches, isAdultHost, isWebProxy } from '../shared/family'
import { isLocalHost } from '../shared/url'
import { settings, writeAtomic } from './settings'

const DAY = 86_400_000
const ADULT_URL = 'https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/porn-only/hosts'
export const bundled = (f: string) => app.isPackaged ? join(process.resourcesPath, 'lists', f) : join(app.getAppPath(), 'resources', f)
const cached = (f: string) => join(app.getPath('userData'), f)

let engine: ElectronBlocker | null = null
let appliedFilters = ''
export const adult = new DomainSet()
/** Popular adult sites missing from the first list, each confirmed by a family filter. Ships with the app. */
const more = new DomainSet()

/** Widely used sites, for the trust sign. */
export let knownSites = new Set<string>()

export function loadProtection() {
  try { knownSites = new Set(readFileSync(bundled('known-sites.txt'), 'utf8').split('\n')) } catch { console.error('Known site list is missing') }
  try { more.load(readFileSync(bundled('adult-extra.txt'), 'utf8')) } catch { console.error('Second adult list is missing') }
  // The user's updated copy first, the one shipped with the app as fallback.
  for (const f of [cached('adult-domains.txt'), bundled('adult-domains.txt')]) {
    try { adult.load(readFileSync(f, 'utf8')); if (adult.size > 10_000) break } catch { /* try next */ }
  }
  for (const f of [cached('adblock-engine.bin'), bundled('adblock-engine.bin')]) {
    try { engine = ElectronBlocker.deserialize(new Uint8Array(readFileSync(f))); break } catch { /* try next */ }
  }
  appliedFilters = ''
  applyCustomFilters()
}

export function applyCustomFilters() {
  const text = settings.s.customFilters
  if (!engine || text === appliedFilters) return
  const old = parseFilters(appliedFilters), next = parseFilters(text)
  engine.update({
    newNetworkFilters: next.networkFilters, newCosmeticFilters: next.cosmeticFilters,
    removedNetworkFilters: old.networkFilters.map((f) => f.getId()), removedCosmeticFilters: old.cosmeticFilters.map((f) => f.getId()),
  })
  appliedFilters = text
}

export async function updateLists(force = false) {
  const stale = (f: string) => { try { return force || Date.now() - statSync(cached(f)).mtimeMs > DAY } catch { return true } }
  const jobs: Promise<void>[] = []
  if (stale('adult-domains.txt')) jobs.push((async () => {
    const r = await net.fetch(ADULT_URL, { credentials: 'omit' }); const t = await r.text()
    if (!r.ok || new DomainSet(t).size < 10_000) throw new Error('Adult list download incomplete')
    writeAtomic(cached('adult-domains.txt'), t); adult.load(t)
  })())
  if (stale('adblock-engine.bin')) jobs.push((async () => {
    const e = await buildEngine(net.fetch as unknown as typeof fetch)
    writeAtomic(cached('adblock-engine.bin'), e.serialize())
    engine = e; appliedFilters = ''; applyCustomFilters()
  })())
  const failed = (await Promise.allSettled(jobs)).filter((r) => r.status === 'rejected')
  failed.forEach((f) => console.error('List update failed, keeping the current copy:', (f as PromiseRejectedResult).reason))
  return failed.length === 0
}

/** Fanboy's Annoyance List: newsletter and sign-up pop-ups, cookie notices, chat and social boxes, "allow notifications" prompts. */
const ANNOYANCES = 'https://easylist.to/easylist/fanboy-annoyance.txt'
/** Ads, trackers and cookie notices from the prebuilt engine, plus the annoyance list above. */
async function buildEngine(f: typeof fetch) {
  const e = await ElectronBlocker.fromPrebuiltFull(f)
  const r = await f(ANNOYANCES), text = await r.text()
  if (!r.ok || text.length < 200_000) throw new Error('Annoyance list download incomplete')
  const more = parseFilters(text, e.config)
  e.update({ newNetworkFilters: more.networkFilters, newCosmeticFilters: more.cosmeticFilters })
  return e
}

export const shieldOnFor = (host: string) => settings.s.shield && !hostMatches(host, settings.s.shieldOff)
export const blocker = () => engine

/** Reason this host is blocked, or null. There is deliberately no setting, list or PIN that skips this. */
export function familyBlock(host: string): 'adult' | 'mixed' | 'proxy' | null {
  if (!host) return null
  if (adult.has(host) || more.has(host) || isAdultHost(host)) return 'adult'
  if (isWebProxy(host)) return 'proxy'
  if (settings.s.blockMixed && hostMatches(host, MIXED_SITES)) return 'mixed'
  return null
}

/** The same for a whole address, looking inside translators, archives and caches too. */
export const familyBlockUrl = (url: string) => { for (const h of hiddenHosts(url)) { const r = familyBlock(h); if (r) return r } return null }

const DOH = 'https://family.cloudflare-dns.com/dns-query?type=A&name='
const DNS_DAYS = 7
/** Family DNS answers per site, kept between starts so a site is asked about once a week, not on every start. */
const answers = new Map<string, { bad: boolean; until: number }>()
const pending = new Map<string, Promise<boolean>>()
let answersLoaded = false, saveTimer: NodeJS.Timeout | null = null
function loadAnswers() {
  answersLoaded = true
  try { for (const [h, a] of JSON.parse(readFileSync(cached('family-dns.json'), 'utf8')) as [string, { bad: boolean; until: number }][]) if (a.until > Date.now()) answers.set(h, a) } catch { /* first start */ }
}
function saveAnswers() {
  if (saveTimer) return
  saveTimer = setTimeout(() => { saveTimer = null; try { writeAtomic(cached('family-dns.json'), JSON.stringify([...answers].slice(-5000))) } catch { /* next time */ } }, 10_000)
}
let dnsReachable = false
export const isDnsFiltered = () => dnsReachable
async function ask(host: string) {
  const r = await net.fetch(DOH + encodeURIComponent(host), { headers: { accept: 'application/dns-json' }, credentials: 'omit', signal: AbortSignal.timeout(settings.s.vpn === 'off' ? 2500 : 8000) })
  if (!r.ok) throw new Error('DNS answered ' + r.status)
  const j = await r.json() as { Answer?: { data: string }[] }
  return !!j.Answer?.some((a) => a.data === '0.0.0.0')
}
/** Asks the family DNS about a page's address. Only pages are asked about, never the files inside them,
 *  and the network's own DNS still connects, so video servers near you keep working. */
export function dnsBlocks(host: string): boolean | Promise<boolean> {
  if (isLocalHost(host) || /^[\d.:[\]]+$/.test(host)) return false
  // Widely used sites are checked when the list is made, so pages there start without waiting.
  const site = getDomain(host) ?? host
  if (knownSites.has(site) || knownSites.has(host)) return false
  if (!answersLoaded) loadAnswers()
  const hit = answers.get(host)
  if (hit && hit.until > Date.now()) return hit.bad
  let p = pending.get(host)
  if (!p) {
    p = ask(host).then((bad) => {
      dnsReachable = true
      answers.delete(host); answers.set(host, { bad, until: Date.now() + DNS_DAYS * DAY }); if (answers.size > 5000) answers.delete(answers.keys().next().value!)
      saveAnswers()
      return bad
    }, () => { dnsReachable = false; return false }).finally(() => pending.delete(host))
    pending.set(host, p)
  }
  return p
}
/** Asks ahead of time, for example while an address is typed, so opening it does not wait. */
export const warmDns = (host: string) => { if (host) void dnsBlocks(host) }
export async function checkDns() { try { await ask('example.com'); dnsReachable = true } catch { dnsReachable = false; console.error('Family DNS is not reachable on this network') } }
