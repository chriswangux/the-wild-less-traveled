import { DayNightCycle, TimeColors } from '../scene/DayNightCycle'
import { fbm2D, simplex2D } from '../utils/noise'
import { lerp, clamp, smoothstep } from '../utils/math'

// ─── Types ───

interface Pt { x: number; y: number }

interface Tree {
  x: number; baseY: number
  h: number; w: number
  type: 'conifer' | 'deciduous' | 'bush'
  sway: number; tint: number
}

interface TreeLayer {
  terrain: Pt[]
  trees: Tree[]
  depth: number      // 0 = far, 1 = near
  parallax: number
  baseY: number      // vertical position
}

interface Cloud {
  x: number; y: number; w: number; h: number
  speed: number; opacity: number
  puffs: { dx: number; dy: number; r: number }[]
}

interface Star {
  x: number; y: number; size: number
  phase: number; speed: number; brightness: number
}

interface Firefly {
  x: number; y: number; baseX: number; baseY: number
  phase: number; speed: number; size: number
}

// ─── Color ───

function rgb(r: number, g: number, b: number): string {
  return `rgb(${Math.round(clamp(r, 0, 255))},${Math.round(clamp(g, 0, 255))},${Math.round(clamp(b, 0, 255))})`
}

function rgba(r: number, g: number, b: number, a: number): string {
  return `rgba(${Math.round(clamp(r, 0, 255))},${Math.round(clamp(g, 0, 255))},${Math.round(clamp(b, 0, 255))},${clamp(a, 0, 1).toFixed(3)})`
}

function mix3(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
}

function col255(c: { r: number; g: number; b: number }): [number, number, number] {
  return [c.r * 255, c.g * 255, c.b * 255]
}

// ─── Film grain ───

let grainCanvas: HTMLCanvasElement | null = null
let grainCtx: CanvasRenderingContext2D | null = null
const GRAIN_SZ = 256

function ensureGrain(): HTMLCanvasElement {
  if (!grainCanvas) {
    grainCanvas = document.createElement('canvas')
    grainCanvas.width = GRAIN_SZ
    grainCanvas.height = GRAIN_SZ
    grainCtx = grainCanvas.getContext('2d')!
  }
  return grainCanvas
}

function regenGrain() {
  ensureGrain()
  const id = grainCtx!.createImageData(GRAIN_SZ, GRAIN_SZ)
  const d = id.data
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.random() * 255
    d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255
  }
  grainCtx!.putImageData(id, 0, 0)
}

// ─── Scene2D ───

export class Scene2D {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private dayNight: DayNightCycle
  private getSeed: () => number

  private w = 0
  private h = 0
  private dpr = 1

  // Mountain ranges (no trees, just terrain silhouettes)
  private mountains: { profile: Pt[]; depth: number; parallax: number }[] = []

  // Tree layers — terrain + trees at various depths
  private treeLayers: TreeLayer[] = []

  // Foreground silhouette
  private fgTerrain: Pt[] = []

  private clouds: Cloud[] = []
  private stars: Star[] = []
  private fireflies: Firefly[] = []

  private cloudDrift = 0
  private wavePhase = 0
  private elapsed = 0
  private mouseX = 0.5
  private grainFrame = 0
  private lastSeed = -1

