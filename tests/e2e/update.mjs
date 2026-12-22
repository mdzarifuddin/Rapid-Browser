// The update note: shown at the top right when a version is ready, hidden while a menu is open, and closed for good with Later or X.
// Uses RAPID_FAKE_UPDATE, which only works in a development build.
import { _electron } from 'playwright-core'
import { mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { OUT, sleep, until } from './helpers.mjs'

const app = await _electron.launch({ args: ['.'], env: { ...process.env, RAPID_DATA_DIR: mkdtempSync(join(tmpdir(), 'rapid-upd-')), RAPID_TEST: '1', RAPID_FAKE_UPDATE: '9.9.9' } })
const main = (body) => app.evaluate((_e, body) => { const T = globalThis.rapidTest; const w = [...T.BrowserWin.all][0]; return new Function('T', 'w', 'return (async()=>{' + body + '})()')(T, w) }, body)
let fails = 0
const ok = (v, what) => { console.log(`${v ? 'ok  ' : 'FAIL'}  ${what}`); if (!v) fails++ }
await until(() => main('return !!w && !w.active.loading'))
await main('T.settings.update({onboarded:true})')

ok(await until(() => main('return !!w.toast')), 'note appears when a version is ready')
await sleep(800)
ok(await main(`return w.toast.webContents.executeJavaScript("document.querySelector('.update-note b')?.textContent")`) === 'Rapid 9.9.9 is ready', 'note names the version')
const b = await main('const a = w.toast.getBounds(), c = w.base.getContentBounds(); return { right: c.width - a.x - a.width, y: a.y }')
ok(b.right >= 0 && b.right < 40 && b.y < 150, `note sits at the top right (${JSON.stringify(b)})`)
writeFileSync(join(OUT, 'update-note.png'), Buffer.from(await main(`return (await w.toast.webContents.capturePage()).toPNG().toString('base64')`), 'base64'))

await main('w.setOverlay(true)')
ok(await main('return !w.toast.getVisible()'), 'note hides while a menu is open')
await main('w.setOverlay(false)')
ok(await main('return w.toast.getVisible()'), 'note returns when the menu closes')

await main(`w.toast.webContents.executeJavaScript("document.querySelector('[aria-label=Close]').click()")`)
ok(await until(() => main('return !w.toast'), 3000), 'X closes the note')
await main('T.openSameProfile(w.ctx)')
await sleep(500)
ok(await main('return [...T.BrowserWin.all].every((x) => !x.toast)'), 'a closed note does not come back in a new window')

await app.close()
console.log(fails ? `${fails} failed` : 'all passed', '- picture in', OUT)
process.exit(fails ? 1 : 0)
