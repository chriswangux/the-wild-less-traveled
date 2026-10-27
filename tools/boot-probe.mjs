// Fresh-load + hard-reload boot probe: prints console errors/page errors and whether the valley came up.
import { launch, BASE, opt } from './lib.mjs'
const q = opt('query', '')
const b = await launch({ lifetimeMs: 5 * 60 * 1000 })
try {
  const ctx = await b.browser.newContext({ viewport: { width: 1440, height: 900 } })
  const page = await ctx.newPage()
  const errs = []
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(`${m.type()}: ${m.text()}`) })
  page.on('pageerror', (e) => errs.push(`pageerror: ${e.message}\n${e.stack}`))
  for (const pass of ['fresh', 'reload']) {
    if (pass === 'fresh') await page.goto(BASE + (q ? `?${q}` : ''), { waitUntil: 'load' })
    else await page.reload({ waitUntil: 'load' })
    const t0 = Date.now()
    let ok = false
    while (Date.now() - t0 < 60000) {
      ok = await page.evaluate(() => !!window.__twlt?.ready?.()).catch(() => false)
      const fb = await page.evaluate(() => document.querySelector('.boot-veil--fallback, .twlt-fallback')?.textContent ?? '').catch(() => '')
      if (ok || fb) { if (fb) console.log(pass, 'FALLBACK:', fb); break }
      await page.waitForTimeout(250)
    }
    console.log(pass, 'ready', ok, 'in', Date.now() - t0, 'ms', JSON.stringify(await page.evaluate(() => window.__twlt?.info?.()).catch(() => null))?.slice(0, 300))
  }
  console.log(errs.length ? errs.join('\n') : 'no console errors')
} finally { await b.close() }
