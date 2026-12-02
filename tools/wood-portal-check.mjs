// The actual gallery invitation: lazy 3D, phone scrolling/entry, theme, motion and fallbacks.
// node tools/wood-portal-check.mjs [--built] [--only desktop,mobile,motion,fallback,navigate]
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, BASE as DEV_BASE, site, opt, attachErrorLog } from './lib.mjs'

const out = join(site, '.scratch/wood-portal')
mkdirSync(join(out, 'tmp'), { recursive: true })
process.env.TMPDIR = join(out, 'tmp')
const preview = opt('built', false) ? await (await import('vite')).preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 0, strictPort: true } }) : null
const BASE = preview ? `http://127.0.0.1:${preview.httpServer.address().port}/` : DEV_BASE
const only = String(opt('only', '')).split(',').filter(Boolean)
const results = [], metrics = [], errors = []
let browser
const pause = (page, ms = 500) => page.waitForTimeout(ms)
const state = page => page.evaluate(() => __wood.portal.state())
const shot = (page, name) => page.screenshot({ path: join(out, `${name}.png`) })
const ready = page => page.waitForFunction(() => __wood.portal.state().status === 'ready', null, { timeout: 30000 })

async function context({ mobile = false, reduced = false, noWebGL = false, width = mobile ? 390 : 1440, height = mobile ? 844 : 1000 } = {}) {
  const ctx = await browser.browser.newContext({
    viewport: { width, height }, screen: { width, height }, deviceScaleFactor: mobile ? 2 : 1,
    hasTouch: mobile, isMobile: mobile, reducedMotion: reduced ? 'reduce' : 'no-preference',
  })
  await ctx.addInitScript(noWebGL => {
    localStorage.setItem('twlt-theme', 'light')
    if (noWebGL) {
      const get = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function(type, ...args) {
        return /webgl/.test(type) ? null : get.call(this, type, ...args)
      }
    }
  }, noWebGL)
  const page = await ctx.newPage(), requests = []
  attachErrorLog(page, errors)
  page.on('request', r => requests.push(r.url()))
  page.on('response', r => { if (r.url().startsWith(BASE) && r.status() >= 400) errors.push(`${r.status()} ${r.url()}`) })
  await page.goto(`${BASE}wood/`, { waitUntil: 'load' })
  await page.waitForFunction(() => window.__wood?.portal)
  await page.evaluate(() => __wood.skipEntrance())
  return { ctx, page, requests }
}
async function show(page) {
  await page.evaluate(() => document.getElementById('wild-portal').scrollIntoView({ block: 'center', behavior: 'instant' }))
  await ready(page)
  await pause(page, 850)
}
async function run(name, action) {
  if (only.length && !only.includes(name)) return
  const before = errors.length
  try {
    await action()
    assert.equal(errors.length, before, `browser errors: ${errors.slice(before).join('\n')}`)
    results.push({ name, pass: true }); console.log(`PASS ${name}`)
  } catch (e) {
    results.push({ name, pass: false, error: e.stack }); console.error(`FAIL ${name}: ${e.message}`)
  }
}
async function coverage(page) {
  return page.evaluate(async () => {
    __wood.portal.freeze(12)
    const source = document.querySelector('.wood-portal__canvas')
    const image = new Image()
    image.src = source.toDataURL()
    await image.decode()
    const c = document.createElement('canvas')
    c.width = image.width; c.height = image.height
    const ctx = c.getContext('2d')
    ctx.drawImage(image, 0, 0)
    const data = ctx.getImageData(0, 0, c.width, c.height).data
    let opaque = 0, colored = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 200) continue
      opaque++
      if (Math.max(...data.slice(i, i + 3)) - Math.min(...data.slice(i, i + 3)) > 12) colored++
    }
    return { coverage: opaque / (c.width * c.height), colored: colored / Math.max(1, opaque) }
  })
}
async function layout(page) {
  const title = await page.locator('.wood-portal__title').innerText()
  assert.equal(title.replace(/\s+/g, ' ').trim(), 'The wild is waiting.', 'responsive line breaks keep the title words separated')
  const d = await page.evaluate(() => {
    const link = document.querySelector('.wood-portal__link').getBoundingClientRect()
    const go = document.querySelector('.wood-portal__go').getBoundingClientRect()
    const stage = document.querySelector('.wood-portal__stage').getBoundingClientRect()
    return { width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
      link: link.toJSON(), go: go.toJSON(), stage: stage.toJSON() }
  })
  assert(d.scrollWidth <= d.width + 1, 'no horizontal overflow')
  assert(d.link.x >= 0 && d.link.right <= d.width + 1, 'the complete invitation fits the phone')
  assert(d.go.height >= 44 && d.go.width >= 44, 'the invitation has an explicit, comfortable tap target')
  assert(d.go.bottom <= d.stage.top || d.go.top >= d.stage.bottom || d.go.right <= d.stage.left || d.go.left >= d.stage.right, 'the invitation never overlaps the miniature')
}
async function contrast(page) {
  const ratios = await page.evaluate(() => {
    const lum = c => c.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      .reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0)
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim().slice(1)
    const background = lum([0, 2, 4].map(i => parseInt(bg.slice(i, i + 2), 16)))
    return ['description', 'go', 'note', 'eyebrow'].map(id => {
      const color = getComputedStyle(document.querySelector(`.wood-portal__${id}`)).color.match(/[\d.]+/g).slice(0, 3).map(Number)
      const foreground = lum(color)
      return { id, ratio: (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05) }
    })
  })
  assert(ratios.every(r => r.ratio >= 4.5), JSON.stringify(ratios))
  metrics.push({ theme: (await state(page)).theme, contrast: ratios })
}

