// Sound QA: render listening clips of the soundscape at fixed places and times, with stills, and measure them.
//   node tools/sound-clips.mjs [--out _design-reviews/2026-10-28-nature-sound] [--only dawn,canoe] [--seconds 18] [--noshots]
// Each clip is rendered offline in the page (__twlt.sound.render → the same graph as the live mix, in an
// OfflineAudioContext), written as WAV, encoded to .m4a with ffmpeg, and analysed: true peak and integrated
// loudness (ffmpeg ebur128), DC, clicks (sample jumps against the local level), level movement over time
// (a static bed reads as a flat envelope) and a band spectrum. Results land in <out>/clips.json.
import { mkdirSync, writeFileSync, readFileSync, unlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { launch, opt, attachErrorLog, writeWebp, site, BASE } from './lib.mjs'

const out = join(site, String(opt('out', '_design-reviews/2026-10-28-nature-sound')))
const only = opt('only', '') ? String(opt('only')).split(',') : null
const seconds = Number(opt('seconds', 18))
const noShots = !!opt('noshots', false)
const keepWav = !!opt('wav', false)
// --solo: also render each audible layer alone (the others at 0) and print its numbers — no files kept
const solo = !!opt('solo', false)
mkdirSync(out, { recursive: true })

// timeOfDay: 0.25 sunrise, 0.5 noon, ~0.745 sunset (src/audio/mix.ts phases())
export const SCENES = [
  { id: 'dawn', title: 'Dawn chorus', view: 'valley', t: 0.245, moon: 'natural', events: [] },
  { id: 'valley-day', title: 'The valley, late morning', view: 'valley', t: 0.46, moon: 'natural', events: [] },
  { id: 'forest-midday', title: 'Above the forest, midday', view: 'forest', t: 0.5, moon: 'natural', events: [] },
  { id: 'peak', title: 'Hero Peak, afternoon wind', view: 'peak', t: 0.58, moon: 'natural', events: [] },
  { id: 'canoe', title: 'The canoe on the beach', view: 'canoe', t: 0.64, moon: 'natural', events: [] },
  { id: 'lakeshore-dusk', title: 'Lakeshore at dusk, a loon', view: 'lakeshore', t: 0.775, moon: 'cinematic', events: [{ t: 4, id: 'loon' }] },
  { id: 'campfire-night', title: 'The campfire at night', view: 'campfire', t: 0.92, moon: 'cinematic', events: [{ t: 10, id: 'owl' }] },
  { id: 'fog', title: 'Valley floor in the fog', view: 'fog', t: 0.3, moon: 'natural', events: [] },
].filter((s) => !only || only.includes(s.id))

function readWav24(file) {
  const b = readFileSync(file)
  const ch = b.readUInt16LE(22), sr = b.readUInt32LE(24)
  const n = (b.length - 44) / (3 * ch)
  const data = [...Array(ch)].map(() => new Float32Array(n))
  let o = 44
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) { data[c][i] = b.readIntLE(o, 3) / 8388607; o += 3 }
  return { sr, data }
}

// a radix-2 FFT magnitude spectrum for the band split (Welch average of Hann frames)
function bands(x, sr) {
  const N = 4096, re = new Float64Array(N), im = new Float64Array(N), acc = new Float64Array(N / 2)
  const win = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N))
  let frames = 0
  for (let s = 0; s + N <= x.length; s += N) {
    for (let i = 0; i < N; i++) { re[i] = x[s + i] * win[i]; im[i] = 0 }
    for (let i = 1, j = 0; i < N; i++) { let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] } }
    for (let len = 2; len <= N; len <<= 1) {
      const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a)
      for (let i = 0; i < N; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) { const ur = re[i + k], ui = im[i + k], vr = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci, vi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr; re[i + k] = ur + vr; im[i + k] = ui + vi; re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t } }
    }
    for (let k = 0; k < N / 2; k++) acc[k] += re[k] * re[k] + im[k] * im[k]
    frames++
  }
  const edges = [0, 200, 1000, 4000, 10000, sr / 2], names = ['<200', '200–1k', '1–4k', '4–10k', '>10k']
  const e = names.map(() => 0); let tot = 0
  for (let k = 1; k < N / 2; k++) { const f = (k * sr) / N; const bi = edges.findIndex((v, i) => f >= v && f < edges[i + 1]); if (bi >= 0) { e[bi] += acc[k]; tot += acc[k] } }
  // spectral centroid
  let c = 0; for (let k = 1; k < N / 2; k++) c += ((k * sr) / N) * acc[k]
  return { bands: Object.fromEntries(names.map((n, i) => [n, +((100 * e[i]) / (tot || 1)).toFixed(1)])), centroid: Math.round(c / (tot || 1)) }
}

