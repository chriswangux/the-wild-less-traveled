// Design parameters: the ⌘⇧D panel (vendored _OS/lib/design-controller) + typed access for JS.
// Persisted under the existing `twlt-design-config` key. v1 stored a flat object without `schema`;
// we keep its keys (the /wood/v1/ archive still reads them) and add ours beside them.
import './vendor/design-controller.js'

declare global {
  interface Window {
    DesignController?: {
      init(cfg: unknown): void
      open(): void
      close(): void
      toggle(): void
      getValues(): Record<string, unknown>
      set(key: string, value: unknown): void
      isOpen(): boolean
    }
  }
}

export const STORAGE_KEY = 'twlt-design-config'
export const SCHEMA = 2

export const DEFAULTS = {
  // Layout
  layout: 'staggered' as 'staggered' | 'grid',
  pieceScale: 1,
  rowGap: 16, // vh between hung pieces
  // Light & atmosphere
  lamp: 1, // picture-light intensity
  grain: 0.5, // wall woodgrain amount (1 = the original contrast; quieter so the work leads)
  smoke: 1,
  embers: 1,
  vignette: 1,
  filmGrain: 0.035,
  bgResolution: 0.75,
  // Motion
  motionScale: 1, // global duration multiplier
  entranceEase: 'ember',
  revealDur: 900,
  revealStagger: 70,
  burnDur: 1700,
  burnDirection: 'rise' as 'rise' | 'sweep',
  viewerDur: 760,
  viewerEase: 'settle',
  scrollHalfLife: 90,
  parallax: 1,
  // Cursor
  trailLife: 520,
  trailOpacity: 0.55,
  cursorSmoke: 'on' as 'on' | 'off',
  // Loupe
  loupeSize: 240,
  loupeZoom: 2.4,
  // Boards (3D)
  slabs: 'on' as 'on' | 'off', // real boards in perspective (WebGL); off = the flat photographs
  tilt: 6, // deg the board turns toward the cursor on its hanger
  swing: 1, // pendulum swing on hover enter
  tiltSpring: 170,
  tiltDamping: 0.55,
  relief: 1, // burn-line depth in the lighting
  rake: 0.6, // cursor raking light
  sheen: 0.35,
  thickness: 1,
  fov: 30,
  liftDepth: 160, // px the board rises off the wall on its way into the viewer
  dprCap: 2,
  // Logo
  logo: 'burnt-summit',
  // Valley invitation
  portalMotion: 0.65,
  portalParallax: 0.8,
  portalDpr: 1.5,
}
export type Params = typeof DEFAULTS
type Key = keyof Params

const sl = (key: Key, label: string, min: number, max: number, step: number, unit = '') => ({
  key, label, type: 'slider', cssVar: `--w-${key}`, min, max, step, unit,
})
const sel = (key: Key, label: string, options: string[]) => ({
  key, label, type: 'select', cssVar: `--w-${key}`, options: options.map((o) => ({ value: o, label: o })),
})
const EASE_NAMES = ['ember', 'settle', 'glide', 'breath', 'exit', 'linear']

