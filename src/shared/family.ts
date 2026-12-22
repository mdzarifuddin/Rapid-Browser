// Pure rules for adult-content blocking. No Electron imports: unit tested directly.

/** Ordinary sites that the public lists hold by mistake. Adult addresses below them stay blocked when listed. */
const NOT_ADULT = new Set(['b-cdn.net', 'ekstrabladet.dk', 'kinopoisk.ru', 'yandex.by', '1337x.to', 'rutracker.org'])

export class DomainSet {
  private set = new Set<string>()
  constructor(text = '') { this.load(text) }
  get size() { return this.set.size }
  load(text: string) {
    const next = new Set<string>()
    for (const raw of text.split('\n')) {
      const line = raw.split('#')[0].trim().toLowerCase()
      if (!line) continue
      const host = line.replace(/^(0\.0\.0\.0|127\.0\.0\.1)\s+/, '')
      if (/^[a-z0-9.-]+\.[a-z0-9-]+$/.test(host) && !/^[\d.]+$/.test(host)) next.add(host.replace(/^www\./, ''))
    }
    NOT_ADULT.forEach((h) => next.delete(h))
    this.set = next
  }
  /** True when the host or any parent domain is listed. */
  has(host: string) {
    let h = host.toLowerCase().replace(/\.$/, '')
    while (h.includes('.')) {
      if (this.set.has(h)) return true
      h = h.slice(h.indexOf('.') + 1)
    }
    return false
  }
}

export const hostMatches = (host: string, list: string[]) =>
  list.some((d) => host === d || host.endsWith('.' + d))

/** Social sites that mix normal and adult posts; blocked only when the user asks. */
export const MIXED_SITES = ['reddit.com', 'redd.it', 'x.com', 'twitter.com', 'tumblr.com']

/** Sites that open other sites inside themselves, which would hide what is really being opened. */
export const WEB_PROXIES = ['croxyproxy.com', 'croxyproxy.net', 'croxyproxy.rocks', 'croxy.network', 'croxy.org', 'blockaway.net', 'proxysite.com', 'proxyium.com', 'kproxy.com', 'hidester.com', '4everproxy.com', 'filterbypass.me', 'zalmos.com', 'megaproxy.com', 'proxfree.com', 'sitenable.com', 'sitenable.top', 'dontfilter.us', 'ninjaweb.xyz', 'weboproxy.com', 'freeproxy.io', 'tubeunblock.com', 'unblockvideos.com', 'websurf.in', 'siteget.net', 'sslsecureproxy.com', 'toolur.com', 'atozproxy.com', 'genmirror.com', 'youtubeunblocked.live', 'plainproxies.com', 'proxyscrape.com', 'proxypx.com', 'steganos.com', 'unblockit.com', 'hidemyass-freeproxy.com', 'free-proxy.com', 'webproxy.to', 'proxy-n-vpn.com', 'orionproxy.com', 'cleanbrowsing.pro', 'unblock-websites.com']
const PROXY_WORDS = /(croxy|web-?proxy|proxy-?site|unblock(?:ed|er)?-?(?:site|video|proxy|web)|proxyium|blockaway)/
export const isWebProxy = (host: string) => hostMatches(host, WEB_PROXIES) || PROXY_WORDS.test(host)

/** Sites opened through a translator, archive or cache: returns the real host names inside the address. */
export function hiddenHosts(raw: string): string[] {
  let u: URL
  try { u = new URL(raw) } catch { return [] }
  const h = u.hostname, out: string[] = []
  const add = (v: string | null | undefined) => { if (v) try { out.push(new URL(/^https?:/i.test(v) ? v : 'http://' + v.replace(/^\/+/, '')).hostname) } catch { /* not an address */ } }
  // example-site.com is written example--site-com.translate.goog
  if (h.endsWith('.translate.goog')) out.push(h.slice(0, -15).replace(/--/g, '\0').replace(/-/g, '.').replace(/\0/g, '-'))
  if (/^translate\.google\./.test(h) || h === 'www.translate.ru' || h === 'translate.yandex.com' || h === 'webcache.googleusercontent.com') { add(u.searchParams.get('u')); add(u.searchParams.get('url')); add(/cache:(?:[\w-]+:)?(\S+)/.exec(u.searchParams.get('q') ?? '')?.[1]) }
  if (/(^|\.)(archive\.org|archive\.(?:ph|today|is|li|vn|fo|md))$/.test(h)) add(/https?:\/{1,2}[^/]+.*/i.exec(decodeURIComponent(u.pathname))?.[0]?.replace(/^(https?:)\/+/i, '$1//') ?? /^\/web\/[\d*a-z_]+\/(.+)/.exec(u.pathname)?.[1])
  const amp = /^\/amp\/(?:s\/)?([^/]+)/.exec(u.pathname)?.[1]
  if (/(^|\.)google\./.test(h) && amp) add(amp)
  return out.map((x) => x.toLowerCase())
}

