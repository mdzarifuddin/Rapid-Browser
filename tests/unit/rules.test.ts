import { describe, expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { DomainSet, isAdultHost, isAdultQuery, isUnsafe, safeSearchUrl, scorePage, PAGE_BLOCK_SCORE } from '../../src/shared/family'
import { displayUrl, isLocalHost, resolveInput, stripTracking } from '../../src/shared/url'
import { parseBookmarkHtml, parseChromiumBookmarks, toBookmarkHtml } from '../../src/shared/bookmarks'
import { Store } from '../../src/main/db'

describe('adult blocking', () => {
  const list = new DomainSet(readFileSync('resources/adult-domains.txt', 'utf8'))
  it('ships a full list and matches subdomains', () => {
    expect(list.size).toBeGreaterThan(50_000)
    expect(list.has('www.pornhub.com')).toBe(true)
    expect(list.has('de.xvideos.com')).toBe(true)
  })
  it('leaves everyday sites alone', () => {
    for (const h of ['google.com', 'www.youtube.com', 'facebook.com', 'wikipedia.org', 'prothomalo.com', 'github.com', 'essex.ac.uk', 'reddit.com', 'x.com', 'webmd.com', 'plannedparenthood.org', 'bkash.com', 'instagram.com', 'whatsapp.com', 'middlesex.mass.edu'])
      expect(list.has(h) || isAdultHost(h), h).toBe(false)
  })
  it('catches unlisted names', () => { expect(isAdultHost('new-free-porn-site.example')).toBe(true); expect(isAdultHost('something.xxx')).toBe(true); expect(isAdultHost('stopporn.org')).toBe(false) })
  it('scores words but spares health and news', () => {
    expect(scorePage('Free porn videos - XXX tube', 'hot milf porn sex videos hentai blowjob')).toBeGreaterThanOrEqual(PAGE_BLOCK_SCORE)
    expect(scorePage('Breast cancer screening', 'health medical research study about breast cancer, doctor, naked eye, sexual health education')).toBeLessThan(PAGE_BLOCK_SCORE)
    expect(scorePage('Porn addiction recovery', 'porn porn porn addiction therapy recovery health study parents research therapist doctor')).toBeLessThan(PAGE_BLOCK_SCORE)
  })
  it('filters suggestions', () => { expect(isAdultQuery('sex video')).toBe(true); expect(isAdultQuery('sex education')).toBe(false); expect(isAdultQuery('weather dhaka')).toBe(false) })
  it('forces safe search once', () => {
    const u = safeSearchUrl('https://www.google.com/search?q=cats&safe=off')!
    expect(u).toContain('safe=active'); expect(safeSearchUrl(u)).toBeNull()
    expect(safeSearchUrl('https://www.bing.com/images/search?q=a')).toContain('adlt=strict')
    expect(safeSearchUrl('https://mail.google.com/mail')).toBeNull()
  })
  it('strict blur is stricter', () => { const swim = { porn: 0.05, hentai: 0, sexy: 0.5 }; expect(isUnsafe(swim, 'normal')).toBe(false); expect(isUnsafe(swim, 'strict')).toBe(true); expect(isUnsafe({ porn: 0.7, hentai: 0, sexy: 0 }, 'normal')).toBe(true) })
})

describe('addresses', () => {
  it('tells sites from searches', () => {
    expect(resolveInput('example.com', 'google')).toBe('https://example.com/')
    expect(resolveInput('localhost:3000/a', 'google')).toBe('http://localhost:3000/a')
    expect(resolveInput('what is node.js', 'google')).toBe('https://www.google.com/search?q=what%20is%20node.js')
    expect(resolveInput('javascript:alert(1)', 'google')).toContain('google.com/search')
    expect(resolveInput('file:///c:/x', 'google')).toContain('google.com/search')
    expect(resolveInput('আবহাওয়া', 'bing')).toContain('bing.com')
  })
  it('strips tracking only', () => { expect(stripTracking('https://a.com/?id=5&utm_source=x&fbclid=y')).toBe('https://a.com/?id=5'); expect(stripTracking('https://a.com/?id=5')).toBeNull() })
  it('shows the real address on internal notices', () => { expect(displayUrl('rapid://error/?u=https%3A%2F%2Fa.com')).toBe('https://a.com'); expect(isLocalHost('192.168.0.1')).toBe(true); expect(isLocalHost('example.com')).toBe(false) })
})

describe('bookmarks and storage', () => {
  const tree = [{ title: 'Work & more', children: [{ title: 'A "b" <c>', url: 'https://a.com/?x=1&y=2' }, { title: 'Deep', children: [{ title: 'D', url: 'https://d.com/' }] }] }, { title: 'E', url: 'https://e.com/' }]
  it('round-trips the HTML format', () => expect(parseBookmarkHtml(toBookmarkHtml(tree))).toEqual(tree))
  it('reads Chrome files and drops script links', () => {
    const j = JSON.stringify({ roots: { bookmark_bar: { type: 'folder', name: 'Bar', children: [{ type: 'url', name: 'A', url: 'https://a.com/' }, { type: 'url', name: 'evil', url: 'javascript:alert(1)' }] }, other: { type: 'folder', name: 'Other', children: [] } } })
    expect(parseChromiumBookmarks(j)).toEqual([{ title: 'Bar', children: [{ title: 'A', url: 'https://a.com/' }] }])
  })
  it('keeps folders and skips duplicates on a second import', () => {
    const s = new Store(null)
    expect(s.importBookmarks(tree)).toEqual({ added: 3, skipped: 0 })
    expect(s.importBookmarks(tree)).toEqual({ added: 0, skipped: 3 })
    expect(s.bookmarkTree()).toEqual(tree)
    s.removeBookmark(s.bookmarks().find((b) => b.title === 'Work & more')!.id)
    expect(s.bookmarkTree()).toEqual([tree[1]])
  })
  it('remembers searches and history', () => {
    const s = new Store(null)
    s.addSearch('weather'); s.visit('https://a.com/', 'Alpha'); s.visit('https://a.com/', 'Alpha')
    expect(s.searches('wea', 5)).toEqual(['weather']); expect(s.matchHistory('alp', 5)[0].visits).toBe(2); expect(s.history('100%')).toEqual([])
    s.clearHistory(); expect(s.searches('', 5)).toEqual([])
  })
})

it('adult sites behind translators, archives and web proxies are found', async () => {
  const { hiddenHosts, isWebProxy } = await import('../../src/shared/family')
  expect(hiddenHosts('https://www-some--site-com.translate.goog/a?_x_tr_sl=auto')).toEqual(['www.some-site.com'])
  expect(hiddenHosts('https://translate.google.com/translate?sl=auto&tl=en&u=https://bad.example/x')).toEqual(['bad.example'])
  expect(hiddenHosts('https://web.archive.org/web/2020/http://bad.example/x')).toEqual(['bad.example'])
  expect(hiddenHosts('https://web.archive.org/web/20200101000000*/bad.example')).toEqual(['bad.example'])
  expect(hiddenHosts('https://www.google.com/search?q=cats')).toEqual([])
  expect(isWebProxy('www.croxyproxy.com')).toBe(true)
  for (const ok of ['github.com', 'proxy.golang.org', 'developer.mozilla.org']) expect(isWebProxy(ok)).toBe(false)
})
