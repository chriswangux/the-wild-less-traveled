// Trails + Walk/Fly stills for the review page (→ .scratch/trails/).
// Walking a trail in three looks × light / dark, a fly overview of the trails, and a landing caught mid-way.
// Usage: BASE=http://127.0.0.1:5299/ node tools/trail-shots.mjs [--looks naturalist,firewatch,sumi]
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, BASE, opt, site, writeWebp } from './lib.mjs'

const looks = opt('looks', 'naturalist,firewatch,sumi').split(',')
const out = join(site, '.scratch/trails')
mkdirSync(out, { recursive: true })
const errs = []

const b = await launch({ lifetimeMs: 15 * 60 * 1000 })
try {
  for (const theme of ['light', 'dark']) {
    const ctx = await b.browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
    await ctx.addInitScript((t) => { try { localStorage.setItem('twlt-theme', t); localStorage.removeItem('twlt-camera-mode') } catch {} }, theme)
    const page = await ctx.newPage()
    page.on('console', (m) => { if (m.type() === 'error' && !/twoforks/.test(m.text())) errs.push(m.text()) })
    page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`))
    await page.goto(BASE, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__twlt?.ready?.() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 90000 })
    // a trail in the forest, a little way along, looking on along it
    const pose = await page.evaluate(() => {
      const t = window.__twlt.trails().find((t) => t.name === 'Forest Walk')
      const i = Math.floor(t.points.length * 0.42), a = t.points[i], c = t.points[i + 9]
      return { x: a[0], y: a[1], z: a[2], yaw: Math.atan2(-(c[0] - a[0]), -(c[2] - a[2])) }
    })
    for (const look of looks) {
      await page.evaluate((l) => window.__twlt.setLook(l, true), look)
      await page.evaluate(() => { window.__twlt.setTime(0.36); window.__twlt.setPaused(true) })
      // land on the trail (from Free, walkTo lands rather than walks)
      await page.evaluate((p) => { window.__twlt.camera.setMode('free'); window.__twlt.camera.walkTo(p.x, p.z) }, pose)
      await page.waitForTimeout(200)
      await page.waitForFunction(() => !window.__twlt.camera.state().nav?.transitioning, null, { timeout: 15000 }).catch(() => {})
      // face along the trail and look a little down
      const yawNow = await page.evaluate(() => window.__twlt.camera.navPose().yaw)
      const dy = ((pose.yaw - yawNow + Math.PI * 3) % (Math.PI * 2)) - Math.PI
      if (Math.abs(dy) > 0.02) { await page.keyboard.down(dy > 0 ? 'ArrowLeft' : 'ArrowRight'); await page.waitForTimeout(Math.abs(dy) / 1.5 * 1000); await page.keyboard.up(dy > 0 ? 'ArrowLeft' : 'ArrowRight') }
      await page.mouse.move(720, 400); await page.mouse.down(); await page.mouse.move(720, 470, { steps: 8 }); await page.mouse.up()
      await page.waitForTimeout(1800)
      writeWebp(await page.screenshot(), join(out, `walk-${look}-${theme}.webp`), { width: 1440 })
      console.log('walk', look, theme)
    }
    if (theme === 'dark') {
      // the fly overview: high over the forest, the trails threading out from the camp
      await page.evaluate(() => window.__twlt.setLook('naturalist', true))
      await page.evaluate(() => { window.__twlt.setTime(0.4); window.__twlt.camera.setMode('free') })
      await page.goto(`${BASE}?view=${encodeURIComponent('@380.0,330.0,880.0,0.6000,-0.4200,1.0,f')}`, { waitUntil: 'load' })
      await page.waitForFunction(() => window.__twlt?.ready?.() && !document.documentElement.classList.contains('is-booting') && window.__twlt.camera.mode() === 'fly', null, { timeout: 90000 })
      await page.evaluate(() => { window.__twlt.setTime(0.4); window.__twlt.setPaused(true) })
      await page.waitForTimeout(2500)
      writeWebp(await page.screenshot(), join(out, 'fly-overview.webp'), { width: 1440 })
      console.log('fly overview')
      // and a landing caught half-way down
      await page.evaluate(() => window.__twlt.camera.setMode('walk'))
      for (let i = 0; i < 12; i++) {
        await page.waitForTimeout(110)
        const s = await page.evaluate(() => ({ ...window.__twlt.camera.state().nav, y: window.__twlt.camera.navPose().y }))
        if (s.transitioning && s.agl < 120) {
          writeWebp(await page.screenshot(), join(out, 'transition-landing-mid.webp'), { width: 1440 })
          console.log('mid-landing', JSON.stringify(s)); break
        }
      }
    }
    await ctx.close()
  }
} finally { await b.close() }
console.log(errs.length ? `console errors: ${errs.slice(0, 3).join(' | ')}` : 'no console errors')
