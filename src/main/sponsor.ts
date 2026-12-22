import { net } from 'electron'
import { createHash } from 'crypto'
import { settings } from './settings'

export interface Segment { from: number; to: number; category: string }
export const CATEGORIES = ['sponsor', 'selfpromo', 'interaction', 'intro', 'outro', 'preview', 'filler', 'music_offtopic']
const cache = new Map<string, { at: number; list: Segment[] }>()

/** Paid parts inside a YouTube video, from the SponsorBlock community. Only 4 characters of a hash are sent, never the video. */
export async function sponsorSegments(videoId: string): Promise<Segment[]> {
  const wanted = CATEGORIES.filter((c) => settings.s.skip.includes(c))
  if (!/^[\w-]{11}$/.test(videoId) || !wanted.length) return []
  let hit = cache.get(videoId)
  if (!hit || Date.now() - hit.at > 3_600_000) {
    const prefix = createHash('sha256').update(videoId).digest('hex').slice(0, 4)
    try {
      const r = await net.fetch(`https://sponsor.ajay.app/api/skipSegments/${prefix}?categories=${encodeURIComponent(JSON.stringify(CATEGORIES))}`, { credentials: 'omit', signal: AbortSignal.timeout(8000) })
      const all = r.ok ? await r.json() as { videoID: string; segments: { category: string; actionType: string; segment: [number, number]; votes: number; locked: number }[] }[] : []
      const list = (all.find((v) => v.videoID === videoId)?.segments ?? [])
        .filter((s) => s.actionType === 'skip' && (s.votes >= 0 || s.locked) && Number.isFinite(s.segment[0]) && s.segment[1] > s.segment[0])
        .map((s) => ({ from: s.segment[0], to: s.segment[1], category: s.category }))
      hit = { at: Date.now(), list }
      cache.set(videoId, hit); if (cache.size > 300) cache.delete(cache.keys().next().value!)
    } catch { return [] }
  }
  return hit.list.filter((s) => wanted.includes(s.category))
}
