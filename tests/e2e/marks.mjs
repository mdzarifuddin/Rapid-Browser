// The bookmarks bar never cuts an icon, folders start closed, and logos come without opening the site first.
import { start, suite, sleep, until } from './helpers.mjs'
const t = suite('marks'), b = await start()
await b.main(`const s = w.ctx.store, f = s.addBookmark('Work', null), g = s.addBookmark('Inner', null, f)
  s.addBookmark('GitHub', 'https://github.com/', f); s.addBookmark('Wikipedia', 'https://www.wikipedia.org/', g)
  for (const [n, u] of [['YouTube','https://www.youtube.com/'],['Stack Overflow','https://stackoverflow.com/'],['BBC News','https://www.bbc.com/news'],['Python documentation','https://www.python.org/'],['MDN Web Docs','https://developer.mozilla.org/'],['npm','https://www.npmjs.com/'],['Prothom Alo','https://www.prothomalo.com/'],['Reddit','https://www.reddit.com/'],['Microsoft','https://www.microsoft.com/'],['Apple','https://www.apple.com/']]) s.addBookmark(n, u)
  T.settings.update({ bookmarkBar: true }); w.ui.webContents.reload()`)
await sleep(2500)
const cut = `(() => { const f = document.querySelector('.marks .fit').getBoundingClientRect(); const l = [...document.querySelectorAll('.marks .fit > button')].map((x) => x.getBoundingClientRect()); const seen = l.filter((r) => r.top < f.bottom - 1); return { all: l.length, seen: seen.length, cut: seen.filter((r) => r.right > f.right + 1 || r.bottom > f.bottom + 1).length } })()`
for (const width of [1280, 900, 560]) { await b.main('w.base.setSize(arg, 800)', width); await sleep(500); const r = await b.ui(cut); t.ok(r.seen > 0 && r.cut === 0, `whole icons at ${width} wide`, `${r.seen} of ${r.all} shown`) }
await b.main('w.base.setSize(1280, 800)'); await sleep(300)
const icons = await until(async () => { const n = await b.main('return Object.keys(w.ctx.store.icons()).length'); return n >= 5 && n }, 25000)
t.ok(icons, 'logos arrive for sites never opened', JSON.stringify(await b.main('return Object.keys(w.ctx.store.icons())')))
t.ok(await until(() => b.ui(`document.querySelectorAll('.marks .fit img').length >= 5`)), 'and are drawn in the bar')
await b.ui(`document.querySelector('.rest > .ic').click()`); await sleep(400)
const menu = () => b.ui(`[...document.querySelectorAll('.panel.folder .item')].map((x) => x.querySelector('.txt').textContent)`)
t.ok(!(await menu()).includes('GitHub'), 'menu folders start closed')
await b.ui(`document.querySelector('.panel.folder .item.head').click()`); await sleep(200)
t.ok((await menu()).includes('GitHub') && !(await menu()).includes('Wikipedia'), 'a click opens one folder'); await b.shot('marks-menu')
await b.ui(`document.querySelector('.catch').dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`)
await b.go('rapid://bookmarks/'); await sleep(1000)
const text = () => b.page('document.body.innerText')
t.ok(!(await text()).includes('GitHub'), 'page folders start closed')
await b.page(`document.querySelector('.fold').click()`); await sleep(300)
t.ok((await text()).includes('GitHub'), 'a click opens it'); await b.shot('marks-page')
await b.go('rapid://history/'); await b.go('rapid://bookmarks/'); await sleep(800)
t.ok((await text()).includes('GitHub'), 'an opened folder stays open')
// The bar is filled, not only five, and both the bar and the page can be put in order by dragging.
await b.main('w.base.setSize(1280, 800)'); await sleep(400)
const names = (sel) => `[...document.querySelectorAll('${sel}')].map((x) => x.textContent)`
const drag = (sel, from, to, x, y) => `(async () => { const l = [...document.querySelectorAll('${sel}')], f = l.find((e) => e.textContent.includes('${from}')), g = l.find((e) => e.textContent.includes('${to}')), r = g.getBoundingClientRect(), d = new DataTransfer()
  const go = (e, t) => { e.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: d, clientX: r.left + r.width * ${x}, clientY: r.top + r.height * ${y} })); return new Promise((k) => setTimeout(k, 60)) }
  await go(f, 'dragstart'); await go(g, 'dragover'); await go(g, 'drop'); await go(f, 'dragend') })()`
const full = await b.ui(cut), room = await b.ui(`(() => { const f = document.querySelector('.marks .fit').getBoundingClientRect(), l = [...document.querySelectorAll('.marks .fit > button')].map((x) => x.getBoundingClientRect()).filter((r) => r.top < f.bottom - 1); return Math.round(f.right - l.at(-1).right) })()`)
t.ok(full.seen > 5 && (room < 165 || full.seen === full.all), 'the bar is filled', `${full.seen} of ${full.all}, ${room} px left`)
const bar = '.marks .fit > button', last = (await b.ui(names(bar))).at(-1), first = (await b.ui(names(bar)))[0]
await b.ui(drag(bar, last, first, 0.1, 0.5)); t.ok(await until(async () => (await b.ui(names(bar)))[0] === last, 4000), 'dragging moves a bookmark to the front', last)
await b.go('https://example.com/'); await sleep(800); t.ok((await b.ui(names(bar)))[0] === last, 'and the bar keeps that order'); await b.shot('marks-bar')
await b.go('rapid://bookmarks/'); await sleep(800)
const line = 'main .line', pos = async (n) => (await b.page(names(line))).findIndex((x) => x.includes(n))
await b.page(drag(line, 'Reddit', 'YouTube', 0.5, 0.1)); t.ok(await until(async () => await pos('Reddit') === await pos('YouTube') - 1, 4000), 'dragging on the page changes the order')
await b.page(drag(line, 'Reddit', 'Work', 0.5, 0.5)); t.ok(await until(() => b.main(`const l = w.ctx.store.bookmarks(), f = l.find((x) => x.title === 'Work'); return l.find((x) => x.title === 'Reddit').parent === f.id`), 4000), 'dropping on a folder puts it inside')
await b.main(`const s = w.ctx.store, l = s.bookmarks(), f = l.find((x) => x.title === 'Work'), g = l.find((x) => x.title === 'Inner'); s.moveBookmark(f.id, g.id, null)`)
t.ok(await b.main(`return w.ctx.store.bookmarks().find((x) => x.title === 'Work').parent === 0`), 'a folder cannot go inside itself')
t.end(); await b.close()
