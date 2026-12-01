import type { World } from '../render/World'
import type { MapParams } from './fieldMapParams'
import type { MapPoint } from '../render/TrailNetwork'

export const MAP_SIZE = 640
const GRID = 256
const PALETTES = {
  light: { land: [225, 217, 191], forest: [157, 175, 140], rock: [190, 181, 160], snow: [243, 237, 218], water: [132, 169, 173], deep: [92, 139, 152], ink: [84, 83, 61] },
  dark: { land: [62, 70, 53], forest: [38, 62, 48], rock: [81, 80, 64], snow: [128, 129, 111], water: [38, 76, 86], deep: [23, 49, 66], ink: [188, 189, 157] },
}

/** The Camera panel's baked-heightfield cartography, with a fixed reading light and field-map inks. */
export class FieldMapTerrain {
  readonly canvas = document.createElement('canvas')
  private readonly grid = document.createElement('canvas')
  private readonly image = new ImageData(GRID, GRID)
  private cells: { h: Float32Array; forest: Float32Array; light: Float32Array; slope: Float32Array; contour: Uint8Array } | null = null
  private span = { cx: 0, cz: 0, side: 4096 }
  private key = ''

  constructor() {
    this.canvas.width = this.canvas.height = MAP_SIZE
    this.canvas.setAttribute('aria-hidden', 'true')
    this.grid.width = this.grid.height = GRID
  }

  point(x: number, z: number): [number, number] {
    return [((x - this.span.cx) / this.span.side + 0.5) * MAP_SIZE, ((z - this.span.cz) / this.span.side + 0.5) * MAP_SIZE]
  }

  get metresAcross(): number { return this.span.side }

  setWorld(w: World, places: readonly MapPoint[]): void {
    let x0 = -300, x1 = 500, z0 = -1500, z1 = 1350
    const include = (x: number, z: number): void => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z) }
    for (const p of places) include(p.x, p.z)
    for (const trail of w.trails) for (let i = 0; i < trail.points.length; i += 18) include(trail.points[i], trail.points[i + 2])
    const side = Math.min(w.hf.world, Math.max(x1 - x0, z1 - z0) * 1.14)
    const limit = (w.hf.world - side) / 2
    this.span = { cx: Math.max(-limit, Math.min(limit, (x0 + x1) / 2)), cz: Math.max(-limit, Math.min(limit, (z0 + z1) / 2)), side }
    const N = GRID, h = new Float32Array(N * N), forest = new Float32Array(N * N)
    const light = new Float32Array(N * N), slope = new Float32Array(N * N), contour = new Uint8Array(N * N)
    const step = side / N
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = this.span.cx + (i + 0.5 - N / 2) * step, z = this.span.cz + (j + 0.5 - N / 2) * step
      h[j * N + i] = w.heightAt(x, z)
      forest[j * N + i] = Math.min(1, Math.max(0, (w.hf.ecoAt(x, z, 3) - 0.05) / 0.35))
    }
    const at = (i: number, j: number): number => Math.max(0, h[Math.max(0, Math.min(N - 1, j)) * N + Math.max(0, Math.min(N - 1, i))])
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i
      const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * step), dz = (at(i, j + 1) - at(i, j - 1)) / (2 * step)
      const length = Math.hypot(dx, 1, dz), c = Math.floor(Math.max(0, h[k]) / 50)
      slope[k] = 1 / length
      light[k] = Math.max(0, (dx * 0.5 + 0.7 + dz * 0.5) / length)
      if (h[k] > 0 && (c % 5 === 0 || slope[k] > 0.75)
        && (Math.floor(at(i + 1, j) / 50) !== c || Math.floor(at(i, j + 1) / 50) !== c)) contour[k] = c % 5 === 0 ? 2 : 1
    }
    this.cells = { h, forest, light, slope, contour }
    this.key = ''
  }

  draw(theme: 'light' | 'dark', params: MapParams): void {
    const c = this.cells
    if (!c) return
    const key = `${theme}|${params.relief}|${params.contours}|${params.grain}`
    if (key === this.key) return
    this.key = key
    const P = PALETTES[theme], data = this.image.data
    for (let k = 0; k < GRID * GRID; k++) {
      const h = c.h[k], steep = Math.min(0.8, Math.max(0, (0.86 - c.slope[k]) * 2))
      const snow = Math.min(1, Math.max(0, (h - 420) / 180)) * (1 - steep * 0.6)
      const lit = 1 + (c.light[k] - 0.65) * params.relief * 0.75
      const grain = (((k * 1747 + k * k * 31) % 101) / 50 - 1) * params.grain * 12
      for (let channel = 0; channel < 3; channel++) {
        let v: number
        if (h < 0) v = P.water[channel] + (P.deep[channel] - P.water[channel]) * Math.min(1, -h / 40)
        else {
          v = P.land[channel] + (P.forest[channel] - P.land[channel]) * c.forest[k]
          v += (P.rock[channel] - v) * steep
          v += (P.snow[channel] - v) * snow
          v *= lit
          if (c.contour[k]) v += (P.ink[channel] - v) * params.contours * (c.contour[k] === 2 ? 0.5 : 0.24)
        }
        data[k * 4 + channel] = v + grain
      }
      data[k * 4 + 3] = 255
    }
    this.grid.getContext('2d')!.putImageData(this.image, 0, 0)
    const ctx = this.canvas.getContext('2d')!
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(this.grid, 0, 0, MAP_SIZE, MAP_SIZE)
  }

  path(points: Float32Array, stride = 3): string {
    let d = ''
    for (let i = 0; i < points.length; i += 3 * stride) d += `${d ? 'L' : 'M'}${this.point(points[i], points[i + 2]).map((n) => n.toFixed(1)).join(',')}`
    if (points.length >= 3) d += `L${this.point(points[points.length - 3], points[points.length - 1]).map((n) => n.toFixed(1)).join(',')}`
    return d
  }
}
