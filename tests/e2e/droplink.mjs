// Dropping a link from a page on the bookmarks bar or the star. The drop is sent to the toolbar as the page's drag would be.
import { start, sleep, suite, until } from './helpers.mjs'

const t = suite('droplink'), b = await start()
const drop = (sel, url, html, x) => b.ui(`(() => {
  const el = document.querySelector(${JSON.stringify(sel)}), r = el.getBoundingClientRect(), dt = new DataTransfer()
  dt.setData('text/uri-list', ${JSON.stringify(url)}); dt.setData('text/plain', ${JSON.stringify(url)}); dt.setData('text/html', ${JSON.stringify(html)})
  const at = { bubbles: true, cancelable: true, dataTransfer: dt, clientX: ${x ?? 'r.left + r.width / 2'}, clientY: r.top + r.height / 2 }
  const over = new DragEvent('dragover', at); el.dispatchEvent(over)
  el.dispatchEvent(new DragEvent('drop', at)); return over.defaultPrevented
})()`)
const marks = () => b.main('return w.ctx.store.bookmarks().filter((x) => x.url).map((x) => x.url + " | " + x.title)')
const bar = () => b.ui(`[...document.querySelectorAll('.marks .fit > button')].map((x) => x.dataset.url)`)

await until(() => b.ui(`!!document.querySelector('.marks')`))
t.ok(await b.ui(`document.querySelector('.marks .hint')?.textContent`) === 'Drag links here to bookmark them', 'an empty bar says links can be dropped on it')
t.ok(await drop('.marks', 'https://example.com/one', '<meta charset="utf-8"><a href="https://example.com/one">Example one</a>'), 'the bar accepts a dragged link')
t.ok(await until(async () => (await marks()).includes('https://example.com/one | Example one')), 'a link dropped on the bar is bookmarked with its text as the title', JSON.stringify(await marks()))
t.ok(await until(async () => (await bar())[0] === 'https://example.com/one'), 'it shows on the bar')
await sleep(500)
// Before the first one: drop on its left edge.
await drop('.marks', 'https://example.org/two', '<a href="https://example.org/two"><img alt="Two"></a>', `document.querySelector('.marks .fit > button').getBoundingClientRect().left + 2`)
t.ok(await until(async () => { const l = await bar(); return l[0] === 'https://example.org/two' && l[1] === 'https://example.com/one' }), 'it lands where it was dropped', JSON.stringify(await bar()))
await b.go('https://example.com/')
t.ok(await drop('[aria-label="Bookmark this page"]', 'https://example.net/three', ''), 'the star accepts a dragged link')
t.ok(await until(async () => (await marks()).includes('https://example.net/three | example.net')), 'a link dropped on the star is bookmarked, named after its site when it has no text', JSON.stringify(await marks()))
const before = (await marks()).length
await drop('.marks', 'https://example.com/one', '<a>again</a>')
await sleep(500)
t.ok((await marks()).length === before, 'dropping a link that is already bookmarked does not add it twice')
await drop('.marks', 'javascript:alert(1)', '')
await sleep(300)
t.ok((await marks()).length === before, 'only web addresses are bookmarked')
await b.shot('droplink')
await b.close(); t.end()
