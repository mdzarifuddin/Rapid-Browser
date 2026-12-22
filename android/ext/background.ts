// The part of Rapid that lives inside the engine: adult blocking for every request, picture checks, sponsor times and translation.
import { DomainSet, hiddenHosts, isAdultHost, isAdultQuery, isUnsafe, isWebProxy, safeSearchUrl, type Scores } from '../../src/shared/family'
import { stripTracking } from '../../src/shared/url'
import { image, start, video } from '../../src/renderer/scorer'

declare const browser: any
interface Config { blur: boolean; level: 'normal' | 'strict'; skip: string[]; strip: boolean }
let cfg: Config = { blur: true, level: 'normal', skip: ['sponsor', 'selfpromo', 'interaction'], strip: true }

// ---- Adult sites. There is deliberately no message, setting or list that turns this off.
const adult = new DomainSet()
const lists = Promise.all(['adult-domains.txt', 'adult-extra.txt'].map((f) => fetch(browser.runtime.getURL(f)).then((r) => r.text()))).then((t) => adult.load(t.join('\n')))
const bad = (h: string) => adult.has(h) || isAdultHost(h) || isWebProxy(h)
const queryOf = (u: URL) => /(^|\.)(google\.[a-z.]{2,6}|bing\.com|duckduckgo\.com|search\.brave\.com|yahoo\.com)$/.test(u.hostname) ? u.searchParams.get('q') ?? u.searchParams.get('p') ?? '' : ''

const HTTP = { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }
browser.webRequest.onBeforeRequest.addListener((d: any) => lists.then(() => check(d), () => check(d)), HTTP, ['blocking'])
function check(d: any) {
  let u: URL
  try { u = new URL(d.url) } catch { return {} }
  const page = d.type === 'main_frame'
  if (bad(u.hostname) || ((page || d.type === 'sub_frame') && hiddenHosts(d.url).some(bad)) || (page && isAdultQuery(queryOf(u)))) {
    if (page) app.postMessage({ t: 'blocked', url: d.url })
    return { cancel: true }
  }
  if (page && d.method === 'GET') {
    const next = safeSearchUrl(d.url) ?? (cfg.strip ? stripTracking(d.url) : null)
    if (next) return { redirectUrl: next }
  }
  return {}
}

// ---- Pictures. Their bytes are read while they arrive, so nothing is downloaded twice.
interface Held { bytes: Promise<Uint8Array | null>; type: string; size: number }
const held = new Map<string, Held>(), first = new Map<string, string>()
let heldSize = 0
const MAX = 20e6
const forget = (url: string) => { const h = held.get(url); if (h) { heldSize -= h.size; held.delete(url) } }
browser.webRequest.onHeadersReceived.addListener((d: any) => {
  // This page needs permission to look at the frames of a video from another site.
  if (d.tabId < 0 && d.type === 'media') return { responseHeaders: [...d.responseHeaders.filter((h: any) => !/^(access-control-allow-|cross-origin-resource-policy)/i.test(h.name)), { name: 'Access-Control-Allow-Origin', value: '*' }] }
  if (!cfg.blur || d.type !== 'image' || d.tabId < 0 || d.fromCache && held.has(d.url)) return {}
  const head = (n: string) => d.responseHeaders.find((h: any) => h.name.toLowerCase() === n)?.value ?? ''
  const type = head('content-type').split(';')[0], length = Number(head('content-length'))
  if (d.statusCode !== 200 || !/^image\/(?!svg)/.test(type) || length > MAX || (length && length < 700)) return {}
  const url = first.get(d.requestId) ?? d.url, f = browser.webRequest.filterResponseData(d.requestId), parts: Uint8Array[] = [], h: Held = { bytes: null as never, type, size: 0 }
  h.bytes = new Promise((ok) => {
    f.ondata = (e: { data: ArrayBuffer }) => { f.write(e.data); if (h.size < MAX) { parts.push(new Uint8Array(e.data)); h.size += e.data.byteLength; heldSize += e.data.byteLength } }
    f.onstop = () => {
      f.disconnect()
      const all = new Uint8Array(h.size); let at = 0
      for (const p of parts) { all.set(p, at); at += p.length }
      parts.length = 0; ok(all)
      for (const k of held.keys()) { if (heldSize < 40e6) break; forget(k) }
    }
    f.onerror = () => { parts.length = 0; ok(null) }
  })
  forget(url); held.set(url, h); setTimeout(() => { if (held.get(url) === h) forget(url) }, 60_000)
  return {}
}, { urls: ['http://*/*', 'https://*/*'], types: ['image', 'media'] }, ['blocking', 'responseHeaders'])
browser.webRequest.onBeforeRedirect.addListener((d: any) => { if (!first.has(d.requestId)) first.set(d.requestId, d.url) }, { urls: ['http://*/*', 'https://*/*'], types: ['image'] })
const over = (d: any) => { first.delete(d.requestId) }
browser.webRequest.onCompleted.addListener(over, { urls: ['http://*/*', 'https://*/*'], types: ['image'] })
browser.webRequest.onErrorOccurred.addListener(over, { urls: ['http://*/*', 'https://*/*'], types: ['image'] })

