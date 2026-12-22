import { getDomain } from 'tldts-experimental'
import type { ProfileContext } from './profile'
import { familyBlock } from './protection'
import { SIGN_IN, isPlaylist, playlistInfo, videoInfo } from './video'
import { hostOf } from '../shared/url'

/** The address a page gave for its video, used only when it belongs to the same site. */
export function videoAddress(url: unknown, frame: string) {
  if (typeof url !== 'string' || url.length > 4000 || !/^https?:/.test(url)) return frame
  const a = hostOf(url), b = hostOf(frame)
  return a === b || (getDomain(a) && getDomain(a) === getDomain(b)) ? url : frame
}
const plainFile = (src: unknown): src is string => typeof src === 'string' && /^https?:/.test(src) && !familyBlock(hostOf(src)) && !/\.(m3u8|mpd)(\?|$)/i.test(src)

/** What the small popup on a video shows first. */
export async function look(ctx: ProfileContext, url: string, src: unknown) {
  if (familyBlock(hostOf(url))) return { error: 'This cannot be saved.' }
  try {
    const { title, qualities } = await videoInfo(ctx.ses, url, false)
    return { info: { title, qualities }, playlist: isPlaylist(url) }
  } catch (e) { const error = (e as Error).message; return { error, signIn: error === SIGN_IN, file: plainFile(src) } }
}
export async function take(ctx: ProfileContext, url: string, o: { height: number; audio: string; playlist: boolean; src: unknown }): Promise<number> {
  if (familyBlock(hostOf(url))) return 0
  // Not a known video site: the file itself.
  if (o.height < 0) { if (!plainFile(o.src)) return 0; const had = ctx.downloads.newest(); ctx.downloads.add(o.src); return ctx.downloads.waitNewer(had) }
  const audio = o.audio === 'mp3' || o.audio === 'm4a' ? o.audio : '' as const, height = Math.round(Number(o.height)) || 0
  if (o.playlist) return ctx.downloads.playlist(await playlistInfo(ctx.ses, url), height, audio)
  const v = await videoInfo(ctx.ses, url, false)
  return ctx.downloads.video({ url, height, audio, login: false }, v.title, audio ? v.audio : v.qualities.find((q) => q.height === height)?.size ?? 0)
}
