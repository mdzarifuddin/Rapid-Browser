// Backing up a profile and restoring it in a fresh Rapid, plus passwords to and from other browsers as CSV.
import { mkdtempSync, readFileSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { sleep, start, suite } from './helpers.mjs'

const t = suite('backup'), dir = mkdtempSync(join(tmpdir(), 'rapid-bak-')), file = join(dir, 'profile.rapidbackup')
const stubFiles = (b, save, open) => b.app.evaluate(({ dialog }, [s, o]) => {
  dialog.showSaveDialog = async () => ({ canceled: false, filePath: s }); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [o] })
}, [save, open])
const call = (b, ...a) => b.ui(`rapid.call(...${JSON.stringify(a)}).then((r) => ({ r }), (e) => ({ e: String(e) }))`)

// ---- the old PC
const a = await start()
await a.main(`
  const s = w.ctx.store, T2 = T
  T.settings.setPin('2468')
  const f = s.addBookmark('Work', null); s.addBookmark('Docs', 'https://docs.example.com/', f); s.addBookmark('News', 'https://news.example.com/')
  s.visit('https://news.example.com/today', 'Today'); s.visit('https://news.example.com/today', 'Today'); s.addSearch('weather dhaka')
  s.set('perm:https://meet.example.com media', 'allow'); s.set('barOrder', ['https://news.example.com/'])
  T.settings.update({ engine: 'duckduckgo', theme: 'dark' })
  const { safeStorage } = require('electron')
`.replace("const { safeStorage } = require('electron')", ''))
// A saved password, as Rapid stores it.
await a.app.evaluate(({ safeStorage }) => {
  const T = globalThis.rapidTest, w = [...T.BrowserWin.all][0]
  w.ctx.store.saveLogin('accounts.example.com', 'me@example.com', safeStorage.encryptString(JSON.stringify({ v: T.settings.vault, host: 'accounts.example.com', user: 'me@example.com', pass: 'S3cret, "quoted"' })).toString('base64'))
})
await a.main('T.settings.lock()')
let r = await call(a, 'backup:export', 'backup-pass')
t.ok(r.e?.includes('PIN_REQUIRED'), 'a backup with passwords needs the PIN', JSON.stringify(r))
await a.main(`T.settings.unlock('2468')`)
await stubFiles(a, file, file)
r = await call(a, 'backup:export', 'short')
t.ok(r.e?.includes('at least 6'), 'a short backup password is refused')
r = await call(a, 'backup:export', 'backup-pass')
t.ok(r.r && r.r.bookmarks === 2 && r.r.passwords === 1 && r.r.history >= 1, 'the backup is saved and counted', JSON.stringify(r))
const raw = readFileSync(file, 'utf8')
t.ok(!raw.includes('S3cret') && !raw.includes('docs.example.com') && JSON.parse(raw).format === 'rapid-backup', 'nothing in the file can be read without the password')
const csv = join(dir, 'passwords.csv')
await stubFiles(a, csv, csv)
r = await call(a, 'passwords:export')
t.ok(r.r === 1 && readFileSync(csv, 'utf8') === 'name,url,username,password\r\naccounts.example.com,https://accounts.example.com/,me@example.com,"S3cret, ""quoted"""\r\n', 'passwords export as a CSV other browsers read', readFileSync(csv, 'utf8'))
await a.close()

// ---- the new PC
const b = await start()
await b.main(`T.settings.setPin('1357')`)
await stubFiles(b, file, file)
await call(b, 'backup:pick')
r = await call(b, 'backup:import', 'wrong-pass')
t.ok(r.e?.includes('Wrong password'), 'a wrong password is refused', JSON.stringify(r))
r = await call(b, 'backup:import', 'backup-pass')
t.ok(r.r && r.r.bookmarks === 2 && r.r.passwords === 1, 'the backup is restored', JSON.stringify(r))
const got = await b.main(`const s = w.ctx.store; return {
  marks: s.bookmarkTree(), visits: s.allHistory().find((h) => h.url === 'https://news.example.com/today')?.visits, search: s.allSearches().map((x) => x.q),
  perm: s.get('perm:https://meet.example.com media', ''), bar: s.get('barOrder', []), engine: T.settings.s.engine, theme: T.settings.s.theme,
  logins: s.logins().map((l) => l.host + ' ' + l.user) }`)
t.ok(JSON.stringify(got.marks) === JSON.stringify([{ title: 'Work', children: [{ title: 'Docs', url: 'https://docs.example.com/' }] }, { title: 'News', url: 'https://news.example.com/' }]), 'bookmarks come back with their folders', JSON.stringify(got.marks))
t.ok(got.visits === 2 && got.search.includes('weather dhaka'), 'history and searches come back')
t.ok(got.perm === 'allow' && got.bar[0] === 'https://news.example.com/', 'site permissions and the bar order come back')
t.ok(got.engine === 'duckduckgo' && got.theme === 'dark', 'settings come back')
const pass = await b.app.evaluate(({ safeStorage }) => { const T = globalThis.rapidTest, w = [...T.BrowserWin.all][0], l = w.ctx.store.logins()[0]; return l && JSON.parse(safeStorage.decryptString(Buffer.from(l.secret, 'base64'))).pass })
t.ok(pass === 'S3cret, "quoted"', 'the password works on the new PC, encrypted again for it')
await call(b, 'backup:pick')
r = await call(b, 'backup:import', 'backup-pass')
t.ok(r.r && r.r.bookmarks === 0 && r.r.passwords === 0 && (await b.main('return w.ctx.store.bookmarks().length')) === 3, 'restoring twice adds nothing twice')

// Passwords from Firefox's CSV
const fx = join(dir, 'firefox.csv')
writeFileSync(fx, '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\r\n"https://www.shop.example.com","buyer","pa,ss""1",,"https://www.shop.example.com","{x}","1","1","1"\r\n"http://insecure.example.com","x","y",,,,,,\r\n')
await stubFiles(b, fx, fx)
r = await call(b, 'passwords:import')
t.ok(r.r?.found === 1 && r.r.added === 1, 'passwords from a Firefox file are added; unencrypted sites are skipped', JSON.stringify(r))
t.ok((await b.main('return w.ctx.store.logins("shop.example.com").map((l) => l.user)'))[0] === 'buyer', 'it is saved for the site')
await sleep(200)
await b.go('rapid://settings/'); await b.page(`[...document.querySelectorAll('nav button')].find((x) => x.textContent === 'Backup and move').click()`); await sleep(400); await b.shot('backup')
await b.close(); t.end()
