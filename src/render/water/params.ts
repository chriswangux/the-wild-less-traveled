/**
 * The lake's tunable parameters — one store shared by the ⌘⇧D Water section, `__twlt.water`
 * and the looks (a look may override any of them with `Look.water`). Everything here is a
 * picture parameter, never a physical constant: the physics lives in Water.ts / the spectrum.
 */
export interface WaterParams {
  /** wind speed over the lake at 10 m, m/s (× the world's wind) — sets the whole spectrum */
  wind: number
  /** long (gravity) wave height × */
  height: number
  /** the residual long, low waves a far shore's reflection wobbles on (× a calm evening's) */
  swell: number
  /** crest sharpness (second-order Stokes) */
  chop: number
  /** capillary / short ripple strength × */
  ripple: number
  /** glassy slicks: 0 none · 0.5 a real lake · 1 a mirror everywhere */
  calm: number
  /** cat's paws: how much the gusts darken and roughen the water as they cross it */
  gust: number
  /** reflection blur × (roughness → mirror mip and vertical streaks) */
  blur: number
  /** water clarity × (divides the absorption and scattering coefficients) */
  clarity: number
  /** shoreline foam × */
  foam: number
  /** sun / moon glitter × */
  glitter: number
  /** shoreline lapping and swash × */
  lapping: number
  /** -1 follow the quality tier · 0 low · 1 medium · 2 high · 3 ultra */
  quality: number
}

export const WATER_DEFAULTS: WaterParams = {
  wind: 1.6, height: 1, swell: 0.4, chop: 1, ripple: 1, calm: 0.5, gust: 0.6, blur: 1, clarity: 1, foam: 1, glitter: 1, lapping: 1, quality: -1,
}

export interface WaterDef { key: keyof WaterParams; label: string; min: number; max: number; step: number }
export const WATER_DEFS: WaterDef[] = [
  { key: 'wind', label: 'Wind (m/s)', min: 0, max: 12, step: 0.1 },
  { key: 'height', label: 'Wave height', min: 0, max: 3, step: 0.01 },
  { key: 'swell', label: 'Swell (long waves)', min: 0, max: 3, step: 0.01 },
  { key: 'chop', label: 'Choppiness', min: 0, max: 2, step: 0.01 },
  { key: 'ripple', label: 'Ripples', min: 0, max: 2, step: 0.01 },
  { key: 'calm', label: 'Calm patches', min: 0, max: 1, step: 0.01 },
  { key: 'gust', label: "Gusts (cat's paws)", min: 0, max: 1, step: 0.01 },
  { key: 'blur', label: 'Reflection blur', min: 0, max: 2, step: 0.01 },
  { key: 'clarity', label: 'Clarity', min: 0.2, max: 3, step: 0.01 },
  { key: 'foam', label: 'Foam', min: 0, max: 2, step: 0.01 },
  { key: 'glitter', label: 'Glitter', min: 0, max: 2, step: 0.01 },
  { key: 'lapping', label: 'Shore lapping', min: 0, max: 2, step: 0.01 },
  { key: 'quality', label: 'Quality (-1 = tier)', min: -1, max: 3, step: 1 },
]

/** fired on window whenever the effective parameters change (detail: WaterParams) */
export const WATER_EVENT = 'twlt:water'

export function clampWater(k: keyof WaterParams, v: number): number {
  const d = WATER_DEFS.find((x) => x.key === k)
  if (!d || !Number.isFinite(v)) return WATER_DEFAULTS[k]
  const c = Math.min(d.max, Math.max(d.min, v))
  return d.step >= 1 ? Math.round(c) : c
}
