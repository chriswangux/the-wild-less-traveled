// Camera v2 check: the controller in the rail (Look / Pan / Zoom % / Reset, tooltips, idle sleep), the
// shortcuts (Space tap vs hold, arrows, Q/E, ⌥1–8, V, ?), camera-plane pan up and down, a low pivot
// tilted hard (the eye, the pivot and the sight line stay clear of the land), the view beacons (visible,
// labelled on hover, click flies there), touch, light and dark, and reduced motion. Saved views (⌥-click,
// the armed Save tool, the API; reload restores them, goSaved returns the same pose, delete, ?view= links;
// a drag never saves, the sky is refused) and the forest (soft obstacles: a dolly ends among the trees and
// above the ground; strict refuses; fps, steady frames and shaders under the canopy), and trails, Walk and Fly
// (deterministic trails; landing, lift-off and an interrupt; the slope limit, trunks, water; follow a trail;
// walkTo; saved walk views and ?view= / ?cam= links; reduced motion; the touch pad). Trail stills → .scratch/trails/.
// Screenshots → .scratch/camera-v2/.
// Usage: BASE=http://127.0.0.1:5299/ node tools/camera-check.mjs [--looks naturalist,sumi] [--only dark,light,mobile,reduced,saved,forest,nav,hints]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, BASE, opt, site } from './lib.mjs'

const out = join(site, '.scratch/camera-v2')
mkdirSync(out, { recursive: true })
const LOOKS = opt('looks', 'naturalist,firewatch,pyrograph,sumi,benday,fieldguide,topo').split(',')
const ONLY = opt('only', '').split(',').filter(Boolean)
const run = (k) => !ONLY.length || ONLY.includes(k)
const fails = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fails.push(msg) }

