// Pop-ups a site opens by itself are never seen and are closed through the site's own button; boxes you open yourself stay.
import http from 'http'
import { sleep, start, suite, until } from './helpers.mjs'

const box = (id, inner) => `const m=document.createElement('div');m.id='${id}';m.style.cssText='position:fixed;left:50%;top:50%;width:420px;height:260px;margin:-130px 0 0 -210px;background:#fff;z-index:99999;box-shadow:0 0 0 100vmax #0008';m.innerHTML=${JSON.stringify(inner)};document.body.append(m);requestAnimationFrame(()=>{window.seen${id}=getComputedStyle(m).display})`
const pages = {
  '/news': `<p style="height:3000px">Article</p><script>setTimeout(()=>{document.body.style.overflow='hidden';${box('nl', '<h2>Get our newsletter</h2><input type=email placeholder=Email><button>Subscribe</button><button class="modal-close" aria-label="Close">×</button>')};document.querySelector('#nl .modal-close').onclick=()=>{window.closedBySite=true;document.getElementById('nl').remove()}},600)</script>`,
  '/mine': `<button id="open" style="position:absolute;left:20px;top:20px;width:200px;height:60px">Open settings</button><script>document.getElementById('open').onclick=()=>{${box('own', '<h2>Your settings</h2><button aria-label=Close>×</button>')}}</script>`,
  '/nox': `<script>setTimeout(()=>{${box('nox', '<h2>Please choose</h2><button>Yes</button><button>No</button>')}},500)</script>`,
  '/login': `<script>setTimeout(()=>{${box('login', '<h2>Sign in</h2><input type=password><button aria-label=Close>×</button>')}},500)</script>`,
  '/dialog': `<dialog id="d"><p>Join our club and save 10%</p><button onclick="window.closedBySite=true;this.closest('dialog').close()">No thanks</button></dialog><script>setTimeout(()=>document.getElementById('d').showModal(),500)</script>`,
}
const server = http.createServer((q, r) => { r.setHeader('content-type', 'text/html'); r.end('<!doctype html><body>' + (pages[q.url] ?? '')) }).listen(0, '127.0.0.1')
await new Promise((r) => server.once('listening', r))
const base = `http://127.0.0.1:${server.address().port}`
const t = suite('popups'), b = await start()

await b.go(base + '/news'); await sleep(1500)
t.ok(await b.page('window.seennl') === 'none', 'a newsletter pop-up is never drawn', await b.page('String(window.seennl)'))
t.ok(await b.page('window.closedBySite === true && !document.getElementById("nl")'), "the site's own close button is pressed for it")
t.ok(await b.page('getComputedStyle(document.body).overflowY !== "hidden"'), 'the page scrolls again')

await b.go(base + '/dialog'); await sleep(1500)
t.ok(await b.page('window.closedBySite === true && !document.getElementById("d").open'), 'a dialog element offering a deal is closed with "No thanks"')

await b.go(base + '/mine'); await sleep(400)
// A real click, as a person makes it.
await b.main(`const wc = w.active.wc; for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: 100, y: 50, button: 'left', clickCount: 1 })`)
t.ok(await until(() => b.page('!!document.getElementById("own")'), 3000), 'the click opened its box')
await sleep(800)
t.ok(await b.page('getComputedStyle(document.getElementById("own")).display === "block"'), 'a box you open yourself stays')

await b.go(base + '/nox'); await sleep(1200)
t.ok(await b.page('window.seennox === "block" && getComputedStyle(document.getElementById("nox")).display === "block"'), 'a box with no way to close it is left alone')
await b.go(base + '/login'); await sleep(1200)
t.ok(await b.page('getComputedStyle(document.getElementById("login")).display === "block"'), 'a sign-in box is left alone')

await b.main('T.settings.update({ quietPopups: false })')
await b.go(base + '/news'); await sleep(1500)
t.ok(await b.page('window.seennl === "block"'), 'with the setting off, pop-ups show as before')
await b.close(); server.close(); t.end()
