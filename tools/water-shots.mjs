// Water QA: stills of the lake from the review's fixed set of views, and fps per view.
//   node tools/water-shots.mjs --out _design-reviews/water/after [--only lake-sunset,walk-shore] [--uncapped] [--seq 48]
// --uncapped launches Chrome without the vsync/frame-rate cap, so fps above 60 is measurable.
// --seq N also writes N consecutive frames (1/15 s apart) of the motion views for a webm.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { opt, attachErrorLog, writeWebp, site, ws, BASE } from './lib.mjs'

const out = join(site, String(opt('out', '_design-reviews/water/scratch')))
const only = opt('only', '') ? String(opt('only')).split(',') : null
const uncapped = !!opt('uncapped', false)
const seq = Number(opt('seq', 0))
const noShots = !!opt('noshots', false)
const fpsMs = Number(opt('fpsms', 3000))
const tier = String(opt('tier', 'high'))
const extra = String(opt('eval', ''))
mkdirSync(out, { recursive: true })

// time of day: 0.5 noon; the valley's sunset sits near 0.745 (sun ~2° up), blue hour/night later
const SHOTS = [
  { id: 'lake-sunset', look: 'naturalist', shader: 'original', t: 0.742, moon: 'cinematic', pose: 'lakeshore' },
  { id: 'lake-sunset-plein', look: 'naturalist', shader: 'plein', t: 0.742, moon: 'cinematic', pose: 'lakeshore' },
  { id: 'lake-midday', look: 'naturalist', shader: 'original', t: 0.52, moon: 'natural', pose: 'lakeshore' },
  { id: 'lake-night', look: 'naturalist', shader: 'original', t: 0.93, moon: 'cinematic', pose: 'lakeshore' },
  { id: 'walk-shore', look: 'naturalist', shader: 'original', t: 0.64, moon: 'natural', pose: 'walk-shore' },
  { id: 'fly-overhead', look: 'naturalist', shader: 'original', t: 0.56, moon: 'natural', pose: 'fly-overhead' },
  { id: 'grazing', look: 'naturalist', shader: 'original', t: 0.7, moon: 'natural', pose: 'grazing' },
  { id: 'lookout', look: 'firewatch', shader: 'original', t: 0.73, moon: 'cinematic', pose: 'lakeshore' },
  { id: 'fieldguide-aqua', look: 'fieldguide', shader: 'aqua', t: 0.62, moon: 'natural', pose: 'lakeshore' },
  { id: 'poster', look: 'naturalist', shader: 'poster', t: 0.66, moon: 'natural', pose: 'lakeshore' },
  { id: 'twoforks', look: 'twoforks', shader: 'original', t: 0.72, moon: 'cinematic', pose: 'lakeshore' },
  // night with the moon low over the lake: the time is searched for (moon 21–37° up, clear of the ridges), the view turned to it
  { id: 'moon-path', look: 'naturalist', shader: 'original', t: 0.95, moon: 'natural', pose: 'moonpath' },
].filter((s) => !only || only.includes(s.id))

