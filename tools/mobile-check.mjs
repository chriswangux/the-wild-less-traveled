// Touch, responsive chrome and gallery rotation regressions. Uses one cleanup-safe Chrome.
// BASE=http://127.0.0.1:5242/ node tools/mobile-check.mjs [--built] [--only map,map-hints,landing,touch,affordances,gallery,desktop]
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, BASE as DEV_BASE, site, opt, attachErrorLog } from './lib.mjs'

const out = join(site, '.scratch/mobile-check')
mkdirSync(out, { recursive: true })
// A bounded preview on an OS-assigned port, without disturbing the registered development server.
const preview = opt('built', false) ? await (await import('vite')).preview({ logLevel: 'error', preview: { host: '127.0.0.1', port: 0, strictPort: true } }) : null
const BASE = preview ? `http://127.0.0.1:${preview.httpServer.address().port}/` : DEV_BASE
if (preview) assert.equal((await fetch(BASE)).status, 200, 'built artifact is serving')
const only = String(opt('only', '')).split(',').filter(Boolean)
const results = []
const errors = []
const b = await launch({ lifetimeMs: 15 * 60 * 1000 })
const pause = (page, ms = 400) => page.waitForTimeout(ms)
const shot = (page, name) => page.screenshot({ path: join(out, `${name}.png`) })
const rect = (page, selector) => page.locator(selector).boundingBox()
const overlaps = (a, c) => a.x < c.x + c.width - 1 && a.x + a.width > c.x + 1 && a.y < c.y + c.height - 1 && a.y + a.height > c.y + 1
const inside = (r, width, height) => r && r.x >= -1 && r.y >= -1 && r.x + r.width <= width + 1 && r.y + r.height <= height + 1

async function context({ theme = 'light', mobile = true, reduced = false, width = 320, height = 568, path = '' } = {}) {
  const ctx = await b.browser.newContext({
    viewport: { width, height }, screen: { width, height }, deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile, hasTouch: mobile, reducedMotion: reduced ? 'reduce' : 'no-preference',
  })
  await ctx.addInitScript((theme) => {
    localStorage.setItem('twlt-theme', theme)
    localStorage.setItem('twlt-camera-breath', 'false')
  }, theme)
  const page = await ctx.newPage()
  attachErrorLog(page, errors)
  page.on('response', (r) => { if (r.status() >= 400 && r.url().startsWith(BASE)) errors.push(`${r.status()} ${r.url()}`) })
  await page.goto(BASE + path, { waitUntil: 'load' })
  if (!path) {
    await page.waitForFunction(() => window.__twlt?.ready() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 90000 })
    await page.evaluate(() => { window.__twlt.setPaused(true); window.__twlt.camera.setBreath(false) })
  } else if (path === 'wood/') {
    await page.waitForFunction(() => window.__wood)
    await page.evaluate(() => window.__wood.skipEntrance())
  }
  await pause(page)
  return { ctx, page }
}

async function run(name, action) {
  if (only.length && !only.includes(name)) return
  try {
    await action()
    results.push({ name, pass: true })
    console.log(`PASS ${name}`)
  } catch (e) {
    results.push({ name, pass: false, error: e.stack })
    console.error(`FAIL ${name}: ${e.message}`)
  }
}

async function panel(page, id) {
  if (id === 'camera') {
    if (await page.evaluate(() => window.__twlt.mobile.state().panel !== 'explore')) {
      await page.locator('.mobile-dock [data-panel="explore"]').tap()
      await pause(page)
    }
    await page.locator('.cam-panel').tap()
  } else await page.locator(`.mobile-dock [data-panel="${id}"]`).tap()
  await pause(page)
  const state = await page.evaluate(() => ({
    panel: window.__twlt.mobile.state().panel,
    open: document.querySelectorAll('.mobile-panel.is-mobile-open').length,
    interactive: [...document.querySelectorAll('.mobile-panel')].filter((e) => !e.inert).length,
    expanded: document.querySelectorAll('.mobile-dock [aria-expanded="true"]').length,
  }))
  assert.deepEqual(state, { panel: id, open: 1, interactive: 1, expanded: id === 'camera' ? 0 : 1 }, 'panels must be mutually exclusive')
}

async function dimensions(page) {
  const [width, height] = await page.evaluate(() => {
    if (document.documentElement.scrollWidth > innerWidth + 1) throw new Error('horizontal document overflow')
    return [innerWidth, innerHeight]
  })
  return { width, height }
}

const pointer = (page, selector, type, id, x, y) => page.dispatchEvent(selector, type, {
  pointerId: id, pointerType: 'touch', clientX: x, clientY: y, button: 0, buttons: type === 'pointerup' ? 0 : 1,
})
const yaw = (s) => Math.atan2(s.eye[0] - s.target[0], s.eye[2] - s.target[2])

async function visiblePin(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.waitForFunction(() => window.__twlt.camera.markers().visible.some((p) =>
    p.alpha > 0.2 && p.x > 24 && p.x < innerWidth - 24 && p.y > 132 && p.y < innerHeight - 108
    && document.elementFromPoint(p.x, p.y)?.closest('.poi')?.getAttribute('data-view') === p.id))
  return page.evaluate(() => window.__twlt.camera.markers().visible.find((p) =>
    p.alpha > 0.2 && p.x > 24 && p.x < innerWidth - 24 && p.y > 132 && p.y < innerHeight - 108
    && document.elementFromPoint(p.x, p.y)?.closest('.poi')?.getAttribute('data-view') === p.id))
}

