import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'

export default defineConfig({
  main: { build: { rollupOptions: { input: { index: resolve('src/main/index.ts') } } } },
  // Sandboxed preloads must be one self-contained CommonJS file.
  preload: { build: { rollupOptions: { input: { page: resolve('src/preload/page.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } } },
  renderer: {
    root: 'src/renderer',
    base: './',
    plugins: [react()],
    build: { minify: true, chunkSizeWarningLimit: 9000, rollupOptions: { input: { index: resolve('src/renderer/index.html'), classifier: resolve('src/renderer/classifier.html') } } },
  },
})
