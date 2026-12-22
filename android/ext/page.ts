// Runs in every page and frame, before the page's own scripts, in a world the page cannot reach.
import { ipcRenderer, openPort } from './electron'
import { rememberMedia, skipSponsors, smartBlur, translator } from '../../src/preload/parts'
import { signIn } from '../../src/preload/signin'
import { PAGE_BLOCK_SCORE, scorePage } from '../../src/shared/family'

export interface PageConfig { mark: string; blur: boolean; every: number; skip: boolean }
declare const rapidConfig: PageConfig
declare const exportFunction: (f: unknown, to: object, o: object) => unknown

const top = window === window.top, youtube = /(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname)
if (/^(https?|about|blob|data):$/.test(location.protocol) && document.documentElement) {
  openPort()
  // A page kept in memory loses its line to the app when it is left.
  addEventListener('pageshow', (e) => { if (e.persisted) { openPort(); ipcRenderer.send('page:back') } })
  if (rapidConfig.blur) smartBlur(rapidConfig.mark, rapidConfig.every)
  if (top) { words(); siteIcon(); translator(); signIn() }
  void ipcRenderer.invoke('media:get').then((m) => rememberMedia(m ?? null), () => rememberMedia(null))
  if (youtube && rapidConfig.skip) skipSponsors()
  keepPlaying()
  grabIcon()
}

/** Blocks a page by the words on it, for adult sites that no list knows yet. */
function words() {
  let last = ''
  const look = () => {
    const meta = [...document.querySelectorAll('meta[name=description],meta[name=keywords]')].map((m) => m.getAttribute('content')).join(' ')
    const text = (meta + ' ' + (document.body?.innerText ?? '')).slice(0, 8000)
    if (text === last) return
    last = text
    if (scorePage(document.title.slice(0, 300), text) >= PAGE_BLOCK_SCORE) { document.documentElement.style.display = 'none'; ipcRenderer.send('page:adult', location.href) }
  }
  addEventListener('DOMContentLoaded', () => { look(); setTimeout(look, 2500) })
}

/** The site's own icon, for the tab list and recent sites. */
function siteIcon() {
  addEventListener('DOMContentLoaded', () => {
    const l = [...document.querySelectorAll<HTMLLinkElement>('link[rel~=icon],link[rel=apple-touch-icon]')].filter((x) => /^https?:/.test(x.href) && !/svg/.test(x.type + x.href))
    const big = (x: HTMLLinkElement) => { const n = Number(/(\d+)x/.exec(x.getAttribute('sizes') ?? '')?.[1] ?? (x.rel === 'apple-touch-icon' ? 180 : 16)); return n > 200 ? 100 : n }
    ipcRenderer.send('page:icon', l.sort((a, b) => big(b) - big(a))[0]?.href ?? new URL('/favicon.ico', location.href).href)
  })
}

/** Sound goes on when the app is in the background: the page is not told that it was hidden. */
function keepPlaying() {
  if (!/(^|\.)(youtube(-nocookie)?|facebook|instagram|dailymotion|vimeo|soundcloud|twitch|tiktok)\.(com|tv)$/.test(location.hostname)) return
  const doc = (document as any).wrappedJSObject
  if (!doc) return
  Object.defineProperty(doc, 'hidden', { get: exportFunction(() => false, window, {}) as () => boolean, configurable: true })
  Object.defineProperty(doc, 'visibilityState', { get: exportFunction(() => 'visible', window, {}) as () => string, configurable: true })
  for (const target of [window, document]) target.addEventListener('visibilitychange', (e) => { e.stopImmediatePropagation() }, true)
}

/** A small download icon on a playing video. The choices open in the app, so a page cannot press them. */
function grabIcon() {
  const ONE = /(\/watch\/?\?v=|[?&]v=[\w-]{6}|\/videos?\/\d|\/reels?\/[\w-]{5}|\/shorts\/|\/status\/\d|\/p\/[\w-]{5}|\/tv\/|youtu\.be\/|\/share\/[vr]\/)/
  const linkFor = (v: HTMLVideoElement) => {
    if (ONE.test(location.href) && v.getBoundingClientRect().width > innerWidth * 0.35) return location.href
    let el: Element | null = v
    for (let i = 0; el && i < 18; i++, el = el.parentElement) {
      if (el instanceof HTMLAnchorElement && ONE.test(el.href)) return el.href
      const found = [...el.querySelectorAll<HTMLAnchorElement>('a[href]')].find((a) => ONE.test(a.href))
      if (found) return found.href
      if (el.querySelectorAll('video').length > 1) break
    }
    return location.href
  }
  let host: HTMLElement | null = null, current: HTMLVideoElement | null = null, hide = 0
  const build = () => {
    host = document.createElement('div')
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647'
    const b = document.createElement('button'), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    b.style.cssText = 'all:unset;box-sizing:border-box;display:grid;place-items:center;width:40px;height:40px;border-radius:12px;background:#0b1216c4;color:#fff'
    b.setAttribute('aria-label', 'Download this video')
    for (const [k, v] of Object.entries({ width: '20', height: '20', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.1', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(k, v)
    p.setAttribute('d', 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14'); svg.append(p); b.append(svg)
    const root = host.attachShadow({ mode: 'closed' }); root.append(b)
    b.addEventListener('click', (e) => { if (e.isTrusted && current) { ipcRenderer.send('video:choose', linkFor(current), current.currentSrc); away() } })
    for (const t of ['click', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'mousedown', 'mouseup']) root.addEventListener(t, (e) => e.stopPropagation(), { passive: true })
  }
  const away = () => { host?.remove(); current = null }
  const show = (v: HTMLVideoElement) => {
    const r = v.getBoundingClientRect()
    if (r.width < 180 || r.height < 100 || r.bottom < 60 || r.top > innerHeight - 60 || getComputedStyle(v).filter.includes('blur')) return
    if (!host) build()
    current = v
    const parent = document.fullscreenElement ?? document.documentElement
    if (host!.parentNode !== parent) parent.append(host!)
    // Below the player's own buttons, which sit in the top corners.
    host!.style.top = Math.max(8, r.top + Math.min(56, r.height * 0.28)) + 'px'
    host!.style.right = Math.max(8, document.documentElement.clientWidth - r.right + 10) + 'px'
    clearTimeout(hide); hide = window.setTimeout(away, 3500)
  }
  let told = ''
  const here = (e: Event) => {
    const v = e.target
    if (!(v instanceof HTMLVideoElement) || v.clientWidth < 180) return
    if (told !== location.href) { told = location.href; ipcRenderer.send('video:here'); show(v) }
  }
  addEventListener('playing', here, true); addEventListener('timeupdate', here, true)
  addEventListener('pointerup', (e) => {
    if (e.target === host) return
    for (const v of document.querySelectorAll('video')) {
      const r = v.getBoundingClientRect()
      if (v.readyState > 0 && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) { show(v); return }
    }
    away()
  }, { capture: true, passive: true })
  addEventListener('scroll', () => { if (current) away() }, { capture: true, passive: true })
}
