// Hard cases for the download manager: expired links, lost connection, restart, changed files, slow connections.
import http from 'http'
import { createHash, randomBytes } from 'crypto'
import { existsSync, readFileSync, rmSync } from 'fs'
import { sleep, start, suite, until } from './helpers.mjs'

const t = suite('downloads')
const sha = (b) => createHash('sha256').update(b).digest('hex')
let file = randomBytes(24 * 1024 * 1024), token = 'a', tag = '"one"', down = false, slowFirst = false, open = 0, most = 0, served = 0
const sockets = new Set()
const server = http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x')
  if (u.pathname === '/') { r.setHeader('content-type', 'text/html'); return r.end('<title>Files</title><a id=a href="/get/data.zip">Get</a>') }
  // Like most file sites: a lasting link leads to one that stops working later.
  if (u.pathname.startsWith('/get/')) { r.statusCode = 302; r.setHeader('location', `/file/${token}/data.zip`); return r.end() }
  if (u.pathname.split('/')[2] !== token) { r.statusCode = 403; return r.end('expired') }
  const m = /bytes=(\d+)-(\d*)/.exec(q.headers.range ?? '')
  const same = !q.headers['if-range'] || q.headers['if-range'] === tag
  const from = m && same ? +m[1] : 0, to = m && same && m[2] ? +m[2] : file.length - 1
  r.setHeader('content-type', 'application/zip'); r.setHeader('content-disposition', 'attachment; filename="rapid-hard.zip"')
  if (tag) r.setHeader('etag', tag)
  if (m && same) { r.statusCode = 206; r.setHeader('content-range', `bytes ${from}-${to}/${file.length}`) }
  r.setHeader('content-length', to - from + 1)
  if (m && to > from) { most = Math.max(most, ++open); r.on('close', () => open--) }
  const wait = slowFirst && from === 0 && m ? 400 : 40
  for (let i = from; i <= to && !r.destroyed; i += 65536) { const n = Math.min(i + 65536, to + 1); served += n - i; r.write(file.subarray(i, n)); await sleep(wait) }
  r.end()
})
server.on('connection', (s) => { if (down) return s.destroy(); sockets.add(s); s.on('close', () => sockets.delete(s)) })
await new Promise((r) => server.listen(0, r))
const base = `http://localhost:${server.address().port}`
let b = await start()
const { dir } = b
const list = () => b.main('return w.ctx.downloads.list()'), item = async (id) => (await list()).find((x) => x.id === id)
const act = (id, a) => b.ui(`rapid.call('download',${id},'${a}')`)
const begin = async () => { const before = new Set((await list()).map((x) => x.id)); await b.ui(`rapid.call('download:add','${base}/get/data.zip')`); return until(async () => (await list()).find((x) => !before.has(x.id) && x.connections > 1 && x.received > 5e6)?.id, 12000) }
const finished = async (id, ms = 25000) => { const d = await until(async () => { const x = await item(id); return x?.state === 'done' && x }, ms); const ok = d && sha(readFileSync(d.path)) === sha(file); if (d) rmSync(d.path, { force: true }); return ok }

// Link expires while paused, and the browser is restarted in between, as if days passed
let id = await begin()
await act(id, 'pause'); await until(async () => (await item(id)).state === 'paused')
const had = (await item(id)).received
await b.close()
token = 'b'; served = 0
b = await start({ dir })
t.ok((await item(id))?.state === 'paused' && (await item(id)).received === had, 'a paused download is still there after a restart', `${(had / 1e6).toFixed(1)} MB kept`)
await act(id, 'resume')
t.ok(await finished(id), 'an expired link is renewed and the file is complete')
t.ok(served < file.length - had + 4e6, 'only the missing part was downloaded', `${(served / 1e6).toFixed(1)} of ${(file.length / 1e6).toFixed(1)} MB`)

// Internet lost and back
id = await begin()
down = true; sockets.forEach((s) => s.destroy())
await sleep(2500)
const during = await item(id)
down = false
t.ok(during.state !== 'done' && await finished(id, 40000), 'it carries on by itself after the connection was lost')

// A renewed link that cannot be found automatically: clicking the download again continues the old one
id = await begin()
await act(id, 'pause'); await until(async () => (await item(id)).state === 'paused')
await b.main(`const s=w.ctx.store,x=s.downloads().find(d=>d.id===${id});x.plan.source=x.plan.url='${base}/file/old/data.zip';s.saveDownload(x)`)
await act(id, 'resume')
t.ok(await until(async () => (await item(id)).note === 'expired'), 'a dead link is reported as expired and nothing is lost')
const count = (await list()).length
await b.ui(`rapid.call('download:add','${base}/get/data.zip')`)
t.ok(await finished(id) && (await list()).length === count, 'downloading again continues the old one')

// A different file behind the same link must never be mixed in
id = await begin()
await act(id, 'pause'); await until(async () => (await item(id)).state === 'paused')
const old = file
file = randomBytes(file.length); tag = '"two"'
await act(id, 'resume')
t.ok(await until(async () => (await item(id)).note === 'changed'), 'a changed file is noticed instead of joined', sha(old) !== sha(file))
await act(id, 'remove')

// One very slow connection must not hold up the end; no tag from the server
tag = ''; slowFirst = true
const t0 = Date.now(); id = await begin()
t.ok(await finished(id, 30000), 'a slow connection is taken over by the fast ones', `${((Date.now() - t0) / 1000).toFixed(1)} s, up to ${most} connections`)
slowFirst = false

// Zoom with keys, menu and wheel
await b.go(base + '/')
const zoom = () => b.main('return Math.round(w.active.wc.getZoomFactor()*100)')
await b.ui(`rapid.call('zoom',1)`); const z1 = await zoom(); await b.ui(`rapid.call('zoom',-1)`); await b.ui(`rapid.call('zoom',-1)`); const z2 = await zoom(); await b.ui(`rapid.call('zoom',0)`); const z3 = await zoom()
t.ok(z1 > 100 && z2 < 100 && z3 === 100, 'zoom in, out and reset work', `${z1}% ${z2}% ${z3}%`)
await b.main(`w.active.wc.focus();w.active.wc.sendInputEvent({type:'mouseWheel',x:200,y:200,deltaX:0,deltaY:120,wheelTicksY:1,modifiers:['control'],canScroll:true})`)
t.ok(await until(async () => await zoom() > 100, 2000), 'Ctrl and mouse wheel zooms', `${await zoom()}%`)

for (const x of await list()) for (const f of [x.path, x.path + '.rapidpart']) if (/rapid-hard/.test(f) && existsSync(f)) rmSync(f)
await b.close(); server.close(); server.closeAllConnections(); t.end()
