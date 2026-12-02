// Real-board discovery, modal/touch input, asset failure, and gallery regressions.
// node tools/fireside-check.mjs [--built] [--only world,immersive,inspector,motion,mobile,fallback,lifecycle,gallery]
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, BASE as DEV_BASE, site, opt, attachErrorLog } from './lib.mjs'

const out = join(site, '.scratch/fireside')
mkdirSync(join(out, 'tmp'), { recursive: true })
process.env.TMPDIR = join(out, 'tmp')
const preview = opt('built', false) ? await (await import('vite')).preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 0, strictPort: true } }) : null
const BASE = preview ? `http://127.0.0.1:${preview.httpServer.address().port}/` : DEV_BASE
assert.equal((await fetch(BASE)).status, 200)
const only = String(opt('only', '')).split(',').filter(Boolean)
const results = [], errors = [], metrics = []
let browser
const shot = (page, name) => page.screenshot({ path: join(out, `${name}.png`) })
const pause = (page, ms = 500) => page.waitForTimeout(ms)
const inside = (r, w, h) => r && r.x >= -1 && r.y >= -1 && r.x + r.width <= w + 1 && r.y + r.height <= h + 1
const overlap = (a, b) => a && b && a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1
const state = page => page.evaluate(() => __twlt.fireside.state())
const ready = page => page.waitForFunction(() => {
  const s = __twlt.fireside.state()
  return s.ready && s.phase === 'viewing' && !s.frame?.swapping
}, null, { timeout: 20000 })

async function fittedBoard(page) {
  const { corners, stage, ratio } = await page.evaluate(() => {
    const s = __twlt.fireside.state()
    const panel = __twlt.engine.world.fireside.pieces.find(p => p.work.slug === s.slug).work.panel
    return { corners: s.frame.current, stage: document.querySelector('.fs-stage').getBoundingClientRect().toJSON(),
      ratio: panel.w / panel.h }
  })
  const shownRatio = (corners[1][0] - corners[0][0]) / (corners[3][1] - corners[0][1])
  assert(Math.abs(shownRatio / ratio - 1) < 0.01, `resizing preserves the artwork's proportions (${shownRatio.toFixed(3)} vs ${ratio.toFixed(3)})`)
  assert(corners.every(([x, y]) => x >= stage.x && x <= stage.right && y >= stage.y && y <= stage.bottom), 'the whole fitted board stays in its viewport')
}

async function context({ mobile = false, reduced = false, width = 1440, height = 900, theme = 'light', path = '', route } = {}) {
  const ctx = await browser.browser.newContext({
    viewport: { width, height }, screen: { width, height }, deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile, hasTouch: mobile, reducedMotion: reduced ? 'reduce' : 'no-preference',
  })
  await ctx.addInitScript(theme => {
    localStorage.setItem('twlt-theme', theme)
    localStorage.setItem('twlt-camera-breath', 'false')
  }, theme)
  const page = await ctx.newPage()
  attachErrorLog(page, errors)
  if (route) await route(page)
  await page.goto(`${BASE}${path}`, { waitUntil: 'load' })
  if (!path) {
    await page.waitForFunction(() => __twlt?.ready() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 90000 })
    await page.evaluate(() => { __twlt.setPaused(true); __twlt.camera.setBreath(false); __twlt.setTime(0.72); __twlt.camera.goToView('campfire', true) })
    await page.waitForFunction(() => __twlt.fireside.pieces().every(p => p.ready), null, { timeout: 20000 })
  } else {
    await page.waitForFunction(() => window.__wood)
    await page.evaluate(() => { __wood.skipEntrance(); __wood.burnAll() })
  }
  await pause(page)
  return { ctx, page }
}

async function run(name, action) {
  if (only.length && !only.includes(name)) return
  const before = errors.length
  try {
    await action()
    assert.equal(errors.length, before, `browser errors: ${errors.slice(before).map(e => e.slice(0, 1200)).join('\n')}`)
    results.push({ name, pass: true })
    console.log(`PASS ${name}`)
  } catch (e) {
    results.push({ name, pass: false, error: e.stack })
    console.error(`FAIL ${name}: ${e.message}`)
  }
}

