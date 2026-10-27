/**
 * Cmd+Shift+D — the shared ChrisOS design controller (vendored at public/vendor/), showing the
 * active look's own parameters, its grade, the camera, and the chrome's base tokens. Values
 * persist per look under `twlt-design-params`; keys are namespaced by look id so tuning
 * Sumi never moves Survey.
 */
import type { Engine } from '../render/Engine'
import type { Look } from './looks'

interface Ctl { key: string; label: string; type: 'slider' | 'color' | 'select'; cssVar: string; min?: number; max?: number; step?: number; unit?: string; options?: string[] }
interface Section { title: string; controls: Ctl[] }
interface DC {
  init(c: { storageKey: string; sections: Section[]; defaults: Record<string, unknown> }): void
  configure(c: { sections: Section[]; defaults: Record<string, unknown> }): void
  getValues(): Record<string, unknown>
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
    { key: 'chromeText', label: 'Chrome text', type: 'color', cssVar: '--twlt-text' },
    { key: 'chromeAccent', label: 'Accent', type: 'color', cssVar: '--twlt-accent' },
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
    if (own.length) sections.push({ title: `${look.name} — treatment`, controls: own })
    sections.push({ title: `${look.name} — grade`, controls: grade }, camera(), ...BASE)
    return { sections, defaults }
  }
  let current = engine.look.id
  document.addEventListener('designcontroller:change', (e) => {
    const { key, value } = (e as CustomEvent<{ key: string; value: unknown }>).detail
    const v = typeof value === 'number' ? value : parseFloat(String(value))
    if (key === 'camDrift' && Number.isFinite(v)) engine.cam.orbitSpeed = v
    else if (key === 'camFov' && Number.isFinite(v)) engine.cam.fov = v
    else if (key.startsWith(current + '_') && Number.isFinite(v)) {
      const u = uniformOf.get(key)
      if (u) engine.setParam(u, v)
    }
  })
  let inited = false
  return {
    show(look: Look) {
      current = look.id
      if (!dc) return
      const cfg = sectionsFor(look)
      if (!inited) { dc.init({ storageKey: 'twlt-design-params', ...cfg }); inited = true }
      else dc.configure(cfg)
    },
  }
}
