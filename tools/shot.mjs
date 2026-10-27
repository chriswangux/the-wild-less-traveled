// Quick look: one or more stills of the live page. Dev aid for iterating on a look.
//   node tools/shot.mjs --looks naturalist,sumi --times 0.72,0.5 [--out _design-reviews/scratch] [--freeze 12]
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { launch, opt, attachErrorLog, writeWebp, site, BASE } from './lib.mjs'

const looks = String(opt('looks', 'naturalist')).split(',')
const times = String(opt('times', '0.72')).split(',').map(Number)
const out = join(site, String(opt('out', '_design-reviews/scratch')))
const freeze = Number(opt('freeze', 12))
const w = Number(opt('w', 1440)), h = Number(opt('h', 900))
const query = String(opt('query', ''))
const evalJs = opt('eval', '')
const clean = opt('clean', false)
const tag = String(opt('tag', ''))
mkdirSync(out, { recursive: true })

const { browser, close } = await launch({ lifetimeMs: 10 * 60 * 1000 })
try {
  const ctx = browser.contexts()[0] ?? await browser.newContext()
  const page = await ctx.newPage()
  await page.setViewportSize({ width: w, height: h })
  const errors = []
  attachErrorLog(page, errors)
  const t0 = Date.now()
  await page.goto(`${BASE}?look=${looks[0]}${query ? '&' + query : ''}`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__twlt?.ready(), null, { timeout: 120000 })
  console.log('ready in', Date.now() - t0, 'ms')
  if (clean) await page.addStyleTag({ content: 'body *:not(canvas){visibility:hidden!important} canvas{visibility:visible!important}' })
  if (evalJs) console.log('eval →', JSON.stringify(await page.evaluate(String(evalJs))))
  for (const look of looks) {
    await page.evaluate((l) => window.__twlt.setLook(l, true), look)
    for (const t of times) {
      await page.evaluate(([t, f]) => { window.__twlt.setTime(t); window.__twlt.freeze(f) }, [t, freeze])
      await page.waitForTimeout(1600)
      const info = await page.evaluate(() => window.__twlt.info())
      const png = await page.screenshot({ type: 'png' })
      const f = writeWebp(png, join(out, `${look}-${String(t).replace('.', '')}${tag ? '-' + tag : ''}.webp`), { quality: 88 })
      console.log(look, t, `${info.fps}fps ${info.frameMs}ms tier=${info.tier} in=${info.internal.join('x')} calls=${info.calls} tris=${info.triangles}`, '→', f.replace(site + '/', ''))
    }
  }
  if (errors.length) console.log('ERRORS:\n' + [...new Set(errors)].slice(0, 20).join('\n'))
} finally {
  await close()
}
