// Natural-trail stills (→ .scratch/trails-natural/<tag>/): Walk at eye height on five kinds of
// trail (meadow, forest, a steep switchback, the shore, a stream crossing) and a Fly overview, at
// noon, sunset and night, in several looks and both themes. Poses are picked once from the baked
// trails and kept in poses.json, so a later run (`--tag after`) shoots exactly the same frames.
// Also logs the bake time and Walk fps on the default look (perf.json).
// Usage: node tools/trail-natural-shots.mjs --tag before [--looks naturalist,firewatch,twoforks] [--quick]
//        [--spots meadow,forest,…] [--themes light,dark] [--no-perf]
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { launch, BASE, opt, site, writeWebp, attachErrorLog } from './lib.mjs'

const tag = opt('tag', 'after')
const looks = opt('looks', 'naturalist,firewatch,twoforks').split(',')
const quick = !!opt('quick', false)
const noPerf = !!opt('no-perf', false)
const times = quick ? [['noon', 0.5]] : [['noon', 0.5], ['sunset', 0.75], ['night', 0.0]]
const root = join(site, '.scratch/trails-natural')
const out = join(root, tag)
mkdirSync(out, { recursive: true })
const posesFile = join(root, 'poses.json')
const errs = []

const ready = (page) => page.waitForFunction(() => window.__twlt?.ready?.() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 120000 })

