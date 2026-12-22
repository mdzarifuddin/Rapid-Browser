// Saving video from real sites: the button on the video, qualities, sound only, pause and resume.
import { execFileSync, spawnSync } from 'child_process'
import { cpSync, existsSync, readdirSync, rmSync } from 'fs'
import { join } from 'path'
import { sleep, start, suite, until } from './helpers.mjs'

const t = suite('video'), b = await start()
await b.main('T.settings.s.blur=true')
const list = () => b.main('return w.ctx.downloads.list()'), item = async (id) => (await list()).find((x) => x.id === id)
const act = (id, a) => b.ui(`rapid.call('download',${id},'${a}')`)
const about = (path) => spawnSync(join(b.dir, 'tools', 'ffmpeg.exe'), ['-hide_banner', '-i', path], { encoding: 'utf8' }).stderr
const done = async (id, ms) => until(async () => { const x = await item(id); return x?.state === 'done' && x }, ms)
const mine = []
// RAPID_TOOLS points to an earlier copy of the tools, to skip fetching 140 MB again
if (process.env.RAPID_TOOLS) { if (existsSync(process.env.RAPID_TOOLS)) cpSync(process.env.RAPID_TOOLS, join(b.dir, 'tools'), { recursive: true }) }

// The first public YouTube video: 19 seconds, so the real save is quick
const info = (url) => b.main(`w.active.videoUrl='${url}'`).then(() => b.ui(`rapid.call('video:info',false)`))
// Two halves that do not depend on each other: `page` (the icon and popup) and `save` (sound, pause and resume, other sites)
const half = process.argv[2]
if (half !== 'save') await page()
if (half !== 'page') await save()
for (const p of mine) rmSync(p, { force: true })
if (process.env.RAPID_TOOLS && !existsSync(process.env.RAPID_TOOLS)) cpSync(join(b.dir, 'tools'), process.env.RAPID_TOOLS, { recursive: true })
await b.close(); t.end()

async function page() {
const watch = 'https://www.youtube.com/watch?v=jNQXAC9IVRw'
await b.go(watch, 15000)
// An outside test driver sometimes keeps the YouTube player from starting; youtube.mjs checks playback without one.
for (let i = 0; i < 2 && !await until(() => b.page(`document.querySelector('video')?.readyState>1`), 9000); i++) await b.go(watch, 9000)
const spot = await until(() => b.page(`(()=>{const v=document.querySelector('video');if(!v||v.readyState<2)return null;const r=v.getBoundingClientRect();return r.width>200?[r.left,r.top,r.right,r.bottom]:null})()`), 25000)
if (!spot) {
  await b.shot('video-stuck')
  t.ok(false, 'the video starts', JSON.stringify(await b.page(`(()=>{const v=document.querySelector('video');return {url:location.href,seen:document.visibilityState,src:v?.currentSrc,title:document.title,ready:v?.readyState,net:v?.networkState,err:v?.error?.message,paused:v?.paused,w:v?.clientWidth,text:document.querySelector('.ytp-error')?.innerText}})()`)))
  await b.close(); t.end(); process.exit(1)
}
await until(() => b.page(`!getComputedStyle(document.querySelector('video')).filter.includes('blur')`), 8000)
const mouse = (type, x, y) => b.main(`w.active.wc.sendInputEvent({type:'${type}',x:${Math.round(x)},y:${Math.round(y)},button:'left',clickCount:1})`)
const click = async (x, y) => { for (const k of ['mouseMove', 'mouseDown', 'mouseUp']) await mouse(k, x, y) }
const box = () => b.page(`(()=>{const h=[...document.documentElement.children].find(e=>e.style&&e.style.zIndex==='2147483647');if(!h)return null;const r=h.getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()`)
const hover = async () => { await mouse('mouseMove', spot[0] + 200, spot[1] + 200); await sleep(250); await mouse('mouseMove', spot[0] + 210, spot[1] + 205); await sleep(300); return box() }
const icon = await hover()
t.ok(icon && icon[2] <= 32 && icon[3] <= 32, 'a small download icon appears on the video', String(icon?.slice(2)))
await b.shot('video-icon')
if (icon) {
  await b.page(`document.querySelector('video').pause()`)
  await click(icon[0] + icon[2] / 2, icon[1] + 15)
  const popup = await until(async () => { const x = await box(); return x && x[3] > 145 && x }, 60000)
  t.ok(popup, 'clicking it opens a small popup with the qualities', String(popup?.slice(2)))
  await b.shot('video-popup')
  if (popup) {
    await click(popup[0] + 60, popup[1] + 86)
    const d = await until(async () => (await list())[0], 30000)
    t.ok(d, 'the first choice starts the best quality', d?.name)
    await sleep(500); await b.shot('video-progress')
    const f = d && await done(d.id, 60000)
    if (f) mine.push(f.path)
    t.ok(f && /Video:/.test(about(f.path)) && /Audio:/.test(about(f.path)), 'the saved file has picture and sound', f ? `${(f.total / 1e6).toFixed(1)} MB` : JSON.stringify(d && await item(d.id)))
    const p = d && await b.main(`return w.ctx.downloads.progress(${d.id},false)`)
    t.ok(p?.state === 'done' && p.percent === 100, 'the popup is told when it is saved', p?.text)
  }
}

const large = await info('https://www.youtube.com/watch?v=aqz-KE-bpKQ')
t.ok(large.info?.qualities.length >= 6 && large.info.qualities[0].height >= 1440, 'different resolutions are offered', large.info?.qualities.map((q) => q.height + 'p').join(' '))
t.ok(await b.ui(`!!document.querySelector('button[aria-label="Download media"]')`), 'the toolbar shows a download icon when a page has video')
await b.main(`w.setOverlay(true)`); await b.ui(`document.querySelector('button[aria-label="Download media"]')?.click()`); await sleep(900); await b.shot('video-panel')
await b.ui(`document.querySelector('.catch')?.dispatchEvent(new MouseEvent('mousedown',{bubbles:true}))`)

}