function analyse(file) {
  const { sr, data } = readWav24(file)
  const n = data[0].length
  const mono = new Float32Array(n)
  for (let i = 0; i < n; i++) mono[i] = (data[0][i] + data[1][i]) / 2
  let peak = 0, dc = [0, 0], sq = 0
  for (let c = 0; c < 2; c++) for (let i = 0; i < n; i++) { const v = data[c][i]; peak = Math.max(peak, Math.abs(v)); dc[c] += v; sq += v * v }
  dc = dc.map((v) => v / n)
  // clicks: a second difference far above the local level of second differences (10 ms windows)
  let clicks = 0, worst = 0
  const W = Math.round(sr * 0.01)
  for (let c = 0; c < 2; c++) {
    const x = data[c]
    for (let s = W; s + 2 * W < n; s += W) {
      let local = 0
      for (let i = s - W; i < s + 2 * W; i++) local += Math.abs(x[i + 1] - 2 * x[i] + x[i - 1])
      local /= 3 * W
      for (let i = s; i < s + W; i++) {
        const d2 = Math.abs(x[i + 1] - 2 * x[i] + x[i - 1])
        const r = d2 / (local + 1e-5)
        if (r > worst) worst = r
        if (r > 12 && d2 > 0.02) clicks++
      }
    }
  }
  // movement: 100 ms RMS envelope (skip the 0.8 s fades), its spread in dB
  const E = Math.round(sr * 0.1), env = []
  for (let s = Math.round(sr); s + E < n - sr; s += E) { let a = 0; for (let i = s; i < s + E; i++) a += mono[i] * mono[i]; env.push(10 * Math.log10(a / E + 1e-12)) }
  const sorted = [...env].sort((a, b) => a - b)
  const p = (q) => sorted[Math.floor(q * (sorted.length - 1))]
  // the stereo picture: side / mid energy
  let mid = 0, side = 0
  for (let i = 0; i < n; i++) { const m = (data[0][i] + data[1][i]) / 2, s = (data[0][i] - data[1][i]) / 2; mid += m * m; side += s * s }
  let lufs = NaN, tp = NaN
  const r = (() => { try { return execFileSync('sh', ['-c', `ffmpeg -hide_banner -nostats -i "${file}" -af ebur128=peak=true -f null - 2>&1`], { encoding: 'utf8' }) } catch (e) { return String(e.stdout || '') } })()
  const sum = r.slice(r.lastIndexOf('Summary:'))
  const mI = sum.match(/I:\s+(-?[\d.]+) LUFS/); if (mI) lufs = +mI[1]
  const mT = sum.match(/Peak:\s+(-?[\d.]+|-inf) dBFS/); if (mT) tp = +mT[1]
  const { bands: b, centroid } = bands(mono, sr)
  return {
    lufs, truePeak: tp,
    samplePeakDb: +(20 * Math.log10(peak + 1e-12)).toFixed(2),
    rmsDb: +(10 * Math.log10(sq / (2 * n) + 1e-12)).toFixed(2),
    dc: dc.map((v) => +v.toExponential(2)),
    clicks, worstJump: +worst.toFixed(1),
    movementDb: +(p(0.9) - p(0.1)).toFixed(1),
    width: +(10 * Math.log10(side / (mid + 1e-12))).toFixed(1),
    centroid, bands: b,
  }
}

