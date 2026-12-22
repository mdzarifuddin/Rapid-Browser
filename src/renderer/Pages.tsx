import { useCallback, useEffect, useRef, useState } from 'react'
import { call, errorText, hostOf, on } from './api'
import { Icon, IconButton, Mark } from './icons'
import { Scene } from './Scene'
import { Settings } from './Settings'
import { Hint, ICON, isPage } from './Address'
import { Extensions } from './Extensions'
import type { Bookmark, DownloadItem, HistoryItem, Suggestion } from '../shared/types'

const params = new URLSearchParams(location.search)
const PAGES: Record<string, [string, () => React.ReactNode]> = {
  newtab: ['New tab', NewTab], settings: ['Settings', Settings], history: ['History', History], bookmarks: ['Bookmarks', Bookmarks],
  downloads: ['Downloads', Downloads], extensions: ['Extensions', Extensions], blocked: ['Site blocked', Blocked], error: ['Page problem', Problem],
}
export function Page({ name }: { name: string }) {
  const [title, View] = PAGES[name] ?? PAGES.newtab
  useEffect(() => { document.title = title }, [title])
  return <View />
}

function NewTab() {
  const [sites, setSites] = useState<HistoryItem[]>([]), [blocked, setBlocked] = useState<number | null>(null), [now, setNow] = useState(() => new Date())
  const load = useCallback(() => { void call('recents').then(setSites); void call<{ blocked: number }>('stats').then((x) => setBlocked(x.blocked)) }, [])
  useEffect(() => { load(); addEventListener('focus', load); return () => removeEventListener('focus', load) }, [load])
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 5000); return () => clearInterval(t) }, [])
  // The usual estimate: each blocked request would have cost about 50 ms.
  const seconds = Math.round((blocked ?? 0) * 0.05), saved = seconds < 60 ? [seconds, 's'] : seconds < 3600 ? [Math.round(seconds / 60), 'min'] : [(seconds / 3600).toFixed(1), 'h']
  return <main className="newtab"><Scene />
    <div className="top">
      {blocked !== null && <dl><div><dd>{blocked.toLocaleString('en')}</dd><dt>Ads and trackers blocked</dt></div><div><dd>{saved[0]}<small>{saved[1]}</small></dd><dt>Estimated time saved</dt></div></dl>}
      <time className="clock">{now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
    </div>
    <div className="middle">
      {sites.length > 0 && <ul className="tiles" aria-label="Recently visited">{sites.map((h) => { const name = hostOf(h.url).replace(/^www\./, ''); return <li key={h.url}>
        <button onClick={() => call('go', h.url)} title={h.title}><span className="tile"><Mark name={hostOf(h.url)} /></span><span className="txt">{name}</span></button>
        <button className="gone" aria-label={`Remove ${name}`} title="Remove" onClick={() => call('recents:forget', hostOf(h.url)).then(load)}><Icon name="close" size={12} /></button></li> })}</ul>}
      <BigSearch />
    </div>
    <nav aria-label="Rapid pages">{[['settings', 'settings', 'Settings'], ['clock', 'history', 'History'], ['bookmarks', 'bookmarks', 'Bookmarks'], ['download', 'downloads', 'Downloads']].map(([icon, page, label]) => <IconButton key={page} icon={icon} label={label} onClick={() => void call('page', page)} />)}</nav>
  </main>
}

/** Same hints as the address bar: recent searches when empty, live ideas while typing. */
function BigSearch() {
  const [q, setQ] = useState(''), [list, setList] = useState<Suggestion[]>([]), [sel, setSel] = useState(-1), [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    let live = true
    const put = (r: Suggestion[]) => { if (live) setList(r) }
    void call<Suggestion[]>('suggest', q, false).then(put)
    const t = q.trim() ? setTimeout(() => void call<Suggestion[]>('suggest', q, true).then(put), 120) : undefined
    return () => { live = false; clearTimeout(t) }
  }, [q, open])
  const go = (s?: Suggestion) => { setOpen(false); if (s && isPage(s)) void call('go', s.url); else if (s || q.trim()) void call('navigate', s ? s.text : q) }
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const n = sel + (e.key === 'ArrowDown' ? 1 : -1); setSel(n >= list.length ? -1 : n < -1 ? list.length - 1 : n) }
    if (e.key === 'Escape') setOpen(false)
  }
  const show = open && list.length > 0
  return <form className={'bigsearch' + (show ? ' open' : '')} onSubmit={(e) => { e.preventDefault(); go(sel >= 0 ? list[sel] : undefined) }}><Icon name="search" />
    <input autoComplete="off" value={q} aria-label="Search the web" placeholder="Search the web" role="combobox" aria-expanded={show} aria-controls="big-hints" aria-activedescendant={sel >= 0 ? 'big-' + sel : undefined}
      onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onBlur={() => setOpen(false)} onChange={(e) => { setQ(e.target.value); setSel(-1); setOpen(true) }} onKeyDown={key} />
    {show && <ul id="big-hints" className="hints" role="listbox" aria-label="Suggestions">{list.map((s, i) => <li key={s.kind + s.url} id={'big-' + i} role="option" aria-selected={i === sel} className={i === sel ? 'sel' : ''} onMouseDown={(e) => { e.preventDefault(); go(s) }}>
      {isPage(s) ? <Mark name={hostOf(s.url)} /> : <Icon name={ICON[s.kind]} size={16} />}<Hint text={s.text} q={isPage(s) ? '' : q} />{s.sub && <span className="sub">{s.sub}</span>}</li>)}</ul>}
  </form>
}

