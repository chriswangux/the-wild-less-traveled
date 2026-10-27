// First-paint probe: a cold load of `/` (no ?look=) with the look and theme only in localStorage, as a
// returning visitor has them. It screenshots as fast as it can for the first --ms (default 50) after the
// document's first paint and fails if any frame is not the look's sky colour (no black, no white flash).
//   node tools/first-paint.mjs [--looks naturalist,sumi,topo] [--modes dark,light] [--ms 50]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launch, BASE, opt, site, writeWebp, attachErrorLog } from './lib.mjs'

// must match the table in index.html's head script
const SKY = { naturalist: '9aacc3', firewatch: 'b69fa7', pyrograph: 'decfb6', sumi: 'f4f0e8', benday: '98b4d7', fieldguide: 'aab7c9', topo: '727e93' }
const looks = String(opt('looks', 'naturalist,sumi,topo')).split(',')
const modes = String(opt('modes', 'dark,light')).split(',')
const windowMs = Number(opt('ms', 50))
const out = join(site, '.scratch/loading/first-paint')
mkdirSync(out, { recursive: true })

const hex = (h) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16))
/** the 4×4 average grid of a png, as rgb triples */
const grid = (png) => {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', 'pipe:0', '-vf', 'scale=4:4:flags=area', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { input: png })
  const cells = []
  for (let i = 0; i < raw.length; i += 3) cells.push([raw[i], raw[i + 1], raw[i + 2]])
  return cells
}

const b = await launch({ lifetimeMs: 5 * 60 * 1000 })
const failures = []
const report = []
try {
  for (const look of looks) for (const mode of modes) {
    const ctx = await b.browser.newContext({ viewport: { width: 1440, height: 900 } })
    await ctx.addInitScript(([look, mode]) => {
      localStorage.setItem('twlt-look', look)
      localStorage.setItem('twlt-theme', mode)
    }, [look, mode])
    const page = await ctx.newPage()
    const cdp = await ctx.newCDPSession(page)
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
    const errors = []
    attachErrorLog(page, errors)
    const name = `${look}-${mode}`
    const want = hex(SKY[look])
    // every compositor frame, timestamped, from before the navigation starts
    const shots = []
    cdp.on('Page.screencastFrame', (e) => {
      shots.push({ ts: e.metadata.timestamp * 1000, png: Buffer.from(e.data, 'base64') })
      cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {})
    })
    await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1, maxWidth: 720, maxHeight: 450 })
    await page.goto(BASE, { waitUntil: 'commit' })
    await page.waitForTimeout(900)
    await cdp.send('Page.stopScreencast')
    // the document's clock: frames after its response arrived belong to the new page
    const nav = await page.evaluate(() => { const n = performance.getEntriesByType('navigation')[0]; return { origin: performance.timeOrigin, commit: n.responseStart, fcp: performance.getEntriesByName('first-paint')[0]?.startTime ?? null } })
    const commitAt = nav.origin + nav.commit
    // until the document paints, the browser holds the previous surface (here about:blank); judge from
    // the document's first paint (minus a frame of timestamp slop) through the next windowMs
    const paintAt = nav.fcp != null ? nav.origin + nav.fcp - 8 : commitAt
    const held = shots.filter((s) => s.ts >= commitAt && s.ts < paintAt).length
    const mine = shots.filter((s) => s.ts >= paintAt)
    const frames = mine.filter((s, i) => s.ts - paintAt <= windowMs + 8 || i < 2).map((s) => ({ ms: Math.round(s.ts - commitAt), png: s.png }))
    if (!frames.length) failures.push(`${name}: no frames after commit`)
    const bg = await page.evaluate(() => [getComputedStyle(document.documentElement).backgroundColor, document.documentElement.dataset.mode, document.documentElement.className])
    let worst = 0
    frames.forEach((f, i) => {
      const cells = grid(f.png)
      // the chrome (title, picker) draws over the sky after JS mounts; judge the page by its median cell
      const d = cells.map((c) => Math.max(...c.map((v, k) => Math.abs(v - want[k])))).sort((a, b) => a - b)
      f.dev = d[Math.floor(d.length / 2)]
      worst = Math.max(worst, f.dev)
      writeWebp(f.png, join(out, `${name}-${String(i).padStart(2, '0')}-${String(f.ms).padStart(3, '0')}ms.webp`), { width: 480 })
    })
    const ok = worst <= 6 && errors.length === 0
    if (!ok) failures.push(`${name}: worst median deviation ${worst}${errors.length ? `, ${errors.length} errors` : ''}`)
    const line = `${name}: ${frames.length} frames at ${frames.map((f) => f.ms).join('/')} ms after commit (document first-paint at ${nav.fcp ? Math.round(nav.fcp - nav.commit) : '?'} ms, ${held} held browser frames before it) · want #${SKY[look]} · worst Δ${worst} · html bg ${bg[0]} · data-mode=${bg[1]} · class="${bg[2]}"`
    console.log(line)
    report.push({ look, mode, frames: frames.map((f) => ({ ms: f.ms, dev: f.dev })), worst, bg })
    await ctx.close()
  }
} finally {
  await b.close()
}
writeFileSync(join(out, 'report.json'), JSON.stringify({ windowMs, report, failures }, null, 2))
console.log(failures.length ? `VERDICT FAIL — ${failures.join('; ')}` : 'VERDICT PASS')
process.exit(failures.length ? 1 : 0)
