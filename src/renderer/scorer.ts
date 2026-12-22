// Scores pictures with a model that runs on this device. Shared by the Windows and Android apps.
import * as tf from '@tensorflow/tfjs'
import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm'
import { load, type NSFWJS } from 'nsfwjs/core'
import { MobileNetV2MidModel } from 'nsfwjs/models/mobilenet_v2_mid'
import type { Scores } from '../shared/family'

let model: NSFWJS
const canvas = document.createElement('canvas')
canvas.width = canvas.height = 224
const g = canvas.getContext('2d', { willReadFrequently: true })!

async function score(src: CanvasImageSource): Promise<Scores> {
  g.fillStyle = '#fff'; g.fillRect(0, 0, 224, 224); g.drawImage(src, 0, 0, 224, 224)
  const p = Object.fromEntries((await model.classify(canvas, 5)).map((x) => [x.className, x.probability]))
  return { porn: p.Porn ?? 0, hentai: p.Hentai ?? 0, sexy: p.Sexy ?? 0 }
}
const weight = (s: Scores) => s.porn + s.hentai + s.sexy / 2
const worst = (a: Scores | null, b: Scores) => !a || weight(b) > weight(a) ? b : a

export async function image(bytes: Uint8Array, type: string) {
  const data = new Uint8Array(bytes)
  // Animated pictures: look at several frames, not only the first.
  if (/gif|webp|png|avif/.test(type) && typeof ImageDecoder !== 'undefined' && await ImageDecoder.isTypeSupported(type)) {
    const dec = new ImageDecoder({ data, type })
    try {
      await dec.completed
      const n = dec.tracks.selectedTrack?.frameCount ?? 1
      if (n > 1) {
        let s: Scores | null = null
        for (const i of new Set([0, 1, 2, 3, 4].map((k) => Math.floor((k * (n - 1)) / 4)))) {
          const { image: f } = await dec.decode({ frameIndex: i })
          s = worst(s, await score(f)); f.close()
        }
        return s
      }
    } catch { /* decode as a still picture below */ } finally { dec.close() }
  }
  const bmp = await createImageBitmap(new Blob([data], { type }))
  try { return await score(bmp) } finally { bmp.close() }
}

export async function video(url: string) {
  const v = document.createElement('video')
  v.muted = true; v.preload = 'auto'; v.crossOrigin = 'anonymous'
  const wait = (ev: string) => new Promise<void>((ok, no) => {
    v.addEventListener(ev, () => ok(), { once: true })
    v.addEventListener('error', () => no(new Error('video failed')), { once: true })
    setTimeout(() => no(new Error('video timed out')), 5000)
  })
  try {
    const loaded = wait('loadeddata')
    v.src = url
    await loaded
    const d = Number.isFinite(v.duration) ? v.duration : 0
    let s = worst(null, await score(v))
    for (const at of d > 1 ? [0.2, 0.4, 0.6, 0.8, 0.95] : []) {
      const seeked = wait('seeked')
      v.currentTime = d * at
      await seeked
      s = worst(s, await score(v))
    }
    return s
  } finally { v.removeAttribute('src'); v.load() }
}

/** Loads the model and answers which engine runs it. The processor does the work: on the graphics card it held several hundred megabytes. */
export async function start(simd: string, plain: string) {
  setWasmPaths({ 'tfjs-backend-wasm-simd.wasm': simd, 'tfjs-backend-wasm.wasm': plain, 'tfjs-backend-wasm-threaded-simd.wasm': simd })
  // Several threads would need workers, which these pages do not allow.
  tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT', false)
  if (!await tf.setBackend('wasm').catch(() => false)) await tf.setBackend('webgl').catch(() => false)
  await tf.ready()
  model = await load('MobileNetV2Mid', { modelDefinitions: [MobileNetV2MidModel] })
  await score(document.createElement('canvas')).catch(() => {}) // warm up
  return tf.getBackend()
}
