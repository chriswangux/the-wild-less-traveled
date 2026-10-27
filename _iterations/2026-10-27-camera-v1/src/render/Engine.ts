/**
 * The frame. Owns the renderer targets and runs, in order:
 *   shadows → sky LUTs + sun/moon → lake mirror → opaque world (HDR + depth) → atmosphere
 *   composite → bloom + crepuscular rays → the active look's final pass (dissolving from the
 *   previous look for `fadeMs`).
 * The world and composite run at an internal resolution set by the tier and the governor; the
 * look's final pass runs at canvas resolution so ink lines, dots and grain stay crisp.
 */
import * as THREE from 'three'
import { G } from './globals'
import { World, bake } from './World'
import { TIERS, TIER_ORDER, Governor, bakeSpec, type Tier, type TierKey } from './tiers'
import { Shadows } from './Shadows'
import { AtmosphereLUTs } from '../vendor/shader-library/three/atmosphere'
import type { FullscreenPass } from '../vendor/shader-library/three/fullscreen'
import type { BakeResult } from '../world/bake/terrain.worker'
import { Composite, CU, SA } from './Composite'
import { Post, PU, buildFinalPass } from './Post'
import { CinematicCamera } from './CinematicCamera'
import { sunDirection, moonDirection, moonlight, exposureFor, phaseOf, type MoonMode } from './sky'
import { DayNightCycle } from '../scene/DayNightCycle'
import { lookById, type Look } from '../look/looks'
import { ShaderLayer, type ShaderId, type ShaderMode } from './Shader'

const ALT_M = 1500
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
const ease = (t: number): number => t * t * (3 - 2 * t)
const smooth01 = (x: number): number => ease(Math.min(1, Math.max(0, x)))

function hdrTarget(w: number, h: number, depth: boolean, count = 1): THREE.WebGLRenderTarget {
  const t = new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: depth, stencilBuffer: false, generateMipmaps: false, count,
  })
  // the G attachment carries an object id: never interpolate it
  if (count > 1) t.textures[1].minFilter = t.textures[1].magFilter = THREE.NearestFilter
  if (depth) {
    t.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType)
    t.depthTexture.minFilter = THREE.NearestFilter
    t.depthTexture.magFilter = THREE.NearestFilter
  }
  return t
}

export interface EngineInfo {
  look: string
  tier: TierKey
  auto: boolean
  scale: number
  internal: [number, number]
  output: [number, number]
  fps: number
  frameMs: number
  p50Ms: number
  timeOfDay: number
  phase: string
  seed: number
  ready: boolean
  bakeMs: number
  calls: number
  triangles: number
  geometries: number
  textures: number
  programs: number
  shader: ShaderId
  shaderMode: ShaderMode
  /** what is actually drawing: 'bypass' for Original, '2d-fallback' when MRT is unavailable */
  shaderRoute: string
}

export class Engine {
  readonly renderer: THREE.WebGLRenderer
  readonly dayNight = new DayNightCycle()
  readonly cam: CinematicCamera
  world: World | null = null
  seed: number
  tierKey: TierKey
  tier: Tier
  auto = true
  look: Look
  /** user multipliers from the controls panel */
  exposureMul = 1
  fogMul = 1
  moonScale = 1
  moonIntensity = 1
  /** Natural (physically scaled) or Cinematic (the long-lens moon); see sky.ts / Composite */
  moonMode: MoonMode = 'cinematic'
  /** days since new moon for the cinematic moon's phase; defaults to the real sky tonight */
  moonAge = ((Date.now() - Date.UTC(2000, 0, 6, 18, 14)) / 864e5) % 29.530588853
  pixelRatio = Math.min(window.devicePixelRatio, 2)
  readonly fadeMs = 900
  onLook: ((look: Look) => void) | null = null
  onReady: (() => void) | null = null

