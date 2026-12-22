// The things Rapid does inside a website. Shared by the Windows app and, through android/ext, the Android app.
import { ipcRenderer, webFrame } from 'electron'

export interface Media { volume: number; muted: boolean; rate: number }

/** Keeps the volume, mute and speed last chosen by hand on this site, and uses them for the next audio or video. */
export function rememberMedia(saved: Media | null) {
  // YouTube stores its own volume, and its slider would disagree with ours; only speed is ours there.
  const ownVolume = /(^|\.)youtube\.com$/.test(location.hostname)
  let touched = -1e9, applying = false, timer = 0
  for (const e of ['pointerdown', 'pointermove', 'keydown', 'wheel']) addEventListener(e, (x) => { if (x.isTrusted && (e !== 'pointermove' || (x as PointerEvent).buttons)) touched = performance.now() }, { capture: true, passive: true })
  const done = new WeakMap<HTMLMediaElement, string>()
  const apply = (m: HTMLMediaElement) => {
    if (!saved || done.get(m) === m.currentSrc) return
    done.set(m, m.currentSrc)
    applying = true
    if (!ownVolume) {
      m.volume = saved.volume
      // Turn sound on only after the person has used the page, so feeds do not start talking by themselves.
      if (saved.muted) m.muted = true; else if (navigator.userActivation.hasBeenActive) m.muted = false
    }
    if (Number.isFinite(m.duration)) m.playbackRate = saved.rate // live streams keep normal speed
    setTimeout(() => { applying = false }, 50)
  }
  const changed = (e: Event) => {
    const m = e.target
    if (!(m instanceof HTMLMediaElement) || applying || performance.now() - touched > 1000) return
    saved = { volume: m.volume, muted: m.muted, rate: m.playbackRate }
    clearTimeout(timer)
    timer = window.setTimeout(() => ipcRenderer.send('media:save', saved), 300)
  }
  addEventListener('playing', (e) => { if (e.target instanceof HTMLMediaElement) apply(e.target) }, true)
  addEventListener('volumechange', changed, true)
  addEventListener('ratechange', changed, true)
}

/** window.print() from the site opens Rapid's print preview instead of going straight to Windows' dialog. */
export function printHook() {
  const ev = 'rapid-print-' + Math.random().toString(36).slice(2)
  document.addEventListener(ev, () => ipcRenderer.send('page:print'))
  webFrame.executeJavaScript(`(() => { const ev = ${JSON.stringify(ev)}; const print = function print() { document.dispatchEvent(new CustomEvent(ev)) }; Object.defineProperty(print, 'toString', { value: () => 'function print() { [native code] }' }); window.print = print })()`).catch(() => {})
}

/** Applies the site's ad-hiding rules before its scripts run, then asks for more as new classes and ids appear. */
export function hideAds(css: string, scripts: string[]) {
  if (css) webFrame.insertCSS(css, { cssOrigin: 'user' })
  // Each rule gets its own scope: several declare the same helper names.
  for (const s of scripts) webFrame.executeJavaScript(`(() => {${s}\n})()`).catch(() => {})
  ipcRenderer.on('page:css', (_e, more: string) => { webFrame.insertCSS(more, { cssOrigin: 'user' }) })
  const seen = new Set<string>()
  let classes: string[] = [], ids: string[] = [], hrefs: string[] = [], timer = 0
  const add = (kind: string, list: string[], v: string | null) => { if (v && seen.size < 20_000 && !seen.has(kind + v)) { seen.add(kind + v); list.push(v) } }
  const flush = () => { timer = 0; if (classes.length || ids.length || hrefs.length) ipcRenderer.send('page:cosmetics', { classes, ids, hrefs }); classes = []; ids = []; hrefs = [] }
  const scan = (el: Element) => {
    el.classList.forEach((c) => add('.', classes, c)); add('#', ids, el.id)
    if (el instanceof HTMLAnchorElement) add('@', hrefs, el.getAttribute('href'))
  }
  const queue = () => { if (!timer && (classes.length || ids.length || hrefs.length)) timer = window.setTimeout(flush, 120) }
  new MutationObserver((ms) => {
    for (const m of ms) {
      if (m.type === 'attributes') scan(m.target as Element)
      else m.addedNodes.forEach((n) => { if (n instanceof Element) { scan(n); n.querySelectorAll('[class],[id],a[href]').forEach(scan) } })
    }
    queue()
  }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'id'] })
}

