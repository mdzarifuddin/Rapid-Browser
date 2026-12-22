// Hidden, sandboxed page that scores pictures. Nothing here leaves the PC.
import type { Scores } from '../shared/family'
import { image, start, video } from './scorer'
import simd from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url'
import plain from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm?url'

type Job = { kind: 'image'; bytes: Uint8Array; type: string } | { kind: 'video'; url: string }
declare const classifier: { ready(): void; onJob(cb: (id: number, job: Job) => void): void; result(id: number, s: Scores | null): void }

// Pictures share one canvas; score() draws and classifies in one go, so jobs run in order.
let queue: Promise<unknown> = Promise.resolve()
classifier.onJob((id, job) => {
  const run = () => job.kind === 'image' ? image(job.bytes, job.type) : video(job.url)
  queue = queue.then(run).then((s) => classifier.result(id, s), () => classifier.result(id, null))
})

void start(simd, plain).then((engine) => { document.title = 'ready ' + engine; classifier.ready() })
