// Close-ups for the review page: terrain, trees, water and sky, each look framed the same way.
// Overrides the cinematic camera's authored pose for the duration of the page; never shipped.
//   node tools/closeups.mjs [--looks naturalist,pyrograph] [--out _design-reviews/closeups]
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, opt, attachErrorLog, writeWebp, site, BASE } from './lib.mjs'

const looks = String(opt('looks', 'naturalist,firewatch,pyrograph,sumi,benday,fieldguide,topo')).split(',')
const out = join(site, String(opt('out', '_design-reviews/closeups')))
mkdirSync(out, { recursive: true })

// [subject, eye (x, metres above ground, z), target (x, y, z), time of day]
const SHOTS = [
  ['terrain', [120, 60, -640], [190, 760, -1300], 0.36],
  ['trees', [-60, 7, 300], [40, 0, 120], 0.69],
  ['water', [30, 4, 228], [150, 260, -900], 0.735],
  ['sky', [60, 40, 1250], [150, 1900, -1300], 0.745],
]

const { browser, close } = await launch({ lifetimeMs: 15 * 60 * 1000 })
try {
  const ctx = browser.contexts()[0] ?? await browser.newContext()
  const page = await ctx.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  const errors = []
  attachErrorLog(page, errors)
  await page.goto(`${BASE}?look=naturalist`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__twlt?.ready(), null, { timeout: 120000 })
  await page.addStyleTag({ content: 'body *:not(canvas){visibility:hidden!important} canvas{visibility:visible!important}' })
  for (const look of looks) {
    await page.evaluate((l) => window.__twlt.setLook(l, true), look)
    for (const [name, eye, target, t] of SHOTS) {
      await page.evaluate(([eye, target, t]) => {
        const cam = window.__twlt.engine.cam
        cam.pose = function () {
          const g = Math.max(this.heightAt(eye[0], eye[2]), 0)
          const tg = target[1] === 0 ? Math.max(this.heightAt(target[0], target[2]), 0) + 2 : target[1]
          this.camera.position.set(eye[0], g + eye[1], eye[2])
          this.look.set(target[0], tg, target[2])
        }
        window.__twlt.setTime(t)
        window.__twlt.freeze(12)
      }, [eye, target, t])
      await page.waitForTimeout(1600)
      const png = await page.screenshot({ type: 'png' })
      const f = writeWebp(png, join(out, `${look}-${name}.webp`), { width: 1200, quality: 84 })
      console.log(look, name, '→', f.replace(site + '/', ''))
    }
  }
  if (errors.length) console.log('ERRORS:\n' + [...new Set(errors)].join('\n'))
} finally {
  await close()
}
