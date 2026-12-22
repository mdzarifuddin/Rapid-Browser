import { BrowserWindow, session, type Session } from 'electron'
import { createHash } from 'crypto'
import { isUnsafe, type Scores } from '../shared/family'
import { settings } from './settings'
import { serveRapid, PRELOAD } from './protocol'

type Job = { kind: 'image'; bytes: Uint8Array; type: string } | { kind: 'video'; url: string }
type Verdict = 'safe' | 'unsafe' | 'failed'

const MAX_BYTES = 30 * 1024 * 1024
const TIMEOUT = 20_000, IDLE = 2 * 60_000
const cache = new Map<string, Scores>()
const remember = (k: string, s: Scores) => { cache.set(k, s); if (cache.size > 6000) cache.delete(cache.keys().next().value!) }

/** Runs the picture model in its own sandboxed, hidden process so pages and UI never wait on it. */
class Classifier {
  private win: BrowserWindow | null = null
  private ready: Promise<void> | null = null
  private seq = 0
  private waiting = new Map<number, (s: Scores | null) => void>()
  private stopped = false
  private rest: NodeJS.Timeout | null = null

  start() {
    if (this.ready || this.stopped) return this.ready
    const ses = session.fromPartition('rapid-classifier')
    if (!ses.protocol.isProtocolHandled('rapid')) {
      serveRapid(ses)
      // This session holds no cookies; reading video frames from other sites needs their permission header.
      ses.webRequest.onHeadersReceived((d, cb) => {
        const h = Object.fromEntries(Object.entries(d.responseHeaders ?? {}).filter(([k]) => !/^(access-control-allow-|cross-origin-resource-policy)/i.test(k)))
        cb({ responseHeaders: { ...h, 'Access-Control-Allow-Origin': ['*'] } })
      })
    }
    this.win = new BrowserWindow({ show: false, width: 300, height: 300, webPreferences: { session: ses, preload: PRELOAD, sandbox: true, contextIsolation: true, backgroundThrottling: false } })
    this.win.webContents.setAudioMuted(true)
    this.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    this.win.webContents.on('render-process-gone', () => this.reset())
    this.ready = new Promise((res) => { this.win!.webContents.ipc.once('classifier:ready', () => res()) })
    this.win.webContents.ipc.on('classifier:result', (_e, id: number, s: Scores | null) => { this.waiting.get(id)?.(s); this.waiting.delete(id) })
    void this.win.loadURL('rapid://classifier/')
    return this.ready
  }
  private reset() {
    this.waiting.forEach((f) => f(null)); this.waiting.clear()
    const w = this.win; this.win = null; this.ready = null
    if (w && !w.isDestroyed()) w.destroy()
  }
  stop() { this.stopped = true; this.reset() }
  get webContentsId() { return this.win?.webContents.id }

  async run(job: Job): Promise<Scores | null> {
    if (this.rest) clearTimeout(this.rest)
    // The model holds much memory, so it leaves when no picture needed checking for a while. It is back in about a second.
    this.rest = setTimeout(() => { if (!this.waiting.size) this.reset() }, IDLE)
    await this.start()
    if (!this.win) return null
    const id = ++this.seq
    return new Promise((res) => {
      const t = setTimeout(() => { this.waiting.delete(id); res(null) }, TIMEOUT)
      this.waiting.set(id, (s) => { clearTimeout(t); res(s) })
      this.win!.webContents.send('classifier:job', id, job)
    })
  }
}
export const classifier = new Classifier()

const inflight = new Map<string, Promise<Scores | null>>()
function once(key: string, make: () => Promise<Scores | null>) {
  const hit = cache.get(key)
  if (hit) return Promise.resolve(hit)
  let p = inflight.get(key)
  if (!p) {
    p = make().then((s) => { if (s) remember(key, s); return s }).catch(() => null).finally(() => inflight.delete(key))
    inflight.set(key, p)
  }
  return p
}

async function fetchImage(ses: Session, url: string, referrer: string) {
  const r = await ses.fetch(url, { headers: { Accept: 'image/avif,image/webp,image/*,*/*;q=0.8' }, referrer, signal: AbortSignal.timeout(15_000) } as RequestInit)
  if (!r.ok || Number(r.headers.get('content-length') ?? 0) > MAX_BYTES) return null
  const bytes = new Uint8Array(await r.arrayBuffer())
  return bytes.length > MAX_BYTES ? null : { bytes, type: r.headers.get('content-type')?.split(';')[0] ?? '' }
}

export interface CheckRequest { kind: 'image' | 'video'; url?: string; bytes?: Uint8Array }
/** Answers "is this picture safe to show?". Anything that cannot be checked is "failed" and stays blurred. */
export async function check(ses: Session, req: CheckRequest, pageUrl: string): Promise<Verdict> {
  let scores: Scores | null = null
  if (req.bytes instanceof Uint8Array && req.bytes.length <= MAX_BYTES) {
    const bytes = req.bytes
    scores = await once('h:' + createHash('sha1').update(bytes).digest('hex'), () => classifier.run({ kind: 'image', bytes, type: 'image/jpeg' }))
  } else if (typeof req.url === 'string' && /^https?:\/\//.test(req.url) && req.url.length < 8192) {
    const url = req.url
    scores = await once(req.kind + ':' + url, async () => {
      if (req.kind === 'video') return classifier.run({ kind: 'video', url })
      const img = await fetchImage(ses, url, /^https?:/.test(pageUrl) ? pageUrl : '')
      return img && classifier.run({ kind: 'image', ...img })
    })
  }
  if (!scores) return 'failed'
  return isUnsafe(scores, settings.s.blurLevel) ? 'unsafe' : 'safe'
}
