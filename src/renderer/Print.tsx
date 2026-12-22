import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { call } from './api'
import { Icon } from './icons'
import type { PrintOptions, PrintState } from '../shared/types'

const set = (patch: Partial<PrintOptions>) => void call('print:set', patch)

/** The print preview: pages on the left, choices on the right, like Chrome's. */
export function PrintDialog({ p }: { p: PrintState }) {
  const area = useRef<HTMLDivElement>(null)
  const o = p.options, pdf = o.dest === 'pdf'
  const [pages, setPages] = useState(o.pages ? 'custom' : 'all'), [range, setRange] = useState(o.pages)
  const [more, setMore] = useState(false)
  useLayoutEffect(() => {
    const el = area.current
    if (!el) return
    const send = () => { const r = el.getBoundingClientRect(); void call('print:area', { x: r.left, y: r.top, width: r.width, height: r.height }) }
    const ro = new ResizeObserver(send); ro.observe(el); addEventListener('resize', send); send()
    return () => { ro.disconnect(); removeEventListener('resize', send) }
  }, [])
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); void call('print:close') } }
    addEventListener('keydown', f, true)
    return () => removeEventListener('keydown', f, true)
  }, [])
  const sheets = Math.ceil(p.pages / o.perSheet) * (pdf ? 1 : o.copies)
  const paper = pdf ? `${p.pages} ${p.pages === 1 ? 'page' : 'pages'}` : `${sheets} ${sheets === 1 ? 'sheet' : 'sheets'} of paper`
  const select = <K extends keyof PrintOptions>(k: K, label: string, opts: [PrintOptions[K], string][]) =>
    <label className="pfield"><span>{label}</span><select value={String(o[k])} onChange={(e) => set({ [k]: typeof o[k] === 'number' ? Number(e.target.value) : typeof o[k] === 'boolean' ? e.target.value === 'true' : e.target.value } as Partial<PrintOptions>)}>
      {opts.map(([v, t]) => <option key={String(v)} value={String(v)}>{t}</option>)}</select></label>

  return <div className="print-back" role="dialog" aria-modal="true" aria-label="Print">
    <div className="print">
      <div className="print-pages" ref={area}>{p.busy && <span className="spin" aria-label="Making the preview" />}</div>
      <form className="print-side" onSubmit={(e) => { e.preventDefault(); void call('print:go') }}>
        <div className="row between"><h2>Print</h2><span className="fine" role="status">{p.busy ? 'Loading preview…' : p.error ? '' : paper}</span></div>
        <label className="pfield"><span>Destination</span><select value={o.dest} onChange={(e) => set({ dest: e.target.value })}>
          {p.printers.map((x) => <option key={x.name} value={x.name}>{x.label}</option>)}<option value="pdf">Save as PDF</option></select></label>
        <label className="pfield"><span>Pages</span><select value={pages} onChange={(e) => { setPages(e.target.value); if (e.target.value === 'all') { setRange(''); set({ pages: '' }) } }}>
          <option value="all">All</option><option value="custom">Custom</option></select></label>
        {pages === 'custom' && <label className="pfield"><span /><input autoFocus aria-label="Pages to print" placeholder="e.g. 1-5, 8, 11-13" value={range} onChange={(e) => setRange(e.target.value)} onBlur={() => set({ pages: range })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); set({ pages: range }) } }} /></label>}
        {!pdf && <label className="pfield"><span>Copies</span><input type="number" min={1} max={99} value={o.copies} onChange={(e) => { const n = Math.round(Number(e.target.value)); if (n >= 1 && n <= 99) set({ copies: n }) }} /></label>}
        {select('layout', 'Layout', [['portrait', 'Portrait'], ['landscape', 'Landscape']])}
        {!pdf && select('color', 'Colour', [[true, 'Colour'], [false, 'Black and white']])}
        <button type="button" className="more" aria-expanded={more} onClick={() => setMore(!more)}>More settings<Icon name={more ? 'up' : 'down'} size={15} /></button>
        {more && <>
          {select('paper', 'Paper size', [['A4', 'A4'], ['Letter', 'Letter'], ['Legal', 'Legal'], ['A3', 'A3'], ['A5', 'A5'], ['Tabloid', 'Tabloid']])}
          {!pdf && select('perSheet', 'Pages per sheet', [[1, '1'], [2, '2'], [4, '4'], [6, '6'], [9, '9'], [16, '16']])}
          {select('margins', 'Margins', [['default', 'Default'], ['minimum', 'Minimum'], ['none', 'None']])}
          <label className="pfield"><span>Scale</span><select value={[100, 50, 75, 90, 110, 125, 150, 200].includes(o.scale) ? o.scale : 100} onChange={(e) => set({ scale: Number(e.target.value) })}>
            {[50, 75, 90, 100, 110, 125, 150, 200].map((s) => <option key={s} value={s}>{s === 100 ? 'Default (100%)' : s + '%'}</option>)}</select></label>
          {!pdf && select('duplex', 'Two-sided', [['simplex', 'Off'], ['longEdge', 'Flip on long edge'], ['shortEdge', 'Flip on short edge']])}
          <label className="pcheck"><input type="checkbox" checked={o.headers} onChange={(e) => set({ headers: e.target.checked })} />Headers and footers</label>
          <label className="pcheck"><input type="checkbox" checked={o.background} onChange={(e) => set({ background: e.target.checked })} />Background graphics</label>
          {!pdf && <button type="button" className="link" onClick={() => call('print:system')}>Print using the Windows dialog…</button>}
        </>}
        {p.error && <p className="error" role="alert">{p.error}</p>}
        <div className="grow" />
        <div className="row end">
          <button type="button" onClick={() => call('print:close')}>Cancel</button>
          <button className="primary" disabled={p.busy || p.printing || !!p.error || !p.pages}>{p.printing ? 'Printing…' : pdf ? 'Save' : 'Print'}</button>
        </div>
      </form>
    </div>
  </div>
}
