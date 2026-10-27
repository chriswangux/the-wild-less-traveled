export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

export function clamp(x: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, x))
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

export function remap(
  value: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number,
): number {
  const t = clamp((value - inMin) / (inMax - inMin), 0, 1)
  return outMin + (outMax - outMin) * t
}

export function inverseLerp(a: number, b: number, value: number): number {
  return clamp((value - a) / (b - a), 0, 1)
}

export function mod(x: number, y: number): number {
  return ((x % y) + y) % y
}
