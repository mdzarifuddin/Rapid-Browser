/** Reads a WireGuard .conf file. Only known settings are kept, so a file cannot add commands or open ports. */
const ALLOWED: Record<string, string[]> = {
  Interface: ['PrivateKey', 'Address', 'DNS', 'MTU'],
  Peer: ['PublicKey', 'PresharedKey', 'AllowedIPs', 'Endpoint', 'PersistentKeepalive'],
}
export interface WireGuard { Interface: Record<string, string>; Peer: Record<string, string>[] }
export function parseWireGuard(text: string): WireGuard {
  const out: WireGuard = { Interface: {}, Peer: [] }
  let into: Record<string, string> | null = null, kind = ''
  for (const raw of text.slice(0, 20_000).split(/\r?\n/)) {
    const line = raw.replace(/[#;].*$/, '').trim()
    const head = /^\[(\w+)\]$/.exec(line)?.[1]
    if (head) {
      kind = Object.keys(ALLOWED).find((k) => k.toLowerCase() === head.toLowerCase()) ?? ''
      into = kind === 'Interface' ? out.Interface : kind === 'Peer' ? {} : null
      if (kind === 'Peer') out.Peer.push(into!)
      continue
    }
    const at = line.indexOf('=')
    if (!into || at < 1) continue
    const key = ALLOWED[kind].find((k) => k.toLowerCase() === line.slice(0, at).trim().toLowerCase()), value = line.slice(at + 1).trim()
    if (key && value) into[key] = into[key] ? `${into[key]}, ${value}` : value
  }
  const key = /^[A-Za-z0-9+/]{43}=$/
  if (!key.test(out.Interface.PrivateKey ?? '') || !out.Interface.Address || !out.Peer.length || !out.Peer.every((p) => key.test(p.PublicKey ?? '') && /^[^\s,]+:\d+$/.test(p.Endpoint ?? '')))
    throw new Error('This is not a complete WireGuard file')
  return out
}
export function wireproxyConfig(w: WireGuard, port: number) {
  const block = (name: string, v: Record<string, string>) => `[${name}]\n` + Object.entries(v).map(([k, x]) => `${k} = ${x}`).join('\n') + '\n'
  return [block('Interface', w.Interface), ...w.Peer.map((p) => block('Peer', p)), block('Socks5', { BindAddress: `127.0.0.1:${port}` })].join('\n')
}
