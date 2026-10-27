// Headless verification of the live landing.
//   node tools/verify.mjs [--looks a,b] [--times 0.3,0.5,0.735,0.02] [--swaps 20] [--out _design-reviews/after]
//
// For every look: dark chrome at each time of day plus light chrome at golden hour. Each frame must
// raise no console error and be non-blank (luma spread and mean measured from the screenshot, so it
// sees exactly what a visitor sees). Then fps / frame ms per look over a free-running second, and a
// leak check: after one warm-up cycle, 20 animated swaps must leave renderer.info's geometry and
// texture counts unchanged and add no shader programs. Exit 1 on any failure.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, opt, attachErrorLog, writeWebp, site, BASE } from './lib.mjs'

const times = String(opt('times', '0.3,0.5,0.735,0.02')).split(',').map(Number)
const swaps = Number(opt('swaps', 20))
const out = join(site, String(opt('out', '_design-reviews/after')))
mkdirSync(out, { recursive: true })

const fails = []
const fail = (m) => { fails.push(m); console.log('  FAIL', m) }

async function stats(page, png) {
  return page.evaluate(async (b64) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + b64
    await img.decode()
    const c = document.createElement('canvas'); c.width = 160; c.height = 100
    const x = c.getContext('2d'); x.drawImage(img, 0, 0, 160, 100)
    const d = x.getImageData(0, 0, 160, 100).data
    let s = 0, s2 = 0, n = 0
    for (let i = 0; i < d.length; i += 4) { const l = (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255; s += l; s2 += l * l; n++ }
    const mean = s / n
    return { mean, sd: Math.sqrt(Math.max(0, s2 / n - mean * mean)) }
  }, png.toString('base64'))
}

const { browser, close } = await launch({ lifetimeMs: 20 * 60 * 1000 })
const report = { base: BASE, at: new Date().toISOString(), shots: [], perf: [], leak: null }
try {
  const ctx = browser.contexts()[0] ?? await browser.newContext()
  const page = await ctx.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  const errors = []
  attachErrorLog(page, errors)
  const t0 = Date.now()
  await page.goto(`${BASE}?look=naturalist`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__twlt?.ready(), null, { timeout: 120000 })
  console.log(`ready in ${Date.now() - t0} ms`)
  const all = await page.evaluate(() => window.__twlt.looks().map((l) => l.id))
  const looks = opt('looks', '') ? String(opt('looks', '')).split(',') : all

  const setTheme = (m) => page.click(`.theme-toggle button[data-mode="${m}"]`)
  for (const id of looks) {
    console.log(id)
    await page.evaluate((id) => window.__twlt.setLook(id, true), id)
    const plan = [...times.map((t) => ['dark', t]), ['light', 0.735]]
    for (const [theme, t] of plan) {
      await setTheme(theme)
      const before = errors.length
      await page.evaluate((t) => { window.__twlt.setTime(t); window.__twlt.freeze(12) }, t)
      await page.waitForTimeout(1500)
      const png = await page.screenshot({ type: 'png' })
      const s = await stats(page, png)
      const file = writeWebp(png, join(out, `${id}-${theme}-${String(t).replace('.', '')}.webp`), { quality: 86 })
      const ok = s.sd > 0.025 && s.mean > 0.03 && s.mean < 0.97
      console.log(`  ${theme} t=${t} mean=${s.mean.toFixed(3)} sd=${s.sd.toFixed(3)} ${ok ? 'ok' : 'BLANK?'}`)
      if (!ok) fail(`${id} ${theme} t=${t}: canvas looks blank (mean ${s.mean.toFixed(3)}, sd ${s.sd.toFixed(3)})`)
      if (errors.length > before) fail(`${id} ${theme} t=${t}: ${errors.slice(before).join(' | ')}`)
      report.shots.push({ look: id, theme, t, ...s, file: file.replace(site + '/', '') })
    }
    // performance: let the clock run and the governor settle, then read a second of frames
    await setTheme('dark')
    await page.evaluate(() => { window.__twlt.setTime(0.735); window.__twlt.freeze(null); window.__twlt.setPaused(false) })
    await page.waitForTimeout(2500)
    const perf = await page.evaluate(async () => {
      const ms = []
      let last = performance.now()
      await new Promise((r) => { const f = (now) => { ms.push(now - last); last = now; ms.length < 90 ? requestAnimationFrame(f) : r() }; requestAnimationFrame(f) })
      ms.sort((a, b) => a - b)
      const i = window.__twlt.info()
      return { fps: Math.round(1000 / (ms.reduce((a, b) => a + b, 0) / ms.length) * 10) / 10, p50: Math.round(ms[45] * 100) / 100, p95: Math.round(ms[85] * 100) / 100, tier: i.tier, scale: i.scale, internal: i.internal, calls: i.calls, triangles: i.triangles }
    })
    console.log(`  perf ${perf.fps} fps · p50 ${perf.p50} ms · p95 ${perf.p95} ms · tier ${perf.tier} @ ${perf.internal.join('x')}`)
    report.perf.push({ look: id, ...perf })
  }

  // leaks: one warm-up cycle so every look's program exists, then the measured swaps
  const counts = () => page.evaluate(() => { const i = window.__twlt.info(); return { geometries: i.geometries, textures: i.textures, programs: i.programs } })
  for (const id of all) { await page.evaluate((id) => window.__twlt.setLook(id, true), id); await page.waitForTimeout(250) }
  // and one animated swap, which allocates the dissolve's hold target once for the page's life
  await page.evaluate(() => window.__twlt.setLook('firewatch'))
  await page.waitForTimeout(1500)
  await page.evaluate(() => window.__twlt.setLook('naturalist', true))
  await page.waitForTimeout(600)
  const base = await counts()
  const before = errors.length
  for (let i = 0; i < swaps; i++) {
    await page.evaluate((id) => window.__twlt.setLook(id), all[(i + 1) % all.length])
    await page.waitForTimeout(450)
  }
  await page.evaluate(() => window.__twlt.setLook('naturalist', true))
  await page.waitForTimeout(1200)
  const after = await counts()
  report.leak = { swaps, base, after }
  console.log(`leak check over ${swaps} animated swaps: ${JSON.stringify(base)} → ${JSON.stringify(after)}`)
  if (after.geometries !== base.geometries) fail(`geometries ${base.geometries} → ${after.geometries} after ${swaps} swaps`)
  if (after.textures !== base.textures) fail(`textures ${base.textures} → ${after.textures} after ${swaps} swaps`)
  if (after.programs > base.programs) fail(`programs ${base.programs} → ${after.programs} after ${swaps} swaps`)
  if (errors.length > before) fail(`errors during swaps: ${errors.slice(before).join(' | ')}`)
} finally {
  await close()
}
writeFileSync(join(out, 'verify.json'), JSON.stringify({ ...report, fails }, null, 2))
console.log(fails.length ? `\nVERIFY FAIL — ${fails.length} problem(s)` : '\nVERIFY PASS')
process.exit(fails.length ? 1 : 0)
