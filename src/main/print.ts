import { dialog, WebContentsView, type BaseWindow, type WebContents } from 'electron'
import { mkdirSync, rmSync } from 'fs'
import { writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { randomBytes } from 'crypto'
import type { PrintOptions, PrintState } from '../shared/types'

const PAPERS = ['A4', 'A3', 'A5', 'Letter', 'Legal', 'Tabloid'] as const
const RANGES = /^\s*\d+(\s*-\s*\d+)?(\s*,\s*\d+(\s*-\s*\d+)?)*\s*$/
/** The choices from the last print, so the next one starts the same way. */
let last: PrintOptions = { dest: '', copies: 1, layout: 'portrait', color: true, pages: '', paper: 'A4', margins: 'default', scale: 100, headers: false, background: false, duplex: 'simplex', perSheet: 1 }

/** Keeps only known choices with sensible values. */
export function cleanPrintPatch(p: Record<string, unknown>): Partial<PrintOptions> {
  const o: Partial<PrintOptions> = {}
  if (typeof p.dest === 'string') o.dest = p.dest.slice(0, 300)
  if (Number.isInteger(p.copies)) o.copies = Math.max(1, Math.min(99, p.copies as number))
  if (p.layout === 'portrait' || p.layout === 'landscape') o.layout = p.layout
  if (typeof p.color === 'boolean') o.color = p.color
  if (typeof p.pages === 'string') o.pages = p.pages.slice(0, 200)
  if (PAPERS.includes(p.paper as never)) o.paper = p.paper as PrintOptions['paper']
  if (p.margins === 'default' || p.margins === 'none' || p.margins === 'minimum') o.margins = p.margins
  if (Number.isFinite(p.scale)) o.scale = Math.max(10, Math.min(200, Math.round(p.scale as number)))
  if (typeof p.headers === 'boolean') o.headers = p.headers
  if (typeof p.background === 'boolean') o.background = p.background
  if (p.duplex === 'simplex' || p.duplex === 'longEdge' || p.duplex === 'shortEdge') o.duplex = p.duplex
  if ([1, 2, 4, 6, 9, 16].includes(p.perSheet as number)) o.perSheet = p.perSheet as number
  return o
}
/** "1-3, 5" as the page ranges each print call wants; null when the text is not a list of pages. */
export function parseRanges(text: string): { from: number; to: number }[] | null {
  if (!text.trim()) return []
  if (!RANGES.test(text)) return null
  const out = text.split(',').map((part) => { const [a, b = a] = part.split('-').map((x) => Number(x.trim())); return { from: Math.min(a, b), to: Math.max(a, b) } })
  return out.every((r) => r.from >= 1) ? out : null
}
const countPages = (pdf: Buffer) => (pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length

const HEAD = '<div style="font-size:8px;width:100%;display:flex;justify-content:space-between;padding:0 10mm;color:#444"><span class="date"></span><span class="title"></span><span></span></div>'
const FOOT = '<div style="font-size:8px;width:100%;display:flex;justify-content:space-between;padding:0 10mm;color:#444"><span class="url"></span><span><span class="pageNumber"></span>/<span class="totalPages"></span></span></div>'

interface Host { base: BaseWindow; push(): void; closePreview(): void }

/**
 * The print preview: the page is turned into a PDF with the chosen settings and shown beside them,
 * then sent to a printer or saved. Each change makes a new preview.
 */
export class PrintPreview {
  state: PrintState
  readonly view: WebContentsView
  private pdf: Buffer | null = null
  private file = ''
  private job = 0
  private timer: NodeJS.Timeout | null = null
  private dir = join(tmpdir(), 'rapid-print')

  constructor(readonly target: WebContents, private host: Host, toPdf: boolean) {
    this.state = { title: target.getTitle() || 'Page', options: { ...last, dest: toPdf ? 'pdf' : last.dest, pages: '' }, printers: [], pages: 0, busy: true, printing: false, error: '' }
    this.view = new WebContentsView({ webPreferences: { partition: 'rapid-print', sandbox: true, contextIsolation: true, plugins: true, javascript: true, spellcheck: false } })
    this.view.setBackgroundColor('#00000000')
    const wc = this.view.webContents
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-navigate', (e) => e.preventDefault())
    wc.on('did-finish-load', () => this.tint())
    mkdirSync(this.dir, { recursive: true })
    target.once('destroyed', () => this.host.closePreview())
    void target.getPrintersAsync().then((list) => {
      const printers = list.map((p) => ({ name: p.name, label: p.displayName || p.name }))
      const def = list.find((p) => (p as { isDefault?: boolean }).isDefault)?.name ?? printers[0]?.name ?? 'pdf'
      const dest = this.state.options.dest
      this.state.printers = printers
      if (dest !== 'pdf' && !printers.some((p) => p.name === dest)) this.state.options.dest = def
      this.host.push()
    }).catch(() => { this.state.options.dest = 'pdf'; this.host.push() })
    this.render()
  }

  setArea(r: { x: number; y: number; width: number; height: number }) {
    const n = (v: unknown) => Math.max(0, Math.round(Number(v) || 0))
    this.view.setBounds({ x: n(r.x), y: n(r.y), width: n(r.width), height: n(r.height) })
  }
  set(patch: Partial<PrintOptions>) {
    const before = this.state.options
    this.state.options = { ...before, ...patch }
    last = { ...this.state.options }
    const looks = (['layout', 'pages', 'paper', 'margins', 'scale', 'headers', 'background'] as const).some((k) => k in patch && patch[k] !== before[k])
    if (looks) { clearTimeout(this.timer!); this.state.busy = true; this.timer = setTimeout(() => this.render(), 300) }
    if ('color' in patch) this.tint()
    this.host.push()
  }
  /** Black and white is shown by greying the preview; the printer itself prints without colour. */
  private tint() { void this.view.webContents.executeJavaScript(`document.documentElement.style.filter=${JSON.stringify(this.state.options.color ? '' : 'grayscale(1)')}`).catch(() => {}) }

  private async render() {
    const job = ++this.job, o = this.state.options, ranges = parseRanges(o.pages)
    if (!ranges) { this.state = { ...this.state, busy: false, error: 'Type pages like 1-5, 8, 11-13' }; this.host.push(); return }
    try {
      const pdf = await this.target.printToPDF({
        landscape: o.layout === 'landscape', printBackground: o.background, scale: o.scale / 100, pageSize: o.paper,
        ...(o.margins !== 'default' && { margins: o.margins === 'none' ? { top: 0, bottom: 0, left: 0, right: 0 } : { top: 0.25, bottom: 0.25, left: 0.25, right: 0.25 } }),
        pageRanges: ranges.map((r) => `${r.from}-${r.to}`).join(','),
        displayHeaderFooter: o.headers, headerTemplate: HEAD, footerTemplate: FOOT,
      })
      if (job !== this.job) return
      const file = join(this.dir, randomBytes(8).toString('hex') + '.pdf')
      await writeFile(file, pdf)
      if (job !== this.job) { rmSync(file, { force: true }); return }
      const old = this.file
      this.pdf = pdf; this.file = file
      this.state = { ...this.state, pages: countPages(pdf), busy: false, error: '' }
      this.host.push()
      await this.view.webContents.loadURL(pathToFileURL(file).href + '#toolbar=0&navpanes=0&view=Fit').catch(() => {})
      if (old) rmSync(old, { force: true })
    } catch (e) {
      if (job !== this.job) return
      const m = String((e as Error).message)
      this.state = { ...this.state, busy: false, error: /range|exceed|page/i.test(m) ? 'Those pages are not in this document' : 'The preview could not be made: ' + m.slice(0, 120) }
      this.host.push()
    }
  }

  async print() {
    const o = this.state.options, ranges = parseRanges(o.pages)
    if (this.state.busy || this.state.printing || !ranges || this.state.error) return
    if (o.dest === 'pdf') {
      if (!this.pdf) return
      const { filePath } = await dialog.showSaveDialog(this.host.base, { defaultPath: this.state.title.replace(/[<>:"/\\|?*]/g, '_').slice(0, 100) + '.pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] })
      if (!filePath) return
      try { await writeFile(filePath, this.pdf); this.host.closePreview() } catch (e) { this.state.error = 'Could not save: ' + (e as Error).message; this.host.push() }
      return
    }
    this.state.printing = true; this.host.push()
    this.target.print({
      silent: true, deviceName: o.dest, copies: o.copies, collate: true, color: o.color, landscape: o.layout === 'landscape',
      printBackground: o.background, margins: { marginType: o.margins === 'minimum' ? 'printableArea' : o.margins },
      scaleFactor: o.scale, pagesPerSheet: o.perSheet, duplexMode: o.duplex, pageSize: o.paper,
      ...(ranges.length && { pageRanges: ranges.map((r) => ({ from: r.from - 1, to: r.to - 1 })) }),
      ...(o.headers && { header: this.state.title, footer: this.target.getURL() }),
    }, (ok, why) => {
      if (ok || why === 'cancelled') { this.host.closePreview(); return }
      this.state = { ...this.state, printing: false, error: 'The printer did not take the job: ' + why }
      this.host.push()
    })
  }
  /** Windows' own dialog, for printer settings this preview does not offer. */
  system() { this.host.closePreview(); this.target.print({ silent: false, printBackground: this.state.options.background }) }

  dispose() {
    this.job++
    clearTimeout(this.timer!)
    if (!this.view.webContents.isDestroyed()) this.view.webContents.close()
    if (this.file) rmSync(this.file, { force: true })
  }
}
