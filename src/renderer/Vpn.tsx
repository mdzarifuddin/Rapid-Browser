import { useEffect, useState } from 'react'
import { call, errorText } from './api'
import { TOR_COUNTRIES as COUNTRIES, type VpnState } from '../shared/types'
const names = new Intl.DisplayNames(['en'], { type: 'region' })
const country = (c: string) => { try { return (c && names.of(c)) || 'Unknown place' } catch { return 'Unknown place' } }

/** Minutes and seconds until the next change, ticking. */
function Countdown({ at }: { at: number }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const s = Math.max(0, Math.round((at - now) / 1000))
  return <span>{Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}</span>
}

export function VpnPanel({ v }: { v: VpnState }) {
  const [kind, setKind] = useState<'tor' | 'wireguard'>(v.mode === 'wireguard' || (v.mode === 'off' && v.file) ? 'wireguard' : 'tor')
  const [want, setWant] = useState(v.want), [note, setNote] = useState('')
  const live = v.mode !== 'off'
  const pick = (c: string) => { setWant(c); if (live && v.mode === 'tor') void call('vpn:on', 'tor', c) }
  const file = () => call('vpn:file').then(() => setNote(''), (e) => setNote(errorText(e)))
  return <section className="panel" aria-label="VPN">
    <h2>VPN</h2>
    <div className={'vpnstate ' + v.status} role="status">
      {v.status === 'on' ? <><strong>{country(v.country)}</strong><span>Sites see {v.ip}</span></>
        : v.status === 'connecting' ? <><strong>Connecting</strong><progress max={100} value={v.progress || undefined} aria-label="Connection progress" /></>
        : v.status === 'error' ? <><strong>Not connected</strong><span>{v.note}</span><span>{v.held ? 'Pages are paused so your address stays hidden.' : 'You are browsing without it.'}</span></>
        : <><strong>Off</strong><span>Sites see your own IP address</span></>}
      {v.status === 'on' && v.note && <span>{v.note}</span>}
    </div>
    {!live && <div className="seg" role="group" aria-label="VPN type"><button aria-pressed={kind === 'tor'} onClick={() => setKind('tor')}>Free, Tor</button><button aria-pressed={kind === 'wireguard'} onClick={() => setKind('wireguard')}>My VPN service</button></div>}
    {(live ? v.mode : kind) === 'tor'
      ? <><div className="seg" role="group" aria-label="Country"><button aria-pressed={v.rotate} onClick={() => call('vpn:rotate', true)}>Change every 5 min</button><button aria-pressed={!v.rotate} onClick={() => { void call('vpn:rotate', false); if (v.status === 'on' && COUNTRIES.includes(v.country)) setWant(v.country) }}>Fixed</button></div>
          {v.rotate
            ? v.status === 'on' && <div className="row between"><span className="fine" role="status">{v.changing ? 'Changing country…' : v.nextAt ? <>Next country in <Countdown at={v.nextAt} /></> : ''}</span><button disabled={v.changing} onClick={() => call('vpn:next')}>Change now</button></div>
            : <label className="field"><span>Country</span><select value={want} onChange={(e) => pick(e.target.value)}><option value="">Automatic</option>{COUNTRIES.map((c) => <option key={c} value={c}>{country(c)}</option>)}</select></label>}
          <p>{v.rotate ? 'Moves to another fast country every 5 minutes without stopping pages. Sites you are signed in to may ask you to sign in again.' : 'Stays on one country until you change it.'} No account needed; pages load slower than without it.</p></>
      : <><div className="row between"><span className="txt">{v.file || 'No file chosen'}</span>{!live && <button onClick={file}>{v.file ? 'Change' : 'Choose file'}</button>}</div>
          <p>Faster. Download a WireGuard file from your VPN account, such as Proton VPN or Mullvad.</p></>}
    {note && <p className="error" role="alert">{note}</p>}
    <div className="row">
      {live ? <button className="grow" onClick={() => call('vpn:off')}>{v.status === 'connecting' ? 'Cancel' : 'Turn off'}</button>
        : <button className="primary grow" disabled={kind === 'wireguard' && !v.file} onClick={() => call('vpn:on', kind, kind === 'tor' && !v.rotate ? want : '')}>Turn on</button>}
      {v.status === 'error' && live && <button onClick={() => call('vpn:on', v.mode, v.want)}>Try again</button>}
    </div>
    <p className="fine">Hides your IP address in Rapid only. Sites you sign in to still know you. If it drops, pages stop until it is back.</p>
  </section>
}