const SECTIONS = [
  {
    title: 'Hang',
    controls: [
      sel('layout', 'Layout', ['staggered', 'grid']),
      sl('pieceScale', 'Piece scale', 0.7, 1.2, 0.01),
      sl('rowGap', 'Row gap', 8, 40, 1, 'vh'),
    ],
  },
  {
    title: 'Light & atmosphere',
    controls: [
      sl('lamp', 'Picture light', 0, 1.6, 0.05),
      sl('grain', 'Grain', 0, 1.5, 0.05),
      sl('smoke', 'Smoke', 0, 2, 0.05),
      sl('embers', 'Embers', 0, 2, 0.05),
      sl('vignette', 'Vignette', 0, 2, 0.05),
      sl('filmGrain', 'Film grain', 0, 0.1, 0.005),
      sl('bgResolution', 'Wall resolution', 0.4, 1, 0.05),
    ],
  },
  {
    title: 'Motion',
    controls: [
      sl('motionScale', 'Duration scale', 0.25, 2.5, 0.05),
      sel('entranceEase', 'Entrance ease', EASE_NAMES),
      sl('revealDur', 'Reveal duration', 200, 2000, 10, 'ms'),
      sl('revealStagger', 'Reveal stagger', 0, 200, 5, 'ms'),
      sl('burnDur', 'Burn-in duration', 400, 4000, 50, 'ms'),
      sel('burnDirection', 'Burn direction', ['rise', 'sweep']),
      sl('viewerDur', 'Viewer transition', 200, 1600, 10, 'ms'),
      sel('viewerEase', 'Viewer ease', EASE_NAMES),
      sl('scrollHalfLife', 'Scroll smoothing', 0, 300, 5, 'ms'),
      sl('parallax', 'Parallax', 0, 2, 0.05),
    ],
  },
  {
    title: 'Pen tip',
    controls: [
      sl('trailLife', 'Scorch trail life', 0, 1500, 10, 'ms'),
      sl('trailOpacity', 'Scorch trail opacity', 0, 1, 0.05),
      sel('cursorSmoke', 'Resting smoke', ['on', 'off']),
    ],
  },
  {
    title: 'Boards (3D)',
    controls: [
      sel('slabs', 'Real boards', ['on', 'off']),
      sl('tilt', 'Hover tilt', 0, 14, 0.5, '°'),
      sl('swing', 'Hover swing', 0, 2, 0.05),
      sl('tiltSpring', 'Tilt spring', 40, 400, 5),
      sl('tiltDamping', 'Tilt damping', 0.15, 1.2, 0.01),
      sl('relief', 'Burn relief', 0, 2.5, 0.05),
      sl('rake', 'Raking light', 0, 1.5, 0.05),
      sl('sheen', 'Sheen', 0, 1, 0.01),
      sl('thickness', 'Board thickness', 0.3, 2, 0.05),
      sl('fov', 'Lens (fov)', 12, 60, 1, '°'),
      sl('liftDepth', 'Lift depth', 0, 400, 5, 'px'),
      sl('dprCap', 'Pixel ratio cap', 1, 3, 0.25),
    ],
  },
  {
    title: 'Valley portal',
    controls: [
      sl('portalMotion', 'Living motion', 0, 1.5, 0.05),
      sl('portalParallax', 'Pointer parallax', 0, 1.5, 0.05),
      sl('portalDpr', 'Pixel ratio cap', 1, 2, 0.25),
    ],
  },
  {
    title: 'Logo',
    controls: [sel('logo', 'Mark', ['burnt-summit', 'brand-iron', 'single-line', 'plaque'])],
  },
  {
    title: 'Loupe',
    controls: [
      sl('loupeSize', 'Loupe size', 140, 360, 4, 'px'),
      sl('loupeZoom', 'Loupe magnification', 1.5, 4, 0.1, '×'),
    ],
  },
]

let values: Params = { ...DEFAULTS }
const listeners = new Set<(key: Key, p: Params) => void>()

function coerce(key: Key, v: unknown): unknown {
  const d = DEFAULTS[key]
  if (typeof d === 'number') {
    const n = typeof v === 'number' ? v : parseFloat(String(v))
    return Number.isFinite(n) ? n : d
  }
  return v == null ? d : String(v)
}

/** Merge whatever is stored (v1 flat object, or ours) with the defaults, before the panel loads it. */
function migrate() {
  let saved: Record<string, unknown> = {}
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') || {}
  } catch {}
  const merged: Record<string, unknown> = { ...saved }
  for (const k of Object.keys(DEFAULTS) as Key[]) {
    // v1 shared only `layout` and `filmGrain` with the same meaning
    const carry = saved.schema === SCHEMA || k === 'layout' || k === 'filmGrain'
    merged[k] = carry && saved[k] !== undefined ? coerce(k, saved[k]) : DEFAULTS[k]
  }
  merged.schema = SCHEMA
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(merged))
  } catch {}
}

function pull() {
  const raw = window.DesignController?.getValues() ?? {}
  const next = { ...DEFAULTS } as Record<Key, unknown>
  for (const k of Object.keys(DEFAULTS) as Key[]) if (raw[k] !== undefined) next[k] = coerce(k, raw[k])
  values = next as Params
}

export function initConfig() {
  migrate()
  window.DesignController?.init({
    storageKey: STORAGE_KEY,
    sections: SECTIONS,
    defaults: { ...DEFAULTS, schema: SCHEMA },
  })
  pull()
  document.addEventListener('designcontroller:change', (e) => {
    const key = (e as CustomEvent).detail?.key as Key
    if (!(key in DEFAULTS)) return
    pull()
    listeners.forEach((fn) => fn(key, values))
  })
}

export const params = () => values
export const onParam = (fn: (key: Key, p: Params) => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
export function setParam<K extends Key>(key: K, value: Params[K]) {
  if (!(key in DEFAULTS)) throw new Error(`unknown param "${key}" — valid: ${Object.keys(DEFAULTS).join(', ')}`)
  const dc = window.DesignController
  if (dc) dc.set(key, value)
  else {
    values = { ...values, [key]: value }
    listeners.forEach((fn) => fn(key, values))
  }
}
/** Durations always pass through the global scale (and collapse under reduced motion). */
export const dur = (ms: number) => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : ms * values.motionScale)