const WHY: Record<string, string> = {
  adult: 'This site is on the adult content list.', mixed: 'Mixed sites such as Reddit and X are blocked in your settings.',
  dns: 'The family DNS filter blocks this site.', proxy: 'This kind of site opens blocked sites in secret, so family protection stops it.', words: 'The words on this page look like adult content.',
}
function Blocked() {
  const url = params.get('u') ?? '', reason = params.get('r') ?? 'adult', host = hostOf(url).replace(/^www\./, '')
  return <main className="notice"><Icon name="shield" size={40} /><h1>Site blocked</h1><p><b>{host}</b></p><p>{WHY[reason] ?? WHY.adult}</p>
    <div className="row"><button className="primary" onClick={() => call('go', 'rapid://newtab/')}>Go to new tab</button></div>
  </main>
}

function Problem() {
  const url = params.get('u') ?? '', code = Number(params.get('c')), host = hostOf(url)
  const cert = code <= -200 && code > -300, missing = code === -105 || code === -137, offline = code === -106
  const [title, text] = code === 0 ? ['This page crashed', 'Something in the page went wrong. Your other tabs are fine.']
    : cert ? ['This connection is not safe', `${host} could not prove its identity. Someone may be trying to read your information, so Rapid did not open it.`]
    : missing ? ['Site not found', `Check the spelling of ${host}.`]
    : offline ? ['You are offline', 'Check your internet connection and try again.']
    : code === -118 || code === -7 ? ['The site took too long', `${host} did not answer in time.`]
    : ['This page did not open', `${host} could not be reached.`]
  const plain = url.startsWith('https:') && code !== 0 && !cert && !missing && !offline
  return <main className="notice"><Icon name="warn" size={40} /><h1>{title}</h1><p>{text}</p><p className="fine">{params.get('d')}</p>
    <div className="row"><button className="primary" onClick={() => call('go', url)}>Try again</button>{plain && <button onClick={() => call('http:continue', url)}>Open without encryption</button>}</div>
  </main>
}

function History() {
  const [list, setList] = useState<HistoryItem[]>([]), [q, setQ] = useState('')
  const load = useCallback(() => { void call('history', q).then(setList) }, [q])
  useEffect(load, [load])
  const day = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })
  return <main className="page"><h1>History</h1>
    <div className="row"><input type="search" aria-label="Search history" placeholder="Search history" value={q} onChange={(e) => setQ(e.target.value)} />
      <button onClick={() => call('history:clear', false).then(load)}>Clear last hour</button>
      <button onClick={() => { if (confirm('Clear all history, cookies and cache? You will be signed out of sites.')) void call('history:clear', true).then(load) }}>Clear all data</button></div>
    {!list.length && <p className="empty">{q ? 'Nothing matches that search.' : 'Pages you visit will be listed here.'}</p>}
    <ul className="list">{list.map((h, i) => <li key={h.url}>
      {(i === 0 || day(list[i - 1].last) !== day(h.last)) && <h2>{day(h.last)}</h2>}
      <div className="line"><time>{new Date(h.last).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time><Mark name={hostOf(h.url)} />
        <a href={h.url} onClick={(e) => { e.preventDefault(); void call('tab:new', h.url) }}>{h.title || h.url}</a><span className="sub">{hostOf(h.url)}</span>
        <IconButton icon="close" label={`Remove ${h.title}`} onClick={() => call('history:delete', h.url).then(load)} /></div>
    </li>)}</ul>
  </main>
}

