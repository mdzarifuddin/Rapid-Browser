// Saving a sign-in, signing in by itself after a restart, the PIN, and site permissions that are remembered and can be cut.
import { createServer } from 'http'
import { readFileSync, readdirSync, rmSync } from 'fs'
import { join } from 'path'
import { sleep, start, suite, until } from './helpers.mjs'

const t = suite('passwords'), SECRET = 'Zx9-hidden-word'
const posts = []
const form = '<title>Sign in</title><form method=post action=/in><input name=email type=email autocomplete=username style="width:200px"><input name=pass type=password style="width:200px"><button>Go</button></form>'
const site = createServer((q, r) => {
  r.setHeader('content-type', 'text/html')
  if (q.method === 'POST') { let b = ''; q.on('data', (d) => { b += d }).on('end', () => { posts.push(new URLSearchParams(b)); r.writeHead(302, { location: posts.at(-1).get('pass').includes('wrong') ? '/login' : '/home' }).end() }); return }
  if (q.url === '/frame') return r.end(`<iframe src="/login" width=600 height=300></iframe>`)
  r.end(q.url === '/login' ? form : '<title>Home</title><p>Welcome</p>')
}).listen(0); await new Promise((r) => site.once('listening', r))
const base = `http://localhost:${site.address().port}`

let b = await start(); const dir = b.dir
const bar = () => b.ui(`document.querySelector('.infobar[aria-label=Passwords]')?.textContent ?? ''`)
const press = (text) => b.ui(`[...document.querySelectorAll('.infobar button')].find(e=>e.textContent==='${text}').click()`)
const key = async (chars) => { for (const c of chars) await b.main(`w.active.wc.sendInputEvent({type:'char',keyCode:${JSON.stringify(c)}})`) }
const typeIn = async (user, pass) => {
  await b.main('w.active.wc.focus()')
  await b.page(`document.querySelector('[name=email]').value='';document.querySelector('[name=email]').focus()`); await key(user)
  await b.page(`document.querySelector('[name=pass]').value='';document.querySelector('[name=pass]').focus()`); await key(pass)
  await b.main(`for(const type of ['keyDown','char','keyUp'])w.active.wc.sendInputEvent({type,keyCode:'Return'})`)
}
const pinInto = async (pin, again) => {
  await until(() => b.ui(`!!document.querySelector('.dialog input')`), 4000)
  await b.ui(`(()=>{const set=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;for(const i of document.querySelectorAll('.dialog input')){set.call(i,'${pin}');i.dispatchEvent(new Event('input',{bubbles:true}))}})()`)
  await sleep(100); await b.ui(`document.querySelector('.dialog form, form.dialog')?.requestSubmit()`)
  if (again) { await until(() => b.ui(`!!document.querySelector('.dialog .code')`), 4000); await b.ui(`document.querySelector('.dialog .primary').click()`) }
}

await b.go(base + '/login'); await typeIn('me@example.com', 'wrong one'); await until(() => posts.length === 1, 6000); await sleep(2200)
t.ok(!/Save the password/.test(await bar()), 'a sign-in that failed is not offered for saving')
await typeIn('me@example.com', SECRET); await until(() => posts.length === 2, 6000)
t.ok(await until(async () => /Save the password for me@example.com/.test(await bar()), 6000), 'after signing in, Rapid offers to save', await bar())
await b.shot('password-save')
await press('Save'); await pinInto('2468', true)
t.ok(await until(async () => (await b.ui(`rapid.call('logins')`)).length === 1, 4000), 'the first save makes a PIN, then keeps the password')
const list = await b.ui(`rapid.call('logins')`)
t.ok(!JSON.stringify(list).includes(SECRET), 'the list shown on screen has no passwords')
await b.close()

const files = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? files(join(d, e.name)) : [join(d, e.name)])
const leaks = files(dir).filter((f) => { try { const x = readFileSync(f); return x.includes(SECRET) || x.includes(Buffer.from(SECRET, 'utf16le')) } catch { return false } })
t.ok(!leaks.some((f) => /profiles|settings/.test(f)), 'the password is nowhere readable in Rapid\'s own files', leaks.join(' '))

