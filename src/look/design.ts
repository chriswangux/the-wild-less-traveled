/**
 * Cmd+Shift+D — the shared ChrisOS design controller (vendored at public/vendor/), showing the
 * active look's own parameters, its grade, the camera, and the chrome's base tokens. Values
 * persist per look under `twlt-design-params`; keys are namespaced by look id so tuning
 * Sumi never moves Survey.
 */
import type { Engine } from '../render/Engine'
import type { Look } from './looks'
import { SHADERS } from '../render/Shader'
import { SHADER_PARAMS, PARAMS_EVENT, SHADER_EVENT, paramsOf, setParam, type TunableId } from '../render/shaderParams'
import { WATER_DEFS, WATER_EVENT, type WaterParams } from '../render/water/params'
import { LOGO_MOTION, setLogoMotion, type LogoMotion } from '../brand/choreo'
import { getLevels, LEVEL_DEFS, LEVEL_EVENT, setLevel as setSoundLevel } from '../audio/levels'
import { MAP_DEFS } from '../ui/fieldMapParams'
import { FIRESIDE_DEFS } from '../ui/firesideParams'

/** the wordmark's arrival (brand/choreo.ts); replay it with __twlt.replayEntrance() */
const LOGO: { k: keyof LogoMotion; label: string; min: number; max: number; step: number; unit?: string }[] = [
  { k: 'glideMs', label: 'Glide home', min: 600, max: 4000, step: 50, unit: 'ms' },
  { k: 'arc', label: 'Arc', min: 0, max: 1, step: 0.05 },
  { k: 'anticipate', label: 'Anticipation', min: 0, max: 1.5, step: 0.05 },
  { k: 'bank', label: 'Bank', min: 0, max: 6, step: 0.1, unit: '°' },
  { k: 'lag', label: 'Letter trail', min: 0, max: 40, step: 1, unit: 'px' },
  { k: 'stagger', label: 'Trail stagger', min: 0, max: 120, step: 2, unit: 'ms' },
  { k: 'blur', label: 'Motion blur', min: 0, max: 2, step: 0.05 },
  { k: 'fx', label: 'Light & mist', min: 0, max: 1.5, step: 0.05 },
]

interface Ctl { key: string; label: string; type: 'slider' | 'color' | 'select'; cssVar: string; min?: number; max?: number; step?: number; unit?: string; options?: string[] }
interface Section { title: string; controls: Ctl[] }
interface DC {
  init(c: { storageKey: string; sections: Section[]; defaults: Record<string, unknown> }): void
  configure(c: { sections: Section[]; defaults: Record<string, unknown> }): void
  getValues(): Record<string, unknown>
  set(key: string, value: unknown): void
  open(): void
}

const GRADE: { k: keyof Look['grade']; u: string; label: string; min: number; max: number; step: number }[] = [
  { k: 'temp', u: 'uTemp', label: 'Temperature', min: -1, max: 1, step: 0.01 },
  { k: 'tint', u: 'uTintG', label: 'Tint', min: -0.5, max: 0.5, step: 0.01 },
  { k: 'contrast', u: 'uContrast', label: 'Contrast', min: -0.5, max: 1, step: 0.01 },
  { k: 'sat', u: 'uSat', label: 'Saturation', min: 0, max: 2, step: 0.01 },
  { k: 'punch', u: 'uPunch', label: 'Punch', min: 0, max: 1, step: 0.01 },
  { k: 'split', u: 'uSplitAmt', label: 'Split tone', min: 0, max: 1, step: 0.01 },
  { k: 'vignette', u: 'uVig', label: 'Vignette', min: 0, max: 1, step: 0.01 },
]

/** chrome tokens — the base sections every ChrisOS surface carries */
const BASE: Section[] = [
  { title: 'Colors', controls: [
    { key: 'chromeText', label: 'Chrome text', type: 'color', cssVar: '--twlt-chrome-text' },
    { key: 'chromeAccent', label: 'Accent', type: 'color', cssVar: '--twlt-chrome-accent' },
  ] },
  { title: 'Typography', controls: [
    { key: 'uiSize', label: 'UI size', type: 'slider', cssVar: '--twlt-ui-size', min: 9, max: 14, step: 0.5, unit: 'px' },
  ] },
  { title: 'Layout', controls: [
    { key: 'edge', label: 'Edge inset', type: 'slider', cssVar: '--twlt-edge', min: 16, max: 64, step: 1, unit: 'px' },
    { key: 'radius', label: 'Radius', type: 'slider', cssVar: '--twlt-radius', min: 0, max: 16, step: 1, unit: 'px' },
  ] },
  { title: 'Motion', controls: [
    { key: 'speed', label: 'UI transition', type: 'slider', cssVar: '--twlt-speed', min: 80, max: 800, step: 10, unit: 'ms' },
  ] },
]
const BASE_DEFAULTS = { chromeText: '#E8DCC8', chromeAccent: '#C8A064', uiSize: 10, edge: 32, radius: 8, speed: 250 }

