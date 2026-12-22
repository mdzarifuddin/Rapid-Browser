// Core behaviour against a local website, so results do not depend on the internet.
import http from 'http'
import { until, sleep, start, suite } from './helpers.mjs'

const t = suite('local')
const HTML = `<!doctype html><title>Local test</title><meta charset=utf-8><body><h1>Hello page</h1><p>needle one needle two</p>
<img id=a width=200 height=200><div id=bg style="width:200px;height:200px"></div><div id=host></div><img id=broken src="/missing.png">
<a id=pop href="/two" target=_blank>pop</a><a id=dl href="/file.exe" download>dl</a>
<script>const c=document.createElement('canvas');c.width=c.height=300;const x=c.getContext('2d');const g=x.createLinearGradient(0,0,300,300);g.addColorStop(0,'#4af');g.addColorStop(1,'#2a5');x.fillStyle=g;x.fillRect(0,0,300,300);x.fillStyle='#fff';x.fillRect(60,120,180,90);
a.src=c.toDataURL('image/jpeg');bg.style.backgroundImage='url('+c.toDataURL('image/png')+')';const s=host.attachShadow({mode:'open'});s.innerHTML='<img id=s width=100 height=100>';s.getElementById('s').src=c.toDataURL('image/png');</script>`
const server = http.createServer((q, r) => {
  if (q.url === '/file.exe') { r.setHeader('content-type', 'application/octet-stream'); r.setHeader('content-disposition', 'attachment; filename="rapid-e2e-test.exe"'); return r.end('test') }
  if (q.url === '/missing.png') { r.statusCode = 404; return r.end() }
  r.setHeader('content-type', 'text/html')
  if (q.url === '/adult') return r.end('<title>Free porn videos xxx tube</title><p>hot milf porn sex videos hentai blowjob porn</p>')
  if (q.url === '/cookie') { r.setHeader('set-cookie', 'who=first; path=/; max-age=9999'); return r.end('<title>c</title>ok') }
  if (q.url === '/hang') return r.end('<title>hang</title><script>setTimeout(()=>{for(;;);},300)</script>')
  r.end(q.url === '/two' ? '<title>Two</title>second' : HTML)
}).listen(0)
const base = `http://localhost:${server.address().port}`

const b = await start({ onboarded: false })
t.ok(await until(() => b.ui(`!!document.querySelector('#hello')`), 6000), 'welcome screen shows on first start')
await b.shot('welcome')
await b.main('T.settings.update({onboarded:true})')

// PIN
t.ok(await b.ui(`rapid.call('settings:update',{blur:false}).then(()=>0,e=>String(e).includes('PIN_REQUIRED'))`), 'family settings refuse to change without the PIN')
await b.ui(`rapid.call('settings:update',{family:false,familyDns:false,familyAllow:['pornhub.com','erome.com']})`)
t.ok(await b.main(`return T.familyBlock('erome.com')==='adult'&&T.familyBlock('pornhub.com')==='adult'`), 'nothing in the settings can turn adult blocking off')
const code = await b.ui(`rapid.call('pin:set','2468')`)
t.ok(/^[0-9A-F]{5}(-[0-9A-F]{5}){3}$/.test(code), 'PIN creation returns a recovery code')
await b.ui(`rapid.call('pin:lock')`)
t.ok(await b.ui(`rapid.call('pin:set','1111').then(()=>0,()=>1)`), 'a locked PIN cannot be replaced')
t.ok(await b.ui(`rapid.call('pin:unlock','${code}').then(r=>r.ok)`), 'recovery code unlocks')
await b.ui(`rapid.call('pin:lock')`)
t.ok(await b.ui(`(async()=>{let r;for(let i=0;i<5;i++)r=await rapid.call('pin:unlock','0000');const z=await rapid.call('pin:unlock','2468');return !r.ok&&r.wait>0&&!z.ok})()`), 'five wrong PINs start a wait')
await b.main('T.settings.data.retryAt=0;T.settings.data.fails=0')