const results = []
const errors = []
const { browser, close } = await launch({ lifetimeMs: 25 * 60 * 1000 })
try {
  const ctx = browser.contexts()[0] ?? await browser.newContext()
  const page = await ctx.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  attachErrorLog(page, errors)
  await page.goto(`${BASE}?look=naturalist`, { waitUntil: 'domcontentloaded' })
  await page.waitForFunction(() => window.__twlt?.ready() && !document.documentElement.classList.contains('is-booting'), null, { timeout: 180000 })
  await page.evaluate(() => window.__twlt.setPaused(true))
  await page.waitForTimeout(3000)
  for (const s of SCENES) {
    await page.evaluate((s) => {
      const T = window.__twlt
      T.setLook('naturalist', true)
      T.setMoon(s.moon)
      T.setTime(s.t)
      T.camera.setMode('director')
      T.camera.goToView(s.view, true)
    }, s)
    await page.waitForTimeout(1500)
    if (!noShots) {
      await page.addStyleTag({ content: 'body *:not(canvas){visibility:hidden!important} canvas{visibility:visible!important}' }).then((h) => h.evaluate((el) => el.setAttribute('data-sound-shot', '')))
      await page.waitForTimeout(300)
      writeWebp(await page.screenshot(), join(out, `${s.id}.webp`), { width: 960, quality: 80 })
      await page.evaluate(() => document.querySelectorAll('style[data-sound-shot]').forEach((e) => e.remove()))
    }
    const t0 = Date.now()
    const r = await page.evaluate(async ({ seconds, events }) => window.__twlt.sound.render(seconds, events, 11), { seconds, events: s.events })
    const ms = Date.now() - t0
    const wav = join(out, `${s.id}.wav`)
    writeFileSync(wav, Buffer.from(r.wav, 'base64'))
    const a = analyse(wav)
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, '-c:a', 'aac', '-b:a', '112k', '-movflags', '+faststart', join(out, `${s.id}.m4a`)])
    if (!keepWav) unlinkSync(wav)
    const d = r.drivers
    const drivers = Object.fromEntries(['tod', 'y', 'above', 'shore', 'forest', 'overCanopy', 'fireD', 'canoeD', 'fog', 'mist', 'wind'].map((k) => [k, typeof d[k] === 'number' ? +d[k].toFixed(2) : d[k]]))
    const row = { ...s, renderMs: ms, layers: Object.fromEntries(Object.entries(r.layers).map(([k, v]) => [k, +v.toFixed(3)])), drivers, mix: r.mix, counts: r.counts, ...a }
    results.push(row)
    if (solo) {
      for (const [layer, g] of Object.entries(row.layers)) {
        if (g < 0.01) continue
        const rs = await page.evaluate(async ({ seconds, events, layer }) => {
          const S = window.__twlt.sound, keep = S.levels()
          for (const d of S.defs()) if (!['master', 'wildlife', 'width'].includes(d.key)) S.setLevel(d.key, d.key === layer ? keep[d.key] : 0)
          try { return await S.render(seconds, events, 11) } finally { for (const [k, v] of Object.entries(keep)) S.setLevel(k, v) }
        }, { seconds, events: s.events, layer })
        const f = join(out, `${s.id}.solo-${layer}.wav`)
        writeFileSync(f, Buffer.from(rs.wav, 'base64'))
        const a = analyse(f)
        unlinkSync(f)
        console.log(`   solo ${layer.padEnd(8)} ${String(a.lufs).padStart(6)} LUFS  TP ${String(a.truePeak).padStart(6)}  clicks ${a.clicks} (worst ${a.worstJump})  move ${a.movementDb} dB  width ${a.width}  ctr ${a.centroid}  ${JSON.stringify(a.bands)}`)
      }
    }
    console.log(`${s.id.padEnd(15)} ${String(a.lufs).padStart(6)} LUFS  TP ${String(a.truePeak).padStart(6)}  clicks ${a.clicks} (worst ${a.worstJump})  move ${a.movementDb} dB  width ${a.width} dB  ctr ${a.centroid} Hz  ${JSON.stringify(a.bands)}  render ${ms} ms`)
    console.log('   layers', JSON.stringify(row.layers), ' events', JSON.stringify(r.counts), ' drivers', JSON.stringify(drivers))
  }
} finally {
  await close()
}
writeFileSync(join(out, 'clips.json'), JSON.stringify({ seconds, results, errors }, null, 2))
console.log(errors.length ? `console errors:\n${errors.join('\n')}` : 'console errors: 0')
if (existsSync(join(out, 'clips.json'))) console.log('→', join(out, 'clips.json'))
