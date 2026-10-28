// Burn-in: a piece arrives the way it was made. An uneven front of heat travels up the panel; just
// ahead of it the placeholder scorches, on it a thin ember line glows, and behind it the real image
// is left — like a pen tip passing over wood. The field is a low-res noise + gradient threshold
// (cheap per frame), upscaled with smoothing for an organic edge. When it ends, the canvas shows
// exactly the image, so handing over to the <img> is invisible.
import { clamp, ease, mulberry32 } from './ease'

export interface BurnOpts {
  dur: number
  direction: 'rise' | 'sweep'
  seed: number
  dark: boolean
}

function valueNoise(seed: number, cols: number, rows: number) {
  const rnd = mulberry32(seed)
  const lat = new Float32Array((cols + 2) * (rows + 2)).map(() => rnd())
  const at = (x: number, y: number) => lat[y * (cols + 2) + x]
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y)
    const xf = x - xi, yf = y - yi
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf)
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1)
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v
  }
}

export function burnIn(frame: HTMLElement, img: HTMLImageElement, o: BurnOpts) {
  let raf = 0
  let cancelled = false
  const canvas = document.createElement('canvas')
  canvas.className = 'burn'
  canvas.setAttribute('aria-hidden', 'true')
  frame.appendChild(canvas)

  const r = frame.getBoundingClientRect()
  const dpr = Math.min(devicePixelRatio || 1, 2)
  let W = Math.max(2, Math.round(r.width * dpr))
  let H = Math.max(2, Math.round(r.height * dpr))
  const cap = 1500 / Math.max(W, H)
  if (cap < 1) {
    W = Math.round(W * cap)
    H = Math.round(H * cap)
  }
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')!
  const work = document.createElement('canvas')
  work.width = W
  work.height = H
  const wctx = work.getContext('2d')!

  // the field
  const GW = 128
  const GH = Math.max(8, Math.round((GW * H) / W))
  const n1 = valueNoise(o.seed, 10, 10)
  const n2 = valueNoise(o.seed + 17, 34, 34)
  const field = new Float32Array(GW * GH)
  for (let y = 0; y < GH; y++)
    for (let x = 0; x < GW; x++) {
      const u = x / GW, v = y / GH
      const n = n1(u * 8, v * 8) * 0.7 + n2(u * 32, v * 32) * 0.3
      const g = o.direction === 'sweep' ? ((1 - v) + u) / 2 : 1 - v
      field[y * GW + x] = g * 0.74 + n * 0.26
    }
  const mk = () => {
    const c = document.createElement('canvas')
    c.width = GW
    c.height = GH
    const x = c.getContext('2d')!
    return { c, x, d: x.createImageData(GW, GH) }
  }
  const mask = mk(), rim = mk(), char = mk()

  // a few wisps lifting off the front
  const rnd = mulberry32(o.seed + 5)
  const wisps: { x: number; y: number; vx: number; vy: number; life: number; age: number; r: number }[] = []

  const front = ease('breath')
  const t0 = performance.now()
  let lastNow = t0
  const promise = new Promise<void>((resolve) => {
    const step = (now: number) => {
      if (cancelled) return resolve()
      const t = clamp((now - t0) / o.dur)
      const dt = Math.min(64, now - lastNow) / 1000
      lastNow = now
      const th = -0.1 + front(t) * 1.24
      const md = mask.d.data, rd = rim.d.data, cd = char.d.data
      let rimSumX = 0, rimSumY = 0, rimN = 0
      for (let i = 0, j = 0; i < field.length; i++, j += 4) {
        const f = field[i]
        const a = clamp((th - f) / 0.03)
        md[j + 3] = (a * a * (3 - 2 * a)) * 255
        const e = (f - th + 0.008) / 0.02
        const rv = Math.exp(-e * e)
        rd[j] = 255
        rd[j + 1] = 120 + 110 * rv
        rd[j + 2] = 40 + 120 * rv * rv * rv
        rd[j + 3] = rv * 235
        const c = clamp((th + 0.1 - f) / 0.1) * (1 - a)
        cd[j] = 46
        cd[j + 1] = 25
        cd[j + 2] = 12
        cd[j + 3] = c * 150
        if (rv > 0.6 && (i & 7) === 0) {
          rimSumX += i % GW
          rimSumY += (i / GW) | 0
          rimN++
        }
      }
      mask.x.putImageData(mask.d, 0, 0)
      rim.x.putImageData(rim.d, 0, 0)
      char.x.putImageData(char.d, 0, 0)

      ctx.clearRect(0, 0, W, H)
      ctx.imageSmoothingEnabled = true
      ctx.globalCompositeOperation = 'source-over'
      ctx.drawImage(char.c, 0, 0, W, H)
      wctx.globalCompositeOperation = 'source-over'
      wctx.clearRect(0, 0, W, H)
      wctx.drawImage(img, 0, 0, W, H)
      wctx.globalCompositeOperation = 'destination-in'
      wctx.drawImage(mask.c, 0, 0, W, H)
      ctx.drawImage(work, 0, 0)
      ctx.globalCompositeOperation = o.dark ? 'lighter' : 'screen'
      ctx.globalAlpha = 1 - clamp((t - 0.9) / 0.1)
      ctx.drawImage(rim.c, 0, 0, W, H)
      ctx.globalAlpha = 1

      // wisps: born on the front, rise and thin out
      if (rimN && t < 0.92 && wisps.length < 40 && rnd() < 0.6) {
        wisps.push({
          x: ((rimSumX / rimN + (rnd() - 0.5) * GW * 0.6) / GW) * W,
          y: ((rimSumY / rimN) / GH) * H,
          vx: (rnd() - 0.5) * 18 * dpr,
          vy: -(26 + rnd() * 30) * dpr,
          life: 0.9 + rnd() * 0.8,
          age: 0,
          r: (6 + rnd() * 10) * dpr,
        })
      }
      ctx.globalCompositeOperation = 'source-over'
      for (let i = wisps.length - 1; i >= 0; i--) {
        const w = wisps[i]
        w.age += dt
        if (w.age > w.life) {
          wisps.splice(i, 1)
          continue
        }
        w.x += (w.vx + Math.sin(w.age * 4 + i) * 10 * dpr) * dt
        w.y += w.vy * dt
        const k = w.age / w.life
        const rr = w.r * (1 + k * 1.8)
        const g = ctx.createRadialGradient(w.x, w.y, 0, w.x, w.y, rr)
        const a = (1 - k) * k * 4 * 0.08
        const col = o.dark ? '200,188,176' : '120,104,90'
        g.addColorStop(0, `rgba(${col},${a})`)
        g.addColorStop(1, `rgba(${col},0)`)
        ctx.fillStyle = g
        ctx.fillRect(w.x - rr, w.y - rr, rr * 2, rr * 2)
      }

      if (t >= 1 && !wisps.length) return resolve()
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  })
  return {
    canvas,
    promise,
    cancel() {
      cancelled = true
      cancelAnimationFrame(raf)
    },
  }
}
