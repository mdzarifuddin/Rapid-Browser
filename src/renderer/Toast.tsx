import { useEffect, useState } from 'react'
import { call, on } from './api'
import { Icon, Logo } from './icons'
import type { UpdateState } from '../shared/types'

/** The note at the top right of each window when a new version is ready. */
export function UpdateToast() {
  const [u, setU] = useState<UpdateState | null>(null)
  useEffect(() => { void call('update:state').then(setU); return on((ev, a) => { if (ev === 'update') setU(a) }) }, [])
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if (e.key === 'Escape') void call('update:dismiss') }
    addEventListener('keydown', f)
    return () => removeEventListener('keydown', f)
  }, [])
  if (!u || u.status !== 'ready') return null
  return <div className="update-note" role="alertdialog" aria-labelledby="update-title" aria-describedby="update-text">
    <Logo size={32} />
    <div className="grow">
      <b id="update-title">Rapid {u.version} is ready</b>
      <p id="update-text" className="fine">Restart to update now, or it is put in the next time Rapid closes.</p>
      <div className="row"><button className="primary" onClick={() => call('update:install')}><Icon name="reload" size={15} />Restart now</button><button onClick={() => call('update:dismiss')}>Later</button></div>
    </div>
    <button className="ic" aria-label="Close" title="Close" onClick={() => call('update:dismiss')}><Icon name="close" size={15} /></button>
  </div>
}
