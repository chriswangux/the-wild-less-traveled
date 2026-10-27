// Loading-sequence filmstrips: loads the page cold and screenshots it at intervals until the valley
// has fully risen, per look × theme (× reduced motion). Writes .scratch/loading/<tag>-<look>-<mode>[-rm]-<n>-<ms>.webp
// and a contact sheet per run (<tag>-<look>-<mode>[-rm]-strip.webp). Also asserts no console errors.
//   node tools/loading-shots.mjs [--looks a,b] [--modes dark,light] [--reduced] [--time 0.25] [--tag after]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launch, BASE, opt, site, writeWebp, attachErrorLog } from './lib.mjs'

const looks = String(opt('looks', 'naturalist,firewatch,pyrograph,sumi,benday,fieldguide,topo')).split(',')
const modes = String(opt('modes', 'dark,light')).split(',')
const reduced = !!opt('reduced', false)
const time = Number(opt('time', 0.26))
const tag = String(opt('tag', 'after'))
const every = Number(opt('every', 350))
const maxMs = Number(opt('max', 9000))
const verbose = !!opt('verbose', false)
const out = join(site, String(opt('out', '.scratch/loading')))
mkdirSync(out, { recursive: true })

const b = await launch({ lifetimeMs: 15 * 60 * 1000 })
const failures = []
try {
  for (const look of looks) for (const mode of modes) {
    const ctx = await b.browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: reduced ? 'reduce' : 'no-preference' })
    await ctx.addInitScript(([mode, time]) => {
      localStorage.setItem('twlt-theme', mode)
      const iv = setInterval(() => { const t = window.__twlt; if (t) { t.setTime(time); t.setPaused(true); clearInterval(iv) } }, 5)
    }, [mode, time])
    const page = await ctx.newPage()
    const cdp = await ctx.newCDPSession(page)
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
    const errors = []
    attachErrorLog(page, errors)
    const name = `${tag}-${look}-${mode}${reduced ? '-rm' : ''}`
    const t0 = Date.now()
    await page.goto(`${BASE}?look=${look}&cam=director`, { waitUntil: 'commit' })
    const frames = []
    let doneAt = 0
    while (Date.now() - t0 < maxMs) {
      const ms = Date.now() - t0
      const png = await page.screenshot({ type: 'png' }).catch(() => null)
      const st = await page.evaluate(() => { const t = window.__twlt; const i = t?.info?.(); return { ready: !!t?.ready?.(), fps: i?.fps ?? -1, tod: i?.timeOfDay ?? -1, fb: document.querySelector('.twlt-fallback')?.textContent ?? '' } }).catch(() => ({ ready: false, fps: -2, tod: -2, fb: '' }))
      if (verbose) console.log(`  ${ms}ms ready=${st.ready} fps=${st.fps} tod=${st.tod}`)
      if (png) {
        const f = join(out, `${name}-${String(frames.length).padStart(2, '0')}-${String(ms).padStart(5, '0')}ms.webp`)
        frames.push(writeWebp(png, f, { width: 720, quality: 80 }))
      }
      if (st.fb) { failures.push(`${name}: fallback "${st.fb}"`); break }
      if (st.ready && !doneAt) doneAt = Date.now()
      if (doneAt && Date.now() - doneAt > 600) break
      await page.waitForTimeout(every)
    }
    if (!doneAt) failures.push(`${name}: not ready within ${maxMs} ms`)
    if (errors.length) failures.push(`${name}: ${errors.join(' | ')}`)
    // contact sheet: up to 8 frames, evenly picked
    const pick = frames.length <= 8 ? frames : Array.from({ length: 8 }, (_, i) => frames[Math.round(i * (frames.length - 1) / 7)])
    try {
      while (pick.length < 8) pick.push(pick[pick.length - 1])
      const ins = pick.flatMap((f) => ['-i', f])
      const lay = '0_0|w0_0|w0+w1_0|w0+w1+w2_0|0_h0|w0_h0|w0+w1_h0|w0+w1+w2_h0'
      execFileSync('ffmpeg', ['-v', 'error', '-y', ...ins, '-filter_complex', `${pick.map((_, i) => `[${i}]scale=360:-2[s${i}]`).join(';')};${pick.map((_, i) => `[s${i}]`).join('')}xstack=inputs=8:layout=${lay}`, '-q:v', '4', join(out, `${name}-strip.jpg`)])
    } catch (e) { console.warn('strip failed', String(e).slice(0, 200)) }
    console.log(`${name}: ${frames.length} frames, ready at ${doneAt ? doneAt - t0 : '—'} ms${errors.length ? `, ${errors.length} errors` : ''}`)
    await ctx.close()
  }
} finally { await b.close() }
writeFileSync(join(out, `${tag}-report.json`), JSON.stringify({ looks, modes, reduced, failures }, null, 2))
if (failures.length) { console.error('FAIL\n' + failures.join('\n')); process.exit(1) }
console.log('PASS')