async function save() {
const small = await info('https://www.youtube.com/watch?v=jNQXAC9IVRw'), large = await info('https://www.youtube.com/watch?v=aqz-KE-bpKQ')
const add = async (call) => { const had = new Set((await list()).map((x) => x.id)); await b.ui(call); return until(async () => (await list()).find((x) => !had.has(x.id))?.id, 10000) }
const mp3 = await add(`rapid.call('video:save','${small.info.url}',0,'mp3',false)`)
const m = await done(mp3, 45000); if (m) mine.push(m.path)
t.ok(m && /Audio: mp3/.test(about(m.path)) && !/Video: h264/.test(about(m.path)), 'sound only is saved as MP3')

const big = await add(`rapid.call('video:save','${large.info.url}',720,'',false)`)
await until(async () => (await item(big)).received > 12e6, 30000)
const { speed } = await item(big)
await act(big, 'pause'); await until(async () => (await item(big)).state === 'paused'); await sleep(800)
const kept = (await item(big)).received
await act(big, 'resume')
const more = await until(async () => { const x = await item(big); return x.state === 'active' && x.received > kept + 2e6 && x }, 25000)
t.ok(kept > 12e6 && more, 'a video download pauses and carries on', `${(kept / 1e6).toFixed(0)} MB kept, ${(speed / 1e6).toFixed(1)} MB/s`)
await act(big, 'cancel'); await until(async () => (await item(big)).state === 'cancelled')
await sleep(500)
t.ok(!existsSync(join(b.dir, 'partial', String(big))), 'cancelling leaves nothing behind')

const [fb, x] = await Promise.all(['https://www.facebook.com/facebook/videos/10153231379946729/', 'https://x.com/SpaceX/status/1732824684683784516'].map((u) => b.main(`return T.videoInfo(w.ctx.ses,'${u}',false).then(i=>i.qualities.map(q=>q.height),e=>e.message)`)))
t.ok(Array.isArray(fb) && fb.length, 'Facebook videos are found', String(fb)); t.ok(Array.isArray(x) && x.length > 1, 'X videos are found', String(x))
t.ok(!readdirSync(join(b.dir, 'tools')).some((n) => n.startsWith('c-')), 'no sign-in file is left on the disk')
}
