// Builds the engine extension into the Android app's assets. Run: node android/ext/build.mjs
import { build } from 'vite'
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'
import { fileURLToPath } from 'url'
const here = dirname(fileURLToPath(import.meta.url)), root = join(here, '..', '..'), out = join(here, '..', 'app', 'src', 'main', 'assets', 'rapid')
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
for (const name of ['page', 'background']) await build({
  configFile: false, root: here, logLevel: 'warn', resolve: { alias: { electron: join(here, 'electron.ts') } },
  build: { outDir: out, emptyOutDir: false, minify: true, chunkSizeWarningLimit: 20000, target: 'firefox140', lib: { entry: join(here, name + '.ts'), formats: ['iife'], name: 'rapid_' + name, fileName: () => name + '.js' } },
  define: { 'process.env.NODE_ENV': '"production"' },
})
writeFileSync(join(out, 'background.html'), '<!doctype html><meta charset="utf-8"><script src="background.js"></script>')
copyFileSync(join(here, 'manifest.json'), join(out, 'manifest.json'))
for (const f of ['adult-domains.txt', 'adult-extra.txt']) copyFileSync(join(root, 'resources', f), join(out, f))
copyFileSync(join(root, 'resources', 'known-sites.txt'), join(out, '..', 'known-sites.txt'))
for (const [from, to] of [['-simd', 'simd'], ['', 'plain']]) copyFileSync(join(root, 'node_modules/@tensorflow/tfjs-backend-wasm/dist', `tfjs-backend-wasm${from}.wasm`), join(out, to + '.wasm'))
for (const f of ['geoip']) copyFileSync(join(root, 'resources', 'vpn', f), join(out, '..', f))
