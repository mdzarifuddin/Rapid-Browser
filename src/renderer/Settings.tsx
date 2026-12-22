import { useEffect, useState } from 'react'
import { call, errorText, needsPin, on } from './api'
import { PinDialog } from './Pin'
import { Switch } from './Panels'
import { PasswordList, Permissions } from './Passwords'
import { Icon, IconButton } from './icons'
import type { Profile, SettingsView, UpdateState } from '../shared/types'

export function useSettings() {
  const [s, set] = useState<SettingsView | null>(null)
  useEffect(() => { void call('settings').then(set); return on((ev, a) => { if (ev === 'settings') set(a) }) }, [])
  return s
}

const SKIPS: [string, string, string][] = [['sponsor', 'Paid sponsors', 'megaphone'], ['selfpromo', 'Self-promotion and merch', 'user'], ['interaction', 'Subscribe and like reminders', 'star'], ['intro', 'Intros', 'play'], ['outro', 'End screens and credits', 'skip'], ['preview', 'Previews and recaps', 'eye'], ['filler', 'Off-topic filler', 'dots'], ['music_offtopic', 'Parts of music videos without music', 'music']]

const PART_ICONS: Record<string, string> = { 'Family protection': 'users', Passwords: 'key', 'Site permissions': 'camera', 'Ads and privacy': 'shield', YouTube: 'play', 'Search and start': 'search', Translation: 'translate', Appearance: 'theme', Profiles: 'user', 'Backup and move': 'folder', About: 'info' }

function updateText(u: UpdateState | null) {
  switch (u?.status) {
    case 'checking': return 'Looking for a new version…'
    case 'latest': return 'Rapid is up to date.'
    case 'downloading': return `Downloading version ${u.version}… ${u.progress}%`
    case 'ready': return `Version ${u.version} is ready. It is put in when Rapid restarts.`
    case 'error': return `Could not check for updates: ${u.error}`
    default: return 'Rapid updates itself in the background.'
  }
}

type Summary = { bookmarks: number; history: number; passwords: number; extensions: number }
const told = (r: Summary) => `${r.bookmarks} bookmarks, ${r.history} history entries, ${r.passwords} passwords, ${r.extensions} extensions`

/** Back up this profile to a file and bring it back on this or another PC, or move bookmarks and passwords to another browser. */
function Backup({ say, withPin }: { say(t: string): void; withPin(run: () => Promise<unknown>): void }) {
  const [pw, setPw] = useState(''), [pw2, setPw2] = useState(''), [file, setFile] = useState<string | null>(null), [rpw, setRpw] = useState(''), [busy, setBusy] = useState(false)
  const busyRun = (run: () => Promise<unknown>) => () => { setBusy(true); return run().finally(() => setBusy(false)) }
  const save = busyRun(() => call<Summary | null>('backup:export', pw).then((r) => { if (r) { say('Backup saved: ' + told(r) + '.'); setPw(''); setPw2('') } }))
  const restore = busyRun(() => call<Summary>('backup:import', rpw).then((r) => { say('Restored: ' + told(r) + ' added.'); setFile(null); setRpw('') }))
  return <>
    <section><h2>Back up this profile</h2>
      <p className="fine">Saves bookmarks, history, saved passwords, site permissions, the extension list and settings in one file, locked with a password you choose. Use it to restore later or on another PC. Sign-ins to sites (cookies) are not included, so sites ask you to sign in again.</p>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); withPin(save) }}>
        <input type="password" aria-label="Backup password" placeholder="Backup password (at least 6 characters)" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} />
        <input type="password" aria-label="Backup password again" placeholder="The same password again" autoComplete="new-password" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        {pw2 && pw !== pw2 && <span className="error">The passwords are not the same.</span>}
        <div className="row"><button className="primary" disabled={busy || pw.length < 6 || pw !== pw2}>Save backup…</button></div>
      </form>
      <p className="fine">Keep the password safe: without it the backup cannot be opened.</p>
    </section>
    <section><h2>Restore a backup</h2>
      <p className="fine">Adds everything from a Rapid backup to this profile. Nothing here is deleted, and extensions are downloaded again from the Chrome Web Store.</p>
      <div className="row"><button disabled={busy} onClick={() => void call<string | null>('backup:pick').then((f) => { if (f) setFile(f) })}>{file ? 'Choose another file…' : 'Choose backup file…'}</button>{file && <span className="txt">{file}</span>}</div>
      {file && <form className="row" onSubmit={(e) => { e.preventDefault(); withPin(restore) }}>
        <input type="password" aria-label="Password of the backup" placeholder="Password of the backup" value={rpw} onChange={(e) => setRpw(e.target.value)} />
        <button className="primary" disabled={busy || !rpw}>Restore</button></form>}
    </section>
    <section><h2>Move to or from another browser</h2>
      <p className="fine">Chrome, Edge, Brave and Firefox can read these files. The passwords file is not encrypted: delete it after importing.</p>
      <div className="row">
        <button onClick={() => call('export:file').then((ok) => { if (ok) say('Bookmarks saved as an HTML file.') }, (e) => say(errorText(e)))}>Export bookmarks</button>
        <button onClick={() => call('import:file').then((r) => { if (r) say(`${r.added} bookmarks added.`) }, (e) => say(errorText(e)))}>Import bookmarks</button>
      </div>
      <div className="row">
        <button onClick={() => withPin(() => call<number | null>('passwords:export').then((n) => { if (n !== null) say(`${n} passwords saved as a CSV file.`) }))}>Export passwords</button>
        <button onClick={() => withPin(() => call<{ found: number; added: number } | null>('passwords:import').then((r) => { if (r) say(`${r.added} of ${r.found} passwords added.`) }))}>Import passwords</button>
      </div>
    </section>
  </>
}

