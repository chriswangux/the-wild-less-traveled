#!/usr/bin/env node
// Before-shots of the ORIGINAL landing (pre-rebuild), for the review page's before/after.
//   node tools/before.mjs  → _design-reviews/before/*.webp
// Drives the old UI by keyboard: 1–6 are its time presets, V toggles 2D.
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { launch, BASE, site, writeWebp, attachErrorLog } from './lib.mjs'

const out = join(site, '_design-reviews/before')
mkdirSync(out, { recursive: true })
const app = await launch({ lifetimeMs: 6 * 60 * 1000 })
try {
  const ctx = await app.browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const errors = []
  attachErrorLog(page, errors)
  await page.goto(BASE, { waitUntil: 'load' })
  await page.waitForTimeout(3500)
  const shots = [['midday', '4'], ['sunset', '5'], ['dusk', '6'], ['night', '1'], ['dawn', '2'], ['morning', '3']]
  for (const [name, key] of shots) {
    await page.keyboard.press(key)
    await page.waitForTimeout(1200)
    const png = await page.screenshot({ type: 'png' })
    console.log(writeWebp(png, join(out, `before-${name}.webp`), { width: 1440 }))
  }
  await page.keyboard.press('4')
  await page.keyboard.press('v')
  await page.waitForTimeout(1200)
  console.log(writeWebp(await page.screenshot({ type: 'png' }), join(out, 'before-2d-midday.webp'), { width: 1440 }))
  const fps = await page.evaluate(() => new Promise((res) => {
    let n = 0; const s = performance.now()
    const f = () => { n++; if (performance.now() - s < 3000) requestAnimationFrame(f); else res(Math.round(n / ((performance.now() - s) / 1000))) }
    requestAnimationFrame(f)
  }))
  console.log('before fps (2d view):', fps, 'errors:', errors)
  await page.keyboard.press('v')
  await page.waitForTimeout(800)
  const fps3 = await page.evaluate(() => new Promise((res) => {
    let n = 0; const s = performance.now()
    const f = () => { n++; if (performance.now() - s < 3000) requestAnimationFrame(f); else res(Math.round(n / ((performance.now() - s) / 1000))) }
    requestAnimationFrame(f)
  }))
  console.log('before fps (3d):', fps3)
} finally {
  await app.close()
}
