export const FIRESIDE_DEFS = [
  { key: 'lift', label: 'Pick up', min: 240, max: 1800, step: 20, value: 780, unit: 'ms' },
  { key: 'return', label: 'Put back', min: 160, max: 1200, step: 20, value: 520, unit: 'ms' },
  { key: 'arc', label: 'Lift arc', min: 0, max: 120, step: 4, value: 48, unit: 'px' },
  { key: 'bank', label: 'Hand-turned bank', min: 0, max: 16, step: 1, value: 7, unit: 'deg' },
  { key: 'glow', label: 'Fireside glow', min: 0, max: 1.5, step: 0.05, value: 0.65 },
  { key: 'shade', label: 'Scene shade', min: 0, max: 0.5, step: 0.02, value: 0.18 },
  { key: 'relief', label: 'Burn relief', min: 0, max: 1.5, step: 0.05, value: 0.7 },
  { key: 'light', label: 'Raking light', min: 0, max: 2, step: 0.05, value: 1 },
] as const
export type FiresideParams = Record<typeof FIRESIDE_DEFS[number]['key'], number>
export const FIRESIDE_DEFAULTS = Object.fromEntries(FIRESIDE_DEFS.map(d => [d.key, d.value])) as FiresideParams

export function firesideParams(): FiresideParams {
  const style = getComputedStyle(document.documentElement)
  return Object.fromEntries(FIRESIDE_DEFS.map(d => {
    const raw = style.getPropertyValue(`--twlt-fireside-${d.key}`).trim()
    const value = parseFloat(raw) * ('unit' in d && /s$/.test(raw) && !/ms$/.test(raw) ? 1000 : 1)
    return [d.key, Number.isFinite(value) ? Math.min(d.max, Math.max(d.min, value)) : d.value]
  })) as FiresideParams
}

export function setFiresideParams(values: Partial<FiresideParams>): FiresideParams {
  for (const [key, value] of Object.entries(values)) {
    if (!FIRESIDE_DEFS.some(d => d.key === key) || typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Invalid fireside parameter "${key}"`)
  }
  const dc = (window as unknown as { DesignController?: { set(key: string, value: number): void } }).DesignController
  for (const [key, value] of Object.entries(values)) {
    const d = FIRESIDE_DEFS.find(d => d.key === key)!
    const bounded = Math.min(d.max, Math.max(d.min, value!))
    if (dc) dc.set(`fireside_${key}`, bounded)
    else document.documentElement.style.setProperty(`--twlt-fireside-${key}`, `${bounded}${'unit' in d ? d.unit : ''}`)
  }
  dispatchEvent(new Event('twlt:fireside-params'))
  return firesideParams()
}
