import type * as THREE from 'three'
import { Engine } from './render/Engine'
import { startTier, type TierKey } from './render/tiers'
import { LOOKS } from './look/looks'
import { Picker, initialLook, applyTheme } from './look/Picker'
import { wireDesignController } from './look/design'
import { Scene2D } from './scene2d/Scene2D'
import { Overlay } from './ui/Overlay'
import { MARKS, VERDICT } from './brand'
import { glideHome, LOGO_MOTION, LOGO_DEFAULTS, setLogoMotion, type LogoMotion } from './brand/choreo'
import { MoonToggle, initialMoon } from './ui/MoonToggle'
import { SoundToggle } from './audio/SoundToggle'
import { getLevels, resetLevels, setLevel as setSoundLevel, LEVEL_DEFS } from './audio/levels'
import { ShaderPicker, initialShader } from './ui/ShaderPicker'
import { SHADERS, type ShaderId, type ShaderMode } from './render/Shader'
import { allParams, setParam as setShaderParam, resetParams as resetShaderParams, SHADER_PARAMS } from './render/shaderParams'
import { WATER_DEFS, type WaterParams } from './render/water/params'
import { Controls, type ControlHost } from './ui/Controls'
import { CameraRail } from './ui/CameraRail'
import { CameraPanel } from './ui/CameraPanel'
import { MobileControls, type MobilePanel } from './ui/MobileControls'
import { FieldMap } from './ui/FieldMap'
import { FieldNavigation, TRAVEL_MODES, type TravelMode } from './render/FieldNavigation'
import { MAP_DEFS, MAP_DEFAULTS, mapParams, setMapParams, type MapParams } from './ui/fieldMapParams'
import { FiresideUI } from './ui/Fireside'
import { FIRESIDE_DEFS, FIRESIDE_DEFAULTS, firesideParams, setFiresideParams, type FiresideParams } from './ui/firesideParams'
import { WORKS } from './wood/data'
import { NavHints } from './ui/NavHints'
import { ViewMarkers } from './ui/ViewMarkers'
import { ShortcutSheet } from './ui/ShortcutSheet'
import { SavedViews } from './ui/SavedViews'
import type { LodPref } from './render/Lod'
import type { ViewId } from './render/views'
import { CAMERA_MODES, CAMERA_MOVES, LENSES, type AvoidMode, type CameraMode, type CameraMoves, type HandTool } from './render/CameraRig'
import type { DofSettings } from './render/Dof'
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
  let mobile: MobileControls | null = null
  let fieldMap: FieldMap | null = null
  let fireside: FiresideUI | null = null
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
    if (view === '2d') { fieldMap?.close(); fireside?.close(true) }
    mobile?.viewChanged()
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
  // the soundscape: off until the visitor turns it on (src/audio/, built on first enable)
  const sound = new SoundToggle(engine, () => activeView === '2d')
  overlay.addTopControl(sound.el)
  const sh0 = initialShader(params)
  engine.shader.setMode(sh0.mode)
  engine.shader.set(sh0.shader)
  const shaderPicker = new ShaderPicker(sh0, (s, m) => { engine.shader.setMode(m); engine.shader.set(s) })
  // the title block is kept calm under the textured shaders (no dots, hatching or grain behind it)
  const calmTitle = (): void => {
    const t = document.querySelector('.brand-title')?.getBoundingClientRect()
    if (t && t.width > 0) engine.shader.calm.set(t.left, innerHeight - t.bottom, t.right, innerHeight - t.top)
  }
  calmTitle()
  addEventListener('resize', calmTitle)
  addEventListener('twlt:settled', calmTitle)
  addEventListener('twlt:mobile-layout', calmTitle)
  addEventListener('twlt:wordmark', () => requestAnimationFrame(calmTitle))
  document.fonts?.ready.then(calmTitle)

  // ── controls panel over the engine ──
  const host: ControlHost = {
    dayNight: engine.dayNight,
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
    fireside?.close(true)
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
  picker.addShader(shaderPicker.el)
  const design = wireDesignController(engine)
  engine.onLook = (look) => { picker.set(look); design.show(look); overlay.setLook(look) }
  design.show(engine.look)
  overlay.setLook(engine.look)

  // ── the camera: the pivot and the eye stay above the canopy where the forest stands (eco channel 3 is
  // forest density; trees stand 12–22 m), the views as beacons in the valley, the shortcut sheet, and
  // the rail (controller, Free / Director, views, tour, markers, detail, Regenerate — left edge) ──
  engine.cam.canopyAt = (x, z) => {
    const hf = engine.world?.hf
    if (!hf) return 0
    const e = (hf.ecoAt(x, z, 3) * 2 + hf.ecoAt(x - 9, z - 9, 3) + hf.ecoAt(x + 9, z - 9, 3) + hf.ecoAt(x - 9, z + 9, 3) + hf.ecoAt(x + 9, z + 9, 3)) / 6
    const t = Math.min(1, Math.max(0, (e - 0.05) / 0.3))
    return t * t * (3 - 2 * t) * 26
  }
  let saved: SavedViews | null = null
  const live3d = (): boolean => activeView === '3d' && !fieldMap?.isOpen && !fireside?.isOpen && !document.documentElement.classList.contains('is-booting')
  const markers = new ViewMarkers({
    rig: engine.cam,
    camera: engine.cam.camera,
    world: () => (engine.world ? { heightAt: (x, z) => engine.world!.heightAt(x, z), fire: engine.world.fire } : null),
    look: () => engine.look,
    live: live3d,
    get saved() { return saved ?? undefined },
  })
  const sheet = new ShortcutSheet()
  // the Camera panel (Axe & Kiln's director's desk): the plan, lenses, moves, depth of field — docked right
  const cameraPanel = new CameraPanel({
    rig: engine.cam,
    dof: engine.dof,
    world: () => engine.world,
    timeOfDay: () => engine.dayNight.timeOfDay,
    saved: () => saved,
    closeOther: () => { controls.close(); fieldMap?.close(); fireside?.close(true) },
    say: (m) => rail.say(m),
    tier: () => engine.tierKey,
  })
  controls.onToggle = (open) => { if (open) { cameraPanel.close(); fieldMap?.close(); fireside?.close(true) } mobile?.reflect('settings', open) }
  cameraPanel.onToggle = (open) => mobile?.reflect('camera', open)
  const rail = new CameraRail({
    rig: engine.cam,
    lod: engine.lod,
    generating: () => engine.generating || regenerating,
    regenerate: () => { void regenerate() },
    togglePause: () => controls.togglePause(),
    markers,
    sheet,
    saved: () => saved,
    cameraPanel,
  })
  // your views: click a point (B, or ⌥-click) and keep a view of it — after the rail, whose pill they speak on
  saved = new SavedViews({ rig: engine.cam, fire: () => engine.world?.fire ?? null, canoe: () => engine.world?.canoe.site?.center ?? null, live: live3d, say: (m) => rail.say(m) })
  const savedViews = saved
  const navigation = new FieldNavigation(engine.cam, () => engine.world, () => regenerating || document.documentElement.classList.contains('is-booting'))
  fieldMap = new FieldMap({
    navigation,
    world: () => engine.world,
    closeOther: () => {
      fireside?.close(true)
      if (mobile?.state().panel !== 'map') mobile?.set(null)
      cameraPanel.close()
      controls.close()
      sheet.close()
      rail.dismissTransient()
    },
  })
  const map = fieldMap
  map.onToggle = (open) => mobile?.reflect('map', open)
  mobile = new MobileControls({
    rig: engine.cam,
    explore: rail.el,
    looks: picker.el,
    camera: cameraPanel,
    settings: controls,
    map,
    moon: moon.el,
    footer: document.querySelector<HTMLElement>('.site-footer')!,
  })
  // ⌥1–⌥9 fly to the nine views, in the order of the Camera panel's numbered pins (no tab bar: the
  // picture keeps the top edge; the panel's map and C / ⇧C reach the same views)
  addEventListener('keydown', (e) => {
    if (!e.altKey || e.metaKey || e.ctrlKey || e.defaultPrevented) return
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
    if (sheet.isOpen || document.querySelector('[aria-expanded="true"]:not(.cam-cta)') || document.documentElement.dataset.view === '2d') return
    const m = /^Digit([1-9])$/.exec(e.code)
    const v = m ? engine.cam.views()[+m[1] - 1] : undefined
    if (!v) return
    e.preventDefault()
    engine.cam.goToView(v)
  })
  // a focus pick: the next plain click on the picture sets the depth of field's focus there
  engine.cam.onFocusPick = (x, y) => cameraPanel.focusAt(engine.cam.pick(x, y))
  // walk ⇄ fly: "X Land" near the ground in Fly, "Hold Space Fly" once walking (the chip lands on touch)
  const navHints = new NavHints(engine.cam, () => { engine.cam.noteGesture('land'); engine.cam.setMode('walk') })
  fireside = new FiresideUI({
    rig: engine.cam,
    world: () => engine.world,
    live: () => live3d() && !cameraPanel.isOpen && !controls.opened && !sheet.isOpen
      && (!mobile?.state().compact || mobile.state().panel === null),
    closeOther: () => {
      mobile?.set(null)
      fieldMap?.close()
      cameraPanel.close()
      controls.close()
      sheet.close()
      rail.dismissTransient()
    },
  })
  const art = fireside
  const fieldActions = document.createElement('div')
  fieldActions.className = 'field-actions'
  const fieldContext = document.createElement('div')
  fieldContext.className = 'field-context'
  fieldContext.append(navHints.el, art.invitation)
  fieldActions.append(fieldContext, map.button)
  document.body.append(fieldActions)
  // trunks and boulders hold the camera out (every obstacle mode); rebuilt for each new valley
  let obstaclesFor: unknown = null
  markers.onToggle = () => rail.update()
  engine.lod.onChange = () => rail.update()

  // ── chrome sync each frame (cheap DOM writes only when shown) ──
  let lastQuality = host.quality
  const chrome = (): void => {
    requestAnimationFrame(chrome)
    overlay.update(engine.dayNight)
    controls.update()
    if (engine.world && engine.world !== obstaclesFor) {
      obstaclesFor = engine.world
      const { canoe, fireside } = engine.world
      const props = new Float32Array(canoe.circles.length + fireside.circles.length)
      props.set(canoe.circles)
      props.set(fireside.circles, canoe.circles.length)
      engine.cam.setObstacles(engine.world.trees, engine.world.rocks, props)
      engine.cam.setTrails(engine.world.trails)
    }
    rail.update()
    markers.update()
    savedViews.update()
    cameraPanel.update()
    map.update()
    mobile?.update()
    navHints.update()
    art.update()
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
    map.close()
    art.close(true)
    fallback('The graphics context was lost. Restoring…', true)
  })
  canvas.addEventListener('webglcontextrestored', () => location.reload())

  // ── agent / QA surface ──
  w.__twlt = {
    mobile: { state: () => mobile!.state(), open: (panel: MobilePanel | null) => { if (panel) art.close(true); return mobile!.set(panel) } },
    fireside: {
      pieces: () => WORKS.map(w => {
        const placed = engine.world?.fireside.pieces.find(p => p.work.slug === w.slug)
        return { slug: w.slug, title: w.title, medium: w.medium, dimensions: w.dimensions,
          link: `/wood/#${w.slug}`, at: placed?.center.toArray() ?? null, ready: placed?.ready ?? false, failed: placed?.failed ?? false }
      }),
      open: (slug: string) => { art.open(slug); return art.state() },
      close: () => { art.close(); return art.state() },
      next: () => { art.step(1); return art.state() },
      prev: () => { art.step(-1); return art.state() },
      zoom: (value: number) => { art.zoom(value); return art.state() },
      turn: (yaw: number, pitch = 0) => { art.turn(yaw, pitch); return art.state() },
      fit: () => { art.reset(); return art.state() },
      setMode: (mode: 'board' | 'photo') => { art.setMode(mode); return art.state() },
      state: () => art.state(),
      params: firesideParams,
      setParams: (p: Partial<FiresideParams>) => setFiresideParams(p),
      resetParams: () => setFiresideParams(FIRESIDE_DEFAULTS),
      defs: () => FIRESIDE_DEFS.map(d => ({ ...d })),
    },
    map: {
      open: (on = true) => { map.toggle(on); return map.state() },
      close: () => { map.close(); return map.state() },
      state: () => map.state(),
      places: () => navigation.places().map((p) => ({ ...p, walk: { ...p.walk } })),
      select: (id: string | null) => { map.select(id); return map.state() },
      modes: () => [...TRAVEL_MODES],
      setMode: (mode: TravelMode) => { navigation.setMode(mode); map.update(); return map.state() },
      travel: (id?: string, mode?: TravelMode) => { map.start(id, mode); return map.state() },
      pause: () => { navigation.pause(); return map.state() },
      resume: () => { navigation.resume(); return map.state() },
      cancel: () => { navigation.cancel(); return map.state() },
      route: (id?: string) => {
        const r = navigation.plan(id)
        if (!r) return null
        const points: number[][] = []
        for (let i = 0; i < r.points.length; i += 3) points.push([...r.points.subarray(i, i + 3)])
        return { ...r, points }
      },
      params: mapParams,
      setParams: (p: Partial<MapParams>) => setMapParams(p),
      resetParams: () => setMapParams(MAP_DEFAULTS),
      defs: () => MAP_DEFS.map((d) => ({ ...d })),
    },
    looks: () => LOOKS.map((l, i) => ({ id: l.id, name: l.name, key: i + 1, cost: l.cost, blurb: l.blurb })),
    look: () => engine.look.id,
    /** the drawn wordmark (src/brand/): its id, the choices with their review verdicts, switch, replay */
    wordmark: () => overlay.wordmark(),
    wordmarks: () => [...MARKS.map((m) => ({ id: m.id, name: m.name, ...VERDICT[m.id] })), { id: 'classic', name: 'Classic (Playfair)', status: 'fallback', why: 'the old text line' }],
    setWordmark: (id: string) => overlay.setWordmark(id),
    replayWordmark: () => overlay.replayWordmark(),
    /** the logo's choreography (brand/choreo.ts): the glide home and its effects. replayEntrance plays the whole arrival */
    logoMotion: () => ({ ...LOGO_MOTION }),
    setLogoMotion: (p: Partial<LogoMotion>) => setLogoMotion(p),
    resetLogoMotion: () => setLogoMotion(LOGO_DEFAULTS),
    replayEntrance: () => overlay.replayEntrance(),
    setLook: (id: string, instant = false) => { if (!LOOKS.some((l) => l.id === id)) throw new Error(`unknown look "${id}" — valid: ${LOOKS.map((l) => l.id).join(', ')}`); engine.setLook(id, instant) },
    time: () => engine.dayNight.timeOfDay,
    setTime: (t: number) => { engine.dayNight.timeOfDay = ((t % 1) + 1) % 1 },
    setPaused: (p: boolean) => { engine.dayNight.paused = p; controls.syncPause() },
    paused: () => engine.dayNight.paused,
    /** land height in metres at world (x, z); water is at 0. null before the valley exists */
    heightAt: (x: number, z: number) => (engine.world ? engine.world.heightAt(x, z) : null),
    quality: () => host.quality,
    setQuality: (k: TierKey | 'auto') => engine.setQuality(k),
    freeze: (t: number | null) => engine.freeze(t),
    info: () => engine.info(),
    regenerate: (seed?: number) => regenerate(seed),
    /** the hiking trails: name, destination, length (m) and the centreline as [x, y, z] every 2 m */
    trails: () => (engine.world?.trails ?? []).map((t) => {
      const pts: number[][] = []
      for (let i = 0; i < t.points.length; i += 3) pts.push([+t.points[i].toFixed(2), +t.points[i + 1].toFixed(2), +t.points[i + 2].toFixed(2)])
      return { name: t.name, to: t.to, length: Math.round(t.length), points: pts }
    }),
    /** named places on the trails (junction, end, cairn, ford, switchback, braid, clearing) with x, z and ground y */
    trailFeatures: () => (engine.world?.trailFeatures ?? []).map((f) => ({ ...f, x: +f.x.toFixed(2), z: +f.z.toFixed(2), y: +(engine.world?.heightAt(f.x, f.z) ?? 0).toFixed(2) })),
    /** per-stage bake times (ms) of the current world */
    bakeStages: () => ({ ...(engine.world?.bakeMs ?? {}) }),
    /** the campfire: where it burns and how bright it is now ({ at, lit 0–1, light }); null before the valley */
    campfire: () => (engine.world ? engine.world.campfire.info() : null),
    /** the canoe on the shore: { center, dir, side, stern, bow } (x, y, z) and its obstacle circles; null if this seed has no beach for it */
    canoe: () => {
      const c = engine.world?.canoe
      if (!c?.site) return null
      const r = (v: THREE.Vector3): number[] => v.toArray().map((n) => +n.toFixed(2))
      const s = c.site
      const circles: number[][] = []
      for (let o = 0; o + 3 < c.circles.length; o += 4) circles.push([...c.circles.subarray(o, o + 4)].map((n) => +n.toFixed(2)))
      return { center: r(s.center), dir: r(s.dir), side: r(s.side), stern: r(s.stern), bow: r(s.bow), circles }
    },
    camera: {
      mode: () => engine.cam.mode,
      setMode: (m: CameraMode) => {
        if (!CAMERA_MODES.includes(m)) throw new Error(`unknown camera mode "${m}" — valid: ${CAMERA_MODES.join(', ')}`)
        if ((m === 'walk' || m === 'fly') && !engine.world) throw new Error('the valley is still being built — walk and fly need the land')
        engine.cam.setMode(m)
      },
      /** land and walk (from any mode) or, already walking, walk there on your own; x, z in metres */
      walkTo: (x: number, z: number) => engine.cam.walkTo(x, z),
      /** walk a trail by name (or the nearest); returns the trail's name */
      followTrail: (name?: string) => engine.cam.followTrail(name),
      stopWalking: () => engine.cam.stopAuto(),
      /** the nearest trunk or boulder to (x, z): { x, z, r, top } — what Walk steps round */
      obstacleNear: (x: number, z: number) => engine.cam.obstacleNear(x, z),
      /** the walk ⇄ fly hints as shown: { land: { visible, opacity, clearance, height }, launch: { visible, opacity, holding, progress }, counts } */
      hints: () => engine.cam.hints(),
      /** forget the learned gestures (`twlt-hints`): the hints show as on a first visit */
      resetHints: () => engine.cam.resetHints(),
      /** the first-person eye in Walk / Fly ({ eye, yaw, pitch }), null otherwise */
      navPose: () => { const n = engine.cam.navPose(); return n ? { eye: n.eye.toArray(), yaw: n.yaw, pitch: n.pitch } : null },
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
      /** Axe & Kiln's name for resetView: home to The Valley */
      resetCamera: () => engine.cam.resetView(),
      state: () => engine.cam.state(),
      /** how view changes travel: 'glide' (eased arc-length paths that clear the land and the canopy; a blocked route cuts) or 'cut', and the speed 0.5–2× */
      cameraMoves: (mode?: CameraMoves, speed?: number) => {
        if (mode !== undefined && !CAMERA_MOVES.includes(mode)) throw new Error(`unknown moves "${mode}" — valid: ${CAMERA_MOVES.join(', ')}`)
        if (mode !== undefined || speed !== undefined) return engine.cam.setMoves(mode ?? engine.cam.moves, speed ?? engine.cam.speed)
        return { moves: engine.cam.moves, speed: engine.cam.speed }
      },
      /** the camera as it stands: eye, target, vertical fov, lens (mm, full-frame equivalent) */
      cameraPose: () => {
        const c = engine.cam.camera, p = engine.cam.currentPose()
        return { eye: c.position.toArray().map((n) => +n.toFixed(2)), target: p.target.toArray().map((n) => +n.toFixed(2)), fov: +c.fov.toFixed(2), lens: engine.cam.lensMm, mode: engine.cam.mode }
      },
      /** the shot the camera belongs to ({ kind, id }) and whether a hand has moved it off */
      shot: () => { const s = engine.cam.shot; return { kind: s?.kind ?? null, id: s?.id ?? null, offShot: engine.cam.offShot } },
      /** moved off the shot by hand? (the Camera panel's ↺ back) */
      freeLook: () => engine.cam.offShot,
      offShot: () => engine.cam.offShot,
      /** glide back to the shot a hand moved off (R); false when there is none to return to */
      returnToShot: () => engine.cam.returnToShot(),
      /** the planned route of the last (or current) glide: length, whether it cut and why */
      route: () => { const r = engine.cam.route; return r ? { length: +r.length.toFixed(1), cut: r.cut, reason: r.reason, duration: +r.duration.toFixed(2), collisions: r.collisions } : null },
      /** the lens: null = Native (the view's authored lens) or 18 / 24 / 35 / 50 / 85 mm full-frame */
      lens: () => engine.cam.lensMm,
      lenses: () => [...LENSES],
      setLens: (mm: number | null) => engine.cam.setLens(mm),
      stepLens: (dir: 1 | -1) => engine.cam.stepLens(dir),
      /** operator breath on a resting camera */
      breath: () => engine.cam.breathOn,
      setBreath: (on: boolean) => engine.cam.setBreath(!!on),
      /** depth of field: settings and what was drawn last frame (mm, f-stop, hyperfocal, blur scale) */
      dof: () => ({ ...engine.dof.settings, last: { ...engine.dof.last }, point: engine.dof.hasPoint ? engine.dof.point.toArray().map((n) => +n.toFixed(2)) : null }),
      setDof: (p: Partial<DofSettings>) => { engine.dof.set(p); return { ...engine.dof.settings } },
      /** focus on world point (x, y, z) (sets focus to 'point' and depth of field on) */
      focusAt: (x: number, y: number, z: number) => { cameraPanel.focusAt(engine.cam.camera.position.clone().set(x, y, z)); return { ...engine.dof.settings } },
      /** arm (or disarm) the focus pick: the next plain click on the picture sets the focus */
      pickFocus: (on?: boolean) => cameraPanel.pickFocus(on),
      /** the Camera panel: open / close (no argument toggles); returns whether it is open */
      panel: (open?: boolean) => { if (open === undefined) cameraPanel.toggle(); else cameraPanel.toggle(!!open); return cameraPanel.isOpen },
      panelState: () => cameraPanel.state(),
      /** what a plain drag does in Free: 'look' (orbit) or 'pan' */
      tool: () => engine.cam.tool,
      setTool: (t: HandTool) => { if (engine.cam.mode === 'director') engine.cam.setMode('free'); engine.cam.setTool(t) },
      /** slide in the picture plane by (x, y) picture heights; right and up are positive */
      panBy: (x: number, y: number) => { if (engine.cam.mode === 'director') engine.cam.setMode('free'); engine.cam.panBy(x, y) },
      /** straight up (+) or down (−), in metres; the floor and the canopy still hold */
      liftBy: (m: number) => { if (engine.cam.mode === 'director') engine.cam.setMode('free'); engine.cam.liftBy(m) },
      /** zoom as a percentage of how the current view was framed (Free only; null in Director) */
      zoom: () => (engine.cam.mode === 'director' ? null : engine.cam.zoomPercent()),
      markers: () => markers.state(),
      setMarkers: (on: boolean) => markers.set(!!on),
      previewMarker: (id: string | null) => markers.preview(id),
      shortcuts: (open?: boolean) => { if (open === undefined || open !== sheet.isOpen) sheet.toggle(); return sheet.isOpen },
      /** move forward (+) or back (−) along the line of sight, in metres — how a hand walks into the forest */
      dollyBy: (m: number) => { if (engine.cam.mode === 'director') engine.cam.setMode('free'); engine.cam.dollyBy(m) },
      /** obstacles: 'soft' (default: your moves may enter the forest), 'strict' (always over the canopy), 'off' */
      avoid: () => engine.cam.avoid,
      setAvoid: (m: AvoidMode) => engine.cam.setAvoid(m),
      /** save a composed view of world point (x, y, z) and glide there; returns the saved view */
      saveViewAt: (x: number, y: number, z: number, opts?: { name?: string; instant?: boolean }) => {
        const P = engine.cam.camera.position.clone().set(x, y, z)
        return savedViews.saveAt(P, opts)
      },
      /** keep the view exactly as it stands */
      saveView: (name?: string) => savedViews.saveCurrent(name),
      /** save a view of what is under client point (x, y), as a click with Save armed would; null for the sky */
      saveViewAtScreen: (x: number, y: number) => savedViews.pickAndSave(x, y),
      savedViews: () => savedViews.list.map((v) => ({ ...v })),
      goSaved: (id: string, instant = false) => savedViews.go(id, instant),
      renameSaved: (id: string, name: string) => savedViews.rename(id, name),
      removeSaved: (id: string) => savedViews.remove(id),
      /** the current view as a shareable `?view=` value (`@x,y,z,yaw,pitch,dist`) */
      link: () => savedViews.link(),
      /** what is under client point (x, y): land, water or canopy (null for the sky) */
      pick: (x: number, y: number) => engine.cam.pick(x, y)?.toArray() ?? null,
      /** where world point (x, y, z) lands in the frame: x, y in 0–1 from the top left; z > 1 is behind the camera */
      project: (x: number, y: number, z: number) => {
        const v = engine.cam.camera.position.clone().set(x, y, z).project(engine.cam.camera)
        return { x: (v.x + 1) / 2, y: (1 - v.y) / 2, z: v.z }
      },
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
    /** every tunable shader's current values; shaderParams('plein') one style; defs with ranges via shaderParamDefs() */
    shaderParams: (id?: string) => (id ? allParams()[id as keyof typeof SHADER_PARAMS] ?? (() => { throw new Error(`no parameters for "${id}" — tunable: ${Object.keys(SHADER_PARAMS).join(', ')}`) })() : allParams()),
    shaderParamDefs: (id?: string) => (id ? SHADER_PARAMS[id as keyof typeof SHADER_PARAMS] : SHADER_PARAMS),
    setShaderParam: (id: string, key: string, value: number) => setShaderParam(id, key, value),
    resetShaderParams: (id: string) => resetShaderParams(id),
    /** the lake: get() effective params · set({ wind, height, chop, ripple, calm, gust, blur, clarity, foam, glitter, lapping, quality })
     *  (persisted, wins over the look) · reset(keys?) · overrides() · defs() ranges · info() spectrum stats */
    water: {
      get: () => engine.water.get(),
      set: (p: Partial<WaterParams>) => engine.water.set(p),
      reset: (keys?: (keyof WaterParams)[]) => engine.water.reset(keys),
      overrides: () => engine.water.overrides(),
      defs: () => WATER_DEFS.map((d) => ({ ...d })),
      info: () => ({ ...engine.water.info }),
    },
    /** the soundscape: state() mix + drivers · enable()/disable()/toggle() · setLevel(key, v) · levels() · defs()
     *  · trigger('loon' | 'owl' | 'bird' | 'bird:thrush' | 'pop' | …) · triggers() · render(seconds, events?) offline WAV */
    sound: {
      state: () => sound.state(),
      enable: () => sound.enable(),
      disable: () => sound.disable(),
      toggle: () => sound.toggle(),
      setLevel: (key: string, v: number) => setSoundLevel(key, v),
      levels: () => getLevels(),
      resetLevels: () => resetLevels(),
      defs: () => LEVEL_DEFS.map((d) => ({ ...d })),
      trigger: (id: string) => sound.trigger(id),
      triggers: () => sound.triggers(),
      render: (seconds?: number, events?: { t: number; id: string }[], seed?: number) => sound.render(seconds, events, seed),
    },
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
  // a shared view (`?view=@x,y,z,yaw,pitch,dist`) or a named one (`?view=hero-peak`), once the valley stands
  const viewParam = params.get('view')
  // `?cam=walk|fly`: land (or take off) once the valley stands, unless a shared view says otherwise
  const navParam = params.get('cam')
  if ((navParam === 'walk' || navParam === 'fly') && !viewParam?.match(/,[wf]$/)) {
    const go = (): void => { if (engine.world) { engine.cam.setTrails(engine.world.trails); engine.cam.setMode(navParam) } else setTimeout(go, 50) }
    go()
  }
  if (viewParam) {
    const apply = (): void => {
      const o = SavedViews.parseLink(viewParam)
      if (o?.nav) {
        const c = Math.cos(o.pitch), eye = engine.cam.camera.position.clone().set(o.tx, o.ty, o.tz)
        const at = eye.clone().add({ x: -Math.sin(o.yaw) * c * 10, y: Math.sin(o.pitch) * 10, z: -Math.cos(o.yaw) * c * 10 })
        engine.cam.navTo(o.nav, eye, at, { instant: true })
      } else if (o) { const p = engine.cam.orbitPose(o); engine.cam.flyToPose(p.eye, p.target, { instant: true }) }
      else if ((engine.cam.views() as string[]).includes(viewParam)) engine.cam.goToView(viewParam as ViewId, { instant: true })
    }
    const wait = (): void => { if (engine.world) apply(); else setTimeout(wait, 50) }
    wait()
  }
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
    // the layout box (offset*, in the fixed full-screen #overlay), never the painted rect: a re-run on
    // fonts.ready or resize would otherwise measure the title already centred and send it nowhere
    const r = { left: title.offsetLeft, top: title.offsetTop, width: title.offsetWidth, height: title.offsetHeight }
    // a drawn wordmark asks for its own centred size (--wm-boot-s, style.css); the text line keeps 1.4 / 1.15
    const s = Number(getComputedStyle(title).getPropertyValue('--wm-boot-s')) || (innerWidth < 720 ? 1.15 : 1.4)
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
      removeEventListener('resize', place)
      // the glide home is choreographed (brand/choreo.ts): it takes the boot pose over in this same task,
      // before the class goes, so the CSS transition never gets a frame
      const cs = getComputedStyle(root)
      const from = { dx: parseFloat(cs.getPropertyValue('--boot-dx')) || 0, dy: parseFloat(cs.getPropertyValue('--boot-dy')) || 0, s: parseFloat(cs.getPropertyValue('--boot-s')) || 1 }
      const glyphs = title ? [...title.querySelectorAll('.wm-glyph')] : []
      const introBusy = glyphs.some((g) => g.getAnimations().some((a) => a.playState === 'running'))
      if (title && !engine.instantRise) void glideHome(title, from, { introBusy })
      root.classList.remove('is-booting')
      setTimeout(() => dispatchEvent(new Event('twlt:settled')), engine.instantRise ? 0 : LOGO_MOTION.glideMs)
    }
    if (p >= 1) { cue.classList.add('boot-cue--done'); setTimeout(() => cue.remove(), 900); return }
    raf = requestAnimationFrame(tick)
  }
  tick()
  return {
    cancel() { cancelAnimationFrame(raf); root.classList.remove('is-booting'); cue.remove() },
  }
}
