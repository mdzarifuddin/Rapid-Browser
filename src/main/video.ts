import { app, net, type Session } from 'electron'
import { execFile, spawn } from 'child_process'
import { createHash } from 'crypto'
import { createReadStream, existsSync, mkdirSync, statSync } from 'fs'
import { mkdir, open, rename, rm, writeFile } from 'fs/promises'
import { basename, dirname, extname, join } from 'path'
import { promisify } from 'util'
import { getDomain } from 'tldts-experimental'
import { vpn } from './vpn'
import { hostOf } from '../shared/url'
import type { VideoInfo } from '../shared/types'
import type { VideoChoice } from './downloads'

/**
 * Finds and saves videos from YouTube, Facebook and many other sites with the open-source yt-dlp.
 * Its parts are fetched on first use, because video sites change often and an old copy stops working.
 * It cannot open copy-protected (DRM) video, and Rapid does not try to.
 */
const run = promisify(execFile)
const root = () => join(app.getPath('userData'), 'tools')
const exe = () => join(root(), 'yt-dlp', 'yt-dlp.exe'), ffmpeg = () => join(root(), 'ffmpeg.exe'), qjs = () => join(root(), 'qjs.exe')
export const videoTemp = (id: number) => join(app.getPath('userData'), 'partial', String(Number(id)))
const FIXED = {
  ffmpeg: { url: 'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip', sha: 'b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd' },
  qjs: { url: 'https://github.com/quickjs-ng/quickjs/releases/download/v0.18.0/qjs-windows-x86_64.exe', sha: 'ff03398d74ea6e6bd3a8e58058f7003225abcac229d7d57775b7aaae812a49c7' },
}

