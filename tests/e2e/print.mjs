// The print preview: opens from Ctrl+P and from a site's own print button, shows the pages, follows the choices and saves a PDF.
import http from 'http'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { OUT, sleep, start, suite, until } from './helpers.mjs'

const page = `<!doctype html><title>Three pages</title><style>section{height:90vh;page-break-after:always;font:40px sans-serif}</style>
<button id="p" onclick="window.print()">Print this</button><section>One</section><section>Two</section><section>Three</section>`
const server = http.createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end(page) }).listen(0, '127.0.0.1')
await new Promise((r) => server.once('listening', r))
const base = `http://127.0.0.1:${server.address().port}`

const t = suite('print'), b = await start()
const st = () => b.main('return w.preview && { ...w.preview.state }')
const ready = () => until(async () => { const s = await st(); return s && !s.busy && s })
const ui = (js) => b.ui(js)

await b.go(base + '/')
await b.main('w.printPreview()')
let s = await ready()
t.ok(s?.pages === 3, 'Ctrl+P opens the preview with every page', JSON.stringify(s && { pages: s.pages, error: s.error }))
t.ok(await until(() => b.main(`return w.preview.view.webContents.getURL().includes('.pdf')`)), 'the pages are shown in the preview')
t.ok(await until(() => ui(`!!document.querySelector('.print-back') && document.querySelector('.print-side h2').textContent === 'Print'`)), 'the print dialog is shown')
t.ok(s?.printers.length > 0 && (s.options.dest === 'pdf' || s.printers.some((p) => p.name === s.options.dest)), 'printers are listed and one is chosen', s?.printers.map((p) => p.label).join(', '))
await sleep(1200)
const shot = async (name) => {
  writeFileSync(join(OUT, `${name}-ui.png`), Buffer.from(await b.main(`return (await w.ui.webContents.capturePage()).toPNG().toString('base64')`), 'base64'))
  writeFileSync(join(OUT, `${name}-pages.png`), Buffer.from(await b.main(`return (await w.preview.view.webContents.capturePage()).toPNG().toString('base64')`), 'base64'))
}
await shot('print')

await ui(`rapid.call('print:set', { pages: '2-3' })`)
s = await until(async () => { const x = await st(); return x && !x.busy && x.pages === 2 && x })
t.ok(s, 'choosing pages 2-3 shows two pages')
await ui(`rapid.call('print:set', { pages: '7' })`)
s = await until(async () => { const x = await st(); return x && !x.busy && x.error && x })
t.ok(s?.error, 'a page that is not there is reported', s?.error)
await ui(`rapid.call('print:set', { pages: 'abc' })`)
s = await until(async () => { const x = await st(); return x && x.error.includes('1-5') && x })
t.ok(s, 'text that is not pages is reported')
await ui(`rapid.call('print:set', { pages: '', layout: 'landscape', headers: true, background: true, scale: 75, paper: 'Letter', margins: 'none' })`)
s = await until(async () => { const x = await st(); return x && !x.busy && !x.error && x.options.layout === 'landscape' && x })
t.ok(s && s.pages >= 3, 'landscape, scale, paper, margins, headers and backgrounds make a new preview', JSON.stringify(s?.options))
await ui(`rapid.call('print:set', { color: false })`); await sleep(400)
t.ok(await b.main(`return w.preview.view.webContents.executeJavaScript('document.documentElement.style.filter')`) === 'grayscale(1)', 'black and white greys the preview')
await ui(`rapid.call('print:set', { color: true, layout: 'portrait', headers: false, background: false, scale: 100, paper: 'A4', margins: 'default' })`)

// Save as PDF
const file = join(mkdtempSync(join(tmpdir(), 'rapid-pdf-')), 'out.pdf')
await b.app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }) }, file)
await ui(`rapid.call('print:set', { dest: 'pdf' })`)
await ready()
await ui(`rapid.call('print:go')`)
t.ok(await until(() => existsSync(file) && readFileSync(file).subarray(0, 4).toString() === '%PDF'), 'Save as PDF writes the file')
t.ok(await until(async () => !(await st())), 'the preview closes after saving')
t.ok(await until(() => ui(`!document.querySelector('.print-back')`)), 'the dialog is gone')

// The site's own print button
t.ok(await b.page(`String(window.print)`) === 'function print() { [native code] }', 'window.print looks like the normal one to the site')
await b.page(`document.getElementById('p').click()`)
t.ok(await until(async () => !!(await st())), "a site's print button opens the preview")
await until(() => ui(`!!document.querySelector('.print-back')`))
await ui(`rapid.call('print:set', { dest: arg })`.replace('arg', JSON.stringify((await st()).printers[0]?.name ?? 'pdf')))
await ui(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))`)
t.ok(await until(async () => !(await st())), 'Escape closes it')
await b.main('w.printPreview(true)')
t.ok((await ready())?.options.dest === 'pdf', 'Save as PDF from the menu starts with that choice')
await ui(`rapid.call('print:close')`)

await b.close(); server.close(); t.end()