async function scenePoint(page) {
  const p = await page.evaluate(() => {
    for (const y of [innerHeight * 0.45, innerHeight * 0.6, innerHeight * 0.7]) {
      for (const x of [innerWidth * 0.3, innerWidth * 0.5, innerWidth * 0.7]) {
        if (document.elementFromPoint(x, y)?.id === 'canvas' && window.__twlt.camera.pick(x, y)) return { x, y }
      }
    }
  })
  assert(p, 'there is a tappable spot on the terrain or lake')
  return p
}

async function contrast(page, selector) {
  return page.locator(selector).first().evaluate((el) => {
    const rgb = (s) => s.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]
    const over = (fg, bg) => fg.slice(0, 3).map((v, i) => v * (fg[3] ?? 1) + bg[i] * (1 - (fg[3] ?? 1)))
    const stack = []
    for (let e = el; e; e = e.parentElement) stack.push(rgb(getComputedStyle(e).backgroundColor))
    const bg = stack.reverse().reduce((bg, fg) => over(fg, bg), [128, 128, 128])
    const style = getComputedStyle(el)
    const fg = over(rgb(el instanceof SVGElement ? style.fill : style.color), bg)
    const lum = (c) => c.map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
      .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
    return (Math.max(lum(fg), lum(bg)) + 0.05) / (Math.min(lum(fg), lum(bg)) + 0.05)
  })
}