async function open(b, { theme = 'dark', viewport = { width: 1440, height: 900 }, touch = false, reduced = false, query = '' } = {}) {
  const ctx = await b.browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch, reducedMotion: reduced ? 'reduce' : 'no-preference' })
  await ctx.addInitScript((t) => {
    try {
      localStorage.setItem('twlt-theme', t); localStorage.removeItem('twlt-camera-mode'); localStorage.removeItem('twlt-poi'); localStorage.setItem('twlt-look', 'naturalist')
      // your views and the obstacle mode start clean once per tab; a reload keeps them (that is the test)
      if (!sessionStorage.getItem('cc-fresh')) { sessionStorage.setItem('cc-fresh', '1'); localStorage.removeItem('twlt-saved-views'); localStorage.removeItem('twlt-camera-avoid') }
    } catch {}
  }, theme)
  const page = await ctx.newPage()
  const errs = []
  // another agent's look in progress (a thumbnail not yet on disk) is not this check's concern
  const FOREIGN = /\/looks\/twoforks\./
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errs.push(m.text()) })
  page.on('response', (r) => { if (r.status() >= 400 && !FOREIGN.test(r.url())) errs.push(`HTTP ${r.status()} ${r.url()}`) })
  page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`))
  await page.goto(BASE + (query ? `?${query}` : ''), { waitUntil: 'load' })
  await page.waitForFunction(() => window.__twlt?.ready?.() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 90000 })
  await page.evaluate(() => { window.__twlt.setPaused(true); window.__twlt.setTime(0.42) })
  await page.waitForTimeout(1200)
  return { ctx, page, errs }
}

const st = (page) => page.evaluate(() => window.__twlt.camera.state())
const yawOf = (s) => Math.atan2(s.eye[0] - s.target[0], s.eye[2] - s.target[2])
const settle = (page, ms = 9000) => page.waitForFunction(() => !window.__twlt.camera.state().travelling, null, { timeout: ms }).catch(() => {})
const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

// records, every frame, the eye's and the pivot's height above the land and whether the sight line cuts it
const startRec = (page) => page.evaluate(() => {
  const r = (window.__rec = { minG: 1e9, minP: 1e9, blocked: 0, n: 0, on: true })
  const f = () => {
    if (!r.on) return
    const s = window.__twlt.camera.state()
    r.n++
    r.minG = Math.min(r.minG, s.ground)
    r.minP = Math.min(r.minP, s.pivotGround)
    let cut = false
    for (let i = 1; i < 24; i++) {
      const t = i / 24
      const x = s.eye[0] + (s.target[0] - s.eye[0]) * t, y = s.eye[1] + (s.target[1] - s.eye[1]) * t, z = s.eye[2] + (s.target[2] - s.eye[2]) * t
      if (y < Math.max(window.__twlt.heightAt(x, z) ?? 0, 0) - 1) { cut = true; break }
    }
    if (cut) r.blocked++
    requestAnimationFrame(f)
  }
  requestAnimationFrame(f)
})
const stopRec = (page) => page.evaluate(() => { window.__rec.on = false; return window.__rec })

async function drag(page, x0, y0, dx, dy, steps = 18) {
  await page.mouse.move(x0, y0)
  await page.mouse.down()
  for (let i = 1; i <= steps; i++) { await page.mouse.move(x0 + (dx * i) / steps, y0 + (dy * i) / steps); await page.waitForTimeout(16) }
  await page.mouse.up()
}

// the first beacon whose head is really under the pointer (not under the rail, the title or the picker)
const pickPin = (page) => page.evaluate(() => {
  const vis = window.__twlt.camera.markers().visible.filter((p) => p.alpha > 0.3)
  for (const p of vis) {
    const el = document.elementFromPoint(p.x, p.y)
    if (el && el.closest('.poi')?.dataset.view === p.id) return p
  }
  return null
})

const contrast = (page, sels) => page.evaluate((sels) => {
  const parse = (c) => { const m = c.match(/[\d.]+/g).map(Number); return { r: m[0], g: m[1], b: m[2], a: m.length > 3 ? m[3] : 1 } }
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const over = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 })
  const ground = (el) => {
    const stack = []
    for (let e = el; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.a > 0) stack.push(c); if (c.a >= 0.99) break }
    let bg = { r: 128, g: 128, b: 128, a: 1 }
    for (let i = stack.length - 1; i >= 0; i--) bg = over(stack[i], bg)
    return bg
  }
  return sels.map((s) => {
    const el = document.querySelector(s)
    if (!el) return { s, ratio: null }
    const bg = ground(el), fg = over(parse(getComputedStyle(el).color), bg)
    const [a, b] = [lum(fg), lum(bg)].sort((x, y) => y - x)
    return { s, ratio: Math.round(((a + 0.05) / (b + 0.05)) * 100) / 100 }
  })
}, sels)

// the shot bar and the docked Camera panel (Axe & Kiln's camera, ported): AA for every text in both, DOF open
const SHOT_CHROME = ['.sb-tab:not([aria-pressed="true"]) .sb-label', '.sb-tab[aria-pressed="true"] .sb-label', '.cmp-title', '.cmp-sub', '.cmp-shot',
  '.cmp-label', '.cmp-key', '.cmp-seg button:not([aria-pressed="true"])', '.cmp-seg button[aria-pressed="true"]', '.cmp-lens-note', '.cmp-val', '.cmp-pick span', '.cmp-readout', '.cmp-text', '.cmp-foot']
const shotChrome = async (page, label) => {
  await page.evaluate(() => { window.__twlt.camera.panel(true); window.__twlt.camera.setDof({ on: true }) })
  await page.waitForTimeout(700)
  const cs = await contrast(page, SHOT_CHROME)
  await page.screenshot({ path: join(out, `camera-panel-${label}.png`) })
  await page.evaluate(() => { window.__twlt.camera.setDof({ on: false }); window.__twlt.camera.panel(false) })
  await page.waitForTimeout(450)
  console.log(`${label} camera chrome contrast`, JSON.stringify(cs))
  check(cs.every((c) => c.ratio === null || c.ratio >= 4.5), `${label}: shot bar + Camera panel AA ${cs.filter((c) => c.ratio !== null && c.ratio < 4.5).map((c) => `${c.s} ${c.ratio}`).join(', ')}`)
}

const b = await launch({ lifetimeMs: 40 * 60 * 1000 })
try {
  // ── desktop, dark: the whole controller ──
  if (run('dark')) {
    const { ctx, page, errs } = await open(b)
    await page.mouse.move(720, 460)
    await page.waitForTimeout(200)
    const awake = await page.evaluate(() => !document.querySelector('.camera-rail').classList.contains('is-asleep'))
    check(awake, 'rail awake after boot and a pointer move')
    const tools = await page.evaluate(() => [...document.querySelectorAll('.camera-rail [data-tool]')].map((e) => e.dataset.tool))
    check(tools.join() === 'look,pan,save', `controller tools ${tools}`)
    const dup = await page.evaluate(() => {
      const acts = [...document.querySelectorAll('.camera-rail [data-act]')].map((e) => e.dataset.act)
      return acts.filter((a, i) => acts.indexOf(a) !== i)
    })
    check(dup.length === 0, `no duplicated controls ${dup}`)
    await page.screenshot({ path: join(out, 'rail-dark.png') })

    // tooltip after the delay
    await page.hover('.camera-rail [data-act="home"]')
    const early = await page.evaluate(() => document.querySelector('.cam-tip').classList.contains('on'))
    await page.waitForTimeout(700)
    const tip = await page.evaluate(() => { const t = document.querySelector('.cam-tip'); return t.classList.contains('on') ? t.textContent : '' })
    check(!early && /home/i.test(tip), `delayed tooltip "${tip}"`)
    await page.screenshot({ path: join(out, 'tooltip-dark.png') })

    // sleep after ~2.6 s idle, wake on a move
    await page.mouse.move(820, 520)
    await page.waitForTimeout(3300)
    const slept = await page.evaluate(() => document.querySelector('.camera-rail').classList.contains('is-asleep'))
    await page.screenshot({ path: join(out, 'rail-asleep.png') })
    await page.mouse.move(700, 480)
    await page.waitForTimeout(120)
    const woke = await page.evaluate(() => !document.querySelector('.camera-rail').classList.contains('is-asleep'))
    check(slept && woke, `sleeps after idle (${slept}) and wakes on a move (${woke})`)

    // drag to look
    let s0 = await st(page)
    await drag(page, 760, 430, 220, 0)
    await page.waitForTimeout(600)
    let s1 = await st(page)
    check(s1.mode === 'free' && Math.abs(yawOf(s1) - yawOf(s0)) > 0.05, `drag looks around (yaw ${yawOf(s0).toFixed(2)} → ${yawOf(s1).toFixed(2)})`)

    // pan tool: up and down as well as across
    await page.click('.camera-rail [data-tool="pan"]')
    check((await st(page)).tool === 'pan', 'Pan tool selected')
    s0 = await st(page)
    await drag(page, 760, 360, 0, 200)
    await page.waitForTimeout(700)
    s1 = await st(page)
    const dyDown = s1.target[1] - s0.target[1]
    s0 = s1
    await drag(page, 760, 560, 0, -200)
    await page.waitForTimeout(700)
    s1 = await st(page)
    const dyUp = s1.target[1] - s0.target[1]
    check(Math.abs(dyDown) > 2 && Math.abs(dyUp) > 2 && Math.sign(dyDown) !== Math.sign(dyUp), `vertical pan moves the pivot up and down (Δy ${dyDown.toFixed(1)}, ${dyUp.toFixed(1)})`)
    s0 = s1
    await drag(page, 600, 460, 240, 0)
    await page.waitForTimeout(700)
    s1 = await st(page)
    check(Math.hypot(s1.target[0] - s0.target[0], s1.target[2] - s0.target[2]) > 4, 'pan moves across')
    await page.click('.camera-rail [data-tool="look"]')

    // Space: tap toggles pause, hold pans (and does not toggle pause)
    await page.mouse.move(900, 600)
    await page.evaluate(() => document.activeElement?.blur?.())
    const p0 = await page.evaluate(() => window.__twlt.paused())
    await page.keyboard.press('Space')
    await page.waitForTimeout(150)
    const p1 = await page.evaluate(() => window.__twlt.paused())
    check(p1 !== p0, `Space tap toggles pause (${p0} → ${p1})`)
    await page.keyboard.press('Space')
    await page.waitForTimeout(150)
    s0 = await st(page)
    await page.keyboard.down('Space')
    await page.waitForTimeout(80)
    await drag(page, 700, 380, 0, 180)
    await page.waitForTimeout(80)
    await page.keyboard.up('Space')
    await page.waitForTimeout(700)
    s1 = await st(page)
    const p2 = await page.evaluate(() => window.__twlt.paused())
    check(Math.abs(s1.target[1] - s0.target[1]) > 2 && p2 === p0, `Space-hold drag pans (Δy ${(s1.target[1] - s0.target[1]).toFixed(1)}) without toggling pause`)
    check((await st(page)).tool === 'look', 'Space hold leaves the Look tool selected')

    // arrows orbit, Q/E and PageUp/PageDown move straight down/up
    await page.keyboard.press('Shift+KeyR'); await settle(page); await page.waitForTimeout(400)
    s0 = await st(page)
    await page.keyboard.down('ArrowLeft'); await page.waitForTimeout(600); await page.keyboard.up('ArrowLeft')
    await page.waitForTimeout(500)
    s1 = await st(page)
    check(Math.abs(yawOf(s1) - yawOf(s0)) > 0.05, `ArrowLeft orbits (yaw Δ ${(yawOf(s1) - yawOf(s0)).toFixed(2)})`)
    s0 = s1
    await page.keyboard.down('KeyE'); await page.waitForTimeout(700); await page.keyboard.up('KeyE')
    await page.waitForTimeout(600)
    s1 = await st(page)
    check(s1.eye[1] - s0.eye[1] > 3, `E rises (eye y ${s0.eye[1]} → ${s1.eye[1]})`)
    s0 = s1
    await page.keyboard.down('PageDown'); await page.waitForTimeout(700); await page.keyboard.up('PageDown')
    await page.waitForTimeout(600)
    s1 = await st(page)
    check(s0.eye[1] - s1.eye[1] > 3, `PageDown sinks (eye y ${s0.eye[1]} → ${s1.eye[1]})`)
    s0 = s1
    await page.keyboard.down('Shift'); await page.keyboard.down('ArrowUp'); await page.waitForTimeout(600)
    await page.keyboard.up('ArrowUp'); await page.keyboard.up('Shift')
    await page.waitForTimeout(600)
    s1 = await st(page)
    check(dist3(s1.target, s0.target) > 3, `⇧Arrow pans (pivot moved ${dist3(s1.target, s0.target).toFixed(1)} m)`)

    // zoom readout
    const z0 = await page.textContent('.cam-zoom')
    await page.click('.camera-rail .cam-zoom-in')
    await page.waitForTimeout(700)
    const z1 = await page.textContent('.cam-zoom')
    check(parseInt(z1) > parseInt(z0), `zoom % reads ${z0} → ${z1}`)

    // ⌥1–8 go to the views
    const views = await page.evaluate(() => window.__twlt.camera.views())
    await page.keyboard.press('Alt+Digit3')
    await page.waitForTimeout(120)
    check((await st(page)).view === views[2], `⌥3 → ${(await st(page)).view}`)
    await settle(page)

    // a low pivot, tilted hard: the eye, the pivot and the line between them stay clear of the land
    for (const v of ['lakeshore', 'campfire', 'fog', 'forest']) {
      if (!views.includes(v)) continue
      await page.evaluate((v) => window.__twlt.camera.goToView(v), v)
      await settle(page); await page.waitForTimeout(300)
      await startRec(page)
      for (let i = 0; i < 4; i++) { await page.evaluate(() => window.__twlt.camera.panBy(0, -0.8)); await page.waitForTimeout(120) }
      await drag(page, 720, 300, 0, -420, 24) // tilt down to the ground and past it
      await page.waitForTimeout(500)
      await drag(page, 720, 300, 0, 520, 24) // and back up into the sky
      await page.waitForTimeout(500)
      await page.keyboard.down('KeyQ'); await page.waitForTimeout(1200); await page.keyboard.up('KeyQ')
      await page.waitForTimeout(500)
      await page.mouse.move(720, 450)
      await page.keyboard.down('Meta')
      for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, -260); await page.waitForTimeout(30) }
      await page.keyboard.up('Meta')
      await page.waitForTimeout(900)
      const r = await stopRec(page)
      check(r.minG >= 1.5, `${v}: eye stays ≥ 1.5 m above the land (min ${r.minG.toFixed(1)} over ${r.n} frames)`)
      check(r.minP >= 0.5, `${v}: pivot stays above the land (min ${r.minP.toFixed(1)})`)
      check(r.blocked <= Math.max(3, r.n * 0.02), `${v}: sight line clear of the land (${r.blocked}/${r.n} frames cut)`)
      await page.screenshot({ path: join(out, `low-pivot-${v}.png`) })
    }

    // beacons: visible from home, labelled on hover, click flies there
    await page.keyboard.press('Shift+KeyR'); await settle(page); await page.waitForTimeout(1800)
    const mk = await page.evaluate(() => window.__twlt.camera.markers())
    check(mk.on && mk.visible.length >= 3, `beacons from home: ${mk.visible.map((p) => p.id).join(', ')}`)
    await page.screenshot({ path: join(out, 'markers-home-dark.png') })
    const pin = await pickPin(page)
    check(!!pin, `a clickable beacon (${pin?.id})`)
    if (pin) {
      await page.mouse.move(pin.x, pin.y)
      await page.waitForTimeout(400)
      const label = await page.evaluate((id) => document.querySelector(`.poi[data-view="${id}"].is-hover .poi-label`)?.textContent ?? '', pin.id)
      check(label.length > 3, `hover label "${label}"`)
      await page.screenshot({ path: join(out, 'marker-hover-dark.png') })
      await page.mouse.click(pin.x, pin.y)
      await page.waitForTimeout(150)
      const s = await st(page)
      check(s.view === pin.id && s.travelling, `beacon click flies to ${pin.id} (view ${s.view})`)
      await settle(page)
      await page.screenshot({ path: join(out, `marker-arrived-${pin.id}.png`) })
    }
    // hidden in Director and during the tour; V toggles
    await page.keyboard.press('Shift+KeyR'); await settle(page); await page.waitForTimeout(800)
    await page.keyboard.press('KeyF'); await page.waitForTimeout(900)
    check((await page.evaluate(() => window.__twlt.camera.markers().visible.length)) === 0, 'beacons hidden in Director')
    await page.keyboard.press('KeyF'); await page.waitForTimeout(300)
    await page.keyboard.press('KeyT'); await page.waitForTimeout(900)
    check((await page.evaluate(() => window.__twlt.camera.markers().visible.length)) === 0, 'beacons hidden on the tour')
    await page.keyboard.press('KeyT'); await page.keyboard.press('Shift+KeyR'); await settle(page); await page.waitForTimeout(300)
    await page.keyboard.press('KeyV')
    await page.waitForTimeout(150)
    const off = await page.evaluate(() => ({ m: window.__twlt.camera.markers().on, v: document.documentElement.dataset.view, p: document.querySelector('.cam-marks').getAttribute('aria-pressed') }))
    await page.keyboard.press('KeyV')
    await page.waitForTimeout(150)
    const on = await page.evaluate(() => window.__twlt.camera.markers().on)
    check(!off.m && on && off.v !== '2d' && off.p === 'false', `V hides (${!off.m}) and shows (${on}) the beacons; the picture stays 3D`)

    // the shortcut sheet
    await page.keyboard.press('?')
    await page.waitForTimeout(350)
    const sheetOpen = await page.evaluate(() => document.querySelector('.key-sheet').classList.contains('is-open'))
    await page.screenshot({ path: join(out, 'shortcuts-dark.png') })
    const before = await st(page)
    await page.keyboard.press('KeyC')
    const swallowed = (await st(page)).view === before.view
    await page.keyboard.press('Escape')
    await page.waitForTimeout(300)
    const sheetClosed = await page.evaluate(() => !document.querySelector('.key-sheet').classList.contains('is-open'))
    check(sheetOpen && swallowed && sheetClosed, `? opens the sheet (${sheetOpen}), swallows page keys (${swallowed}), Esc closes it (${sheetClosed})`)
    const cs = await contrast(page, ['.ks-row dd', '.ks-groups h3', '.ks-row kbd', '.cam-tip'])
    console.log('dark contrast', JSON.stringify(cs))
    check(cs.every((c) => c.ratio === null || c.ratio >= 4.5), `dark contrast ${cs.map((c) => `${c.s} ${c.ratio}`).join(', ')}`)
    await shotChrome(page, 'dark')

    // every look's beacons at home (by day, and one at night)
    for (const look of LOOKS) {
      await page.evaluate((l) => window.__twlt.setLook(l, true), look)
      await page.waitForTimeout(1500)
      await page.mouse.move(1000, 700)
      await page.screenshot({ path: join(out, `markers-${look}-dark.png`) })
    }
    await page.evaluate(() => { window.__twlt.setLook('naturalist', true); window.__twlt.setTime(0.97) })
    await page.waitForTimeout(1500)
    await page.screenshot({ path: join(out, 'markers-naturalist-night.png') })
    check(errs.length === 0, `dark: console errors ${errs.slice(0, 3).join(' | ')}`)
    await ctx.close()
  }

  // ── desktop, light ──
  if (run('light')) {
    const { ctx, page, errs } = await open(b, { theme: 'light' })
    await page.mouse.move(720, 460)
    await page.hover('.camera-rail [data-tool="pan"]')
    await page.waitForTimeout(700)
    await page.screenshot({ path: join(out, 'rail-light-hover.png') })
    await page.mouse.move(1000, 700)
    await page.waitForTimeout(800)
    const pin = await pickPin(page)
    if (pin) { await page.mouse.move(pin.x, pin.y); await page.waitForTimeout(400) }
    await page.screenshot({ path: join(out, 'markers-home-light.png') })
    const pl = pin ? await contrast(page, [`.poi[data-view="${pin.id}"] .poi-label b`, `.poi[data-view="${pin.id}"] .poi-label span`]) : []
    await page.keyboard.press('?')
    await page.waitForTimeout(350)
    await page.screenshot({ path: join(out, 'shortcuts-light.png') })
    const cs = [...pl, ...(await contrast(page, ['.ks-row dd', '.ks-groups h3', '.ks-row kbd']))]
    console.log('light contrast', JSON.stringify(cs))
    check(cs.every((c) => c.ratio === null || c.ratio >= 4.5), `light contrast ${cs.map((c) => `${c.s.split(' ').slice(-2).join(' ')} ${c.ratio}`).join(', ')}`)
    await page.keyboard.press('Escape')
    await shotChrome(page, 'light')
    for (const look of ['naturalist', 'sumi', 'topo', 'benday']) {
      await page.evaluate((l) => window.__twlt.setLook(l, true), look)
      await page.waitForTimeout(1500)
      await page.screenshot({ path: join(out, `markers-${look}-light.png`) })
    }
    check(errs.length === 0, `light: console errors ${errs.slice(0, 3).join(' | ')}`)
    await ctx.close()
  }

  // ── mobile, touch ──
  if (run('mobile')) {
    const { ctx, page, errs } = await open(b, { viewport: { width: 390, height: 844 }, touch: true })
    await page.waitForTimeout(3200)
    const awake = await page.evaluate(() => !document.querySelector('.camera-rail').classList.contains('is-asleep'))
    check(awake, 'touch: the rail stays awake')
    const cdp = await ctx.newCDPSession(page)
    const touch = async (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })
    const s0 = await st(page)
    await touch('touchStart', [[220, 520]])
    for (let i = 1; i <= 12; i++) { await touch('touchMove', [[220 + i * 10, 520]]); await page.waitForTimeout(16) }
    await touch('touchEnd', [])
    await page.waitForTimeout(700)
    const s1 = await st(page)
    check(Math.abs(yawOf(s1) - yawOf(s0)) > 0.03, `touch drag looks around (yaw Δ ${(yawOf(s1) - yawOf(s0)).toFixed(2)})`)
    // two fingers moving together pan (up)
    const s2 = await st(page)
    await touch('touchStart', [[170, 600], [250, 600]])
    for (let i = 1; i <= 12; i++) { await touch('touchMove', [[170, 600 - i * 12], [250, 600 - i * 12]]); await page.waitForTimeout(16) }
    await touch('touchEnd', [])
    await page.waitForTimeout(700)
    const s3 = await st(page)
    check(dist3(s2.target, s3.target) > 1, `two-finger drag pans (pivot moved ${dist3(s2.target, s3.target).toFixed(1)} m)`)
    await page.screenshot({ path: join(out, 'mobile-dark.png') })
    await page.evaluate(() => window.__twlt.camera.resetView())
    await settle(page); await page.waitForTimeout(1200)
    const pin = await pickPin(page)
    if (pin) {
      await page.touchscreen.tap(pin.x, pin.y)
      await page.waitForTimeout(200)
      check((await st(page)).view === pin.id, `touch: tapping a beacon flies to ${pin.id}`)
    } else console.log('note: no beacon clear of the chrome on a phone at home')
    await page.screenshot({ path: join(out, 'mobile-markers.png') })
    check(errs.length === 0, `mobile: console errors ${errs.slice(0, 3).join(' | ')}`)
    await ctx.close()
  }

  // ── reduced motion ──
  if (run('reduced')) {
    const { ctx, page, errs } = await open(b, { reduced: true })
    await page.mouse.move(720, 460)
    const tr = await page.evaluate(() => ['.cam-tip', '.key-sheet', '.camera-rail'].map((s) => getComputedStyle(document.querySelector(s)).transitionDuration))
    check(tr.every((d) => d.split(',').every((x) => parseFloat(x) === 0)), `reduced motion: no transitions (${tr.join(' | ')})`)
    const mk = await page.evaluate(() => window.__twlt.camera.markers().visible.map((p) => p.alpha))
    check(mk.length > 0 && mk.every((a) => a > 0.5), `reduced motion: beacons appear without a fade (${mk.join(', ')})`)
    await page.evaluate(() => window.__twlt.camera.goToView('peak'))
    await settle(page)
    check(!(await st(page)).travelling, 'reduced motion: a view arrives')
    await page.screenshot({ path: join(out, 'reduced-motion.png') })
    check(errs.length === 0, `reduced: console errors ${errs.slice(0, 3).join(' | ')}`)
    await ctx.close()
  }

  // ── saved views: ⌥-click, the armed tool, the API; reload; goSaved; delete; links; drags; the sky ──
  if (run('saved')) {
    const { ctx, page, errs } = await open(b)
    const n = () => page.evaluate(() => window.__twlt.camera.savedViews().length)
    // a land pixel well clear of the chrome: scan the lower middle of the frame for one the rig can pick
    const landAt = (xs, ys) => page.evaluate(([xs, ys]) => {
      for (const y of ys) for (const x of xs) {
        const el = document.elementFromPoint(x, y)
        if (el?.id === 'canvas' && window.__twlt.camera.pick(x, y)) return [x, y]
      }
      return null
    }, [xs, ys])
    const skyAt = () => page.evaluate(() => {
      for (let y = 70; y < 520; y += 25) for (let x = 300; x <= 1300; x += 80) {
        if (document.elementFromPoint(x, y)?.id === 'canvas' && !window.__twlt.camera.pick(x, y)) return [x, y]
      }
      return null
    })
    check((await n()) === 0, 'saved: starts with no views')
    // 1 · ⌥-click, no tool armed
    const p1 = await landAt([760, 820, 700, 900], [640, 600, 680, 560])
    check(!!p1, `saved: a land point to ⌥-click ${p1}`)
    if (p1) {
      await page.mouse.move(p1[0], p1[1])
      await page.keyboard.down('Alt')
      await page.mouse.click(p1[0], p1[1])
      await page.keyboard.up('Alt')
      await settle(page)
      check((await n()) === 1, `saved: ⌥-click keeps a view (${await n()})`)
      const s = await st(page)
      check(!!s.saved && !s.travelling, `saved: the camera glided to it (${s.saved})`)
      await page.screenshot({ path: join(out, 'saved-alt-click.png') })
    }
    // 2 · the armed tool (B): crosshair + reticle, a click saves, the tool disarms
    await page.keyboard.press('b')
    const armed = await page.evaluate(() => ({ tool: window.__twlt.camera.state().tool, hand: document.getElementById('canvas').dataset.hand, pressed: document.querySelector('.cam-save')?.getAttribute('aria-checked') }))
    check(armed.tool === 'save' && armed.hand === 'save' && armed.pressed === 'true', `saved: B arms Save (${JSON.stringify(armed)})`)
    const p2 = await landAt([600, 680, 980, 1080], [560, 620, 700, 520])
    if (p2) {
      await page.mouse.move(p2[0] - 30, p2[1] - 10)
      await page.mouse.move(p2[0], p2[1], { steps: 4 })
      await page.waitForTimeout(250)
      const ret = await page.evaluate(() => { const r = document.querySelector('.save-reticle'); return { on: r.classList.contains('on'), sky: r.classList.contains('is-sky'), label: r.textContent } })
      check(ret.on && !ret.sky, `saved: the reticle sits on the land "${ret.label}"`)
      await page.screenshot({ path: join(out, 'saved-armed-reticle.png') })
      // a drag while armed never saves
      await drag(page, p2[0], p2[1], 140, 30)
      await page.waitForTimeout(400)
      check((await n()) === 1, `saved: a drag while armed never saves (${await n()})`)
      check((await st(page)).tool === 'save', 'saved: still armed after the drag')
      // the sky is refused with a shake
      // a framed saved view looks down at its land, so turn to the valley (and its sky) first
      await page.evaluate(() => window.__twlt.camera.goToView('valley', { instant: true }))
      await page.waitForTimeout(600)
      if ((await st(page)).tool !== 'save') await page.keyboard.press('b')
      const sky = await skyAt()
      if (sky) {
        await page.mouse.click(sky[0], sky[1])
        const shook = await page.evaluate(() => ['.save-reticle', '.cam-save'].map((q) => document.querySelector(q).classList.contains('is-shake')))
        await page.waitForTimeout(80)
        await page.screenshot({ path: join(out, 'saved-sky-refused.png') })
        check((await n()) === 1 && shook.every(Boolean), `saved: a sky click is refused with a shake (${shook}, n ${await n()})`)
      } else check(false, 'saved: found a sky pixel to refuse')
      const p2b = (await landAt([p2[0], 760, 640, 900], [p2[1], 600, 660, 560]))
      await page.mouse.click(p2b[0], p2b[1])
      await settle(page)
      check((await n()) === 2 && (await st(page)).tool === 'look', `saved: an armed click saves and disarms (${await n()}, ${(await st(page)).tool})`)
    } else check(false, 'saved: a land point for the armed tool')
    // a plain drag with ⌥ held looks around, never saves
    await page.keyboard.down('Alt')
    await drag(page, 760, 560, -160, 0)
    await page.keyboard.up('Alt')
    await page.waitForTimeout(400)
    check((await n()) === 2, `saved: an ⌥-drag never saves (${await n()})`)
    // 3 · the API, into the forest's edge
    const v3 = await page.evaluate(() => { const y = window.__twlt.heightAt(560, 820); return window.__twlt.camera.saveViewAt(560, y, 820) })
    await settle(page)
    check((await n()) === 3 && /forest|view/i.test(v3.name), `saved: saveViewAt → "${v3.name}"`)
    // the poses come back exactly (instant), and every view is framed: the point in the frame, the sight line clear
    const list = await page.evaluate(() => window.__twlt.camera.savedViews())
    let worst = 0, framed = 0
    for (const v of list) {
      await page.evaluate((id) => window.__twlt.camera.goSaved(id, true), v.id)
      await page.waitForTimeout(350)
      const s = await st(page)
      worst = Math.max(worst, dist3(s.eye, v.eye), dist3(s.target, v.target))
      const inFrame = await page.evaluate((at) => {
        const r = window.__twlt.camera.project?.(at[0], at[1], at[2])
        return r ? r.x > 0.05 && r.x < 0.95 && r.y > 0.05 && r.y < 0.95 && r.z < 1 : true
      }, v.at)
      if (inFrame) framed++
    }
    check(worst < 1, `saved: goSaved restores each pose (worst ${worst.toFixed(2)} m)`)
    check(framed === list.length, `saved: each saved point is in frame (${framed}/${list.length})`)
    // the card: rename, the list, contrast
    await page.mouse.move(40, 450)
    await page.waitForTimeout(250)
    await page.click('.cam-yours')
    await page.waitForTimeout(300)
    const card = await page.evaluate(() => { const c = document.getElementById('cam-yours-card'); return { open: !c.hidden, rows: c.querySelectorAll('.cam-yours-row').length } })
    check(card.open && card.rows === 3, `saved: Your views card lists 3 (${JSON.stringify(card)})`)
    await page.screenshot({ path: join(out, 'saved-card-dark.png') })
    const cs = await contrast(page, ['.cam-yours-name', '.cam-yours-n', '.cam-yours-act span', '.cam-yours-head span'])
    check(cs.every((c) => c.ratio === null || c.ratio >= 4.5), `saved: card contrast (dark) ${cs.map((c) => `${c.s} ${c.ratio}`).join(', ')}`)
    // rename the first through the card (F2 / the pencil), then Enter
    await page.hover('.cam-yours-row')
    await page.click('.cam-yours-row [data-rename]')
    await page.waitForTimeout(100)
    const hasInput = await page.evaluate(() => document.activeElement?.classList.contains('cam-yours-input'))
    if (hasInput) { await page.keyboard.press('Meta+A'); await page.keyboard.type('Morning light'); await page.keyboard.press('Enter') }
    await page.waitForTimeout(150)
    const renamed = await page.evaluate(() => window.__twlt.camera.savedViews()[0].name)
    check(hasInput && renamed === 'Morning light', `saved: rename in the card → "${renamed}"`)
    await page.keyboard.press('Escape')
    // reload: all three come back, goSaved glides to the same pose
    const before = await page.evaluate(() => window.__twlt.camera.savedViews())
    await page.reload({ waitUntil: 'load' })
    await page.waitForFunction(() => window.__twlt?.ready?.() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 90000 })
    await page.evaluate(() => { window.__twlt.setPaused(true); window.__twlt.setTime(0.42) })
    await page.waitForTimeout(1200)
    const after = await page.evaluate(() => window.__twlt.camera.savedViews())
    check(JSON.stringify(after) === JSON.stringify(before), `saved: reload restores ${after.length} views verbatim`)
    await page.evaluate((id) => window.__twlt.camera.goSaved(id), after[1].id)
    await page.waitForTimeout(200)
    check((await st(page)).travelling, 'saved: goSaved glides (no cut)')
    await settle(page)
    const sg = await st(page)
    const dg = Math.max(dist3(sg.eye, after[1].eye), dist3(sg.target, after[1].target))
    check(dg < 1, `saved: after reload goSaved lands on the stored pose (${dg.toFixed(2)} m)`)
    // the beacon of the view you stand in hides itself, so look back over the valley for the rest
    await page.evaluate(() => window.__twlt.camera.goToView('valley', { instant: true }))
    await page.waitForTimeout(1500)
    const mine = await page.evaluate(() => window.__twlt.camera.markers().visible.filter((p) => p.mine).length)
    await page.screenshot({ path: join(out, 'saved-restored-beacons.png') })
    await page.evaluate((id) => window.__twlt.camera.goSaved(id, true), after[1].id)
    await page.waitForTimeout(300)
    check(mine >= 1, `saved: your beacons stand in the valley (${mine} visible)`)
    // the link: ?view=@… opens the same orbit
    const link = await page.evaluate(() => window.__twlt.camera.link())
    const sl = await st(page)
    await page.goto(BASE + `?view=${encodeURIComponent(link)}`, { waitUntil: 'load' })
    await page.waitForFunction(() => window.__twlt?.ready?.() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 90000 })
    await page.waitForTimeout(800)
    const sk = await st(page)
    check(dist3(sk.eye, sl.eye) < 2 && dist3(sk.target, sl.target) < 2, `saved: ?view=${link} reopens the view (${dist3(sk.eye, sl.eye).toFixed(2)} m)`)
    // delete: through the card's bin
    await page.mouse.move(40, 450)
    await page.waitForTimeout(250)
    await page.click('.cam-yours')
    await page.waitForTimeout(250)
    await page.hover('.cam-yours-row:last-child')
    await page.click('.cam-yours-row:last-child [data-del]')
    await page.waitForTimeout(200)
    check((await n()) === 2, `saved: delete removes one (${await n()} left)`)
    await page.keyboard.press('Escape')
    check(errs.length === 0, `saved: console errors ${errs.slice(0, 3).join(' | ')}`)
    await ctx.close()

    // light theme: the card and the beacons hold contrast
    {
      const { ctx, page, errs } = await open(b, { theme: 'light' })
      await page.evaluate(() => { const y = window.__twlt.heightAt(-330, 120); window.__twlt.camera.saveViewAt(-330, y, 120, { instant: true }); window.__twlt.camera.saveView('As it stands') })
      await page.mouse.move(40, 450)
      await page.waitForTimeout(250)
      await page.click('.cam-yours')
      await page.waitForTimeout(300)
      await page.screenshot({ path: join(out, 'saved-card-light.png') })
      const cs = await contrast(page, ['.cam-yours-name', '.cam-yours-n', '.cam-yours-act span', '.cam-yours-head span'])
      check(cs.every((c) => c.ratio === null || c.ratio >= 4.5), `saved: card contrast (light) ${cs.map((c) => `${c.s} ${c.ratio}`).join(', ')}`)
      check(errs.length === 0, `saved light: console errors ${errs.slice(0, 3).join(' | ')}`)
      await ctx.close()
    }
    // touch: tap Save on the rail, then a still long-press saves; a moving press does not
    {
      const { ctx, page, errs } = await open(b, { viewport: { width: 390, height: 844 }, touch: true })
      const cdp = await ctx.newCDPSession(page)
      const touch = async (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], id) => ({ x, y, id })) })
      await page.evaluate(() => window.__twlt.camera.setTool('save'))
      const pt = await page.evaluate(() => { for (let y = 560; y < 760; y += 20) for (const x of [200, 240, 280, 160]) if (document.elementFromPoint(x, y)?.id === 'canvas' && window.__twlt.camera.pick(x, y)) return [x, y]; return null })
      if (pt) {
        await touch('touchStart', [pt])
        for (let i = 1; i <= 8; i++) { await touch('touchMove', [[pt[0] + i * 12, pt[1]]]); await page.waitForTimeout(40) }
        await page.waitForTimeout(600)
        await touch('touchEnd', [])
        await page.waitForTimeout(300)
        check((await page.evaluate(() => window.__twlt.camera.savedViews().length)) === 0, 'touch: a moving press never saves')
        await page.evaluate(() => window.__twlt.camera.setTool('save'))
        await touch('touchStart', [pt])
        await page.waitForTimeout(260)
        await page.screenshot({ path: join(out, 'saved-touch-press.png') })
        await page.waitForTimeout(500)
        await touch('touchEnd', [])
        await settle(page)
        check((await page.evaluate(() => window.__twlt.camera.savedViews().length)) === 1, 'touch: a still long-press while armed saves')
        await page.screenshot({ path: join(out, 'saved-touch.png') })
      } else check(false, 'touch: a land point to press')
      check(errs.length === 0, `saved touch: console errors ${errs.slice(0, 3).join(' | ')}`)
      await ctx.close()
    }
    // reduced motion: saving cuts, never glides
    {
      const { ctx, page, errs } = await open(b, { reduced: true })
      await page.evaluate(() => { const y = window.__twlt.heightAt(180, -1300); window.__twlt.camera.saveViewAt(180, y, -1300) })
      await page.waitForTimeout(120)
      check(!(await st(page)).travelling, 'reduced motion: saving a view cuts')
      check(errs.length === 0, `saved reduced: console errors ${errs.slice(0, 3).join(' | ')}`)
      await ctx.close()
    }
  }

  // ── the forest: soft obstacles let a hand walk in; strict refuses ──
  if (run('forest')) {
    const { ctx, page, errs } = await open(b)
    check((await st(page)).avoid === 'soft', `forest: obstacles default to soft (${(await st(page)).avoid})`)
    // from above the forest, look down into a stand and dolly in like a hand would (⌘-scroll steps)
    const into = async () => {
      await page.evaluate(() => window.__twlt.camera.goToView('forest', { instant: true }))
      await page.waitForTimeout(500)
      await page.evaluate(() => { const y = window.__twlt.heightAt(560, 820); window.__twlt.camera.saveViewAt(560, y + 4, 820, { instant: true, name: 'cc-forest' }) })
      await page.waitForTimeout(600)
      const trail = []
      for (let i = 0; i < 40; i++) {
        await page.evaluate(() => window.__twlt.camera.dollyBy(14))
        await page.waitForTimeout(70)
        const s = await st(page)
        trail.push(s.ground)
        if (s.underCanopy && s.ground < 4) break
      }
      await page.waitForTimeout(900)
      return { s: await st(page), trail }
    }
    const { s: sf, trail } = await into()
    check(sf.underCanopy && sf.canopy > 4, `forest: soft dolly ends among the trees (under a ${sf.canopy} m canopy, ${sf.ground} m up)`)
    check(sf.ground >= 1.2 && Math.min(...trail) >= 1, `forest: the eye stays above the ground (now ${sf.ground} m, min ${Math.min(...trail)} m)`)
    // no snap-back: holding still for 2 s under the canopy, the eye does not leave
    await page.waitForTimeout(2000)
    const sh = await st(page)
    check(sh.underCanopy && dist3(sh.eye, sf.eye) < 1.5, `forest: no snap-back (drift ${dist3(sh.eye, sf.eye).toFixed(2)} m)`)
    // fps under the canopy (time running, the camera still) and a slow look-around: no black or flicker frames
    await page.evaluate(() => window.__twlt.setPaused(false))
    const fps = await page.evaluate(() => new Promise((res) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else res(Math.round((n * 1000) / (performance.now() - t0))) }; requestAnimationFrame(f) }))
    const q = await page.evaluate(() => window.__twlt.quality())
    console.log(`INFO forest: ${fps} fps under the canopy (headless, quality ${q})`)
    await page.evaluate(() => window.__twlt.setPaused(true))
    await page.screenshot({ path: join(out, 'forest-1-under-canopy.png') })
    const sizes = []
    await page.mouse.move(720, 450)
    await page.mouse.down()
    for (let i = 1; i <= 10; i++) {
      await page.mouse.move(720 + i * 14, 450 - i * 3)
      await page.waitForTimeout(60)
      sizes.push((await page.screenshot({ type: 'jpeg', quality: 60 })).length)
    }
    await page.mouse.up()
    await page.waitForTimeout(500)
    const med = [...sizes].sort((a, b) => a - b)[5]
    check(Math.min(...sizes) > med * 0.5 && Math.min(...sizes) > 25000, `forest: steady frames looking around under the canopy (min ${Math.min(...sizes)} / median ${med} bytes)`)
    await page.screenshot({ path: join(out, 'forest-2-look-around.png') })
    await page.evaluate(() => window.__twlt.setTime(0.02))
    await page.waitForTimeout(900)
    await page.screenshot({ path: join(out, 'forest-3-night.png') })
    await page.evaluate(() => window.__twlt.setTime(0.27))
    await page.waitForTimeout(900)
    await page.screenshot({ path: join(out, 'forest-4-dawn.png') })
    await page.evaluate(() => window.__twlt.setTime(0.42))
    for (const [shader, mode] of [['pop', '3d'], ['wash', '3d'], ['plein', '3d'], ['cel', '2d']]) {
      const okShader = await page.evaluate(([sh, m]) => { try { window.__twlt.setShader(sh); window.__twlt.setShaderMode(m); return true } catch { return false } }, [shader, mode])
      if (!okShader) continue
      await page.waitForTimeout(900)
      const sz = (await page.screenshot({ path: join(out, `forest-shader-${shader}-${mode}.png`) })).length
      check(sz > 60000, `forest: ${shader} (${mode}) renders under the canopy (${sz} bytes)`)
    }
    await page.evaluate(() => { window.__twlt.setShader('original'); window.__twlt.setShaderMode('3d') })
    // switching to strict while inside lifts the camera out smoothly (no jump frame)
    await page.evaluate(() => window.__twlt.camera.setAvoid('strict'))
    const ys = await page.evaluate(() => new Promise((res) => { const a = []; const f = () => { a.push(window.__twlt.camera.state().eye[1]); if (a.length < 90) requestAnimationFrame(f); else res(a) }; requestAnimationFrame(f) }))
    let jump = 0
    for (let i = 1; i < ys.length; i++) jump = Math.max(jump, Math.abs(ys[i] - ys[i - 1]))
    const so = await st(page)
    check(!so.underCanopy && jump < 4, `forest: strict lifts out smoothly (largest step ${jump.toFixed(2)} m, now ${so.ground} m up)`)
    // strict: the same dolly is refused — the camera stays over the canopy
    const { s: ss } = await into()
    check(!ss.underCanopy, `forest: strict refuses the forest (${ss.ground} m up over a ${ss.canopy} m canopy)`)
    await page.screenshot({ path: join(out, 'forest-5-strict.png') })
    // the rail's Obstacles button cycles soft → strict → off and says so
    await page.evaluate(() => window.__twlt.camera.setAvoid('soft'))
    await page.mouse.move(40, 450)
    await page.waitForTimeout(250)
    await page.click('.cam-avoid')
    const a1 = (await st(page)).avoid
    await page.keyboard.press('o')
    const a2 = (await st(page)).avoid
    await page.keyboard.press('o')
    const a3 = (await st(page)).avoid
    const stored = await page.evaluate(() => localStorage.getItem('twlt-camera-avoid'))
    check(a1 === 'strict' && a2 === 'off' && a3 === 'soft' && stored === 'soft', `forest: Obstacles cycles ${a1} → ${a2} → ${a3}, persisted "${stored}"`)
    await page.screenshot({ path: join(out, 'forest-rail-obstacles.png') })
    check(errs.length === 0, `forest: console errors ${errs.slice(0, 3).join(' | ')}`)
    await ctx.close()
  }

  // ── trails, Walk and Fly: deterministic paths, landing and lift-off, interrupts, slopes, trunks, water ──
  if (run('nav')) {
    const navOut = join(site, '.scratch/trails')
    mkdirSync(navOut, { recursive: true })
    const { ctx, page, errs } = await open(b)
    const ns = async () => (await st(page)).nav
    const navSettle = (ms = 9000, pg = page) => pg.waitForFunction(() => !window.__twlt.camera.state().nav?.transitioning, null, { timeout: ms }).catch(() => {})
    const hold = async (key, ms) => { await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key) }
    // frame-by-frame eye heights over the land (and the largest single step) for a stretch of time
    const sample = (frames, pg = page) => pg.evaluate((n) => new Promise((res) => {
      const a = []; const f = () => { const s = window.__twlt.camera.state(); a.push({ e: s.eye, g: s.ground, a: s.nav?.agl ?? s.ground, t: s.nav?.transitioning ?? false }); if (a.length < n) requestAnimationFrame(f); else res(a) }; requestAnimationFrame(f)
    }), frames)
    const angD = (a, b) => Math.abs(((a - b) % (Math.PI * 2) + Math.PI * 3) % (Math.PI * 2) - Math.PI)
    const maxStep = (a) => { let m = 0; for (let i = 1; i < a.length; i++) m = Math.max(m, dist3(a[i].e, a[i - 1].e)); return m }

    // trails: 3–5, named, on the land, and the same for the same seed
    const trails = await page.evaluate(() => window.__twlt.trails())
    check(trails.length >= 3 && trails.length <= 5 && trails.every((t) => t.name && t.to && t.length > 100), `trails: ${trails.length} named trails (${trails.map((t) => `${t.name} ${Math.round(t.length)} m → ${t.to}`).join('; ')})`)
    const off = await page.evaluate((ts) => { let m = 0; for (const t of ts) for (const [x, y, z] of t.points) m = Math.max(m, Math.abs(y - Math.max(window.__twlt.heightAt(x, z), -0.6))); return m }, trails)
    check(off < 0.8, `trails: the paths lie on the land (worst ${off.toFixed(2)} m off)`)
    // grade along the path over 8 m: mostly gentle; short steep pitches allowed, never a cliff
    const grade = trails.map((t) => { const g = []; for (let i = 4; i < t.points.length; i++) g.push(Math.abs(t.points[i][1] - t.points[i - 4][1]) / 8); g.sort((a, b) => a - b); return [Math.round(g[Math.floor(g.length * 0.9)] * 100), Math.round(g.at(-1) * 100)] })
    check(grade.every(([p90, mx]) => p90 <= 40 && mx <= 65), `trails: walkable grades, p90 / steepest 8 m (${grade.map((g) => g.join('/')).join(', ')} %)`)
    const sig = (ts) => JSON.stringify(ts.map((t) => [t.name, Math.round(t.length * 10), t.points.length, t.points.filter((_, i) => i % 25 === 0).map((p) => p.map((v) => Math.round(v * 10)))]))
    await page.evaluate(() => window.__twlt.regenerate(4242))
    const other = await page.evaluate(() => window.__twlt.trails())
    await page.evaluate(() => window.__twlt.regenerate(1337))
    const again = await page.evaluate(() => window.__twlt.trails())
    check(sig(again) === sig(trails) && sig(other) !== sig(trails) && other.length >= 3, `trails: deterministic from the seed (1337 twice identical; 4242 differs with ${other.length})`)
    await page.waitForTimeout(800)

    // landing: Free → Walk descends to the ground under the view, easing to the horizon, no jump frame
    await page.evaluate(() => window.__twlt.camera.goToView('lakeshore', { instant: true }))
    await page.waitForTimeout(500)
    await page.evaluate(() => window.__twlt.camera.setMode('walk'))
    const land = await sample(40)
    check(land.some((f) => f.t), 'walk: entering Walk is a transition, not a cut')
    await page.screenshot({ path: join(navOut, 'transition-landing.png') })
    await navSettle()
    const land2 = await sample(30)
    const w0 = await ns()
    check(w0 && !w0.transitioning && w0.agl > 1.3 && w0.agl < 2.2 && Math.abs(w0.pitch) < 0.25, `walk: lands at eye height looking at the horizon (${w0?.agl} m, pitch ${w0?.pitch})`)
    check(maxStep(land) < 40 && maxStep(land2) < 0.5, `walk: the landing glides (largest step ${maxStep(land).toFixed(1)} m in flight, ${maxStep(land2).toFixed(2)} m standing)`)
    check(land.concat(land2).every((f) => f.g > 1), 'walk: the eye never dips under the land on the way down')

    // walking: W goes forward, the eye rides the ground without jitter
    const p0 = (await st(page)).eye
    await page.keyboard.down('w')
    const walkF = await sample(90)
    await page.keyboard.up('w')
    const p1 = (await st(page)).eye
    const moved = Math.hypot(p1[0] - p0[0], p1[2] - p0[2])
    check(moved > 3, `walk: W walks forward (${moved.toFixed(1)} m in ~1.5 s)`)
    // eye over the bed (in the shallows the water surface is higher than the ground the walker stands on)
    const agls = walkF.slice(20).map((f) => f.a)
    let jit = 0
    for (let i = 2; i < agls.length; i++) jit = Math.max(jit, Math.abs(agls[i] - 2 * agls[i - 1] + agls[i - 2]))
    check(Math.min(...agls) > 1.2 && Math.max(...agls) < 2.4 && jit < 0.3, `walk: the eye follows the ground smoothly (${Math.min(...agls).toFixed(2)}–${Math.max(...agls).toFixed(2)} m, jerk ${jit.toFixed(2)})`)
    const yaw0 = (await ns()).yaw
    await hold('ArrowLeft', 500)
    check((await ns()).yaw > yaw0 + 0.3, 'walk: ← turns left')
    const typed = await page.evaluate(() => { const i = document.createElement('input'); i.id = 'cc-typing'; i.style.cssText = 'position:fixed;left:50%;top:10px;z-index:99'; document.body.append(i); i.focus(); return true })
    const q0 = (await st(page)).eye
    if (typed) { await hold('w', 500); await page.keyboard.type('wasd') }
    const q1 = (await st(page)).eye
    check(dist3(q0, q1) < 0.2, `walk: W A S D do nothing while typing (moved ${dist3(q0, q1).toFixed(2)} m)`)
    await page.evaluate(() => document.getElementById('cc-typing')?.remove())
    const sh0 = await page.evaluate(() => window.__twlt.shader())
    await page.keyboard.press('s')
    check((await page.evaluate(() => window.__twlt.shader())) === sh0, 'walk: S steps back and leaves the shader alone')

    // the slope limit: walk at the steepest face near a walkable foot; the walker never stands on a cliff
    const foot = await page.evaluate(() => {
      const H = (x, z) => window.__twlt.heightAt(x, z)
      const sl = (x, z) => Math.hypot(H(x + 1, z) - H(x - 1, z), H(x, z + 1) - H(x, z - 1)) / 2
      let best = null
      for (let x = -1800; x <= 1800; x += 30) for (let z = -1800; z <= 1800; z += 30) {
        if (H(x, z) < 1 || sl(x, z) > 0.3) continue
        for (let a = 0; a < 8; a++) {
          const dx = Math.cos(a * Math.PI / 4), dz = Math.sin(a * Math.PI / 4)
          const s = sl(x + dx * 18, z + dz * 18)
          if (s > 1.3 && H(x + dx * 18, z + dz * 18) > H(x, z) + 6 && (!best || s > best.s)) best = { x, z, dx, dz, s }
        }
      }
      return best
    })
    if (foot) {
      // land at the foot (from Free, walkTo lands rather than walks)
      await page.evaluate(({ x, z }) => { window.__twlt.camera.setMode('free'); window.__twlt.camera.walkTo(x, z) }, foot)
      await page.waitForTimeout(200); await navSettle(15000)
      // face up the slope and push into it for 4 s
      const g0 = (await st(page)).eye
      const yawNow = (await ns()).yaw
      const want = Math.atan2(-foot.dx, -foot.dz)
      const dy = ((want - yawNow + Math.PI * 3) % (Math.PI * 2)) - Math.PI
      await hold(dy > 0 ? 'ArrowLeft' : 'ArrowRight', Math.min(Math.abs(dy) / 1.5 * 1000, 2200))
      const slopes = []
      await page.keyboard.down('Shift'); await page.keyboard.down('w')
      for (let i = 0; i < 20; i++) { await page.waitForTimeout(200); slopes.push((await ns()).slope) }
      await page.keyboard.up('w'); await page.keyboard.up('Shift')
      const g1 = (await st(page)).eye
      await page.screenshot({ path: join(navOut, 'walk-slope-limit.png') })
      const face = [foot.x + foot.dx * 18, foot.z + foot.dz * 18]
      const d0 = Math.hypot(g0[0] - face[0], g0[2] - face[1]), d1 = Math.hypot(g1[0] - face[0], g1[2] - face[1])
      check(d0 < 24 && d1 < d0 - 4, `walk: the walker reached the foot and pressed toward the face (${d0.toFixed(1)} → ${d1.toFixed(1)} m from it)`)
      check(Math.max(...slopes) < 1.15, `walk: the slope limit holds at a ${foot.s.toFixed(2)} face (steepest stood on ${Math.max(...slopes).toFixed(2)}, climbed ${(g1[1] - g0[1]).toFixed(1)} m)`)
    } else check(false, 'walk: found a steep face to test the slope limit')

    // trunks: walk straight at the nearest tree; the walker steps round it, never into it
    // a tree along the Forest Walk with a level, clear spot a few metres off it
    const pick = await page.evaluate(() => {
      const H = window.__twlt.heightAt, near = window.__twlt.camera.obstacleNear
      const sl = (x, z) => Math.hypot(H(x + 1, z) - H(x - 1, z), H(x, z + 1) - H(x, z - 1)) / 2
      const pts = window.__twlt.trails().flatMap((t) => t.points.filter((_, i) => i % 10 === 0))
      for (const [px, , pz] of pts) {
        const o = near(px, pz)
        if (!o || o.r > 3 || H(o.x, o.z) < 1) continue
        for (const d of [6, 8, 11]) for (let a = 0; a < 16; a++) {
          const x = o.x + Math.cos(a * Math.PI / 8) * d, z = o.z + Math.sin(a * Math.PI / 8) * d
          const n = near(x, z)
          if (H(x, z) > 1 && sl(x, z) < 0.4 && n && n.x === o.x && n.z === o.z) return { tree: o, start: [x, z] }
        }
      }
      return null
    })
    const tree = pick?.tree
    if (tree) {
      const start = pick.start
      if (start) {
        await page.evaluate(([x, z]) => { window.__twlt.camera.setMode('free'); window.__twlt.camera.walkTo(x, z) }, start)
        await page.waitForTimeout(200); await navSettle(15000)
        await page.evaluate((o) => window.__twlt.camera.walkTo(o.x, o.z), tree)
        let minD = 1e9
        for (let i = 0; i < 30; i++) { await page.waitForTimeout(150); const e = (await st(page)).eye; minD = Math.min(minD, Math.hypot(e[0] - tree.x, e[2] - tree.z)) }
        await page.evaluate(() => window.__twlt.camera.stopWalking())
        await page.screenshot({ path: join(navOut, 'walk-trunk.png') })
        check(minD >= tree.r - 0.05, `walk: a trunk or boulder holds the walker off (closest ${minD.toFixed(2)} m, radius ${tree.r.toFixed(2)} m)`)
      } else check(false, 'walk: a clear spot beside a tree')
    } else check(false, 'walk: found a tree')

    // water: walking at the lake stops at wading depth
    const lake = await page.evaluate(() => { let best = null; for (let x = -1800; x <= 1800; x += 40) for (let z = -1800; z <= 1800; z += 40) { const h = window.__twlt.heightAt(x, z); if (h < -4 && (!best || h < best.h)) best = { x, z, h } } return best })
    if (lake) {
      // land on the shore a stone's throw from the deep water
      const shore = await page.evaluate((l) => {
        const H = window.__twlt.heightAt; let best = null
        for (let a = 0; a < 32; a++) { const dx = Math.cos(a * Math.PI / 16), dz = Math.sin(a * Math.PI / 16)
          for (let r = 0; r < 900; r += 3) { const x = l.x + dx * r, z = l.z + dz * r; if (H(x, z) > 0.4) { if (!best || r < best.r) best = { x: x + dx * 6, z: z + dz * 6, r }; break } } }
        return best
      }, lake)
      await page.evaluate(({ x, z }) => { window.__twlt.camera.setMode('free'); window.__twlt.camera.walkTo(x, z) }, shore)
      await page.waitForTimeout(200); await navSettle(15000)
      const s0 = await st(page)
      // walk straight at the deepest point for 6 s with the keys (the autopilot already refuses deep water)
      await page.evaluate(() => window.__twlt.camera.stopWalking())
      const yawNow = (await ns()).yaw, e = s0.eye
      const want = Math.atan2(-(lake.x - e[0]), -(lake.z - e[2]))
      const dy = ((want - yawNow + Math.PI * 3) % (Math.PI * 2)) - Math.PI
      await hold(dy > 0 ? 'ArrowLeft' : 'ArrowRight', Math.min(Math.abs(dy) / 1.5 * 1000, 2200))
      await page.keyboard.down('Shift'); await page.keyboard.down('w'); await page.waitForTimeout(6000); await page.keyboard.up('w'); await page.keyboard.up('Shift')
      const e1 = (await st(page)).eye
      const bed = await page.evaluate(([x, z]) => window.__twlt.heightAt(x, z), [e1[0], e1[2]])
      await page.screenshot({ path: join(navOut, 'walk-shore.png') })
      check(bed > -0.6 && bed < 0.3, `walk: walks into the shallows, no deeper than wading (bed under the walker ${bed.toFixed(2)} m)`)
    } else check(false, 'walk: found the lake')

    // follow a trail: the walker keeps to the path and makes progress
    const t0 = trails[0]
    const name = await page.evaluate((n) => window.__twlt.camera.followTrail(n), t0.name)
    await navSettle(12000)
    const at0 = (await st(page)).eye
    await page.waitForTimeout(4000)
    const sF = await st(page)
    const offPath = await page.evaluate(([e, n]) => { const t = window.__twlt.trails().find((q) => q.name === n); let m = 1e9; for (const p of t.points) m = Math.min(m, Math.hypot(p[0] - e[0], p[2] - e[2])); return m }, [sF.eye, t0.name])
    check(name === t0.name && sF.nav?.following === t0.name, `trail: J / followTrail walks "${name}"`)
    check(offPath < 3 && dist3(at0, sF.eye) > 6, `trail: on the path (${offPath.toFixed(1)} m off) and moving (${dist3(at0, sF.eye).toFixed(1)} m in 4 s)`)
    check((await page.getAttribute('.cam-trail', 'aria-pressed')) === 'true', 'trail: the rail shows Following')
    const bad = await page.evaluate(() => { try { window.__twlt.camera.followTrail('Nowhere Path'); return 'accepted' } catch (e) { return e.message } })
    check(/valid|trails/i.test(bad), `trail: an unknown trail names the valid ones ("${bad.slice(0, 90)}")`)
    await page.evaluate(() => window.__twlt.camera.stopWalking())

    // walkTo arrives
    const dest = await page.evaluate(() => {
      const s = window.__twlt.camera.state(), H = window.__twlt.heightAt
      for (let a = 0; a < 12; a++) { const x = s.eye[0] + Math.cos(a) * 30, z = s.eye[2] + Math.sin(a) * 30; if (H(x, z) > 0.5 && Math.hypot(H(x + 1, z) - H(x - 1, z), H(x, z + 1) - H(x, z - 1)) / 2 < 0.35) return [x, z] }
      return null
    })
    if (dest) {
      await page.evaluate(([x, z]) => window.__twlt.camera.walkTo(x, z), dest)
      await page.waitForFunction(() => !window.__twlt.camera.state().nav?.walkingTo, null, { timeout: 40000 }).catch(() => {})
      const e = (await st(page)).eye
      check(Math.hypot(e[0] - dest[0], e[2] - dest[1]) < 3.5, `walkTo: arrives (${Math.hypot(e[0] - dest[0], e[2] - dest[1]).toFixed(1)} m from the mark)`)
    } else check(false, 'walkTo: a destination')

    // saved walk view: B keeps the pose; reload restores; goSaved and the ?view= link land on the same eye
    await page.waitForTimeout(400)
    const before = await page.evaluate(() => window.__twlt.camera.navPose())
    await page.keyboard.press('b')
    const sv = await page.evaluate(() => window.__twlt.camera.savedViews().at(-1))
    const link = await page.evaluate(() => window.__twlt.camera.link())
    check(sv?.nav === 'walk' && /,w$/.test(link), `saved: B in Walk saves a walk view (${sv?.nav}, link ${link})`)

    // walk → fly lifts up and back; climb and sink; the cushion holds
    await page.keyboard.press('x')
    check((await st(page)).mode === 'fly', 'fly: X lifts off into Fly')
    const lift = await sample(30)
    await page.screenshot({ path: join(navOut, 'transition-liftoff.png') })
    await navSettle()
    const f0 = await st(page)
    check(lift.some((f) => f.t) && f0.ground > 15 && maxStep(lift) < 40, `fly: lift-off glides up and back (${f0.ground} m up, largest step ${maxStep(lift).toFixed(1)} m)`)
    await hold('e', 1000)
    const f1 = await st(page)
    check(f1.eye[1] > f0.eye[1] + 8, `fly: E climbs (${(f1.eye[1] - f0.eye[1]).toFixed(1)} m)`)
    await page.keyboard.down('w')
    await page.waitForTimeout(1200)
    await page.keyboard.up('w')
    const v0 = (await ns()).speed
    await page.waitForTimeout(250)
    const v1 = (await ns()).speed
    check(v0 > 10 && v1 > 1 && v1 < v0, `fly: momentum carries and decays (${v0} → ${v1} m/s)`)
    await page.keyboard.down('q')
    const sink = await sample(150)
    await page.keyboard.up('q')
    check(Math.min(...sink.map((f) => f.g)) > 2, `fly: sinking stops clear of the land (lowest ${Math.min(...sink.map((f) => f.g)).toFixed(1)} m)`)

    // interrupt: start a landing, then lift off halfway — no jump, and it ends in Fly
    await page.evaluate(() => window.__twlt.camera.setMode('walk'))
    await page.waitForTimeout(450)
    await page.screenshot({ path: join(navOut, 'transition-mid.png') })
    await page.evaluate(() => window.__twlt.camera.setMode('fly'))
    const intr = await sample(120)
    await navSettle()
    check(maxStep(intr) < 25 && (await st(page)).mode === 'fly' && !(await ns()).transitioning && intr.every((f) => f.g > 1), `interrupt: a landing turned into lift-off midway stays smooth (largest step ${maxStep(intr).toFixed(1)} m)`)

    // R goes back to the orbit camera; the saved walk view and its link restore the pose exactly
    await page.keyboard.press('r')
    await settle(page)
    check((await st(page)).mode === 'free', 'nav: R returns to the Free camera')
    await page.reload({ waitUntil: 'load' })
    await page.waitForFunction(() => window.__twlt?.ready?.() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 90000 })
    const kept = await page.evaluate(() => window.__twlt.camera.savedViews().find((v) => v.nav === 'walk'))
    check(!!kept, 'saved: the walk view survives a reload')
    if (kept) {
      await page.evaluate((id) => window.__twlt.camera.goSaved(id, true), kept.id)
      await page.waitForTimeout(600)
      const back = await page.evaluate(() => window.__twlt.camera.navPose())
      check((await st(page)).mode === 'walk' && back && dist3(back.eye, before.eye) < 0.6 && angD(back.yaw, before.yaw) < 0.02, `saved: goSaved lands on the same walk pose (${back ? dist3(back.eye, before.eye).toFixed(2) : '—'} m, yaw ${back ? angD(back.yaw, before.yaw).toFixed(3) : '—'})`)
    }
    check(errs.length === 0, `nav: console errors ${errs.slice(0, 3).join(' | ')}`)
    await ctx.close()

    // a ?view= walk link opens walking
    {
      const { ctx, page, errs } = await open(b, { query: `view=${encodeURIComponent(link)}` })
      await page.waitForTimeout(700)
      const s = await st(page), n = await page.evaluate(() => window.__twlt.camera.navPose())
      check(s.mode === 'walk' && n && dist3(n.eye, before.eye) < 0.6, `link: ?view=…,w opens walking at the saved eye (${n ? dist3(n.eye, before.eye).toFixed(2) : '—'} m)`)
      check(errs.length === 0, `link: console errors ${errs.slice(0, 3).join(' | ')}`)
      await ctx.close()
    }
    // ?cam=walk, reduced motion: the landing cuts and the head does not bob
    {
      const { ctx, page, errs } = await open(b, { reduced: true, query: 'cam=walk' })
      await page.waitForTimeout(400)
      const s = await st(page)
      check(s.mode === 'walk' && !s.nav.transitioning, `reduced: ?cam=walk lands at once (${s.mode})`)
      await page.keyboard.down('w')
      await page.waitForTimeout(400)
      const a = await sample(60, page)
      await page.keyboard.up('w')
      // the eye's height over the smoothed ground changes only with the ground: no periodic bob
      const ys = a.map((f) => f.g)
      let osc = 0
      for (let i = 2; i < ys.length; i++) osc = Math.max(osc, Math.abs(ys[i] - 2 * ys[i - 1] + ys[i - 2]))
      check(osc < 0.03, `reduced: no head bob (jerk ${osc.toFixed(3)})`)
      check(errs.length === 0, `reduced nav: console errors ${errs.slice(0, 3).join(' | ')}`)
      await ctx.close()
    }
    // touch: the pad appears in Walk above the look strip, clear of the rail, and a held Forward walks
    {
      const { ctx, page, errs } = await open(b, { viewport: { width: 390, height: 844 }, touch: true })
      await page.evaluate(() => window.__twlt.camera.setMode('walk'))
      await navSettle(9000, page)
      const box = await page.evaluate(() => {
        const pad = document.querySelector('.nav-pad'); if (!pad || pad.hidden) return null
        const r = pad.getBoundingClientRect(), hits = []
        for (const el of document.querySelectorAll('.camera-rail, .look-picker, .brand, .version-menu, .theme-toggle, .shader-menu, .moon-toggle')) {
          const q = el.getBoundingClientRect(); if (q.width && q.height && getComputedStyle(el).visibility !== 'hidden' && !(q.right <= r.left || q.left >= r.right || q.bottom <= r.top || q.top >= r.bottom)) hits.push(el.className.split(' ')[0])
        }
        return { r: [r.left, r.top, r.width, r.height].map(Math.round), hits }
      })
      check(box && box.hits.length === 0, `touch: the move pad shows in Walk, clear of the chrome (${box ? `${box.r} hits ${box.hits.join(',') || 'none'}` : 'missing'})`)
      await page.screenshot({ path: join(navOut, 'touch-walk-pad.png') })
      const e0 = (await st(page)).eye
      const fb = await page.evaluate(() => { const r = document.querySelector('.nav-pad--f')?.getBoundingClientRect(); return r ? [r.left + r.width / 2, r.top + r.height / 2] : null })
      if (fb) {
        const cdp = await ctx.newCDPSession(page)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: fb[0], y: fb[1], id: 1 }] })
        await page.waitForTimeout(1500)
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      }
      const e1 = (await st(page)).eye
      check(Math.hypot(e1[0] - e0[0], e1[2] - e0[2]) > 2, `touch: holding Forward walks (${Math.hypot(e1[0] - e0[0], e1[2] - e0[2]).toFixed(1)} m)`)
      await page.evaluate(() => window.__twlt.camera.setMode('free'))
      const gone = await page.waitForFunction(() => document.querySelector('.nav-pad')?.hidden === true, null, { timeout: 3000 }).then(() => true, () => false)
      check(gone, 'touch: the pad leaves with Walk')
      check(errs.length === 0, `touch nav: console errors ${errs.slice(0, 3).join(' | ')}`)
      await ctx.close()
    }
    // the shader key still works where it should: S cycles in Free
    {
      const { ctx, page } = await open(b)
      const a = await page.evaluate(() => window.__twlt.shader())
      await page.keyboard.press('s')
      const c = await page.evaluate(() => window.__twlt.shader())
      check(a !== c, `keys: S still cycles the shader in Free (${a} → ${c})`)
      await page.evaluate((s) => window.__twlt.setShader(s), a)
      await ctx.close()
    }
  }
  // ── walk ⇄ fly hints: a held Space lifts off, a tap does not; Land shows near the ground in Fly ──
  if (run('hints')) {
    const hintOut = join(site, '.scratch/hints')
    mkdirSync(hintOut, { recursive: true })
    const hs = (pg) => pg.evaluate(() => window.__twlt.camera.hints())
    const waitMode = (pg, m, ms = 9000) => pg.waitForFunction((m) => { const s = window.__twlt.camera.state(); return s.mode === m && !s.nav?.transitioning }, m, { timeout: ms }).then(() => true, () => false)
    const until = (pg, fn, arg, ms) => pg.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false)
    // the chip against everything else at the bottom of the picture (and the rail, the picker, the pad)
    const clear = async (pg) => (await until(pg, () => [...document.querySelectorAll('.nav-hint')].some((c) => +c.style.opacity > 0.5), null, 2000), pg.evaluate(() => {
      const chip = [...document.querySelectorAll('.nav-hint')].find((c) => +c.style.opacity > 0.5)
      if (!chip) return null
      const r = chip.getBoundingClientRect(), hits = []
      for (const el of document.querySelectorAll('.camera-rail, .look-picker, .nav-pad, .time-label, .time-scrubber, .site-footer, .controls-toggle, .brand-title, .chrome-top, .cam-status.on, .shot-bar, .camera-panel.is-open')) {
        const q = el.getBoundingClientRect(), cs = getComputedStyle(el)
        if (el.hidden || !q.width || !q.height || cs.visibility === 'hidden' || +cs.opacity < 0.05) continue
        if (!(q.right <= r.left || q.left >= r.right || q.bottom <= r.top || q.top >= r.bottom)) hits.push(el.className.split(' ')[0])
      }
      return { r: [r.left, r.top, r.width, r.height].map(Math.round), hits, inside: r.left >= 0 && r.right <= innerWidth }
    }))
    for (const theme of ['dark', 'light']) {
      const { ctx, page, errs } = await open(b, { theme })
      await page.evaluate(() => { window.__twlt.camera.resetHints(); window.__twlt.camera.setMode('walk') })
      await waitMode(page, 'walk')
      const up = await until(page, () => window.__twlt.camera.hints().launch.visible, null, 4000)
      check(up, `hints ${theme}: "Hold Space · Fly" shows once a landing settles`)
      const fg = await page.evaluate(() => {
        const el = document.querySelector('.nav-hint--launch .nav-hint__word:not(.nav-hint__word--quiet)')
        return getComputedStyle(el).color
      })
      if (theme === 'dark') {
        // a tap pauses (or plays) the day and never launches
        const p0 = await page.evaluate(() => window.__twlt.paused())
        await page.keyboard.down('Space'); await page.waitForTimeout(80); await page.keyboard.up('Space')
        await page.waitForTimeout(700)
        const p1 = await page.evaluate(() => window.__twlt.paused())
        check((await st(page)).mode === 'walk' && p1 !== p0, `launch: a Space tap stays walking and toggles the day (${(await st(page)).mode}, paused ${p0} → ${p1})`)
        await page.evaluate(() => window.__twlt.setPaused(true))
        // a hold let go early: the ring filled part way, then nothing — no launch and no pause
        await page.keyboard.down('Space')
        await page.waitForTimeout(260)
        const mid = await hs(page)
        await page.keyboard.up('Space')
        await page.waitForTimeout(700)
        const after = await hs(page)
        check(mid.launch.holding && mid.launch.progress > 0.35 && mid.launch.progress < 1 && mid.launch.visible, `launch: a held Space fills the ring (${mid.launch.progress} at 260 ms)`)
        check((await st(page)).mode === 'walk' && after.launch.progress === 0 && (await page.evaluate(() => window.__twlt.paused())) === true, 'launch: let go early, it cancels cleanly (still walking, the day still paused)')
        // held through: lift-off on the walk → fly spring
        await page.keyboard.down('Space')
        const lifted = await until(page, () => window.__twlt.camera.state().mode === 'fly', null, 1500)
        await page.keyboard.up('Space')
        const hk = await hs(page)
        check(lifted && hk.counts.launch === 1 && (await page.evaluate(() => window.__twlt.paused())) === true, `launch: holding Space lifts off into Fly (launches counted ${hk.counts.launch}; the release is no tap)`)
        await waitMode(page, 'fly')
        // climb away: no Land; sink: Land eases in under ~40 m of clearance; climb again: it goes
        await page.keyboard.down('e'); await page.waitForTimeout(1500); await page.keyboard.up('e')
        await page.waitForTimeout(900)
        const high = await hs(page)
        check(!high.land.visible && high.land.clearance > 40, `land: hidden high above the ground (clearance ${high.land.clearance} m)`)
        await page.keyboard.down('q')
        const low = await until(page, () => window.__twlt.camera.hints().land.visible, null, 12000)
        await page.keyboard.up('q')
        const lh = await hs(page)
        check(low && lh.land.clearance < 36, `land: "X Land" shows as the ground comes up (clearance ${lh.land.clearance} m, ${lh.land.height} m up)`)
        await page.waitForTimeout(600)
        await page.screenshot({ path: join(hintOut, 'check-land.png') })
        const hover = await hs(page)
        check(hover.land.visible, `land: it stays up hovering low (${hover.land.height} m up)`)
        const lb = await clear(page)
        check(lb && lb.hits.length === 0 && lb.inside, `layout 1440×900: the Land chip clears the chrome (${lb ? `${lb.r} hits ${lb.hits.join(',') || 'none'}` : 'missing'})`)
        await page.keyboard.down('e')
        const gone = await until(page, () => !window.__twlt.camera.hints().land.visible, null, 8000)
        await page.waitForTimeout(400)
        await page.keyboard.up('e')
        check(gone && (await hs(page)).land.clearance > 26, `land: it hides again climbing away (clearance ${(await hs(page)).land.clearance} m)`)
        // sink back and land with X: the landing counts, and the walk hint returns once settled
        await page.keyboard.down('q'); await until(page, () => window.__twlt.camera.hints().land.visible, null, 12000); await page.keyboard.up('q')
        await page.keyboard.press('x')
        const landed = await waitMode(page, 'walk')
        check(landed && (await hs(page)).counts.land === 1, 'land: X lands from the hint and the landing counts')
        // walking a few seconds lets it fade; standing still a while brings it back
        await until(page, () => window.__twlt.camera.hints().launch.visible, null, 4000)
        await page.keyboard.down('w'); await page.waitForTimeout(6000)
        const walking = await hs(page)
        await page.keyboard.up('w')
        check(walking.launch.opacity < 0.15, `launch hint: fades after a few seconds of walking (opacity ${walking.launch.opacity})`)
        const back = await until(page, () => window.__twlt.camera.hints().launch.visible, null, 11000)
        check(back, 'launch hint: comes back after an idle spell')
        const wb = await clear(page)
        check(wb && wb.hits.length === 0 && wb.inside, `layout 1440×900: the Space chip clears the chrome (${wb ? `${wb.r} hits ${wb.hits.join(',') || 'none'}` : 'missing'})`)
        // learned: three launches and it waits for a long idle
        await page.evaluate(() => { localStorage.setItem('twlt-hints', JSON.stringify({ launch: 3, land: 3 })) })
        await page.reload({ waitUntil: 'load' })
        await page.waitForFunction(() => window.__twlt?.ready?.() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 90000 })
        await page.evaluate(() => { window.__twlt.setPaused(true); window.__twlt.camera.setMode('walk') })
        await waitMode(page, 'walk')
        await page.waitForTimeout(3000)
        const learned = await hs(page)
        check(!learned.launch.visible && learned.counts.launch === 3, `anti-nag: a learned launch shows no hint after landing (opacity ${learned.launch.opacity})`)
      }
      // contrast of the chip's word against its own paper (opaque enough to ignore the sky behind)
      const ratio = await page.evaluate(() => {
        const chip = document.querySelector('.nav-hint--launch'), word = chip.querySelector('.nav-hint__word:not(.nav-hint__word--quiet)')
        const rgb = (s) => (s.match(/[\d.]+/g) || []).map(Number)
        const L = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
        const bg = rgb(getComputedStyle(chip).backgroundColor), fg = rgb(getComputedStyle(word).color)
        // the paper at its alpha over the worst case beneath it: white under dark paper, black under light
        const a = bg[3] ?? 1, under = document.documentElement.dataset.mode === 'light' ? [0, 0, 0] : [255, 255, 255]
        const mix = bg.slice(0, 3).map((c, i) => c * a + under[i] * (1 - a))
        const [x, y] = [L(fg), L(mix)].sort((p, q) => q - p)
        return (x + 0.05) / (y + 0.05)
      })
      check(ratio >= 4.5, `contrast ${theme}: chip text ${fg} at ${ratio.toFixed(2)}:1 over its paper, worst case beneath`)
      check(errs.length === 0, `hints ${theme}: console errors ${errs.slice(0, 3).join(' | ')}`)
      await ctx.close()
    }
    // the wide window: the chip still sits clear
    {
      const { ctx, page, errs } = await open(b, { viewport: { width: 2000, height: 1050 } })
      await page.evaluate(() => { window.__twlt.camera.resetHints(); window.__twlt.camera.setMode('walk') })
      await waitMode(page, 'walk')
      await until(page, () => window.__twlt.camera.hints().launch.visible, null, 4000)
      await page.waitForTimeout(500)
      const w = await clear(page)
      check(w && w.hits.length === 0 && w.inside, `layout 2000×1050: the Space chip clears the chrome (${w ? `${w.r} hits ${w.hits.join(',') || 'none'}` : 'missing'})`)
      check(errs.length === 0, `hints wide: console errors ${errs.slice(0, 3).join(' | ')}`)
      await ctx.close()
    }
    // a phone: the chip sits between the look strip and the pad; a long press on Lift off launches, a short one does not
    {
      const { ctx, page, errs } = await open(b, { viewport: { width: 390, height: 844 }, touch: true })
      await page.evaluate(() => { window.__twlt.camera.resetHints(); window.__twlt.camera.setMode('walk') })
      await waitMode(page, 'walk')
      await until(page, () => window.__twlt.camera.hints().launch.visible, null, 4000)
      await page.waitForTimeout(500)
      const m = await clear(page)
      check(m && m.hits.length === 0 && m.inside, `layout 390: the chip clears the strip, the pad and the time (${m ? `${m.r} hits ${m.hits.join(',') || 'none'}` : 'missing'})`)
      await page.screenshot({ path: join(hintOut, 'check-touch-walk.png') })
      const lb = await page.evaluate(() => { const r = document.querySelector('.nav-pad--u.is-walk')?.getBoundingClientRect(); return r && r.width ? [r.left + r.width / 2, r.top + r.height / 2] : null })
      check(!!lb, 'touch: the pad shows a Lift off button while walking')
      if (lb) {
        const cdp = await ctx.newCDPSession(page)
        const press = async (ms) => {
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: lb[0], y: lb[1], id: 1 }] })
          await page.waitForTimeout(ms)
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
        }
        await press(150)
        await page.waitForTimeout(600)
        check((await st(page)).mode === 'walk', `touch: a short press on Lift off does not launch (${(await st(page)).mode})`)
        await press(700)
        const f = await waitMode(page, 'fly')
        check(f, 'touch: a long press on Lift off launches into Fly')
      }
      check(errs.length === 0, `hints touch: console errors ${errs.slice(0, 3).join(' | ')}`)
      await ctx.close()
    }
    // reduced motion: the chip fades in place (no rise)
    {
      const { ctx, page, errs } = await open(b, { reduced: true })
      await page.evaluate(() => { window.__twlt.camera.resetHints(); window.__twlt.camera.setMode('walk') })
      await waitMode(page, 'walk')
      await until(page, () => window.__twlt.camera.hints().launch.visible, null, 4000)
      const tr = await page.evaluate(() => document.querySelector('.nav-hint--launch').style.translate)
      check(tr === '' || tr === 'none', `reduced: the hint fades without moving (translate "${tr}")`)
      check(errs.length === 0, `hints reduced: console errors ${errs.slice(0, 3).join(' | ')}`)
      await ctx.close()
    }
  }
} finally { await b.close() }
writeFileSync(join(out, 'camera-check.txt'), fails.length ? `FAIL\n${fails.join('\n')}\n` : 'PASS\n')
console.log(fails.length ? `\nVERDICT FAIL — ${fails.length}` : '\nVERDICT PASS')
process.exit(fails.length ? 1 : 0)
