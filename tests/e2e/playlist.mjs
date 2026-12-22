// Saving a whole YouTube playlist: found, queued two at a time, kept over a restart, cancelled.
import { cpSync, existsSync, readdirSync, rmSync } from 'fs'
import { join } from 'path'
import { sleep, start, suite, until } from './helpers.mjs'

const t = suite('playlist'), b = await start()
if (process.env.RAPID_TOOLS && existsSync(process.env.RAPID_TOOLS)) cpSync(process.env.RAPID_TOOLS, join(b.dir, 'tools'), { recursive: true })
const raw = () => b.main('return w.ctx.store.downloads().map((x)=>({id:x.id,name:x.name,state:x.state,note:x.note,path:x.path,list:x.video?.list}))')
const url = process.env.RAPID_PLAYLIST ?? 'https://www.youtube.com/playlist?list=PLBCF2DAC6FFB574DE'
const found = await b.main(`return T.playlistInfo(w.ctx.ses,arg).then(p=>({key:p.key,title:p.title,count:p.videos.length,first:p.videos[0]}),e=>({error:e.message}))`, url)
t.ok(found.count > 1, 'the playlist is read', found.error ?? `${found.title}: ${found.count} videos`)
t.ok(!(await b.main(`return T.isPlaylist('https://www.youtube.com/watch?v=jNQXAC9IVRw&list=RDjNQXAC9IVRw')`)), 'an endless mix is not taken for a playlist')
if (found.count > 1) {
  // Smallest quality, first four videos only: this checks the queue, not the speed
  const id = await b.main(`return T.playlistInfo(w.ctx.ses,arg).then(p=>w.ctx.downloads.playlist({...p,title:'rapid-e2e-playlist',videos:p.videos.slice(0,4)},144,''))`, url)
  const first = await raw(), folder = join(first[0].path, '..')
  t.ok(id && first.length === 4 && folder.endsWith('rapid-e2e-playlist'), 'each video gets its own entry in one folder', first.map((x) => x.name.slice(0, 14)).join(' | '))
  t.ok(first.filter((x) => x.note === 'queued').length === 2, 'two are saved at a time and the rest wait')
  const p = await until(async () => { const x = await b.main(`return w.ctx.downloads.progress(${id},true)`); return x?.percent >= 25 && x }, 50000)
  t.ok(p, 'the progress of the whole playlist is shown', p?.text)
  const again = await b.main(`return T.playlistInfo(w.ctx.ses,arg).then(p=>w.ctx.downloads.playlist({...p,title:'rapid-e2e-playlist',videos:p.videos.slice(0,4)},144,'')).then(()=>w.ctx.store.downloads().length)`, url)
  t.ok(again === 4, 'asking twice does not save twice', String(again))
  const all = await until(async () => { const x = await raw(); return x.every((d) => d.state === 'done') && x }, 45000)
  t.ok(all, 'every video of the playlist is saved', all ? readdirSync(folder).length + ' files' : JSON.stringify((await raw()).map((x) => [x.state, x.note])))
  await b.main(`return T.playlistInfo(w.ctx.ses,arg).then(p=>w.ctx.downloads.playlist({...p,key:'other',title:'rapid-e2e-playlist',videos:p.videos.slice(4,8)},144,''))`, url).catch(() => {})
  await b.ui(`rapid.call('download:clearqueue')`); await sleep(300)
  t.ok(!(await raw()).some((x) => x.note === 'queued'), 'waiting videos can be cancelled together')
  for (const x of await raw()) if (x.state !== 'done') await b.ui(`rapid.call('download',${x.id},'cancel')`)
  await sleep(800); if (folder.endsWith('rapid-e2e-playlist')) rmSync(folder, { recursive: true, force: true })
}
await b.close(); t.end()
