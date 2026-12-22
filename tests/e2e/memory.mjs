// Shows where memory goes: at rest, with eight real sites open, and after the unused ones were put to sleep.
import { spawn } from 'child_process'
import { mkdtempSync } from 'fs'
import { createRequire } from 'module'
import { tmpdir } from 'os'
import { join } from 'path'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
if (process.versions.electron) {
  const { app } = await import('electron'), { BrowserWin, settings, classifier } = globalThis.rapidTest, [w] = BrowserWin.all
  settings.update({ onboarded: true }); w.base.setSkipTaskbar(true); w.base.setPosition(-6000, 0)
  const report = (when) => {
    const name = new Map(); const add = (wc, n) => { if (wc && !wc.isDestroyed()) name.set(wc.getOSProcessId(), n) }
    for (const x of w.tabs) add(x.wc, 'tab ' + x.url.slice(0, 40)); add(w.ui.webContents, 'toolbar'); add(classifier.win?.webContents, 'picture checker')
    const all = app.getAppMetrics().map((m) => ({ mb: Math.round(m.memory.privateBytes / 1024), what: name.get(m.pid) ?? (m.type === 'Tab' ? 'frame or spare' : m.type + ' ' + (m.name ?? '')) })).sort((a, b) => b.mb - a.mb)
    console.log(`MEM ${when}: ${all.reduce((n, x) => n + x.mb, 0)} MB in ${all.length} processes\n` + all.map((x) => `      ${x.mb} ${x.what}`).join('\n'))
  }
  await sleep(12000); report('new tab only')
  const sites = ['https://www.youtube.com/', 'https://en.wikipedia.org/wiki/Bangladesh', 'https://www.bbc.com/news', 'https://github.com/electron/electron', 'https://www.prothomalo.com/', 'https://www.amazon.com/', 'https://stackoverflow.com/questions', 'https://www.facebook.com/']
  for (const u of sites) { w.open(u); await sleep(4000) }
  await sleep(8000); report('eight sites open')
  BrowserWin.saveMemory(Date.now() + Number(process.env.LATER ?? 5) * 60_000, false); await sleep(5000); report(`after ${process.env.LATER ?? 5} minutes without use`)
  app.exit(0)
} else {
  const child = spawn(createRequire(import.meta.url)('electron'), ['.'], { env: { ...process.env, RAPID_DATA_DIR: mkdtempSync(join(tmpdir(), 'rapid-e2e-')), RAPID_TEST: '1', RAPID_NO_UPDATE: '1', RAPID_SCRIPT: import.meta.url } })
  let on = false
  child.stdout.on('data', (d) => { for (const l of String(d).split(/\r?\n/)) if (l.startsWith('MEM') || (on && l.startsWith('      '))) { on = true; console.log(l) } })
  setTimeout(() => child.kill(), 100_000).unref(); child.on('exit', (c) => console.log('ended with', c))
}
