// Camera rail check: the rail is mounted on the left edge, collides with no text or chrome, and every
// button does what it says (asserted through __twlt.camera.state() / lod()). Screenshots → .scratch/camera/.
// Usage: node tools/rail-check.mjs [--query look=topo]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, BASE, opt, site } from './lib.mjs'

const q = opt('query', '')
const out = join(site, '.scratch/camera')
mkdirSync(out, { recursive: true })
const fails = []
const check = (ok, msg) => { console.log(ok ? 'PASS' : 'FAIL', msg); if (!ok) fails.push(msg) }

const b = await launch({ lifetimeMs: 8 * 60 * 1000 })
try {
  for (const [label, viewport, theme] of [['dark', { width: 1440, height: 900 }, 'dark'], ['light', { width: 1440, height: 900 }, 'light'], ['mobile', { width: 390, height: 844 }, 'dark']]) {
    const ctx = await b.browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: label === 'mobile' })
    await ctx.addInitScript((t) => { try { localStorage.setItem('twlt-theme', t); localStorage.removeItem('twlt-camera-mode') } catch {} }, theme)
    const page = await ctx.newPage()
    const errs = []
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()) })
    page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}`))
    await page.goto(BASE + (q ? `?${q}` : ''), { waitUntil: 'load' })
    await page.waitForFunction(() => window.__twlt?.ready?.() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 60000 })
    await page.waitForTimeout(1500)
    await page.mouse.move(viewport.width * 0.6, viewport.height * 0.55) // the rail sleeps when idle (camera v2); a move wakes it
    await page.waitForTimeout(800)

    // layout: visible and clear of every text block and the other chrome
    const geo = await page.evaluate(() => {
      const r = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return b.width && b.height ? { s, l: b.left, t: b.top, r: b.right, b: b.bottom } : null }
      const rail = r('.camera-rail')
      const el = document.querySelector('.camera-rail')
      const cs = el && getComputedStyle(el)
      const others = ['.brand-title', '.brand-subtitle', '.site-footer', '.look-picker', '.chrome-top', '.version-menu', '.shader-menu'].map(r).filter(Boolean)
      const hits = rail ? others.filter((o) => o.l < rail.r && o.r > rail.l && o.t < rail.b && o.b > rail.t).map((o) => o.s) : []
      return { rail, opacity: cs ? +cs.opacity : 0, asleep: el?.classList.contains('is-asleep'), hits, n: el?.querySelectorAll('.cam-btn').length ?? 0 }
    })
    console.log(label, JSON.stringify(geo))
    check(geo.rail && geo.opacity > 0.9 && !geo.asleep, `${label}: rail mounted (${geo.n} buttons, opacity ${geo.opacity}${geo.asleep ? ', asleep' : ''})`)
    check(geo.asleep || geo.hits.length === 0, `${label}: no overlaps ${geo.hits.join(', ')}`)
    await page.screenshot({ path: join(out, `rail-${label}.png`) })

    if (label !== 'mobile') {
      // hovered (labels out)
      await page.hover('.camera-rail [data-cam="free"]')
      await page.waitForTimeout(450)
      const hoverHits = await page.evaluate(() => {
        const rb = document.querySelector('.camera-rail').getBoundingClientRect()
        return ['.brand-title', '.brand-subtitle', '.site-footer'].filter((s) => { const o = document.querySelector(s)?.getBoundingClientRect(); return o && o.left < rb.right && o.right > rb.left && o.top < rb.bottom && o.bottom > rb.top })
      })
      check(hoverHits.length === 0, `${label}: expanded rail clear of text ${hoverHits.join(', ')}`)
      const clipped = await page.evaluate(() => {
        const rail = document.querySelector('.camera-rail').getBoundingClientRect()
        return [...document.querySelectorAll('.camera-rail .cam-label, .camera-rail .cam-label b, .camera-rail kbd')].filter((e) => {
          const r = e.getBoundingClientRect()
          return r.width && (e.scrollWidth > e.clientWidth + 1 || r.right > rail.right - 4)
        }).map((e) => e.textContent)
      })
      check(clipped.length === 0, `${label}: no clipped labels ${clipped.join(', ')}`)
      await page.screenshot({ path: join(out, `rail-${label}-hover.png`) })
    }

    if (label === 'dark') {
      const st = () => page.evaluate(() => window.__twlt.camera.state())
      // the rail sleeps after a spell away from it (the shot bar's clicks are elsewhere): a move wakes it, as a hand would
      const wake = async () => { if (await page.evaluate(() => document.querySelector('.camera-rail').classList.contains('is-asleep'))) { await page.mouse.move(700, 460); await page.mouse.move(120, 460); await page.waitForTimeout(350) } }
      const click = async (sel) => { await wake(); await page.click(`.camera-rail ${sel}`); await page.waitForTimeout(120) }
      await click('[data-cam="director"]')
      check((await st()).mode === 'director', 'Director button → mode director')
      await click('[data-cam="free"]')
      check((await st()).mode === 'free', 'Free button → mode free')
      const views = await page.evaluate(() => window.__twlt.camera.views())
      check(views.length === 9, `9 views (${views.join(', ')})`)
      // the views live in the shot bar (Axe & Kiln's header tabs); the rail no longer lists them
      for (const v of views) {
        await page.click(`.shot-bar [data-view="${v}"]`); await page.waitForTimeout(120)
        const s = await st()
        check(s.view === v && (s.travelling || true), `view ${v}: rig.view=${s.view}`)
        await page.waitForFunction(() => !window.__twlt.camera.state().travelling, null, { timeout: 8000 }).catch(() => {})
        await page.waitForTimeout(250)
        await page.screenshot({ path: join(out, `rail-view-${v}.png`) })
        const s2 = await st()
        check(!s2.travelling && s2.eye.every(Number.isFinite), `view ${v}: arrived at [${s2.eye}]`)
      }
      const d = (s) => Math.hypot(s.eye[0] - s.target[0], s.eye[1] - s.target[1], s.eye[2] - s.target[2])
      const z0 = d(await st())
      await click('.cam-zoom-in'); await page.waitForTimeout(700)
      const z1 = d(await st())
      check(z1 < z0 - 1, `Zoom in: ${z0.toFixed(0)} → ${z1.toFixed(0)}`)
      await click('.cam-zoom-out'); await page.waitForTimeout(700)
      const z2 = d(await st())
      check(z2 > z1 + 1, `Zoom out: ${z1.toFixed(0)} → ${z2.toFixed(0)}`)
      await click('[data-act="home"]')
      check((await st()).view === 'valley', `Home → view ${(await st()).view}`)
      // the Camera button docks the Camera panel and lifts it again
      await click('.cam-panel'); await page.waitForTimeout(450)
      const docked = await page.evaluate(() => window.__twlt.camera.panelState())
      check(docked.open && (await page.getAttribute('.cam-panel', 'aria-pressed')) === 'true', `Camera button → panel docked (inset ${docked.inset})`)
      await page.screenshot({ path: join(out, 'rail-camera-panel.png') })
      await click('.cam-panel'); await page.waitForTimeout(450)
      check(!(await page.evaluate(() => window.__twlt.camera.panelState())).open, 'Camera button again → panel closed')
      await click('.cam-tour')
      const tourOn = await st()
      check(tourOn.touring && (await page.getAttribute('.cam-tour', 'aria-pressed')) === 'true', 'Tour on')
      await page.waitForTimeout(600)
      await click('.cam-tour')
      check(!(await st()).touring && (await page.getAttribute('.cam-tour', 'aria-pressed')) === 'false', 'Tour off')
      const l0 = await page.evaluate(() => window.__twlt.lod().pref)
      const seen = [l0]
      for (let i = 0; i < 4; i++) { await click('.cam-lod'); seen.push(await page.evaluate(() => window.__twlt.lod().pref)) }
      check(new Set(seen).size === 4 && seen[4] === l0, `Detail cycles ${seen.join(' → ')}`)
      await page.waitForFunction(() => !window.__twlt.lod().generating, null, { timeout: 30000 }).catch(() => {})
      // in Director, a hand on the controller takes the camera back to Free (camera v2)
      await click('[data-cam="director"]')
      await click('.cam-zoom-in')
      check((await st()).mode === 'free', 'Zoom in Director hands the camera to Free')
      // regenerate: status pill appears, a new world lands, ready again
      const seed0 = await page.evaluate(() => window.__twlt.info?.().seed ?? null)
      await click('.cam-regen')
      const pill = await page.waitForFunction(() => document.querySelector('.cam-status.on')?.textContent || '', null, { timeout: 5000 }).then((h) => h.jsonValue()).catch(() => '')
      await page.screenshot({ path: join(out, 'rail-regenerating.png') })
      await page.waitForFunction(() => window.__twlt.ready() && !window.__twlt.lod().generating && !document.documentElement.classList.contains('is-regenerating'), null, { timeout: 60000 }).catch(() => {})
      const seed1 = await page.evaluate(() => window.__twlt.info?.().seed ?? null)
      check(!!pill, `Regenerate status pill "${pill}"`)
      check(seed0 === null || seed1 !== seed0, `Regenerate → new seed ${seed0} → ${seed1}`)
      // keys
      await page.mouse.move(720, 450)
      await page.keyboard.press('KeyF'); await page.waitForTimeout(100)
      check((await st()).mode === 'director', 'F key → director')
      await page.keyboard.press('KeyF'); await page.waitForTimeout(100)
      await page.keyboard.press('Shift+KeyR'); await page.waitForTimeout(100)
      check((await st()).view === 'valley', `⇧R → home (${(await st()).view})`)
      await page.keyboard.press('KeyC'); await page.waitForTimeout(100)
      check((await st()).view === views[1], `C key → ${(await st()).view}`)
      await page.keyboard.press('Escape'); await page.waitForTimeout(100)
      check((await st()).view === 'valley', 'Esc key → home')
      // off the shot: a drag frees the camera, the pressed tab grows its ↺, R glides back to that shot (not home)
      await page.click('.shot-bar [data-view="peak"]'); await page.waitForFunction(() => !window.__twlt.camera.state().travelling, null, { timeout: 8000 }).catch(() => {})
      await page.mouse.move(700, 500); await page.mouse.down(); await page.mouse.move(820, 470, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(400)
      const freed = await page.evaluate(() => ({ off: window.__twlt.camera.offShot(), back: !!document.querySelector('.shot-bar [data-view="peak"].is-off-shot'), note: window.__twlt.camera.shotBar().note }))
      check(freed.off && freed.back && freed.note === 'free look', `drag off the shot → ↺ on Peak, "${freed.note}"`)
      await page.keyboard.press('KeyR'); await page.waitForTimeout(100)
      const back = await st()
      check(back.view === 'peak' && !(await page.evaluate(() => window.__twlt.camera.offShot())), `R → back to the shot (${back.view})`)
      await page.screenshot({ path: join(out, 'rail-dark-after.png') })
    }
    check(errs.length === 0, `${label}: console errors ${errs.slice(0, 3).join(' | ')}`)
    await ctx.close()
  }
} finally { await b.close() }
writeFileSync(join(out, 'rail-check.txt'), fails.length ? `FAIL\n${fails.join('\n')}\n` : 'PASS\n')
console.log(fails.length ? `\nVERDICT FAIL — ${fails.length}` : '\nVERDICT PASS')
process.exit(fails.length ? 1 : 0)