  constructor(canvas: HTMLCanvasElement, dayNight: DayNightCycle, getSeed: () => number) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    this.dayNight = dayNight
    this.getSeed = getSeed
    window.addEventListener('mousemove', (e) => { this.mouseX = e.clientX / window.innerWidth })
  }

  resize(w: number, h: number) {
    this.dpr = Math.min(window.devicePixelRatio, 2)
    this.w = w; this.h = h
    this.canvas.width = w * this.dpr
    this.canvas.height = h * this.dpr
    this.canvas.style.width = `${w}px`
    this.canvas.style.height = `${h}px`
    this.regenerate()
  }

  regenerate() {
    const seed = this.getSeed()
    this.lastSeed = seed
    this.genMountains(seed)
    this.genTreeLayers(seed)
    this.genForeground(seed)
    this.genClouds(seed)
    this.genStars(seed)
    this.genFireflies(seed)
  }

  // ─── Generation ───

  private prof(n: number, fn: (x: number) => number): Pt[] {
    const pts: Pt[] = []
    for (let i = 0; i <= n; i++) { const x = i / n; pts.push({ x, y: fn(x) }) }
    return pts
  }

  private sample(p: Pt[], nx: number): number {
    const idx = clamp(nx, 0, 1) * (p.length - 1)
    const i0 = Math.floor(idx)
    return lerp(p[i0].y, p[Math.min(i0 + 1, p.length - 1)].y, idx - i0)
  }

  private genMountains(seed: number) {
    this.mountains = []
    const ranges = [
      { base: 0.28, freq: 0.9, amp: 0.08, oct: 3, off: 10, depth: 0, px: 0.02 },
      { base: 0.33, freq: 1.3, amp: 0.08, oct: 3, off: 35, depth: 0.15, px: 0.035 },
      { base: 0.38, freq: 1.7, amp: 0.07, oct: 4, off: 70, depth: 0.30, px: 0.05 },
      { base: 0.43, freq: 2.2, amp: 0.06, oct: 4, off: 110, depth: 0.45, px: 0.07 },
    ]
    for (const r of ranges) {
      this.mountains.push({
        profile: this.prof(300, (x) => r.base + fbm2D(x * r.freq + seed + r.off, seed + r.off * 0.7, r.oct) * r.amp),
        depth: r.depth,
        parallax: r.px,
      })
    }
  }

  private genTreeLayers(seed: number) {
    this.treeLayers = []
    // 3 tree-bearing layers at different depths
    const configs = [
      { base: 0.50, freq: 2.5, amp: 0.05, oct: 5, off: 160, depth: 0.55, px: 0.10, treeCount: 55, treeScale: 0.6 },
      { base: 0.58, freq: 3.0, amp: 0.04, oct: 5, off: 220, depth: 0.72, px: 0.15, treeCount: 70, treeScale: 0.8 },
      { base: 0.68, freq: 2.8, amp: 0.04, oct: 5, off: 290, depth: 0.88, px: 0.22, treeCount: 50, treeScale: 1.0 },
    ]

    for (const c of configs) {
      const terrain = this.prof(300, (x) =>
        c.base + fbm2D(x * c.freq + seed + c.off, seed + c.off * 0.7, c.oct) * c.amp
      )

      const trees: Tree[] = []
      for (let i = 0; i < c.treeCount; i++) {
        const nx = (i + 0.5) / c.treeCount + simplex2D(i * 7.3 + seed + c.off, seed) * 0.006
        const ty = this.sample(terrain, nx)

        // Density gaps
        if (fbm2D(nx * 5 + seed + c.off * 2, seed + 40, 3) < -0.2) continue

        const typeN = simplex2D(nx * 10 + seed + c.off * 3, seed + 50)
        const type: Tree['type'] = typeN > 0.3 ? 'conifer' : typeN > -0.3 ? 'deciduous' : 'bush'
        const sz = (0.5 + Math.abs(simplex2D(nx * 14 + seed + c.off * 4, seed + 60)) * 0.8) * c.treeScale

        trees.push({
          x: nx,
          baseY: ty,
          h: (type === 'bush' ? 0.016 : type === 'conifer' ? 0.04 : 0.032) * sz,
          w: (type === 'bush' ? 0.01 : type === 'conifer' ? 0.007 : 0.014) * sz,
          type,
          sway: simplex2D(i * 3.1, seed) * Math.PI * 2,
          tint: Math.abs(simplex2D(nx * 20 + seed, seed + 80)),
        })
      }

      this.treeLayers.push({ terrain, trees, depth: c.depth, parallax: c.px, baseY: c.base })
    }
  }

  private genForeground(seed: number) {
    this.fgTerrain = this.prof(300, (x) =>
      0.82 + fbm2D(x * 3.0 + seed + 350, seed + 5, 5) * 0.06
    )
  }

  private genClouds(seed: number) {
    this.clouds = []
    for (let i = 0; i < 7; i++) {
      const puffs: Cloud['puffs'] = []
      const n = 5 + Math.floor(Math.abs(simplex2D(i + seed + 850, seed)) * 4)
      for (let j = 0; j < n; j++) {
        puffs.push({
          dx: simplex2D(i * 7 + j * 3 + seed, seed + 800) * 0.7,
          dy: simplex2D(i * 5 + j * 11 + seed, seed + 810) * 0.25,
          r: 0.3 + Math.abs(simplex2D(i * 13 + j * 7 + seed, seed + 820)) * 0.7,
        })
      }
      this.clouds.push({
        x: simplex2D(i + seed + 600, seed + 80) * 1.5 + 0.5,
        y: 0.05 + Math.abs(simplex2D(i + seed + 700, seed + 90)) * 0.1,
        w: 0.05 + Math.abs(simplex2D(i + seed + 800, seed + 100)) * 0.07,
        h: 0.01 + Math.abs(simplex2D(i + seed + 900, seed + 110)) * 0.006,
        speed: 0.001 + Math.abs(simplex2D(i + seed + 1000, seed + 120)) * 0.002,
        opacity: 0.06 + Math.abs(simplex2D(i + seed + 1100, seed + 130)) * 0.08,
        puffs,
      })
    }
  }

  private genStars(seed: number) {
    this.stars = []
    for (let i = 0; i < 220; i++) {
      this.stars.push({
        x: Math.sin(i * 127.1 + seed) * 0.5 + 0.5,
        y: (Math.sin(i * 311.7 + seed * 1.3) * 0.5 + 0.5) * 0.35,
        size: 0.2 + Math.pow(Math.random(), 4) * 2.2,
        phase: Math.random() * Math.PI * 2,
        speed: 0.2 + Math.random() * 1.2,
        brightness: 0.3 + Math.random() * 0.7,
      })
    }
  }

  private genFireflies(seed: number) {
    this.fireflies = []
    for (let i = 0; i < 20; i++) {
      const bx = 0.08 + Math.random() * 0.84
      const by = 0.50 + Math.random() * 0.18
      this.fireflies.push({
        x: bx, y: by, baseX: bx, baseY: by,
        phase: Math.random() * Math.PI * 2,
        speed: 0.15 + Math.random() * 0.4,
        size: 1 + Math.random() * 1.5,
      })
    }
  }

  // ─── Update ───

  update(dt: number) {
    this.elapsed += dt
    this.cloudDrift += dt * 0.006
    this.wavePhase += dt
    this.grainFrame++
    for (const ff of this.fireflies) {
      ff.x = ff.baseX + Math.sin(this.elapsed * ff.speed + ff.phase) * 0.012
      ff.y = ff.baseY + Math.cos(this.elapsed * ff.speed * 0.7 + ff.phase) * 0.008
    }
    if (this.getSeed() !== this.lastSeed) this.regenerate()
  }

  // ─── Render ───

  render() {
    const ctx = this.ctx
    ctx.save()
    ctx.scale(this.dpr, this.dpr)

    const colors = this.dayNight.colors
    const sunI = colors.sunIntensity
    const tod = this.dayNight.timeOfDay
    const px = (this.mouseX - 0.5) * 2
    const fog = col255(colors.fogColor)
    const sun = col255(colors.sunColor)

    // --- Scene ---
    this.paintSky(ctx, fog, sun, sunI, tod)
    this.paintStars(ctx, sunI)
    this.paintCelestial(ctx, tod, sunI, sun)
    this.paintClouds(ctx, fog, sunI, px)

    // Mountains (no trees)
    for (const m of this.mountains) {
      this.paintMountain(ctx, m.profile, m.depth, m.parallax * px, fog, sunI)
    }

    // Tree layers (terrain + trees)
    for (const tl of this.treeLayers) {
      this.paintTreeLayer(ctx, tl, px, fog, sunI)
    }

    // Foreground dark silhouette
    this.paintForeground(ctx, px, fog, sunI)

    // Atmospheric
    this.paintFireflies(ctx, sunI, px)
    this.paintHaze(ctx, fog, sunI, tod)

    // Post
    this.postColorGrade(ctx, sunI)
    this.postVignette(ctx, sunI)
    this.postLetterbox(ctx)
    this.postGrain(ctx, sunI)

    ctx.restore()
  }

  // ────────────────────────────
  //  PAINTING
  // ────────────────────────────

  /** Compute layer color from fog + depth + sunlight */
  private layerColor(fog: [number, number, number], depth: number, sunI: number): [number, number, number] {
    // Atmospheric perspective: far=fog, near=dark earth
    const fogMix = lerp(0.92, 0.08, depth)
    const earth: [number, number, number] = [
      lerp(18, 35, sunI) + depth * 8,
      lerp(22, 45, sunI) + depth * 5,
      lerp(14, 22, sunI) + depth * 2,
    ]
    return mix3(earth, fog, fogMix)
  }

  // ─── Sky ───

  private paintSky(ctx: CanvasRenderingContext2D, fog: [number, number, number], _sun: [number, number, number], sunI: number, tod: number) {
    const w = this.w, h = this.h

    const zenith: [number, number, number] = [
      clamp(fog[0] * 0.15 + lerp(3, 18, sunI), 0, 255),
      clamp(fog[1] * 0.15 + lerp(3, 14, sunI), 0, 255),
      clamp(fog[2] * 0.35 + lerp(15, 38, sunI), 0, 255),
    ]

    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, rgb(zenith[0], zenith[1], zenith[2]))
    grad.addColorStop(0.30, rgb(
      lerp(zenith[0], fog[0], 0.5),
      lerp(zenith[1], fog[1], 0.5),
      lerp(zenith[2], fog[2], 0.5)
    ))

    // Golden hour warm band
    const golden = smoothstep(0.15, 0.25, tod) * smoothstep(0.35, 0.25, tod)
      + smoothstep(0.65, 0.76, tod) * smoothstep(0.88, 0.76, tod)
    if (golden > 0.01) {
      grad.addColorStop(0.42, rgb(
        clamp(fog[0] + 45 * golden, 0, 255),
        clamp(fog[1] + 12 * golden, 0, 255),
        clamp(fog[2] - 12 * golden, 0, 255)
      ))
    }

    grad.addColorStop(0.50, rgb(fog[0], fog[1], fog[2]))

    // Ground continuation
    const ground = [fog[0] * 0.2 + 4, fog[1] * 0.18 + 4, fog[2] * 0.15 + 3] as [number, number, number]
    grad.addColorStop(0.80, rgb(fog[0] * 0.4, fog[1] * 0.35, fog[2] * 0.3))
    grad.addColorStop(1, rgb(ground[0], ground[1], ground[2]))

    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)
  }

  // ─── Stars ───

  private paintStars(ctx: CanvasRenderingContext2D, sunI: number) {
    if (sunI > 0.3) return
    const a = smoothstep(0.3, 0.0, sunI)
    for (const s of this.stars) {
      const tw = 0.5 + 0.5 * Math.sin(this.elapsed * s.speed + s.phase)
      const alpha = a * tw * s.brightness * 0.6
      ctx.fillStyle = s.phase > Math.PI
        ? rgba(240, 225, 200, alpha)
        : rgba(200, 215, 240, alpha)
      ctx.beginPath()
      ctx.arc(s.x * this.w, s.y * this.h, s.size, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // ─── Sun / Moon ───

  private paintCelestial(ctx: CanvasRenderingContext2D, tod: number, sunI: number, sun: [number, number, number]) {
    const angle = (tod - 0.2) / 0.6 * Math.PI

    if (tod > 0.17 && tod < 0.83) {
      const sx = (0.2 + Math.cos(Math.PI - angle) * 0.3 + 0.3) * this.w
      const sy = (0.28 - Math.sin(angle) * 0.24) * this.h
      const r = lerp(14, 20, sunI)

      // Atmospheric glow
      const glow = ctx.createRadialGradient(sx, sy, 0, sx, sy, r * 14)
      glow.addColorStop(0, rgba(sun[0], sun[1], sun[2], 0.18 * sunI))
      glow.addColorStop(0.1, rgba(sun[0], sun[1], sun[2], 0.06 * sunI))
      glow.addColorStop(0.35, rgba(sun[0], sun[1], sun[2], 0.015 * sunI))
      glow.addColorStop(1, rgba(sun[0], sun[1], sun[2], 0))
      ctx.fillStyle = glow
      ctx.fillRect(0, 0, this.w, this.h)

      // Core
      const core = ctx.createRadialGradient(sx, sy, 0, sx, sy, r * 1.5)
      core.addColorStop(0, rgba(255, 252, 242, 0.95 * sunI))
      core.addColorStop(0.35, rgba(sun[0], sun[1], sun[2], 0.4 * sunI))
      core.addColorStop(1, rgba(sun[0], sun[1], sun[2], 0))
      ctx.fillStyle = core
      ctx.beginPath()
      ctx.arc(sx, sy, r * 1.5, 0, Math.PI * 2)
      ctx.fill()
    }

    // Moon
    if (tod < 0.2 || tod > 0.82) {
      const ma = tod < 0.2 ? smoothstep(0.2, 0.04, tod) : smoothstep(0.82, 0.96, tod)
      const mx = 0.6 * this.w, my = 0.1 * this.h

      const mg = ctx.createRadialGradient(mx, my, 0, mx, my, 60)
      mg.addColorStop(0, rgba(190, 200, 228, ma * 0.12))
      mg.addColorStop(1, rgba(190, 200, 228, 0))
      ctx.fillStyle = mg
      ctx.fillRect(0, 0, this.w, this.h)

      ctx.fillStyle = rgba(215, 215, 228, ma * 0.8)
      ctx.beginPath()
      ctx.arc(mx, my, 11, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // ─── Clouds ───

  private paintClouds(ctx: CanvasRenderingContext2D, fog: [number, number, number], sunI: number, px: number) {
    for (const cloud of this.clouds) {
      const cx = ((cloud.x + this.cloudDrift * cloud.speed * 80 + px * 0.015) % 1.6) - 0.3
      const cxPx = cx * this.w, cyPx = cloud.y * this.h
      const wPx = cloud.w * this.w, hPx = cloud.h * this.h
      const alpha = cloud.opacity * lerp(0.5, 1.0, sunI)

      for (const puff of cloud.puffs) {
        const ppx = cxPx + puff.dx * wPx
        const ppy = cyPx + puff.dy * hPx
        const pr = puff.r * Math.max(wPx, hPx) * 0.6

        const g = ctx.createRadialGradient(ppx, ppy, 0, ppx, ppy, pr)
        g.addColorStop(0, rgba(fog[0] + 30, fog[1] + 28, fog[2] + 22, alpha * 0.6))
        g.addColorStop(0.5, rgba(fog[0] + 15, fog[1] + 14, fog[2] + 10, alpha * 0.2))
        g.addColorStop(1, rgba(fog[0], fog[1], fog[2], 0))
        ctx.fillStyle = g
        ctx.fillRect(ppx - pr, ppy - pr, pr * 2, pr * 2)
      }
    }
  }

  // ─── Mountain (no trees) ───

  private paintMountain(ctx: CanvasRenderingContext2D, profile: Pt[], depth: number, parallax: number, fog: [number, number, number], sunI: number) {
    const c = this.layerColor(fog, depth, sunI)

    ctx.fillStyle = rgb(c[0], c[1], c[2])
    ctx.beginPath()
    ctx.moveTo(-this.w * 0.3, this.h)
    for (const pt of profile) ctx.lineTo((pt.x + parallax) * this.w, pt.y * this.h)
    ctx.lineTo(this.w * 1.3, this.h)
    ctx.closePath()
    ctx.fill()
  }

  // ─── Tree Layer (terrain + trees) ───

  private paintTreeLayer(ctx: CanvasRenderingContext2D, tl: TreeLayer, px: number, fog: [number, number, number], sunI: number) {
    const parallax = tl.parallax * px
    const c = this.layerColor(fog, tl.depth, sunI)

    // Terrain fill with vertical gradient
    const minY = Math.min(...tl.terrain.map(p => p.y)) * this.h - 2
    const grad = ctx.createLinearGradient(0, minY, 0, this.h)

    // Rim light at top edge
    const rimI = tl.depth * sunI * 0.12
    grad.addColorStop(0, rgb(c[0] + rimI * 60, c[1] + rimI * 45, c[2] + rimI * 25))
    grad.addColorStop(0.08, rgb(c[0], c[1], c[2]))
    grad.addColorStop(1, rgb(c[0] * 0.6, c[1] * 0.55, c[2] * 0.6))

    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.moveTo(-this.w * 0.3, this.h + 5)
    for (const pt of tl.terrain) ctx.lineTo((pt.x + parallax) * this.w, pt.y * this.h)
    ctx.lineTo(this.w * 1.3, this.h + 5)
    ctx.closePath()
    ctx.fill()

    // Trees — colored as atmospheric silhouettes, slightly darker than terrain
    const sway = Math.sin(this.elapsed * 0.5) * 0.0015

    for (const tree of tl.trees) {
      const tx = (tree.x + parallax) * this.w
      const ty = tree.baseY * this.h
      const th = tree.h * this.h
      const tw = tree.w * this.w
      const topX = tx + sway * Math.sin(this.elapsed * 0.8 + tree.sway) * this.w

      // Tree color: darker than terrain, with per-tree tint variation
      const tintShift = tree.tint * 6
      const tc: [number, number, number] = [
        c[0] * 0.65 + tintShift * 0.3,
        c[1] * 0.7 + tintShift,
        c[2] * 0.6 + tintShift * 0.2,
      ]
      // Even darker shadow tone
      const sc: [number, number, number] = [tc[0] * 0.7, tc[1] * 0.7, tc[2] * 0.7]

      if (tree.type === 'conifer') {
        // Layered triangle conifer
        ctx.fillStyle = rgb(sc[0], sc[1], sc[2])
        ctx.beginPath()
        ctx.moveTo(topX, ty - th)
        ctx.lineTo(tx - tw * 1.1, ty)
        ctx.lineTo(tx + tw * 1.1, ty)
        ctx.closePath()
        ctx.fill()

        ctx.fillStyle = rgb(tc[0], tc[1], tc[2])
        ctx.beginPath()
        ctx.moveTo(topX, ty - th * 0.95)
        ctx.lineTo(tx - tw * 0.8, ty - th * 0.15)
        ctx.lineTo(tx + tw * 0.8, ty - th * 0.15)
        ctx.closePath()
        ctx.fill()

        // Trunk
        ctx.fillStyle = rgb(sc[0] * 0.7, sc[1] * 0.6, sc[2] * 0.5)
        ctx.fillRect(tx - tw * 0.12, ty, tw * 0.24, th * 0.1)

      } else if (tree.type === 'deciduous') {
        // Trunk
        ctx.fillStyle = rgb(sc[0] * 0.7, sc[1] * 0.6, sc[2] * 0.5)
        ctx.fillRect(tx - tw * 0.08, ty - th * 0.35, tw * 0.16, th * 0.38)

        // Canopy — overlapping circles
        ctx.fillStyle = rgb(sc[0], sc[1], sc[2])
        ctx.beginPath()
        ctx.arc(topX + tw * 0.15, ty - th * 0.55, tw * 0.85, 0, Math.PI * 2)
        ctx.fill()

        ctx.fillStyle = rgb(tc[0], tc[1], tc[2])
        ctx.beginPath()
        ctx.arc(topX - tw * 0.08, ty - th * 0.62, tw * 0.75, 0, Math.PI * 2)
        ctx.fill()

      } else {
        // Bush
        ctx.fillStyle = rgb(tc[0] * 0.9, tc[1] * 0.95, tc[2] * 0.85)
        ctx.beginPath()
        ctx.ellipse(tx, ty - th * 0.3, tw * 1.1, th * 0.45, 0, 0, Math.PI * 2)
        ctx.fill()
      }
    }
  }

  // ─── Foreground ───

  private paintForeground(ctx: CanvasRenderingContext2D, px: number, fog: [number, number, number], sunI: number) {
    const parallax = px * 0.28
    const c = this.layerColor(fog, 1.0, sunI)
    // Foreground is very dark
    const darkC: [number, number, number] = [c[0] * 0.35, c[1] * 0.3, c[2] * 0.35]

    const grad = ctx.createLinearGradient(0, this.h * 0.78, 0, this.h)
    grad.addColorStop(0, rgb(darkC[0], darkC[1], darkC[2]))
    grad.addColorStop(1, rgb(darkC[0] * 0.4, darkC[1] * 0.4, darkC[2] * 0.4))

    ctx.fillStyle = grad
    ctx.beginPath()
    ctx.moveTo(-this.w * 0.3, this.h + 5)
    for (const pt of this.fgTerrain) ctx.lineTo((pt.x + parallax) * this.w, pt.y * this.h)
    ctx.lineTo(this.w * 1.3, this.h + 5)
    ctx.closePath()
    ctx.fill()
  }

  // ─── Fireflies ───

  private paintFireflies(ctx: CanvasRenderingContext2D, sunI: number, px: number) {
    if (sunI > 0.2) return
    const inten = smoothstep(0.2, 0.02, sunI)
    ctx.save()
    ctx.globalCompositeOperation = 'lighter'
    for (const ff of this.fireflies) {
      const pulse = 0.3 + 0.7 * Math.pow(Math.sin(this.elapsed * ff.speed * 2.5 + ff.phase) * 0.5 + 0.5, 2)
      const a = inten * pulse * 0.5
      const fx = (ff.x + px * 0.1) * this.w, fy = ff.y * this.h

      const g = ctx.createRadialGradient(fx, fy, 0, fx, fy, ff.size * 10)
      g.addColorStop(0, rgba(210, 195, 100, a))
      g.addColorStop(0.2, rgba(190, 175, 70, a * 0.35))
      g.addColorStop(1, rgba(190, 175, 70, 0))
      ctx.fillStyle = g
      ctx.fillRect(fx - ff.size * 10, fy - ff.size * 10, ff.size * 20, ff.size * 20)

      ctx.fillStyle = rgba(255, 245, 180, a)
      ctx.beginPath()
      ctx.arc(fx, fy, ff.size * 0.6, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  // ─── Atmospheric haze ───

  private paintHaze(ctx: CanvasRenderingContext2D, fog: [number, number, number], sunI: number, tod: number) {
    // Dawn/dusk mist
    const dawnMist = smoothstep(0.15, 0.24, tod) * smoothstep(0.40, 0.24, tod)
    const duskMist = smoothstep(0.68, 0.78, tod) * smoothstep(0.95, 0.78, tod)
    const mist = Math.max(dawnMist, duskMist)

    if (mist > 0.01) {
      for (let i = 0; i < 3; i++) {
        const y = this.h * (0.42 + i * 0.12)
        const drift = Math.sin(this.elapsed * 0.08 + i * 2.5) * 45
        const g = ctx.createRadialGradient(this.w * 0.5 + drift, y, 0, this.w * 0.5 + drift, y, this.w * 0.5)
        const a = mist * lerp(0.09, 0.03, i / 2)
        g.addColorStop(0, rgba(fog[0] + 25, fog[1] + 22, fog[2] + 18, a))
        g.addColorStop(0.6, rgba(fog[0] + 10, fog[1] + 8, fog[2] + 6, a * 0.3))
        g.addColorStop(1, rgba(fog[0], fog[1], fog[2], 0))
        ctx.fillStyle = g
        ctx.fillRect(0, y - this.h * 0.14, this.w, this.h * 0.28)
      }
    }

    // Persistent mid-scene haze
    const hazeA = lerp(0.035, 0.012, sunI)
    const hazeG = ctx.createLinearGradient(0, this.h * 0.35, 0, this.h * 0.65)
    hazeG.addColorStop(0, rgba(fog[0], fog[1], fog[2], 0))
    hazeG.addColorStop(0.5, rgba(fog[0], fog[1], fog[2], hazeA))
    hazeG.addColorStop(1, rgba(fog[0], fog[1], fog[2], 0))
    ctx.fillStyle = hazeG
    ctx.fillRect(0, this.h * 0.35, this.w, this.h * 0.3)
  }

  // ────────────────────────────
  //  POST PROCESSING
  // ────────────────────────────

  private postColorGrade(ctx: CanvasRenderingContext2D, sunI: number) {
    // Lifted blacks
    ctx.fillStyle = rgba(lerp(8, 3, sunI), lerp(5, 2, sunI), lerp(12, 5, sunI), 0.1)
    ctx.fillRect(0, 0, this.w, this.h)

    // Teal shadows / warm highlights
    const tg = ctx.createLinearGradient(0, 0, 0, this.h)
    tg.addColorStop(0, rgba(lerp(160, 240, sunI), lerp(130, 190, sunI), lerp(90, 140, sunI), 0.025 * sunI))
    tg.addColorStop(0.5, 'rgba(0,0,0,0)')
    tg.addColorStop(1, rgba(15, lerp(35, 45, sunI), lerp(48, 58, sunI), 0.03))
    ctx.fillStyle = tg
    ctx.fillRect(0, 0, this.w, this.h)
  }

  private postVignette(ctx: CanvasRenderingContext2D, sunI: number) {
    const cx = this.w * 0.5, cy = this.h * 0.42
    const r = Math.max(this.w, this.h) * 0.65
    const s = lerp(0.45, 0.25, sunI)
    const g = ctx.createRadialGradient(cx, cy, r * 0.35, cx, cy, r)
    g.addColorStop(0, 'rgba(0,0,0,0)')
    g.addColorStop(0.55, rgba(0, 0, 0, s * 0.2))
    g.addColorStop(1, rgba(0, 0, 0, s))
    ctx.fillStyle = g
    ctx.fillRect(0, 0, this.w, this.h)
  }

  private postLetterbox(ctx: CanvasRenderingContext2D) {
    const targetR = 2.35
    const curR = this.w / this.h
    if (curR < targetR) {
      const barH = this.h * 0.04
      let g = ctx.createLinearGradient(0, 0, 0, barH)
      g.addColorStop(0, 'rgba(0,0,0,0.7)'); g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g; ctx.fillRect(0, 0, this.w, barH)
      g = ctx.createLinearGradient(0, this.h - barH, 0, this.h)
      g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,0.7)')
      ctx.fillStyle = g; ctx.fillRect(0, this.h - barH, this.w, barH)
    } else {
      const barH = (this.h - this.w / targetR) * 0.5
      if (barH > 2) {
        ctx.fillStyle = 'rgba(0,0,0,0.85)'
        ctx.fillRect(0, 0, this.w, barH)
        ctx.fillRect(0, this.h - barH, this.w, barH)
      }
    }
  }

  private postGrain(ctx: CanvasRenderingContext2D, sunI: number) {
    if (this.grainFrame % 3 === 0) regenGrain()
    const gc = ensureGrain()
    ctx.save()
    ctx.globalAlpha = lerp(0.05, 0.018, sunI)
    ctx.globalCompositeOperation = 'overlay'
    const pat = ctx.createPattern(gc, 'repeat')
    if (pat) { ctx.fillStyle = pat; ctx.fillRect(0, 0, this.w, this.h) }
    ctx.restore()
  }

  dispose() {}
}