  private final: FullscreenPass
  private prevFinal: FullscreenPass | null = null
  private fromLook: Look
  private fadeT0 = -1e9
  private shadows: Shadows
  private readonly atmo: AtmosphereLUTs
  private readonly composite = new Composite()
  private readonly post = new Post()
  readonly gov = new Governor()
  private hdr: THREE.WebGLRenderTarget
  /** the world drawn with its G attachment (normal, key light, id) for the 3D shader layer */
  private hdrG: THREE.WebGLRenderTarget
  /** Original, Cel, Pop, Off-Register or Ink & Wash over every look (Shader.ts) */
  readonly shader: ShaderLayer
  private comp: THREE.WebGLRenderTarget
  private mirror: THREE.WebGLRenderTarget
  private prevRT: THREE.WebGLRenderTarget
  private readonly mirrorCam = new THREE.PerspectiveCamera()
  private bakeCache: BakeResult | null = null
  private building = false
  private timeS = 0
  private frozenAt: number | null = null
  private frame = 0
  private last = performance.now()
  private fpsAcc: number[] = []
  private fps = 0
  private outW = 1
  private outH = 1
  private inW = 1
  private inH = 1
  private running = false
  private raf = 0
  private readonly sun = new THREE.Vector3()
  private readonly moon = new THREE.Vector3()
  private readonly flip = new THREE.Matrix4().makeScale(1, -1, 1)
  private readonly flipX = new THREE.Matrix4().makeScale(-1, 1, 1)

