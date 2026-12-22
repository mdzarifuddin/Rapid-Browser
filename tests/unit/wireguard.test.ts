import { expect, test } from 'vitest'
import { parseWireGuard, wireproxyConfig } from '../../src/shared/wireguard'

const key = 'A'.repeat(43) + '='
const good = `# My VPN\n[Interface]\nPrivateKey = ${key}\nAddress = 10.2.0.2/32\nDNS = 10.2.0.1\nPostUp = calc.exe\n\n[Peer]\n# NL-1\nPublicKey = ${key}\nAllowedIPs = 0.0.0.0/0\nEndpoint = 1.2.3.4:51820\n[TCPServerTunnel]\nListenPort = 1\nTarget = localhost:22`
test('keeps only known WireGuard settings', () => {
  const out = wireproxyConfig(parseWireGuard(good), 5000)
  expect(out).toContain('Endpoint = 1.2.3.4:51820')
  expect(out).toContain('BindAddress = 127.0.0.1:5000')
  expect(out).not.toMatch(/PostUp|TCPServerTunnel|Target/)
})
test('rejects incomplete files', () => {
  for (const bad of ['', 'hello', good.replace(/Endpoint.*/, ''), good.replace(key, 'short')]) expect(() => parseWireGuard(bad)).toThrow()
})
