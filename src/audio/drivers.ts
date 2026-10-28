/**
 * What the soundscape listens to: the scene sampled into a flat, reused record of numbers ~12×/s.
 * Everything here is read from the engine — the clock, the camera, the land and its water, the
 * forest, the fire, the canoe, the flock — never guessed. Nothing allocates per sample except the
 * campfire's own info() (a few small arrays, 12×/s).
 */
import type { Engine } from '../render/Engine'
import { G } from '../render/globals'
import { vnoise } from './noise'

export interface Drivers {
  ready: boolean
  /** 2D view: a still illustration — the listener stands at the valley's default place */
  flat: boolean
  tod: number
  sunY: number
  x: number; y: number; z: number
  /** horizontal forward and right (unit), for panning */
  fx: number; fz: number
  ground: number
  /** metres above the land (or the water) under the listener */
  above: number
  /** metres to the nearest open water (0 over it) and the unit direction towards it */
  shore: number; wx: number; wz: number
  /** forest density around the listener, 0–1, and how far above the canopy top the ear is */
  forest: number; overCanopy: number
  fire: number; fireD: number; fireX: number; fireZ: number
  canoeD: number; canoeX: number; canoeZ: number
  flockD: number; flockX: number; flockZ: number
  view: string | null
  /** the fog view, eased 0–1, and the morning mist pooled near the water */
  fog: number; mist: number
  /** the lake's wind (m/s, the water panel) */
  wind: number
}

export const blankDrivers = (): Drivers => ({
  ready: false, flat: false, tod: 0.5, sunY: 1, x: 0, y: 40, z: 300, fx: 0, fz: -1, ground: 0, above: 40,
  shore: 300, wx: 0, wz: -1, forest: 0.2, overCanopy: 40, fire: 0, fireD: 1e4, fireX: 0, fireZ: 0,
  canoeD: 1e4, canoeX: 0, canoeZ: 0, flockD: 1e4, flockX: 0, flockZ: 0, view: null, fog: 0, mist: 0, wind: 1.6,
})

const RING = 16
const RADII = [3, 6, 12, 20, 32, 48, 72, 100, 140]
const COS = Float32Array.from({ length: RING }, (_, i) => Math.cos((i / RING) * Math.PI * 2))
const SIN = Float32Array.from({ length: RING }, (_, i) => Math.sin((i / RING) * Math.PI * 2))
const sstep = (a: number, b: number, x: number): number => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }

export class SceneProbe {
  private bakedFor: unknown = null
  /** coarse distance-to-water over the whole world (32 m cells), for the far wash and frogs */
  private far = new Float32Array(128 * 128)
  private last = 0

  constructor(private engine: Engine, private flatNow: () => boolean) {}

  /** the ground's height at (x, z) — negative over the lake — so birds perch on land, not on water */
  readonly land = (x: number, z: number): number => this.engine.world ? this.engine.world.hf.heightAt(x, z) : 1

  sample(d: Drivers, now: number): Drivers {
    const e = this.engine, w = e.world
    const dt = this.last ? Math.min(0.5, Math.max(0, now - this.last)) : 0.1
    this.last = now
    d.tod = e.dayNight.timeOfDay
    d.sunY = e.dayNight.sunDirection.y
    d.wind = e.water.get().wind
    d.flat = this.flatNow()
    d.ready = !!w
    const fogTarget = e.cam.view === 'fog' ? 1 : 0
    d.fog += (fogTarget - d.fog) * (1 - Math.exp(-dt / 0.9))
    d.view = e.cam.view
    if (!w) return d
    if (w !== this.bakedFor) this.bake()
    const hf = w.hf
    if (d.flat) {
      // the 2D view is the valley seen from its home: stand on the lake's near shore, facing in
      const p = e.cam.viewPose('valley').eye
      this.place(d, p.x, Math.max(hf.heightAt(p.x, p.z), 0) + 6, p.z, 0, -1)
    } else {
      const c = e.cam.camera
      const m = c.matrixWorld.elements
      // the camera looks down its local −Z; forward on the ground plane
      let fx = -m[8], fz = -m[10]
      const l = Math.hypot(fx, fz)
      if (l < 1e-4) { fx = 0; fz = -1 } else { fx /= l; fz /= l }
      this.place(d, c.position.x, c.position.y, c.position.z, fx, fz)
    }
    d.mist = (1 - sstep(0.08, 0.5, d.sunY) * 0.75) * Math.min(1.5, e.fogMul) * Math.exp(-Math.max(0, d.y) / 70)
    // the fire, and whether it burns
    d.fireX = w.fire.x; d.fireZ = w.fire.z
    d.fireD = Math.hypot(d.x - w.fire.x, d.y - w.fire.y, d.z - w.fire.z)
    d.fire = w.campfire.info().lit
    const cs = w.canoe.site
    if (cs) { d.canoeX = cs.center.x; d.canoeZ = cs.center.z; d.canoeD = Math.hypot(d.x - cs.center.x, d.y - cs.center.y, d.z - cs.center.z) } else d.canoeD = 1e4
    // the flock wheels round uFlock (Life.ts), 50–110 m up; the same formula as its vertex shader
    const T = G.uTime.value
    d.flockX = -60 + Math.sin(T * 0.05) * 80
    d.flockZ = -420 + Math.cos(T * 0.04) * 60
    d.flockD = Math.hypot(d.x - d.flockX, d.y - 110, d.z - d.flockZ)
    return d
  }