try {
  await run('map', async () => {
    for (const theme of ['light', 'dark']) {
      const { ctx, page } = await context({ theme, width: 390, height: 844 })
      try {
        await page.locator('.mobile-dock [data-panel="map"]').tap()
        await pause(page, 500)
        assert(await page.evaluate(() => __twlt.map.state().open && __twlt.mobile.state().panel === 'map'))
        assert.equal(await page.locator('.mobile-panel.is-mobile-open').count(), 0, 'map replaces rather than overlaps another panel')
        await shot(page, `map-${theme}-empty`)
        const places = await page.evaluate(() => __twlt.map.places())
        assert(places.length >= 5, 'real baked destinations are present')
        for (const p of places) {
          const pin = page.locator(`.fm-pin[data-place="${p.id}"]`)
          const r = await pin.boundingBox()
          assert(r.width >= 44 && r.height >= 44, `${p.id} has a finger-sized hit area`)
          await pin.tap()
          assert.equal(await page.evaluate(() => __twlt.map.state().selected), p.id)
          assert.equal(await page.locator('.fm-destination h3').innerText(), p.name, 'every tap names its place without hover')
        }
        await page.locator('.fm-pin[data-place="lakeshore"]').tap()
        for (const selector of ['.fm-destination h3', '.fm-distance', '.fm-mode-hint', '.fm-pin[aria-pressed="true"] span', '.fm-modes button', '.fm-go']) {
          assert(await contrast(page, selector) >= 4.5, `${theme} field-map text contrast: ${selector}`)
        }
        for (const [width, height] of [[390, 844], [320, 568], [568, 320], [844, 390], [1024, 768]]) {
          await page.setViewportSize({ width, height })
          await pause(page)
          await dimensions(page)
          assert(inside(await rect(page, '.field-map'), width, height), `map fits ${width} × ${height}`)
          assert(await page.locator('.fm-body').evaluate(e => e.scrollWidth <= e.clientWidth + 1), 'map never clips horizontally')
          assert(await page.locator('.fm-body').evaluate(e => e.scrollHeight <= e.clientHeight + 1), `map and travel controls fit without scrolling at ${width} × ${height}`)
          for (const selector of ['.fm-chart', '.fm-modes', '.fm-go', '.fm-close']) {
            assert(inside(await rect(page, selector), width, height), `${selector} stays visible at ${width} × ${height}`)
          }
          for (const mode of ['guided', 'wayfinding', 'glide']) {
            const target = await rect(page, `[data-travel="${mode}"]`)
            assert(target.width >= 44 && target.height >= 44, 'compact travel options keep finger-sized targets')
            await page.locator(`[data-travel="${mode}"]`).tap()
            assert(await page.locator('.fm-body').evaluate(e => e.scrollHeight <= e.clientHeight + 1), `${mode} fits without scrolling`)
          }
          await page.getByRole('button', { name: 'Guided Tour', exact: true }).tap()
          for (const p of places) {
            await page.locator(`.fm-pin[data-place="${p.id}"]`).tap()
            assert.equal(await page.evaluate(() => __twlt.map.state().selected), p.id, 'labels remain tappable after rotation')
          }
          await pause(page, 200)
          const position = await rect(page, '.fm-here')
          for (const p of places) {
            assert(!overlaps(position, await rect(page, `.fm-pin[data-place="${p.id}"] span`)), 'your position never obscures a place name')
          }
          await page.locator('.fm-go').scrollIntoViewIfNeeded()
          assert(inside(await rect(page, '.fm-go'), width, height), 'journey action stays reachable on short screens')
          if (width === 390 || width === 320 || width === 568 || width === 844) await shot(page, `map-${theme}-${width}`)
        }
        await page.setViewportSize({ width: 390, height: 844 })
        await page.evaluate(() => __twlt.map.select('lakeshore'))
        const before = await page.evaluate(() => ({ camera: __twlt.camera.state(), look: __twlt.look(), moon: __twlt.moon(), paused: __twlt.paused() }))
        await page.keyboard.press('ArrowRight')
        await page.keyboard.press('m')
        await page.keyboard.press('2')
        await pause(page)
        const after = await page.evaluate(() => ({ camera: __twlt.camera.state(), look: __twlt.look(), moon: __twlt.moon(), paused: __twlt.paused() }))
        assert.deepEqual(after, before, 'map keys cannot change the camera, look, moon or time')
        for (let i = 0; i < 24; i++) {
          await page.keyboard.press('Tab')
          assert(await page.evaluate(() => document.querySelector('#field-map').contains(document.activeElement)), 'focus stays inside the map')
        }
        await page.getByRole('button', { name: 'Guided Tour', exact: true }).tap()
        await page.locator('.fm-go').tap()
        await page.waitForFunction(() => __twlt.map.state().journey?.status === 'walking' && !__twlt.camera.state().travelling)
        await pause(page, 500)
        assert(!await page.evaluate(() => __twlt.map.state().open))
        assert.equal(await page.evaluate(() => __twlt.camera.mode()), 'walk')
        const progress = await page.evaluate(() => __twlt.map.state().journey.remaining)
        await pause(page, 1200)
        assert(await page.evaluate(() => __twlt.map.state().journey.remaining) < progress, 'guided walking makes progress along the path')
        await page.locator('.fm-bearing').tap()
        await pause(page, 500)
        const reading = await page.evaluate(() => __twlt.camera.state().eye)
        await pause(page, 800)
        assert.deepEqual(await page.evaluate(() => __twlt.camera.state().eye), reading, 'the walk waits while the map is open')
        await page.keyboard.press('Escape')
        await pause(page, 500)
        await page.locator('.fm-pause').tap()
        assert.equal(await page.evaluate(() => __twlt.map.state().journey.status), 'paused')
        await page.locator('.fm-pause').tap()
        await page.waitForFunction(() => __twlt.map.state().journey.status === 'walking')
        await page.evaluate(() => __twlt.setLook('twoforks'))
        await pause(page, 500)
        assert.equal(await page.evaluate(() => __twlt.map.state().journey.status), 'walking', 'changing the look does not cancel navigation')
        const pad = await rect(page, '.nav-pad [data-code="KeyW"]')
        const cdp = await ctx.newCDPSession(page)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, x: pad.x + pad.width / 2, y: pad.y + pad.height / 2 }] })
        await pause(page, 300)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await cdp.detach()
        assert.equal(await page.evaluate(() => __twlt.map.state().journey.status), 'interrupted', 'real movement-pad input takes over from the guide')
        await page.locator('.fm-bearing').tap()
        await page.locator('[data-travel="wayfinding"]').tap()
        await page.locator('.fm-go').tap()
        await pause(page, 500)
        assert.equal(await page.evaluate(() => __twlt.map.state().journey.mode), 'wayfinding')
        assert.equal(await page.evaluate(() => __twlt.camera.state().nav.following), null, 'wayfinding never walks for the visitor')
        const hud = await rect(page, '.fm-hud')
        assert(inside(hud, 390, 844) && !overlaps(hud, await rect(page, '.nav-pad')) && !overlaps(hud, await rect(page, '.mobile-dock')), 'compass leaves movement controls clear')
        await shot(page, `map-${theme}-compass`)
        await page.locator('.fm-bearing').tap()
        await page.locator('[data-travel="glide"]').tap()
        await page.locator('.fm-pin[data-place="ridgeline"]').tap()
        await page.locator('.fm-go').tap()
        await page.waitForFunction(() => __twlt.map.state().journey?.status === 'arrived', null, { timeout: 20000 })
        const landed = await page.evaluate(() => ({ p: __twlt.map.places().find(p => p.id === 'ridgeline'), eye: __twlt.camera.state().eye }))
        assert(Math.hypot(landed.eye[0] - landed.p.x, landed.eye[2] - landed.p.z) < 140, 'glide goes to the mapped lookout, not a different scenic pin')
        await page.locator('.fm-cancel').tap()
        assert.equal(await page.evaluate(() => __twlt.map.state().journey), null)
        await page.evaluate(() => { __twlt.map.open(); __twlt.map.close(); __twlt.map.open(); __twlt.map.close(); __twlt.map.open() })
        await pause(page, 600)
        assert(await page.evaluate(() => __twlt.map.state().open && document.querySelector('#field-map').open), 'rapid reversals do not leave a stale close timer')
        await page.keyboard.press('Escape')
        await pause(page)
        await page.evaluate(() => __twlt.setView('2d'))
        assert(await page.locator('.mobile-dock [data-panel="map"]').isDisabled(), 'illustrated view does not offer a false 3D map')
        await page.evaluate(() => __twlt.setView('3d'))
        await page.reload()
        await page.waitForFunction(() => __twlt?.ready())
        assert.equal(await page.evaluate(() => __twlt.map.state().mode), 'glide', 'travel-style preference survives a reload')
        assert.equal(await page.evaluate(() => __twlt.map.state().journey), null, 'reload never resumes an unsolicited journey')
      } finally { await ctx.close() }
    }
    const { ctx, page } = await context({ theme: 'light', mobile: false, reduced: true, width: 1440, height: 900 })
    try {
      await page.keyboard.press('u')
      await pause(page, 200)
      assert(await page.evaluate(() => __twlt.map.state().open))
      assert.equal(await page.locator('.field-map').evaluate(e => getComputedStyle(e).transform), 'none', 'reduced motion removes the unfolding movement')
      await page.locator('.fm-pin[data-place="meadow"]').click()
      await page.locator('[data-travel="glide"]').click()
      await page.locator('.fm-go').click()
      await page.waitForFunction(() => __twlt.map.state().journey?.status === 'arrived')
      assert.equal(await page.evaluate(() => __twlt.camera.route().reason), 'reduced motion')
      await page.keyboard.press('u')
      await pause(page, 200)
      assert(await page.evaluate(() => __twlt.map.state().open && document.querySelector('#field-map').open), 'U can reopen during the putting-away transition')
      await page.setViewportSize({ width: 568, height: 320 })
      await pause(page)
      const position = await rect(page, '.fm-here')
      const labels = await page.locator('.fm-pin span').all()
      for (const label of labels) {
        assert(!overlaps(position, await label.boundingBox()), 'compact labels stay clear after travelling and reopening the map')
      }
      await page.setViewportSize({ width: 1440, height: 900 })
      await pause(page)
      await shot(page, 'map-desktop-light')
      assert.equal(await page.evaluate(() => __twlt.map.params().fold), 420, 'production CSS time units match the map motion parameters')
      await page.evaluate(() => __twlt.map.setParams({ relief: 0.8, fold: 180 }))
      assert.equal(await page.evaluate(() => __twlt.map.params().relief), 0.8)
      await page.evaluate(() => __twlt.map.resetParams())
      await page.keyboard.press('Escape')
      await pause(page)
      await page.evaluate(() => __twlt.map.travel('forest', 'guided'))
      await page.waitForFunction(() => __twlt.camera.state().nav?.following)
      const walked = await page.evaluate(() => {
        const rig = __twlt.engine.cam
        const initial = __twlt.map.route('forest').length
        const steps = Math.ceil((initial / 2.5 + 120) * 10)
        for (let i = 0; i < steps && rig.following; i++) rig.update(0.1, innerWidth / innerHeight)
        return { following: rig.following, eye: rig.camera.position.toArray(), goal: __twlt.map.places().find(p => p.id === 'forest').walk }
      })
      assert.equal(walked.following, null, 'the guide completes a route across trail junctions')
      assert(Math.hypot(walked.eye[0] - walked.goal.x, walked.eye[2] - walked.goal.z) < 16, 'the guide arrives at the actual destination')
      await page.waitForFunction(() => __twlt.map.state().journey?.status === 'arrived')
      await page.evaluate(() => __twlt.regenerate(1441))
      await page.waitForFunction(() => __twlt.ready())
      assert.equal(await page.evaluate(() => __twlt.map.state().journey), null, 'a new valley invalidates the old route')
      for (const method of [() => __twlt.map.select('missing'), () => __twlt.map.setMode('teleport'), () => __twlt.map.setParams({ fold: NaN })]) {
        await assert.rejects(() => page.evaluate(method))
      }
    } finally { await ctx.close() }
  })

  await run('map-hints', async () => {
    for (const theme of ['light', 'dark']) {
      const { ctx, page } = await context({ theme, mobile: false, width: 1440, height: 900 })
      try {
        await page.evaluate(() => { __twlt.camera.resetHints(); __twlt.camera.setMode('walk') })
        await page.waitForFunction(() => __twlt.camera.hints().launch.visible)
        for (const mode of ['walk', 'fly']) {
          if (mode === 'fly') {
            await page.evaluate(() => __twlt.camera.setMode('fly'))
            await page.waitForFunction(() => !__twlt.camera.state().nav.transitioning)
            await page.keyboard.down('q')
            try { await page.waitForFunction(() => __twlt.camera.hints().land.visible, null, { timeout: 12000 }) }
            finally { await page.keyboard.up('q') }
          }
          await pause(page)
          const hint = mode === 'walk' ? '.nav-hint--launch' : '.nav-hint--land'
          for (const [width, height] of [[1440, 900], [1024, 768]]) {
            await page.setViewportSize({ width, height })
            await pause(page)
            const map = await rect(page, '.field-map-button'), chip = await rect(page, hint)
            await shot(page, `map-hints-${theme}-${mode}-${width}`)
            assert(inside(map, width, height) && inside(chip, width, height), 'map and navigation hint remain inside the picture')
            assert(!overlaps(map, chip), `${mode} hint and map shortcut must not overlap`)
          }
          await page.locator('.field-map-button').click()
          assert(await page.evaluate(() => __twlt.map.state().open))
          assert.equal(await page.locator('.nav-hints').evaluate(e => getComputedStyle(e).visibility), 'hidden', 'reading the map hides the navigation hint')
          await page.keyboard.press('Escape')
          await pause(page)
        }
      } finally { await ctx.close() }

      const phone = await context({ theme, width: 390, height: 844 })
      try {
        await phone.page.evaluate(() => { __twlt.camera.resetHints(); __twlt.camera.setMode('walk') })
        await phone.page.waitForFunction(() => __twlt.camera.hints().launch.visible)
        for (const [width, height] of [[390, 844], [844, 390], [320, 568]]) {
          await phone.page.setViewportSize({ width, height })
          await pause(phone.page)
          assert(await phone.page.locator('.field-map-button').isHidden(), 'mobile keeps Map in its dock, not a second floating button')
          const hint = await rect(phone.page, '.nav-hint--launch')
          assert(inside(hint, width, height), 'touch lift-off hint remains on screen')
          for (const selector of ['.mobile-dock', '.nav-pad']) {
            assert(!overlaps(hint, await rect(phone.page, selector)), 'touch lift-off hint leaves map and movement controls clear')
          }
        }
      } finally { await phone.ctx.close() }
    }
  })

  await run('landing', async () => {
    for (const theme of ['light', 'dark']) {
      const { ctx, page } = await context({ theme })
      try {
        for (const [width, height] of [[320, 568], [390, 844], [844, 390], [568, 320], [1024, 768]]) {
          await page.setViewportSize({ width, height })
          await page.evaluate(() => window.__twlt.mobile.open(null))
          await pause(page)
          await dimensions(page)
          const chrome = await rect(page, '.chrome-top'), mark = await rect(page, '.brand-title')
          assert(inside(chrome, width, height) && inside(mark, width, height) && !overlaps(chrome, mark), `header fits ${width} ${theme}`)
          const dock = await rect(page, '.mobile-dock')
          assert(inside(dock, width, height), 'dock stays inside viewport')
          for (const id of ['explore', 'looks', 'camera', 'settings']) {
            const button = await rect(page, `.mobile-dock [data-panel="${id === 'camera' ? 'explore' : id}"]`)
            assert(button.width >= 44 && button.height >= 44, `${id} touch target`)
            await panel(page, id)
            const r = await rect(page, '.mobile-panel.is-mobile-open')
            assert(inside(r, width, height) && !overlaps(r, dock) && !overlaps(r, chrome), `${id} fits ${width} ${theme}`)
            assert(await page.locator('.mobile-panel.is-mobile-open').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), `${id} no content clipping`)
            if (width === 320) {
              for (const selector of [`.mobile-dock [data-panel="${id === 'camera' ? 'explore' : id}"] span`, {
                explore: '.cam-btn:not(:disabled) .cam-label', looks: '.look-picker__caption',
                camera: '.cmp-sub', settings: '#cp-clock-phase',
              }[id]]) {
                const ratio = await contrast(page, selector)
                assert(ratio >= 4.5, `${theme} ${selector}: ${ratio.toFixed(2)}:1 contrast`)
              }
            }
            if (width === 320 || width === 844) await shot(page, `${theme}-${width}-${id}`)
          }
          await page.locator('.cp-close').tap()
          assert.equal(await page.evaluate(() => window.__twlt.mobile.state().panel), null)
          if (width === 320 || width === 844) await shot(page, `${theme}-${width}-scene`)
        }
        await page.setViewportSize({ width: 390, height: 844 })
        await panel(page, 'looks')
        await page.locator('.look-picker__tiles').evaluate((e) => { e.scrollLeft = e.scrollWidth })
        await page.locator('.look-tile').last().tap()
        assert.equal(await page.evaluate(() => window.__twlt.look()), 'twoforks')
        await page.locator('.look-picker .sm-button').tap()
        await page.locator('.sm-item[data-shader="cel"]').tap()
        assert.equal(await page.evaluate(() => window.__twlt.shader()), 'cel')
        await page.evaluate(() => { window.__twlt.setShader('original'); window.__twlt.mobile.open(null); window.__twlt.setView('2d') })
        await pause(page)
        assert(await page.locator('.mobile-dock [data-panel="map"]').isDisabled())
        await panel(page, 'settings')
        await page.evaluate(() => window.__twlt.setView('3d'))
        assert.equal(await page.evaluate(() => window.__twlt.mobile.state().panel), null)
        assert(!await page.locator('.mobile-dock [data-panel="map"]').isDisabled())
        await page.evaluate(() => window.__twlt.camera.panel(true))
        assert.equal(await page.evaluate(() => window.__twlt.mobile.state().panel), 'camera')
        await page.locator('.cmp-close').tap()
        assert.equal(await page.evaluate(() => window.__twlt.mobile.state().panel), null)
        await panel(page, 'settings')
        await page.evaluate(() => window.__twlt.camera.panel(true))
        assert(await page.evaluate(() => window.__twlt.camera.panelState().open && window.__twlt.mobile.state().panel === 'camera'))
        await page.keyboard.press('Escape')
        assert.equal(await page.evaluate(() => window.__twlt.mobile.state().panel), null)
        await panel(page, 'looks')
        await page.keyboard.press('Escape')
        assert.equal(await page.evaluate(() => window.__twlt.mobile.state().panel), null)
      } finally { await ctx.close() }
    }
  })

  await run('touch', async () => {
    const { ctx, page } = await context({ width: 390, height: 844 })
    try {
      await page.evaluate(() => window.__twlt.camera.goToView('valley', true))
      const cdp = await ctx.newCDPSession(page)
      const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', {
        type, touchPoints: points.map(([id, x, y]) => ({ id, x, y, radiusX: 4, radiusY: 4 })),
      })
      await touch('touchStart', [[1, 140, 300]])
      await touch('touchStart', [[1, 140, 300], [2, 240, 300]])
      await touch('touchMove', [[1, 140, 300], [2, 280, 300]])
      // CDP touchEnd lists the contacts being released, not those remaining on screen.
      await touch('touchEnd', [[2, 280, 300]])
      await pause(page, 1400)
      const before = await page.evaluate(() => window.__twlt.camera.state())
      await touch('touchMove', [[1, 190, 320]])
      await pause(page, 700)
      const after = await page.evaluate(() => window.__twlt.camera.state())
      assert(Math.abs(yaw(after) - yaw(before)) > 0.05, 'the remaining finger continues to orbit after a pinch')
      await touch('touchEnd', [])
      await pointer(page, '#canvas', 'pointerdown', 8, 140, 320)
      await pointer(page, '#canvas', 'pointercancel', 8, 140, 320)
      assert.notEqual(await page.locator('#canvas').getAttribute('data-hand'), 'grabbing')

      await panel(page, 'settings')
      await page.locator('#cp-clock').scrollIntoViewIfNeeded()
      const clock = await rect(page, '#cp-clock')
      const x = clock.x + clock.width / 2, y = clock.y + clock.height / 2
      await touch('touchStart', [[3, x + clock.width * 0.4, y]])
      await touch('touchMove', [[3, x, y + clock.height * 0.4]])
      await pause(page, 200)
      await touch('touchEnd', [])
      assert(Math.abs(await page.evaluate(() => window.__twlt.time()) - 0.5) < 0.01, 'touch clock sets midday without scrolling')
      await page.locator('.cp-close').tap()
      await page.evaluate(() => window.__twlt.camera.setMode('walk'))
      await page.waitForFunction(() => !document.querySelector('.nav-pad').hidden)
      const forward = '.nav-pad [data-code="KeyW"]'
      const pad = await rect(page, forward)
      await pointer(page, forward, 'pointerdown', 4, pad.x + 20, pad.y + 20)
      assert(await page.locator(forward).evaluate((e) => e.classList.contains('is-down')))
      await panel(page, 'looks')
      assert(await page.locator('.nav-pad').evaluate((e) => e.hidden))
      assert.equal(await page.locator('.nav-pad .is-down').count(), 0, 'opening a panel releases held movement')
      await page.locator('.mobile-close[aria-label="Close Looks"]').tap()
      await page.waitForFunction(() => !document.querySelector('.nav-pad').hidden)
      await pointer(page, forward, 'pointerdown', 5, pad.x + 20, pad.y + 20)
      await pointer(page, forward, 'pointermove', 5, 5, 5)
      assert.equal(await page.locator('.nav-pad .is-down').count(), 0, 'sliding off the pad stops movement')
      await pointer(page, forward, 'pointerup', 5, 5, 5)
      await page.evaluate(() => window.__twlt.setView('2d'))
      await page.waitForFunction(() => document.querySelector('.nav-pad').hidden)
      await page.evaluate(() => window.__twlt.setView('3d'))
      await page.waitForFunction(() => !document.querySelector('.nav-pad').hidden)
      await cdp.detach()
    } finally { await ctx.close() }
  })

  await run('affordances', async () => {
    for (const theme of ['light', 'dark']) {
      const { ctx, page } = await context({ theme, width: 390, height: 844, reduced: theme === 'dark' })
      try {
        assert(await page.evaluate(() => matchMedia('(hover: none)').matches), 'exercise a device without hover')
        assert(await page.locator('.vm-button .mobile-control-label').isVisible(), 'Versions has a visible name')
        assert(await page.locator('.sound-toggle__btn').evaluate((e) => parseFloat(getComputedStyle(e).fontSize) >= 10), 'Sound is not an unlabeled icon')
        for (const selector of ['.vm-button .mobile-control-label', '.sound-toggle__btn', '.view-toggle__btn']) {
          assert(await contrast(page, selector) >= 4.5, `${theme} ${selector} is readable without hovering`)
        }
        await page.evaluate(() => window.__twlt.camera.goToView('overview', true))
        let pin = await visiblePin(page)
        assert(await page.evaluate(() => !document.elementFromPoint(2, 2)?.closest('.poi')), 'unpositioned markers never intercept the screen corner')
        await page.locator(`.poi[data-view="${pin.id}"] .poi-head`).tap()
        await pause(page)
        assert.equal(await page.evaluate(() => window.__twlt.camera.state().view), 'overview', 'first tap previews without moving the camera')
        assert.equal(await page.evaluate(() => window.__twlt.camera.markers().preview), pin.id)
        const label = `.poi[data-view="${pin.id}"] .poi-label`
        const labelRect = await rect(page, label), dock = await rect(page, '.mobile-dock')
        assert(inside(labelRect, 390, 844) && !overlaps(labelRect, dock), 'touch preview stays on screen and clear of the dock')
        assert(await contrast(page, `${label} b`) >= 4.5, 'marker name is readable')
        assert.match(await page.locator(label).innerText(), /Tap again to visit/)
        const head = await rect(page, `.poi[data-view="${pin.id}"] .poi-head`)
        assert(head.width >= 44 && head.height >= 44, 'touch beacons have full-sized hit targets')
        assert(!overlaps(labelRect, head), 'the phone preview leaves its selected beacon visible')
        await shot(page, `touch-${theme}-marker`)
        const outside = await scenePoint(page)
        await page.touchscreen.tap(outside.x, outside.y)
        assert.equal(await page.evaluate(() => window.__twlt.camera.markers().preview), null, 'outside tap dismisses, without navigating')
        assert.equal(await page.evaluate(() => window.__twlt.camera.state().view), 'overview')
        pin = await visiblePin(page)
        await page.locator(`.poi[data-view="${pin.id}"] .poi-head`).tap()
        await pause(page)
        await page.locator(`.poi[data-view="${pin.id}"] .poi-action`).tap()
        assert.equal(await page.evaluate(() => window.__twlt.camera.state().view), pin.id, 'second tap visits the named viewpoint')

        await panel(page, 'camera')
        assert.equal(await page.locator('.cmp-views button').count(), 9)
        await page.locator('.cmp-views').scrollIntoViewIfNeeded()
        await shot(page, `touch-${theme}-viewpoints`)
        await page.locator('.cmp-views [data-pin="v:valley"]').tap()
        assert.equal(await page.evaluate(() => window.__twlt.camera.state().view), 'valley')
        assert.equal(await page.evaluate(() => window.__twlt.mobile.state().panel), null, 'choosing a named view reveals the scene')
        await page.evaluate(() => window.__twlt.camera.goToView('valley', true))
        await panel(page, 'camera')
        await page.evaluate(() => window.__twlt.camera.setDof({ on: true }))
        await page.locator('.cmp-pick').tap()
        await page.waitForFunction(() => window.__twlt.mobile.state().hint?.startsWith('Tap'))
        assert.equal(await page.evaluate(() => window.__twlt.mobile.state().panel), null)
        assert(await page.evaluate(() => window.__twlt.camera.state().focusArmed), 'closing the panel preserves the intended focus pick')
        const focus = await scenePoint(page)
        await page.touchscreen.tap(focus.x, focus.y)
        assert(await page.evaluate(() => !!window.__twlt.camera.dof().point), 'a real scene tap sets focus')
        assert(!await page.evaluate(() => window.__twlt.camera.state().focusArmed))
        assert.equal(await page.evaluate(() => window.__twlt.camera.savedViews().length), 0, 'focusing never saves a view')
        await page.evaluate(() => window.__twlt.camera.pickFocus(true))
        await page.locator('.mobile-gesture button').tap()
        assert(!await page.evaluate(() => window.__twlt.camera.state().focusArmed), 'Cancel disarms touch picking')
        await page.evaluate(() => { window.__twlt.camera.setMode('walk'); window.__twlt.camera.pickFocus(true) })
        await page.waitForFunction(() => !document.querySelector('.nav-pad').hidden)
        for (const [width, height] of [[390, 844], [568, 320]]) {
          await page.setViewportSize({ width, height })
          await pause(page)
          const hint = await rect(page, '.mobile-gesture')
          assert(inside(hint, width, height) && !overlaps(hint, await rect(page, '.nav-pad')), 'picking instructions stay clear of movement controls')
        }
        await page.locator('.mobile-gesture button').tap()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.evaluate(() => window.__twlt.camera.goToView('valley', true))

        await panel(page, 'explore')
        await page.locator('.cam-btn[data-tool="save"]').tap()
        await page.waitForFunction(() => window.__twlt.mobile.state().hint?.startsWith('Press and hold'))
        await pause(page, 2600)
        assert(await page.locator('.mobile-gesture').isVisible(), 'gesture instructions persist, rather than timing out like a hover tooltip')
        await shot(page, `touch-${theme}-save`)
        const spot = await scenePoint(page), cdp = await ctx.newCDPSession(page)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 1, ...spot, radiusX: 4, radiusY: 4 }] })
        await pause(page, 650)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await cdp.detach()
        assert.equal(await page.evaluate(() => window.__twlt.camera.savedViews().length), 1, 'the advertised hold gesture saves exactly once')
        await page.waitForFunction(() => window.__twlt.mobile.state().hint === null)

        await panel(page, 'looks')
        assert(await page.locator('.theme-toggle [data-mode="system"] .mobile-control-label').isVisible())
        await page.locator('.look-tile[data-look="twoforks"]').tap()
        assert.equal(await page.locator('.look-picker__caption .is-shown').getAttribute('data-look'), 'twoforks')
        const tile = await rect(page, '.look-tile[data-look="topo"]')
        const swipe = await ctx.newCDPSession(page)
        const p = { id: 2, x: tile.x + tile.width / 2, y: tile.y + tile.height / 2 }
        await swipe.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] })
        await swipe.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...p, x: p.x + 90 }] })
        await swipe.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await swipe.detach()
        assert.equal(await page.evaluate(() => window.__twlt.look()), 'twoforks', 'swiping look tiles does not select one')
        assert.equal(await page.locator('.look-picker__caption .is-shown').getAttribute('data-look'), 'twoforks', 'touch scrolling does not leave a hover caption behind')
      } finally { await ctx.close() }
    }
  })

  await run('gallery', async () => {
    for (const theme of ['light', 'dark']) {
      const { ctx, page } = await context({ theme, path: 'wood/' })
      try {
        assert(inside(await rect(page, '.nav'), 320, 568), 'gallery navigation fits')
        await dimensions(page)
        assert.equal(await page.locator('.seg[aria-label="Theme"] .seg__label:visible').count(), 3, 'theme choices are named without hover')
        await page.locator('.piece__view').first().scrollIntoViewIfNeeded()
        await pause(page)
        await shot(page, `gallery-${theme}-touch-action`)
        await page.locator('.piece__view').first().tap()
        assert(await page.evaluate(() => window.__wood.state().viewer.open), 'the visible View piece action opens the viewer')
        await pause(page, 1600)
        assert(await page.locator('.viewer__hint').isVisible(), 'touch gestures replace the cursor-only hints')
        const board = await rect(page, '.viewer__photo'), turnCdp = await ctx.newCDPSession(page)
        const finger = { id: 1, x: board.x + board.width / 2, y: board.y + board.height / 2 }
        await turnCdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [finger] })
        await turnCdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...finger, x: finger.x + 30, y: finger.y + 10 }] })
        await pause(page, 500)
        assert(Math.abs(await page.evaluate(() => window.__wood.state().viewer.turn.yaw)) > 0.05, 'the advertised drag gesture turns the 3D board')
        await turnCdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        await turnCdp.detach()
        for (const [width, height] of [[320, 568], [844, 390], [568, 320], [390, 844]]) {
          await page.setViewportSize({ width, height })
          await pause(page, 900)
          const photo = await rect(page, '.viewer__photo'), side = await rect(page, '.viewer__side')
          assert(inside(photo, width, height) && photo.width > 40 && photo.height > 80, `artwork fits ${width} ${theme}`)
          assert(!overlaps(photo, side), `caption does not cover fitted art ${width} ${theme}`)
          assert.equal(await page.evaluate(() => window.__wood.state().viewer.zoom), 1, 'rotation keeps Fit, rather than accidentally zooming')
          await shot(page, `gallery-${theme}-${width}`)
        }
        await page.evaluate(() => window.__wood.zoom(2))
        assert.match(await page.locator('.viewer__hint').innerText(), /Drag to pan/)
        await pause(page, 600)
        const zoomed = await rect(page, '.viewer__photo')
        await page.setViewportSize({ width: 390, height: 804 })
        await pause(page, 600)
        assert(Math.abs((await rect(page, '.viewer__photo')).width - zoomed.width) < 1, 'browser-height resize preserves intentional zoom')
        const cdp = await ctx.newCDPSession(page)
        const touch = (type, points) => cdp.send('Input.dispatchTouchEvent', {
          type, touchPoints: points.map(([id, x, y]) => ({ id, x, y, radiusX: 4, radiusY: 4 })),
        })
        await touch('touchStart', [[1, 150, 200]])
        await touch('touchStart', [[1, 150, 200], [2, 240, 200]])
        await touch('touchMove', [[1, 130, 200], [2, 260, 200]])
        await touch('touchEnd', [[2, 260, 200]])
        await pause(page, 600)
        const beforePan = await rect(page, '.viewer__photo')
        await touch('touchMove', [[1, 90, 160]])
        await pause(page, 400)
        const afterPan = await rect(page, '.viewer__photo')
        assert(Math.hypot(beforePan.x - afterPan.x, beforePan.y - afterPan.y) > 10, 'the remaining finger pans the zoomed artwork')
        await touch('touchEnd', [])
        assert(await page.evaluate(() => window.__wood.state().viewer.open), 'pinch release does not close the viewer')
        await cdp.detach()
        const slug = await page.evaluate(() => window.__wood.state().viewer.slug)
        await page.getByRole('button', { name: 'Next piece', exact: true }).tap()
        assert.notEqual(await page.evaluate(() => window.__wood.state().viewer.slug), slug)
        assert.equal(await page.evaluate(() => window.__wood.state().viewer.zoom), 1)
        await page.evaluate(() => window.__wood.setViewMode('studio'))
        await pause(page, 800)
        await page.setViewportSize({ width: 844, height: 390 })
        await pause(page, 800)
        assert(!overlaps(await rect(page, '.viewer__photo'), await rect(page, '.viewer__side')), 'studio photograph also refits')
        await page.goBack()
        await page.waitForFunction(() => !window.__wood.state().viewer.open)
        assert(!await page.locator('#app').evaluate((e) => e.inert), 'Back restores the gallery')
        await page.setViewportSize({ width: 320, height: 568 })
        await page.evaluate(() => { window.__wood.setBoards(false); window.__wood.open(window.__wood.pieces()[0].slug) })
        await pause(page, 1000)
        assert(inside(await rect(page, '.viewer__photo'), 320, 568), 'flat-image fallback fits too')
        assert.match(await page.locator('.viewer__hint').innerText(), /Pinch or double-tap/, 'fallback explains only the gestures it supports')
      } finally { await ctx.close() }
    }
  })

  await run('desktop', async () => {
    const { ctx, page } = await context({ mobile: false, reduced: true, width: 1440, height: 900 })
    try {
      assert(!await page.locator('.mobile-dock').isVisible())
      assert.equal(await page.locator('.chrome-top .moon-toggle').count(), 1)
      const currentLook = await page.evaluate(() => window.__twlt.look())
      await page.locator('.look-tile[data-look="firewatch"]').hover()
      assert.equal(await page.locator('.look-picker__caption .is-shown').getAttribute('data-look'), 'firewatch', 'mouse hover still previews looks')
      assert.equal(await page.evaluate(() => window.__twlt.look()), currentLook)
      await page.mouse.move(720, 300)
      assert.equal(await page.locator('.look-picker__caption .is-shown').getAttribute('data-look'), currentLook)
      await page.evaluate(() => window.__twlt.camera.goToView('overview', true))
      const pin = await visiblePin(page)
      await page.locator(`.poi[data-view="${pin.id}"] .poi-head`).hover()
      await pause(page)
      assert(await page.locator(`.poi[data-view="${pin.id}"]`).evaluate((e) => e.classList.contains('is-hover')))
      assert.equal(await page.evaluate(() => window.__twlt.camera.markers().preview), null, 'mouse hover does not arm the touch interaction')
      await page.locator(`.poi[data-view="${pin.id}"] .poi-head`).click()
      assert.equal(await page.evaluate(() => window.__twlt.camera.state().view), pin.id, 'mouse still navigates in one click')
      await page.locator('.cam-cta').click()
      assert(await page.evaluate(() => window.__twlt.camera.panelState().open))
      assert(!await page.locator('.cmp-view-chooser').isVisible(), 'desktop retains the compact map')
      await page.locator('.cmp-close').click()
      await page.locator('.controls-toggle').click()
      assert(!await page.locator('.controls-panel').evaluate((e) => e.inert))
      await page.locator('.cp-close').click()
      await page.setViewportSize({ width: 680, height: 900 })
      await pause(page)
      await page.locator('.mobile-dock [data-panel="looks"]').click()
      assert.equal(await page.locator('.look-picker').evaluate((e) => getComputedStyle(e).transitionDuration), '0s')
      await page.setViewportSize({ width: 1440, height: 900 })
      await pause(page)
      assert(!await page.locator('.mobile-dock').isVisible())
      assert(!await page.locator('.look-picker').evaluate((e) => e.inert), 'desktop controls recover after the breakpoint')
      for (const selector of ['.look-picker', '.site-footer', '.controls-toggle', '.cam-cta']) {
        assert(await page.locator(selector).evaluate((e) => Number(getComputedStyle(e).opacity) >= 0.99), `${selector} does not replay a hidden boot frame after resize`)
      }
      await shot(page, 'desktop')
      for (const path of ['app/', 'app/privacy/']) {
        await page.setViewportSize({ width: 320, height: 568 })
        await page.goto(BASE + path)
        await dimensions(page)
      }
    } finally { await ctx.close() }
  })
} finally {
  await b.close()
  if (preview) await new Promise((resolve, reject) => preview.httpServer.close(error => error ? reject(error) : resolve()))
  writeFileSync(join(out, 'results.json'), JSON.stringify({ results, errors }, null, 2))
}
if (errors.length) console.error(errors.join('\n'))
const pass = results.every((r) => r.pass) && !errors.length
console.log(pass ? 'MOBILE PASS' : 'MOBILE FAIL')
process.exitCode = pass ? 0 : 1
