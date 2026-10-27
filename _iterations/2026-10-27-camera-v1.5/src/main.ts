import type * as THREE from 'three'
import { Engine } from './render/Engine'
import { startTier, type TierKey } from './render/tiers'
import { LOOKS } from './look/looks'
import { Picker, initialLook, applyTheme } from './look/Picker'
import { wireDesignController } from './look/design'
import { Scene2D } from './scene2d/Scene2D'
import { Overlay } from './ui/Overlay'
import { MoonToggle, initialMoon } from './ui/MoonToggle'
import { ShaderPicker, initialShader } from './ui/ShaderPicker'
import { SHADERS, type ShaderId, type ShaderMode } from './render/Shader'
import { Controls, type ControlHost } from './ui/Controls'
import { CameraRail } from './ui/CameraRail'
import type { LodPref } from './render/Lod'
import type { ViewId } from './render/views'
import type { CameraMode } from './render/CameraRig'
import { PU } from './render/Post'
import './style.css'

const canvas = document.getElementById('canvas') as HTMLCanvasElement
const canvas2d = document.getElementById('canvas2d') as HTMLCanvasElement
const params = new URLSearchParams(location.search)
applyTheme()

// ── the real fallbacks (no WebGL 2, a lost context, a failed build): the only boot overlay left.
// Loading itself happens in the scene — the valley rises out of its own haze (Engine.uRise) ──
let fallbackEl: HTMLElement | null = null
function fallback(reason: string, keepCanvas = false): void {
  if (!fallbackEl) {
    fallbackEl = document.createElement('div')
    fallbackEl.className = 'twlt-fallback'
    fallbackEl.setAttribute('role', 'alert')
    fallbackEl.innerHTML = `<div class="twlt-fallback__inner"><p class="twlt-fallback__title">The Wild Less Traveled</p><p class="twlt-fallback__status"></p></div>`
    fallbackEl.style.setProperty('--poster', `url('${import.meta.env.BASE_URL}looks/${initialLook()}.webp')`)
    document.body.appendChild(fallbackEl)
  }
  fallbackEl.querySelector('.twlt-fallback__status')!.textContent = reason
  document.documentElement.classList.remove('is-booting')
  if (!keepCanvas) canvas.style.display = 'none'
}

const gl2 = (() => { try { return !!document.createElement('canvas').getContext('webgl2') } catch { return false } })()
if (!gl2) fallback('This valley needs WebGL 2, which this browser does not offer.')
else boot()

