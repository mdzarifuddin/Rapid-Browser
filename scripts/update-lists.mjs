// Refreshes the block lists that ship inside the app.
import { writeFileSync } from 'fs'
import { ElectronBlocker, parseFilters } from '@ghostery/adblocker-electron'
const adult = await (await fetch('https://raw.githubusercontent.com/StevenBlack/hosts/master/alternates/porn-only/hosts')).text()
if (adult.length < 500_000) throw new Error('Adult list looks incomplete')
writeFileSync('resources/adult-domains.txt', adult)
const engine = await ElectronBlocker.fromPrebuiltFull(fetch)
// Newsletter and sign-up pop-ups, cookie notices, chat and social boxes. Keep in step with buildEngine in src/main/protection.ts.
const annoyances = await (await fetch('https://easylist.to/easylist/fanboy-annoyance.txt')).text()
if (annoyances.length < 200_000) throw new Error('Annoyance list looks incomplete')
const more = parseFilters(annoyances, engine.config)
engine.update({ newNetworkFilters: more.networkFilters, newCosmeticFilters: more.cosmeticFilters })
writeFileSync('resources/adblock-engine.bin', engine.serialize())
console.log('Lists updated')
