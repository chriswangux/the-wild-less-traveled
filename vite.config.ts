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
      input: {
        main: resolve(__dirname, 'index.html'),
        wood: resolve(__dirname, 'wood/index.html'),
        app: resolve(__dirname, 'app/index.html'),
        privacy: resolve(__dirname, 'app/privacy/index.html'),
      },
    },
  },
})
