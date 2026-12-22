// Extension icons on the toolbar: order by dragging, put away, bring back, all remembered.
import { mkdirSync, mkdtempSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { start, suite, sleep, until } from './helpers.mjs'
const t = suite('extbar'), b = await start(), root = mkdtempSync(join(tmpdir(), 'rapid-e2e-'))
const load = async () => { for (const n of ['Alpha', 'Beta', 'Gamma']) await b.main('await w.ctx.ses.extensions.loadExtension(arg)', join(root, n)) }
for (const n of ['Alpha', 'Beta', 'Gamma']) { mkdirSync(join(root, n)); writeFileSync(join(root, n, 'manifest.json'), JSON.stringify({ manifest_version: 3, name: n, version: '1', action: { default_popup: 'p.html' } })); writeFileSync(join(root, n, 'p.html'), n) }
await load()
const bar = () => b.ui(`[...document.querySelectorAll('.ic.ext')].map((x) => x.getAttribute('aria-label')).join()`)
const is = (v) => until(async () => await bar() === v, 4000)
const all = (await until(async () => { const v = (await bar()).split(','); return v.length === 3 && v }, 5000)) ?? []
t.ok(all.length === 3, 'icons appear on the toolbar by themselves', all.join())
const drag = (from, to, x) => b.ui(`(async () => { const q = (n) => document.querySelector('.toolbar [aria-label="' + n + '"]'), f = q('${from}'), g = q('${to}'), r = g.getBoundingClientRect(), d = new DataTransfer()
  const go = (e, t) => { e.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: d, clientX: r.left + r.width * ${x}, clientY: r.top + 9 })); return new Promise((k) => setTimeout(k, 60)) }
  await go(f, 'dragstart'); await go(g, 'dragover'); await go(g, 'drop'); if (f.isConnected) await go(f, 'dragend') })()`)
const [x, y, z] = all
await drag(z, x, 0.1); t.ok(await is([z, x, y].join()), 'dragging changes the order', await bar())
await drag(x, 'Extensions', 0.5); t.ok(await is([z, y].join()), 'dropping on the extensions button puts an icon away', await bar())
t.ok(await b.main('return w.ctx.ses.extensions.getAllExtensions().length') === 3, 'and the extension stays installed')
await b.main('w.ui.webContents.reload()'); await sleep(1500); t.ok(await is([z, y].join()), 'both are remembered')
await b.ui(`document.querySelector('.toolbar [aria-label="Extensions"]').click()`); await sleep(500); await b.shot('extbar')
await b.ui(`document.querySelector('[aria-label="Show ${x} on the toolbar"]').click()`); t.ok(await is([z, x, y].join()), 'the pin brings it back', await bar())
t.end(); await b.close()
