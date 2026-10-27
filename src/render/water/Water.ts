/**
 * The lake: parameters (defaults ⊕ the look's `water` ⊕ the user's), the wave spectrum they
 * imply, the baked lake map, and the lit mirror. Engine owns one; the composite reads WU.
 *
 *   wind (m/s, × the world's uWind) + the lake's median fetch → a JONSWAP spectrum of 32 waves
 *   (sl:water/spectrum), rebuilt only when the wind changes. Everything that varies across the
 *   lake — fetch (lee calm), gusts, slicks, shallows, lapping — is a per-pixel multiplier in the
 *   composite, so the spectrum itself never needs to be rebuilt per region.
 */
import * as THREE from 'three'
import { lakeSpectrum } from '../../vendor/shader-library/water/spectrum'
import { G } from '../globals'
import type { Tier } from '../tiers'
import type { Heightfield } from '../../world/Heightfield'
import { WATER_DEFAULTS, WATER_EVENT, clampWater, type WaterParams } from './params'
import { WU } from './uniforms'
import { bakeLakeMap, type LakeMap } from './lakeMap'
import { MirrorLit } from './MirrorLit'

const STORE = 'twlt-water'
/** per quality level: waves, march waves, march distance (m), reflection taps, caustic waves */
const QUALITY = [
  { waves: 16, march: 0, dist: 0, taps: 1, caustic: 0 },
  { waves: 22, march: 8, dist: 45, taps: 3, caustic: 6 },
  { waves: 28, march: 12, dist: 110, taps: 5, caustic: 8 },
  { waves: 32, march: 14, dist: 200, taps: 7, caustic: 10 },
]

export class Water {
  private user: Partial<WaterParams> = {}
  private look: Partial<WaterParams> = {}
  private eff: WaterParams = { ...WATER_DEFAULTS }
  private tierLevel = 2
  private specKey = ''
  private lake: LakeMap | null = null
  private hf: Heightfield | null = null
  private lakeWind = new THREE.Vector2()
  readonly mirror = new MirrorLit()
  /** last spectrum's facts, for the API */
  info = { hs: 0, peakWavelength: 0, mss: 0, fetch: 0, lakeBakeMs: 0 }

  constructor() {
    try {
      const raw = localStorage.getItem(STORE)
      if (raw) this.user = this.sanitize(JSON.parse(raw) as Partial<WaterParams>)
    } catch { /* first visit */ }
    this.recompute()
  }

  private sanitize(p: Partial<WaterParams>): Partial<WaterParams> {
    const out: Partial<WaterParams> = {}
    for (const k of Object.keys(WATER_DEFAULTS) as (keyof WaterParams)[]) {
      const v = p[k]
      if (typeof v === 'number' && Number.isFinite(v)) out[k] = clampWater(k, v)
    }
    return out
  }

  /** the effective parameters */
  get(): WaterParams { return { ...this.eff } }
  /** the user's own overrides (persisted) */
  overrides(): Partial<WaterParams> { return { ...this.user } }

  set(p: Partial<WaterParams>): WaterParams {
    Object.assign(this.user, this.sanitize(p))
    this.persist()
    this.recompute()
    return this.get()
  }

  /** drop the user's overrides (all, or the given keys): the look's water (or the defaults) returns */
  reset(keys?: (keyof WaterParams)[]): WaterParams {
    if (keys) for (const k of keys) delete this.user[k]
    else this.user = {}
    this.persist()
    this.recompute()
    return this.get()
  }

  /** the looks' overrides, cross-faded with the look dissolve */
  blendLook(a: Partial<WaterParams> | undefined, b: Partial<WaterParams> | undefined, f: number): void {
    const next: Partial<WaterParams> = {}
    for (const k of Object.keys(WATER_DEFAULTS) as (keyof WaterParams)[]) {
      const va = a?.[k] ?? WATER_DEFAULTS[k], vb = b?.[k] ?? WATER_DEFAULTS[k]
      if (a?.[k] === undefined && b?.[k] === undefined) continue
      next[k] = k === 'quality' ? (f < 0.5 ? va : vb) : va + (vb - va) * f
    }
    const same = Object.keys(next).length === Object.keys(this.look).length &&
      (Object.keys(next) as (keyof WaterParams)[]).every((k) => Math.abs((this.look[k] ?? NaN) - (next[k] as number)) < 1e-6)
    if (same) return
    this.look = next
    this.recompute(f >= 1 || f <= 0)
  }

