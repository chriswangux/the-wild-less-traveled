// Emits the gallery's static mark assets from src/wood/logo.ts (the same code the page runs):
//   public/wood/favicon.svg — the peak-W monogram (light and dark via prefers-color-scheme)
//   .scratch/wood-3d/logos.json — every logo exploration as standalone SVG, for the review page
// Usage: node tools/wood-logo.mjs
import { build } from 'esbuild'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, '.scratch', 'wood-logo.bundle.mjs')
mkdirSync(join(root, '.scratch'), { recursive: true })
await build({ entryPoints: [join(root, 'src/wood/logo.ts')], bundle: true, format: 'esm', platform: 'node', outfile: out, logLevel: 'error' })
const m = await import(pathToFileURL(out).href + `?t=${Date.now()}`)
rmSync(out)
mkdirSync(join(root, 'public/wood'), { recursive: true })
writeFileSync(join(root, 'public/wood/favicon.svg'), m.woodMonogram(64) + '\n')
const logos = m.LOGOS.map((l) => {
  const b = m.buildLogo(l.id, `x-${l.id}`)
  return { ...l, w: b.w, h: b.h, svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${b.w.toFixed(1)} ${b.h.toFixed(1)}">${b.svg}</svg>` }
})
mkdirSync(join(root, '.scratch/wood-3d'), { recursive: true })
writeFileSync(join(root, '.scratch/wood-3d/logos.json'), JSON.stringify({ logos, monogram: m.woodMonogram(128) }))
console.log('favicon.svg', m.woodMonogram(64).length, 'bytes;', logos.map((l) => `${l.id} ${Math.round(l.w)}x${Math.round(l.h)}`).join(', '))