  constructor(readonly canvas: HTMLCanvasElement, opts: { seed: number; tier: TierKey; auto: boolean; look: string }) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, stencil: false, powerPreference: 'high-performance' })
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace
    this.renderer.toneMapping = THREE.NoToneMapping
    this.renderer.autoClear = false
    this.renderer.info.autoReset = false
    this.seed = opts.seed
    this.tierKey = opts.tier
    this.tier = TIERS[opts.tier]
    this.auto = opts.auto
    this.gov.enabled = opts.auto
    this.look = lookById(opts.look)
    this.fromLook = this.look
    this.final = buildFinalPass(this.look)
    this.atmo = new AtmosphereLUTs(this.renderer)
    this.shadows = new Shadows(this.tier.shadow, 120, 1500)
    this.hdr = hdrTarget(2, 2, true)
    this.hdrG = hdrTarget(2, 2, true, 2)
    this.shader = new ShaderLayer(this.renderer)
    this.mirror = hdrTarget(2, 2, true)
    this.comp = hdrTarget(2, 2, false)
    this.prevRT = new THREE.WebGLRenderTarget(2, 2, { depthBuffer: false })
    this.cam = new CinematicCamera(canvas, (x, z) => (this.world ? this.world.heightAt(x, z) : 0))
    this.dayNight.timeOfDay = 0.705
    this.applyLook(1)
    this.resize()
  }

  // ── lifecycle ─────────────────────────────────────────────────────────────

  async build(seed = this.seed): Promise<void> {
    if (this.building) return
    this.building = true
    try {
      const b = await bake(seed, bakeSpec())
      this.bakeCache = b
      this.seed = seed
      this.swapWorld(new World(this.renderer, b, seed, this.tier))
    } finally {
      this.building = false
    }
    this.onReady?.()
  }

  private swapWorld(w: World): void {
    const old = this.world
    this.world = w
    old?.dispose()
    this.renderer.compile(w.scene, this.cam.camera)
  }

  regenerate(seed = (Math.random() * 1e9) | 0): Promise<void> { return this.build(seed) }

  start(): void {
    if (this.running) return
    this.running = true
    this.last = performance.now()
    const loop = (): void => {
      if (!this.running) return
      this.raf = requestAnimationFrame(loop)
      this.tick()
    }
    this.raf = requestAnimationFrame(loop)
  }

  stop(): void { this.running = false; cancelAnimationFrame(this.raf) }

  // ── looks ─────────────────────────────────────────────────────────────────

  setLook(id: string, instant = false): void {
    const next = lookById(id)
    if (next.id === this.look.id) return
    this.prevFinal?.dispose()
    this.prevFinal = instant ? null : this.final
    if (instant) this.final.dispose()
    this.fromLook = instant ? next : this.look
    this.look = next
    this.final = buildFinalPass(next)
    this.fadeT0 = instant ? -1e9 : performance.now()
    this.applyLook(instant ? 1 : 0)
    this.onLook?.(next)
  }

  /** a look's own uniform (design-controller slider) */
  setParam(uniform: string, value: number): void {
    const u = this.final.uniforms[uniform]
    if (u) u.value = value
  }

  private applyLook(f: number): void {
    const a = this.fromLook, b = this.look
    const w = (k: keyof Look['world']): number => lerp(a.world[k], b.world[k], f)
    G.uToon.value = w('toon')
    G.uToonBands.value = f < 0.5 ? a.world.toonBands : b.world.toonBands
    G.uFlatten.value = w('flatten')
    G.uDetail.value = w('detail')
    G.uCloudCover.value = w('cloudCover')
    G.uMie.value = w('mie')
    CU.uAP.value = lerp(a.air.ap, b.air.ap, f)
    CU.uFog.value = lerp(a.air.fog, b.air.fog, f) * this.fogMul
    CU.uStars.value = lerp(a.air.stars, b.air.stars, f)
    CU.uSunDisc.value = lerp(a.air.sunDisc, b.air.sunDisc, f)
    CU.uMoonScale.value = this.moonScale
    CU.uSkyTint.value.setRGB(...(a.air.skyTint.map((v, i) => lerp(v, b.air.skyTint[i], f)) as [number, number, number]))
    CU.uFogTint.value.setRGB(...(a.air.fogTint.map((v, i) => lerp(v, b.air.fogTint[i], f)) as [number, number, number]))
    CU.uWaterTint.value.setRGB(...(a.air.waterTint.map((v, i) => lerp(v, b.air.waterTint[i], f)) as [number, number, number]))
    this.shader.chroma = lerp(a.grade.sat, b.grade.sat, f)
    this.shader.paper = lerp(a.stock === 'paper' ? 1 : 0, b.stock === 'paper' ? 1 : 0, f)
    PU.uBloomK.value = lerp(a.post.bloom, b.post.bloom, f)
    PU.uRaysK.value = lerp(a.post.rays, b.post.rays, f)
    this.post.bloomThreshold = lerp(a.post.threshold, b.post.threshold, f)
  }

  // ── quality ───────────────────────────────────────────────────────────────

  /** 'auto' re-enables the governor from the high tier; a tier pins it */
  setQuality(key: string): void {
    const auto = key === 'auto'
    this.auto = auto
    this.gov.enabled = auto
    this.gov.reset()
    this.gov.scale = 1
    this.setTier(auto ? 'high' : (key as TierKey))
  }

  setTier(key: TierKey): void {
    const prev = this.tier
    this.tierKey = key
    this.tier = TIERS[key]
    if (prev.shadow !== this.tier.shadow) {
      this.shadows.dispose()
      this.shadows = new Shadows(this.tier.shadow, 120, 1500)
    }
    if (this.world && this.bakeCache && (prev.grassGrid !== this.tier.grassGrid || prev.lod !== this.tier.lod || prev.propRadius !== this.tier.propRadius)) {
      this.swapWorld(new World(this.renderer, this.bakeCache, this.seed, this.tier))
    } else {
      this.world?.setTier(this.tier)
    }
    CU.uCloudOct.value = this.tier.cloudOctaves
    this.resize()
  }

  resize(): void {
    const cssW = Math.max(1, window.innerWidth), cssH = Math.max(1, window.innerHeight)
    const dpr = Math.min(this.pixelRatio, Math.sqrt(3.2e6 / (cssW * cssH)))
    this.renderer.setPixelRatio(dpr)
    this.renderer.setSize(cssW, cssH, true)
    this.outW = Math.round(cssW * dpr)
    this.outH = Math.round(cssH * dpr)
    const aspect = cssW / cssH
    const mp = this.tier.megapixels * 1e6
    const s = this.gov.scale
    this.inW = Math.max(64, Math.min(this.outW, Math.round(Math.sqrt(mp * aspect) * s)))
    this.inH = Math.max(36, Math.min(this.outH, Math.round(Math.sqrt(mp / aspect) * s)))
    this.hdr.setSize(this.inW, this.inH)
    this.hdrG.setSize(this.inW, this.inH)
    this.comp.setSize(this.inW, this.inH)
    const m = Math.max(this.tier.mirror, 0.25)
    this.mirror.setSize(Math.max(2, Math.round(this.inW * m)), Math.max(2, Math.round(this.inH * m)))
    this.prevRT.setSize(this.outW, this.outH)
    this.post.resize(this.inW, this.inH, this.tier.bloomLevels)
    PU.uOut.value.set(this.outW, this.outH)
    PU.uIn.value.set(this.inW, this.inH)
    // the shader layer's work passes drop to 0.6× output on the lighter tiers or once the governor scales down
    const work = this.tierKey === 'low' || this.tierKey === 'medium' || s < 0.85 ? 0.6 : 1
    this.shader.resize({ outW: this.outW, outH: this.outH, inW: this.inW, inH: this.inH, cssW, cssH, work })
    PU.uDpr.value = dpr
    CU.uRes.value.set(this.inW, this.inH)
    CU.uCloudOct.value = this.tier.cloudOctaves
  }

  // ── time ──────────────────────────────────────────────────────────────────

  /** pins wall time and the camera's film time, for deterministic shots */
  freeze(t: number | null): void {
    this.frozenAt = t
    this.cam.frozen = t !== null
    if (t !== null) { this.timeS = t; this.cam.setFilmTime(t) }
  }

  // ── the frame ─────────────────────────────────────────────────────────────

  private tick(): void {
    const now = performance.now()
    const dtMs = now - this.last
    this.last = now
    const dt = Math.min(dtMs / 1000, 0.1)
    this.fpsAcc.push(dtMs)
    if (this.fpsAcc.length >= 30) {
      this.fps = 1000 / (this.fpsAcc.reduce((a, b) => a + b, 0) / this.fpsAcc.length)
      this.fpsAcc = []
    }
    if (this.world && !this.building) {
      const step = this.gov.sample(now, dtMs)
      if (step === 'scale') this.resize()
      else if (step === 'tier') {
        const i = TIER_ORDER.indexOf(this.tierKey)
        if (i > 0) this.setTier(TIER_ORDER[i - 1])
        else this.gov.enabled = false
      }
    }
    if (this.frozenAt === null) this.timeS += dt
    this.dayNight.update(this.frozenAt === null ? dt : 0)
    this.render(dt)
  }

  render(dt: number): void {
    const r = this.renderer
    const t = this.dayNight.timeOfDay
    const fadeF = Math.min(1, (performance.now() - this.fadeT0) / this.fadeMs)
    if (fadeF < 1) this.applyLook(ease(fadeF))
    else if (this.prevFinal) { this.prevFinal.dispose(); this.prevFinal = null; this.fromLook = this.look; this.applyLook(1) }
    CU.uFog.value = lerp(this.fromLook.air.fog, this.look.air.fog, fadeF < 1 ? ease(fadeF) : 1) * this.fogMul
    CU.uMoonScale.value = this.moonScale

    G.uTime.value = this.timeS
    // frozen shots also pin the grain/dither seed, so a frozen frame is byte-reproducible
    if (this.frozenAt === null) this.frame++
    G.uFrame.value = this.frame
    SA.value = t
    sunDirection(t, this.sun)
    moonDirection(t, this.moon, this.moonMode)
    G.uSunDir.value.copy(this.sun)
    G.uMoonDir.value.copy(this.moon)
    this.atmo.update(this.sun, { mie: G.uMie.value, altitudeM: ALT_M })
    G.tSkyView.value = this.atmo.skyView.texture
    G.tTrans.value = this.atmo.transmittance.texture
    G.tAmbient.value = this.atmo.ambient.texture
    G.uViewH.value = this.atmo.viewH
    this.atmo.sunColor(this.sun, G.uSunColor.value, G.uMie.value, ALT_M)
    const cine = this.moonMode === 'cinematic'
    const ml = moonlight(t, this.moonMode)
    // cinematic moonlight is a touch stronger and cooler, so snow and water read blue-silver
    if (cine) G.uMoonColor.value.setRGB(0.56, 0.7, 1.0).multiplyScalar(0.027 * ml * this.moonIntensity)
    else G.uMoonColor.value.setRGB(0.62, 0.72, 1.0).multiplyScalar(0.02 * ml * this.moonIntensity)
    const sunLuma = G.uSunColor.value.r * 0.2126 + G.uSunColor.value.g * 0.7152 + G.uSunColor.value.b * 0.0722
    const lookExp = lerp(this.fromLook.post.exposure, this.look.post.exposure, fadeF < 1 ? ease(fadeF) : 1)
    const exposure = exposureFor(t, sunLuma, this.moonMode) * lookExp * this.exposureMul
    // the cinematic disc is graded like a plate shot for it: it sits near the top of the display
    // range at night (so its maria and craters read) and keeps a pale daylight presence
    CU.uMoonCine.value = cine ? 1 : 0
    if (cine) {
      // phase angle α from the calendar (0 full, π new); the lit limb still faces the scene's sun
      const elong = (2 * Math.PI * (((this.moonAge % 29.530588853) + 29.530588853) % 29.530588853)) / 29.530588853
      const a = Math.abs(Math.PI - elong)
      const m = this.moon
      const tSun = this.sun.clone().addScaledVector(m, -this.sun.dot(m))
      if (tSun.lengthSq() < 1e-6) tSun.set(0, 1, 0).addScaledVector(m, -m.y)
      tSun.normalize()
      CU.uMoonLight.value.copy(m).multiplyScalar(-Math.cos(a)).addScaledVector(tSun, Math.sin(a)).normalize()
    }
    CU.uMoonLum.value = (0.62 / exposure) * (1 - 0.55 * smooth01((this.sun.y + 0.08) / 0.4))

    const camera = this.cam.camera
    this.cam.update(dt, this.outW / this.outH)
    const world = this.world
    // Pop and Off-Register are drawn on twos and threes: a held frame of Pop or Off-Register costs one blit; the counters keep the last full frame's
    if (world && this.shader.hold(performance.now())) { this.shader.present(); return }
    r.info.reset()
    r.setRenderTarget(null)
    if (!world) {
      r.setClearColor(0x0b0a09, 1)
      r.clear()
      return
    }
    world.update(camera, t, this.inH)

    // shadows from whichever light is up
    const light = this.sun.y > -0.04 ? this.sun : this.moon
    world.updateLight(r, light)
    this.shadows.render(r, world.shadowScene, camera, light)

    // the lake's mirror: the world reflected in y = 0, clipped at the water
    const mirrorOn = this.tier.mirror > 0 && camera.position.y > 0.2
    CU.uMirrorOn.value = mirrorOn ? 1 : 0
    if (mirrorOn) {
      const mc = this.mirrorCam
      mc.matrixAutoUpdate = false
      mc.matrixWorldAutoUpdate = false
      mc.matrixWorld.multiplyMatrices(this.flip, camera.matrixWorld)
      mc.matrixWorldInverse.copy(mc.matrixWorld).invert()
      mc.projectionMatrix.multiplyMatrices(this.flipX, camera.projectionMatrix)
      mc.projectionMatrixInverse.copy(mc.projectionMatrix).invert()
      world.setPass('mirror')
      G.uClipWater.value = 1
      r.setRenderTarget(this.mirror)
      r.setClearColor(0x000000, 0)
      r.clear(true, true, false)
      r.render(world.scene, mc)
      G.uClipWater.value = 0
      world.setPass('main')
      CU.uMirVP.value.multiplyMatrices(mc.projectionMatrix, mc.matrixWorldInverse)
      CU.uMirProjInv.value.copy(mc.projectionMatrixInverse)
      CU.tMirror.value = this.mirror.texture
      CU.tMirrorDepth.value = this.mirror.depthTexture
    }

    // the opaque world (with its G attachment when a 3D shader is drawing)
    const geo = this.shader.wantsGeo()
    const main = geo ? this.hdrG : this.hdr
    r.setRenderTarget(main)
    r.setClearColor(0x000000, 0)
    r.clear(true, true, false)
    r.render(world.scene, camera)

    // air, sky, clouds and the lake
    CU.tScene.value = main.textures[0]
    CU.tDepth.value = main.depthTexture
    CU.uProjInv.value.copy(camera.projectionMatrixInverse)
    CU.uCamWorld.value.copy(camera.matrixWorld)
    CU.uCamPos.value.copy(camera.position)
    this.composite.render(r, this.comp)

    const bloom = this.post.bloom(r, this.comp.texture, this.inW, this.inH, exposure)
    const rays = this.post.godRays(r, this.comp.texture, main.depthTexture!, camera, this.sun, exposure, PU.uRaysK.value > 0 ? 1 : 0, this.frame)

    PU.tHDR.value = this.comp.texture
    PU.tBloom.value = bloom
    PU.tRays.value = rays
    PU.tDepth.value = main.depthTexture
    PU.uProjInv.value.copy(camera.projectionMatrixInverse)
    PU.uCamWorld.value.copy(camera.matrixWorld)
    PU.uCamPos.value.copy(camera.position)
    PU.uNear.value = camera.near
    PU.uFar.value = camera.far
    PU.uExposure.value = exposure
    const sp = this.sun.clone().multiplyScalar(5000).add(camera.position).project(camera)
    const front = camera.getWorldDirection(new THREE.Vector3()).dot(this.sun) > 0
    PU.uSunUv.value.set(sp.x * 0.5 + 0.5, sp.y * 0.5 + 0.5, front && this.sun.y > -0.02 ? 1 : 0)
    const mp = this.moon.clone().multiplyScalar(5000).add(camera.position).project(camera)
    const mFront = camera.getWorldDirection(new THREE.Vector3()).dot(this.moon) > 0 && this.moon.y > 0
    const mAng = 0.0115 * this.moonScale * (this.moonMode === 'cinematic' ? 6.5 : 1)
    PU.uMoonUv.value.set(mp.x * 0.5 + 0.5, mp.y * 0.5 + 0.5, mFront ? smooth01((0.12 - this.sun.y) / 0.3) : 0,
      Math.tan(mAng) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)))

    if (this.prevFinal) {
      PU.uFade.value = 1
      PU.tPrev.value = null
      this.prevFinal.render(r, this.prevRT)
      PU.tPrev.value = this.prevRT.texture
      PU.uFade.value = ease(fadeF)
    } else PU.uFade.value = 1
    if (!this.shader.active()) { this.final.render(r, null); return }
    this.final.render(r, this.shader.lookRT)
    this.shader.render({
      gb: geo ? main.textures[1] : null, depth: geo ? main.depthTexture : null, camera,
      sunY: this.sun.y, timeS: this.timeS,
    })
  }

  /** the light the frame was exposed for: for QA scripts tuning a look */
  probe(): { exposure: number; sunColor: number[]; sunDir: number[]; moonColor: number[]; cam: number[] } {
    return {
      exposure: PU.uExposure.value,
      sunColor: G.uSunColor.value.toArray(),
      sunDir: G.uSunDir.value.toArray(),
      moonColor: G.uMoonColor.value.toArray(),
      cam: this.cam.camera.position.toArray(),
    }
  }

  info(): EngineInfo {
    const i = this.renderer.info
    return {
      look: this.look.id,
      tier: this.tierKey,
      auto: this.auto,
      scale: this.gov.scale,
      internal: [this.inW, this.inH],
      output: [this.outW, this.outH],
      fps: Math.round(this.fps * 10) / 10,
      frameMs: Math.round(this.gov.lastMs * 100) / 100,
      p50Ms: Math.round(this.gov.lastP50 * 100) / 100,
      timeOfDay: this.dayNight.timeOfDay,
      phase: phaseOf(this.dayNight.timeOfDay),
      seed: this.seed,
      ready: !!this.world && !this.building,
      bakeMs: this.world ? Object.values(this.world.bakeMs as unknown as Record<string, number>).reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0) : 0,
      calls: i.render.calls,
      triangles: i.render.triangles,
      geometries: i.memory.geometries,
      textures: i.memory.textures,
      programs: i.programs?.length ?? 0,
      shader: this.shader.shader(),
      shaderMode: this.shader.shaderMode(),
      shaderRoute: this.shader.active() ? this.shader.effectiveMode() : 'bypass',
    }
  }

  dispose(): void {
    this.stop()
    this.world?.dispose()
    this.final.dispose(); this.prevFinal?.dispose()
    this.composite.dispose(); this.post.dispose(); this.atmo.dispose(); this.shadows.dispose()
    this.shader.dispose()
    for (const t of [this.hdr, this.hdrG, this.mirror, this.comp, this.prevRT]) { t.depthTexture?.dispose(); t.dispose() }
    this.cam.dispose()
    this.renderer.dispose()
  }
}
