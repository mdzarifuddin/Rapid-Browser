import { useEffect, useState } from 'react'
import { call, on } from './api'

const PATHS: Record<string, string> = {
  back: 'M15 5l-7 7 7 7', next: 'M10 7l5 5-5 5', forward: 'M9 5l7 7-7 7', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6',
  reload: 'M20 12a8 8 0 1 1-2.4-5.7M20 4v5h-5', close: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14', check: 'M5 12.5l4.5 4.5L19 7.5',
  star: 'M12 3.6l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8-4.2-4.1 5.8-.8z',
  shield: 'M12 3l7.5 2.8v5.4c0 4.6-3.1 7.9-7.5 9.8-4.4-1.9-7.5-5.2-7.5-9.8V5.8z',
  download: 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14', menu: 'M5 7h14M5 12h14M5 17h14',
  search: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM20 20l-4.8-4.8',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7.5V12l3 2',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3.5 12h17M12 3c5 5 5 13 0 18-5-5-5-13 0-18z',
  lock: 'M6.5 11h11v8.5h-11zM8.5 11V8a3.5 3.5 0 0 1 7 0v3', warn: 'M12 4l9 16H3zM12 10v4.5M12 17.3v.2',
  sound: 'M5 10v4h3l4 3.5v-11L8 10zM15.5 9a4.5 4.5 0 0 1 0 6', muted: 'M5 10v4h3l4 3.5v-11L8 10zM16 10l4 4M20 10l-4 4',
  puzzle: 'M4.5 8h4.2a2.3 2.3 0 1 1 4.1 0H17v4.2a2.3 2.3 0 1 1 0 4.1V20.5H4.5v-4.3a2.2 2.2 0 1 0 0-4z',
  trusted: 'M12 3l7.5 2.8v5.4c0 4.6-3.1 7.9-7.5 9.8-4.4-1.9-7.5-5.2-7.5-9.8V5.8zM8.5 12l2.5 2.5 4.5-5',
  media: 'M4 5.5h16v9H4zM10.5 8l3.5 2-3.5 2zM12 14.5v6M9 18l3 3 3-3',
  pause: 'M9 6v12M15 6v12', play: 'M8 5.5l10.5 6.5L8 18.5z', pencil: 'M4.5 19.5l1-4L16 5l3 3L8.5 18.5zM14 7l3 3', dots: 'M6 12h.01M12 12h.01M18 12h.01',
  open: 'M13 5h6v6M19 5l-8.5 8.5M17 14.5V19H5V7h4.5',
  vpn: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 12.5l2.7 2.7L16 9.8',
  folder: 'M3.5 6.5h6l2 2.5h9v9.5h-17z', mask: 'M3 9c3-1.5 6-1.5 9 0 3-1.5 6-1.5 9 0-.3 5-2 7-4.5 7-2 0-3-2-4.5-2s-2.5 2-4.5 2C5 16 3.3 14 3 9z',
  key: 'M14.5 13.5a4.5 4.5 0 1 0-4.3-3.2L4 16.5V20h3.5v-2.5H10V15l1.3-1.3M15.7 8.3v.1',
  camera: 'M3.5 7h11v10h-11zM14.5 11l6-3v8l-6-3z', mic: 'M12 14a3 3 0 0 0 3-3V7a3 3 0 0 0-6 0v4a3 3 0 0 0 3 3zM6.5 11a5.5 5.5 0 0 0 11 0M12 16.5V20', bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15zM10 20.5h4', pin: 'M12 21c5-5.5 7-8.5 7-11a7 7 0 0 0-14 0c0 2.5 2 5.5 7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  tab: 'M3.5 6h7l2 3h8v9.5h-17z', window: 'M4 5h16v14H4zM4 9h16', reopen: 'M8 5L4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11H9',
  bookmarks: 'M6.5 4h11v16.5L12 16.2l-5.5 4.3z', bar: 'M4 5h16v14H4zM4 10h16M7 7.5h3M13 7.5h3', zoom: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM20 20l-4.8-4.8M10.5 8v5M8 10.5h5',
  theme: 'M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z', pip: 'M3.5 5.5h17v13h-17zM12 12h6v4h-6z',
  print: 'M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z', pdf: 'M6 3.5h8l4 4v13H6zM14 3.5v4h4M9 13h6M9 16.5h6',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4zM9 14.8a2.2 2.2 0 1 0 0 4.4 2.2 2.2 0 0 0 0-4.4z', quit: 'M12 4v8M7.5 6.8a7.5 7.5 0 1 0 9 0',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3A4 4 0 0 0 13 5.300l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3A4 4 0 0 0 11 18.700l1-1', copy: 'M9 9h10.500v10.500H9zM6 15H4.500V4.500H15V6',
  cut: 'M7 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM17 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM8.5 15.500L16 4M15.5 15.500L8 4', paste: 'M8 5H5.500v15.500h13V5H16M8.5 3.500h7v3.500h-7z',
  undo: 'M8 5L4 9l4 4M4 9h10a5.5 5.5 0 0 1 0 11h-2', redo: 'M16 5l4 4-4 4M20 9H10a5.5 5.5 0 0 0 0 11h2', all: 'M4.5 4.500h15v15h-15zM8.5 12l2.5 2.5 4.5-5',
  image: 'M4 5h16v14H4zM4 16l4.5-4.5 4 4 3-3L20 16.500M15.5 9.500h.01', eye: 'M2.5 12c5-8 14-8 19 0-5 8-14 8-19 0zM12 14.500a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z', blur: 'M2.5 12c5-8 14-8 19 0-5 8-14 8-19 0zM4 20L20 4',
  user: 'M12 11.500a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4.5 20.500c.8-9 14.2-9 15 0', users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 19.500c.6-7.5 12.4-7.5 13 0M15.5 4.300a3.5 3.5 0 0 1 0 6.400M18 13.800c2 .9 3.3 2.8 3.5 5.7',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5.500M12 7.700v.1', translate: 'M3.5 6h10M8.5 4v2M11.5 6c-1 4-4 7-7.5 8.500M5.5 9c1.5 2.5 3.5 4.3 6 5.500M12 20l4-10 4 10M13.3 17h5.4',
  block: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM5.7 5.700l12.6 12.6', skip: 'M5 6l8.5 6L5 18zM18 6v12', trash: 'M5 7h14M9.5 7V4.500h5V7M7 7l.8 12.500h8.400L17 7', level: 'M5 19v-5M12 19V9M19 19V5', megaphone: 'M4 10v4h3l9 4V6l-9 4zM19 10v4M8 14l1 5h2.500l-1-4', music: 'M9 17.500V5.500l10-2v12M6.5 20a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM16.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
}
export function Icon({ name, size = 18, fill = false }: { name: string; size?: number; fill?: boolean }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
}
/** The Rapid mark, drawn to match the app icon. */
export const Logo = ({ size = 16 }: { size?: number }) => <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" className="logo"><defs><linearGradient id="rapid" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#12a0ad" /><stop offset="1" stopColor="#07495a" /></linearGradient></defs><rect x="16" y="16" width="480" height="480" rx="120" fill="url(#rapid)" /><g transform="translate(66 0) skewX(-11)"><path d="M108 122H290a86 86 0 0 1 0 172H156v-54H284a32 32 0 0 0 0-64H108a27 27 0 0 1 0-54zM182 322h62v68h-62z" fill="#fff" /><path d="M262 322h74l53 68h-80z" fill="#ffb648" /></g></svg>

