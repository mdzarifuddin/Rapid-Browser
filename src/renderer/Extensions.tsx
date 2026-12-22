import { useCallback, useEffect, useState } from 'react'
import { call, errorText, needsPin } from './api'
import { Mark } from './icons'
import { PinDialog } from './Pin'
import type { ExtensionInfo } from '../shared/types'

export function Extensions() {
  const [list, setList] = useState<ExtensionInfo[]>([]), [link, setLink] = useState(''), [note, setNote] = useState(''), [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState<(() => void) | null>(null)
  const load = useCallback(() => { void call('extensions').then(setList) }, [])
  useEffect(load, [load])
  const run = async (name: string, ...args: unknown[]) => {
    setBusy(true); setNote('')
    try {
      const added = await call(name, ...args)
      if (typeof added === 'string') { setNote(`${added} was added. Reload open pages to use it.`); setLink('') }
    } catch (e) { if (needsPin(e)) setRetry(() => () => void run(name, ...args)); else setNote(errorText(e)) }
    setBusy(false); load()
  }
  return <main className="page"><h1>Extensions</h1>
    <section><h2>Add an extension</h2>
      <p className="fine">Open the Chrome Web Store and click Add to Chrome, or paste an extension's link here. They update by themselves. Extensions that rely on special Chrome features may not fully work.</p>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void run('ext:add', link) }}><input type="search" aria-label="Chrome Web Store link or ID" placeholder="Chrome Web Store link or ID" value={link} onChange={(e) => setLink(e.target.value)} /><button className="primary" disabled={!link.trim() || busy}>{busy ? 'Working…' : 'Add'}</button></form>
      <div className="row"><button onClick={() => call('tab:new', 'https://chromewebstore.google.com/')}>Open Chrome Web Store</button><button disabled={busy} onClick={() => run('ext:folder')}>Add from a folder</button></div>
      {note && <p role="status">{note}</p>}
    </section>
    {!list.length && <p className="empty">Extensions you add will be listed here. They are off in private windows.</p>}
    <ul className="list">{list.map((x) => <li key={x.id} className="dl"><div className="line"><Mark icon={x.icon} name={x.name} />
      <span className="grow"><b>{x.name}</b> <small className="inline">{x.version}</small>{x.description && <small>{x.description}</small>}<small>{x.allSites ? 'Can read and change all sites' : 'Works on some sites'}{x.permissions.length ? ` · Uses ${x.permissions.slice(0, 6).join(', ')}` : ''}</small></span>
      {x.options && <button onClick={() => call('ext:open', x.id, 'options')}>Options</button>}<button disabled={busy} onClick={() => run('ext:remove', x.id)}>Remove</button></div></li>)}</ul>
    {retry && <PinDialog create={false} onCancel={() => setRetry(null)} onDone={() => { const r = retry; setRetry(null); r() }} />}
  </main>
}
