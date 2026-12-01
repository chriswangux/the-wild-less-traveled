export const MAP_DEFS = [
  { key: 'fold', label: 'Unfold time', min: 160, max: 800, step: 20, value: 420, unit: 'ms' },
  { key: 'grain', label: 'Paper grain', min: 0, max: 0.4, step: 0.01, value: 0.16 },
  { key: 'relief', label: 'Terrain relief', min: 0, max: 1, step: 0.05, value: 0.55 },
  { key: 'contours', label: 'Contour ink', min: 0, max: 1, step: 0.05, value: 0.65 },
] as const

export type MapParams = Record<typeof MAP_DEFS[number]['key'], number>
export const MAP_DEFAULTS = Object.fromEntries(MAP_DEFS.map((d) => [d.key, d.value])) as MapParams

export function mapParams(): MapParams {
  const style = getComputedStyle(document.documentElement)
  return Object.fromEntries(MAP_DEFS.map((d) => {
    const raw = style.getPropertyValue(`--twlt-map-${d.key}`).trim()
    const value = parseFloat(raw) * ('unit' in d && /s$/.test(raw) && !/ms$/.test(raw) ? 1000 : 1)
    return [d.key, Number.isFinite(value) ? Math.min(d.max, Math.max(d.min, value)) : d.value]
  })) as MapParams
}

export function setMapParams(values: Partial<MapParams>): MapParams {
  for (const [key, value] of Object.entries(values)) {
    const def = MAP_DEFS.find((d) => d.key === key)
    if (!def || typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`Invalid map parameter "${key}"`)
  }
  const dc = (window as unknown as { DesignController?: { set(key: string, value: number): void } }).DesignController
  for (const [key, value] of Object.entries(values)) {
    const def = MAP_DEFS.find((d) => d.key === key)!
    const bounded = Math.min(def.max, Math.max(def.min, value!))
    if (dc) dc.set(`map_${key}`, bounded)
    else document.documentElement.style.setProperty(`--twlt-map-${key}`, `${bounded}${'unit' in def ? def.unit : ''}`)
  }
  dispatchEvent(new Event('twlt:map-params'))
  return mapParams()
}
