import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, existsSync, renameSync } from 'fs'
import { join } from 'path'
import type { Bookmark, DownloadItem, HistoryItem } from '../shared/types'
import type { Login } from './passwords'
import type { ImportNode } from '../shared/bookmarks'

const SCHEMA = `
PRAGMA journal_mode=WAL;
PRAGMA synchronous=NORMAL;
PRAGMA secure_delete=ON;
CREATE TABLE IF NOT EXISTS history(url TEXT PRIMARY KEY, title TEXT NOT NULL, visits INTEGER NOT NULL, last INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS history_last ON history(last);
CREATE TABLE IF NOT EXISTS searches(q TEXT PRIMARY KEY, last INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS bookmarks(id INTEGER PRIMARY KEY, parent INTEGER NOT NULL, title TEXT NOT NULL, url TEXT, pos INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS bookmarks_url ON bookmarks(url);
CREATE TABLE IF NOT EXISTS downloads(id INTEGER PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS logins(id INTEGER PRIMARY KEY, host TEXT NOT NULL, user TEXT NOT NULL, secret TEXT NOT NULL, last INTEGER NOT NULL, UNIQUE(host,user));
CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT NOT NULL);`

const like = (q: string) => '%' + q.replace(/[\\%_]/g, '\\$&') + '%'

/** One profile's data. A null directory keeps everything in memory (private windows). */
export class Store {
  private db: DatabaseSync
  constructor(dir: string | null) {
    if (!dir) { this.db = new DatabaseSync(':memory:'); this.db.exec(SCHEMA); return }
    mkdirSync(dir, { recursive: true })
    const file = join(dir, 'data.db')
    let db: DatabaseSync | undefined
    try { db = new DatabaseSync(file); db.exec(SCHEMA); this.db = db } catch (e) {
      // Keep a damaged database for recovery and start clean instead of failing to open.
      console.error('Profile database damaged, starting a new one', e)
      try { db?.close() } catch { /* not open */ }
      const stamp = Date.now()
      for (const s of ['', '-wal', '-shm']) if (existsSync(file + s)) renameSync(file + s, `${file}.damaged-${stamp}${s}`)
      this.db = new DatabaseSync(file); this.db.exec(SCHEMA)
    }
  }
  logins(host?: string) { return host === undefined ? this.all<Login>('SELECT * FROM logins ORDER BY host,user') : this.all<Login>('SELECT * FROM logins WHERE host=? ORDER BY last DESC', host) }
  saveLogin(host: string, user: string, secret: string) { this.run('INSERT INTO logins(host,user,secret,last) VALUES(?,?,?,?) ON CONFLICT(host,user) DO UPDATE SET secret=excluded.secret,last=excluded.last', host, user, secret, Date.now()) }
  touchLogin(id: number) { this.run('UPDATE logins SET last=? WHERE id=?', Date.now(), id) }
  removeLogin(id: number) { this.run('DELETE FROM logins WHERE id=?', id) }
  /** Answers given to sites, such as the camera: [origin and kind, 'allow' or 'deny'] */
  permissions() { return this.all<{ k: string; v: string }>("SELECT k,v FROM kv WHERE k LIKE 'perm:%' ORDER BY k").map((r) => [r.k.slice(5), JSON.parse(r.v)] as [string, string]) }
  remove(k: string) { this.run('DELETE FROM kv WHERE k=?', k) }

  private blockedNew = 0
  /** Counted in memory and written now and then, so blocking stays fast. */
  addBlocked() { if (++this.blockedNew >= 40) this.blockedTotal() }
  blockedTotal() { const n = this.get('stat:blocked', 0) + this.blockedNew; if (this.blockedNew) { this.set('stat:blocked', n); this.blockedNew = 0 } return n }
  close() { try { this.blockedTotal() } catch { /* already closed */ } try { this.db.close() } catch { /* already closed */ } }
  private all<T>(sql: string, ...a: any[]) { return this.db.prepare(sql).all(...a) as unknown as T[] }
  private run(sql: string, ...a: any[]) { return this.db.prepare(sql).run(...a) }

