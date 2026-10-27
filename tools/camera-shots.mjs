// Camera views + regenerate stress. Every authored view by day and at night (→ .scratch/camera/view-<id>-<day|night>.webp),
// then N regenerations with a forced GC between each, asserting the JS heap and GPU resource counts stay flat.
// Usage: node tools/camera-shots.mjs [--look naturalist] [--regens 5] [--skip-views]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, BASE, opt, site, writeWebp } from './lib.mjs'

const look = opt('look', 'naturalist')
const regens = Number(opt('regens', 5))
const skipViews = process.argv.includes('--skip-views')
const out = join(site, '.scratch/camera')
mkdirSync(out, { recursive: true })
const fails = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fails.push(msg) }

const b = await launch({ lifetimeMs: 12 * 60 * 1000 })
try {
  const ctx = await b.browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  await ctx.addInitScript(() => { try { localStorage.setItem('twlt-theme', 'dark'); localStorage.removeItem('twlt-camera-mode') } catch {} })
  const page = await ctx.newPage()
  const errs = []
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()) })
  page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`))
  await page.goto(`${BASE}?look=${look}`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__twlt?.ready?.() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 60000 })
  await page.waitForTimeout(2500)

  if (!skipViews) {
    const views = await page.evaluate(() => window.__twlt.camera.views())
    for (const [label, t] of [['day', 0.45], ['night', 0.95]]) {
      await page.evaluate((t) => { window.__twlt.setTime(t); window.__twlt.setPaused(true) }, t)
      for (const v of views) {
        const id = v.id ?? v
        await page.evaluate((id) => window.__twlt.camera.goToView(id, true), id)
        await page.waitForTimeout(1400)
        const st = await page.evaluate(() => window.__twlt.camera.state())
        check(st.view === id, `${label}: view ${id} reached (${JSON.stringify({ view: st.view, mode: st.mode })})`)
        writeWebp(await page.screenshot(), join(out, `view-${id}-${label}.webp`), { width: 1440 })
      }
    }
    await page.evaluate(() => { window.__twlt.setTime(0.705); window.__twlt.camera.resetView() })
    await page.waitForTimeout(1500)
  }

  // regenerate stress: heap and GPU resources after each, with a forced GC
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('HeapProfiler.enable')
  const sample = async () => {
    await cdp.send('HeapProfiler.collectGarbage')
    await page.waitForTimeout(300)
    const { usedSize } = await cdp.send('Runtime.getHeapUsage')
    const i = await page.evaluate(() => { const i = window.__twlt.info(); return { geometries: i.geometries, textures: i.textures, programs: i.programs, seed: i.seed, fps: i.fps } })
    return { heapMB: Math.round(usedSize / 1048576 * 10) / 10, ...i }
  }
  let reloads = 0
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) reloads++ })
  await page.waitForFunction(() => window.__twlt?.ready?.() && !window.__twlt.info().generating, null, { timeout: 60000 })
  const series = [await sample()]
  console.log('regen 0', JSON.stringify(series[0]))
  let maxFrame = 0
  for (let n = 1; n <= regens; n++) {
    // longest main-thread frame while the regenerate runs: the bake is off-thread, so no frame should freeze
    await page.evaluate(() => { window.__frames = []; let last = performance.now(); const f = (t) => { window.__frames.push(t - last); last = t; if (window.__frames.length < 600) requestAnimationFrame(f) }; requestAnimationFrame(f) })
    const t0 = Date.now()
    await page.evaluate((s) => window.__twlt.regenerate(s), 4000 + n * 97)
    await page.waitForFunction(() => !window.__twlt.info().generating, null, { timeout: 60000 })
    const worst = await page.evaluate(() => Math.max(...window.__frames.slice(1)))
    maxFrame = Math.max(maxFrame, worst)
    await page.waitForTimeout(1500)
    const s = await sample()
    series.push(s)
    console.log(`regen ${n} in ${Date.now() - t0} ms · worst frame ${worst.toFixed(1)} ms`, JSON.stringify(s))
  }
  const first = series[Math.min(1, series.length - 1)], last = series[series.length - 1]
  if (regens > 0) check(last.geometries === first.geometries && last.textures === first.textures, `GPU resources flat after regenerate 1→${regens}: ${first.geometries}/${first.textures} → ${last.geometries}/${last.textures}`)
  if (regens > 0) check(last.heapMB - first.heapMB < 8, `JS heap stable: ${first.heapMB} MB → ${last.heapMB} MB (Δ ${(last.heapMB - first.heapMB).toFixed(1)} MB)`)
  if (regens > 0) check(maxFrame < 250, `no main-thread freeze during regenerate (worst frame ${maxFrame.toFixed(1)} ms)`)
  if (regens > 0) writeWebp(await page.screenshot(), join(out, `regen-${regens}.webp`), { width: 1440 })
  check(reloads === 0, `no page reloads during the stress run (${reloads}; an HMR reload invalidates the series)`)
  if (regens > 0) check(series.slice(1).every((x, i) => x.seed === 4000 + (i + 1) * 97), `every regenerate applied its seed: ${series.map((x) => x.seed).join(', ')}`)
  check(errs.length === 0, `no console errors ${errs.slice(0, 3).join(' | ')}`)
  writeFileSync(join(out, 'camera-shots.json'), JSON.stringify({ series, maxFrame, fails }, null, 2))
} finally {
  await b.close()
}
console.log(fails.length ? `VERDICT FAIL — ${fails.length}` : 'VERDICT PASS')
process.exit(fails.length ? 1 : 0)
