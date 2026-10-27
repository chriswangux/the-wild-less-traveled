/**
 * Quality tiers. A tier is everything that can change without re-baking the land: internal
 * resolution, shadow map size, how far real trees reach before impostors take over, the mirror,
 * bloom depth and the shadow filter. `auto` starts from the device class and only ever steps
 * down after sustained over-budget frames — it never steps back up, so it cannot oscillate.
 */
export type TierKey = 'low' | 'medium' | 'high' | 'ultra'

export interface Tier {
  key: TierKey
  label: string
  /** internal render megapixels (the world + composite); stylise and grain run at full canvas res */
  megapixels: number
  shadow: number
  treeNear: number
  grassGrid: number
  propRadius: number
  lod: number
  /** lake reflection resolution relative to the internal target (0 = sky-only reflection) */
  mirror: number
  /** lake quality (water/Water.ts): 0 plane + filtered normals, 1–3 marched surface, caustics, reflection taps */
  water: 0 | 1 | 2 | 3
  bloomLevels: number
  cloudOctaves: number
}

export const TIERS: Record<TierKey, Tier> = {
  low: { key: 'low', label: 'Low', megapixels: 0.45, shadow: 1024, treeNear: 45, grassGrid: 160, propRadius: 90, lod: 0.7, mirror: 0, water: 0, bloomLevels: 4, cloudOctaves: 3 },
  medium: { key: 'medium', label: 'Medium', megapixels: 0.8, shadow: 1536, treeNear: 70, grassGrid: 256, propRadius: 140, lod: 0.85, mirror: 0.35, water: 1, bloomLevels: 5, cloudOctaves: 4 },
  high: { key: 'high', label: 'High', megapixels: 1.3, shadow: 2048, treeNear: 95, grassGrid: 320, propRadius: 180, lod: 1, mirror: 0.5, water: 2, bloomLevels: 6, cloudOctaves: 5 },
  ultra: { key: 'ultra', label: 'Ultra', megapixels: 2.4, shadow: 3072, treeNear: 130, grassGrid: 384, propRadius: 240, lod: 1.25, mirror: 0.6, water: 3, bloomLevels: 6, cloudOctaves: 6 },
}
export const TIER_ORDER: TierKey[] = ['low', 'medium', 'high', 'ultra']

/** the old Controls' preset list, plus Auto */
export const QUALITY_PRESETS: Record<string, { label: string }> = {
  auto: { label: 'Auto' },
  low: { label: 'Low' },
  medium: { label: 'Med' },
  high: { label: 'High' },
  ultra: { label: 'Ultra' },
}

export const isMobile = (): boolean =>
  matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 900

export function startTier(): TierKey {
  if (isMobile()) return 'low'
  const q = new URLSearchParams(location.search).get('quality')
  if (q && q in TIERS) return q as TierKey
  return 'high'
}

/** bake detail is per device class only; tiers never re-bake */
export function bakeSpec(): { res: number; eRes: number; droplets: number; treeSpacing: number } {
  return isMobile()
    ? { res: 512, eRes: 256, droplets: 60000, treeSpacing: 9 }
    : { res: 1024, eRes: 512, droplets: 140000, treeSpacing: 6.5 }
}

/**
 * Frame-time governor. Collects GPU-bound frame intervals in 2 s windows (after a warm-up);
 * two consecutive windows over budget step resolution down 15 % (to a floor), then the tier.
 * It never steps up, so the decision is monotone and cannot oscillate.
 */
export class Governor {
  private samples: number[] = []
  private windowStart = 0
  private strikes = 0
  private warm = 0
  scale = 1
  enabled = true
  lastMs = 0
  lastP50 = 0

  constructor(private budgetMs = 1000 / 58, private readonly floor = 0.7) {}

  reset(): void { this.samples = []; this.strikes = 0; this.warm = 0; this.windowStart = 0 }

  /** returns 'scale' | 'tier' when a step down is due, else null */
  sample(now: number, dtMs: number): 'scale' | 'tier' | null {
    this.lastMs = dtMs
    if (!this.enabled) return null
    if (this.warm < 90) { this.warm++; this.windowStart = now; return null }
    if (dtMs > 250) return null // tab switch, breakpoint, bake
    this.samples.push(dtMs)
    if (now - this.windowStart < 2000) return null
    const s = this.samples.sort((a, b) => a - b)
    const p50 = s[Math.floor(s.length * 0.5)]
    this.lastP50 = p50
    this.samples = []
    this.windowStart = now
    if (p50 > this.budgetMs * 1.18) this.strikes++
    else this.strikes = 0
    if (this.strikes < 2) return null
    this.strikes = 0
    this.warm = 30
    if (this.scale > this.floor + 1e-3) { this.scale = Math.max(this.floor, this.scale * 0.85); return 'scale' }
    this.scale = 1
    return 'tier'
  }
}
