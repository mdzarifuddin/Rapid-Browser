// Runs in an isolated world before any page script. Websites cannot see or call anything here.
import { contextBridge, ipcRenderer } from 'electron'
import { signIn } from './signin'
import { allowCopy, doubleTapSeek, downloadButton, hideAds, printHook, quietPopups, rememberMedia, reportText, skipSponsors, smartBlur, translator, type Media } from './parts'

if (location.protocol === 'chrome-extension:') { /* extension pages manage themselves */ }
else if (location.protocol !== 'rapid:') websitePage()
else if (window === window.top) internalPage()

function internalPage() {
  if (location.hostname === 'classifier') {
    contextBridge.exposeInMainWorld('classifier', {
      ready: () => ipcRenderer.send('classifier:ready'),
      onJob: (cb: (id: number, job: unknown) => void) => { ipcRenderer.on('classifier:job', (_e, id, job) => cb(id, job)) },
      result: (id: number, s: unknown) => ipcRenderer.send('classifier:result', id, s),
    })
    return
  }
  contextBridge.exposeInMainWorld('rapid', {
    call: (name: string, ...args: unknown[]) => ipcRenderer.invoke('rapid', name, ...args),
    on: (cb: (event: string, ...args: unknown[]) => void) => {
      const f = (_e: unknown, event: string, ...args: unknown[]) => cb(event, ...args)
      ipcRenderer.on('ui:event', f)
      return () => { ipcRenderer.removeListener('ui:event', f) }
    },
  })
}

function websitePage() {
  let cfg = { blur: true, shield: true, popups: true, css: '', scripts: [] as string[], media: null as Media | null }
  try { cfg = ipcRenderer.sendSync('page:config') ?? cfg } catch { /* keep the strict defaults */ }

  addEventListener('input', () => ipcRenderer.send('page:dirty'), { capture: true, once: true })
  printHook()
  allowCopy()
  // A link is pressed a moment before it is released: that moment is used to connect to its site.
  addEventListener('pointerdown', (e) => {
    const a = e.button === 0 || e.button === 1 ? (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null : null
    if (a && /^https?:/.test(a.href) && a.origin !== location.origin) ipcRenderer.send('page:warm', a.href)
  }, { capture: true, passive: true })
  if (cfg.shield) hideAds(cfg.css, cfg.scripts)
  if (window === window.top) reportText()
  if (window === window.top && cfg.popups) quietPopups()
  if (window === window.top) { translator(); signIn() }
  rememberMedia(cfg.media)
  if (cfg.blur) smartBlur()
  downloadButton()
  if (/(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname)) { doubleTapSeek(); if (cfg.shield) skipSponsors() }
}
