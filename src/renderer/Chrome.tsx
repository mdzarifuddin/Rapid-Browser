import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { call, hostOf, needsPin, on } from './api'
import { Icon, Logo, Mark, forgetIcons, sendMenuIcons } from './icons'
import { PinDialog } from './Pin'
import { Address } from './Address'
import { LoginBar } from './Passwords'
import { VpnPanel } from './Vpn'
import { PrintDialog } from './Print'
import { dragged, droppedLink, linkDrag, useDrag } from './drag'
import { ExtensionsPanel, FolderMenu, MediaPanel, TranslateBar, Login, MainMenu, Profiles, ShieldPanel, SitePanel, Welcome } from './Panels'
import type { ExtensionInfo, Bookmark, SettingsView, WindowState } from '../shared/types'

type Panel = 'media' | 'vpn' | 'site' | 'menu' | 'extensions' | 'profiles' | 'shield' | null

export function Chrome() {
  const [st, setSt] = useState<WindowState | null>(null)
  const [panel, setPanel] = useState<Panel>(null)
  const [suggesting, setSuggesting] = useState(false)
  const [pin, setPin] = useState<{ create: boolean; then?: () => void } | null>(null)
  const [login, setLogin] = useState<string | null>(null)
  const [marks, setMarks] = useState<Bookmark[]>([])
  const [bar, setBar] = useState<{ title: string; url: string }[]>([])
  const [folder, setFolder] = useState<number | null>(null)
  const head = useRef<HTMLElement>(null)
  const dragMark = useDrag('bar', (url, to, after) => void call('bar:move', url, to, after))
  const dragExt = useDrag('ext', (id, to, after) => { void call('ext:move', id, to, after); void call('ext:show', id, true) })
  const [exts, setExts] = useState<ExtensionInfo[]>([]), [away, setAway] = useState(false)
  const [linkAt, setLinkAt] = useState<{ url: string | null; after: boolean } | null>(null), [starDrop, setStarDrop] = useState(false)
  const fitRef = useRef<HTMLDivElement>(null)
  /** Where on the bar a dragged link would land: before the bookmark under the pointer, or after the last one shown. */
  const linkSpot = (x: number) => {
    const all = [...(fitRef.current?.children ?? [])] as HTMLElement[], row = all.filter((b) => b.offsetTop === all[0].offsetTop)
    const i = row.findIndex((b) => x < b.getBoundingClientRect().left + b.offsetWidth / 2)
    return i >= 0 ? { url: row[i].dataset.url ?? null, after: false } : { url: row.at(-1)?.dataset.url ?? null, after: true }
  }
  const dropLink = (e: React.DragEvent, onBar: boolean) => {
    e.preventDefault()
    const l = droppedLink(e.dataTransfer), at = onBar ? linkSpot(e.clientX) : null
    setLinkAt(null); setStarDrop(false)
    if (l) void call('bookmark:drop', l.url, l.title, at?.url ?? (onBar ? '' : null), at?.after ?? false)
  }
  const loadExts = useCallback(() => { void call('extensions').then(setExts) }, [])
  const loadMarks = useCallback(() => { void call('bookmarks').then(setMarks) }, [])
  const closeAll = useCallback(() => { setPanel(null); setFolder(null) }, [])

  useEffect(() => {
    void call('state').then(setSt); loadMarks(); loadExts(); sendMenuIcons()
    return on((ev, a) => {
      if (ev === 'state') setSt(a)
      else if (ev === 'bookmarks') loadMarks()
      else if (ev === 'extensions') loadExts()
      else if (ev === 'ask-pin') setPin({ create: false })
      else if (ev === 'login') setLogin(a)
      else if (ev === 'choose-video') setPanel('media')
      else if (ev === 'toggle-bookmark') void call('bookmark:toggle')
    })
  }, [loadMarks, loadExts])
  const here = st?.tabs.find((t) => t.id === st.activeId)?.url
  useEffect(() => { const t = setTimeout(() => { void call('bar').then(setBar); void forgetIcons() }, 400); return () => clearTimeout(t) }, [here, marks])
  const overlay = !!(st?.print || panel || suggesting || pin || login !== null || folder !== null || (st && !st.settings.onboarded))
  useEffect(() => { void call('overlay', overlay) }, [overlay])
  const ready = !!st
  useLayoutEffect(() => {
    if (!head.current) return
    const el = head.current
    const ro = new ResizeObserver(() => { void call('layout', el.getBoundingClientRect().height) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [ready])
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') closeAll() }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [closeAll])

  if (!st) return null
  const tab = st.tabs.find((t) => t.id === st.activeId) ?? st.tabs[0]
  if (!tab) return null
  const web = /^https?:/.test(tab.url)
  const update = (patch: Partial<SettingsView>, then?: () => void) => {
    const run = () => call('settings:update', patch).then(() => then?.())
    run().catch((e) => { if (needsPin(e)) setPin({ create: !st.settings.hasPin, then: () => void run().catch(() => {}) }) })
  }
  const toggle = (p: Panel) => { setFolder(null); setPanel(panel === p ? null : p) }

  return <div className={'chrome' + (st.isPrivate ? ' private' : '')}>
    {(panel || folder !== null) && <div className="catch" onMouseDown={closeAll} />}
    <header ref={head}>
      <Tabs st={st} />
      <div className="toolbar">
        <button className="ic" aria-label="Back" title="Back (Alt+Left)" disabled={!tab.canBack} onClick={() => call('back')}><Icon name="back" /></button>
        <button className="ic" aria-label="Forward" title="Forward (Alt+Right)" disabled={!tab.canForward} onClick={() => call('forward')}><Icon name="forward" /></button>
        <button className="ic" aria-label={tab.loading ? 'Stop' : 'Reload'} title={tab.loading ? 'Stop' : 'Reload (Ctrl+R)'} onClick={() => call(tab.loading ? 'stop' : 'reload')}><Icon name={tab.loading ? 'close' : 'reload'} /></button>
        <button disabled={!web} className={'ic' + (tab.bookmarked ? ' on' : '') + (starDrop ? ' away' : '')} aria-pressed={tab.bookmarked} aria-label="Bookmark this page" title="Bookmark (Ctrl+D), or drop a link here to bookmark it" onClick={() => call('bookmark:toggle')}
          onDragOver={(e) => { if (linkDrag(e.dataTransfer)) { e.preventDefault(); e.dataTransfer.dropEffect = 'link'; setStarDrop(true) } }} onDragLeave={() => setStarDrop(false)} onDrop={(e) => dropLink(e, false)}><Icon name="star" fill={tab.bookmarked} /></button>
        <Address tab={tab} open={suggesting} onOpen={setSuggesting} beforeOpen={closeAll} onSite={() => toggle('site')}>
          {tab.zoom !== 100 && <button className="chip" title="Reset zoom" onClick={() => call('zoom', 0)}>{tab.zoom}%</button>}
          <button className="ic shield" aria-label={`Shield, ${tab.blocked} blocked`} title="Rapid Shield" aria-expanded={panel === 'shield'} onClick={() => toggle('shield')}>
            <Icon name="shield" fill={st.settings.shield} />{tab.blocked > 0 && <b>{tab.blocked > 99 ? '99+' : tab.blocked}</b>}
          </button>
        </Address>
        {(tab.media.length > 0 || tab.hasVideo) && <button className="ic on" aria-label="Download media" title="Download audio or video from this page" aria-expanded={panel === 'media'} onClick={() => toggle('media')}><Icon name="media" /></button>}
        {!st.isPrivate && exts.filter((x) => x.shown).slice(0, 6).map((x) => <button key={x.id} className="ic ext" aria-label={x.name} title={`${x.name}\nDrag to move it, or onto the extensions button to put it away`} {...dragExt(x.id)} onClick={() => { closeAll(); void call('ext:open', x.id, 'popup') }}><Mark icon={x.icon} name={x.name} /></button>)}
        {!st.isPrivate && <button className={'ic' + (away ? ' away' : '')} aria-label="Extensions" title="Extensions"
          onDragOver={(e) => { if (dragged('ext')) { e.preventDefault(); setAway(true) } }} onDragLeave={() => setAway(false)}
          onDrop={(e) => { e.preventDefault(); setAway(false); const id = dragged('ext'); if (id) void call('ext:show', id, false) }} aria-expanded={panel === 'extensions'} onClick={() => toggle('extensions')}><Icon name="puzzle" /></button>}
        <button className="ic" aria-label="Downloads" title="Downloads (Ctrl+J)" onClick={() => call('page', 'downloads')}><Icon name="download" /></button>
        <button className={'ic vpn ' + st.vpn.status} aria-label={st.vpn.status === 'on' ? `VPN on, ${st.vpn.country}` : `VPN ${st.vpn.status}`} title="VPN" aria-expanded={panel === 'vpn'} onClick={() => { toggle('vpn'); void call('vpn:refresh') }}><Icon name={st.vpn.status === 'on' ? 'vpn' : 'globe'} /><span>{st.vpn.status === 'on' && st.vpn.country ? st.vpn.country : 'VPN'}</span>{st.vpn.status === 'connecting' && <span>{st.vpn.progress}%</span>}{st.vpn.status === 'error' && <span>!</span>}</button>
        {st.isPrivate
          ? <span className="chip"><Icon name="mask" size={15} />Private</span>
          : <button className="ic" aria-label={`Profile: ${st.profile.name}`} title={`Profile: ${st.profile.name}`} aria-expanded={panel === 'profiles'} onClick={() => toggle('profiles')}><span className="avatar" style={{ background: st.profile.color }}>{st.profile.name[0]?.toUpperCase()}</span></button>}
        <button className="ic" aria-label="Menu" title="Menu" aria-expanded={panel === 'menu'} onClick={() => toggle('menu')}><Icon name="menu" /></button>
      </div>
      {st.settings.bookmarkBar && <nav className="marks" aria-label="Bookmarks bar"
        onDragOver={(e) => { if (!linkDrag(e.dataTransfer)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'link'; const s = linkSpot(e.clientX); if (s.url !== linkAt?.url || s.after !== linkAt?.after) setLinkAt(s) }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setLinkAt(null) }}
        onDrop={(e) => { if (linkDrag(e.dataTransfer)) dropLink(e, true) }}>
        <div className={'fit' + (linkAt && !bar.length ? ' drop-in' : '')} ref={fitRef}>{!bar.length && <span className="hint">Drag links here to bookmark them</span>}{bar.map((b) => <button key={b.url} title={b.url} data-url={b.url} {...dragMark(b.url)} {...(linkAt?.url === b.url && { 'data-drop': linkAt.after ? 'h-after' : 'h-before' })}
          onClick={() => { closeAll(); void call('go', b.url) }} onAuxClick={(e) => { if (e.button === 1) void call('tab:new', b.url) }}><Mark name={hostOf(b.url)} /><span className="txt">{b.title}</span></button>)}</div>
        {marks.length > 0 && <div className="rest"><button className="ic" aria-label="All bookmarks" title="All bookmarks" aria-expanded={folder !== null} onClick={() => { setPanel(null); setFolder(folder === null ? 0 : null) }}><Icon name="dots" fill /></button>
          {folder !== null && <FolderMenu marks={marks} id={0} close={closeAll} />}</div>}
      </nav>}
      {st.find.open && <FindBar st={st} />}
      {tab.translate && <TranslateBar t={tab.translate} />}
      {tab.login && <LoginBar ask={tab.login} onPin={(then) => setPin({ create: !st.settings.hasPin, then })} />}
      {st.permission && <div className="infobar" role="alertdialog" aria-label="Permission request">
        <span><b>{st.permission.host}</b> wants to {st.permission.what}.</span>
        <button onClick={() => call('permission', st.permission!.id, false)}>Block</button>
        <button className="primary" onClick={() => call('permission', st.permission!.id, true)}>Allow</button>
      </div>}
    </header>
    {panel === 'vpn' && <VpnPanel v={st.vpn} />}
    {panel === 'media' && <MediaPanel tab={tab} close={closeAll} />}
    {panel === 'site' && <SitePanel tab={tab} close={closeAll} />}
    {panel === 'shield' && <ShieldPanel st={st} tab={tab} update={update} close={closeAll} />}
    {panel === 'extensions' && <ExtensionsPanel list={exts} close={closeAll} />}
    {panel === 'profiles' && <Profiles st={st} close={closeAll} />}
    {panel === 'menu' && <MainMenu st={st} close={closeAll} />}
    {pin && <PinDialog create={pin.create} onCancel={() => setPin(null)} onDone={() => { const p = pin; setPin(null); p.then?.() }} />}
    {login !== null && <Login host={login} close={() => setLogin(null)} />}
    {!st.settings.onboarded && <Welcome st={st} />}
    {st.print && <PrintDialog p={st.print} />}
  </div>
}

function Tabs({ st }: { st: WindowState }) {
  const drag = useRef<number | null>(null)
  return <div className="tabs" role="tablist" aria-label="Tabs">
    {st.tabs.map((t, i) => <div key={t.id} role="tab" tabIndex={0} aria-selected={t.id === st.activeId} title={t.title}
      className={'tab' + (t.id === st.activeId ? ' active' : '') + (t.pinned ? ' pinned' : '')} draggable
      onDragStart={(e) => { drag.current = t.id; e.dataTransfer.effectAllowed = 'move' }} onDragOver={(e) => e.preventDefault()}
      onDrop={() => { if (drag.current !== null) void call('tab:move', drag.current, i); drag.current = null }}
      onMouseDown={(e) => { if (e.button === 0) void call('tab:activate', t.id) }}
      onAuxClick={(e) => { if (e.button === 1) void call('tab:close', t.id); if (e.button === 2) void call('tab:pin', t.id) }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') void call('tab:activate', t.id); if (e.key === 'Delete') void call('tab:close', t.id) }}>
      {t.loading ? <span className="spin" aria-label="Loading" /> : /^https?:/.test(t.url) ? <Mark icon={t.favicon} name={hostOf(t.url)} /> : <Logo />}
      {!t.pinned && <span className="title">{t.title}</span>}
      {(t.audible || t.muted) && <button className="tiny" aria-label={t.muted ? 'Unmute tab' : 'Mute tab'} onMouseDown={(e) => e.stopPropagation()} onClick={() => call('tab:mute', t.id)}><Icon name={t.muted ? 'muted' : 'sound'} size={14} /></button>}
      {!t.pinned && <button className="tiny" aria-label="Close tab" onMouseDown={(e) => e.stopPropagation()} onClick={() => call('tab:close', t.id)}><Icon name="close" size={13} /></button>}
    </div>)}
    <button className="ic new" aria-label="New tab" title="New tab (Ctrl+T)" onClick={() => call('tab:new')}><Icon name="plus" size={16} /></button>
  </div>
}

function FindBar({ st }: { st: WindowState }) {
  const [q, setQ] = useState(''), ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    ref.current?.focus()
    return on((ev) => { if (ev === 'focus-find') { ref.current?.focus(); ref.current?.select() } })
  }, [])
  return <div className="infobar find" role="search">
    <input ref={ref} aria-label="Find in page" placeholder="Find in page" value={q}
      onChange={(e) => { setQ(e.target.value); void call('find:next', e.target.value, true) }}
      onKeyDown={(e) => { if (e.key === 'Enter') void call('find:next', q, !e.shiftKey); if (e.key === 'Escape') void call('find:close') }} />
    <span className="count" aria-live="polite">{q ? `${st.find.active} of ${st.find.total}` : ''}</span>
    <button className="ic" aria-label="Previous match" onClick={() => call('find:next', q, false)}><Icon name="up" size={16} /></button>
    <button className="ic" aria-label="Next match" onClick={() => call('find:next', q, true)}><Icon name="down" size={16} /></button>
    <button className="ic" aria-label="Close find" onClick={() => call('find:close')}><Icon name="close" size={16} /></button>
  </div>
}