// Page, isolation, blur (off by default, turned on here)
await b.main('T.settings.s.blur=true')
await b.go(base + '/')
t.ok(await b.page(`document.title==='Local test' && typeof rapid==='undefined' && typeof require==='undefined' && typeof process==='undefined'`), 'websites get no browser or Node access')
const blurOf = (sel) => b.page(`getComputedStyle(${sel}).filter.includes('blur')`)
const cleared = await until(async () => !(await blurOf('document.getElementById("a")')), 25000)
t.ok(cleared, 'a safe picture becomes clear')
t.ok(await until(async () => !(await blurOf('host.shadowRoot.getElementById("s")'))), 'pictures inside web components become clear')
t.ok(await until(async () => !(await blurOf('bg'))), 'safe background pictures become clear')
t.ok(await blurOf('document.getElementById("broken")'), 'a picture that cannot be checked stays blurred')
await b.page(`{const i=new Image();i.id='n';i.width=100;i.height=100;i.setAttribute([...a.attributes].map(x=>x.name).find(n=>/^r[0-9a-f]{16}k$/.test(n))||'x','');document.body.append(i)}`)
await b.main(`T.settings.s.blurLevel='normal'`)
// Pretend the model found adult content, to prove an unsafe verdict keeps the blur.
await b.main(`const {isUnsafe}=T; T.classifier.run=async()=>({porn:.95,hentai:0,sexy:0})`)
await b.page(`{const c=document.createElement('canvas');c.width=c.height=200;c.getContext('2d').fillRect(9,9,90,90);const i=new Image();i.id='u';i.src=c.toDataURL();document.body.append(i)}`)
await sleep(1500)
t.ok(await blurOf('document.getElementById("u")'), 'a picture scored as adult stays blurred, also in web components')
await b.shot('local')

// Block by words and by name
await b.go(base + '/adult')
t.ok(await until(async () => (await b.url()).startsWith('rapid://blocked')), 'an unknown page full of adult words is blocked')
await b.go('https://www.pornhub.com/')
t.ok(await until(async () => (await b.url()).startsWith('rapid://blocked')), 'a listed adult site is blocked')
await sleep(300); await b.shot('blocked')

// Website cannot open internal pages
await b.go(base + '/')
await b.page(`location.href='rapid://settings/'`).catch(() => {})
await sleep(600)
t.ok((await b.url()).startsWith(base), 'websites cannot open settings')

// Tabs, popups
await b.page('0').catch(() => {})
await b.main('w.active.lastInput=0')
await b.page(`window.open('/two','','width=300,height=300')`).catch(() => {})
await sleep(300)
t.ok(await b.main('return w.tabs.length===1'), 'popups without a click are blocked')
await b.main('w.active.lastInput=Date.now()')
await b.page(`window.pw=window.open('/two');0`)
t.ok(await until(() => b.main(`return w.tabs.length===2 && w.active.title==='Two'`)), 'links open in a new tab')
t.ok(await b.page('!!window.opener'), 'popup keeps its opener, which sign-in windows need')
await b.main('w.close(w.activeId)'); await b.main('w.reopen()')
t.ok(await until(() => b.main(`return w.active.title==='Two'`)), 'closed tab reopens')
await b.main('w.close(w.activeId)')

// Find
await b.main('w.openFind()'); await b.main(`w.findNext('needle')`)
t.ok(await until(() => b.main('return w.find.total===2')), 'find in page counts matches')
await b.main('w.closeFind()')

// Bookmark, suggestions
await b.ui(`rapid.call('bookmark:toggle')`)
await b.main(`w.ctx.store.addSearch('dhaka weather');w.ctx.store.addSearch('sex video')`)
const sug = await b.ui(`rapid.call('suggest','',false)`)
t.ok(sug.some((s) => s.kind === 'recent' && s.text === 'dhaka weather') && !sug.some((s) => s.text === 'sex video'), 'recent searches appear, adult ones do not')
t.ok(await until(() => b.ui(`document.querySelectorAll('.marks .fit > button').length>0&&!!document.querySelector('.marks .rest')`), 3000), 'the bookmarks bar shows under the address')
await b.main(`for(let i=0;i<9;i++){w.ctx.store.addBookmark('Mark '+i,'https://mark'+i+'.example/');for(let n=0;n<i;n++)w.ctx.store.visit('https://mark'+i+'.example/','Mark '+i)}`)
const five = await b.ui(`rapid.call('bar').then(x=>x.map(y=>y.title).join())`)
t.ok(five.startsWith('Mark 8,Mark 7,Mark 6,Mark 5,Mark 4,Mark 3') && five.includes('Mark 0'), 'the most used bookmarks come first and all are in the bar', five)
await b.ui(`rapid.call('settings:update',{bookmarkBar:false})`)
t.ok(await until(() => b.ui(`!document.querySelector('.marks')`), 2000), 'the bookmarks bar can be hidden'); await b.ui(`rapid.call('settings:update',{bookmarkBar:true})`)
t.ok((await b.ui(`rapid.call('suggest','local',false)`)).some((s) => s.kind === 'bookmark'), 'bookmarks appear in hints')

