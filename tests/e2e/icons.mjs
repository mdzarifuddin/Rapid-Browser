// Presses every icon in the toolbar, menu and new tab page with real mouse events and checks that each one does something.
import { createServer } from 'http'
import { sleep, start, suite, until } from './helpers.mjs'
const t = suite('icons'), b = await start()
const site = createServer((q, r) => r.setHeader('content-type', 'text/html').end(`<title>${q.url}</title><p>needle ${q.url}</p>`)).listen(4391)
const at = (js) => `(()=>{const e=${js};if(!e)return null;const r=e.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2,h=document.elementFromPoint(x,y);return {x,y,free:e.contains(h),off:!!e.disabled}})()`
const press = async (where, js, button = 'left') => {
  const p = await (where === 'ui' ? b.ui : b.page)(at(js)); if (!p || !p.free || p.off) return p ? 'covered or disabled' : 'missing'
  await b.main(`const c=${where === 'ui' ? 'w.ui.webContents' : 'w.active.wc'};for(const type of ['mouseMove','mouseDown','mouseUp'])c.sendInputEvent({type,x:${Math.round(p.x)},y:${Math.round(p.y)},button:'${button}',clickCount:1})`)
}
const btn = (label) => `document.querySelector('header [aria-label^="${label}"]')`
const check = async (name, where, js, done, ms = 3500) => { const bad = await press(where, js), ok = !bad && await until(done, ms); t.ok(ok, name, bad || (ok ? '' : 'nothing happened')); return ok }
const url = () => b.main('return w.active.url'), shows = (sel) => () => b.ui(`!!document.querySelector('${sel}')`)
const shut = async () => { await b.ui(`document.querySelector('.catch')?.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))`); await until(async () => !(await shows('.catch')())) }
const base = 'http://localhost:4391/'

await until(() => b.ui(`!!document.querySelector('header')`)); await b.go(base + 'one'); await b.go(base + 'two')
await check('back', 'ui', btn('Back'), async () => (await url()).endsWith('/one') && !(await b.main('return w.active.loading')))
await check('forward', 'ui', btn('Forward'), async () => (await url()).endsWith('/two'))
await b.main('w.active.wc.executeJavaScript("window.old=1")')
await check('reload', 'ui', btn('Reload'), async () => (await b.page('window.old===undefined')))
await check('bookmark', 'ui', btn('Bookmark this'), () => b.main('return w.ctx.store.isBookmarked(w.active.url)'))
for (const [name, label, sel] of [['shield', 'Shield', '[aria-label="Rapid Shield"].panel'], ['VPN', 'VPN', '.panel[aria-label=VPN]'], ['extensions', 'Extensions', '.panel[aria-label=Extensions]'], ['profile', 'Profile', '.panel[aria-label=Profiles]'], ['menu', 'Menu', '.panel.menu'], ['all bookmarks', 'All bookmarks', '.panel.folder']]) {
  await check(name, 'ui', btn(label), shows(sel)); t.ok(await b.main('return w.base.contentView.children.at(-1)===w.ui'), name + ' panel is in front of the page'); await shut()
}
await check('one panel straight to another', 'ui', btn('Shield'), shows('.panel')); await check('... second icon works at once', 'ui', btn('Menu'), shows('.panel.menu')); await shut()
const pageTab = (p) => async () => (await url()).startsWith(`rapid://${p}`)
await check('downloads', 'ui', btn('Downloads'), pageTab('downloads'))
const menu = async (text, done) => { await b.go(base + 'two'); await press('ui', btn('Menu')); await until(shows('.panel.menu')); await sleep(80); return check('menu: ' + text, 'ui', `[...document.querySelectorAll('.menu .item')].find(e=>e.textContent.startsWith('${text}'))`, done) }
for (const p of ['Bookmarks', 'History', 'Downloads', 'Extensions', 'Settings']) await menu(p, pageTab(p.toLowerCase()))
let n = await b.main('return w.tabs.length'); await menu('New tab', async () => (await b.main('return w.tabs.length')) === n + 1 || (await b.main('return w.tabs.length')) > n)
await menu('Show bookmarks bar', () => b.main('return !T.settings.s.bookmarkBar')); await b.main('T.settings.update({bookmarkBar:true})')
await menu('Find in page', shows('.find')); await check('close find', 'ui', btn('Close find'), async () => !(await shows('.find')()))
await press('ui', btn('Menu')); await until(shows('.panel.menu'))
await check('zoom in', 'ui', `document.querySelector('.menu [aria-label="Zoom in"]')`, async () => /110%/.test(await b.ui('document.querySelector(".menu").textContent')))
await check('zoom out', 'ui', `document.querySelector('.menu [aria-label="Zoom out"]')`, async () => /100%/.test(await b.ui('document.querySelector(".menu").textContent')))
await check('dark theme', 'ui', `[...document.querySelectorAll('.menu .seg button')].find(e=>e.textContent==='Dark')`, () => b.main(`return T.settings.s.theme==='dark'`)); await b.main(`T.settings.update({theme:'system'})`); await shut()
n = await b.main('return w.tabs.length'); await check('new tab', 'ui', btn('New tab'), async () => (await b.main('return w.tabs.length')) === n + 1)
n++; await check('close tab', 'ui', `document.querySelector('.tab.active [aria-label="Close tab"]')`, async () => (await b.main('return w.tabs.length')) === n - 1)

const fresh = async () => { await b.go('rapid://newtab/'); await until(() => b.page(`!!document.querySelector('.tiles li')`)); await sleep(150) }
for (const p of ['Settings', 'History', 'Bookmarks', 'Downloads']) { await fresh(); await check('new tab page: ' + p, 'page', `document.querySelector('.newtab nav [aria-label=${p}]')`, pageTab(p.toLowerCase())) }
await fresh(); await check('recent site', 'page', `document.querySelector('.tiles li button')`, async () => (await url()).startsWith(base))
await fresh(); await check('remove recent site', 'page', `document.querySelector('.gone')`, () => b.page(`!document.querySelector('.tiles li')`))
await b.go('https://www.wikipedia.org/'); await check('site information', 'ui', btn('Site information'), shows('.sitepanel')); await shut()
site.close(); site.closeAllConnections(); await b.close(); t.end()
