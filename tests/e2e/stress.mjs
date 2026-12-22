// Moves between blocked and ordinary pages as fast as possible: the browser must not end by itself.
// Runs inside the browser: with an outside test driver attached, pages with frames crash the driver's connection code, not Rapid.
import { spawn } from 'child_process'
import { createServer } from 'http'
import { mkdtempSync } from 'fs'
import { createRequire } from 'module'
import { tmpdir } from 'os'
import { join } from 'path'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (process.versions.electron) {
  const { BrowserWin, settings } = globalThis.rapidTest, [w] = BrowserWin.all
  settings.update({ onboarded: true }); w.base.setSkipTaskbar(true); w.base.setPosition(-6000, 0)
  const site = createServer((q, r) => r.setHeader('content-type', 'text/html').end(`<title>x</title><p>${q.url}</p><iframe src="/f"></iframe>`)).listen(0); await new Promise((r) => site.once('listening', r))
  const here = `http://localhost:${site.address().port}/`, urls = ['https://www.pornhub.com/', 'https://www-xvideos-com.translate.goog/', 'https://web.archive.org/web/2020/https://xvideos.com/', 'https://www.croxyproxy.com/', here, here + 'b']
  // First one by one, over a proxy as with the VPN on: every way in must end on the blocked page.
  const passes = []
  await w.ctx.ses.setProxy({ proxyRules: 'socks5://127.0.0.1:9', proxyBypassRules: '<-loopback>' })
  for (const u of [...urls.slice(0, 4), 'https://translate.google.com/translate?sl=auto&tl=en&u=https://xvideos.com/', 'https://archive.ph/https://xvideos.com/', 'https://xhamster.com/']) {
    w.go(u); let ok = false
    for (let i = 0; i < 60 && !ok; i++) { await sleep(100); ok = w.active.wc.getURL().startsWith('rapid://blocked') && w.active.wc.getURL().includes(encodeURIComponent(u).slice(0, 40)) }
    passes.push([u, ok])
  }
  await w.ctx.ses.setProxy({ mode: 'system' })
  console.log('BLOCKED ' + JSON.stringify(passes))
  let n = 0
  for (const end = Date.now() + 25000; Date.now() < end; n++) {
    w.go(urls[n % urls.length]); await sleep([0, 5, 20, 60, 150, 400][Math.floor(n / 7) % 6])
    if (n % 25 === 24) { w.open(here); await sleep(60); if (w.tabs.length > 3) w.close(w.tabs[0].id) }
  }
  console.log('SURVIVED ' + n); process.exit(0)
} else {
  const { suite } = await import('./helpers.mjs'), t = suite('stress')
  const child = spawn(createRequire(import.meta.url)('electron'), ['.'], { env: { ...process.env, RAPID_DATA_DIR: mkdtempSync(join(tmpdir(), 'rapid-e2e-')), RAPID_TEST: '1', RAPID_NO_UPDATE: '1', RAPID_SCRIPT: import.meta.url } })
  let out = ''; child.stdout.on('data', (d) => { out += d })
  const timer = setTimeout(() => child.kill(), 60000)
  child.on('exit', (code) => { clearTimeout(timer); const n = /SURVIVED (\d+)/.exec(out)?.[1]; for (const [u, ok] of JSON.parse(/BLOCKED (.*)/.exec(out)?.[1] ?? '[["every way in",false]]')) t.ok(ok, 'stopped through a proxy: ' + u); t.ok(n && code === 0, 'the browser survives fast moves between blocked pages', n ? n + ' pages' : 'ended with ' + code); t.end() })
}
