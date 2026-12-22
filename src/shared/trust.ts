import { getDomain, getDomainWithoutSuffix } from 'tldts-experimental'
import { hostOf, isLocalHost } from './url'

export type TrustLevel = 'known' | 'secure' | 'danger' | 'none'
export interface Trust { level: TrustLevel; label: string; note: string }

/** Names that fake sites copy most often, with the addresses that really belong to them. */
const BRANDS: Record<string, string[]> = {
  facebook: ['facebook.com'], instagram: ['instagram.com'], whatsapp: ['whatsapp.com', 'whatsapp.net'], google: [], youtube: ['youtube.com'], gmail: ['gmail.com'], microsoft: ['microsoft.com'],
  paypal: ['paypal.com'], amazon: [], apple: ['apple.com'], netflix: ['netflix.com'], binance: ['binance.com'], telegram: ['telegram.org'], twitter: ['twitter.com'], linkedin: ['linkedin.com'], tiktok: ['tiktok.com'],
  bkash: ['bkash.com'], rocket: [], daraz: [], steam: [], discord: ['discord.com'], coinbase: ['coinbase.com'], outlook: ['outlook.com'], roblox: ['roblox.com'], foodpanda: [],
}
/** Undo common tricks: 0 for o, 1 for l, rn for m, accents and Cyrillic look-alikes. */
const plain = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[аеорсухіѕ]/g, (c) => ({ а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', у: 'y', х: 'x', і: 'i', ѕ: 's' })[c]!)
  .replace(/0/g, 'o').replace(/[1|]/g, 'l').replace(/3/g, 'e').replace(/5/g, 's').replace(/rn/g, 'm').replace(/vv/g, 'w')
function oneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1 || a === b) return false
  let i = 0; while (i < a.length && a[i] === b[i]) i++
  let j = 0; while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++
  if (Math.max(a.length, b.length) - i - j <= 1) return true
  // Two neighbouring letters swapped
  return a.length === b.length && a.length - i - j === 2 && a[i] === b[i + 1] && a[i + 1] === b[i]
}
/** The brand a name imitates, or null. */
export function imitates(host: string, unicodeHost = host): string | null {
  const name = getDomainWithoutSuffix(unicodeHost)?.toLowerCase(), domain = getDomain(host)
  if (!name || !domain) return null
  for (const [brand, own] of Object.entries(BRANDS)) {
    if (own.includes(domain)) return null
    if (name === brand) continue
    if (plain(name) === plain(brand) || (brand.length >= 6 && oneEdit(name, brand))) return brand
    // "facebook-login.example", "secure-paypal.example"
    if (own.length && name.split('-').some((p) => p === brand) && /login|secure|verify|account|support|update|wallet|signin|bonus|gift|offer/.test(name)) return brand
  }
  return null
}

export function trustOf(url: string, known: { has(d: string): boolean }, unicodeHost?: string): Trust {
  if (!/^https?:/.test(url)) return { level: 'none', label: '', note: '' }
  const host = hostOf(url), domain = getDomain(host, { allowPrivateDomains: true }) ?? host
  if (isLocalHost(host)) return { level: 'none', label: '', note: 'This page is on your own PC or network.' }
  const isKnown = known.has(domain)
  const brand = isKnown ? null : imitates(host, unicodeHost)
  if (brand) return { level: 'danger', label: 'Check address', note: `This address looks like ${brand}, but it is not the usual ${brand} site. Do not type a password here.` }
  if (url.startsWith('http:')) return { level: 'danger', label: 'Not secure', note: 'This connection is not encrypted. Others on the network can read what you type.' }
  if (isKnown) return { level: 'known', label: '', note: 'This is a widely used site and the connection is encrypted.' }
  return { level: 'secure', label: '', note: 'The connection is encrypted, but Rapid does not know this site. Encryption alone does not mean a site is honest.' }
}
