// Download manager, remembered sound, many tabs and dark mode, against a local server.
import http from 'http'
import { createHash, randomBytes } from 'crypto'
import { existsSync, readFileSync, rmSync } from 'fs'
import { until, sleep, start, suite } from './helpers.mjs'

const t = suite('features')
const big = randomBytes(24 * 1024 * 1024), sha = (b) => createHash('sha256').update(b).digest('hex')
const wav = (() => { const n = 8000 * 30, b = Buffer.alloc(44 + n, 128); b.write('RIFF', 0); b.writeUInt32LE(36 + n, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(n, 40); return b })()
let ranged = 0, open = 0, peak = 0, few = 0, refused = 0
const server = http.createServer(async (q, r) => {
  const file = /^\/(big|few)/.test(q.url) ? big : q.url.startsWith('/sound') ? wav : null
  if (!file) { r.setHeader('content-type', 'text/html'); return r.end('<title>Media</title><button id=b>x</button><audio id=a src="/sound.wav" loop controls></audio>') }
  r.setHeader('content-type', file === big ? 'application/zip' : 'audio/wav'); r.setHeader('accept-ranges', 'bytes'); r.setHeader('etag', '"v1"')
  if (file === big) r.setHeader('content-disposition', 'attachment; filename="rapid-e2e-big.zip"')
  const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? '')
  const from = m ? +m[1] : 0, to = m && m[2] ? +m[2] : file.length - 1
  if (m) { r.statusCode = 206; r.setHeader('content-range', `bytes ${from}-${to}/${file.length}`) }
  r.setHeader('content-length', to - from + 1)
  if (q.url.startsWith('/few')) { if (few >= 3) { refused++; r.statusCode = 503; r.removeHeader('content-range'); r.setHeader('content-length', 0); return r.end() } few++; r.on('close', () => few--) }
  if (file !== big) return r.end(file.subarray(from, to + 1))
  let counted = m && to > from
  const over = () => { if (counted) { counted = false; open-- } }
  if (counted) { ranged++; peak = Math.max(peak, ++open); r.on('close', over) }
  // A slow line, about 1.6 MB/s per connection
  for (let i = from; i <= to && !r.destroyed; i += 65536) { if (i + 65536 > to) over(); r.write(file.subarray(i, Math.min(i + 65536, to + 1))); await sleep(40) }
  r.end()
}).listen(0)
const base = `http://localhost:${server.address().port}`, b = await start()
const item = () => b.main('return w.ctx.downloads.list()[0]')

await b.ui(`rapid.call('download:add','${base}/big.zip')`)
t.ok(await until(async () => (await item())?.connections === 8, 6000), 'a large file uses several connections')
await until(async () => (await item()).received > 6e6, 8000)
await b.go('rapid://downloads/'); await sleep(400); await b.shot('downloading')
const id = (await item()).id
await b.ui(`rapid.call('download',${id},'pause')`)
const paused = await until(async () => { const d = await item(); return d.state === 'paused' && d })
const at = ranged; await sleep(700)
t.ok(paused?.received > 6e6 && ranged === at, 'pause stops all connections and keeps what arrived', `${(paused?.received / 1e6).toFixed(1)} MB kept`)
await b.ui(`rapid.call('download',${id},'resume')`)
const done = await until(async () => { const d = await item(); return d.state === 'done' && d }, 20000)
t.ok(done && sha(readFileSync(done.path)) === sha(big), 'the resumed file is identical to the original', `peak ${peak} connections`)
t.ok(peak === 8, 'all 8 connections run at once')
if (done) { t.ok(!existsSync(done.path + '.rapidpart'), 'no leftover part file'); rmSync(done.path) }
await b.ui(`rapid.call('download:add','${base}/few.zip')`)
const small = await until(async () => { const d = await item(); return d.url.endsWith('few.zip') && d.state === 'done' && d }, 25000)
t.ok(small && refused > 0 && sha(readFileSync(small.path)) === sha(big), 'a server that allows only 3 connections still works', `${refused} refused`)
if (small) rmSync(small.path)
t.ok(await b.ui(`rapid.call('download:add','https://www.pornhub.com/x.mp4').then(()=>0,()=>1)`), 'downloads from adult sites are refused')

// Sound memory, using real mouse input so it counts as the person's choice
await b.go(base + '/')
const click = () => b.main(`const c=w.active.wc;for(const type of ['mouseDown','mouseUp'])c.sendInputEvent({type,x:20,y:20,button:'left',clickCount:1})`)
await b.page(`a.play()`); await sleep(400)
t.ok((await b.main('return w.active.media.length')) === 1, 'audio on the page is offered for download')
await click(); await b.page(`a.volume=.25;a.playbackRate=1.5;0`); await sleep(700)
await b.go(base + '/again'); await click(); await b.page(`a.play()`)
t.ok(await until(() => b.page(`Math.abs(a.volume-.25)<.01&&a.playbackRate===1.5`), 3000), 'volume and speed are remembered on the next page')
await b.page('a.pause()')

// Many tabs
await b.main(`for(let i=0;i<30;i++)w.open('${base}/t'+i,{background:true})`)
await until(() => b.main('return w.tabs.every(t=>!t.loading)'), 20000)
const ram = () => b.main(`const {app}=process.getBuiltinModule('module').createRequire(process.cwd()+'/x')('electron');return Math.round(app.getAppMetrics().reduce((n,p)=>n+p.memory.workingSetSize,0)/1024)`)
const before = await ram()
await b.main(`w.tabs.forEach(t=>{if(t.wc)t.wc.isBeingCaptured=()=>false});T.BrowserWin.saveMemory(Date.now()+120000,false)`)
await sleep(1500)
const awake = await b.main('return w.tabs.filter(t=>t.wc).length')
t.ok(awake <= 12, 'with 31 tabs open, only the 12 newest stay awake', `${before} MB to ${await ram()} MB`)

// Dark mode
await b.ui(`rapid.call('settings:update',{theme:'dark'})`); await b.go('rapid://settings/'); await sleep(500)
t.ok(await b.page(`matchMedia('(prefers-color-scheme: dark)').matches`), 'dark mode reaches pages'); await b.shot('dark')
await b.ui(`rapid.call('settings:update',{theme:'light'})`); await sleep(300)
t.ok(await b.page(`!matchMedia('(prefers-color-scheme: dark)').matches`), 'light mode comes back')
await b.close(); server.close(); server.closeAllConnections(); t.end()
