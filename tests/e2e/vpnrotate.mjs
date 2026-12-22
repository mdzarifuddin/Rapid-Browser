// Tor changing country by itself every five minutes, "Change now", and Fixed. Needs internet.
import { start, sleep, suite, until } from './helpers.mjs'

const t = suite('vpnrotate'), b = await start()
const state = () => b.main('return T.vpn.state')
await b.ui(`rapid.call('vpn:rotate', true)`)
await b.ui(`rapid.call('vpn:on','tor')`)
const on = await until(async () => { const s = await state(); return (s.status === 'on' || s.status === 'error') && s }, 90000)
t.ok(on?.status === 'on', 'Tor connects', JSON.stringify(on))
if (on?.status === 'on') {
  const left = on.nextAt - Date.now()
  t.ok(on.rotate && left > 4.5 * 60_000 && left <= 5 * 60_000, 'the next change is set for 5 minutes later', `${Math.round(left / 1000)} s`)
  const seen = new Set([on.country])
  let last = on
  for (let i = 0; i < 2; i++) {
    await b.ui(`rapid.call('vpn:next')`)
    const s = await until(async () => { const x = await state(); return !x.changing && x }, 60000)
    t.ok(s && s.status === 'on' && !s.held && s.country && s.country !== last.country, `change ${i + 1}: moves to another country`, `${last.country} ${last.ip} -> ${s?.country} ${s?.ip} ${s?.note}`)
    t.ok(s && s.nextAt - Date.now() > 4.5 * 60_000, `change ${i + 1}: the 5 minute clock starts again`)
    if (s) { seen.add(s.country); last = s }
  }
  await b.go('https://1.1.1.1/cdn-cgi/trace', 30000)
  const ip = /ip=(\S+)/.exec(await b.page('document.body.innerText').catch(() => ''))?.[1]
  t.ok(ip && ip !== '', 'pages still load after changing', ip)
  await b.main(`w.setOverlay(true)`); await b.ui(`document.querySelector('.vpn').click()`); await sleep(1500); await b.shot('vpn-rotate')
  await b.ui(`rapid.call('vpn:rotate', false)`)
  await sleep(300)
  const f = await state()
  t.ok(!f.rotate && f.nextAt === 0 && f.want === last.country, 'Fixed stops changing and keeps the current country', JSON.stringify({ want: f.want, country: f.country, nextAt: f.nextAt }))
  await b.ui(`document.querySelector('.vpn').click()`); await sleep(200); await b.ui(`document.querySelector('.vpn').click()`); await sleep(1000); await b.shot('vpn-fixed')
}
await b.ui(`rapid.call('vpn:off')`)
await b.close(); t.end()
