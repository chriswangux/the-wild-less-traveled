/**
 * The soundscape's tunables — eager and tiny, so the ⌘⇧D panel and `__twlt.sound` can read and set
 * them before the synthesis module (Soundscape.ts) has been loaded. Persisted in `twlt-sound-levels`.
 */
export const LAYERS = ['wind', 'canopy', 'lake', 'fire', 'birds', 'insects', 'frogs', 'calls'] as const
export type LayerId = (typeof LAYERS)[number]
export type LevelKey = 'master' | LayerId | 'wildlife' | 'width'

export interface LevelDef { key: LevelKey; label: string; min: number; max: number; step: number; value: number }

export const LEVEL_DEFS: LevelDef[] = [
  { key: 'master', label: 'Master volume', min: 0, max: 1, step: 0.01, value: 0.8 },
  { key: 'wind', label: 'Wind', min: 0, max: 2, step: 0.01, value: 1 },
  { key: 'canopy', label: 'Forest canopy', min: 0, max: 2, step: 0.01, value: 1 },
  { key: 'lake', label: 'Lake & canoe', min: 0, max: 2, step: 0.01, value: 1 },
  { key: 'fire', label: 'Campfire', min: 0, max: 2, step: 0.01, value: 1 },
  { key: 'birds', label: 'Birdsong', min: 0, max: 2, step: 0.01, value: 1 },
  { key: 'insects', label: 'Crickets', min: 0, max: 2, step: 0.01, value: 1 },
  { key: 'frogs', label: 'Frogs', min: 0, max: 2, step: 0.01, value: 1 },
  { key: 'calls', label: 'Loon & owl', min: 0, max: 2, step: 0.01, value: 1 },
  { key: 'wildlife', label: 'Wildlife density', min: 0, max: 2, step: 0.01, value: 1 },
  { key: 'width', label: 'Spatial width', min: 0, max: 1.5, step: 0.01, value: 1 },
]

export type Levels = Record<LevelKey, number>
export const LEVEL_EVENT = 'twlt:sound-levels'
const KEY = 'twlt-sound-levels'

const defaults = (): Levels => Object.fromEntries(LEVEL_DEFS.map((d) => [d.key, d.value])) as Levels
const def = (k: string): LevelDef | undefined => LEVEL_DEFS.find((d) => d.key === k)

const levels: Levels = (() => {
  const l = defaults()
  try {
    const s = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    for (const [k, v] of Object.entries(s)) {
      const d = def(k)
      if (d && typeof v === 'number' && Number.isFinite(v)) l[d.key] = Math.min(d.max, Math.max(d.min, v))
    }
  } catch { /* private mode or a bad value: defaults */ }
  return l
})()

export function getLevels(): Levels { return { ...levels } }
export function level(k: LevelKey): number { return levels[k] }

export function setLevel(k: string, v: number): Levels {
  const d = def(k)
  if (!d) throw new Error(`unknown sound level "${k}" — valid: ${LEVEL_DEFS.map((x) => x.key).join(', ')}`)
  if (!Number.isFinite(v)) throw new Error(`level "${k}" needs a number (${d.min}–${d.max})`)
  const c = Math.min(d.max, Math.max(d.min, v))
  if (levels[d.key] === c) return getLevels()
  levels[d.key] = c
  persist()
  dispatchEvent(new CustomEvent(LEVEL_EVENT, { detail: { key: d.key, value: c } }))
  return getLevels()
}

export function resetLevels(): Levels {
  Object.assign(levels, defaults())
  persist()
  dispatchEvent(new CustomEvent(LEVEL_EVENT, { detail: null }))
  return getLevels()
}

function persist(): void {
  const d = defaults()
  const diff: Partial<Levels> = {}
  for (const k of Object.keys(levels) as LevelKey[]) if (levels[k] !== d[k]) diff[k] = levels[k]
  try { if (Object.keys(diff).length) localStorage.setItem(KEY, JSON.stringify(diff)); else localStorage.removeItem(KEY) } catch { /* private mode */ }
}
