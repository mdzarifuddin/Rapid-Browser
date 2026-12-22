import type { ProfileContext } from './profile'
import { familyBlock } from './protection'
import { BrowserWin } from './window'
import { hostOf } from '../shared/url'

/** Fetches the logos of saved sites that were never opened here. Asked from the sites themselves, so no third party learns the list. */
const WEEK = 7 * 86_400_000, busy = new Set<string>()
let running = 0
const waiting: (() => Promise<void>)[] = []
const pump = () => { while (running < 6 && waiting.length) { running++; void waiting.shift()!().finally(() => { running--; pump() }) } }

const kind = (b: Buffer, type: string) => /^image\/[\w.+-]+$/.test(type) ? type : b.length > 4 && b.readUInt32LE(0) === 0x00010000 ? 'image/x-icon' : b.subarray(1, 4).toString() === 'PNG' ? 'image/png' : ''
async function picture(ctx: ProfileContext, url: string) {
  if (familyBlock(hostOf(url))) return ''
  const r = await ctx.ses.fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(8000) })
  if (!r.ok) return ''
  const b = Buffer.from(await r.arrayBuffer()), type = kind(b, r.headers.get('content-type')?.split(';')[0].trim() ?? '')
  return type && b.length > 60 && b.length < 100_000 ? `data:${type};base64,${b.toString('base64')}` : ''
}
async function find(ctx: ProfileContext, host: string) {
  const site = `https://${host}/`
  const quick = await picture(ctx, site + 'favicon.ico').catch(() => '')
  if (quick) return quick
  const r = await ctx.ses.fetch(site, { credentials: 'omit', signal: AbortSignal.timeout(8000) })
  const html = (await r.text()).slice(0, 300_000)
  const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((m) => m[0]).filter((l) => /rel=["']?[^"'>]*icon/i.test(l)).map((l) => /href=["']?([^"'\s>]+)/i.exec(l)?.[1]).filter((x): x is string => !!x)
  for (const l of links.slice(0, 3)) { const p = await picture(ctx, new URL(l.replace(/&amp;/g, '&'), r.url || site).href).catch(() => ''); if (p) return p }
  return ''
}

let told: NodeJS.Timeout | null = null
export function wantIcons(ctx: ProfileContext, hosts: string[]) {
  if (ctx.isPrivate) return
  const { store } = ctx, have = store.icons()
  const mine = new Set([...store.bookmarks().map((b) => hostOf(b.url ?? '')), ...store.topSites(200).map((h) => hostOf(h.url))])
  for (const h of new Set(hosts)) {
    const key = ctx.profile.id + h
    if (!mine.has(h) || have[h] || busy.has(key) || familyBlock(h) || Date.now() - store.get<number>(`noicon:${h}`, 0) < WEEK) continue
    busy.add(key)
    waiting.push(async () => {
      let icon = ''
      try { icon = await find(ctx, h) } catch { /* the letter is shown instead */ }
      try { store.set(icon ? `icon:${h}` : `noicon:${h}`, icon || Date.now()) } catch { /* the profile was closed */ }
      busy.delete(key)
      if (icon && !told) told = setTimeout(() => { told = null; for (const w of BrowserWin.all) { w.uiSend('icons'); w.tabs.forEach((t) => { if (t.url.startsWith('rapid://')) t.wc?.send('ui:event', 'icons') }) } }, 400)
    })
  }
  pump()
}
