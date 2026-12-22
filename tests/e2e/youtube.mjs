// YouTube stalls when an outside test driver is attached, so this suite runs inside the browser itself.
import { spawn } from 'child_process'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createRequire } from 'module'
import { OUT, suite } from './helpers.mjs'

if (process.versions.electron) await inside()
else {
  const t = suite('youtube')
  const child = spawn(createRequire(import.meta.url)('electron'), ['.'], { env: { ...process.env, RAPID_DATA_DIR: mkdtempSync(join(tmpdir(), 'rapid-yt-')), RAPID_TEST: '1', RAPID_NO_UPDATE: '1', RAPID_SCRIPT: import.meta.url, RAPID_SHOTS: OUT } })
  child.stdout.on('data', (d) => String(d).split('\n').forEach((l) => { if (l.startsWith('RESULT ')) { const [ok, label, extra] = JSON.parse(l.slice(7)); t.ok(ok, label, extra) } }))
  const timer = setTimeout(() => { t.ok(false, 'finished in time'); child.kill() }, 75000)
  child.on('exit', () => { clearTimeout(timer); t.end() })
}

async function inside() {
  const { BrowserWin, settings } = globalThis.rapidTest, [w] = BrowserWin.all
  const { app } = createRequire(import.meta.url)('electron')
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const js = (c) => w.active.wc.executeJavaScript(c, true).catch(() => null)
  const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) { const v = await f(); if (v) return v } return null }
  const report = (ok, label, extra = '') => console.log('RESULT ' + JSON.stringify([!!ok, label, String(extra)]))
  try {
    settings.update({ onboarded: true }); settings.s.blur = true
    const seek = async (id, to) => {
      w.go('https://www.youtube.com/watch?v=' + id); await sleep(3000)
      await until(() => js(`(()=>{const v=document.querySelector('video');if(!v)return 0;v.muted=true;v.play().catch(()=>{});return v.currentTime>1})()`), 15000)
      report(await js(`!document.querySelector('.ad-showing')`), 'video starts with no ad', await js(`document.querySelector('video')?.currentTime`))
      await js(`{document.querySelector('video').currentTime=${to};0}`)
    }
    await seek('aqz-KE-bpKQ', 200)
    report(await until(() => js(`document.querySelector('video').currentTime>202`), 15000), 'jumping ahead in a video works')
    report(await until(() => js(`!getComputedStyle(document.querySelector('video')).filter.includes('blur')`), 6000), 'a safe video is clear')
    const size = await js(`(()=>{const r=document.querySelector('.html5-video-player').getBoundingClientRect();return [r.left,r.top,r.width,r.height]})()`)
    const dbl = async (part) => { const p = { x: Math.round(size[0] + size[2] * part), y: Math.round(size[1] + size[3] * .45), button: 'left' }; for (const clickCount of [1, 2]) for (const type of ['mouseDown', 'mouseUp']) w.active.wc.sendInputEvent({ type, ...p, clickCount }); await sleep(1500); return js(`document.querySelector('video').currentTime`) }
    const t0 = await js(`document.querySelector('video').currentTime`), t1 = await dbl(.85), t2 = await dbl(.15)
    report(t1 - t0 > 9 && t2 < t1 - 5 && !w.base.isFullScreen(), 'double-click on the sides moves 10 seconds', [t0, t1, t2].map((x) => x?.toFixed(1)))
    writeFileSync(join(OUT, 'youtube-page.png'), (await w.active.wc.capturePage()).toPNG())
    await seek('XkELKJA4qpA', 360)
    report(await until(() => js(`document.querySelector('video').currentTime>=438`), 15000), 'the paid sponsor part is skipped', await js(`document.querySelector('video').currentTime`))
  } catch (e) { report(false, 'script error', e.message) }
  app.exit()
}