  private place(d: Drivers, x: number, y: number, z: number, fx: number, fz: number): void {
    const hf = this.engine.world!.hf
    d.x = x; d.y = y; d.z = z; d.fx = fx; d.fz = fz
    const h = hf.heightAt(x, z)
    d.ground = Math.max(0, h)
    d.above = Math.max(0, y - d.ground)
    // water: the nearest wet sample on rings round the ear, then the coarse field beyond them
    if (h < 0) { d.shore = 0; this.dirToWater(d, x, z, true) }
    else {
      let found = -1
      for (let ri = 0; ri < RADII.length && found < 0; ri++) {
        const rr = RADII[ri]
        let sx = 0, sz = 0, n = 0
        for (let i = 0; i < RING; i++) if (hf.heightAt(x + COS[i] * rr, z + SIN[i] * rr) < 0) { sx += COS[i]; sz += SIN[i]; n++ }
        if (n) { found = rr; const l = Math.hypot(sx, sz) || 1; d.wx = sx / l; d.wz = sz / l }
      }
      if (found > 0) d.shore = found
      else { d.shore = Math.max(140, this.farAt(x, z)); this.dirToWater(d, x, z, false) }
    }
    // forest: density at the ear and in two rings, and the canopy's top under it
    let f = hf.ecoAt(x, z, 3) * 2, n = 2
    for (let i = 0; i < RING; i += 2) { f += hf.ecoAt(x + COS[i] * 25, z + SIN[i] * 25, 3); f += hf.ecoAt(x + COS[i] * 60, z + SIN[i] * 60, 3) * 0.6; n += 1.6 }
    d.forest = Math.min(1, f / n / 0.45)
    const ca = this.engine.cam.canopyAt
    const canopy = ca ? ca(x, z) : 0
    d.overCanopy = y - d.ground - Math.max(canopy, 0)
  }

  /** the far field's downhill direction (towards water) by central differences */
  private dirToWater(d: Drivers, x: number, z: number, over: boolean): void {
    if (over) { d.wx = -d.fx; d.wz = -d.fz; return }
    const s = 40
    const gx = this.farAt(x + s, z) - this.farAt(x - s, z), gz = this.farAt(x, z + s) - this.farAt(x, z - s)
    const l = Math.hypot(gx, gz)
    if (l > 1e-3) { d.wx = -gx / l; d.wz = -gz / l }
  }

  private farAt(x: number, z: number): number {
    const W = this.engine.world!.hf.world, N = 128
    const gx = Math.min(N - 1.001, Math.max(0, (x / W + 0.5) * N - 0.5)), gz = Math.min(N - 1.001, Math.max(0, (z / W + 0.5) * N - 0.5))
    const ix = Math.floor(gx), iz = Math.floor(gz), fx = gx - ix, fz = gz - iz
    const F = this.far
    const a = F[iz * N + ix], b = F[iz * N + ix + 1], c = F[(iz + 1) * N + ix], e = F[(iz + 1) * N + ix + 1]
    return (a + (b - a) * fx) * (1 - fz) + (c + (e - c) * fx) * fz
  }

  /** a two-pass chamfer distance transform of "is water" over a 128² grid of the world */
  private bake(): void {
    const w = this.engine.world!, hf = w.hf, N = 128, cell = hf.world / N
    const F = this.far
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = ((i + 0.5) / N - 0.5) * hf.world, z = ((j + 0.5) / N - 0.5) * hf.world
      F[j * N + i] = hf.heightAt(x, z) < 0 ? 0 : 1e7
    }
    const d1 = cell, d2 = cell * Math.SQRT2
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      let v = F[j * N + i]
      if (i > 0) v = Math.min(v, F[j * N + i - 1] + d1)
      if (j > 0) { v = Math.min(v, F[(j - 1) * N + i] + d1); if (i > 0) v = Math.min(v, F[(j - 1) * N + i - 1] + d2); if (i < N - 1) v = Math.min(v, F[(j - 1) * N + i + 1] + d2) }
      F[j * N + i] = v
    }
    for (let j = N - 1; j >= 0; j--) for (let i = N - 1; i >= 0; i--) {
      let v = F[j * N + i]
      if (i < N - 1) v = Math.min(v, F[j * N + i + 1] + d1)
      if (j < N - 1) { v = Math.min(v, F[(j + 1) * N + i] + d1); if (i < N - 1) v = Math.min(v, F[(j + 1) * N + i + 1] + d2); if (i > 0) v = Math.min(v, F[(j + 1) * N + i - 1] + d2) }
      F[j * N + i] = v
    }
    this.bakedFor = w
  }
}

/** the wind's gusts: two octaves of value noise, 0–1, shared by the wind bed and the canopy */
export function gustAt(t: number, seed: number): number {
  const g = vnoise(t / 6.5, seed) * 0.65 + vnoise(t / 2.1, seed + 3) * 0.35
  return sstep(0.2, 0.85, g)
}

export { sstep }
