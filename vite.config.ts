import { defineConfig } from 'vite'
import glsl from 'vite-plugin-glsl'
import { resolve } from 'path'
import { readFileSync } from 'fs'
// Port config from .chrisos.json (project source of truth)
const _p = (() => { try { return JSON.parse(readFileSync('.chrisos.json', 'utf-8')).ports || {} } catch { return {} } })()


export default defineConfig({
  plugins: [glsl()],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  appType: 'mpa',
  server: {
    port: Number(process.env.VITE_PORT) || _p.vite || 5242,
    strictPort: true,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    rollupOptions: {
      // three is shared by v2 and the v1 archive; name its chunk for what it is
      output: { manualChunks: (id) => (id.includes('node_modules/three/') ? 'three' : undefined) },
      input: {
        main: resolve(__dirname, 'index.html'),
        wood: resolve(__dirname, 'wood/index.html'),
        // wood v1: the pre-2026-10-28 gallery, frozen at /wood/v1/ for comparison (sources in src/wood-v1/)
        woodV1: resolve(__dirname, 'wood/v1/index.html'),
        app: resolve(__dirname, 'app/index.html'),
        privacy: resolve(__dirname, 'app/privacy/index.html'),
        // v1 · Opus 4.6: the archived spring-2026 landing, served at /v1/ (copy of _iterations/2026-10-26-legacy-landing/)
        v1: resolve(__dirname, 'v1/index.html'),
      },
    },
  },
})
