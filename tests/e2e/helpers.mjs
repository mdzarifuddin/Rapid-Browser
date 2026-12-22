// Helpers that drive the real browser. RAPID_TEST exposes its objects to the main-process evaluate calls below.
import { _electron } from 'playwright-core'
import { mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'

export const OUT = process.env.RAPID_SHOTS || mkdtempSync(join(tmpdir(), 'rapid-shots-'))
mkdirSync(OUT, { recursive: true })
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
export async function until(f, ms = 15000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(150)) { try { const v = await f(); if (v) return v } catch { /* not yet */ } }
  return null
}

export async function start({ dir = mkdtempSync(join(tmpdir(), 'rapid-e2e-')), onboarded = true } = {}) {
  const app = await _electron.launch({ args: ['--disable-features=CalculateNativeWinOcclusion', '.'], colorScheme: null, env: { ...process.env, RAPID_DATA_DIR: dir, RAPID_TEST: '1', RAPID_NO_UPDATE: '1' } })
  app.process().stderr.on('data', (d) => { const s = String(d); if (process.env.ALLERR) process.stderr.write(s); else if (/error|exception/i.test(s) && !/DevTools|gpu|ERR_|network_|ssl_/i.test(s)) process.stderr.write('[app] ' + s) })
  let closing = false
  app.process().on('exit', (code, signal) => { if (!closing) console.log(`info  the browser ended by itself: code ${code}, signal ${signal}`) })
  const b = {
    app, dir,
    /** Run code in the main process: w is the first window. */
    main: (body, arg) => app.evaluate((_e, { body, arg }) => { const T = globalThis.rapidTest; const w = [...T.BrowserWin.all][0]; return new Function('T', 'w', 'arg', 'return (async()=>{' + body + '})()')(T, w, arg) }, { body, arg }),
    /** Run code in the current website, as the website. */
    page: (js) => b.main('return w.active.wc.executeJavaScript(arg, true)', js),
    ui: (js) => b.main('return w.ui.webContents.executeJavaScript(arg, true)', js),
    go: async (url, wait = 20000) => { await b.main('w.go(arg)', url); await sleep(200); await until(() => b.main('return !w.active.loading'), wait) },
    url: () => b.main('return w.active.wc.getURL()'),
    shot: async (name) => {
      for (const [k, expr] of [['ui', 'w.ui'], ['page', 'w.active.view']]) writeFileSync(join(OUT, `${name}-${k}.png`), Buffer.from(await b.main(`return (await ${expr}.webContents.capturePage()).toPNG().toString('base64')`), 'base64'))
    },
    close: () => { closing = true; return app.close() },
  }
  // Kept beside the screen, so nobody using the PC clicks in it or closes it by mistake.
  await until(() => b.main('w.base.setSkipTaskbar(true); w.base.setPosition(-6000, 0); w.base.setIgnoreMouseEvents(true); return true'))
  await until(() => b.main('return w && !w.active.loading'))
  if (onboarded) await b.main('T.settings.update({onboarded:true})')
  return b
}

export function suite(name) {
  let failed = 0
  return {
    ok(cond, label, extra = '') { if (!cond) failed++; console.log(`${cond ? 'pass' : 'FAIL'}  [${name}] ${label}${extra !== '' ? '  (' + extra + ')' : ''}`) },
    info(label) { console.log(`info  [${name}] ${label}`) },
    end() { process.exitCode = failed ? 1 : 0; setTimeout(() => process.exit(), 3000).unref(); console.log(`${name}: ${failed ? failed + ' failed' : 'all passed'}`) },
  }
}
