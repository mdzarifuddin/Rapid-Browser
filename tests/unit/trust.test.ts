import { expect, it } from 'vitest'
import { readFileSync } from 'fs'
import { domainToUnicode } from 'url'
import { trustOf } from '../../src/shared/trust'
const known = new Set(readFileSync('resources/known-sites.txt', 'utf8').split('\n'))
const level = (u: string) => trustOf(u, known, domainToUnicode(new URL(u).hostname)).level
it('marks well-known sites', () => { for (const u of ['https://www.google.com/', 'https://m.facebook.com/', 'https://en.wikipedia.org/', 'https://www.prothomalo.com/', 'https://github.com/']) expect(level(u), u).toBe('known') })
it('does not call every encrypted site trusted', () => { expect(level('https://rahims-small-shop-77.net/')).toBe('secure'); expect(level('https://someone.github.io/')).toBe('secure') })
it('warns about copies of famous names', () => { for (const u of ['https://faceb00k.com/', 'https://facebok.net/', 'https://paypa1.com/', 'https://facebook-login.xyz/', 'https://fаcebook.com/', 'https://gogole.xyz/']) expect(level(u), u).toBe('danger') })
it('does not accuse real sites', () => { for (const u of ['https://www.google.com.bd/', 'https://amazon.de/', 'https://apples.com/', 'https://daraz.com.bd/', 'https://web.whatsapp.com/', 'https://www.bkash.com/']) expect(level(u), u).not.toBe('danger') })
it('warns without encryption, not on local pages', () => { expect(level('http://example.com/')).toBe('danger'); expect(level('http://localhost:3000/')).toBe('none') })
