import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { DatabaseSync } from 'node:sqlite'
import { isSafeBookmarkUrl, parseChromiumBookmarks, type ImportNode } from '../shared/bookmarks'

export interface Source { id: string; name: string; file: string }

const ls = (d: string) => { try { return readdirSync(d) } catch { return [] } }

export function findSources(): Source[] {
  const local = process.env.LOCALAPPDATA ?? '', roam = process.env.APPDATA ?? ''
  const out: Source[] = []
  for (const [name, dir] of [
    ['Chrome', join(local, 'Google/Chrome/User Data')], ['Edge', join(local, 'Microsoft/Edge/User Data')],
    ['Brave', join(local, 'BraveSoftware/Brave-Browser/User Data')], ['Opera', join(roam, 'Opera Software/Opera Stable')],
  ]) for (const p of ['', ...ls(dir).filter((x) => x === 'Default' || x.startsWith('Profile '))]) {
    const file = join(dir, p, 'Bookmarks')
    if (existsSync(file)) out.push({ id: `${name}:${p}`, name: p && p !== 'Default' ? `${name} (${p})` : name, file })
  }
  const ff = join(roam, 'Mozilla/Firefox/Profiles')
  for (const p of ls(ff)) { const file = join(ff, p, 'places.sqlite'); if (existsSync(file)) out.push({ id: `Firefox:${p}`, name: `Firefox (${p.split('.').pop()})`, file }) }
  return out
}

function readFirefox(file: string): ImportNode[] {
  // Firefox keeps its database locked while open, so read a private copy.
  const dir = mkdtempSync(join(tmpdir(), 'rapid-import-'))
  try {
    copyFileSync(file, join(dir, 'p.sqlite'))
    if (existsSync(file + '-wal')) copyFileSync(file + '-wal', join(dir, 'p.sqlite-wal'))
    const db = new DatabaseSync(join(dir, 'p.sqlite'))
    const rows = db.prepare('SELECT b.id,b.parent,b.type,b.title,b.guid,p.url FROM moz_bookmarks b LEFT JOIN moz_places p ON p.id=b.fk ORDER BY b.parent,b.position').all() as any[]
    db.close()
    const build = (parent: number): ImportNode[] => rows.filter((r) => r.parent === parent && r.guid !== 'tags________').flatMap((r): ImportNode[] => {
      if (r.type === 1) return isSafeBookmarkUrl(r.url ?? '') ? [{ title: r.title || r.url, url: r.url }] : []
      if (r.type !== 2) return []
      const children = build(r.id)
      return children.length ? [{ title: r.title || 'Folder', children }] : []
    })
    const root = rows.find((r) => r.guid === 'root________')
    return root ? build(root.id) : []
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

export function readSource(id: string): ImportNode[] {
  const s = findSources().find((x) => x.id === id)
  if (!s) throw new Error('That browser was not found')
  return s.id.startsWith('Firefox') ? readFirefox(s.file) : parseChromiumBookmarks(readFileSync(s.file, 'utf8'))
}