let known: Record<string, string> = {}
const watching = new Set<() => void>()
export const forgetIcons = () => call<Record<string, string>>('icons').then((x) => { known = x; watching.forEach((f) => f()) }, () => {})
let asked: Promise<unknown> | null = null
on((ev) => { if (ev === 'icons') void forgetIcons() })
/** Site icons saved from earlier visits. Nothing is fetched to show them. */
let wanted = new Set<string>(), sending = 0
/** Logos of saved sites that were never opened here are looked up when they are about to be seen. */
function want(name: string) {
  if (!name || !Object.keys(known).length && !asked) return
  wanted.add(name); clearTimeout(sending)
  sending = window.setTimeout(() => { const l = [...wanted]; wanted = new Set(); void call('icons:want', l) }, 250)
}
function useIcon(name: string) {
  const [, redraw] = useState({})
  useEffect(() => { const f = () => redraw({}); watching.add(f); if (asked) f(); else asked = forgetIcons(); return () => { watching.delete(f) } }, [])
  const icon = known[name] ?? known['www.' + name]
  useEffect(() => { if (!icon) want(name) }, [icon, name])
  return icon
}
/** Small pictures for the right-click menu, which Windows draws by itself. Sent once, for light and dark menus and each screen scale. */
export function sendMenuIcons() {
  const names = ['tab', 'link', 'download', 'image', 'copy', 'pip', 'eye', 'undo', 'redo', 'cut', 'paste', 'all', 'search', 'back', 'forward', 'reload', 'print', 'pdf', 'pencil']
  const out: Record<string, Record<string, string>> = {}
  for (const [theme, colour] of [['light', '#3d4852'], ['dark', '#d3dade']]) for (const name of names) for (const scale of [1, 1.25, 1.5, 2]) {
    const c = document.createElement('canvas'), g = c.getContext('2d')!, k = 16 * scale / 24
    c.width = c.height = 16 * scale; g.scale(k, k); g.strokeStyle = colour; g.lineWidth = 1.9; g.lineCap = g.lineJoin = 'round'
    g.stroke(new Path2D(PATHS[name])); (out[theme + name] ??= {})[scale] = c.toDataURL()
  }
  void call('menu:icons', out)
}

/** A site's icon, or its first letter. */
export const Mark = ({ icon, name }: { icon?: string; name: string }) => {
  const saved = useIcon(name), src = icon || saved
  return src ? <img className="fav" src={src} alt="" /> : <span className="fav letter">{(name.replace(/^www\./, '')[0] ?? 'R').toUpperCase()}</span>
}

/** A button that is only an icon. The label is read aloud and shown while the pointer rests on it. */
export const IconButton = ({ icon, label, onClick, strong }: { icon: string; label: string; onClick(): void; strong?: boolean }) =>
  <button type="button" className={'ic act' + (strong ? ' on' : '')} aria-label={label} title={label} onClick={onClick}><Icon name={icon} size={17} /></button>