function boot(): void {
  const seedParam = parseInt(params.get('seed') ?? '', 10)
  const seed = Number.isFinite(seedParam) ? seedParam : 1337
  const qParam = params.get('quality')
  const engine = new Engine(canvas, { seed, tier: startTier(), auto: !qParam || qParam === 'auto', look: initialLook() })
  if (import.meta.env.DEV) (window as unknown as { __engine: Engine }).__engine = engine
  const scene2d = new Scene2D(canvas2d, engine.dayNight, () => engine.seed)
  scene2d.resize(window.innerWidth, window.innerHeight)

  // ── 2D / 3D ──
  let activeView: '2d' | '3d' = '3d'
  let raf2d = 0
  let last2d = performance.now()
  const loop2d = (): void => {
    raf2d = requestAnimationFrame(loop2d)
    const now = performance.now()
    const dt = Math.min((now - last2d) / 1000, 0.1)
    last2d = now
    engine.dayNight.update(dt)
    scene2d.update(dt)
    scene2d.render()
  }
  function setActiveView(view: '2d' | '3d'): void {
    if (view === activeView) return
    activeView = view
    canvas.style.opacity = view === '3d' ? '1' : '0'
    canvas.style.pointerEvents = view === '3d' ? '' : 'none'
    canvas2d.style.opacity = view === '2d' ? '1' : '0'
    canvas2d.style.pointerEvents = view === '2d' ? '' : 'none'
    document.querySelectorAll<HTMLElement>('.view-toggle__btn').forEach((b) =>
      b.classList.toggle('view-toggle__btn--active', b.dataset.view === view))
    document.documentElement.dataset.view = view
    if (view === '2d') { engine.stop(); last2d = performance.now(); loop2d() }
    else { cancelAnimationFrame(raf2d); if (engine.info().ready) engine.start() }
  }
  const w = window as unknown as Record<string, unknown>
  w.__setActiveView = setActiveView
  w.__getActiveView = () => activeView
  w.__scene2d = scene2d

  const overlay = new Overlay((t) => engine.dayNight.setOverrideTime(t))
  const bootCue = startBootCue(engine)
  engine.moonMode = initialMoon(params)
  const moon = new MoonToggle(engine.moonMode, (m) => { engine.moonMode = m })
  overlay.addTopControl(moon.el)
  const sh0 = initialShader(params)
  engine.shader.setMode(sh0.mode)
  engine.shader.set(sh0.shader)
  const shaderPicker = new ShaderPicker(sh0, (s, m) => { engine.shader.setMode(m); engine.shader.set(s) })
  overlay.addTopControl(shaderPicker.el)
  // the title block is kept calm under the textured shaders (no dots, hatching or grain behind it)
  const calmTitle = (): void => {
    const t = document.querySelector('.brand-title')?.getBoundingClientRect()
    if (t && t.width > 0) engine.shader.calm.set(t.left, innerHeight - t.bottom, t.right, innerHeight - t.top)
  }
  calmTitle()
  addEventListener('resize', calmTitle)
  addEventListener('twlt:settled', calmTitle)
  document.fonts?.ready.then(calmTitle)

  // ── controls panel over the engine ──
  const host: ControlHost = {
    dayNight: engine.dayNight,
    cameraController: engine.cam,
    get fogDensityMultiplier() { return engine.fogMul },
    set fogDensityMultiplier(v) { engine.fogMul = v },
    get exposure() { return engine.exposureMul },
    set exposure(v) { engine.exposureMul = v },
    get grainAmount() { return PU.uGrainK.value },
    set grainAmount(v) { PU.uGrainK.value = v },
    /** cinematic moon phase, days since new moon (defaults to tonight's real phase) */
    get moonAge() { return engine.moonAge },
    set moonAge(v) { engine.moonAge = v },
    get moonScale() { return engine.moonScale },
    set moonScale(v) { engine.moonScale = v },
    get moonIntensityMultiplier() { return engine.moonIntensity },
    set moonIntensityMultiplier(v) { engine.moonIntensity = v },
    get pixelRatio() { return engine.pixelRatio },
    set pixelRatio(v) { engine.pixelRatio = v; engine.resize() },
    get quality() { return engine.auto ? 'auto' : engine.tierKey },
    get scene(): THREE.Object3D | null { return engine.world?.scene ?? null },
    regenerate() { regenerate() },
    setQualityAndRebuild(key) { engine.setQuality(key) },
  }
  const controls = new Controls({ sceneManager: host })

  let regenerating = false
  async function regenerate(seed?: number): Promise<void> {
    if (regenerating) return
    regenerating = true
    document.documentElement.classList.add('is-regenerating')
    try {
      await engine.regenerate(seed)
      scene2d.regenerate()
    } finally {
      regenerating = false
      document.documentElement.classList.remove('is-regenerating')
    }
  }

  // ── looks ──
  const picker = new Picker(engine.look.id, (id) => engine.setLook(id))
  const design = wireDesignController(engine)
  engine.onLook = (look) => { picker.set(look); design.show(look) }
  design.show(engine.look)

  // ── the camera rail: Free / Director, the views, zoom, home, tour, detail and Regenerate (left edge) ──
  const rail = new CameraRail({
    rig: engine.cam,
    lod: engine.lod,
    generating: () => engine.generating || regenerating,
    regenerate: () => { void regenerate() },
    landmarks: () => (engine.world ? { heightAt: (x, z) => engine.world!.heightAt(x, z), fire: engine.world.fire } : null),
  })
  engine.lod.onChange = () => rail.update()

  // ── chrome sync each frame (cheap DOM writes only when shown) ──
  let lastQuality = host.quality
  const chrome = (): void => {
    requestAnimationFrame(chrome)
    overlay.update(engine.dayNight)
    controls.update()
    rail.update()
    if (host.quality !== lastQuality) { lastQuality = host.quality; controls.syncQuality(lastQuality) }
  }
  chrome()

  window.addEventListener('resize', () => {
    engine.resize()
    scene2d.resize(window.innerWidth, window.innerHeight)
  })

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    engine.stop()
    fallback('The graphics context was lost. Restoring…', true)
  })
  canvas.addEventListener('webglcontextrestored', () => location.reload())

  // ── agent / QA surface ──
  w.__twlt = {
    looks: () => LOOKS.map((l, i) => ({ id: l.id, name: l.name, key: i + 1, cost: l.cost, blurb: l.blurb })),
    look: () => engine.look.id,
    setLook: (id: string, instant = false) => { if (!LOOKS.some((l) => l.id === id)) throw new Error(`unknown look "${id}" — valid: ${LOOKS.map((l) => l.id).join(', ')}`); engine.setLook(id, instant) },
    time: () => engine.dayNight.timeOfDay,
    setTime: (t: number) => { engine.dayNight.timeOfDay = ((t % 1) + 1) % 1 },
    setPaused: (p: boolean) => { engine.dayNight.paused = p; controls.syncPause() },
    quality: () => host.quality,
    setQuality: (k: TierKey | 'auto') => engine.setQuality(k),
    freeze: (t: number | null) => engine.freeze(t),
    info: () => engine.info(),
    regenerate: (seed?: number) => regenerate(seed),
    camera: {
      mode: () => engine.cam.mode,
      setMode: (m: CameraMode) => { if (m !== 'free' && m !== 'director') throw new Error(`unknown camera mode "${m}" — valid: free, director`); engine.cam.setMode(m) },
      views: () => engine.cam.views(),
      view: () => engine.cam.view,
      goToView: (id: ViewId, instant = false) => {
        if (!engine.cam.views().includes(id)) throw new Error(`unknown view "${id}" — valid: ${engine.cam.views().join(', ')}`)
        engine.cam.goToView(id, { instant })
      },
      cycleView: (step = 1) => engine.cam.cycleView(step),
      tour: (on?: boolean) => engine.cam.tour(on),
      zoomBy: (step: number) => engine.cam.zoomBy(step),
      resetView: () => engine.cam.resetView(),
      state: () => engine.cam.state(),
    },
    lod: () => engine.lod.state(),
    setLod: (p: LodPref) => {
      if (!['auto', 'high', 'medium', 'low'].includes(p)) throw new Error(`unknown level "${p}" — valid: auto, high, medium, low`)
      return engine.lod.setPref(p)
    },
    moon: () => engine.moonMode,
    setMoon: (m: 'natural' | 'cinematic') => moon.set(m),
    shaders: () => SHADERS.map((s) => ({ id: s.id, label: s.label, blurb: s.blurb })),
    shader: () => engine.shader.shader(),
    setShader: (s: ShaderId) => shaderPicker.set(s),
    /** the requested mode; info().shaderRoute is what is actually drawing ('2d-fallback' without MRT) */
    shaderMode: () => engine.shader.shaderMode(),
    setShaderMode: (m: ShaderMode) => shaderPicker.setMode(m),
    setView: setActiveView,
    ready: () => engine.info().ready,
    engine,
  }

  engine.onReady = () => {
    if (activeView === '3d') engine.start()
    document.documentElement.dataset.look = engine.look.id
  }
  // the sky and its haze draw from the first frame; the valley rises into them once baked
  if (activeView === '3d') engine.start()
  // the page paints the look's sky colour until the engine's first sky frame is up, then hands over
  requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.remove('is-first-paint')))
  engine.build().catch((err) => {
    console.error(err)
    bootCue.cancel()
    fallback('The valley could not be raised on this device.')
  })
}