// Download
await b.main('w.active.lastInput=Date.now()')
await b.page(`dl.click()`)
const dl = await until(() => b.main(`return w.ctx.downloads.list().find(d=>d.state==='done')`))
t.ok(dl?.risky, 'program downloads finish and are marked risky')
if (dl) { const { rmSync, readFileSync } = await import('fs'); t.ok(readFileSync(dl.path + ':Zone.Identifier', 'utf8').includes('ZoneId=3'), 'Windows is told the file came from the internet'); rmSync(dl.path) }

// Profiles and private windows
await b.go(base + '/cookie')
await b.ui(`rapid.call('profile:add','Second')`)
const win2 = (js) => b.main(`const v=[...T.BrowserWin.all].at(-1);${js}`)
await until(() => win2('return !v.active.loading')); await win2(`v.go('${base}/two')`)
await until(() => win2(`return v.active.title==='Two'`))
t.ok(await win2(`return (await v.active.wc.executeJavaScript('document.cookie'))==='' && v.ctx.profile.name==='Second' && v.ctx.store.bookmarks().length===0`), 'a second profile has its own cookies and bookmarks')
await win2('v.base.close()')
await b.ui(`rapid.call('window:private')`); await win2(`v.go('${base}/two')`)
await until(() => win2(`return v.active.title==='Two'`))
t.ok(await win2(`return v.ctx.isPrivate && (await v.active.wc.executeJavaScript('document.cookie'))==='' && !v.ctx.ses.isPersistent()`), 'private window starts clean and is not saved to disk')
await win2('v.base.close()')

// A stuck page must not freeze the browser
await b.main(`w.open('${base}/hang')`); await sleep(1500)
const t0 = Date.now(); await b.ui(`rapid.call('state')`); await b.main('w.step(-1)'); await b.page('1+1')
t.ok(Date.now() - t0 < 1000, 'browser and other tabs answer while one page is frozen', Date.now() - t0 + ' ms')
await b.main(`const h=w.tabs.find(x=>x.url.endsWith('/hang'));h.wc.forcefullyCrashRenderer();w.close(h.id)`)

// Sleeping tabs
await b.main(`w.open('${base}/two');w.step(-1)`); await sleep(1000)
// The test driver itself records tabs, which normally keeps them awake.
await b.main(`w.tabs.at(-1).wc.isBeingCaptured=()=>false;T.BrowserWin.saveMemory(Date.now()+1e9)`)
t.ok(await b.main(`return w.tabs.at(-1).view===null`), 'idle tabs go to sleep')
await b.main(`w.activate(w.tabs.at(-1).id)`)
t.ok(await until(() => b.main(`return w.active.wc.getURL().endsWith('/two') && !w.active.loading`)), 'sleeping tab wakes up on its page')

// Internal pages render
for (const p of ['newtab', 'settings', 'history', 'bookmarks', 'downloads', 'extensions']) { await b.go(`rapid://${p}/`); await sleep(350); t.ok(await b.page(`!!document.querySelector('h1,.bigsearch')`), `${p} page opens`); await b.shot(p) }
await b.ui(`document.querySelector('[aria-label=Menu]').click()`); await sleep(300); await b.shot('menu')

// A new start is fresh: the last tabs do not come back
await b.go(base + '/two'); await sleep(1300); await b.close()
const again = await start({ dir: b.dir })
t.ok(await again.main(`return w.tabs.length===1 && w.tabs[0].url.startsWith('rapid://newtab')`), 'last tabs do not return after restart')
await again.close()
server.close(); server.closeAllConnections()
t.end()
