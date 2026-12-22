import { useEffect, useRef, useState } from 'react'
import { call, errorText } from './api'

/** Asks for the family PIN, or creates one. Both leave settings unlocked for a few minutes. */
export function PinDialog({ create, onDone, onCancel }: { create: boolean; onDone(): void; onCancel(): void }) {
  const [pin, setPin] = useState(''), [again, setAgain] = useState(''), [msg, setMsg] = useState(''), [code, setCode] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      if (create) {
        if (!/^\d{4,12}$/.test(pin)) return setMsg('Use 4 to 12 digits.')
        if (pin !== again) return setMsg('The two PINs do not match.')
        return setCode(await call('pin:set', pin))
      }
      const r = await call('pin:unlock', pin)
      if (r.ok) return onDone()
      setPin(''); setMsg(r.wait ? `Too many tries. Wait ${r.wait} seconds.` : 'That PIN is not right.')
    } catch (x) { setMsg(errorText(x)) }
  }
  return <div className="scrim">
    <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="pin-title" onSubmit={submit} onKeyDown={(e) => { if (e.key === 'Escape' && !code) { e.stopPropagation(); onCancel() } }}>
      {code ? <>
        <h2 id="pin-title">Save your recovery code</h2>
        <p>If you forget the PIN, this code unlocks Rapid. It is shown only once.</p>
        <p className="code">{code}</p>
        <div className="row end"><button type="button" className="primary" onClick={onDone}>I saved it</button></div>
      </> : <>
        <h2 id="pin-title">{create ? 'Create a family PIN' : 'Enter family PIN'}</h2>
        <p>{create ? 'Turning off picture blur and seeing saved passwords will need this PIN.' : 'This unlocks family settings for 5 minutes. A recovery code works too.'}</p>
        <label>PIN<input ref={ref} type="password" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} /></label>
        {create && <label>Repeat PIN<input type="password" autoComplete="off" value={again} onChange={(e) => setAgain(e.target.value)} /></label>}
        <p className="error" role="alert">{msg}</p>
        <div className="row end"><button type="button" onClick={onCancel}>Cancel</button><button className="primary">{create ? 'Create PIN' : 'Unlock'}</button></div>
      </>}
    </form>
  </div>
}
