import { Permissions } from './Passwords'
import { useEffect, useState } from 'react'
import { call, hostOf } from './api'
import { Icon, Mark } from './icons'
import { PinDialog } from './Pin'
import { useDrag } from './drag'
import type { Bookmark, ExtensionInfo, Profile, SettingsView, TabState, VideoInfo, WindowState } from '../shared/types'

export function Switch({ on, icon, label, note, onChange, disabled }: { on: boolean; icon?: string; label: string; note?: string; onChange(v: boolean): void; disabled?: boolean }) {
  return <label className="switch">{icon && <Icon name={icon} />}<span className="grow">{label}{note && <small>{note}</small>}</span><input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} /></label>
}

export function ShieldPanel({ st, tab, update, close }: { st: WindowState; tab: TabState; update(p: Partial<SettingsView>, then?: () => void): void; close(): void }) {
  const s = st.settings, host = hostOf(tab.url).replace(/^www\./, ''), web = /^https?:/.test(tab.url)
  const matches = (h: string) => host === h || host.endsWith('.' + h)
  const flip = (k: 'shieldOff' | 'blurOff', on: boolean) => update({ [k]: on ? s[k].filter((h) => !matches(h)) : [...s[k], host] }, () => void call('reload'))
  return <section className="panel" aria-label="Rapid Shield">
    <h2>{web ? host : 'Rapid Shield'}</h2>
    <p className="big"><b>{tab.blocked}</b> ads and trackers blocked on this page</p>
    {web && <Switch icon="shield" label="Block ads and trackers here" note="Turn off if this site looks broken" on={s.shield && !s.shieldOff.some(matches)} disabled={!s.shield} onChange={(v) => flip('shieldOff', v)} />}
    {web && <Switch icon="blur" label="Blur adult pictures here" note="Turning this off needs the family PIN" on={s.blur && !s.blurOff.some(matches)} disabled={!s.blur} onChange={(v) => flip('blurOff', v)} />}
    <p className="status"><Icon name="check" size={16} />Adult sites are always blocked</p>
    <button className="with" onClick={() => { close(); void call('page', 'settings') }}><Icon name="settings" size={16} />Protection settings</button>
  </section>
}

export function Profiles({ st, close }: { st: WindowState; close(): void }) {
  const [list, setList] = useState<Profile[]>([]), [name, setName] = useState('')
  useEffect(() => { void call('profiles').then(setList) }, [])
  return <section className="panel" aria-label="Profiles">
    <h2>Profiles</h2>
    <p>Each profile keeps its own sign-ins, bookmarks and history.</p>
    <div>{list.map((p) => <button key={p.id} className="item" onClick={() => { close(); void call('profile:open', p.id) }}>
      <span className="avatar" style={{ background: p.color }}>{p.name[0]?.toUpperCase()}</span><span className="grow">{p.name}</span>{p.id === st.profile.id && <Icon name="check" size={16} />}
    </button>)}</div>
    <form className="row" onSubmit={(e) => { e.preventDefault(); if (name.trim()) { close(); void call('profile:add', name) } }}>
      <input aria-label="New profile name" placeholder="New profile name" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} />
      <button className="primary" disabled={!name.trim()}>Add</button>
    </form>
  </section>
}

