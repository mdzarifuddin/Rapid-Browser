// VPN: a real WireGuard tunnel to a server on this PC, then the real Tor network.
import http from 'http'
import { spawn } from 'child_process'
import { generateKeyPairSync } from 'crypto'
import { readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { sleep, start, suite, until } from './helpers.mjs'

const t = suite('vpn'), b = await start()
const state = () => b.main('return T.vpn.state')
const pair = () => { const k = generateKeyPairSync('x25519'), raw = (x, type) => x.export({ format: 'der', type }).subarray(-32).toString('base64'); return { priv: raw(k.privateKey, 'pkcs8'), pub: raw(k.publicKey, 'spki') } }

// ---- WireGuard
let hits = 0
const site = http.createServer((q, r) => { hits++; r.setHeader('content-type', 'text/html'); r.end(q.url === '/trace' ? 'ip=1.1.1.1\nloc=AU\n' : '<title>Inside</title>inside the tunnel') }).listen(0, '127.0.0.1')
await until(() => site.address())
const srv = pair(), cli = pair(), udp = 40000 + Math.floor(Math.random() * 9000), conf = join(b.dir, 'server.conf')
writeFileSync(conf, `[Interface]\nPrivateKey = ${srv.priv}\nAddress = 10.9.0.1/32\nListenPort = ${udp}\n[Peer]\nPublicKey = ${cli.pub}\nAllowedIPs = 10.9.0.2/32\n[TCPServerTunnel]\nListenPort = 80\nTarget = 127.0.0.1:${site.address().port}\n`)
const server = spawn('resources/vpn/wireproxy.exe', ['-c', conf], { stdio: 'ignore' })
const file = `[Interface]\nPrivateKey = ${cli.priv}\nAddress = 10.9.0.2/32\n[Peer]\nPublicKey = ${srv.pub}\nAllowedIPs = 0.0.0.0/0\nEndpoint = 127.0.0.1:${udp}\n`
const urls = await b.main('return T.vpn.traceUrls')
await b.main(`T.vpn.traceUrls=['http://10.9.0.1/trace'];T.vpn.importFile('home.conf',arg)`, file)
t.ok(!readFileSync(join(b.dir, 'vpn', 'wireguard.bin')).includes(cli.priv.slice(0, 20)), 'the VPN key is stored encrypted')
await b.ui(`rapid.call('vpn:on','wireguard')`)
t.ok(await until(async () => (await state()).status === 'on', 20000), 'a WireGuard file connects', JSON.stringify(await state()).slice(0, 160))
t.ok((await state()).country === 'AU', 'the connected country is shown')
await b.go('http://10.9.0.1/', 8000)
t.ok(await b.page(`document.body.innerText==='inside the tunnel'`).catch(() => false), 'pages load through the tunnel', `${hits} requests`)
const reach = (u) => b.main(`return w.ctx.ses.fetch('${u}',{signal:AbortSignal.timeout(6000)}).then(r=>r.status,()=>0)`)
await b.main(`T.vpn.child.kill()`)
await until(async () => (await state()).status !== 'on', 3000)
t.ok((await state()).held && await reach('https://example.com/') === 0, 'if the tunnel drops, nothing goes over the normal connection')
t.ok(await until(async () => (await state()).status === 'on', 15000), 'it reconnects by itself')
server.kill(); site.close(); site.closeAllConnections()
await b.ui(`rapid.call('vpn:off')`)
t.ok(await until(() => reach('https://example.com/'), 8000), 'turning it off brings the normal connection back')

// ---- Tor
const own = /ip=(.+)/.exec(await (await fetch(urls[0])).text())[1]
await b.main('T.vpn.traceUrls=arg', urls)
const t0 = Date.now()
await b.ui(`rapid.call('vpn:on','tor')`)
const on = await until(async () => { const s = await state(); return (s.status === 'on' || s.status === 'error') && s }, 70000)
t.ok(on?.status === 'on' && on.ip !== own && /^[A-Z]{2}$/.test(on.country), 'Tor connects and shows its country', on ? `${on.country} ${on.note} in ${Math.round((Date.now() - t0) / 1000)} s` : JSON.stringify(await state()))
if (on?.status === 'on') {
  const secret = `leak${Date.now()}.example.com`, log = join(b.dir, 'net.json')
  await b.main(`await w.ctx.ses.netLog.startLogging(arg)`, log)
  await b.go(urls[0], 30000)
  const seen = /ip=(\S+)/.exec(await b.page('document.body.innerText').catch(() => ''))?.[1]
  t.ok(seen && seen !== own, 'sites see the Tor address, not the real one')
  await b.page(`for(const rel of ['dns-prefetch','preconnect']){const l=document.createElement('link');l.rel=rel;l.href='https://${secret}';document.head.append(l)}new Image().src='https://${secret}/a.png';0`)
  await sleep(4000)
  await b.main(`await w.ctx.ses.netLog.stopLogging()`)
  const j = JSON.parse(readFileSync(log, 'utf8')), types = Object.fromEntries(Object.entries(j.constants.logEventTypes).map(([k, v]) => [v, k]))
  const named = j.events.filter((e) => JSON.stringify(e.params ?? {}).includes(secret)).map((e) => types[e.type])
  // Anything sent to a DNS server is a plain UDP/TCP attempt, or Windows doing the lookup.
  const kinds = [...new Set(named.filter((x) => /RESOLVER|DNS/.test(x)))], attempts = j.events.filter((e) => /DNS_TRANSACTION_ATTEMPT|DNS_TRANSACTION_TCP_ATTEMPT|SYSTEM_TASK/.test(types[e.type]))
  const known = Object.values(types).filter((x) => /^DNS_TRANSACTION_ATTEMPT$|SYSTEM_TASK$/.test(x))
  t.ok(known.length === 2 && named.length && !attempts.length, 'site names are not looked up outside the VPN', `watching ${known.join(' ')}, ${named.length} events, ${attempts.length} outside lookups, ${kinds.join(' ')}`)
  t.ok(await b.main(`return w.ctx.ses.resolveHost('example.org').then(()=>0,()=>1)`), 'a direct lookup of a real site fails while the VPN is on')
  t.ok(await b.main(`return w.active.wc.getWebRTCIPHandlingPolicy()==='disable_non_proxied_udp'`), 'video calls cannot reveal the real address')
  const top = readFileSync('tests/e2e/adult-top1000.txt', 'utf8').trim().split(/\r?\n/)
  const open = await b.main('return arg.filter((h) => !T.familyBlock(h))', top)
  t.ok(top.length === 1000 && !open.length, 'the 1000 most visited adult sites are blocked with the VPN on', open.slice(0, 5).join(' '))
  // Opening such sites over a proxy is checked in stress.mjs, inside the browser.
  await b.main(`w.setOverlay(true)`); await b.ui(`document.querySelector('.vpn').click()`); await sleep(1500); await b.shot('vpn')
}
await b.ui(`rapid.call('vpn:off')`)
t.ok(await until(() => b.main(`return w.ctx.ses.resolveHost('example.org').then(()=>1,()=>0)`), 8000), 'lookups work again after turning it off')
await b.close(); t.end()
