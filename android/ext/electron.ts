// Stands in for Electron, so the page code of the Windows app runs unchanged inside the Android engine.
declare const browser: any
type Listener = (e: unknown, ...args: any[]) => void
const listeners = new Map<string, Set<Listener>>()
const tell = (ch: string, args: unknown[]) => listeners.get(ch)?.forEach((f) => f(null, ...args))
/** Answered by the extension's own background page; everything else goes to the app. */
const INSIDE = new Set(['blur:check', 'sponsor:get', 'translate:text'])

let port: any = null
/** The app can speak to the top frame of each page. */
export function openPort() {
  if (port || window !== window.top) return
  port = browser.runtime.connectNative('rapid')
  port.onMessage.addListener((m: { ch: string; args?: unknown[] }) => tell(m.ch, m.args ?? []))
  port.onDisconnect.addListener(() => { port = null })
}
export const ipcRenderer = {
  send(ch: string, ...args: unknown[]) {
    if (port) port.postMessage({ ch, args }); else void browser.runtime.sendNativeMessage('rapid', { ch, args }).catch(() => {})
  },
  invoke(ch: string, ...args: unknown[]): Promise<any> {
    return INSIDE.has(ch) ? browser.runtime.sendMessage({ ch, args }) : browser.runtime.sendNativeMessage('rapid', { ch, args })
  },
  on(ch: string, f: Listener) { let s = listeners.get(ch); if (!s) listeners.set(ch, s = new Set()); s.add(f) },
}
export const webFrame = { insertCSS() {}, executeJavaScript: async () => {} }
