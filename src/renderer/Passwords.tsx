import { useEffect, useState } from 'react'
import { call, errorText, needsPin } from './api'
import { Icon, IconButton } from './icons'
import type { LoginAsk, SitePermission } from '../shared/types'

/** Asks to save a sign-in, or for the PIN before one is filled in. The password itself never reaches the toolbar. */
export function LoginBar({ ask, onPin }: { ask: LoginAsk; onPin(then: () => void): void }) {
  const run = (name: string, ...args: unknown[]) => { call(name, ...args).catch((e) => { if (needsPin(e)) onPin(() => void call(name, ...args)) }) }
  return <div className="infobar" role="region" aria-label="Passwords"><Icon name="key" />
    {ask.kind === 'save' && <><span>{ask.update ? 'Update' : 'Save'} the password for <b>{ask.user || ask.host}</b>{ask.user && ` on ${ask.host}`}?</span>
      <button className="primary" onClick={() => run('login:answer', 'save')}>{ask.update ? 'Update' : 'Save'}</button><button onClick={() => run('login:answer', 'never')}>Never here</button></>}
    {ask.kind === 'unlock' && <><span>Enter your PIN once to use the saved sign-in for <b>{ask.host}</b>.</span><button className="primary" onClick={() => run('login:unlock')}>Enter PIN</button></>}
    {ask.kind === 'pick' && <><span>Sign in as</span>{ask.users.map((u) => <button key={u} onClick={() => run('login:pick', u)}>{u || 'No name'}</button>)}</>}
    <button className="ic" aria-label="Close" title="Not now" onClick={() => run('login:answer', 'no')}><Icon name="close" size={16} /></button>
  </div>
}

type Saved = { id: number; host: string; user: string; readable: boolean }
export function PasswordList({ ask, say }: { ask(then: () => void): void; say(t: string): void }) {
  const [list, setList] = useState<Saved[]>([]), [seen, setSeen] = useState<{ id: number; pass: string } | null>(null)
  const load = () => call<Saved[]>('logins').then(setList)
  useEffect(() => { void load() }, [])
  useEffect(() => { if (!seen) return; const t = setTimeout(() => setSeen(null), 15000); return () => clearTimeout(t) }, [seen])
  const guarded = (run: () => Promise<unknown>) => { run().catch((e) => { if (needsPin(e)) ask(() => void run().catch((x) => say(errorText(x)))); else say(errorText(e)) }) }
  if (!list.length) return <p className="empty">No saved passwords yet. Rapid offers to save one when you sign in to a site.</p>
  return <div className="hosts">{list.map((l) => { const on = seen?.id === l.id; return <div className="row between" key={l.id}>
    <span className="grow txt">{l.host}<small>{l.user || 'No name'}{l.readable ? '' : ' · cannot be opened any more'}</small></span>
    <code>{on ? seen.pass : '••••••••'}</code>
    <IconButton icon={on ? 'blur' : 'eye'} label={on ? 'Hide password' : 'Show password'} onClick={() => on ? setSeen(null) : guarded(() => call<string>('login:reveal', l.id, false).then((pass) => setSeen({ id: l.id, pass })))} />
    <IconButton icon="copy" label="Copy password" onClick={() => guarded(() => call('login:reveal', l.id, true).then(() => say('Copied. It is cleared from the clipboard after 30 seconds.')))} />
    <IconButton icon="close" label={`Delete ${l.host}`} onClick={() => guarded(() => call('login:delete', l.id).then(load))} /></div> })}</div>
}

const ICONS: Record<string, string> = { audio: 'mic', video: 'camera', notifications: 'bell', geolocation: 'pin', 'clipboard-read': 'paste', 'display-capture': 'window' }
/** What a site may use. The switch blocks or allows it, the cross makes the site ask again. */
export function Permissions({ url, empty }: { url?: string; empty?: string }) {
  const [list, setList] = useState<SitePermission[] | null>(null)
  const load = () => call<SitePermission[]>('permissions', url).then(setList)
  useEffect(() => { void load() }, [url])
  const set = (p: SitePermission, to: string) => void call('permission:set', p.origin, p.kind, to).then(load)
  if (!list?.length) return empty && list ? <p className="fine">{empty}</p> : null
  return <div>{list.map((p) => <div className="row perm" key={p.origin + p.kind}><Icon name={ICONS[p.kind] ?? 'info'} />
    <span className="grow txt">{p.label}{!url && <small>{p.origin.replace(/^https:\/\//, '')}</small>}</span>
    <input type="checkbox" role="switch" className="toggle" aria-label={`${p.label} for ${p.origin}`} checked={p.allow} onChange={(e) => set(p, e.target.checked ? 'allow' : 'deny')} />
    <IconButton icon="close" label={`Forget ${p.label}, ask again next time`} onClick={() => set(p, 'forget')} /></div>)}</div>
}
