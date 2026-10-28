#!/usr/bin/env node
// Derived web sizes + LQIP placeholders for the /wood/ gallery.
//
//   node tools/wood-images.mjs          # regenerate everything
//
// Reads the originals in wood/images/ (never modified), writes WebP sizes to
// public/wood/images/web/<slug>-<w>.webp and a manifest the gallery imports:
// src/wood/images.generated.json → { slug: { w, h, lqip, sizes: [{ w, url }], original } }.
// The LQIP is a ~24px WebP inlined as a data URI so the placeholder paints with the HTML.
//
// Panels (the 3D boards): tools/wood-panels.py lifts each board out of its photograph using the
// quads authored in src/wood/panels.source.json and writes rectified textures to
// public/wood/images/panel/<slug>-{albedo,height}-{1024,512}.webp plus
// src/wood/panels.generated.json → { slug: { w, h, outline, lqip, albedo, height } }.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, existsSync, rmSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SRC = join(root, 'wood/images')
const OUT = join(root, 'public/wood/images/web')
const MANIFEST = join(root, 'src/wood/images.generated.json')
const SCRATCH = join(root, 'node_modules/.cache/wood-images')

// slug → original file. Slugs are the deep links (/wood/#raven). Published works only.
const WORKS = {
  'to-wild': 'To-Wild.jpeg',
  'walk-in-the-woods': 'walk-in-the-woods.jpeg',
  raven: 'raven.jpeg',
  drummer: 'drummer.jpeg',
  'bush-pilot': 'IMG_7487.jpg_202603281459.jpeg',
  fox: 'fox.jpeg',
}
const WIDTHS = [480, 960]

function dims(file) {
  const out = execFileSync('sips', ['-g', 'pixelWidth', '-g', 'pixelHeight', file], { encoding: 'utf8' })
  return { w: +out.match(/pixelWidth: (\d+)/)[1], h: +out.match(/pixelHeight: (\d+)/)[1] }
}
function webp(src, dst, w, q) {
  execFileSync('cwebp', ['-quiet', '-q', String(q), '-m', '6', '-sharp_yuv', ...(w ? ['-resize', String(w), '0'] : []), src, '-o', dst])
}

mkdirSync(OUT, { recursive: true })
mkdirSync(SCRATCH, { recursive: true })
const manifest = {}
for (const [slug, file] of Object.entries(WORKS)) {
  const src = join(SRC, file)
  if (!existsSync(src)) throw new Error(`missing original ${src}`)
  const { w, h } = dims(src)
  const sizes = []
  for (const tw of WIDTHS.filter((x) => x < w)) {
    webp(src, join(OUT, `${slug}-${tw}.webp`), tw, 80)
    sizes.push({ w: tw, url: `/wood/images/web/${slug}-${tw}.webp` })
  }
  webp(src, join(OUT, `${slug}-${w}.webp`), 0, 86)
  sizes.push({ w, url: `/wood/images/web/${slug}-${w}.webp` })
  const tiny = join(SCRATCH, `${slug}-lqip.webp`)
  webp(src, tiny, 24, 40)
  const lqip = `data:image/webp;base64,${readFileSync(tiny).toString('base64')}`
  // the served original stays at /wood/images/<file> (the loupe reads it at full quality)
  const pub = join(root, 'public/wood/images', file)
  if (!existsSync(pub)) copyFileSync(src, pub)
  manifest[slug] = { w, h, lqip, sizes, original: `/wood/images/${file}` }
  console.log(`${slug.padEnd(18)} ${w}×${h}  ${sizes.map((s) => s.w).join(' / ')}  lqip ${lqip.length}b`)
}
writeFileSync(MANIFEST, JSON.stringify(manifest, null, 2) + '\n')
console.log(`→ ${MANIFEST}`)

// ── panels: the boards themselves, rectified, with an outline and a relief map ──
const PANEL_OUT = join(root, 'public/wood/images/panel')
const PANEL_MANIFEST = join(root, 'src/wood/panels.generated.json')
const files = join(SCRATCH, 'files.json')
writeFileSync(files, JSON.stringify(WORKS))
const panels = JSON.parse(
  execFileSync('python3', [join(root, 'tools/wood-panels.py'), SRC, PANEL_OUT, join(root, 'src/wood/panels.source.json'), files], {
    encoding: 'utf8',
    maxBuffer: 16 << 20,
  }),
)
for (const [slug, p] of Object.entries(panels)) {
  const at = (kind) => Object.fromEntries([1024, 512].map((n) => [n, `/wood/images/panel/${slug}-${kind}-${n}.webp`]))
  p.albedo = at('albedo')
  p.height = at('height')
  console.log(`${slug.padEnd(18)} panel ${p.w}×${p.h}  outline ${p.outline.length} pts`)
}
writeFileSync(PANEL_MANIFEST, JSON.stringify(panels, null, 2) + '\n')
rmSync(SCRATCH, { recursive: true, force: true })
console.log(`→ ${PANEL_MANIFEST}`)