/** A Download button on top of a video while the pointer is over it. */
export function downloadButton() {
  // Links that lead to one single video, on sites that show many in a list.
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
  // The player may still be growing when playback starts, so later moments count too.
  const here = (e: Event) => { if (e.target instanceof HTMLVideoElement && e.target.clientWidth >= 200) { ipcRenderer.send('video:here'); removeEventListener('timeupdate', here, true); removeEventListener('playing', here, true) } }
  addEventListener('playing', here, true); addEventListener('timeupdate', here, true)

  let host: HTMLElement | null = null, root: ShadowRoot, icon: HTMLButtonElement, pop: HTMLElement, current: HTMLVideoElement | null = null, hide = 0, open = false
  const make = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => { const e = document.createElement(tag); e.className = cls; e.textContent = text; return e }
  const build = () => {
    host = document.createElement('div'); root = host.attachShadow({ mode: 'closed' })
    host.style.cssText = 'all:initial;position:fixed;z-index:2147483647'
    const sheet = new CSSStyleSheet()
    sheet.replaceSync(`
      * { box-sizing: border-box; font: 13px/1.4 'Segoe UI Variable Text', 'Segoe UI', 'Nirmala UI', sans-serif }
      .icon { all: unset; box-sizing: border-box; display: grid; place-items: center; width: 30px; height: 30px; margin-left: auto; border-radius: 8px; background: #0b1216b8; color: #fff; cursor: pointer }
      .icon:hover, .icon.on { background: #0b7285 } .icon:focus-visible, .pop button:focus-visible { outline: 2px solid #5cc3d6; outline-offset: 1px }
      .pop { width: 236px; margin-top: 6px; padding: 6px; border-radius: 11px; background: #1b1f23; color: #e6eaed; box-shadow: 0 8px 26px #000a }
      .pop[hidden] { display: none }
      .name { padding: 5px 8px 6px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap }
      .list { max-height: 218px; overflow: auto }
      .pop button { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 7px; width: 100%; padding: 5px 8px; border-radius: 7px; cursor: pointer }
      .pop button:hover { background: #ffffff17 } .grow { flex: 1 } .dim { color: #a2adb6; font-size: 12px }
      .best { padding: 0 6px; border-radius: 5px; background: #5cc3d6; color: #06242b; font-size: 11px; font-weight: 600 }
      .line { height: 1px; margin: 4px 0; background: #ffffff1c } p { margin: 0; padding: 4px 8px 7px; color: #a2adb6 }
      .bar { height: 4px; margin: 4px 8px 8px; border-radius: 2px; background: #ffffff24; overflow: hidden } .bar i { display: block; height: 100%; width: 0; background: #5cc3d6; transition: width .3s }`)
    root.adoptedStyleSheets = [sheet]
    icon = make('button', 'icon'); icon.title = 'Download this video'; icon.setAttribute('aria-label', icon.title)
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    for (const [k, v] of Object.entries({ width: '17', height: '17', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.1', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) s.setAttribute(k, v)
    p.setAttribute('d', 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14'); s.append(p); icon.append(s)
    pop = make('div', 'pop'); pop.hidden = true
    // Only a real click counts, so a page cannot start downloads by itself.
    icon.addEventListener('click', (e) => { if (e.isTrusted) { if (open) shut(); else void show() } })
    for (const t of ['click', 'pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick', 'touchstart', 'touchend', 'wheel']) root.addEventListener(t, (e) => e.stopPropagation(), { passive: true })
    root.append(icon, pop)
  }
  const shut = () => { open = false; pop.hidden = true; icon.classList.remove('on') }
  const say = (title: string, text: string) => pop.replaceChildren(make('div', 'name', title), make('p', '', text))
  const megabytes = (n: number) => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n ? Math.max(1, Math.round(n / 1e6)) + ' MB' : ''

  async function show() {
    if (!current) return
    const url = linkFor(current), src = current.currentSrc, mine = {}
    asked = mine; open = true; pop.hidden = false; icon.classList.add('on')
    say('Download', 'Looking for qualities. The first time takes longer.')
    const r: Look = await ipcRenderer.invoke('video:look', url, src).catch(() => ({ error: 'This did not work. Try again.' }))
    if (asked !== mine || !open) return
    if (!r.info) {
      say('Download', r.error ?? '')
      if (r.signIn) pop.append(row('Choose in the toolbar panel', '', () => { ipcRenderer.send('video:choose', url); shut() }))
      if (r.file) pop.append(row('Save the video file', '', () => void take(url, -1, '', false, src)))
      return
    }
    const list = make('div', 'list')
    r.info.qualities.forEach((q, i) => list.append(row(q.height ? q.height + 'p' : 'Video', megabytes(q.size), () => void take(url, q.height, '', false, src), i === 0)))
    list.append(row('Sound only, MP3', '', () => void take(url, 0, 'mp3', false, src)))
    pop.replaceChildren(make('div', 'name', r.info.title), list)
    if (r.playlist) {
      const wait = make('p', '', 'Reading the playlist…'), top = r.info.qualities[0]?.height ?? 0
      pop.append(make('div', 'line'), wait)
      const n: { title: string; count: number } | null = await ipcRenderer.invoke('video:playlist', url).catch(() => null)
      if (asked !== mine || !open) return
      if (!n?.count) { wait.textContent = 'This playlist could not be read.'; return }
      wait.remove()
      pop.append(row(`Whole playlist, ${n.count} videos`, 'Best', () => void take(url, 0, '', true, src)))
      if (top > 720) pop.append(row(`Whole playlist, ${n.count} videos`, '720p', () => void take(url, 720, '', true, src)))
      pop.append(row('Whole playlist, sound only', 'MP3', () => void take(url, 0, 'mp3', true, src)))
    }
  }
  let asked: object | null = null
  function row(text: string, side: string, run: () => void, best = false) {
    const b = make('button'); b.append(make('span', 'grow', text)); if (best) b.append(make('span', 'best', 'Best')); if (side) b.append(make('span', 'dim', side))
    b.addEventListener('click', (e) => { if (e.isTrusted) run() })
    return b
  }
  async function take(url: string, height: number, audio: string, playlist: boolean, src: string) {
    const mine = {}
    asked = mine; say('Starting…', '')
    const id: number = await ipcRenderer.invoke('video:take', { url, height, audio, playlist, src }).catch(() => 0)
    if (!id) { say('Download', 'This did not start. Try again.'); return }
    const name = make('div', 'name', 'Downloading'), text = make('p'), bar = make('div', 'bar'), fill = document.createElement('i')
    bar.append(fill); pop.replaceChildren(name, bar, text, row('Show all downloads', '', () => { ipcRenderer.send('video:downloads'); shut() }))
    while (asked === mine) {
      const d: { state: string; percent: number; text: string } | null = await ipcRenderer.invoke('video:progress', id, playlist).catch(() => null)
      if (!d || asked !== mine) return
      name.textContent = d.state === 'done' ? 'Saved' : d.state === 'paused' ? 'Paused' : d.state === 'cancelled' ? 'Cancelled' : 'Downloading'
      fill.style.width = d.percent + '%'; text.textContent = d.text
      if (d.state === 'done' || d.state === 'cancelled') { setTimeout(() => { if (asked === mine) shut() }, 4000); return }
      await new Promise((r2) => setTimeout(r2, 700))
    }
  }

  const away = () => { if (!open) { host?.remove(); current = null } }
  let last = 0
  addEventListener('pointerdown', (e) => { if (open && e.target !== host) { shut(); hide = window.setTimeout(away, 1500) } }, true)
  addEventListener('pointermove', (e) => {
    if (e.target === host || open) { clearTimeout(hide); hide = window.setTimeout(away, 3000); return }
    if (performance.now() - last < 120) return
    last = performance.now()
    let v: HTMLVideoElement | null = null, r: DOMRect | null = null
    for (const x of document.querySelectorAll('video')) {
      const b = x.getBoundingClientRect()
      if (b.width >= 200 && b.height >= 110 && e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom && x.readyState > 0) { v = x; r = b; break }
    }
    // A blurred video is not offered.
    if (!v || !r || getComputedStyle(v).filter.includes('blur')) { if (current) away(); return }
    if (!host) build()
    current = v
    const parent = document.fullscreenElement ?? document.documentElement
    if (host!.parentNode !== parent) parent.append(host!)
    host!.style.top = Math.max(8, r.top + 10) + 'px'; host!.style.right = Math.max(8, document.documentElement.clientWidth - r.right + 12) + 'px'
    clearTimeout(hide); hide = window.setTimeout(away, 3000)
  }, { capture: true, passive: true })
}
interface Look { info?: { title: string; qualities: { height: number; size: number }[] }; error?: string; signIn?: boolean; file?: boolean; playlist?: boolean }

/** Double-click or double-tap the left or right side of a YouTube video to move 10 seconds. The middle still opens full screen. */
export function doubleTapSeek() {
  const act = (target: EventTarget | null, x: number) => {
    const player = target instanceof Element ? target.closest('.html5-video-player') : null
    const v = player?.querySelector<HTMLVideoElement>('video.html5-main-video')
    if (!v || !Number.isFinite(v.duration) || (target as Element).closest('.ytp-chrome-bottom,.ytp-chrome-top,.ytp-settings-menu,a,button')) return false
    const r = player!.getBoundingClientRect(), at = (x - r.left) / r.width
    if (at > 0.35 && at < 0.65) return false
    const step = at < 0.5 ? -10 : 10
    v.currentTime = Math.max(0, Math.min(v.duration - 0.1, v.currentTime + step))
    const tip = document.createElement('div')
    tip.textContent = step < 0 ? '−10 s' : '+10 s'
    tip.style.cssText = `position:absolute;z-index:99;top:45%;${step < 0 ? 'left' : 'right'}:15%;padding:9px 15px;border-radius:9px;background:#000b;color:#fff;font:600 16px Segoe UI,sans-serif;pointer-events:none`
    player!.append(tip); setTimeout(() => tip.remove(), 600)
    return true
  }
  const stop = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation() }
  let lastTap = 0, lastX = 0, handled = 0
  addEventListener('dblclick', (e) => { if (e.isTrusted && (performance.now() - handled < 500 || act(e.target, e.clientX))) stop(e) }, true)
  addEventListener('touchend', (e) => {
    const p = e.changedTouches[0]
    if (!e.isTrusted || !p || e.touches.length) return
    const now = performance.now(), again = now - lastTap < 320 && Math.abs(p.clientX - lastX) < 80
    lastTap = now; lastX = p.clientX
    if (again && act(e.target, p.clientX)) { handled = now; stop(e) }
  }, { capture: true, passive: false })
}

const PART: Record<string, string> = { sponsor: 'sponsor', selfpromo: 'self-promotion', interaction: 'subscribe reminder', intro: 'intro', outro: 'end screen', preview: 'preview', filler: 'filler', music_offtopic: 'part without music' }
/** Jumps over paid and promotional parts inside YouTube videos. */
export function skipSponsors() {
  type Seg = { from: number; to: number; category: string }
  let id = '', segs: Seg[] = []
  const undone = new Set<Seg>()
  const videoId = () => new URLSearchParams(location.search).get('v') ?? /^\/(?:embed|shorts|live)\/([\w-]{11})/.exec(location.pathname)?.[1] ?? ''
  document.addEventListener('timeupdate', (e) => {
    const v = e.target
    if (!(v instanceof HTMLVideoElement) || !v.classList.contains('html5-main-video')) return
    const now = videoId()
    if (now !== id) { id = now; segs = []; undone.clear(); if (id) void ipcRenderer.invoke('sponsor:get', id).then((s: Seg[]) => { if (videoId() === now) segs = s }).catch(() => {}) }
    if (v.seeking || document.querySelector('.ad-showing')) return
    const s = segs.find((x) => !undone.has(x) && v.currentTime >= x.from && v.currentTime < x.to - 0.4)
    if (!s) return
    const back = v.currentTime
    v.currentTime = Math.min(s.to, v.duration || s.to)
    notice(`Skipped ${PART[s.category] ?? 'promotion'}`, () => { undone.add(s); v.currentTime = back })
  }, true)
  function notice(text: string, undo: () => void) {
    const host = document.createElement('div'), root = host.attachShadow({ mode: 'closed' })
    host.style.cssText = 'position:fixed;z-index:2147483647;left:20px;bottom:20px'
    const box = document.createElement('div'), b = document.createElement('button')
    box.style.cssText = 'display:flex;gap:12px;align-items:center;padding:9px 14px;border-radius:9px;background:#1c2329;color:#fff;font:14px Segoe UI,sans-serif'
    b.style.cssText = 'border:0;background:none;color:#5cc3d6;font:inherit;cursor:pointer'
    b.textContent = 'Undo'; b.onclick = () => { undo(); host.remove() }
    box.append(text, b); root.append(box); (document.fullscreenElement ?? document.body).append(host)
    setTimeout(() => host.remove(), 5000)
  }
}

/** Finds the page language, and swaps text for English when the person asks. */
export function translator() {
  const SCRIPTS: [string, RegExp][] = [['bn', /[\u0980-\u09ff]/g], ['hi', /[\u0900-\u097f]/g], ['ar', /[\u0600-\u06ff]/g], ['ja', /[\u3040-\u30ff]/g], ['ko', /[\uac00-\ud7af]/g], ['zh', /[\u4e00-\u9fff]/g], ['ru', /[\u0400-\u04ff]/g], ['th', /[\u0e00-\u0e7f]/g], ['ta', /[\u0b80-\u0bff]/g], ['el', /[\u0370-\u03ff]/g], ['he', /[\u0590-\u05ff]/g]]
  addEventListener('DOMContentLoaded', () => setTimeout(() => {
    const text = (document.body?.innerText ?? '').slice(0, 4000), letters = text.match(/\p{L}/gu)?.length ?? 0
    if (letters < 60) return
    // What is written on the page is more reliable than the language it claims.
    const seen = SCRIPTS.find(([, re]) => (text.match(re)?.length ?? 0) > letters * 0.3)?.[0]
    const said = document.documentElement.lang.slice(0, 3).toLowerCase().split(/[-_]/)[0]
    const lang = seen ?? (SCRIPTS.some(([l]) => l === said) ? '' : said)
    if (lang && lang !== 'en') ipcRenderer.send('page:lang', lang)
  }, 700))

  const original = new Map<Text, [string, string]>()
  let on = false, timer = 0, running = false
  const SKIP = 'script,style,noscript,code,pre,textarea,input,select,[contenteditable=""],[contenteditable=true],[translate=no],.notranslate'
  const wanted = () => {
    const out: Text[] = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null)
      if (original.get(n)?.[1] !== n.data && /\p{L}{2}/u.test(n.data) && !n.parentElement?.closest(SKIP)) out.push(n)
    return out
  }
  async function run() {
    if (running || !on) return
    running = true
    try {
      const nodes = wanted()
      // Text on screen first
      const place = new Map(nodes.map((n) => { const y = n.parentElement?.getBoundingClientRect().top ?? 1e9; return [n, y < 0 ? 1e6 - y : y] }))
      nodes.sort((a, b) => place.get(a)! - place.get(b)!)
      const batches: Text[][] = []
      let size = 1e9
      for (const n of nodes) { if (size + n.data.length > 1800 || batches[batches.length - 1].length >= 60) { batches.push([]); size = 0 } batches[batches.length - 1].push(n); size += n.data.length }
      const worker = async () => {
        for (let b = batches.shift(); b && on; b = batches.shift()) {
          const before = b.map((n) => n.data), out: string[] | null = await ipcRenderer.invoke('translate:text', before.map((s) => s.trim().slice(0, 900)))
          b.forEach((n, i) => {
            if (!out?.[i] || !on || n.data !== before[i]) return
            const [, a, z] = /^(\s*)[\s\S]*?(\s*)$/.exec(before[i])!, next = a + out[i] + z
            original.set(n, [before[i], next]); n.data = next
          })
        }
      }
      await Promise.all([worker(), worker(), worker()])
    } finally { running = false }
  }
  const later = () => { if (on) { clearTimeout(timer); timer = window.setTimeout(() => void run(), 600) } }
  const watch = new MutationObserver((ms) => { if (ms.some((m) => m.type === 'childList' || original.get(m.target as Text)?.[1] !== (m.target as Text).data)) later() })
  ipcRenderer.on('page:translate', (_e, yes: boolean) => {
    on = yes
    if (yes) { watch.observe(document.body, { childList: true, characterData: true, subtree: true }); void run() }
    else { watch.disconnect(); original.forEach(([was, now], n) => { if (n.data === now) n.data = was }); original.clear() }
  })
}

/** Sends the title and visible words to be scored on this PC, so unknown adult sites are caught. */
export function reportText() {
  let last = ''
  const send = () => {
    const meta = [...document.querySelectorAll('meta[name=description],meta[name=keywords]')].map((m) => m.getAttribute('content')).join(' ')
    const text = (meta + ' ' + (document.body?.innerText ?? '')).slice(0, 8000)
    if (text === last) return
    last = text
    ipcRenderer.send('page:text', document.title.slice(0, 300), text)
  }
  addEventListener('DOMContentLoaded', () => { send(); setTimeout(send, 2500) })
}

/** `mark` lets the caller hide pictures with its own style sheet before this runs; `every` is the time between two looks at a video. */
export function smartBlur(mark = '', every = 900) {
  // Random names, so a page cannot mark its own pictures as checked.
  const rnd = mark || 'r' + Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('')
  const OK = rnd + 'k', BAD = rnd + 'b'
  if (!mark) webFrame.insertCSS(`img:not([${OK}]), video:not([${OK}]), image:not([${OK}]), [${BAD}] { filter: blur(30px) grayscale(.4) !important; clip-path: inset(0) !important; }`, { cssOrigin: 'user' })

  type Pic = HTMLImageElement | SVGImageElement
  const isPic = (el: unknown): el is Pic => el instanceof HTMLImageElement || el instanceof SVGImageElement
  const srcOf = (el: Pic) => {
    if (el instanceof HTMLImageElement) return el.currentSrc || el.src
    try { return el.href.baseVal ? new URL(el.href.baseVal, document.baseURI).href : '' } catch { return '' }
  }
  const verdicts = new Map<string, Promise<string>>()
  const revealed = new Set<string>()
  const checked = new WeakMap<Element, string>()
  const show = (el: Element) => el.setAttribute(OK, '')
  const hide = (el: Element) => el.removeAttribute(OK)

  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 224
  const g = canvas.getContext('2d', { willReadFrequently: true })!
  /** A small copy of the picture, or null when the browser does not let us read it. */
  async function snapshot(el: CanvasImageSource): Promise<Uint8Array | null> {
    const c = canvas.cloneNode() as HTMLCanvasElement
    const ctx = c.getContext('2d') ?? g
    try {
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 224, 224); ctx.drawImage(el, 0, 0, 224, 224)
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.9))
      return blob && new Uint8Array(await blob.arrayBuffer())
    } catch { return null }
  }
  const ask = (req: object) => ipcRenderer.invoke('blur:check', req).catch(() => 'failed') as Promise<string>

  function checkUrl(url: string, el?: Pic) {
    let p = verdicts.get(url)
    if (!p) {
      p = (async () => {
        if (/^https?:/.test(url)) {
          const v = await ask({ kind: 'image', url })
          if (v !== 'failed') return v
        }
        const bytes = el instanceof HTMLImageElement ? await snapshot(el) : null
        return bytes ? ask({ kind: 'image', bytes }) : 'failed'
      })()
      verdicts.set(url, p)
      void p.then((v) => { if (v === 'failed') setTimeout(() => verdicts.delete(url), 5000) })
    }
    return p
  }

  async function picture(el: Pic) {
    const url = srcOf(el)
    if (!url) { hide(el); return }
    if (checked.get(el) === url && el.hasAttribute(OK)) return
    if (el instanceof HTMLImageElement) {
      if (!el.complete || !el.naturalWidth) { hide(el); return }
      // Icons, tracking pixels and vector logos cannot carry a recognisable photo.
      if ((el.naturalWidth <= 40 && el.naturalHeight <= 40) || /^data:image\/svg|\.svg(\?|$)/i.test(url)) { checked.set(el, url); show(el); return }
    }
    if (revealed.has(url)) { show(el); return }
    if (checked.get(el) !== url) hide(el)
    checked.set(el, url)
    const v = await checkUrl(url, el)
    if (srcOf(el) === url && v === 'safe') show(el)
  }

  // Videos are sampled about once a second while they play.
  const videos = new WeakSet<HTMLVideoElement>()
  function video(el: HTMLVideoElement) {
    if (videos.has(el)) return
    videos.add(el)
    let busy = false, bad = 0, locked = false, last = -1e9, remote = '', free = false
    const reset = () => { bad = 0; locked = false; last = -1e9; free = false; hide(el) }
    const sample = async () => {
      if (free) { show(el); return }
      if (busy || locked || el.readyState < 2 || !el.videoWidth || performance.now() - last < every) return
      busy = true; last = performance.now()
      const src = el.currentSrc
      try {
        const bytes = await snapshot(el)
        let v: string
        if (bytes) v = await ask({ kind: 'image', bytes })
        else if (remote === src) v = 'safe'
        else { v = /^https?:/.test(src) ? await ask({ kind: 'video', url: src }) : 'failed'; if (v === 'safe') remote = src }
        if (el.currentSrc !== src || free) return
        if (v === 'safe') { bad = 0; show(el) } else { hide(el); if (v === 'unsafe' && ++bad >= 2) locked = true }
      } finally { busy = false }
    }
    for (const e of ['loadeddata', 'playing', 'timeupdate', 'seeked']) el.addEventListener(e, () => void sample())
    el.addEventListener('emptied', reset)
    el.addEventListener(rnd, () => { free = true; show(el) })
    void sample()
  }

  // CSS background pictures.
  const seenBg = new WeakMap<Element, string>()
  async function background(el: HTMLElement) {
    const url = /url\("(https?:[^"]+|data:image\/(?!svg)[^"]+)"\)/.exec(getComputedStyle(el).backgroundImage)?.[1] ?? ''
    if ((seenBg.get(el) ?? '') === url) return
    if (!url || /\.svg(\?|$)/i.test(url) || el.offsetWidth < 64 || el.offsetHeight < 64 || revealed.has(url)) { seenBg.delete(el); el.removeAttribute(BAD); return }
    seenBg.set(el, url)
    el.setAttribute(BAD, '')
    let v = 'failed'
    if (url.startsWith('data:')) { const i = new Image(); i.src = url; try { await i.decode(); v = await checkUrl(url, i) } catch { /* unreadable */ } } else v = await checkUrl(url)
    if (seenBg.get(el) === url && v === 'safe') el.removeAttribute(BAD)
  }

  const bgQueue = new Set<HTMLElement>()
  let bgBusy = false
  const drain = (deadline: IdleDeadline) => {
    let n = 0
    for (const el of bgQueue) {
      bgQueue.delete(el)
      if (el.isConnected) void background(el)
      if (++n >= 40 && deadline.timeRemaining() < 2) break
    }
    if (bgQueue.size) requestIdleCallback(drain, { timeout: 300 }); else bgBusy = false
  }
  const queueBg = (el: Element) => {
    if (!(el instanceof HTMLElement)) return
    bgQueue.add(el)
    if (!bgBusy) { bgBusy = true; requestIdleCallback(drain, { timeout: 200 }) }
  }

  const roots = new WeakSet<Node>()
  const visit = (el: Element) => {
    if (isPic(el)) void picture(el)
    else if (el instanceof HTMLVideoElement) video(el)
    else queueBg(el)
    if (el.shadowRoot) watch(el.shadowRoot)
  }
  const visitAll = (n: Node) => { if (n instanceof Element) { visit(n); n.querySelectorAll('*').forEach(visit) } }
  function watch(root: Document | ShadowRoot) {
    if (roots.has(root)) return
    roots.add(root)
    root.addEventListener('load', (e) => { if (isPic(e.target)) void picture(e.target) }, true)
    new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'childList') m.addedNodes.forEach(visitAll)
        else if (m.target instanceof Element) visit(m.target)
      }
    }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'href', 'style', 'class'] })
    root.querySelectorAll('*').forEach(visit)
  }
  watch(document)
  // Shadow roots can be attached after their host was seen.
  const sweep = () => { if (document.visibilityState === 'visible') document.querySelectorAll('*').forEach((el) => { if (el.shadowRoot) watch(el.shadowRoot) }) }
  addEventListener('DOMContentLoaded', sweep); setInterval(sweep, 2000)

  ipcRenderer.on('blur:reveal', (_e, src: string) => {
    revealed.add(src)
    const each = (r: Document | ShadowRoot) => r.querySelectorAll('*').forEach((el) => {
      if (isPic(el) && srcOf(el) === src) show(el)
      if (el instanceof HTMLVideoElement && el.currentSrc === src) el.dispatchEvent(new Event(rnd))
      if (el.shadowRoot) each(el.shadowRoot)
    })
    each(document)
  })
}