try {
  browser = await launch({ lifetimeMs: 15 * 60 * 1000 })
  await run('desktop', async () => {
    const { ctx, page, requests } = await context()
    try {
      await pause(page, 500)
      assert.equal((await state(page)).status, 'idle', 'the miniature stays unloaded above the fold')
      assert(!requests.some(r => r.includes('portalScene')), 'no miniature chunk is fetched before approaching the finale')
      await show(page)
      for (const theme of ['light', 'dark']) {
        await page.evaluate(theme => { __wood.setTheme(theme); __wood.portal.freeze(null) }, theme)
        await pause(page, 1600)
        await layout(page); await contrast(page)
        const pixels = await coverage(page)
        assert(pixels.coverage > 0.15 && pixels.colored > 0.3, `real 3D draws, not a transparent or blank canvas: ${JSON.stringify(pixels)}`)
        const s = await state(page)
        assert(s.calls < 30 && s.triangles < 100000 && s.dpr <= 1.5, 'the miniature stays within its small rendering budget')
        metrics.push({ desktop: theme, ...pixels, ...s })
        await shot(page, `desktop-${theme}`)
      }
      await page.locator('.wood-portal__link').focus()
      assert.notEqual(await page.locator('.wood-portal__link').evaluate(el => getComputedStyle(el).outlineStyle), 'none')
    } finally { await ctx.close() }
  })
  await run('mobile', async () => {
    const { ctx, page } = await context({ mobile: true })
    try {
      await show(page)
      for (const [width, height] of [[390, 844], [320, 568], [844, 390]]) {
        await page.setViewportSize({ width, height })
        await page.evaluate(() => document.getElementById('wild-portal').scrollIntoView({ block: 'center', behavior: 'instant' }))
        await pause(page, 700)
        await layout(page)
        await coverage(page)
        await shot(page, `phone-${width}`)
      }
      await page.setViewportSize({ width: 390, height: 844 })
      await page.evaluate(() => {
        __wood.setTheme('dark')
        document.querySelector('.wood-portal__stage').scrollIntoView({ block: 'center', behavior: 'instant' })
      })
      await pause(page, 1700)
      await contrast(page); await shot(page, 'phone-dark')
      const cdp = await ctx.newCDPSession(page)
      const r = await page.locator('.wood-portal__stage').boundingBox(), before = await page.evaluate(() => scrollY)
      const x = r.x + r.width / 2, y = Math.min(700, r.y + r.height * 0.75)
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
      for (let i = 1; i <= 6; i++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - i * 22 }] })
        await pause(page, 32)
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await pause(page, 400)
      assert((await page.evaluate(() => scrollY)) > before + 50, 'a swipe over the miniature scrolls the gallery')
      assert(new URL(page.url()).pathname === '/wood/', 'a swipe never activates the portal')
      await page.locator('.wood-portal__go').scrollIntoViewIfNeeded()
      await Promise.all([page.waitForURL(BASE, { timeout: 20000 }), page.locator('.wood-portal__go').tap()])
      await page.waitForFunction(() => window.__twlt?.ready(), null, { timeout: 90000 })
      assert(await page.locator('#canvas').isVisible(), 'one phone tap enters the actual 3D valley')
    } finally { await ctx.close() }
  })
  await run('motion', async () => {
    const { ctx, page } = await context({ reduced: true })
    try {
      await show(page)
      let n = (await state(page)).frames
      await pause(page, 700)
      assert.equal((await state(page)).frames, n, 'reduced motion is a real still, not a hidden animation loop')
      await shot(page, 'reduced')
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await pause(page, 700)
      assert((await state(page)).frames > n + 4)
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
      await page.waitForFunction(() => !__wood.portal.state().visible)
      n = (await state(page)).frames
      await pause(page, 600)
      assert.equal((await state(page)).frames, n, 'offscreen geometry does no GPU work')
      await show(page)
      await page.evaluate(() => __wood.open('raven'))
      await pause(page, 1000)
      n = (await state(page)).frames
      await pause(page, 700)
      assert.equal((await state(page)).frames, n, 'art inspection pauses the miniature')
      await page.evaluate(() => __wood.close())
      await pause(page, 1000)
      await page.evaluate(() => { __wood.set('portalMotion', 0); __wood.set('portalDpr', 1) })
      await pause(page, 700)
      n = (await state(page)).frames
      await pause(page, 700)
      assert.equal((await state(page)).frames, n, 'the motion control can stop the live scene')
      assert.equal((await state(page)).dpr, 1)
      const capture = () => page.evaluate(() => {
        __wood.portal.freeze(18)
        return document.querySelector('.wood-portal__canvas').toDataURL()
      })
      const a = await capture()
      await pause(page, 200)
      assert.equal(await capture(), a, 'frozen captures are deterministic')
    } finally { await ctx.close() }
  })
  await run('fallback', async () => {
    const { ctx, page, requests } = await context({ noWebGL: true, mobile: true })
    try {
      await page.evaluate(() => document.getElementById('wild-portal').scrollIntoView({ block: 'center', behavior: 'instant' }))
      await pause(page)
      assert.equal((await state(page)).status, 'fallback')
      assert(!requests.some(r => r.includes('portalScene')), 'no renderer is downloaded on unsupported phones')
      assert(await page.locator('.wood-portal__sketch').isVisible())
      await layout(page); await shot(page, 'fallback')
      await page.locator('.wood-portal__link').focus()
      await Promise.all([page.waitForURL(BASE), page.keyboard.press('Enter')])
    } finally { await ctx.close() }
    const lost = await context()
    try {
      await show(lost.page)
      await lost.page.evaluate(() => document.querySelector('.wood-portal__canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
      await lost.page.waitForFunction(() => __wood.portal.state().status === 'fallback')
      await pause(lost.page, 800)
      assert.equal(await lost.page.locator('.wood-portal__canvas').count(), 0)
      await shot(lost.page, 'context-lost')
      assert(await lost.page.locator('.wood-portal__go').isVisible())
    } finally { await lost.ctx.close() }
  })
  await run('navigate', async () => {
    const { ctx, page } = await context()
    try {
      await show(page)
      await page.locator('.wood-portal__link').focus()
      await Promise.all([page.waitForURL(BASE), page.keyboard.press('Enter')])
      await page.waitForFunction(() => window.__twlt?.ready(), null, { timeout: 90000 })
      await page.goBack({ waitUntil: 'commit' })
      await page.waitForFunction(() => window.__wood?.portal)
      await show(page)
      assert.equal((await state(page)).status, 'ready', 'browser Back restores a working gallery portal')
    } finally { await ctx.close() }
  })
} finally {
  await browser?.close()
  await preview?.close()
  writeFileSync(join(out, 'results.json'), JSON.stringify({ results, metrics, errors }, null, 2))
}
if (results.some(r => !r.pass)) process.exitCode = 1
