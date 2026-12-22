// Checks against real websites. Needs internet; no account is used.
import { until, sleep, start, suite } from './helpers.mjs'

const part = process.argv[2] ?? 'web'
const t = suite(part)
const b = await start()
await b.main('T.settings.s.blur=true')
const blurred = () => b.page(`(()=>{const v=[...document.images].filter(i=>{const r=i.getBoundingClientRect();return i.complete&&i.naturalWidth>40&&r.width>40&&r.top<innerHeight&&r.bottom>0});return [v.length,v.filter(i=>getComputedStyle(i).filter.includes('blur')).length]})()`)

t.ok(await until(() => b.main('return T.isDnsFiltered()'), 8000), 'family DNS is active')

if (part === 'web') {
// Live hints through the real address bar
await until(() => b.ui(`!!document.querySelector('.address input')`))
await b.ui(`(()=>{const i=document.querySelector('.address input');i.focus();Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'weather dh');i.dispatchEvent(new Event('input',{bubbles:true}))})()`)
t.ok(await until(() => b.ui(`document.querySelectorAll('.hints li').length>=4`), 5000), 'live search hints appear while typing')
await b.shot('hints')
t.ok((await b.ui(`rapid.call('suggest','sexy vid',true)`)).filter((s) => s.kind === 'suggest').length === 0, 'adult hints are hidden')
await b.ui(`document.querySelector('.address input').blur()`)

await b.go('https://www.google.com/search?q=cats&safe=off')
t.ok((await b.url()).includes('safe=active') || (await b.url()).includes('/sorry'), 'Google SafeSearch is forced', (await b.url()).slice(0, 60))

await b.go('http://example.com/?utm_source=x')
t.ok((await b.url()) === 'https://example.com/', 'HTTPS upgrade and tracking code removal')

await b.go('https://en.wikipedia.org/wiki/Cat')
let t0 = Date.now()
t.ok(await until(async () => { const [n, x] = await blurred(); return n > 1 && x <= 1 }, 15000), 'normal photos on Wikipedia become clear (one false alarm allowed)', Date.now() - t0 + ' ms after load')
t.ok((await b.main('return w.state().tabs[0].trust.level')) === 'known', 'known site gets the trusted sign')
await b.shot('wikipedia')
await b.go('http://neverssl.com/'); t.info('plain site sign: ' + await b.main('return w.state().tabs[0].trust.label'))

// Ads
await b.go('https://www.speedtest.net/', 25000); await sleep(3000)
t.ok((await b.main('return w.active.blocked')) > 0, 'ads and trackers are blocked on an ad-heavy site', (await b.main('return w.active.blocked')) + ' blocked')

// Media
const media = await b.page(`({h264:MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E"'),aac:MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.2"'),vp9:MediaSource.isTypeSupported('video/webm; codecs="vp9"'),opus:MediaSource.isTypeSupported('audio/webm; codecs="opus"'),av1:MediaSource.isTypeSupported('video/mp4; codecs="av01.0.05M.08"'),mp3:!!document.createElement('audio').canPlayType('audio/mpeg'),pip:document.pictureInPictureEnabled,rtc:!!window.RTCPeerConnection})`)
t.ok(Object.values(media).every(Boolean), 'video, audio, calls and picture-in-picture are supported', Object.keys(media).join(' '))

} else {
// Translation
await b.go('https://es.wikipedia.org/wiki/Gato', 15000)
t.ok(await until(() => b.main(`return w.active.translate?.lang==='es'`), 6000), 'a Spanish page offers translation')
await b.ui(`rapid.call('translate','on')`)
t.ok(await until(() => b.page(`/domestic cat|The cat/i.test(document.querySelector('#mw-content-text').innerText.slice(0,3000))`), 15000), 'the page turns into English')
await b.shot('translate')
await b.ui(`rapid.call('translate','original')`)
t.ok(await until(() => b.page(`/gato/i.test(document.querySelector('#mw-content-text').innerText.slice(0,3000))&&!/domestic cat/i.test(document.querySelector('#mw-content-text').innerText.slice(0,3000))`), 4000), 'the original text comes back')

// Extension from the Chrome Web Store (Dark Reader, open source)
await b.main(`await T.install(w.ctx,'eimadpbcbfnmbkopoojfekhnkhdbieeh')`)
const ext = await b.main('return T.listExtensions(w.ctx)')
t.ok(ext.length === 1 && ext[0].name === 'Dark Reader' && ext[0].popup, 'Chrome Web Store extension installs', ext[0]?.version)
await b.go('https://example.com/')
t.ok(await until(() => b.page(`!!document.querySelector('.darkreader, meta[name=darkreader]')`), 8000), 'the extension works on a page')
await b.go('rapid://extensions/'); await sleep(400); await b.shot('extensions-list')

// Sign-in and social sites open
for (const [url, needle] of [['https://accounts.google.com/signin', 'accounts.google.com'], ['https://www.facebook.com/', 'facebook.com'], ['https://www.instagram.com/', 'instagram.com'], ['https://web.whatsapp.com/', 'whatsapp.com'], ['https://x.com/', 'x.com'], ['https://www.reddit.com/', 'reddit.com'], ['https://www.tiktok.com/', 'tiktok.com'], ['https://web.telegram.org/', 'telegram.org']]) {
  await b.go(url, 10000)
  const len = await until(async () => { const v = await Promise.race([b.page('[location.hostname, document.body.innerText.trim().length + document.images.length]'), sleep(1500).then(() => ['', 0])]); return v[0].includes(needle) && v[1] }, 12000) ?? 0, u = await b.url()
  t.ok(!u.startsWith('rapid:') && u.includes(needle) && len > 0, `${needle} opens`, len ? `${len} chars` : `at ${u}, loading ${await b.main('return w.active.loading')}: ${await Promise.race([b.page('document.readyState+document.body.innerHTML.slice(0,200)').catch(String), sleep(2000).then(() => 'no answer')])}`)
  if (needle.startsWith('accounts')) await b.shot('google-signin')
  if (needle.startsWith('facebook')) await b.shot('facebook')
}
}
t.info('classifier: ' + await b.main('return T.classifier.win?.webContents.getTitle()'))
await b.close()
t.end()