// Some sites refuse pictures without their own address as the referrer; this page cannot set it directly.
browser.webRequest.onBeforeSendHeaders.addListener((d: any) => {
  if (d.tabId >= 0) return {}
  const mine = d.requestHeaders.find((h: any) => h.name.toLowerCase() === 'x-rapid-page')
  if (!mine) return {}
  return { requestHeaders: [...d.requestHeaders.filter((h: any) => !/^(x-rapid-page|referer|origin)$/i.test(h.name)), { name: 'Referer', value: mine.value }] }
}, { urls: ['http://*/*', 'https://*/*'] }, ['blocking', 'requestHeaders'])

let engine = ''
let loading: Promise<void> | null = null
/** The model takes memory, so it is loaded when the first picture needs checking. */
const ready = () => loading ??= start('/simd.wasm', '/plain.wasm').then((e) => { engine = e; app.postMessage({ t: 'model', engine: e }) }, (e) => { loading = null; app.postMessage({ t: 'model', engine: 'failed: ' + e }); throw e })
const scores = new Map<string, Scores>(), going = new Map<string, Promise<Scores | null>>()
// Pictures share one canvas, so they are scored one after the other.
let queue: Promise<unknown> = Promise.resolve()
const inOrder = (f: () => Promise<Scores | null>) => { const p = queue.then(ready).then(f).catch(() => null); queue = p; return p }
function once(key: string, make: () => Promise<Scores | null>) {
  const hit = scores.get(key)
  if (hit) return Promise.resolve(hit)
  let p = going.get(key)
  if (!p) { p = make().then((s) => { if (s) { scores.set(key, s); if (scores.size > 5000) scores.delete(scores.keys().next().value!) } return s }).catch(() => null).finally(() => going.delete(key)); going.set(key, p) }
  return p
}
async function bytesOf(url: string, page: string): Promise<{ bytes: Uint8Array; type: string } | null> {
  const h = held.get(url), had = h && await h.bytes
  if (h && had?.length) { forget(url); return { bytes: had, type: h.type } }
  const r = await fetch(url, { headers: { Accept: 'image/avif,image/webp,image/*,*/*;q=0.8', ...(/^https?:/.test(page) ? { 'X-Rapid-Page': page } : {}) }, credentials: 'include', signal: AbortSignal.timeout(15_000) })
  return r.ok ? { bytes: new Uint8Array(await r.arrayBuffer()), type: r.headers.get('content-type')?.split(';')[0] ?? '' } : null
}
async function blurCheck(q: { kind: string; url?: string; bytes?: Uint8Array }, page: string) {
  let s: Scores | null = null
  if (q.bytes) { const b = q.bytes; s = await inOrder(() => image(b, 'image/jpeg')) }
  else if (q.kind === 'video') s = await once('v' + q.url, () => inOrder(() => video(q.url!)))
  else if (q.url) s = await once(q.url, async () => { const p = await bytesOf(q.url!, page); return p && inOrder(() => image(p.bytes, p.type)) })
  return !s ? 'failed' : isUnsafe(s, cfg.level) ? 'unsafe' : 'safe'
}

// ---- Paid parts inside YouTube videos. Only 4 characters of a hash are sent, never the video.
const ALL = ['sponsor', 'selfpromo', 'interaction', 'intro', 'outro', 'preview', 'filler', 'music_offtopic']
const segments = new Map<string, { from: number; to: number; category: string }[]>()
async function sponsor(id: string) {
  if (!/^[\w-]{11}$/.test(id) || !cfg.skip.length) return []
  if (!segments.has(id)) {
    const sum = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id)))
    const r = await fetch(`https://sponsor.ajay.app/api/skipSegments/${[...sum.slice(0, 2)].map((b) => b.toString(16).padStart(2, '0')).join('')}?categories=${encodeURIComponent(JSON.stringify(ALL))}`, { credentials: 'omit', signal: AbortSignal.timeout(8000) })
    const all: any[] = r.ok ? await r.json() : []
    segments.set(id, (all.find((v) => v.videoID === id)?.segments ?? []).filter((s: any) => s.actionType === 'skip' && (s.votes >= 0 || s.locked) && s.segment[1] > s.segment[0]).map((s: any) => ({ from: s.segment[0], to: s.segment[1], category: s.category })))
    if (segments.size > 200) segments.delete(segments.keys().next().value!)
  }
  return segments.get(id)!.filter((s) => cfg.skip.includes(s.category))
}