const megabytes = (n: number) => n ? n > 1e9 ? (n / 1e9).toFixed(2) + ' GB' : (n / 1e6).toFixed(n > 1e8 ? 0 : 1) + ' MB' : ''
type Found = { info: VideoInfo | null; error: string; signIn: boolean }
export function MediaPanel({ tab, close }: { tab: TabState; close(): void }) {
  const [found, setFound] = useState<Found | null>(null), [login, setLogin] = useState(false)
  useEffect(() => { setFound(null); void call<Found>('video:info', login).then(setFound, () => setFound({ info: null, error: '', signIn: false })) }, [tab.id, tab.url, login])
  const [list, setList] = useState<{ url: string; title: string; count: number } | null>(null)
  useEffect(() => { setList(null); void call('video:list').then(setList, () => {}) }, [tab.id, tab.url])
  const then = () => { close(); void call('page', 'downloads') }
  const v = found?.info
  const save = (height: number, audio = '') => { if (v) void call('video:save', v.url, height, audio, v.login).then(then) }
  const row = (key: string, name: string, size: string, run: () => void, tag = '', icon = 'download') => <button key={key} className="item" onClick={run}><Icon name={icon} size={16} /><span className="txt grow">{name}{tag && <span className="tag">{tag}</span>}</span><kbd>{size}</kbd></button>
  const label = (h: number) => h ? `${h}p${h >= 2160 ? ' 4K' : h >= 1440 ? ' 2K' : h >= 1080 ? ' Full HD' : h >= 720 ? ' HD' : ''}` : 'Video'
  return <section className="panel" aria-label="Download media">
    <h2 className="txt">{v ? v.title : 'Download'}</h2>
    {!found && <p role="status"><span className="spin inline" />Looking for qualities. The first time takes longer.</p>}
    {v && <div>{v.qualities.map((q, i) => row('v' + q.height, label(q.height), megabytes(q.size), () => save(q.height), i === 0 ? 'Best' : ''))}
      {row('mp3', 'Sound only, MP3', '', () => save(0, 'mp3'), '', 'music')}{row('m4a', 'Sound only, M4A', megabytes(v.audio), () => save(0, 'm4a'), '', 'music')}</div>}
    {list && list.count > 0 && <div><hr /><h2 className="txt">{list.title}</h2>{[['Best', 0, ''], ['720p', 720, ''], ['MP3', 0, 'mp3']].map(([n, h, a]) => row('l' + n, `Whole playlist, ${list.count} videos`, String(n), () => { void call('video:savelist', list.url, h, a).then(then) }))}</div>}
    {found?.error && !list && !tab.media.length && <p>{found.error}</p>}
    {found?.signIn && !login && <><button onClick={() => setLogin(true)}>Use my sign-in on this site</button><p className="fine">Your sign-in is used on this PC for this site only. The site may limit accounts that download a lot.</p></>}
    {found && !v && tab.media.length > 0 && <div>{tab.media.map((m) => row(m.url, m.name, megabytes(m.size) || m.type.split('/')[1], () => { void call('media:download', m.url).then(then) }))}</div>}
    <p className="fine">Save only what you have the right to keep. Some sites do not allow downloads in their terms.</p>
  </section>
}

export function TranslateBar({ t }: { t: NonNullable<TabState['translate']> }) {
  return <div className="infobar" role="region" aria-label="Translate">
    <span>{t.state === 'on' ? `Translated from ${t.name} by Google.` : `This page is in ${t.name}. Translating sends its text to Google.`}</span>
    {t.state === 'on' ? <button onClick={() => call('translate', 'original')}>Show original</button> : <button className="primary" onClick={() => call('translate', 'on')}>Translate to English</button>}
    <button onClick={() => call('translate:rule', 'always')}>Always</button><button onClick={() => call('translate:rule', 'never')}>Never for {t.name}</button>
    <button className="ic" aria-label="Close" onClick={() => call('translate', 'close')}><Icon name="close" size={16} /></button>
  </div>
}

const TRUST = { known: 'Well-known site', secure: 'Encrypted, not a known site', danger: 'Be careful here', none: 'Local page' }
export function SitePanel({ tab, close }: { tab: TabState; close(): void }) {
  const { level, note } = tab.trust
  return <section className="panel sitepanel" aria-label="Site information">
    <h2>{hostOf(tab.url)}</h2>
    <p className={'verdict ' + level}><Icon name={level === 'known' ? 'trusted' : level === 'danger' ? 'warn' : 'lock'} />{TRUST[level]}</p>
    <p>{note}</p>
    <Permissions url={tab.url} />
    <button className="with" onClick={() => { close(); void call('site:reset') }}><Icon name="trash" size={16} />Clear this site's data and permissions</button>
  </section>
}

