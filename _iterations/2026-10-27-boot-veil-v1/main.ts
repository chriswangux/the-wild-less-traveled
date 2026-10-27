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
import { PU } from './render/Post'
import './style.css'

const canvas = document.getElementById('canvas') as HTMLCanvasElement
const canvas2d = document.getElementById('canvas2d') as HTMLCanvasElement
const params = new URLSearchParams(location.search)
applyTheme()

// ── boot veil: the valley's name over the last poster until the first clean frame ──
const veil = document.createElement('div')
veil.className = 'boot-veil'
veil.innerHTML = `<div class="boot-veil__inner"><p class="boot-veil__title">The Wild Less Traveled</p><p class="boot-veil__status">Raising the valley</p></div>`
veil.style.setProperty('--poster', `url('${import.meta.env.BASE_URL}looks/${initialLook()}.webp')`)
document.body.appendChild(veil)

function fallback(reason: string): void {
  veil.classList.add('boot-veil--fallback')
  veil.querySelector('.boot-veil__status')!.textContent = reason
  canvas.style.display = 'none'
}

const gl2 = (() => { try { return !!document.createElement('canvas').getContext('webgl2') } catch { return false } })()
if (!gl2) fallback('This valley needs WebGL 2, which this browser does not offer.')
else boot()

function boot(): void {
  const seedParam = parseInt(params.get('seed') ?? '', 10)
  const seed = Number.isFinite(seedParam) ? seedParam : 1337
  const qParam = params.get('quality')
  const engine = new Engine(canvas, { seed, tier: startTier(), auto: !qParam || qParam === 'auto', look: initialLook() })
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

  // ── chrome sync each frame (cheap DOM writes only when shown) ──
  let lastQuality = host.quality
  const chrome = (): void => {
    requestAnimationFrame(chrome)
    overlay.update(engine.dayNight)
    controls.update()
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
    veil.classList.remove('boot-veil--gone')
    veil.querySelector('.boot-veil__status')!.textContent = 'The graphics context was lost. Restoring'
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
    // two frames so the veil lifts off a finished picture, never a half-built one
    requestAnimationFrame(() => requestAnimationFrame(() => veil.classList.add('boot-veil--gone')))
    document.documentElement.dataset.look = engine.look.id
  }
  engine.build().catch((err) => {
    console.error(err)
    fallback('The valley could not be raised on this device.')
  })
}