export function wireDesignController(engine: Engine): { show(look: Look): void } {
  const dc = (window as unknown as { DesignController?: DC }).DesignController
  const uniformOf = new Map<string, string>()
  const camera = (): Section => ({ title: 'Camera', controls: [
    { key: 'camDrift', label: 'Drift speed', type: 'slider', cssVar: '--twlt-cam-drift', min: 0, max: 0.15, step: 0.005 },
    { key: 'camFov', label: 'Lens (FOV)', type: 'slider', cssVar: '--twlt-cam-fov', min: 24, max: 70, step: 1 },
  ] })
  const sectionsFor = (look: Look): { sections: Section[]; defaults: Record<string, unknown> } => {
    const defaults: Record<string, unknown> = { ...BASE_DEFAULTS, camDrift: engine.cam.orbitSpeed, camFov: engine.cam.fov }
    const own: Ctl[] = look.params.map((p) => {
      const key = `${look.id}_${p.key}`
      uniformOf.set(key, p.uniform)
      defaults[key] = p.value
      return { key, label: p.label, type: 'slider', cssVar: `--twlt-${look.id}-${p.key}`, min: p.min, max: p.max, step: p.step }
    })
    const grade: Ctl[] = GRADE.map((g) => {
      const key = `${look.id}_grade_${g.k}`
      uniformOf.set(key, g.u)
      defaults[key] = look.grade[g.k]
      return { key, label: g.label, type: 'slider', cssVar: `--twlt-${look.id}-${g.k}`, min: g.min, max: g.max, step: g.step }
    })
    const sections: Section[] = []
    // the active shader's own controls lead: they are what changes the picture most
    const sid = shaderOf()
    if (sid) {
      const vals = paramsOf(sid)
      sections.push({ title: `${SHADERS.find((x) => x.id === sid)?.label ?? sid} — shader`, controls: SHADER_PARAMS[sid].map((p) => {
        const key = `sp_${sid}_${p.key}`
        defaults[key] = vals[p.key]
        return { key, label: p.label, type: 'slider', cssVar: `--twlt-sp-${sid}-${p.key}`, min: p.min, max: p.max, step: p.step }
      }) })
    }
    if (own.length) sections.push({ title: `${look.name} — treatment`, controls: own })
    // the lake: the panel mirrors engine.water (the store behind __twlt.water and Look.water)
    const wv = engine.water.get()
    sections.push({ title: 'Water', controls: WATER_DEFS.map((d) => {
      defaults[`water_${d.key}`] = wv[d.key]
      return { key: `water_${d.key}`, label: d.label, type: 'slider', cssVar: `--twlt-water-${d.key}`, min: d.min, max: d.max, step: d.step }
    }) })
    // the soundscape's levels (src/audio/levels.ts is the truth; __twlt.sound.setLevel moves the same store)
    const lv = getLevels()
    sections.push({ title: 'Sound', controls: LEVEL_DEFS.map((d) => {
      defaults[`snd_${d.key}`] = lv[d.key]
      return { key: `snd_${d.key}`, label: d.label, type: 'slider', cssVar: `--twlt-snd-${d.key}`, min: d.min, max: d.max, step: d.step }
    }) })
    sections.push({ title: 'Logo motion', controls: LOGO.map((l) => {
      defaults[`logo_${l.k}`] = LOGO_MOTION[l.k]
      return { key: `logo_${l.k}`, label: l.label, type: 'slider', cssVar: `--twlt-logo-${l.k}`, min: l.min, max: l.max, step: l.step, unit: l.unit }
    }) })
    sections.push({ title: 'Field map', controls: MAP_DEFS.map((d) => {
      defaults[`map_${d.key}`] = d.value
      return { key: `map_${d.key}`, label: d.label, type: 'slider', cssVar: `--twlt-map-${d.key}`, min: d.min, max: d.max, step: d.step, unit: 'unit' in d ? d.unit : undefined }
    }) })
    sections.push({ title: 'Fireside Stories', controls: FIRESIDE_DEFS.map((d) => {
      defaults[`fireside_${d.key}`] = d.value
      return { key: `fireside_${d.key}`, label: d.label, type: 'slider', cssVar: `--twlt-fireside-${d.key}`, min: d.min, max: d.max, step: d.step, unit: 'unit' in d ? d.unit : undefined }
    }) })
    sections.push({ title: `${look.name} — grade`, controls: grade }, camera(), ...BASE)
    return { sections, defaults }
  }
  let current = engine.look.id
  let currentLook: Look = engine.look
  // the shader params' own store (shaderParams.ts) is the truth; the panel mirrors it. While the panel
  // is (re)built it re-announces every value it holds, which must not write stale ones back.
  let syncing = false
  const shaderOf = (): TunableId | null => {
    const id = engine.shader.shader()
    return id in SHADER_PARAMS ? (id as TunableId) : null
  }
  document.addEventListener('designcontroller:change', (e) => {
    const { key, value } = (e as CustomEvent<{ key: string; value: unknown }>).detail
    const v = typeof value === 'number' ? value : parseFloat(String(value))
    if (key.startsWith('sp_')) {
      const [, id, k] = key.split('_')
      if (!syncing && Number.isFinite(v) && id in SHADER_PARAMS) { syncing = true; try { setParam(id, k, v) } finally { syncing = false } }
      return
    }
    if (key.startsWith('water_')) {
      const k = key.slice(6) as keyof WaterParams
      if (!syncing && Number.isFinite(v) && engine.water.get()[k] !== v) { syncing = true; try { engine.water.set({ [k]: v }) } finally { syncing = false } }
      return
    }
    if (key.startsWith('snd_')) {
      const k = key.slice(4)
      if (!syncing && Number.isFinite(v) && getLevels()[k as keyof ReturnType<typeof getLevels>] !== v) { syncing = true; try { setSoundLevel(k, v) } finally { syncing = false } }
      return
    }
    if (key.startsWith('logo_')) {
      if (Number.isFinite(v)) setLogoMotion({ [key.slice(5)]: v })
      return
    }
    if (key.startsWith('map_')) {
      dispatchEvent(new Event('twlt:map-params'))
      return
    }
    if (key.startsWith('fireside_')) {
      dispatchEvent(new Event('twlt:fireside-params'))
      return
    }
    if (key === 'camDrift' && Number.isFinite(v)) engine.cam.orbitSpeed = v
    else if (key === 'camFov' && Number.isFinite(v)) engine.cam.fov = v
    else if (key.startsWith(current + '_') && Number.isFinite(v)) {
      const u = uniformOf.get(key)
      if (u) engine.setParam(u, v)
    }
  })
  let inited = false
  const show = (look: Look): void => {
    current = look.id
    currentLook = look
    if (!dc) return
    const cfg = sectionsFor(look)
    syncing = true
    try {
      if (!inited) { dc.init({ storageKey: 'twlt-design-params', ...cfg }); inited = true }
      else dc.configure(cfg)
      const sid = shaderOf()
      if (sid) { const vals = paramsOf(sid); for (const k of Object.keys(vals)) dc.set(`sp_${sid}_${k}`, vals[k]) }
      mirrorWater()
      mirrorSound()
    } finally { syncing = false }
  }
  const mirrorWater = (): void => {
    if (!dc || !inited) return
    const wv = engine.water.get()
    const was = syncing
    syncing = true
    try { for (const d of WATER_DEFS) dc.set(`water_${d.key}`, wv[d.key]) } finally { syncing = was }
  }
  const mirrorSound = (): void => {
    if (!dc || !inited) return
    const lv = getLevels()
    const was = syncing
    syncing = true
    try { for (const d of LEVEL_DEFS) dc.set(`snd_${d.key}`, lv[d.key]) } finally { syncing = was }
  }
  window.addEventListener(LEVEL_EVENT, () => { if (!syncing) mirrorSound() })
  // the lake changed from the API, a look or a reset: mirror it, unless the panel itself moved it
  window.addEventListener(WATER_EVENT, () => { if (!syncing) mirrorWater() })
  window.addEventListener(SHADER_EVENT, () => show(currentLook))
  // a change from the API, the URL, a preset or Reset: mirror it, unless it came from the panel itself
  window.addEventListener(PARAMS_EVENT, () => { if (!syncing) show(currentLook) })
  return { show }
}
