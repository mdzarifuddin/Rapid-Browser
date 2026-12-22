export const ENGINES = {
  duckduckgo: { name: 'DuckDuckGo', search: 'https://duckduckgo.com/?q=', suggest: 'https://duckduckgo.com/ac/?type=list&q=' },
  google: { name: 'Google', search: 'https://www.google.com/search?q=', suggest: 'https://suggestqueries.google.com/complete/search?client=chrome&q=' },
  bing: { name: 'Bing', search: 'https://www.bing.com/search?q=', suggest: 'https://api.bing.com/osjson.aspx?query=' },
} as const
export type EngineId = keyof typeof ENGINES

export const INTERNAL_PAGES = ['newtab', 'settings', 'history', 'bookmarks', 'downloads', 'extensions', 'blocked', 'error'] as const

/** Turn address-bar text into a URL or a search. */
export function resolveInput(input: string, engine: EngineId): string {
  const s = input.trim()
  if (!s) return 'rapid://newtab/'
  const internal = /^rapid:\/\/([a-z]+)/i.exec(s)
  if (internal && (INTERNAL_PAGES as readonly string[]).includes(internal[1].toLowerCase())) return s
  if (/^https?:\/\/\S+$/i.test(s)) { try { return new URL(s).toString() } catch { /* search */ } }
  const host = /^([^\s/?#:]+)(:\d+)?([/?#]\S*)?$/.exec(s)
  if (host) {
    const h = host[1]
    if (h === 'localhost' || /^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return 'http://' + s
    if (/^[^\s.]+(\.[^\s.]+)*\.[\p{L}]{2,}$/u.test(h)) { try { return new URL('https://' + s).toString() } catch { /* search */ } }
  }
  return ENGINES[engine].search + encodeURIComponent(s)
}

export function isLocalHost(h: string) {
  return h === 'localhost' || h.endsWith('.local') || h.endsWith('.localhost') || h === '[::1]' ||
    /^(127|10)\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || !h.includes('.')
}

const TRACKING = /^(utm_\w+|fbclid|gclid|gbraid|wbraid|dclid|msclkid|yclid|twclid|ttclid|igshid|mc_eid|_hsenc|_hsmi|vero_id|oly_anon_id|oly_enc_id)$/i
export function stripTracking(raw: string): string | null {
  if (!raw.includes('?')) return null
  try {
    const u = new URL(raw)
    const bad = [...u.searchParams.keys()].filter((k) => TRACKING.test(k))
    if (!bad.length) return null
    bad.forEach((k) => u.searchParams.delete(k))
    return u.toString()
  } catch { return null }
}

export const hostOf = (raw: string) => { try { return new URL(raw).hostname } catch { return '' } }

/** What the address bar shows for an internal error/blocked page. */
export function displayUrl(raw: string) {
  if (/^rapid:\/\/(error|blocked)/.test(raw)) { try { return new URL(raw).searchParams.get('u') ?? '' } catch { return '' } }
  if (raw.startsWith('rapid://newtab')) return ''
  return raw
}