const b = await launch({ lifetimeMs: 40 * 60 * 1000 })
const perf = { tag, at: new Date().toISOString() }
try {
  const ctx0 = await b.browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
  const p0 = await ctx0.newPage()
  attachErrorLog(p0, errs)
  await p0.goto(BASE, { waitUntil: 'load' })
  await ready(p0)
  perf.bake = await p0.evaluate(() => { const i = window.__twlt.info(); return { bakeMs: i.bakeMs, stages: window.__twlt.bakeStages?.() ?? null } })
  let poses
  if (existsSync(posesFile)) poses = JSON.parse(readFileSync(posesFile, 'utf8'))
  else {
    poses = await p0.evaluate(() => {
      const T = window.__twlt.trails(), F = window.__twlt.trailFeatures?.() ?? [], h = window.__twlt.heightAt
      const by = (n) => T.find((t) => t.name === n) ?? T[0]
      const near = (t, x, z) => { let bi = 0, bd = 1e18; t.points.forEach((p, i) => { const d = (p[0] - x) ** 2 + (p[2] - z) ** 2; if (d < bd) { bd = d; bi = i } }); return bi }
      // stand on the path at i, eye 1.7 m up, looking at the ground `ahead` points further on
      const look = (from, to) => {
        const dx = to[0] - from[0], dz = to[2] - from[2], dy = to[1] - from[1]
        return { x: from[0], y: from[1], z: from[2], yaw: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) }
      }
      const walk = (t, i, ahead = 7) => {
        const a = t.points[i], c = t.points[Math.min(t.points.length - 1, i + ahead)]
        return look([a[0], a[1] + 1.7, a[2]], [c[0], h(c[0], c[2]) + 0.2, c[2]])
      }
      const feat = (kind, pick) => F.filter((f) => f.kind === kind).sort(pick)[0]
      // the steep switchback: the lowest walkable one on the ridge (below the treeline, in the woods), seen from up the trail
      const slopeAt = (f) => Math.hypot(h(f.x + 2, f.z) - h(f.x - 2, f.z), h(f.x, f.z + 2) - h(f.x, f.z - 2)) / 4
      const walkable = (f) => { const k = slopeAt(f); return k > 0.35 && k < 0.6 }
      const sw = feat('switchback', (a, b) => (b.trail === 'Ridge Trail') - (a.trail === 'Ridge Trail') || walkable(b) - walkable(a) || a.y - b.y)
      const swT = by(sw?.trail ?? 'Ridge Trail'), swI = sw ? near(swT, sw.x, sw.z) : Math.floor(swT.points.length * 0.6)
      // the stream crossing: a ford, walked up to from 10 m out
      const fd = feat('ford', (a, b) => Math.abs(a.y - 30) - Math.abs(b.y - 30))
      const fdT = by(fd?.trail ?? 'Forest Walk'), fdI = fd ? near(fdT, fd.x, fd.z) : Math.floor(fdT.points.length * 0.3)
      // the shore: the shore path's lowest dry stretch
      const sp = by('Shore Path')
      let si = 10, sy = 1e9
      for (let i = 10; i < sp.points.length - 10; i++) if (sp.points[i][1] > 2.8 && sp.points[i][1] < sy) { sy = sp.points[i][1]; si = i }
      const mt = by('Meadow Trail'), fw = by('Forest Walk')
      // overview: from the south-east of the network, high, looking at its middle
      const all = T.flatMap((t) => t.points), cx = all.reduce((a, p) => a + p[0], 0) / all.length, cz = all.reduce((a, p) => a + p[2], 0) / all.length
      const cy = h(cx, cz), fly = look([cx + 90, cy + 110, cz + 170], [cx, cy, cz])
      return {
        meadow: walk(mt, Math.floor(mt.points.length * 0.45)),
        forest: walk(fw, Math.floor(fw.points.length * 0.42)),
        // the bend from the leg above it, looking down over the turn to the leg below
        switchback: (() => {
          const P = swT.points, hi = P[Math.max(0, swI - 9)][1] > P[Math.min(P.length - 1, swI + 9)][1] ? -1 : 1
          const a = P[Math.max(0, Math.min(P.length - 1, swI + hi * 9))], tg = P.slice(Math.max(0, swI - 8), swI + 9).filter((_, k) => k % 2 === 0)
          const m = tg.reduce((o, p) => [o[0] + p[0] / tg.length, 0, o[2] + p[2] / tg.length], [0, 0, 0])
          return look([a[0], a[1] + 1.7, a[2]], [m[0], h(m[0], m[2]), m[2]])
        })(),
        shore: walk(sp, Math.max(0, si - 8), 8),
        crossing: walk(fdT, Math.max(0, fdI - 5), 5),
        fly,
        names: { switchback: swT.name, crossing: fdT.name },
      }
    })
    writeFileSync(posesFile, JSON.stringify(poses, null, 2))
  }
  console.log('poses', JSON.stringify(poses.names))
  // Walk fps on the default look, on the forest trail, clock running
  if (!noPerf) {
    const f = poses.forest
    await p0.goto(`${BASE}?view=${encodeURIComponent(`@${f.x.toFixed(1)},${f.y.toFixed(1)},${f.z.toFixed(1)},${f.yaw.toFixed(4)},${f.pitch.toFixed(4)},1,w`)}`, { waitUntil: 'load' })
    await ready(p0)
    await p0.evaluate(() => { window.__twlt.setLook('naturalist', true); window.__twlt.setTime(0.5); window.__twlt.setPaused(false) })
    await p0.waitForTimeout(4000)
    perf.walk = await p0.evaluate(async () => {
      const ms = []
      let last = performance.now()
      for (let k = 0; k < 120; k++) { await new Promise((r) => requestAnimationFrame(r)); const n = performance.now(); ms.push(n - last); last = n }
      ms.sort((a, b) => a - b)
      const i = window.__twlt.info()
      return { fps: Math.round(1000 / (ms.reduce((a, b) => a + b, 0) / ms.length) * 10) / 10, p50: Math.round(ms[60] * 100) / 100, p95: Math.round(ms[114] * 100) / 100, tier: i.tier, internal: i.internal, bakeMs: i.bakeMs }
    })
    console.log('perf', JSON.stringify(perf))
  }
  await ctx0.close()

  const spots = opt('spots', 'meadow,forest,switchback,shore,crossing,fly').split(',')
  for (const theme of opt('themes', 'light,dark').split(',')) {
    const ctx = await b.browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 })
    await ctx.addInitScript((t) => { try { localStorage.setItem('twlt-theme', t); localStorage.removeItem('twlt-camera-mode') } catch {} }, theme)
    const page = await ctx.newPage()
    attachErrorLog(page, errs)
    for (const spot of spots) {
      const q = poses[spot]
      const v = `@${q.x.toFixed(1)},${q.y.toFixed(1)},${q.z.toFixed(1)},${q.yaw.toFixed(4)},${q.pitch.toFixed(4)},1,${spot === 'fly' ? 'f' : 'w'}`
      await page.goto(`${BASE}?view=${encodeURIComponent(v)}`, { waitUntil: 'load' })
      await ready(page)
      await page.addStyleTag({ content: 'body *:not(canvas){visibility:hidden!important} canvas{visibility:visible!important}' })
      await page.waitForTimeout(800)
      const lk = theme === 'dark' ? looks.slice(0, 1) : looks
      for (const look of lk) {
        await page.evaluate((l) => window.__twlt.setLook(l, true), look)
        for (const [tn, t] of times) {
          await page.evaluate((t) => { window.__twlt.setTime(t); window.__twlt.setPaused(true) }, t)
          await page.waitForTimeout(1300)
          writeWebp(await page.screenshot(), join(out, `${spot}-${look}-${tn}-${theme}.webp`), { width: 1440 })
        }
        console.log(spot, look, theme)
      }
    }
    await ctx.close()
  }
} finally { await b.close() }
writeFileSync(join(out, 'perf.json'), JSON.stringify({ ...perf, errors: errs }, null, 2))
console.log(errs.length ? `console errors (${errs.length}): ${errs.slice(0, 3).join(' | ')}` : 'no console errors')
