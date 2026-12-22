import { ipcRenderer } from 'electron'

/** Finds sign-in forms, fills in what the browser sends, and notices new passwords. Passwords arrive here only for this exact site. */
export function signIn() {
  if (location.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return
  const shown = (e: HTMLElement) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 20 && r.height > 8 && s.visibility !== 'hidden' && Number(s.opacity) > 0.1 }
  const inputs = (sel: string) => [...document.querySelectorAll<HTMLInputElement>(sel)].filter((e) => !e.disabled && !e.readOnly && shown(e))
  const passwords = () => inputs('input[type=password]').filter((e) => !/one-time|cc-/.test(e.autocomplete))
  const NAMES = 'input[type=email],input[type=text],input[type=tel],input:not([type])'
  const nameNear = (p?: HTMLInputElement) => {
    const all = inputs(NAMES).filter((e) => !p || ((p.form ?? document).contains(e) && !!(e.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING)))
    return all.filter((e) => /username|email/.test(e.autocomplete)).at(-1) ?? (p ? all.at(-1) : all.find((e) => e.type === 'email' || /user|email|login|identifier/i.test(e.name + e.id)))
  }
  const onLoginPage = () => /log-?in|sign-?in|auth|account|session/i.test(location.hostname + location.pathname)
  let asked = '', filled: { e: HTMLInputElement; value: string } | null = null, busy = false

  const put = (e: HTMLInputElement, value: string) => { e.value = value; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })) }
  const hide = () => {
    // A "show password" button on the page must not uncover what the browser filled in.
    if (filled && filled.e.type !== 'password' && filled.e.value === filled.value) { put(filled.e, ''); filled = null }
  }
  const look = () => {
    busy = false
    const p = passwords(), step = p.length === 1 && p[0].autocomplete !== 'new-password' ? 'password' : !p.length && onLoginPage() && nameNear() ? 'user' : ''
    if (step && step !== asked) { asked = step; ipcRenderer.send('login:form', step) }
  }
  ipcRenderer.on('login:again', () => { asked = ''; look() })
  ipcRenderer.on('login:fill', (_e, d: { step: string; host: string; user: string; pass: string; submit: boolean }) => {
    // The page may have changed while the answer was on its way.
    if (d.host !== location.host.replace(/^www\./, '')) return
    const [p] = passwords()
    if (d.step === 'user') { const n = nameNear(); if (n && n.value !== d.user) put(n, d.user); return }
    if (!p) return
    const n = nameNear(p)
    if (n && d.user) put(n, d.user)
    put(p, d.pass); filled = { e: p, value: d.pass }
    const puzzle = [...document.querySelectorAll('iframe')].some((f) => /captcha|turnstile/i.test(f.src) && shown(f))
    if (d.submit && !puzzle) setTimeout(() => {
      if (p.value !== d.pass) return
      const b = p.form?.querySelector<HTMLElement>('button[type=submit],input[type=submit],button:not([type])')
      if (b) b.click(); else p.form?.requestSubmit()
    }, 400)
  })

  let watching = 0
  const capture = () => {
    const p = passwords().filter((e) => e.value), n = nameNear(p[0])
    if (!p.length) { const u = nameNear(); if (u?.value) ipcRenderer.send('login:user', u.value); return }
    // Old and new, or new twice: the last one is the one to keep.
    ipcRenderer.send('login:typed', n?.value ?? document.querySelector<HTMLInputElement>('input[type=email][value],input[autocomplete=username][value]')?.value ?? '', p[p.length - 1].value)
    clearInterval(watching)
    let left = 20
    watching = window.setInterval(() => { if (!passwords().length) { ipcRenderer.send('login:gone'); clearInterval(watching) } else if (!--left) clearInterval(watching) }, 700)
  }
  addEventListener('submit', (e) => { if (e.isTrusted) capture() }, true)
  addEventListener('keydown', (e) => { if (e.isTrusted && e.key === 'Enter' && e.target instanceof HTMLInputElement) capture() }, true)
  addEventListener('click', (e) => { if (e.isTrusted && e.target instanceof Element && e.target.closest('button,input[type=submit],[role=button]')) capture() }, true)
  const start = () => {
    look()
    new MutationObserver(() => { hide(); if (!busy) { busy = true; setTimeout(look, 350) } }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'style', 'class', 'hidden'] })
    setTimeout(() => { if (!passwords().length) ipcRenderer.send('login:gone') }, 1200)
  }
  if (document.readyState === 'loading') addEventListener('DOMContentLoaded', start, { once: true }); else start()
}