  setTier(t: Tier): void {
    this.tierLevel = t.water
    this.recompute(false)
  }

  /** a new valley: re-bake the lake map */
  bindWorld(hf: Heightfield): void {
    this.hf = hf
    this.bake()
  }

  private bake(): void {
    if (!this.hf) return
    this.lake?.texture.dispose()
    this.lakeWind.copy(G.uWindDir.value)
    this.lake = bakeLakeMap(this.hf, this.lakeWind)
    WU.tLake.value = this.lake.texture
    WU.uLakeRect.value.copy(this.lake.rect)
    this.info.fetch = this.lake.fetch
    this.info.lakeBakeMs = Math.round(this.lake.ms)
    this.specKey = ''
    this.recompute(false)
  }

  resize(w: number, h: number): void {
    this.mirror.setSize(w, h)
    WU.uMirRes.value.set(w, h)
  }

  /** after the mirror pass: light its far leg and expose it to the composite */
  renderMirror(r: THREE.WebGLRenderer, mirror: THREE.WebGLRenderTarget, eye: THREE.Vector3): void {
    WU.tMirrorLit.value = this.mirror.render(r, mirror, eye)
  }

  /** per frame: follow the world's wind, and the camera for refraction */
  update(camera: THREE.Camera): void {
    if (this.hf && this.lakeWind.distanceToSquared(G.uWindDir.value) > 1e-4) this.bake()
    else this.spectrum()
    WU.uCamVP.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
  }

  private spectrum(): void {
    const U = Math.max(0.25, this.eff.wind * G.uWind.value)
    this.U = U
    const fetch = this.lake?.fetch ?? 600
    const wd = G.uWindDir.value
    const key = `${U.toFixed(3)}|${fetch.toFixed(0)}|${wd.x.toFixed(3)},${wd.y.toFixed(3)}|${this.eff.swell.toFixed(3)}`
    WU.uWaterC.value.set(this.eff.glitter, this.eff.lapping, U, fetch)
    if (key === this.specKey) return
    this.specKey = key
    const s = lakeSpectrum({ windSpeed: U, fetch, windDir: [wd.x, wd.y], count: 32, mssScale: 0.7, seed: 11, swell: 0.012 * this.eff.swell }, QUALITY[3].march)
    WU.uSlWaveA.value.set(s.a)
    WU.uSlWaveB.value.set(s.b)
    WU.uSlWaveC.value.set(s.c)
    this.info.hs = +s.hs.toFixed(4)
    this.info.peakWavelength = +s.peakWavelength.toFixed(3)
    this.info.mss = +s.mss.toFixed(5)
    this.ampSum = s.amplitudeSum
    this.writeBound()
  }

  private ampSum = 0.05
  private U = 2

  private writeBound(): void {
    const e = this.eff
    // the band the surface can reach: the marched waves at their largest local multiplier, plus the swash
    const lap = 0.05 * e.lapping * Math.min(1.5, Math.max(0.35, this.U / 3))
    WU.uWaterD.value.x = this.ampSum * e.height * 1.5 * (1 + 0.5 * e.chop * 0.25) + lap * 1.3 + 0.01
    WU.uWaterD.value.z = lap
  }

  private recompute(announce = true): void {
    const e = { ...WATER_DEFAULTS, ...this.look, ...this.user }
    this.eff = e
    const level = e.quality >= 0 ? Math.round(e.quality) : this.tierLevel
    const q = QUALITY[Math.max(0, Math.min(3, level))]
    WU.uWaterA.value.set(e.height, e.chop, e.ripple, e.calm)
    WU.uWaterB.value.set(e.gust, e.blur, e.clarity, e.foam)
    WU.uWaterQ.value.set(q.waves, q.march, q.dist, q.taps)
    WU.uWaterD.value.y = q.caustic
    this.spectrum()
    this.writeBound()
    if (announce) window.dispatchEvent(new CustomEvent(WATER_EVENT, { detail: this.get() }))
  }

  private persist(): void {
    try {
      if (Object.keys(this.user).length) localStorage.setItem(STORE, JSON.stringify(this.user))
      else localStorage.removeItem(STORE)
    } catch { /* private mode */ }
  }

  dispose(): void {
    this.mirror.dispose()
    this.lake?.texture.dispose()
  }
}
