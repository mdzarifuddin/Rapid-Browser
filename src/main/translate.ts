import type { Session } from 'electron'

const cache = new Map<string, string>()

/** Translates short texts to English with Google's public web endpoint. No cookies or page address are sent. */
export async function translateTexts(ses: Session, texts: string[]): Promise<string[] | null> {
  const need = [...new Set(texts.filter((t) => t && !cache.has(t)))]
  if (need.length) {
    try {
      const body = new URLSearchParams(need.map((t) => ['q', t]))
      const r = await ses.fetch('https://translate.googleapis.com/translate_a/t?client=gtx&sl=auto&tl=en&format=text', { method: 'POST', body, credentials: 'omit', signal: AbortSignal.timeout(12_000) })
      if (!r.ok) throw new Error('Translation answered ' + r.status)
      const out = await r.json() as (string | [string, string])[]
      need.forEach((t, i) => { const v = Array.isArray(out[i]) ? out[i][0] : out[i]; if (typeof v === 'string') cache.set(t, v) })
      while (cache.size > 5000) cache.delete(cache.keys().next().value!)
    } catch (e) { console.error('Translation failed', (e as Error).message) }
  }
  return texts.map((t) => cache.get(t) ?? '')
}