  get<T>(k: string, def: T): T {
    const r = this.db.prepare('SELECT v FROM kv WHERE k=?').get(k) as { v: string } | undefined
    try { return r ? JSON.parse(r.v) : def } catch { return def }
  }
  icons(): Record<string, string> { return Object.fromEntries((this.db.prepare("SELECT k,v FROM kv WHERE k LIKE 'icon:%'").all() as { k: string; v: string }[]).map((r) => [r.k.slice(5), JSON.parse(r.v)])) }
  set(k: string, v: unknown) { this.run('INSERT INTO kv VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, JSON.stringify(v)) }
  clearPrefix(p: string) { this.run("DELETE FROM kv WHERE k LIKE ? ESCAPE '\\'", like(p).slice(1)) }

  visit(url: string, title: string) {
    this.run('INSERT INTO history VALUES(?,?,1,?) ON CONFLICT(url) DO UPDATE SET visits=visits+1,last=excluded.last,title=excluded.title', url, title, Date.now())
  }
  setTitle(url: string, title: string) { this.run('UPDATE history SET title=? WHERE url=?', title, url) }
  history(q = '', limit = 300) {
    return this.all<HistoryItem>("SELECT * FROM history WHERE url LIKE ?1 ESCAPE '\\' OR title LIKE ?1 ESCAPE '\\' ORDER BY last DESC LIMIT ?2", like(q), limit)
  }
  matchHistory(q: string, limit: number) {
    return this.all<HistoryItem>("SELECT * FROM history WHERE url LIKE ?1 ESCAPE '\\' OR title LIKE ?1 ESCAPE '\\' ORDER BY visits DESC, last DESC LIMIT ?2", like(q), limit)
  }
  topSites(limit = 8) {
    return this.all<HistoryItem>("SELECT * FROM history WHERE url NOT LIKE '%/search?%' AND url NOT LIKE '%duckduckgo.com/?%' ORDER BY visits DESC, last DESC LIMIT ?", limit)
  }
  recentSites(limit: number) {
    return this.all<HistoryItem>("SELECT * FROM history WHERE url NOT LIKE '%/search?%' AND url NOT LIKE '%duckduckgo.com/?%' ORDER BY last DESC LIMIT ?", limit)
  }
  /** How often each page was opened. */
  visits() { return new Map(this.all<{ url: string; visits: number }>('SELECT url,visits FROM history').map((r) => [r.url, r.visits])) }
  deleteHistory(url: string) { this.run('DELETE FROM history WHERE url=?', url) }
  clearHistory(since = 0) { this.run('DELETE FROM history WHERE last>=?', since); this.run('DELETE FROM searches WHERE last>=?', since) }

  addSearch(q: string) { this.run('INSERT INTO searches VALUES(?,?) ON CONFLICT(q) DO UPDATE SET last=excluded.last', q, Date.now()) }
  searches(q: string, limit: number) { return this.all<{ q: string }>("SELECT q FROM searches WHERE q LIKE ? ESCAPE '\\' ORDER BY last DESC LIMIT ?", like(q), limit).map((r) => r.q) }
  deleteSearch(q: string) { this.run('DELETE FROM searches WHERE q=?', q) }

  bookmarks() { return this.all<Bookmark>('SELECT * FROM bookmarks ORDER BY parent,pos,id') }
  isBookmarked(url: string) { return !!this.db.prepare('SELECT 1 FROM bookmarks WHERE url=? LIMIT 1').get(url) }
  matchBookmarks(q: string, limit: number) { return this.all<Bookmark>("SELECT * FROM bookmarks WHERE url IS NOT NULL AND (url LIKE ?1 ESCAPE '\\' OR title LIKE ?1 ESCAPE '\\') LIMIT ?2", like(q), limit) }
  addBookmark(title: string, url: string | null, parent = 0) {
    const { p } = this.db.prepare('SELECT COALESCE(MAX(pos),-1)+1 AS p FROM bookmarks WHERE parent=?').get(parent) as { p: number }
    return Number(this.run('INSERT INTO bookmarks(parent,title,url,pos) VALUES(?,?,?,?)', parent, title, url, p).lastInsertRowid)
  }
  updateBookmark(id: number, title: string, url: string | null) { this.run('UPDATE bookmarks SET title=?, url=CASE WHEN url IS NULL THEN NULL ELSE ? END WHERE id=?', title, url, id) }
  /** Puts a bookmark or folder in a folder, before another entry or at the end. A folder cannot go inside itself. */
  moveBookmark(id: number, parent: number, before: number | null) {
    const all = this.bookmarks(), me = all.find((b) => b.id === id)
    if (!me || before === id || (parent !== 0 && !all.some((b) => b.id === parent && !b.url))) return
    for (let p = parent; p; p = all.find((b) => b.id === p)?.parent ?? 0) if (p === id) return
    const row = all.filter((b) => b.parent === parent && b.id !== id), at = row.findIndex((b) => b.id === before)
    row.splice(at < 0 ? row.length : at, 0, me)
    this.db.exec('BEGIN')
    try { row.forEach((b, i) => this.run('UPDATE bookmarks SET parent=?, pos=? WHERE id=?', parent, i, b.id)); this.db.exec('COMMIT') } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }
  removeBookmark(id: number) {
    this.run('WITH RECURSIVE t(id) AS (SELECT ? UNION SELECT b.id FROM bookmarks b JOIN t ON b.parent=t.id) DELETE FROM bookmarks WHERE id IN t', id)
  }
  removeBookmarkUrl(url: string) { this.run('DELETE FROM bookmarks WHERE url=?', url) }
  /** Adds a tree, reusing folders with the same name and skipping links already saved. */
  importBookmarks(nodes: ImportNode[]) {
    let added = 0, skipped = 0
    const walk = (ns: ImportNode[], parent: number) => {
      for (const n of ns) {
        if (n.children) {
          const f = this.db.prepare('SELECT id FROM bookmarks WHERE parent=? AND url IS NULL AND title=?').get(parent, n.title) as { id: number } | undefined
          walk(n.children, f?.id ?? this.addBookmark(n.title, null, parent))
        } else if (n.url) {
          if (this.isBookmarked(n.url)) skipped++
          else { this.addBookmark(n.title, n.url, parent); added++ }
        }
      }
    }
    this.db.exec('BEGIN')
    try { walk(nodes, 0); this.db.exec('COMMIT') } catch (e) { this.db.exec('ROLLBACK'); throw e }
    return { added, skipped }
  }
  bookmarkTree(): ImportNode[] {
    const all = this.bookmarks()
    const build = (p: number): ImportNode[] => all.filter((b) => b.parent === p).map((b) => b.url ? { title: b.title, url: b.url } : { title: b.title, children: build(b.id) })
    return build(0)
  }

  // ---- backup -------------------------------------------------------------
  allHistory() { return this.all<HistoryItem>('SELECT * FROM history ORDER BY last DESC LIMIT 200000') }
  allSearches() { return this.all<{ q: string; last: number }>('SELECT q,last FROM searches ORDER BY last DESC LIMIT 20000') }
  /** Every kv entry whose key starts with one of these. */
  kvWith(prefixes: string[]) { return this.all<{ k: string; v: string }>('SELECT k,v FROM kv').filter((r) => prefixes.some((p) => r.k.startsWith(p))).map((r) => [r.k, JSON.parse(r.v)] as [string, unknown]) }
  /** Adds history from elsewhere: the larger count and the latest visit win, so restoring twice changes nothing. */
  mergeHistory(rows: HistoryItem[], searches: { q: string; last: number }[]) {
    this.db.exec('BEGIN')
    try {
      for (const h of rows) this.run('INSERT INTO history VALUES(?,?,?,?) ON CONFLICT(url) DO UPDATE SET visits=MAX(visits,excluded.visits), last=MAX(last,excluded.last), title=CASE WHEN excluded.last>last THEN excluded.title ELSE title END', h.url, h.title, h.visits, h.last)
      for (const s of searches) this.run('INSERT INTO searches VALUES(?,?) ON CONFLICT(q) DO UPDATE SET last=MAX(last,excluded.last)', s.q, s.last)
      this.db.exec('COMMIT')
    } catch (e) { this.db.exec('ROLLBACK'); throw e }
  }

  saveDownload(d: DownloadItem) { this.run('INSERT INTO downloads VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data', d.id, JSON.stringify(d)) }
  downloads() { return this.all<{ data: string }>('SELECT data FROM downloads ORDER BY id DESC LIMIT 1500').map((r) => JSON.parse(r.data) as DownloadItem) }
  removeDownload(id: number) { this.run('DELETE FROM downloads WHERE id=?', id) }
}
