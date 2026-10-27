// Walk ⇄ fly hint stills for the review page (→ .scratch/hints/).
// "X Land" flying low and "Hold Space Fly" once landed, in two looks × light / dark, plus a held Space
// caught mid-way (the keycap filling) and a close-up of each chip.
// Usage: BASE=http://127.0.0.1:5299/ node tools/hint-shots.mjs [--looks naturalist,sumi]
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, BASE, opt, site, writeWebp } from './lib.mjs'

const looks = opt('looks', 'naturalist,sumi').split(',')
const out = join(site, '.scratch/hints')
mkdirSync(out, { recursive: true })
const errs = []
const hs = (page) => page.evaluate(() => window.__twlt.camera.hints())
const until = (page, fn, ms) => page.waitForFunction(fn, null, { timeout: ms }).then(() => true, () => false)
const settled = (page, m) => page.waitForFunction((m) => { const s = window.__twlt.camera.state(); return s.mode === m && !s.nav?.transitioning }, m, { timeout: 15000 }).catch(() => {})
// the chip's box, padded, for a close-up
const chipClip = (page, sel) => page.evaluate((sel) => {
  const r = document.querySelector(sel).getBoundingClientRect(), p = 28
  return { x: Math.max(0, r.left - p * 3), y: r.top - p, width: r.width + p * 6, height: r.height + p * 2 }
}, sel)

const b = await launch({ lifetimeMs: 15 * 60 * 1000 })
try {
  for (const theme of ['light', 'dark']) {
    const ctx = await b.browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
    await ctx.addInitScript((t) => { try { localStorage.setItem('twlt-theme', t); localStorage.removeItem('twlt-camera-mode'); localStorage.removeItem('twlt-hints') } catch {} }, theme)
    const page = await ctx.newPage()
    page.on('console', (m) => { if (m.type() === 'error' && !/twoforks/.test(m.text())) errs.push(m.text()) })
    page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`))
    await page.goto(BASE, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__twlt?.ready?.() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 90000 })
    // a meadow stretch of the Forest Walk, looking on along it
    const pose = await page.evaluate(() => {
      const t = window.__twlt.trails().find((t) => t.name === 'Forest Walk')
      const i = Math.floor(t.points.length * 0.42), a = t.points[i]
      return { x: a[0], z: a[2] }
    })
    for (const look of looks) {
      await page.evaluate((l) => window.__twlt.setLook(l, true), look)
      await page.evaluate(() => { window.__twlt.setTime(0.36); window.__twlt.setPaused(true); window.__twlt.camera.resetHints() })
      // landed: the walk hint once the landing settles
      await page.evaluate((p) => { window.__twlt.camera.setMode('free'); window.__twlt.camera.walkTo(p.x, p.z) }, pose)
      await page.waitForTimeout(200)
      await settled(page, 'walk')
      await until(page, () => window.__twlt.camera.hints().launch.opacity > 0.98, 6000)
      await page.waitForTimeout(400)
      writeWebp(await page.screenshot(), join(out, `walk-hint-${look}-${theme}.webp`), { width: 1440 })
      writeWebp(await page.screenshot({ clip: await chipClip(page, '.nav-hint--launch') }), join(out, `chip-launch-${look}-${theme}.webp`), { quality: 92 })
      console.log('walk hint', look, theme, JSON.stringify((await hs(page)).launch))
      // a held Space part way (once per theme, in the first look)
      if (look === looks[0]) {
        await page.keyboard.down('Space')
        await page.waitForTimeout(170)
        const clip = await chipClip(page, '.nav-hint--launch')
        const shot = await page.screenshot({ clip })
        const h = await hs(page)
        await page.keyboard.up('Space')
        writeWebp(shot, join(out, `chip-hold-mid-${theme}.webp`), { quality: 92 })
        console.log('mid hold', theme, JSON.stringify(h.launch), await page.evaluate(() => window.__twlt.camera.mode()))
        await page.waitForTimeout(600)
      }
      // flying low: lift off, sink until the ground comes up, then hover
      await page.evaluate(() => window.__twlt.camera.setMode('fly'))
      await settled(page, 'fly')
      await page.keyboard.down('q')
      await until(page, () => window.__twlt.camera.hints().land.visible, 12000)
      await page.keyboard.up('q')
      await page.waitForTimeout(1200)
      writeWebp(await page.screenshot(), join(out, `land-hint-${look}-${theme}.webp`), { width: 1440 })
      writeWebp(await page.screenshot({ clip: await chipClip(page, '.nav-hint--land') }), join(out, `chip-land-${look}-${theme}.webp`), { quality: 92 })
      console.log('land hint', look, theme, JSON.stringify((await hs(page)).land))
    }
    await ctx.close()
  }
} finally { await b.close() }
console.log(errs.length ? `console errors: ${errs.slice(0, 3).join(' | ')}` : 'no console errors')
