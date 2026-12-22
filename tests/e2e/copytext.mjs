// Text can be selected, copied and right-clicked on a site that tries to stop all three.
import http from 'http'
import { sleep, start, suite, until } from './helpers.mjs'

const page = `<!doctype html><style>body{user-select:none;-webkit-user-select:none}</style>
<body oncopy="return false" onselectstart="return false"><p id="t" style="font-size:30px">Copy me if you can</p><input id="i" value="field text">
<script>
document.addEventListener('contextmenu', (e) => { e.preventDefault(); window.blockedMenu = true })
document.addEventListener('copy', (e) => { e.preventDefault(); e.clipboardData.setData('text/plain', 'Read more at example.com'); window.changedCopy = true })
document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.key === 'c') { e.preventDefault(); window.blockedKeys = true } })
document.getElementById('i').addEventListener('copy', () => { window.fieldHandler = true })
document.oncontextmenu = () => false
</script>`
const server = http.createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end(page) }).listen(0, '127.0.0.1')
await new Promise((r) => server.once('listening', r))
const t = suite('copytext'), b = await start()
await b.go(`http://127.0.0.1:${server.address().port}/`); await sleep(300)

t.ok(await b.page(`getComputedStyle(document.getElementById('t')).userSelect`) === 'text', 'text can be selected although the site turned that off')
await b.app.evaluate(async ({ clipboard }) => { await clipboard.writeText('before') })
await b.page(`const r = document.createRange(); r.selectNodeContents(document.getElementById('t')); getSelection().removeAllRanges(); getSelection().addRange(r); 0`)
await b.main('w.active.wc.focus(); w.active.wc.copy()')
t.ok(await until(() => b.app.evaluate(async ({ clipboard }) => (await clipboard.readText()).trim() === 'Copy me if you can'), 3000), 'copying gives the text itself, not what the site wanted', await b.app.evaluate(async ({ clipboard }) => await clipboard.readText()))
t.ok(await b.page('!window.changedCopy'), "the site's copy blocker never ran")

await b.main(`w.active.wc.once('context-menu', () => { globalThis.menuShown = true }); globalThis.menuShown = false; const wc = w.active.wc; for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: 60, y: 30, button: 'right', clickCount: 1 })`)
t.ok(await until(() => b.main('return globalThis.menuShown'), 3000), 'right-click shows the menu although the site blocks it')
await b.main(`for (const type of ['keyDown', 'keyUp']) w.active.wc.sendInputEvent({ type, keyCode: 'C', modifiers: ['control'] })`)
await sleep(300)
t.ok(await b.page('!window.blockedKeys'), 'Ctrl+C reaches the browser')

await b.page(`document.getElementById('i').select(); 0`)
await b.main('w.active.wc.copy()'); await sleep(300)
t.ok(await b.page('window.fieldHandler === true'), "a typing field keeps the site's own copy handling")
await b.close(); server.close(); t.end()
