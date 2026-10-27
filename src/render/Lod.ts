/**
 * Level of detail and the generating ladder.
 *
 * A world arrives in steps. Whenever it boots or regenerates it first draws a Draft — coarse
 * terrain, an impostor-only forest, no grass, no props — and then refines Low → Medium → High to
 * the target, a rung every 300 ms, each rung under a short crossfade. The visitor sees the valley
 * build up instead of waiting on a frozen frame.
 *
 *   High · Medium · Low · Draft (Draft is the ladder's first rung, never a pick)
 *
 * The target is the visitor's pick, or under Auto it follows the adaptive tier: the governor steps
 * the tier down when frames run long, and Auto's geometry steps down with it. A pick pins the
 * geometry; the governor keeps its say over resolution and shadows.
 *
 * Geometry only — what a level changes is everything that costs triangles and fill without
 * re-baking the land: the CDLOD range scale, how far real trees reach before impostors take over,
 * the grass patch, and how far rocks, ferns and logs draw.
 */
import { TIERS, type TierKey } from './tiers'

export type LodPref = 'auto' | 'high' | 'medium' | 'low'
export type LodLevel = 'high' | 'medium' | 'low' | 'draft'
export const LOD_PREFS: LodPref[] = ['auto', 'high', 'medium', 'low']
export const LOD_LEVELS: LodLevel[] = ['high', 'medium', 'low', 'draft']
export const LOD_LABEL: Record<LodLevel, string> = { high: 'High', medium: 'Medium', low: 'Low', draft: 'Draft' }
const KEY = 'twlt-lod'
const RUNG_MS = 300

export interface LodGeom { lod: number; treeNear: number; grassGrid: number; propRadius: number }

const DRAFT: LodGeom = { lod: 0.4, treeNear: 0, grassGrid: 0, propRadius: 0 }

const fromTier = (k: TierKey): LodGeom => {
  const t = TIERS[k]
  return { lod: t.lod, treeNear: t.treeNear, grassGrid: t.grassGrid, propRadius: t.propRadius }
}

/** the label Auto shows for a tier */
export const levelOfTier = (k: TierKey): LodLevel => (k === 'ultra' || k === 'high' ? 'high' : k)

const parse = (v: string | null): LodPref | null => (v && (LOD_PREFS as string[]).includes(v) ? (v as LodPref) : null)

export function initialLodPref(params = new URLSearchParams(location.search)): LodPref {
  const q = parse(params.get('lod'))
  if (q) return q
  try { return parse(localStorage.getItem(KEY)) ?? 'auto' } catch { return 'auto' }
}

export interface LodState { pref: LodPref; level: LodLevel; target: LodLevel; generating: boolean; label: string }

/**
 * The ladder's bookkeeping. It does not touch the world: `apply(geom, crossfade)` is the engine's,
 * and it decides how a rung lands (a dissolve while running, a straight swap when nothing draws).
 */
export class LodController {
  pref: LodPref
  level: LodLevel
  generating = false
  onChange: ((s: LodState) => void) | null = null
  private run = 0
  private timer = 0
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)')

  constructor(
    private readonly tierKey: () => TierKey,
    private readonly apply: (geom: LodGeom, crossfade: boolean) => void,
    pref: LodPref = initialLodPref(),
  ) {
    this.pref = pref
    this.level = this.target()
  }

  target(): LodLevel { return this.pref === 'auto' ? levelOfTier(this.tierKey()) : this.pref }

  /** a level's geometry; High under an Ultra tier keeps Ultra's reach */
  geomOf(level: LodLevel): LodGeom {
    if (level === 'draft') return DRAFT
    const t = this.tierKey()
    if (this.pref === 'auto' && level === this.target()) return fromTier(t)
    if (level === 'high' && t === 'ultra') return fromTier('ultra')
    return fromTier(level)
  }

  state(): LodState {
    return { pref: this.pref, level: this.level, target: this.target(), generating: this.generating, label: LOD_LABEL[this.level] }
  }

  /** the geometry a fresh world should be built at: Draft when a ladder will follow */
  bootGeom(ladder: boolean): LodGeom {
    if (ladder && !this.reduced.matches) { this.level = 'draft'; return DRAFT }
    this.level = this.target()
    return this.geomOf(this.level)
  }

  /** Draft → … → target, one rung every 300 ms. A new ladder restarts it; reduced motion jumps. */
  ladder(fromDraft = true): void {
    clearTimeout(this.timer)
    const id = ++this.run
    const target = this.target()
    if (this.reduced.matches) { this.set(target, false); this.generating = false; this.emit(); return }
    this.generating = true
    const ti = LOD_LEVELS.indexOf(target)
    let rung = fromDraft ? LOD_LEVELS.length - 1 : LOD_LEVELS.indexOf(this.level)
    const step = (): void => {
      if (id !== this.run) return
      this.set(LOD_LEVELS[rung], true)
      if (rung <= ti) { this.generating = false; this.emit(); return }
      rung--
      this.timer = window.setTimeout(step, RUNG_MS)
    }
    if (fromDraft && this.level === 'draft') { rung--; this.timer = window.setTimeout(step, RUNG_MS); this.emit() } else step()
  }

  /** a visitor pick: refine (or coarsen) straight to it */
  setPref(p: LodPref): LodState {
    if (!LOD_PREFS.includes(p)) throw new Error(`unknown LOD "${p}" — valid: ${LOD_PREFS.join(', ')}`)
    this.pref = p
    try { localStorage.setItem(KEY, p) } catch { /* private mode */ }
    clearTimeout(this.timer)
    this.run++
    this.generating = false
    this.set(this.target(), true, true)
    this.emit()
    return this.state()
  }

  cycle(step = 1): LodState {
    const i = LOD_PREFS.indexOf(this.pref)
    return this.setPref(LOD_PREFS[(((i + step) % LOD_PREFS.length) + LOD_PREFS.length) % LOD_PREFS.length])
  }

  /** the tier moved (the governor, or a quality pick); Auto follows it when no ladder is running */
  tierChanged(): void {
    if (this.pref !== 'auto' || this.generating) return
    this.set(this.target(), true, true)
    this.emit()
  }

  private set(level: LodLevel, crossfade: boolean, force = false): void {
    if (level === this.level && !force) return
    this.level = level
    this.apply(this.geomOf(level), crossfade)
    this.emit()
  }

  private emit(): void { this.onChange?.(this.state()) }

  dispose(): void { clearTimeout(this.timer); this.run++ }
}