async function fetchChecked(url: string, sha: string, to: string) {
  const r = await net.fetch(url, { credentials: 'omit' })
  if (!r.ok || !r.body) throw new Error('The video tool could not be downloaded')
  const h = createHash('sha256'), file = await open(to, 'w')
  try { for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) await file.write(c) } finally { await file.close() }
  // Checked from the disk, so what runs later is exactly what was checked.
  for await (const c of createReadStream(to)) h.update(c as Buffer)
  if (h.digest('hex') !== sha) { await rm(to, { force: true }); throw new Error('The video tool did not pass its safety check') }
}
const unpack = (zip: string, to: string, ...args: string[]) => run(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', to, ...args], { windowsHide: true })

async function getDownloader() {
  // The release files themselves have no hourly limit, unlike GitHub's API, which counts everyone behind one address together.
  const from = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/'
  const r = await net.fetch(from + 'SHA2-256SUMS', { credentials: 'omit' }), sha = r.ok ? /^([\da-f]{64})\s+\*?yt-dlp_win\.zip$/m.exec(await r.text())?.[1] : undefined
  if (!sha) throw new Error('The video tool could not be found')
  const zip = join(root(), 'yt-dlp.zip'), next = join(root(), 'yt-dlp.new')
  await fetchChecked(from + 'yt-dlp_win.zip', sha, zip)
  await rm(next, { recursive: true, force: true }); await mkdir(next, { recursive: true })
  await unpack(zip, next)
  await rm(join(root(), 'yt-dlp'), { recursive: true, force: true })
  await rename(next, join(root(), 'yt-dlp')); await rm(zip, { force: true })
  await writeFile(join(root(), 'checked'), '')
}
async function getFfmpeg() {
  const zip = join(root(), 'ffmpeg.zip')
  await fetchChecked(FIXED.ffmpeg.url, FIXED.ffmpeg.sha, zip)
  await unpack(zip, root(), '--strip-components=2', '*/bin/ffmpeg.exe'); await rm(zip, { force: true })
}
const getScripts = async () => { await fetchChecked(FIXED.qjs.url, FIXED.qjs.sha, qjs() + '.new'); await rename(qjs() + '.new', qjs()) }

const once = new Map<string, Promise<void>>()
const only = (k: string, f: () => Promise<void>) => { let p = once.get(k); if (!p) { p = f().finally(() => once.delete(k)); once.set(k, p) } return p }
/** Looking needs two small parts; saving also needs the one that joins picture and sound. */
async function ready(toSave: boolean) {
  mkdirSync(root(), { recursive: true })
  const jobs: Promise<void>[] = []
  if (!existsSync(exe())) jobs.push(only('yt', getDownloader))
  if (!existsSync(qjs())) jobs.push(only('qjs', getScripts))
  const ff = existsSync(ffmpeg()) && !once.has('ff') ? null : only('ff', getFfmpeg)
  if (ff && toSave) jobs.push(ff); else ff?.catch(() => {})
  await Promise.all(jobs)
}
let inUse = 0
/** Fetches a newer version at most every three days, and never while a video is being saved. */
export async function updateVideoTool() {
  if (!existsSync(exe()) || inUse) return
  try { if (Date.now() - statSync(join(root(), 'checked')).mtimeMs < 3 * 86_400_000) return } catch { /* never checked */ }
  await only('yt', getDownloader).catch((e) => console.error('Video tool update failed', (e as Error).message))
}

/** Sign-in cookies of this one site, only after the person asked to use them. The file is removed right after. */
async function cookieFile(ses: Session, url: string, id: string) {
  const site = getDomain(hostOf(url)) ?? hostOf(url), file = join(root(), `c-${id}.txt`)
  const list = (await ses.cookies.get({})).filter((c) => { const d = (c.domain ?? '').replace(/^\./, ''); return d === site || d.endsWith('.' + site) })
  const clean = (v: string) => v.replace(/[\t\r\n]/g, '')
  await writeFile(file, '# Netscape HTTP Cookie File\n' + list.map((c) => [c.domain, c.domain?.startsWith('.') ? 'TRUE' : 'FALSE', c.path ?? '/', c.secure ? 'TRUE' : 'FALSE', Math.floor(c.expirationDate ?? 0), clean(c.name), clean(c.value)].join('\t')).join('\n') + '\n')
  return file
}
function base() {
  const a = ['--ignore-config', '--no-playlist', '--playlist-items', '1', '--no-warnings', '--no-cache-dir', '--js-runtimes', `quickjs:${qjs()}`, '--ffmpeg-location', ffmpeg(), '--socket-timeout', '20']
  if (vpn.protecting) a.push('--proxy', vpn.proxy)
  return a
}
const env = () => { const e: NodeJS.ProcessEnv = { ...process.env, PYTHONUTF8: '1' }; delete e.PYTHONPATH; delete e.PYTHONHOME; return e }

export const SIGN_IN = 'The site asks you to sign in for this video.'
/** Turns the tool's message into something a person can act on. */
function reason(err: string) {
  const lines = err.trim().split(/\r?\n/), line = [...lines].reverse().find((l) => l.startsWith('ERROR:')) ?? lines[lines.length - 1] ?? ''
  console.error('Video tool:', line.slice(0, 300))
  if (/DRM/i.test(line)) return 'This video is copy-protected, so it cannot be saved.'
  if (/log.?in|logged|sign in|--cookies|private video|registered users|confirm your age/i.test(line)) return SIGN_IN
  if (/Unsupported URL|no video|There is no|No media|not found/i.test(line)) return 'No video was found here. Open the video on its own page and try again.'
  if (/403|429|blocked/i.test(line)) return 'The site refused the request. Try again in a little while.'
  return 'This video could not be read. Try again later.'
}

interface Format { height?: number; vcodec?: string; acodec?: string; filesize?: number; filesize_approx?: number; audio_channels?: number }
const seen = new Map<string, { info: VideoInfo; until: number }>()
export async function videoInfo(ses: Session, url: string, login: boolean): Promise<VideoInfo> {
  const key = url + login, hit = seen.get(key)
  if (hit && hit.until > Date.now()) return hit.info
  await ready(false)
  const file = login ? await cookieFile(ses, url, 'look-' + Date.now()) : ''
  inUse++
  try {
    const { stdout } = await run(exe(), [...base(), ...(file ? ['--cookies', file] : []), '-J', '--', url], { windowsHide: true, maxBuffer: 64e6, timeout: 60_000, env: env() }).catch((e) => { throw new Error(reason(String(e.stderr || e.message))) })
    let j = JSON.parse(stdout)
    if (j.entries) j = j.entries[0]
    if (!j?.formats?.length) throw new Error('No video was found here. Open the video on its own page and try again.')
    if (j.is_live) throw new Error('This is live now. It can be saved after it ends.')
    const f = j.formats as Format[], size = (x: Format) => x.filesize ?? x.filesize_approx ?? 0
    const picture = f.filter((x) => x.vcodec !== 'none'), soundSize = Math.max(0, ...f.filter((x) => x.vcodec === 'none' && x.acodec && x.acodec !== 'none' && (x.audio_channels ?? 2) <= 2).map(size))
    const heights = [...new Set(picture.filter((x) => (x.height ?? 0) >= 144).map((x) => x.height!))].sort((a, b) => b - a)
    const info: VideoInfo = {
      url, title: String(j.title ?? 'Video').slice(0, 200), login, audio: soundSize,
      qualities: heights.slice(0, 10).map((h) => { const s = Math.max(0, ...picture.filter((x) => x.height === h).map(size)); return { height: h, size: s ? Math.round(s + soundSize) : 0 } }),
    }
    if (!info.qualities.length && picture.length) info.qualities = [{ height: 0, size: 0 }]
    seen.set(key, { info, until: Date.now() + 5 * 60_000 }); if (seen.size > 50) seen.delete(seen.keys().next().value!)
    return info
  } finally { inUse--; if (file) await rm(file, { force: true }) }
}

/** A playlist address. Endless "mix" lists made by YouTube are not playlists. */
export const isPlaylist = (url: string) => { try { const u = new URL(url), l = u.searchParams.get('list'); return !!l && /(^|\.)youtube\.com$/.test(u.hostname) && !/^(RD|WL|LL)/.test(l) } catch { return false } }
export interface Playlist { key: string; title: string; videos: { url: string; title: string }[] }
const lists = new Map<string, { p: Promise<Playlist>; until: number }>()
/** The videos of a playlist, up to 500, without the ones that were removed or made private. */
export function playlistInfo(ses: Session, url: string): Promise<Playlist> {
  const key = new URL(url).searchParams.get('list') ?? '', hit = lists.get(key)
  if (hit && hit.until > Date.now()) return hit.p
  const p = (async () => {
    await ready(false)
    const args = base().filter((a, i, all) => a !== '--no-playlist' && a !== '--playlist-items' && all[i - 1] !== '--playlist-items')
    const { stdout } = await run(exe(), [...args, '--yes-playlist', '--flat-playlist', '--playlist-items', '1:500', '-J', '--', 'https://www.youtube.com/playlist?list=' + encodeURIComponent(key)], { windowsHide: true, maxBuffer: 64e6, timeout: 90_000, env: env() }).catch((e) => { throw new Error(reason(String(e.stderr || e.message))) })
    const j = JSON.parse(stdout) as { title?: string; entries?: { id?: string; title?: string }[] }
    const videos = (j.entries ?? []).filter((e) => /^[\w-]{11}$/.test(e.id ?? '') && !!e.title && !/^\[(Private|Deleted) video\]$/.test(e.title ?? '')).map((e) => ({ url: 'https://www.youtube.com/watch?v=' + e.id, title: String(e.title ?? 'Video').slice(0, 200) }))
    return { key, title: String(j.title ?? 'Playlist').slice(0, 100), videos }
  })()
  lists.set(key, { p, until: Date.now() + 10 * 60_000 }); p.catch(() => lists.delete(key))
  return p
}

export async function runVideo(ses: Session, id: number, v: VideoChoice, path: string, signal: AbortSignal, progress: (got: number, total: number, joining: boolean) => void) {
  await ready(true)
  signal.throwIfAborted()
  const temp = videoTemp(id), file = v.login ? await cookieFile(ses, v.url, String(id)) : ''
  mkdirSync(temp, { recursive: true })
  const limit = v.height ? `[height<=${Number(v.height)}]` : ''
  const args = [
    ...base(), ...(file ? ['--cookies', file] : []), '--continue', '--retries', '20', '--fragment-retries', '20', '--concurrent-fragments', '8', '--http-chunk-size', '10M', '--newline', '--no-mtime',
    '--progress-template', 'download:RP|%(info.format_id)s|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s', '--progress-template', 'postprocess:RJ|',
    '-P', 'home:' + dirname(path), '-P', 'temp:' + temp, '-o', basename(path, extname(path)).replace(/%/g, '%%') + '.%(ext)s',
    ...(v.audio
      ? ['-f', 'ba/b', '-S', v.audio === 'm4a' ? 'channels:2,acodec:m4a' : 'channels:2,abr', '-x', '--audio-format', v.audio, '--audio-quality', '0']
      : ['-f', `bv*${limit}+ba/b${limit}/bv*+ba/b`, '-S', 'res,vcodec:h264,channels:2,acodec:m4a', '--merge-output-format', 'mp4', '--remux-video', 'mp4']),
    '--', v.url,
  ]
  inUse++
  try {
    await new Promise<void>((ok, no) => {
      const c = spawn(exe(), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: env() })
      const stop = () => { execFile('taskkill', ['/PID', String(c.pid), '/T', '/F'], { windowsHide: true }, () => {}) }
      signal.addEventListener('abort', stop, { once: true })
      let err = '', rest = '', part = '', before = 0, size = 0, got = 0
      c.stderr.on('data', (d) => { err = (err + d).slice(-4000) })
      c.stdout.on('data', (d) => {
        const lines = (rest + d).split(/\r?\n/)
        rest = lines.pop() ?? ''
        for (const l of lines) {
          if (l.startsWith('RJ|')) { progress(before + got, before + got, true); continue }
          const [tag, format, have, total, guess] = l.split('|')
          if (tag !== 'RP') continue
          // Picture and sound arrive one after the other; they are shown as one download.
          if (format !== part) { before += size || got; part = format; size = 0 }
          got = Number(have) || 0; size = Number(total) || Number(guess) || 0
          progress(before + got, Math.round(before + size), false)
        }
      })
      c.on('error', no)
      c.on('close', (code) => {
        signal.removeEventListener('abort', stop)
        if (signal.aborted) no(new Error('stopped')); else if (code === 0 && existsSync(path)) ok(); else no(new Error(reason(err)))
      })
    })
    await rm(temp, { recursive: true, force: true }).catch(() => {})
  } finally { inUse--; if (file) await rm(file, { force: true }) }
}