export function ExtensionsPanel({ list, close }: { list: ExtensionInfo[]; close(): void }) {
  const drag = useDrag('ext', (id, to, after) => void call('ext:move', id, to, after), true)
  return <section className="panel" aria-label="Extensions">
    <h2>Extensions</h2>
    {list.length ? <div>{list.map((x) => <div key={x.id} className="pair" {...drag(x.id)}><button className="item" disabled={!x.popup} title={x.popup ? `Open ${x.name}` : `${x.name} works by itself and has nothing to open`} onClick={() => { close(); void call('ext:open', x.id, 'popup') }}><Mark icon={x.icon} name={x.name} /><span className="txt">{x.name}</span></button>
      {x.popup && <button className={'ic' + (x.shown ? ' on' : '')} aria-pressed={x.shown} aria-label={`Show ${x.name} on the toolbar`} title={x.shown ? 'Take off the toolbar' : 'Show on the toolbar'} onClick={() => call('ext:show', x.id, !x.shown)}><Icon name="pin" size={16} fill={x.shown} /></button>}</div>)}</div> : <p>No extensions added yet.</p>}
    <button className="with" onClick={() => { close(); void call('page', 'extensions') }}><Icon name={list.length ? 'puzzle' : 'plus'} size={16} />{list.length ? 'Manage extensions' : 'Add an extension'}</button>
  </section>
}

export function MainMenu({ st, close }: { st: WindowState; close(): void }) {
  const zoom = st.tabs.find((t) => t.id === st.activeId)?.zoom ?? 100
  const item = (icon: string, label: string, keys: string, name: string, ...args: unknown[]) =>
    <button className="item" role="menuitem" onClick={() => { close(); void call(name, ...args) }}><Icon name={icon} size={17} /><span className="grow">{label}</span>{keys && <kbd>{keys}</kbd>}</button>
  return <div className="panel menu" role="menu">
    {item('plus', 'New tab', 'Ctrl+T', 'tab:new')}
    {item('window', 'New window', 'Ctrl+N', 'window:new')}
    {item('mask', 'New private window', 'Ctrl+Shift+N', 'window:private')}
    {item('reopen', 'Reopen closed tab', 'Ctrl+Shift+T', 'tab:reopen')}
    <hr />
    {item('bookmarks', 'Bookmarks', 'Ctrl+Shift+O', 'page', 'bookmarks')}
    <button className="item" role="menuitemcheckbox" aria-checked={st.settings.bookmarkBar} onClick={() => { close(); void call('settings:update', { bookmarkBar: !st.settings.bookmarkBar }) }}><Icon name="bar" size={17} /><span className="grow">Show bookmarks bar</span>{st.settings.bookmarkBar && <Icon name="check" size={15} />}<kbd>Ctrl+Shift+B</kbd></button>
    {item('clock', 'History', 'Ctrl+H', 'page', 'history')}
    {item('download', 'Downloads', 'Ctrl+J', 'page', 'downloads')}
    {item('puzzle', 'Extensions', '', 'page', 'extensions')}
    <hr />
    <div className="item"><Icon name="zoom" size={17} /><span className="grow">Zoom</span><button className="ic" aria-label="Zoom out" onClick={() => call('zoom', -1)}>−</button><span className="count">{zoom}%</span><button className="ic" aria-label="Zoom in" onClick={() => call('zoom', 1)}>+</button></div>
    <div className="item" role="group" aria-label="Theme"><Icon name="theme" size={17} /><span className="grow">Theme</span><span className="seg">{(['light', 'dark', 'system'] as const).map((x) => <button key={x} aria-pressed={st.settings.theme === x} onClick={() => call('settings:update', { theme: x })}>{{ light: 'Light', dark: 'Dark', system: 'Auto' }[x]}</button>)}</span></div>
    {item('search', 'Find in page', 'Ctrl+F', 'find:open')}
    {item('pip', 'Picture in picture', 'Alt+P', 'pip')}
    {item('print', 'Print', 'Ctrl+P', 'print')}
    {item('pdf', 'Save as PDF', '', 'pdf')}
    <hr />
    {item('settings', 'Settings', '', 'page', 'settings')}
    {item('quit', 'Quit', 'Ctrl+Shift+Q', 'quit')}
  </div>
}