function Bookmarks() {
  const [all, setAll] = useState<Bookmark[]>([]), [q, setQ] = useState(''), [note, setNote] = useState(''), [edit, setEdit] = useState<Bookmark | null>(null)
  const [sources, setSources] = useState<{ id: string; name: string }[]>([])
  // Folders start closed; the ones left open stay open.
  const [open, setOpen] = useState<number[]>(() => { try { return JSON.parse(localStorage.getItem('folders') ?? '[]') } catch { return [] } })
  const show = (l: number[]) => { setOpen(l); try { localStorage.setItem('folders', JSON.stringify(l)) } catch { /* only for this visit */ } }
  const load = useCallback(() => { void call('bookmarks').then(setAll) }, [])
  useEffect(() => { load(); void call('import:sources').then(setSources); return on((ev) => { if (ev === 'bookmarks') load() }) }, [load])
  const done = (r: { added: number; skipped: number } | null) => { if (r) setNote(`${r.added} bookmarks added${r.skipped ? `, ${r.skipped} already saved` : ''}.`) }
  const fail = (e: unknown) => setNote(`Import did not work: ${errorText(e)}. Close the other browser and try again.`)
  const save = (e: React.FormEvent) => { e.preventDefault(); if (edit) call('bookmark:update', edit.id, edit.title, edit.url).then(() => setEdit(null), (x) => setNote(errorText(x))) }
  const remove = (b: Bookmark) => { if (b.url || confirm(`Delete the folder “${b.title}” and everything in it?`)) void call('bookmark:remove', b.id) }
  // Drag an entry above or below another one, or onto the middle of a folder to put it inside.
  const held = useRef<number | null>(null), [drop, setDrop] = useState<{ id: number; where: 'before' | 'after' | 'in' } | null>(null)
  const over = (e: React.DragEvent, b: Bookmark) => {
    if (held.current === null || q) return
    e.preventDefault(); const r = e.currentTarget.getBoundingClientRect(), y = (e.clientY - r.top) / r.height
    const where = !b.url && y > 0.25 && y < 0.75 ? 'in' : y < 0.5 ? 'before' : 'after'
    if (drop?.id !== b.id || drop.where !== where) setDrop({ id: b.id, where })
  }
  const dropped = (e: React.DragEvent) => {
    e.preventDefault(); const id = held.current, to = all.find((b) => b.id === drop?.id); held.current = null; setDrop(null)
    if (id === null || !to || !drop || to.id === id) return
    const row = all.filter((b) => b.parent === to.parent && b.id !== id), next = row[row.findIndex((b) => b.id === to.id) + 1]
    void call('bookmark:move', id, drop.where === 'in' ? to.id : to.parent, drop.where === 'in' ? null : drop.where === 'before' ? to.id : next?.id ?? null)
  }
  const row = (b: Bookmark) => edit?.id === b.id
    ? <form className="line" onSubmit={save}>
        <input autoFocus aria-label="Name" value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />
        {b.url && <input aria-label="Address" value={edit.url ?? ''} onChange={(e) => setEdit({ ...edit, url: e.target.value })} />}
        <button className="primary">Save</button><button type="button" onClick={() => setEdit(null)}>Cancel</button></form>
    : <div className={'line' + (drop?.id === b.id ? ' drop-' + drop.where : '')} draggable={!q} onDragStart={(e) => { held.current = b.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', b.url ?? b.title) }} onDragOver={(e) => over(e, b)} onDrop={dropped} onDragEnd={() => { held.current = null; setDrop(null) }}>
        {b.url ? <><Mark name={hostOf(b.url)} /><a href={b.url} draggable={false} onClick={(e) => { e.preventDefault(); void call('tab:new', b.url) }}>{b.title}</a><span className="sub">{hostOf(b.url)}</span></> : <button type="button" className="fold" aria-expanded={open.includes(b.id)} onClick={() => show(open.includes(b.id) ? open.filter((x) => x !== b.id) : [...open, b.id])}><Icon name={open.includes(b.id) ? 'down' : 'next'} size={15} /><Icon name="folder" size={17} /><b>{b.title}</b><span className="sub">{all.filter((x) => x.parent === b.id).length}</span></button>}
        <IconButton icon="pencil" label={`Edit ${b.title}`} onClick={() => setEdit(b)} /><IconButton icon="close" label={`Delete ${b.title}`} onClick={() => remove(b)} /></div>
  const tree = (parent: number): React.ReactNode => { const kids = all.filter((b) => b.parent === parent); return kids.length > 0 && <ul className="list">{kids.map((b) => <li key={b.id}>{row(b)}{!b.url && open.includes(b.id) && tree(b.id)}</li>)}</ul> }
  const found = all.filter((b) => b.url && (b.title + b.url).toLowerCase().includes(q.toLowerCase()))
  return <main className="page"><h1>Bookmarks</h1>
    <div className="row"><input type="search" aria-label="Search bookmarks" placeholder="Search bookmarks" value={q} onChange={(e) => setQ(e.target.value)} />
      <select aria-label="Import from a browser" value="" onChange={(e) => { if (e.target.value) call('import:run', e.target.value).then(done, fail) }}><option value="">Import from…</option>{sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
      <button onClick={() => call('import:file').then(done, fail)}>Import file</button>
      <button onClick={() => call('export:file').then((ok) => { if (ok) setNote('Bookmarks exported.') }, (e) => setNote(errorText(e)))}>Export</button>
      {all.some((b) => !b.url) && <button onClick={() => show(open.length ? [] : all.filter((b) => !b.url).map((b) => b.id))}>{open.length ? 'Close all folders' : 'Open all folders'}</button>}</div>
    {note && <p role="status">{note}</p>}
    {!all.length && <p className="empty">No bookmarks yet. Press Ctrl+D on a page to save it, or import from another browser.</p>}
    {q ? found.length ? <ul className="list">{found.map((b) => <li key={b.id}>{row(b)}</li>)}</ul> : <p className="empty">Nothing matches that search.</p> : tree(0)}
  </main>
}

const size = (n: number) => n > 1e9 ? (n / 1e9).toFixed(1) + ' GB' : n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1e3)) + ' KB'
const time = (s: number) => s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min` : s >= 60 ? `${Math.floor(s / 60)} min` : `${Math.ceil(s)} s`
const STATE = { active: 'Downloading', paused: 'Paused', done: 'Finished', cancelled: 'Cancelled', failed: 'Failed' }
const ACTIONS: Record<DownloadItem['state'], [string, string, string][]> = {
  active: [['pause', 'Pause', 'pause'], ['cancel', 'Cancel', 'close']], paused: [['resume', 'Resume', 'play'], ['cancel', 'Cancel', 'close']],
  done: [['show', 'Show in folder', 'folder'], ['remove', 'Remove from list', 'close']], cancelled: [['retry', 'Download again', 'reload'], ['remove', 'Remove from list', 'close']], failed: [['retry', 'Try again', 'reload'], ['remove', 'Remove from list', 'close']],
}
/** Why it is waiting, and what to do about it. */
const WAITING: Record<string, string> = { offline: 'No internet. It carries on by itself', expired: 'The link has expired. Click the download again on its page and it carries on from here', changed: 'The file on the site is different now, so it has to start again', joining: 'Joining picture and sound', queued: 'Waiting for its turn' }
function Downloads() {
  const [list, setList] = useState<DownloadItem[]>([])
  const load = useCallback(() => { void call('downloads').then(setList) }, [])
  useEffect(() => { load(); return on((ev) => { if (ev === 'downloads') load() }) }, [load])
  const [link, setLink] = useState(''), [note, setNote] = useState('')
  const add = (e: React.FormEvent) => { e.preventDefault(); call('download:add', link.trim()).then(() => { setLink(''); setNote('') }, (x) => setNote(errorText(x))) }
  const left = (d: DownloadItem) => d.speed > 0 && d.total ? ` · ${size(d.speed)}/s · ${time((d.total - d.received) / d.speed)} left` : ''
  return <main className="page"><h1>Downloads</h1>
    <form className="row" onSubmit={add}><input type="search" aria-label="File link" placeholder="Paste a file link to download it" value={link} onChange={(e) => setLink(e.target.value)} /><button className="primary" disabled={!link.trim()}>Download</button></form>
    {note && <p role="status">{note}</p>}{!list.length && <p className="empty">Files you download will be listed here.</p>}
    {list.some((d) => d.note === 'queued') && <div className="row between"><span>{list.filter((d) => d.note === 'queued').length} waiting</span><button onClick={() => call('download:clearqueue').then(load)}>Cancel waiting</button></div>}
    <ul className="list">{list.map((d) => {
      const live = d.state === 'active' || d.state === 'paused'
      return <li key={d.id} className="dl"><div className="line"><Icon name="download" />
        <span className="txt">{d.state === 'done' ? <button className="link" title="Open" onClick={() => call('download', d.id, 'open')}>{d.name}</button> : <b>{d.name}</b>}<small>{d.note ? `${WAITING[d.note] ?? d.note} · ` : d.state === 'active' || d.state === 'done' ? '' : `${STATE[d.state]} · `}{size(d.received)}{live && d.total ? ` of ${size(d.total)}` : ''}{live ? left(d) : ''}{live && d.connections > 1 ? ` · ${d.connections} connections` : ''} · {hostOf(d.url)}{d.risky ? ' · Can run programs' : ''}</small></span>
        {d.state === 'paused' && d.note === 'expired' && <button className="primary" onClick={() => call('download:page', d.id)}>Open its page</button>}
        {d.state === 'paused' && d.note === 'changed' && <button className="primary" onClick={() => call('download', d.id, 'retry').then(load)}>Start again</button>}
        {ACTIONS[d.state].map(([a, label, icon]) => <IconButton key={a} icon={icon} label={`${label}: ${d.name}`} strong={a === 'resume'} onClick={() => call('download', d.id, a).then(load)} />)}</div>
        {live && d.total > 0 && <progress max={d.total} value={d.received} aria-label={`${d.name} progress`} />}</li>
    })}</ul>
  </main>
}