b = await start({ dir }); const before = posts.length
await b.go(base + '/login')
t.ok(await until(async () => /Enter your PIN once/.test(await bar()), 5000) && await b.page(`document.querySelector('[name=pass]').value===''`), 'after a restart nothing is filled in before the PIN')
await press('Enter PIN'); await pinInto('1111'); await sleep(400)
t.ok(posts.length === before, 'a wrong PIN fills in nothing'); await pinInto('2468')
t.ok(await until(() => posts.length === before + 1 && posts.at(-1).get('pass') === SECRET && posts.at(-1).get('email') === 'me@example.com', 6000), 'with the PIN, Rapid signs in by itself')
await until(async () => (await b.url()).endsWith('/home')); await b.go(base + '/login')
t.ok(await until(() => b.page(`document.querySelector('[name=pass]').value.length>0`), 4000) && (await sleep(900), posts.length === before + 1), 'later it fills in without asking, and does not loop after signing out')
await b.page(`document.querySelector('[name=pass]').type='text'`); await sleep(300)
t.ok(await b.page(`document.querySelector('[name=pass]').value===''`), 'a page cannot uncover a filled-in password')
await b.go(base + '/frame'); await sleep(1500)
t.ok(await b.page(`document.querySelector('iframe').contentDocument.querySelector('[name=pass]').value===''`), 'forms inside other pages get nothing')
await b.ui(`rapid.call('pin:lock')`)
const refused = (n, ...a) => b.ui(`rapid.call('${n}',${a.map((x) => JSON.stringify(x)).join(',')}).then(()=>false,(e)=>String(e).includes('PIN_REQUIRED'))`)
t.ok(await refused('login:reveal', list[0].id, false) && await refused('login:reveal', list[0].id, true) && await refused('login:delete', list[0].id) && await refused('settings:update', { passPin: false }), 'seeing, copying, deleting and unlocking need the PIN')
await b.go('rapid://settings/'); await b.page(`[...document.querySelectorAll('nav button')].find(e=>e.textContent==='Passwords').click()`); await sleep(500); await b.shot('password-list')

// Permissions: asked once, remembered, cut later
const mic = () => b.page(`navigator.permissions.query({name:'microphone'}).then(p=>p.state)`)
await b.go(base + '/home'); await b.main(`w.active.wc.executeJavaScript('navigator.mediaDevices.getUserMedia({audio:true}).catch(()=>{});0',true)`)
const asks = () => b.ui(`document.querySelector('[aria-label="Permission request"]')?.textContent ?? ''`)
t.ok(await until(async () => /microphone/.test(await asks()), 5000), 'a site must ask for the microphone')
await b.ui(`document.querySelector('[aria-label="Permission request"] .primary').click()`); await until(async () => await mic() === 'granted', 4000)
await b.go(base + '/home?2'); await b.main(`w.active.wc.executeJavaScript('navigator.mediaDevices.getUserMedia({audio:true}).catch(()=>{});0',true)`); await sleep(900)
t.ok(await mic() === 'granted' && !await asks(), 'the answer is remembered and not asked again')
const saved = await b.ui(`rapid.call('permissions','${base}/home')`)
t.ok(saved.length === 1 && saved[0].label === 'Microphone' && saved[0].allow, 'it is listed for the site', JSON.stringify(saved[0]))
await b.go('rapid://settings/'); await b.page(`[...document.querySelectorAll('nav button')].find(e=>e.textContent==='Site permissions').click()`); await sleep(500); await b.shot('permissions')
await b.page(`document.querySelector('.perm .toggle').click()`); await sleep(300); await b.go(base + '/home')
t.ok(await mic() !== 'granted', 'it can be cut later', await mic())
await b.ui(`rapid.call('permission:set','${base}','audio','forget')`); await b.main(`w.active.wc.executeJavaScript('navigator.mediaDevices.getUserMedia({audio:true}).catch(()=>{});0',true)`)
t.ok(await until(async () => /microphone/.test(await asks()), 5000), 'after removing it, the site asks again')
await b.go(base + '/home?3')
t.ok(!(await b.ui(`rapid.call('permissions','${base}/home')`)).length, 'leaving without an answer is not kept as a no')
await b.close()

// Throwing away the PIN file must not open the passwords
rmSync(join(dir, 'settings.json')); b = await start({ dir })
t.ok((await b.ui(`rapid.call('logins')`))[0]?.readable === false, 'deleting the PIN file makes the passwords unreadable instead of open')
await b.close(); site.close(); site.closeAllConnections(); t.end()