const { launchHeadlessChrome } = await import(join(ws, '_OS/lib/headless-chrome/index.mjs'))
const require = createRequire(join(ws, 'copilot-chief-of-staff/product-film/standalone-video-GPT6Astra/package.json'))
const { chromium } = require('playwright')
const args = ['--window-size=1440,900', '--use-angle=metal', '--enable-gpu', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--hide-scrollbars']
if (uncapped) args.push('--disable-gpu-vsync', '--disable-frame-rate-limit')
const chrome = await launchHeadlessChrome({ args, maxLifetimeMs: 25 * 60 * 1000 })
console.log('chrome pid', chrome.pid ?? chrome.process?.pid ?? '?')
const browser = await chromium.connectOverCDP(chrome.browserWsUrl)
const results = []
try {
  const ctx = browser.contexts()[0] ?? await browser.newContext()
  const page = await ctx.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  const errors = []
  attachErrorLog(page, errors)
  await page.goto(`${BASE}?look=naturalist&quality=${tier}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__twlt?.ready(), null, { timeout: 180000 })
  await page.addStyleTag({ content: 'body *:not(canvas){visibility:hidden!important} canvas{visibility:visible!important}' })
  await page.evaluate((q) => { window.__twlt.setQuality(q); window.__twlt.setPaused(true) }, tier)
  if (extra) console.log('eval →', JSON.stringify(await page.evaluate(extra)))
  await page.waitForTimeout(4000)
  for (const s of SHOTS) {
    await page.evaluate(async (s) => {
      const T = window.__twlt, E = T.engine
      T.setLook(s.look, true)
      T.setShader(s.shader)
      T.setMoon(s.moon)
      T.setTime(s.t)
      T.freeze(20)
      const V = (x, y, z) => E.cam.camera.position.clone().set(x, y, z)
      const h = (x, z) => T.heightAt(x, z)
      if (s.pose === 'lakeshore') { T.camera.setMode('director'); T.camera.goToView('lakeshore', true); return }
      if (s.pose === 'moonpath') {
        T.camera.setMode('director'); T.camera.goToView('lakeshore', true)
        const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
        let best = null
        for (let t = 0.8; t < 1.3; t += 0.01) {
          T.setTime(t % 1); await frame()
          const m = E.moon, sy = E.sun?.y ?? -1
          if (m.y > 0.4 && m.y < 0.6 && sy < -0.2) { best = t % 1; break }
        }
        if (best == null) return
        T.setTime(best); await frame()
        // stand at the shore across the lake from the moon, so its path runs toward the camera
        const m = E.moon, L = Math.hypot(m.x, m.z) || 1, ux = m.x / L, uz = m.z / L
        let r = 0
        for (; r < 900; r += 2) if (h(-ux * r, 40 - uz * r) > 0.4) break
        const ex = -ux * (r - 12), ez = 40 - uz * (r - 12)
        E.cam.navTo('fly', V(ex, 2.2, ez), V(ex + ux * 400, 40, ez + uz * 400), { instant: true })
        return
      }
      // the shore due east of the lake's middle: first land above 0.4 m marching out from the origin
      let sx = 0
      for (let x = 0; x < 900; x += 2) if (h(x, 40) > 0.4) { sx = x; break }
      if (s.pose === 'walk-shore') {
        const eye = V(sx + 3, h(sx + 3, 40) + 1.7, 40)
        E.cam.navTo('walk', eye, V(sx - 200, -6, 10), { instant: true })
      } else if (s.pose === 'grazing') {
        const eye = V(sx - 60, 0.6, 40)
        E.cam.navTo('fly', eye, V(sx - 400, 0.2, 120), { instant: true })
      } else if (s.pose === 'fly-overhead') {
        const eye = V(sx - 40, 95, 140)
        E.cam.navTo('fly', eye, V(sx - 120, 0, 0), { instant: true })
      }
    }, s)
    await page.waitForTimeout(2600)
    const info0 = await page.evaluate(() => { const i = window.__twlt.info(); const E = window.__twlt.engine; return { sunY: E.sun?.y, eye: E.cam.camera.position.toArray().map((v) => +v.toFixed(1)), internal: i.internal, tier: i.tier } })
    let file = null
    if (!noShots) {
      const png = await page.screenshot({ type: 'png' })
      file = writeWebp(png, join(out, `${s.id}.webp`), { quality: 90 })
    }
    // fps over fpsMs with live time (waves moving), then re-freeze
    const fps = await page.evaluate(async (ms) => {
      const T = window.__twlt
      T.freeze(null)
      await new Promise((r) => requestAnimationFrame(r))
      const t0 = performance.now(); let n = 0
      await new Promise((res) => { const f = () => { n++; if (performance.now() - t0 < ms) requestAnimationFrame(f); else res() }; requestAnimationFrame(f) })
      const fps = n / ((performance.now() - t0) / 1000)
      T.freeze(20)
      return Math.round(fps * 10) / 10
    }, fpsMs)
    // GPU time (EXT_disjoint_timer_query_webgl2; queries cannot nest, so even frames time the whole
    // tick and odd frames time the lake's own passes: the mirror lighting and the composite)
    const gpu = await page.evaluate(async (ms) => {
      const T = window.__twlt, E = T.engine
      const gl = E.renderer.getContext(), X = gl.getExtension('EXT_disjoint_timer_query_webgl2')
      if (!X) return null
      const pending = [], out = { tick: [], comp: [], mirror: [] }
      let parity = 0
      const timed = (key, fn) => function (...a) {
        const q = gl.createQuery(); gl.beginQuery(X.TIME_ELAPSED_EXT, q)
        try { return fn.apply(this, a) } finally { gl.endQuery(X.TIME_ELAPSED_EXT); pending.push([key, q]) }
      }
      const W = E.water ?? { renderMirror() {} }
      const oTick = E.tick, oComp = E.composite.render, oMir = W.renderMirror
      const tTick = timed('tick', oTick), tComp = timed('comp', oComp), tMir = timed('mirror', oMir)
      E.tick = function () { parity ^= 1; if (parity) return tTick.call(this); return oTick.call(this) }
      E.composite.render = function (...a) { return parity ? oComp.apply(this, a) : tComp.apply(this, a) }
      if (E.water) E.water.renderMirror = function (...a) { return parity ? oMir.apply(this, a) : tMir.apply(this, a) }
      T.freeze(null)
      const t0 = performance.now()
      while (performance.now() - t0 < ms) {
        await new Promise((r) => requestAnimationFrame(r))
        for (let i = pending.length - 1; i >= 0; i--) {
          const [k, q] = pending[i]
          if (gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
            if (!gl.getParameter(X.GPU_DISJOINT_EXT)) out[k].push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6)
            gl.deleteQuery(q); pending.splice(i, 1)
          }
        }
      }
      E.tick = oTick; E.composite.render = oComp; if (E.water) E.water.renderMirror = oMir
      T.freeze(20)
      // the 10th percentile: the GPU is shared (other renders interleave), so the low end is the pass's own cost
      const med = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); return Math.round(b[Math.floor(b.length * 0.1)] * 100) / 100 }
      return { tick: med(out.tick), comp: med(out.comp), mirror: med(out.mirror), n: out.tick.length }
    }, fpsMs)
    const r = { id: s.id, fps, gpu, ...info0, file: file && file.replace(site + '/', '') }
    results.push(r)
    console.log(JSON.stringify(r))
    if (seq && ['walk-shore', 'grazing', 'lake-sunset'].includes(s.id)) {
      const dir = join(out, `seq-${s.id}`)
      mkdirSync(dir, { recursive: true })
      for (let i = 0; i < seq; i++) {
        await page.evaluate((t) => window.__twlt.freeze(t), 20 + i / 15)
        await page.waitForTimeout(120)
        const png = await page.screenshot({ type: 'png' })
        writeWebp(png, join(dir, `f${String(i).padStart(3, '0')}.webp`), { quality: 84, width: 960 })
      }
    }
  }
  if (errors.length) console.log('ERRORS', errors.slice(0, 10))
} finally {
  await browser.close().catch(() => {})
  await chrome.close()
}
console.log('SUMMARY', JSON.stringify(results.map((r) => [r.id, r.fps, r.gpu && r.gpu.tick, r.gpu && r.gpu.comp, r.gpu && r.gpu.mirror])))