// ---- Translation to English with Google's public endpoint. No cookies or page address are sent.
const english = new Map<string, string>()
async function translate(texts: string[]) {
  const need = [...new Set(texts.filter((t) => t && !english.has(t)))]
  if (need.length) try {
    const r = await fetch('https://translate.googleapis.com/translate_a/t?client=gtx&sl=auto&tl=en&format=text', { method: 'POST', body: new URLSearchParams(need.map((t) => ['q', t])), credentials: 'omit', signal: AbortSignal.timeout(12_000) })
    const out = r.ok ? await r.json() as (string | [string, string])[] : []
    need.forEach((t, i) => { const v = Array.isArray(out[i]) ? out[i][0] : out[i]; if (typeof v === 'string') english.set(t, v) })
    while (english.size > 5000) english.delete(english.keys().next().value!)
    if (!r.ok) app.postMessage({ t: 'note', text: 'Translation answered ' + r.status })
  } catch (e) { app.postMessage({ t: 'note', text: 'Translation failed: ' + e }) } // the page keeps its own words
  return texts.map((t) => english.get(t) ?? '')
}

browser.runtime.onMessage.addListener((m: { ch: string; args: any[] }, from: any) => {
  if (m.ch === 'blur:check') return blurCheck(m.args[0], from.url ?? '')
  if (m.ch === 'sponsor:get') return sponsor(String(m.args[0])).catch(() => [])
  if (m.ch === 'translate:text') return translate(m.args[0])
  return undefined
})

// ---- What a download needs to be asked for again by the app: the same cookies and browser name.
const sent = new Map<string, { cookie: string; agent: string; referer: string }>()
browser.webRequest.onSendHeaders.addListener((d: any) => {
  if (d.incognito || d.tabId < 0) return
  const head = (n: string) => d.requestHeaders.find((h: any) => h.name.toLowerCase() === n)?.value ?? ''
  const v = { cookie: head('cookie'), agent: head('user-agent'), referer: head('referer') }
  for (const k of [d.url, new URL(d.url).hostname]) { sent.delete(k); if (k === d.url && !/^(main_frame|sub_frame|media|xmlhttprequest|other)$/.test(d.type)) continue; sent.set(k, v) }
  while (sent.size > 400) sent.delete(sent.keys().next().value!)
}, { urls: ['http://*/*', 'https://*/*'] }, ['requestHeaders'])

// ---- Counting what the ad blocker stopped, for the new tab page.
let stopped = 0
browser.webRequest.onErrorOccurred.addListener((d: any) => { if (d.type !== 'main_frame' && d.tabId >= 0 && /ABORT|BLOCKED|TRACKING/.test(d.error) && !/BINDING/.test(d.error)) stopped++ }, HTTP)
setInterval(() => { if (stopped) { app.postMessage({ t: 'stopped', n: stopped }); stopped = 0 } }, 3000)

// ---- The app.
const app = browser.runtime.connectNative('rapid')
let page: any = null
// New names on each start, so a page cannot mark its own pictures as checked.
const mark = 'r' + [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('')
async function setUp(c: Config) {
  cfg = c
  const old = page
  page = await browser.contentScripts.register({
    matches: ['http://*/*', 'https://*/*'], matchAboutBlank: true, allFrames: true, runAt: 'document_start',
    // Pictures are hidden by a style sheet that is there before the first one is drawn.
    css: c.blur ? [{ code: `:is(img, video, image):not([${mark}k]):not(#${mark}), [${mark}b]:not(#${mark}) { filter: blur(30px) grayscale(.4) !important; clip-path: inset(0) !important; }` }] : [],
    js: [{ code: `var rapidConfig = ${JSON.stringify({ mark, blur: c.blur, every: 1500, skip: c.skip.length > 0 })};` }, { file: 'page.js' }],
  })
  await old?.unregister()
}
app.onMessage.addListener(async (m: any) => {
  if (m.t === 'config') { await setUp(m.config); await lists; app.postMessage({ t: 'ready', sites: adult.size, engine }) }
  if (m.t === 'headers') { let h = ''; try { h = new URL(m.url).hostname } catch { /* not a web address */ } app.postMessage({ t: 'headers', id: m.id, ...(sent.get(m.url) ?? sent.get(h) ?? {}) }) }
  if (m.t === 'safe') app.postMessage({ t: 'safe', id: m.id, ok: await blurCheck({ kind: 'image', url: m.url }, '') === 'safe' })
  if (m.t === 'forget') { sent.clear(); held.clear(); heldSize = 0 }
})