export function Settings() {
  const s = useSettings()
  const [pin, setPin] = useState<{ create: boolean; then?: () => void } | null>(null), [note, setNote] = useState('')
  const [ver, setVer] = useState<{ app: string; chromium: string } | null>(null), [filters, setFilters] = useState<string | null>(null)
  const [part, setPart] = useState('Family protection')
  const [profiles, setProfiles] = useState<Profile[]>([]), [dns, setDns] = useState(true)
  const loadProfiles = () => call('profiles').then(setProfiles)
  const [upd, setUpd] = useState<UpdateState | null>(null)
  useEffect(() => { void call('version').then(setVer); void loadProfiles(); void call('update:state').then(setUpd); return on((ev, a) => { if (ev === 'update') setUpd(a) }) }, [])
  useEffect(() => { const t = setTimeout(() => void call('dns:status').then(setDns), 1500); return () => clearTimeout(t) }, [])
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(''), 6000); return () => clearTimeout(t) }, [note])
  if (!s) return null

  const set = async (patch: Partial<SettingsView>, saved = '') => {
    const run = () => call('settings:update', patch).then(() => { if (saved) setNote(saved) })
    try { await run() } catch (e) {
      if (needsPin(e)) setPin({ create: !s.hasPin, then: () => void run().catch((x) => setNote(errorText(x))) }); else setNote(errorText(e))
    }
  }
  const changePin = () => setPin(!s.hasPin || s.unlocked ? { create: true } : { create: false, then: () => setPin({ create: true }) })
  const hosts = (k: 'blurOff' | 'shieldOff', label: string) => s[k].length > 0 && <div className="hosts"><h3>{label}</h3>
    {s[k].map((h) => <div className="row between" key={h}><span>{h}</span><IconButton icon="close" label={`Remove ${h}`} onClick={() => set({ [k]: s[k].filter((x) => x !== h) })} /></div>)}</div>
  const updateLists = async () => {
    setNote('Updating block lists…')
    setNote(await call('lists:update') ? 'Block lists are up to date.' : 'Some lists could not be updated. The current ones still work.')
  }

  const parts = ['Family protection', 'Passwords', 'Site permissions', 'Ads and privacy', 'YouTube', 'Search and start', ...(s.translateAlways.length + s.translateNever.length ? ['Translation'] : []), 'Appearance', 'Profiles', 'Backup and move', 'About']
  const open = parts.includes(part) ? part : parts[0]
  return <main className="page split"><nav aria-label="Settings"><h1>Settings</h1>{parts.map((x) => <button key={x} aria-current={x === open} onClick={() => setPart(x)}><Icon name={PART_ICONS[x]} />{x}</button>)}</nav><div>
    {open === 'Family protection' && <section><h2>Family protection</h2>
      <p className="fine">{s.unlocked ? 'Unlocked for up to 5 minutes.' : s.hasPin ? 'Locked with your PIN.' : 'No PIN yet. Create one so others cannot turn the blur off.'}</p>
      <div className="field"><Icon name="lock" /><span className="grow">Adult sites are blocked<small>Always on. It cannot be turned off, and no PIN or VPN opens them</small></span><Icon name="check" /></div>
      <p className="fine">{dns ? 'Site names are also checked with the Cloudflare family filter, so Cloudflare sees which sites you open.' : 'The Cloudflare family filter cannot be reached on this network. The built-in list still works.'}</p>
      <Switch icon="block" label="Block Reddit, X and Tumblr" note="These mix normal and adult posts" on={s.blockMixed} onChange={(v) => set({ blockMixed: v })} />
      <Switch icon="blur" label="Blur adult pictures and videos" note="Checked on this PC and never uploaded. It can make mistakes" on={s.blur} onChange={(v) => set({ blur: v })} />
      <label className="field"><Icon name="level" /><span className="grow">Blur level<small>Strict also covers swimwear and underwear</small></span>
        <select value={s.blurLevel} onChange={(e) => set({ blurLevel: e.target.value as SettingsView['blurLevel'] })}><option value="normal">Normal</option><option value="strict">Strict</option></select></label>
      {hosts('blurOff', 'Sites without blur')}
      <div className="row"><button onClick={changePin}>{s.hasPin ? 'Change PIN' : 'Create PIN'}</button>{s.unlocked && <button onClick={() => call('pin:lock')}>Lock now</button>}</div>
    </section>}
    {open === 'Passwords' && <section><h2>Passwords</h2>
      <Switch icon="key" label="Offer to save passwords" on={s.savePasswords} onChange={(v) => set({ savePasswords: v })} />
      <Switch icon="user" label="Sign in by itself" note="Once per site after each start, when one account is saved" on={s.autoLogin} onChange={(v) => set({ autoLogin: v })} />
      <Switch icon="lock" label="Ask for the PIN once after each start" note="Also after Windows was locked. Changing this needs the PIN" on={s.passPin} onChange={(v) => set({ passPin: v })} />
      <PasswordList ask={(then) => setPin({ create: !s.hasPin, then })} say={setNote} />
      <p className="fine">Passwords are encrypted by Windows and stay on this PC. Seeing, copying or deleting one always needs the PIN.</p>
    </section>}
    {open === 'Site permissions' && <section><h2>Site permissions</h2>
      <p className="fine">Your answer is remembered. Turn one off to block it, or remove it so the site asks again.</p>
      <Permissions empty="No site has asked for anything yet." />
    </section>}
    {open === 'Ads and privacy' && <section><h2>Ads and privacy</h2>
      <Switch icon="shield" label="Block ads and trackers" on={s.shield} onChange={(v) => set({ shield: v })} />
      <Switch icon="block" label="Close pop-ups that sites open by themselves" note="Newsletter, sign-up and offer boxes are hidden and closed for you. Boxes you open yourself stay" on={s.quietPopups} onChange={(v) => set({ quietPopups: v })} />
      <Switch icon="lock" label="Always use secure connections" on={s.httpsFirst} onChange={(v) => set({ httpsFirst: v })} />
      <Switch icon="link" label="Remove tracking codes from links" on={s.stripTracking} onChange={(v) => set({ stripTracking: v })} />
      <Switch icon="trash" label="Clear everything when Rapid closes" note="Signs you out of all sites" on={s.clearOnExit} onChange={(v) => set({ clearOnExit: v })} />
      {hosts('shieldOff', 'Sites with ads allowed')}
      <label className="stack">My filters<textarea rows={4} spellCheck={false} placeholder="example.com##.banner" value={filters ?? s.customFilters} onChange={(e) => setFilters(e.target.value)} /></label>
      <div className="row"><button disabled={filters === null} onClick={() => set({ customFilters: filters! }, 'Filters saved.').then(() => setFilters(null))}>Save filters</button><button onClick={updateLists}>Update block lists</button></div>
    </section>}
    {open === 'YouTube' && <section><h2>YouTube</h2><h3>Skip these parts</h3>
      <p className="fine">Uses times marked by the SponsorBlock community (sponsor.ajay.app), so new videos may not have them yet.</p>
      {SKIPS.map(([id, label, icon]) => <Switch key={id} icon={icon} label={label} on={s.skip.includes(id)} onChange={(v) => set({ skip: v ? [...s.skip, id] : s.skip.filter((x) => x !== id) })} />)}
    </section>}
    {open === 'Search and start' && <section><h2>Search and start</h2>
      <label className="field"><Icon name="search" /><span className="grow">Search engine</span><select value={s.engine} onChange={(e) => set({ engine: e.target.value as SettingsView['engine'] })}><option value="google">Google</option><option value="duckduckgo">DuckDuckGo</option><option value="bing">Bing</option></select></label>
      <Switch icon="search" label="Show live search suggestions" note="Sends what you type in the address bar to your search engine" on={s.suggestions} onChange={(v) => set({ suggestions: v })} />
      <Switch icon="reopen" label="Reopen my tabs at start" on={s.restore} onChange={(v) => set({ restore: v })} />
    </section>}
    {open === 'Translation' && <section><h2>Translation</h2>
      {(['translateAlways', 'translateNever'] as const).flatMap((k) => s[k].map((l) => <div className="row between" key={k + l}><span>{k === 'translateAlways' ? 'Always translate' : 'Never offer for'} {new Intl.DisplayNames(['en'], { type: 'language' }).of(l)}</span><IconButton icon="close" label={`Remove ${l}`} onClick={() => set({ [k]: s[k].filter((x) => x !== l) })} /></div>))}
    </section>}
    {open === 'Appearance' && <section><h2>Appearance</h2>
      <label className="field"><Icon name="theme" /><span className="grow">Theme</span><select value={s.theme} onChange={(e) => set({ theme: e.target.value as SettingsView['theme'] })}><option value="system">Match Windows</option><option value="light">Light</option><option value="dark">Dark</option></select></label>
      <Switch icon="bar" label="Show bookmarks bar" on={s.bookmarkBar} onChange={(v) => set({ bookmarkBar: v })} />
    </section>}
    {open === 'Profiles' && <section><h2>Profiles</h2>{profiles.map((p) => <div className="row between" key={p.id}>
      <input aria-label="Profile name" defaultValue={p.name} maxLength={30} onBlur={(e) => { if (e.target.value !== p.name) void call('profile:rename', p.id, e.target.value).then(loadProfiles) }} />
      {profiles.length > 1 && <IconButton icon="close" label={`Delete ${p.name}`} onClick={() => call('profile:delete', p.id).then(loadProfiles, (e) => setNote(errorText(e)))} />}</div>)}
    </section>}
    {open === 'Backup and move' && <Backup say={setNote} withPin={(run) => run().catch((e) => { if (needsPin(e)) setPin({ create: !s.hasPin, then: () => void run().catch((x) => setNote(errorText(x))) }); else setNote(errorText(e)) })} />}
    {open === 'About' && <section><h2>About</h2><p>Rapid {ver?.app}, Chromium {ver?.chromium}</p>
      <div className="row"><span className="grow" role="status">{updateText(upd)}</span>
        {upd?.status === 'ready' ? <button className="primary" onClick={() => call('update:install')}>Restart to update</button>
          : <button disabled={upd?.status === 'checking' || upd?.status === 'downloading'} onClick={() => call('update:check')}>Check for updates</button>}</div><p className="fine">Known sites come from the Majestic Million (CC BY 3.0). Sponsor times come from SponsorBlock (CC BY-NC-SA 4.0). Adult site lists by StevenBlack/hosts and 4skinSkywalker (MIT) and Bon-Appetit/porn-domains (CC BY-SA 4.0). VPN by Tor (BSD) and wireproxy (ISC). Rapid is not made or endorsed by the Tor Project.</p><button onClick={() => call('default-browser').catch((e) => setNote(errorText(e)))}>Make Rapid the default browser</button></section>}
    </div>{note && <p className="toast" role="status">{note}</p>}
    {pin && <PinDialog key={String(pin.create)} create={pin.create} onCancel={() => setPin(null)} onDone={() => { const p = pin; setPin(null); p.then?.() }} />}
  </main>
}