export function FolderMenu({ marks, id, close }: { marks: Bookmark[]; id: number; close(): void }) {
  const [open, setOpen] = useState<Set<number>>(new Set())
  const flip = (n: number) => setOpen((o) => { const x = new Set(o); if (!x.delete(n)) x.add(n); return x })
  const rows: { b: Bookmark; depth: number }[] = []
  const walk = (p: number, depth: number) => marks.filter((b) => b.parent === p).forEach((b) => { rows.push({ b, depth }); if (!b.url && open.has(b.id)) walk(b.id, depth + 1) })
  walk(id, 0)
  if (!rows.length) return <div className="panel folder"><p>This folder is empty.</p></div>
  return <div className="panel folder">{rows.map(({ b, depth }) => {
    const style = { paddingLeft: 10 + depth * 14 }
    return b.url
      ? <button key={b.id} className="item" style={style} title={b.url} onClick={() => { close(); void call('go', b.url) }}><Mark name={hostOf(b.url)} /><span className="txt">{b.title}</span></button>
      : <button key={b.id} className="item head" style={style} aria-expanded={open.has(b.id)} onClick={() => flip(b.id)}><Icon name={open.has(b.id) ? 'down' : 'next'} size={14} /><Icon name="folder" size={16} /><span className="txt">{b.title}</span><span className="dim">{marks.filter((x) => x.parent === b.id).length}</span></button>
  })}</div>
}

export function Login({ host, close }: { host: string; close(): void }) {
  const [user, setUser] = useState(''), [pass, setPass] = useState('')
  const cancel = () => { void call('login'); close() }
  return <div className="scrim"><form className="dialog" role="dialog" aria-modal="true" aria-label="Sign in" onSubmit={(e) => { e.preventDefault(); void call('login', user, pass); close() }} onKeyDown={(e) => { if (e.key === 'Escape') cancel() }}>
    <h2>Sign in to {host}</h2>
    <label>Username<input autoFocus value={user} onChange={(e) => setUser(e.target.value)} /></label>
    <label>Password<input type="password" value={pass} onChange={(e) => setPass(e.target.value)} /></label>
    <div className="row end"><button type="button" onClick={cancel}>Cancel</button><button className="primary">Sign in</button></div>
  </form></div>
}

export function Welcome({ st }: { st: WindowState }) {
  const [step, setStep] = useState(st.settings.hasPin ? 1 : 0), [making, setMaking] = useState(false)
  const [sources, setSources] = useState<{ id: string; name: string }[]>([]), [done, setDone] = useState<Record<string, string>>({})
  useEffect(() => { void call('import:sources').then(setSources) }, [])
  if (making) return <PinDialog create onCancel={() => setMaking(false)} onDone={() => { void call('pin:lock'); setMaking(false); setStep(1) }} />
  const bring = (id: string) => call('import:run', id).then(
    (r) => `${r.added} added${r.skipped ? `, ${r.skipped} already saved` : ''}`,
    () => 'Could not read it. Close that browser, then import from Bookmarks.',
  ).then((msg) => setDone((d) => ({ ...d, [id]: msg })))
  return <div className="scrim"><section className="dialog wide" role="dialog" aria-modal="true" aria-labelledby="hello">
    {step === 0 ? <>
      <h2 id="hello">Welcome to Rapid</h2>
      <p>Ad blocking and adult site blocking are already on. Adult blocking can never be turned off. Picture blur is off; turn it on in Settings, Family protection. Create a PIN so nobody else can change family settings.</p>
      <div className="row end"><button onClick={() => setStep(1)}>Skip for now</button><button className="primary" autoFocus onClick={() => setMaking(true)}>Create PIN</button></div>
    </> : <>
      <h2 id="hello">Bring your bookmarks</h2>
      <p>{sources.length ? 'Rapid found these browsers on this PC.' : 'No other browser was found. You can import a file later from Bookmarks.'}</p>
      {sources.map((s) => <div className="row between" key={s.id}><span>{s.name}</span>{done[s.id] ? <small>{done[s.id]}</small> : <button onClick={() => bring(s.id)}>Import</button>}</div>)}
      <div className="row end"><button className="primary" onClick={() => call('settings:update', { onboarded: true })}>Start browsing</button></div>
    </>}
  </section></div>
}