/**
 * Pop-ups a site opens by itself (newsletter, sign-up, "allow notifications", offers) are hidden before they are drawn,
 * and the site's own close button is pressed behind the scenes so the page carries on as if you had closed it.
 * Only boxes that can be closed are touched, and nothing that opens within a moment of your own click or key press.
 */
export function quietPopups() {
  const HIDE = 'data-q' + Math.random().toString(36).slice(2, 8)
  webFrame.insertCSS(`[${HIDE}] { display: none !important }`, { cssOrigin: 'user' })
  let touched = -1e9
  for (const ev of ['pointerdown', 'keydown', 'touchstart']) addEventListener(ev, (e) => { if (e.isTrusted) touched = performance.now() }, { capture: true, passive: true })
  const CLOSE = /\b(close|dismiss|no,? thanks?|not now|maybe later|later|skip|cancel|continue without|reject)\b|^[×✕✖╳xX✗]$/i
  const KEEP = /captcha|turnstile|challenge|recaptcha|hcaptcha|cf-chl|consent-required|age-?gate|paywall-login/i
  const handled = new WeakSet<Element>()

  const closer = (box: Element) => {
    const all = box.querySelectorAll<HTMLElement>('button, a, [role=button], [aria-label], [title], span, div, i, svg')
    for (const el of all) {
      if (el.children.length > 3) continue
      const label = [el.getAttribute('aria-label'), el.getAttribute('title'), el.getAttribute('data-dismiss') && 'close', (el.textContent ?? '').trim().slice(0, 30)].filter(Boolean).join(' ')
      const cls = typeof el.className === 'string' ? el.className : el.getAttribute('class') ?? ''
      if (CLOSE.test(label.trim()) || /(^|[-_\s])(close|dismiss)([-_\s]|$)/i.test(cls)) return el
    }
    return null
  }
  const big = (r: DOMRect) => r.width * r.height >= innerWidth * innerHeight * 0.9
  const check = (el: Element) => {
    if (!(el instanceof HTMLElement) || handled.has(el) || el === document.body || el === document.documentElement) return
    if (performance.now() - touched < 1500 || document.fullscreenElement) return
    const cs = getComputedStyle(el)
    const modal = el instanceof HTMLDialogElement ? el.open : cs.position === 'fixed' && cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity) > 0.05
    if (!modal) return
    const r = el.getBoundingClientRect()
    // A box of some size near the middle, or a dimmed layer over the whole page.
    // A modal dialog element sits above everything whatever its size; other boxes must be big enough to be in the way.
    const top = el instanceof HTMLDialogElement && el.matches(':modal')
    if ((!top && (r.width < 200 || r.height < 120)) || r.bottom < 0 || r.top > innerHeight) return
    const middle = Math.abs(r.left + r.width / 2 - innerWidth / 2) < innerWidth * 0.3 && Math.abs(r.top + r.height / 2 - innerHeight / 2) < innerHeight * 0.35
    if (!top && !middle && !big(r)) return
    if (KEEP.test(el.id + ' ' + (typeof el.className === 'string' ? el.className : '')) || el.querySelector('iframe[src*="captcha"], iframe[src*="challenges.cloudflare"], video, input[type=password], input[type=file], [contenteditable=""], [contenteditable=true], textarea')) return
    if ((el.innerText ?? '').length > 3000) return
    const btn = closer(el)
    if (!btn) return
    handled.add(el)
    const lock = [document.documentElement.style.overflow, document.body?.style.overflow]
    el.setAttribute(HIDE, '')
    // A dimmed layer the site put behind the box goes too.
    for (const s of document.body?.children ?? []) {
      if (s === el || s.contains(el) || !(s instanceof HTMLElement)) continue
      const c = getComputedStyle(s)
      if (c.position === 'fixed' && big(s.getBoundingClientRect()) && (s.innerText ?? '').trim().length < 20 && !s.querySelector('video, canvas')) s.setAttribute(HIDE, '')
    }
    setTimeout(() => {
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }))
      // If the site locked scrolling for its pop-up and did not unlock it, scrolling comes back.
      setTimeout(() => {
        for (const [n, before] of [[document.documentElement, lock[0]], [document.body, lock[1]]] as const) {
          if (n && getComputedStyle(n).overflowY === 'hidden' && !document.querySelector(`dialog[open]:not([${HIDE}])`)) n.style.setProperty('overflow', before && before !== 'hidden' ? before : 'auto', 'important')
        }
      }, 250)
    }, 30)
  }
  const queue = new Set<Element>()
  let pending = false
  const flush = () => { pending = false; const list = [...queue]; queue.clear(); for (const el of list) if (el.isConnected) check(el) }
  const add = (el: Element) => {
    queue.add(el)
    // Wrappers often hold the real box one or two levels down.
    for (const c of el.children) { queue.add(c); for (const g of c.children) queue.add(g) }
    if (!pending) { pending = true; queueMicrotask(flush) }
  }
  const watch = () => new MutationObserver((ms) => {
    for (const m of ms) {
      if (m.type === 'childList') m.addedNodes.forEach((n) => { if (n instanceof Element) add(n) })
      else if (m.target instanceof Element && !queue.has(m.target)) { queue.add(m.target); if (!pending) { pending = true; queueMicrotask(flush) } }
    }
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'class', 'open', 'hidden'] })
  if (document.documentElement) watch(); else addEventListener('DOMContentLoaded', watch, { once: true })
}