/**
 * The boot cue, on the scene: the wordmark starts centred over the haze bank, with a hairline and
 * one mono line beneath it tracking the bake and the rise, then glides to its corner as the valley
 * clears. No scrim, no dimming — the picture behind it is the real sky from the first frame.
 */
function startBootCue(engine: Engine): { cancel(): void } {
  const root = document.documentElement
  const title = document.querySelector<HTMLElement>('.brand-title')
  const cue = document.createElement('div')
  cue.className = 'boot-cue'
  cue.setAttribute('role', 'status')
  cue.innerHTML = `<span class="boot-cue__line"><span class="boot-cue__fill"></span></span><span class="boot-cue__label">Raising the valley</span>`
  document.getElementById('overlay')?.appendChild(cue)
  const fill = cue.querySelector<HTMLElement>('.boot-cue__fill')!
  const label = cue.querySelector<HTMLElement>('.boot-cue__label')!
  // centre the corner wordmark: measured untransformed, so the glide home is a pure transform
  const place = (): void => {
    if (!title) return
    const r = title.getBoundingClientRect()
    const s = innerWidth < 720 ? 1.15 : 1.4
    root.style.setProperty('--boot-dx', `${innerWidth / 2 - (r.left + r.width / 2)}px`)
    root.style.setProperty('--boot-dy', `${innerHeight * 0.44 - (r.top + r.height / 2)}px`)
    root.style.setProperty('--boot-s', String(s))
    cue.style.top = `${innerHeight * 0.44 + (r.height * s) / 2 + 14}px`
  }
  root.classList.add('is-booting')
  place()
  document.fonts?.ready.then(() => { if (root.classList.contains('is-booting')) place() })
  addEventListener('resize', place)
  let raf = 0
  let released = false
  const tick = (): void => {
    const p = engine.bootProgress()
    fill.style.transform = `scaleX(${p.toFixed(3)})`
    if (p >= 0.6 && label.textContent !== 'The valley clears') label.textContent = 'The valley clears'
    // the wordmark lets go of the centre once the summits are out, and is home by the time the lake is
    if (!released && p >= 0.72) {
      released = true
      root.classList.remove('is-booting')
      removeEventListener('resize', place)
      setTimeout(() => dispatchEvent(new Event('twlt:settled')), engine.instantRise ? 0 : 1800)
    }
    if (p >= 1) { cue.classList.add('boot-cue--done'); setTimeout(() => cue.remove(), 900); return }
    raf = requestAnimationFrame(tick)
  }
  tick()
  return {
    cancel() { cancelAnimationFrame(raf); root.classList.remove('is-booting'); cue.remove() },
  }
}
