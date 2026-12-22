// "Add to Chrome" on the Chrome Web Store page installs the extension after the question. Needs internet.
import { start, sleep, suite, until } from './helpers.mjs'

const t = suite('webstore'), b = await start()
const ID = 'eimadpbcbfnmbkopoojfekhnkhdbieeh' // Dark Reader
// Answer the question with "Add extension" and count how often it was asked.
await b.app.evaluate(({ dialog }) => { globalThis.asked = 0; dialog.showMessageBox = async () => { globalThis.asked++; return { response: 1, checkboxChecked: false } } })
await b.go(`https://chromewebstore.google.com/detail/${ID}`, 40000)
const button = `[...document.querySelectorAll('button')].find((x) => /add to (chrome|rapid)/i.test(x.textContent))`
t.ok(await until(() => b.page(`!!(${button}) && !(${button}).disabled`), 30000), 'the store page offers Add to Chrome')
await b.page(`(${button})?.click()`)
t.ok(await until(() => b.main(`return !!w.ctx.ses.extensions.getExtension('${ID}')`), 60000), 'clicking it installs the extension')
t.ok(await b.app.evaluate(() => globalThis.asked) === 1, 'the person is asked first')
t.ok(await until(() => b.page(`[...document.querySelectorAll('button')].some((x) => /remove from (chrome|rapid)/i.test(x.textContent))`), 15000), 'the store page then shows it as added')
await sleep(500); await b.shot('webstore')
await b.main(`await T.BrowserWin.all.values().next().value.ctx.ses.extensions.removeExtension('${ID}')`)
await b.close(); t.end()
