import { useCallback, useEffect, useRef, useState } from 'react'
import { call, hostOf, on } from './api'
import { Icon, Mark } from './icons'
import type { Suggestion, TabState } from '../shared/types'

export const ICON: Record<Suggestion['kind'], string> = { url: 'globe', search: 'search', suggest: 'search', recent: 'clock', history: 'globe', bookmark: 'star' }
export const isPage = (s: Suggestion) => s.kind === 'history' || s.kind === 'bookmark'

interface Props { tab: TabState; open: boolean; onOpen(b: boolean): void; beforeOpen(): void; onSite(): void; children: React.ReactNode }
export function Address({ tab, open, onOpen, beforeOpen, onSite, children }: Props) {
  const [text, setText] = useState(''), [typed, setTyped] = useState('')
  const [list, setList] = useState<Suggestion[]>([]), [sel, setSel] = useState(-1)
  const input = useRef<HTMLInputElement>(null), seq = useRef(0), editing = useRef(false), timer = useRef(0)

  useEffect(() => { if (!editing.current) setText(tab.display) }, [tab.display])
  useEffect(() => { editing.current = false; setText(tab.display); setTyped(''); onOpen(false) }, [tab.id])
  useEffect(() => on((ev) => { if (ev === 'focus-address') { input.current?.focus(); input.current?.select() } }), [])

  // Saved items appear at once; live search ideas follow after a short pause in typing.
  const ask = useCallback((q: string) => {
    const n = ++seq.current
    clearTimeout(timer.current)
    const get = (remote: boolean) => call<Suggestion[]>('suggest', q, remote).then((r) => { if (n === seq.current) { setList(r); onOpen(r.length > 0) } })
    setSel(-1)
    void get(false)
    if (q.trim()) timer.current = window.setTimeout(() => void get(true), 120)
  }, [onOpen])
  const close = () => { seq.current++; clearTimeout(timer.current); onOpen(false); setSel(-1) }
  const go = (s?: Suggestion) => {
    editing.current = false; close(); input.current?.blur()
    void (s && isPage(s) ? call('go', s.url) : call('navigate', s ? s.text : text))
  }
  const move = (d: number) => {
    let n = sel + d
    if (n < -1) n = list.length - 1
    if (n >= list.length) n = -1
    setSel(n)
    setText(n < 0 ? typed : isPage(list[n]) ? list[n].url : list[n].text)
  }
  const key = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter') { e.preventDefault(); go(sel >= 0 ? list[sel] : undefined) }
    else if (e.key === 'ArrowDown') { e.preventDefault(); if (open) move(1); else { setTyped(''); ask('') } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); if (open) move(-1) }
    else if (e.key === 'Escape') { e.stopPropagation(); if (open) close(); else { editing.current = false; setText(tab.display); input.current?.blur() } }
  }
  const { level, label, note } = tab.trust

  return <div className={'address' + (open ? ' open' : '')} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) { editing.current = false; close(); setText(tab.display) } }}>
    {level === 'none' ? <span className="site"><Icon name="search" size={15} /></span>
      : <button className={'site ' + level} title={note} aria-label={`Site information. ${note}`} onMouseDown={(e) => e.preventDefault()} onClick={onSite}><Icon name={{ known: 'trusted', secure: 'lock', danger: 'warn' }[level]} size={16} />{label}</button>}
    <input ref={input} value={text} aria-label="Search or enter address" placeholder="Search or enter address" spellCheck={false}
      role="combobox" aria-expanded={open} aria-controls="hints" aria-autocomplete="list" aria-activedescendant={sel >= 0 ? 'hint-' + sel : undefined}
      onFocus={(e) => { beforeOpen(); e.target.select(); editing.current = true; setTyped('') }}
      onClick={() => { if (!open && !typed) ask('') }}
      onChange={(e) => { editing.current = true; setText(e.target.value); setTyped(e.target.value); ask(e.target.value) }}
      onKeyDown={key} />
    {children}
    {open && <ul id="hints" className="hints" role="listbox" aria-label="Suggestions">
      {!typed.trim() && <li className="hint-head" role="presentation">Recent</li>}
      {list.map((s, i) => <li key={s.kind + s.url} id={'hint-' + i} role="option" aria-selected={i === sel} className={i === sel ? 'sel' : ''} onMouseDown={(e) => { e.preventDefault(); if (e.button === 0) go(s) }}>
        {isPage(s) ? <Mark name={hostOf(s.url)} /> : <Icon name={ICON[s.kind]} size={16} />}
        <Hint text={s.text} q={isPage(s) ? '' : typed} />
        {s.sub && <span className="sub">{s.sub}</span>}
        {s.kind === 'recent' && <button className="tiny" tabIndex={-1} aria-label={`Remove ${s.text}`} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); void call('suggest:forget', s.text).then(() => ask(typed)) }}><Icon name="close" size={13} /></button>}
      </li>)}
    </ul>}
  </div>
}

/** The typed part stays regular and the suggested rest is bold, so what is new stands out. */
export function Hint({ text, q }: { text: string; q: string }) {
  const t = q.trim()
  if (!t || !text.toLowerCase().startsWith(t.toLowerCase())) return <span className="txt">{text}</span>
  return <span className="txt">{text.slice(0, t.length)}<b>{text.slice(t.length)}</b></span>
}
