// One poster per look, rendered from the live page: the picker's thumbnails and the boot veil /
// no-WebGL fallback behind the title. Lighting is authored by look and time, never by the chrome
// theme, so a look has one poster rather than one per theme.
//   node tools/posters.mjs [--looks naturalist,sumi] [--width 960]
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, opt, attachErrorLog, writeWebp, site, BASE } from './lib.mjs'

// each look at the hour it reads best
const HOURS = { naturalist: 0.735, firewatch: 0.3, pyrograph: 0.5, sumi: 0.5, benday: 0.5, fieldguide: 0.42, topo: 0.02, twoforks: 0.735 }
// a look whose poster needs a set framing (the boot camera has moved since the first posters)
const FRAMES = { twoforks: 'valley' }
const only = opt('looks', '')
const width = Number(opt('width', 960))
const out = join(site, 'public/looks')
mkdirSync(out, { recursive: true })

const { browser, close } = await launch({ lifetimeMs: 10 * 60 * 1000 })
let failed = false
try {
  const ctx = browser.contexts()[0] ?? await browser.newContext()
  const page = await ctx.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  const errors = []
  attachErrorLog(page, errors)
  await page.goto(`${BASE}?look=naturalist`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__twlt?.ready(), null, { timeout: 120000 })
  await page.addStyleTag({ content: 'body *:not(canvas){visibility:hidden!important} canvas{visibility:visible!important}' })
  const looks = only ? String(only).split(',') : await page.evaluate(() => window.__twlt.looks().map((l) => l.id))
  for (const id of looks) {
    const t = HOURS[id] ?? 0.5
    await page.evaluate(([id, t, v]) => { if (v) window.__twlt.camera.goToView(v, true); window.__twlt.setLook(id, true); window.__twlt.setTime(t); window.__twlt.freeze(12) }, [id, t, FRAMES[id] ?? null])
    await page.waitForTimeout(FRAMES[id] ? 3500 : 1800)
    const png = await page.screenshot({ type: 'png' })
    const f = writeWebp(png, join(out, `${id}.webp`), { width, quality: 80 })
    console.log(id, `t=${t}`, '→', f.replace(site + '/', ''))
  }
  if (errors.length) { failed = true; console.log('ERRORS:\n' + [...new Set(errors)].join('\n')) }
} finally {
  await close()
}
process.exit(failed ? 1 : 0)