const ADULT_TLDS = /\.(xxx|porn|sex|adult|sexy|cam)$/
const HOST_WORDS = /(porn|xvideo|xnxx|xhamster|hentai|sexcam|camgirl|milf|nsfw|onlyfans|chaturbate|redtube|youporn|rule34|desisex|sexvideo|nudes?(?:$|[^a-z]))/
const HOST_SAFE = /(antiporn|stopporn|quitporn|nofap|fightthenewdrug|pornaddiction)/

export function isAdultHost(host: string) {
  const h = host.toLowerCase()
  return !HOST_SAFE.test(h) && (ADULT_TLDS.test(h) || HOST_WORDS.test(h))
}

const STRONG = /\b(porn(?:o|hub|star|stars)?|xxx|xnxx|xvideos?|xhamster|hentai|milf|blowjobs?|cumshots?|creampie|gangbang|deepthroat|handjobs?|threesome|camgirls?|sex\s?(?:videos?|cams?|tapes?|chat)|nude\s(?:girls?|women|men|pics|photos|videos)|naked\s(?:girls?|women|men|pics|photos|videos)|chodar?|chudai|choti\s?golpo|desi\s?sex)\b|পর্ন|চোদা|চুদা|সেক্স ভিডিও|চটি গল্প/gi
const SOFT = /\b(sexy|nudes?|naked|erotic|horny|fetish|bdsm|orgasm|escorts?|boobs|tits|pussy|anal|18\+|adults only)\b/gi
const CONTEXT = /\b(health|medical|medicine|education|clinical|disease|hiv|aids|cancer|pregnan\w+|contracepti\w+|research|study|studies|law|police|court|abuse|assault|victims?|parents?|addiction|recovery|therapy|therapist|doctor|biology|museum|wikipedia|news|journal|filter|blocking|software)\b/gi

const count = (re: RegExp, s: string) => (s.match(re) ?? []).length

/** Score a page by its words. 10 or more means block. */
export function scorePage(title: string, text: string) {
  const body = text.slice(0, 8000)
  const strong = count(STRONG, title) * 4 + Math.min(count(STRONG, body), 12)
  const soft = count(SOFT, title) * 1.5 + Math.min(count(SOFT, body), 12) * 0.5
  const context = Math.min(count(CONTEXT, title) * 3 + count(CONTEXT, body), 14)
  return strong + soft - context
}
export const PAGE_BLOCK_SCORE = 10

export function isAdultQuery(q: string) {
  const strong = count(STRONG, q)
  return (strong > 0 || count(SOFT, q) > 0) && count(CONTEXT, q) === 0
}

const setParam = (u: URL, k: string, v: string) => {
  if (u.searchParams.get(k) === v) return null
  u.searchParams.set(k, v)
  return u.toString()
}

/** Returns a rewritten URL when a search page is missing its safe-search flag. */
export function safeSearchUrl(raw: string): string | null {
  let u: URL
  try { u = new URL(raw) } catch { return null }
  const h = u.hostname
  if (/(^|\.)google\.[a-z.]{2,6}$/.test(h) && /^\/(search|images)/.test(u.pathname)) return setParam(u, 'safe', 'active')
  if (/(^|\.)bing\.com$/.test(h) && /^\/(search|images|videos)/.test(u.pathname)) return setParam(u, 'adlt', 'strict')
  if (/(^|\.)duckduckgo\.com$/.test(h) && u.searchParams.has('q')) return setParam(u, 'kp', '1')
  if (h === 'search.brave.com' && u.searchParams.has('q')) return setParam(u, 'safesearch', 'strict')
  if (/(^|\.)search\.yahoo\.com$/.test(h) && u.searchParams.has('p')) return setParam(u, 'vm', 'r')
  return null
}

export const isYouTube = (host: string) =>
  hostMatches(host, ['youtube.com', 'youtube-nocookie.com', 'youtubei.googleapis.com'])

export interface Scores { porn: number; hentai: number; sexy: number }
/** Decide whether a picture must stay blurred. */
export function isUnsafe(s: Scores, level: 'normal' | 'strict') {
  const explicit = s.porn + s.hentai
  if (level === 'strict') return explicit >= 0.25 || explicit + s.sexy >= 0.4
  return explicit >= 0.4 || explicit + s.sexy >= 0.8
}