async function contrast(page, selector) {
  return page.locator(selector).evaluate(el => {
    const rgba = s => s.match(/[\d.]+/g).map(Number)
    const lum = c => c.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      .reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0)
    const layers = []
    for (let node = el; node; node = node.parentElement) {
      layers.unshift(rgba(getComputedStyle(node).backgroundColor))
      if (node.matches('dialog')) break
    }
    const a = lum(rgba(getComputedStyle(el).color).slice(0, 3))
    return Math.min(...[0, 255].map(level => {
      const background = layers.reduce((under, over) => {
        const alpha = over[3] ?? 1
        return under.map((v, i) => over[i] * alpha + v * (1 - alpha))
      }, [level, level, level])
      const b = lum(background)
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
    }))
  })
}

async function sceneChange(page, day, night) {
  return page.evaluate(async images => {
    const pixels = await Promise.all(images.map(async source => {
      const image = new Image()
      image.src = `data:image/png;base64,${source}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = innerWidth; canvas.height = innerHeight
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      return ctx.getImageData(0, 0, canvas.width, canvas.height).data
    }))
    let delta = 0, n = 0
    for (let y = 96; y < innerHeight - 96; y += 8) {
      for (const x of [4, 8, 12, innerWidth - 12, innerWidth - 8, innerWidth - 4]) {
        const i = (y * innerWidth + x) * 4
        for (let c = 0; c < 3; c++) { delta += Math.abs(pixels[0][i + c] - pixels[1][i + c]); n++ }
      }
    }
    return delta / (n * 255)
  }, [day.toString('base64'), night.toString('base64')])
}

try {
  browser = await launch({ lifetimeMs: 20 * 60 * 1000 })
  await run('world', async () => {
    const { ctx, page } = await context()
    try {
      const works = await page.evaluate(() => __twlt.fireside.pieces())
      assert.deepEqual(works.map(w => w.slug), ['to-wild', 'walk-in-the-woods', 'raven', 'drummer', 'bush-pilot'])
      assert(await page.locator('.fireside-invitation').isVisible())
      assert(await page.locator('.fireside-pin.is-visible').count() > 0, 'art can be selected in the world')
      assert(!overlap(await page.locator('.fireside-invitation').boundingBox(), await page.locator('.field-map-button').boundingBox()), 'map and fireside invitation do not collide')
      const placement = await page.evaluate(() => {
        const w = __twlt.engine.world
        return w.fireside.pieces.map(p => ({
          slug: p.work.slug, distance: p.center.distanceTo(w.fire),
          grounded: p.center.y - p.height / 2 - w.heightAt(p.center.x, p.center.z),
          obstacle: __twlt.camera.obstacleNear(p.center.x, p.center.z),
        }))
      })
      assert(placement.every(p => p.distance > 3 && p.distance < 7 && p.grounded >= 0.5 && p.obstacle), 'boards stand beside, not in, the fire and are camera obstacles')
      metrics.push({ placement })
      const looks = await page.evaluate(() => __twlt.looks().map(l => l.id))
      for (const look of looks) {
        await page.evaluate(look => __twlt.setLook(look, true), look)
        await pause(page, 600)
        await shot(page, `world-${look}`)
      }
      await page.evaluate(() => { __twlt.setLook('naturalist', true); __twlt.setTime(0.02) })
      await pause(page)
      await shot(page, 'world-night')
      await page.locator('.fireside-pin.is-visible').first().click()
      await ready(page)
      assert((await state(page)).open, 'a visible board opens without a hover step')
      await page.locator('[data-fs="close"]').click()
      await page.waitForFunction(() => !document.querySelector('.fireside-viewer').open)
      await page.evaluate(() => __twlt.camera.goToView('valley', true))
      await pause(page)
      assert.equal(await page.locator('.fireside-pin.is-visible').count(), 0, 'distant boards do not leave floating targets')
      assert.equal(await page.evaluate(() => __twlt.fireside.state().near), false)
    } finally { await ctx.close() }
  })

  await run('immersive', async () => {
    for (const theme of ['light', 'dark']) {
      const { ctx, page } = await context({ theme })
      try {
        await page.locator('.fireside-invitation').click()
        await ready(page)
        const eye = await page.evaluate(() => __twlt.camera.state().eye)
        for (const [width, height] of [[1440, 900], [390, 844]]) {
          await page.setViewportSize({ width, height })
          await page.evaluate(() => { __twlt.setTime(0.5); __twlt.freeze(12) })
          await pause(page)
          const day = await shot(page, `immersive-${theme}-${width}-day`)
          await page.evaluate(() => __twlt.setTime(0.02))
          await pause(page)
          const night = await shot(page, `immersive-${theme}-${width}-night`)
          const delta = await sceneChange(page, day, night)
          metrics.push({ immersive: { theme, width, sceneChange: delta } })
          assert(delta > 0.025, `the live valley remains visible through the inspector (${theme}, ${width}px, delta ${delta.toFixed(3)})`)
          assert(await page.locator('.controls-toggle, .cam-cta').evaluateAll(nodes =>
            nodes.every(el => !el.getClientRects().length || Number(getComputedStyle(el).opacity) < 0.01)),
          'inactive world controls do not float behind the artwork')
          for (const selector of ['#fireside-title', '.fs-meta', '.fs-gesture', '.fs-gallery', '.fs-sign > span', '.fs-sign small']) {
            assert(await contrast(page, selector) >= 4.5, `${theme} placard remains legible over bright and dark scenery: ${selector}`)
          }
          assert.deepEqual(await page.evaluate(() => __twlt.camera.state().eye), eye, 'inspection preserves the visitor position')
        }
      } finally { await ctx.close() }
    }
  })

  await run('inspector', async () => {
    const { ctx, page } = await context()
    try {
      await page.locator('.fireside-invitation').click()
      await ready(page)
      await pause(page)
      const camera = await page.evaluate(() => __twlt.camera.state().eye)
      await shot(page, 'inspector-light')
      for (const selector of ['#fireside-title', '.fs-meta', '.fs-gesture', '.fs-gallery']) assert(await contrast(page, selector) >= 4.5, `light contrast ${selector}`)
      const stage = await page.locator('.fs-stage').boundingBox()
      await page.mouse.move(stage.x + stage.width * 0.4, stage.y + stage.height * 0.5)
      await page.mouse.down()
      await page.mouse.move(stage.x + stage.width * 0.6, stage.y + stage.height * 0.55, { steps: 12 })
      await page.mouse.up()
      assert(Math.abs((await state(page)).yaw) > 0.2, 'drag turns the real slab')
      await page.evaluate(() => { __twlt.fireside.turn(0.8, 0.35); __twlt.fireside.zoom(4) })
      await pause(page)
      await shot(page, 'inspector-turned-detail')
      await page.keyboard.press('0')
      await page.keyboard.press('+')
      assert((await state(page)).zoom > 1)
      await page.keyboard.press('0')
      assert.equal((await state(page)).zoom, 1)
      await page.locator('[data-fs="in"]').click()
      assert((await state(page)).zoom > 1)
      await page.locator('[data-fs="fit"]').click()
      await page.locator('[data-fs="mode"]').click()
      assert.equal((await state(page)).mode, 'photo')
      await page.locator('.fs-photo').evaluate(e => e.decode())
      assert(await page.locator('.fs-photo').evaluate(e => e.complete && e.naturalWidth > 0))
      await page.locator('[data-fs="mode"]').click()
      for (const key of ['u', '1', 'Space', 'x', 'w']) await page.keyboard.press(key)
      assert.equal(await page.evaluate(() => __twlt.map.state().open), false, 'map shortcut cannot steal the art dialog')
      assert.deepEqual(await page.evaluate(() => __twlt.camera.state().eye), camera, 'reading or manipulating a piece never moves the visitor')
      for (let i = 0; i < 12; i++) {
        await page.keyboard.press('Tab')
        assert(await page.evaluate(() => document.querySelector('.fireside-viewer').contains(document.activeElement)), 'keyboard focus stays inside the inspector')
      }
      for (let i = 0; i < 5; i++) {
        const piece = (await page.evaluate(() => __twlt.fireside.pieces()))[i]
        await page.evaluate(slug => __twlt.fireside.open(slug), piece.slug)
        await ready(page)
        assert.equal(await page.locator('#fireside-title').innerText(), piece.title)
        assert.equal(await page.locator('.fs-meta').innerText(), `${piece.medium} / ${piece.dimensions}`)
        assert.equal(await page.locator('.fs-gallery').getAttribute('href'), piece.link)
        await pause(page, 250)
        await shot(page, `inspector-${piece.slug}`)
      }
      await page.evaluate(() => { __twlt.fireside.open('raven'); __twlt.fireside.close(); __twlt.fireside.open('to-wild'); __twlt.fireside.next() })
      await ready(page)
      await pause(page)
      assert.equal((await state(page)).slug, 'walk-in-the-woods', 'rapid switch/reversal keeps the latest piece')
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('.fireside-viewer').open)
      assert.equal(await page.evaluate(() => document.activeElement?.className), 'fireside-invitation', 'closing returns focus to the invitation')
      for (let i = 0; i < 3; i++) {
        await page.locator('.fireside-invitation').click()
        await ready(page)
        await page.keyboard.press('Escape')
        await page.waitForFunction(() => !document.querySelector('.fireside-viewer').open)
      }
      assert.equal(await page.locator('.fireside-viewer canvas').count(), 1, 'reopening replaces the disposed canvas instead of leaking contexts')
      await page.evaluate(() => __twlt.map.travel('campfire', 'guided'))
      await page.waitForFunction(() => __twlt.map.state().journey?.status === 'arrived', null, { timeout: 20000 })
      await page.locator('.fireside-invitation').click()
      await ready(page)
      const walkingEye = await page.evaluate(() => __twlt.camera.state().eye)
      await page.keyboard.down('w')
      await page.locator('[data-fs="close"]').click()
      await page.waitForFunction(() => !document.querySelector('.fireside-viewer').open)
      await pause(page)
      assert.deepEqual(await page.evaluate(() => __twlt.camera.state().eye), walkingEye, 'a movement key pressed while inspecting never leaks into Walk')
      await page.keyboard.up('w')
      await page.keyboard.down('w')
      await pause(page, 400)
      await page.keyboard.up('w')
      assert.notDeepEqual(await page.evaluate(() => __twlt.camera.state().eye), walkingEye, 'movement works again after putting the artwork back')
    } finally { await ctx.close() }
  })

  await run('motion', async () => {
    const { ctx, page } = await context({ route: page => page.route('**/panel/*-1024.webp', async route => {
      await new Promise(resolve => setTimeout(resolve, 1200))
      await route.continue().catch(() => {})
    }) })
    try {
      await page.evaluate(() => __twlt.fireside.setParams({ lift: 1400, return: 900 }))
      const pin = page.locator('.fireside-pin.is-visible').first()
      await pin.click()
      await page.waitForFunction(() => __twlt.fireside.state().frame?.first)
      const first = await state(page)
      assert(first.frame.preview && !first.ready, 'the pickup starts from the loaded scene texture, without waiting for detail assets')
      assert(first.frame.source, 'the flight has the actual board as its source')
      const error = Math.max(...first.frame.first.map((p, i) => Math.hypot(p[0] - first.frame.source[i][0], p[1] - first.frame.source[i][1])))
      assert(error < 1, `pickup begins on the real board, not the modal centre (${error.toFixed(3)}px)`)
      metrics.push({ pickupAlignmentPx: error })
      await shot(page, 'motion-pickup-start')
      await page.waitForFunction(() => __twlt.fireside.state().progress > 0.3)
      await shot(page, 'motion-pickup-middle')
      assert.equal(await page.evaluate(() => {
        const slug = __twlt.fireside.state().slug
        return __twlt.engine.world.fireside.pieces.find(p => p.work.slug === slug).mesh.visible
      }), false, 'there is only one copy while the piece is in your hands')
      const reverse = await page.evaluate(() => {
        const before = __twlt.fireside.state().progress
        __twlt.fireside.close()
        return { before, after: __twlt.fireside.state().progress }
      })
      assert(Math.abs(reverse.before - reverse.after) < 0.1, 'putting it back reverses from the current pose')
      await pause(page, 100)
      const reopen = await page.evaluate(() => {
        const s = __twlt.fireside.state()
        __twlt.fireside.open(s.slug)
        return { before: s.progress, after: __twlt.fireside.state().progress }
      })
      assert(Math.abs(reopen.before - reopen.after) < 0.1, 'picking it up again does not restart at the stand')
      await ready(page)
      await shot(page, 'motion-settled')
      await page.evaluate(() => { __twlt.fireside.turn(0.65, 0.2); __twlt.fireside.zoom(4) })
      await pause(page)
      const stage = await page.locator('.fs-stage').boundingBox()
      await page.mouse.move(stage.x + stage.width * 0.3, stage.y + stage.height * 0.5)
      await page.mouse.down()
      await page.mouse.move(stage.x + stage.width * 0.7, stage.y + stage.height * 0.6, { steps: 8 })
      await page.mouse.up()
      await page.locator('[data-fs="close"]').click()
      await page.waitForFunction(() => __twlt.fireside.state().progress < 0.75)
      assert((await state(page)).frame.current.every(([x, y]) => x >= 0 && x <= 1440 && y >= 0 && y <= 900), 'a panned close-up refits before flying back into the scene')
      await shot(page, 'motion-return')
      await page.waitForFunction(() => !document.querySelector('.fireside-viewer').open)
      assert(await page.evaluate(() => __twlt.engine.world.fireside.pieces.every(p => p.mesh.visible && p.shadow.visible)), 'putting the piece back restores the world and shadow')
      await page.evaluate(() => __twlt.fireside.open('raven'))
      await page.waitForFunction(() => __twlt.fireside.state().progress > 0.1)
      await page.setViewportSize({ width: 390, height: 844 })
      await ready(page)
      await fittedBoard(page)
      await shot(page, 'motion-resized')
      await page.evaluate(() => { __twlt.fireside.close(); __twlt.fireside.open('to-wild'); __twlt.fireside.close() })
      await page.waitForFunction(() => !document.querySelector('.fireside-viewer').open)
      assert(await page.evaluate(() => __twlt.engine.world.fireside.pieces.every(p => p.mesh.visible)))
    } finally { await ctx.close() }
  })

  await run('mobile', async () => {
    for (const theme of ['light', 'dark']) {
      const { ctx, page } = await context({ mobile: true, width: 390, height: 844, theme })
      try {
        await shot(page, `mobile-world-${theme}`)
        await page.locator('.fireside-invitation').tap()
        await ready(page)
        await pause(page)
        const camera = await page.evaluate(() => __twlt.camera.state().eye)
        for (const [width, height] of [[390, 844], [320, 568], [568, 320], [844, 390], [1024, 768]]) {
          await page.setViewportSize({ width, height })
          await pause(page, 250)
          assert(inside(await page.locator('.fireside-viewer').boundingBox(), width, height), `dialog fits ${width}x${height}`)
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1))
          for (const selector of ['[data-fs="close"]', '[data-fs="mode"]', '[data-fs="in"]', '[data-fs="prev"]', '[data-fs="next"]']) {
            const r = await page.locator(selector).boundingBox()
            assert(inside(r, width, height), `${selector} is visible at ${width}x${height}`)
            assert(r.width >= 44 && r.height >= 44, `${selector} keeps its touch target`)
          }
          assert(await page.locator('.fs-stage').evaluate(e => e.clientHeight >= 120 && e.clientWidth >= 120), 'the actual art keeps meaningful space')
          await fittedBoard(page)
          await shot(page, `mobile-${theme}-${width}`)
        }
        await page.setViewportSize({ width: 390, height: 844 })
        await pause(page)
        const r = await page.locator('.fs-stage').boundingBox(), x = r.x + r.width / 2, y = r.y + r.height / 2
        const cdp = await ctx.newCDPSession(page)
        const points = offset => [{ x: x - offset, y, id: 1 }, { x: x + offset, y, id: 2 }]
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x - 40, y, id: 1 }] })
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 24, y: y + 10, id: 1 }] })
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        assert(Math.abs((await state(page)).yaw) > 0.2, 'one finger turns the board')
        await page.locator('[data-fs="fit"]').tap()
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points(40) })
        for (const offset of [50, 60, 75]) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: points(offset) })
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: x - 75, y, id: 1 }] })
        const before = await state(page)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 95, y: y + 20, id: 2 }] })
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        assert(before.zoom > 1.5, 'two fingers enlarge the board')
        assert((await state(page)).x > before.x, 'the remaining finger pans after a pinch')
        assert.deepEqual(await page.evaluate(() => __twlt.camera.state().eye), camera)
        await cdp.detach()
        for (const selector of ['#fireside-title', '.fs-meta', '.fs-gesture', '.fs-gallery']) assert(await contrast(page, selector) >= 4.5, `${theme} contrast ${selector}`)
        await page.locator('[data-fs="next"]').tap()
        await ready(page)
        assert.equal((await state(page)).slug, 'walk-in-the-woods')
        await page.locator('[data-fs="close"]').tap()
        await page.waitForFunction(() => !document.querySelector('.fireside-viewer').open)
        await page.locator('.mobile-dock [data-panel="map"]').tap()
        assert.equal(await page.evaluate(() => __twlt.map.state().open), true, 'map still works after inspection')
      } finally { await ctx.close() }
    }
  })

  await run('fallback', async () => {
    const { ctx, page } = await context({ route: page => page.route('**/panel/*-height-1024.webp', r => r.abort()) })
    try {
      await page.locator('.fireside-invitation').click()
      await page.waitForFunction(() => __twlt.fireside.state().mode === 'photo')
      await page.locator('.fs-photo').evaluate(e => e.decode())
      assert.match(await page.locator('.fs-status').innerText(), /could not load/)
      assert(await page.locator('.fs-photo').evaluate(e => e.naturalWidth > 0), 'failed relief still exposes the authentic photograph')
      await shot(page, 'photo-fallback')
      await page.unroute('**/panel/*-height-1024.webp')
      await page.locator('[data-fs="mode"]').click()
      await ready(page)
      assert.equal((await state(page)).mode, 'board', 'retry recovers the 3D board')
      await page.evaluate(() => document.querySelector('.fs-board-canvas').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext())
      await page.waitForFunction(() => __twlt.fireside.state().mode === 'photo')
      await page.locator('[data-fs="mode"]').click()
      await ready(page)
      assert.equal((await state(page)).mode, 'board', 'context loss can recover without losing the valley')
    } finally { await ctx.close() }
  })

  await run('lifecycle', async () => {
    const { ctx, page } = await context({ reduced: true, mobile: true, width: 390, height: 844, theme: 'dark' })
    try {
      await page.locator('.fireside-invitation').tap()
      await ready(page)
      assert.equal(await page.locator('.fireside-viewer').evaluate(e => getComputedStyle(e).transform), 'none')
      await page.evaluate(() => __twlt.fireside.setParams({ relief: 0.9, light: 1.2 }))
      assert.equal(await page.evaluate(() => __twlt.fireside.params().relief), 0.9)
      await page.evaluate(() => __twlt.map.open())
      await pause(page)
      assert.equal((await state(page)).open, false, 'map and inspector exclude one another')
      await page.evaluate(() => __twlt.fireside.open('raven'))
      await ready(page)
      await pause(page)
      assert.equal(await page.evaluate(() => __twlt.map.state().open), false)
      assert(await page.evaluate(() => document.querySelector('.fireside-viewer').contains(document.activeElement)))
      await page.evaluate(() => __twlt.setView('2d'))
      assert.equal(await page.locator('.fireside-viewer').evaluate(e => e.open), false)
      await page.evaluate(() => __twlt.setView('3d'))
      await page.evaluate(() => __twlt.fireside.open('drummer'))
      await ready(page)
      const before = await page.evaluate(() => __twlt.info())
      await page.evaluate(() => __twlt.regenerate(1338))
      assert.equal((await state(page)).open, false, 'regeneration safely releases the inspected piece')
      await page.evaluate(() => __twlt.camera.goToView('campfire', true))
      await page.waitForFunction(() => __twlt.fireside.pieces().every(p => p.ready))
      await pause(page, 1200)
      const after = await page.evaluate(() => __twlt.info())
      metrics.push({ regeneration: { before, after } })
      assert(after.geometries <= before.geometries + 2 && after.textures <= before.textures + 2, 'regeneration releases the old boards and textures')
      await page.locator('.fireside-invitation').tap()
      await ready(page)
      await shot(page, 'reduced-regenerated')
    } finally { await ctx.close() }
  })

  await run('gallery', async () => {
    const { ctx, page } = await context({ mobile: true, width: 390, height: 844, path: 'wood/' })
    try {
      await page.evaluate(() => __wood.open('raven'))
      await page.waitForFunction(() => __wood.boards().ready.includes('raven'))
      await pause(page, 1200)
      assert.equal(await page.evaluate(() => __wood.state().viewer.slug), 'raven')
      await shot(page, 'gallery-shared-board')
      await page.evaluate(() => __wood.close())
      await pause(page)
      assert.equal(await page.evaluate(() => __wood.state().viewer.open), false)
    } finally { await ctx.close() }
  })
} finally {
  await browser?.close()
  await new Promise(resolve => preview ? preview.httpServer.close(resolve) : resolve())
  writeFileSync(join(out, only.length ? `results-${only.join('-')}.json` : 'results.json'), JSON.stringify({ base: BASE, results, errors, metrics }, null, 2))
}
process.exitCode = results.some(r => !r.pass) || errors.length ? 1 : 0