/** Web apps that handle copy, selection and right-click themselves; they are left as they are. */
const OWN_COPY = /(^|\.)(docs\.google\.com|drive\.google\.com|mail\.google\.com|sheets\.google\.com|slides\.google\.com|figma\.com|notion\.so|notion\.site|office\.com|office365\.com|live\.com|sharepoint\.com|onedrive\.live\.com|discord\.com|slack\.com|canva\.com|github\.dev|vscode\.dev|codepen\.io|codesandbox\.io|replit\.com|stackblitz\.com|photopea\.com|excalidraw\.com|miro\.com|trello\.com|web\.whatsapp\.com|messenger\.com|airtable\.com|overleaf\.com|colab\.research\.google\.com)$/

/**
 * Text on any site can be selected, copied and right-clicked, even where the site tries to stop it.
 * The page's own copy, selection and right-click blockers never see those events on ordinary text; typing fields are left alone.
 */
export function allowCopy() {
  if (OWN_COPY.test(location.hostname) || /\/maps(\/|$)/.test(location.pathname)) return
  webFrame.insertCSS(`html, body, body *:not(input):not(textarea):not(select):not(button):not([role=button]):not([draggable=true]) { -webkit-user-select: text !important; user-select: text !important } ::selection { background: #3390ff66 !important }`, { cssOrigin: 'user' })
  const editable = (t: EventTarget | null) => t instanceof Element && !!t.closest('input, textarea, select, [contenteditable=""], [contenteditable=true], [contenteditable=plaintext-only]')
  const shield = (e: Event) => { if (!editable(e.target)) e.stopImmediatePropagation() }
  // Registered before any page script, on window in the capture phase, so they run first and the page's handlers are skipped.
  for (const ev of ['copy', 'cut', 'selectstart', 'contextmenu']) addEventListener(ev, shield, { capture: true })
  addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && /^[ca]$/i.test(e.key) && !editable(e.target)) e.stopImmediatePropagation() }, { capture: true })
  // Old-style blockers: document.oncopy = () => false and the like, set on the page itself.
  webFrame.executeJavaScript(`(() => { for (const o of [document, document.documentElement]) for (const k of ['oncopy', 'oncut', 'onselectstart', 'oncontextmenu']) { try { Object.defineProperty(o, k, { configurable: true, get: () => null, set: () => {} }) } catch {} } })()`).catch(() => {})
}
