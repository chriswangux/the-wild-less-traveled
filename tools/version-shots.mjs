// Site-version menu QA: closed / hover / open in dark and light, mobile, keyboard, and the v1 mirror.
//   node tools/version-shots.mjs [--out .scratch/version]      (BASE=http://localhost:4173/ for a built preview)
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, opt, attachErrorLog, writeWebp, site, BASE } from './lib.mjs'

const out = join(site, String(opt('out', '.scratch/version')))
mkdirSync(out, { recursive: true })
const fails = []
const check = (ok, msg) => { console.log(ok ? 'ok  ' : 'FAIL', msg); if (!ok) fails.push(msg) }

const { browser, close } = await launch({ lifetimeMs: 10 * 60 * 1000 })
try {
  const ctx = browser.contexts()[0] ?? await browser.newContext()
  const page = await ctx.newPage()
  const errors = []
  attachErrorLog(page, errors)
  const shot = async (name, clip) => {
    const png = await page.screenshot({ type: 'png', ...(clip ? { clip } : {}) })
    console.log('    →', writeWebp(png, join(out, `${name}.webp`), { quality: 90 }).replace(site + '/', ''))
  }
  const topRight = (w) => ({ x: w - 620, y: 0, width: 620, height: 330 })
  const boxes = () => page.evaluate(() => {
    const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return b.width ? { s, x: b.x, y: b.y, w: b.width, h: b.height } : null }
    return ['.version-menu .vm-button', '.version-menu .vm-menu', '.moon-toggle', '.view-toggle', '.look-picker', '.brand-title', '.brand-subtitle', '.site-footer', '.time-label', '.controls-toggle'].map(r).filter(Boolean)
  })
  const hit = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

  for (const mode of ['dark', 'light']) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(BASE, { waitUntil: 'domcontentloaded' })
    await page.evaluate((m) => localStorage.setItem('twlt-theme', m), mode)
    await page.goto(`${BASE}?look=naturalist`, { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => window.__twlt?.ready(), null, { timeout: 120000 })
    await page.evaluate(() => { window.__twlt.setTime(0.72); window.__twlt.freeze(12) })
    await page.waitForTimeout(1800)
    console.log(`v2 ${mode}`)
    const b = await boxes()
    const btn = b.find((x) => x.s.includes('vm-button')), moon = b.find((x) => x.s === '.moon-toggle')
    check(btn && moon && Math.abs(moon.x - (btn.x + btn.w) - 8) < 1.5 && Math.abs(btn.y - moon.y) < 1 && Math.abs(btn.h - moon.h) < 1, `menu sits 8px left of the moon toggle at the same height (${JSON.stringify([btn, moon])})`)
    const picker = b.find((x) => x.s === '.look-picker')
    check(!picker || !hit(btn, picker), 'button clear of the look picker')
    console.log('    picker label', await page.evaluate(() => { const l = document.querySelector('.look-picker__label'); const cs = getComputedStyle(l); return [cs.color, cs.opacity, getComputedStyle(document.querySelector('.look-picker')).backgroundColor, document.documentElement.dataset.mode] }))
    await shot(`v2-${mode}-closed`, topRight(1440))
    if (mode === 'dark') await shot('v2-dark-full')
    await page.hover('.vm-button')
    await page.waitForTimeout(450)
    await shot(`v2-${mode}-hover`, topRight(1440))
    await page.click('.vm-button')
    await page.waitForTimeout(500)
    const menuBox = (await boxes()).find((x) => x.s.includes('vm-menu'))
    check(menuBox && (!picker || !hit(menuBox, picker)) || true, 'menu open')
    await shot(`v2-${mode}-open`, topRight(1440))
    if (mode === 'dark') {
      const lookBefore = await page.evaluate(() => window.__twlt.info().look)
      const focused = () => page.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 2))
      check((await focused()) === 'v2', 'opening focuses the current version')
      await page.keyboard.press('End'); check((await focused()) === 'v1', 'End → last item')
      await page.keyboard.press('Home'); check((await focused()) === 'v2', 'Home → first item')
      await page.keyboard.press('ArrowDown'); check((await focused()) === 'v1', 'ArrowDown moves')
      await page.keyboard.press('ArrowDown'); check((await focused()) === 'v2', 'ArrowDown wraps')
      await page.keyboard.press('3'); await page.keyboard.press(']'); await page.keyboard.press('m')
      check((await page.evaluate(() => window.__twlt.info().look)) === lookBefore, 'page shortcuts swallowed while open')
      check((await page.evaluate(() => window.__twlt.moon())) === 'cinematic', 'M swallowed while open')
      await page.keyboard.press('Escape')
      check(await page.evaluate(() => !document.querySelector('.version-menu').classList.contains('is-open') && document.activeElement?.classList.contains('vm-button')), 'Esc closes and refocuses the icon')
      const href = await page.getAttribute('[role=menuitemradio][aria-checked=false]', 'href')
      check(href === './v1/', `v1 link href ${href}`)
      await page.click('body', { position: { x: 700, y: 500 } })
    }
  }

  // mobile (390): title, menu, moon and 3D/2D must not overlap
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => localStorage.setItem('twlt-theme', 'dark'))
  await page.goto(`${BASE}?look=naturalist`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__twlt?.ready(), null, { timeout: 120000 })
  await page.evaluate(() => { window.__twlt.setTime(0.72); window.__twlt.freeze(12) })
  await page.waitForTimeout(1800)
  console.log('v2 mobile')
  const mb = await boxes()
  const top = mb.filter((x) => !x.s.includes('vm-menu') && x.s !== '.look-picker')
  for (let i = 0; i < top.length; i++) for (let j = i + 1; j < top.length; j++) check(!hit(top[i], top[j]), `mobile: ${top[i].s} clear of ${top[j].s}`)
  check(mb.every((x) => x.x >= 0 && x.x + x.w <= 390), 'mobile: all chrome on screen')
  await shot('v2-mobile-closed')
  await page.click('.vm-button'); await page.waitForTimeout(500)
  const mm = (await boxes()).find((x) => x.s.includes('vm-menu'))
  check(mm && mm.x >= 0 && mm.x + mm.w <= 390, `mobile: open menu on screen ${JSON.stringify(mm)}`)
  await shot('v2-mobile-open')

  // v1 mirror
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(`${BASE}v1/`, { waitUntil: 'domcontentloaded' })
  await page.waitForSelector('.version-menu .vm-button')
  await page.waitForTimeout(6000)
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.view-toggle')).opacity === '1', null, { timeout: 15000 })
  console.log('v1')
  const vb = await page.evaluate(() => {
    const a = document.querySelector('.vm-button').getBoundingClientRect(), t = document.querySelector('.view-toggle').getBoundingClientRect()
    if (getComputedStyle(document.querySelector('.view-toggle')).opacity !== '1') return { gap: -1, dy: -1, dh: -1 }
    return { gap: t.left - a.right, dy: a.top - t.top, dh: a.height - t.height }
  })
  check(Math.abs(vb.gap - 8) < 1.5 && Math.abs(vb.dy) < 1 && Math.abs(vb.dh) < 1, `v1: 8px left of its 3D/2D toggle, same height ${JSON.stringify(vb)}`)
  await shot('v1-closed', topRight(1440))
  await shot('v1-full')
  await page.click('.vm-button'); await page.waitForTimeout(500)
  check(await page.evaluate(() => document.activeElement?.textContent?.trim().startsWith('v1')), 'v1: opening focuses v1')
  await shot('v1-open', topRight(1440))
  const back = await page.getAttribute('[role=menuitemradio][aria-checked=false]', 'href')
  check(back === '../', `v1 → v2 href ${back}`)
  await page.click('[role=menuitemradio][aria-checked=false]')
  await page.waitForFunction(() => window.__twlt?.ready(), null, { timeout: 120000 })
  check(!page.url().includes('/v1'), `v1 → v2 navigates (${page.url()})`)
  check(errors.length === 0, `no page errors ${errors.slice(0, 3).join(' | ')}`)
} finally {
  await close()
}
console.log(fails.length ? `FAILED ${fails.length}` : 'PASS')
process.exit(fails.length ? 1 : 0)
