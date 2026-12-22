import type { Session } from 'electron'
import { readFile } from 'fs/promises'
import { extname, join, normalize, sep } from 'path'

export const PRELOAD = join(__dirname, '../preload/page.cjs')
const ROOT = join(__dirname, '../renderer')
const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.wasm': 'application/wasm' }

/** Serves the browser's own pages at rapid://. They can never be framed by a website. */
export function serveRapid(ses: Session) {
  ses.protocol.handle('rapid', async (req) => {
    const u = new URL(req.url)
    const isClassifier = u.hostname === 'classifier'
    const path = u.pathname === '/' ? (isClassifier ? '/classifier.html' : '/index.html') : decodeURIComponent(u.pathname)
    const file = normalize(join(ROOT, path))
    if (!file.startsWith(ROOT + sep)) return new Response('Not found', { status: 404 })
    try {
      const csp = isClassifier
        ? "default-src 'self'; img-src blob: data:; media-src http: https:; connect-src 'self' data: blob:; script-src 'self' 'wasm-unsafe-eval'; worker-src 'none'; frame-src 'none'; object-src 'none'; frame-ancestors 'none'"
        : "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
      return new Response(new Uint8Array(await readFile(file)), { headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-security-policy': csp, 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' } })
    } catch { return new Response('Not found', { status: 404 }) }
  })
}
