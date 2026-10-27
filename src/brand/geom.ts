// Geometry for the drawn wordmarks: centre-line skeletons become filled outlines here.
// No fonts anywhere — every letter is a stroke list in ./glyphs.ts, offset and roughened by these
// helpers, then written out as SVG path data. Pure functions, deterministic for a given seed.

export type Pt = [number, number]

/** integer hash → [0, 1) */
export function hash(n: number): number {
  let x = Math.imul((n | 0) ^ 0x9e3779b9, 0x85ebca6b)
  x ^= x >>> 13
  x = Math.imul(x, 0xc2b2ae35)
  x ^= x >>> 16
  return (x >>> 0) / 4294967296
}

/** smooth 1D value noise in [-1, 1] */
export function noise1(x: number, seed = 0): number {
  const i = Math.floor(x)
  const f = x - i
  const u = f * f * (3 - 2 * f)
  const a = hash(i * 7919 + seed * 104729) * 2 - 1
  const b = hash((i + 1) * 7919 + seed * 104729) * 2 - 1
  return a + (b - a) * u
}

/** two-octave fbm in [-1, 1] */
export function fbm(x: number, seed = 0): number {
  return noise1(x, seed) * 0.68 + noise1(x * 2.7 + 11.3, seed + 3) * 0.32
}

/** seeded PRNG */
export function rng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t
export const clamp = (v: number, a = 0, b = 1): number => Math.min(b, Math.max(a, v))
export const smooth = (a: number, b: number, v: number): number => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]]
const len = (a: Pt): number => Math.hypot(a[0], a[1])
const norm = (a: Pt): Pt => {
  const l = len(a) || 1
  return [a[0] / l, a[1] / l]
}

export function polyLength(p: Pt[]): number {
  let s = 0
  for (let i = 1; i < p.length; i++) s += len(sub(p[i], p[i - 1]))
  return s
}

/** elliptical arc from a0 to a1 (radians, y down), n segments, inclusive */
export function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, n = 18): Pt[] {
  const out: Pt[] = []
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n
    out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry])
  }
  return out
}

/** sampled cubic Bézier chain: [p0, c1, c2, p1, c1, c2, p2, …] */
export function bez(pts: Pt[], perSeg = 12): Pt[] {
  const out: Pt[] = [pts[0]]
  for (let i = 0; i + 3 < pts.length; i += 3) {
    const [p0, c1, c2, p1] = [pts[i], pts[i + 1], pts[i + 2], pts[i + 3]]
    for (let k = 1; k <= perSeg; k++) {
      const t = k / perSeg
      const m = 1 - t
      out.push([
        m * m * m * p0[0] + 3 * m * m * t * c1[0] + 3 * m * t * t * c2[0] + t * t * t * p1[0],
        m * m * m * p0[1] + 3 * m * m * t * c1[1] + 3 * m * t * t * c2[1] + t * t * t * p1[1],
      ])
    }
  }
  return out
}

/** split long segments so no step exceeds `step`; corner vertices are kept exactly */
export function resample(p: Pt[], step: number): Pt[] {
  const out: Pt[] = [p[0]]
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1]
    const b = p[i]
    const n = Math.max(1, Math.ceil(len(sub(b, a)) / step))
    for (let k = 1; k <= n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n])
  }
  return out
}

export interface PenOpts {
  /** half width at arc-length s along a stroke of length L, travelling in unit direction d */
  hw(s: number, L: number, d: Pt): number
  /** extend each end along its tangent (square cap), as a multiple of the local half width */
  cap?: number
  /** cut ends obliquely: tangent shift of the two end corners, as a multiple of half width */
  slant?: number
  miterLimit?: number
  /** per-end overrides (a stroke split at a sharp corner has plain butt ends at the joint) */
  capStart?: number
  capEnd?: number
  slantStart?: number
  slantEnd?: number
}

/**
 * Variable-width outline of an open polyline as one closed polygon (left side out, right side
 * back). Corners are mitred up to `miterLimit`, then bevelled on the outer side.
 */
export function outline(raw: Pt[], o: PenOpts): Pt[] {
  const cap = o.cap ?? 1
  const slant = o.slant ?? 0
  const miterLimit = o.miterLimit ?? 2.2
  // square caps: extend the stroke itself, so the extension is roughened and flared like the rest
  const p = raw.slice()
  const d0 = norm(sub(p[1], p[0]))
  const dn = norm(sub(p[p.length - 1], p[p.length - 2]))
  const L0 = polyLength(p)
  const h0 = o.hw(0, L0, d0) * (o.capStart ?? cap)
  const hn = o.hw(L0, L0, dn) * (o.capEnd ?? cap)
  p[0] = [p[0][0] - d0[0] * h0, p[0][1] - d0[1] * h0]
  p[p.length - 1] = [p[p.length - 1][0] + dn[0] * hn, p[p.length - 1][1] + dn[1] * hn]
  const L = polyLength(p)
  const left: Pt[] = []
  const right: Pt[] = []
  let s = 0
  for (let i = 0; i < p.length; i++) {
    if (i > 0) s += len(sub(p[i], p[i - 1]))
    const dIn = i > 0 ? norm(sub(p[i], p[i - 1])) : null
    const dOut = i < p.length - 1 ? norm(sub(p[i + 1], p[i])) : null
    const d = norm(dIn && dOut ? [dIn[0] + dOut[0], dIn[1] + dOut[1]] : (dIn ?? dOut)!)
    const h = o.hw(s, L, d)
    if (dIn && dOut) {
      const nIn: Pt = [-dIn[1], dIn[0]]
      const nOut: Pt = [-dOut[1], dOut[0]]
      const m = norm([nIn[0] + nOut[0], nIn[1] + nOut[1]])
      const cosHalf = Math.max(0.05, m[0] * nIn[0] + m[1] * nIn[1])
      const ml = h / cosHalf
      const cross = dIn[0] * dOut[1] - dIn[1] * dOut[0]
      const mL: Pt = [p[i][0] + m[0] * ml, p[i][1] + m[1] * ml]
      const mR: Pt = [p[i][0] - m[0] * ml, p[i][1] - m[1] * ml]
      if (ml / h <= miterLimit) {
        left.push(mL)
        right.push(mR)
      } else if (cross < 0) {
        // turning so the left side is outside: bevel the left, keep the inner mitre on the right
        left.push([p[i][0] + nIn[0] * h, p[i][1] + nIn[1] * h], [p[i][0] + nOut[0] * h, p[i][1] + nOut[1] * h])
        right.push(mR)
      } else {
        left.push(mL)
        right.push([p[i][0] - nIn[0] * h, p[i][1] - nIn[1] * h], [p[i][0] - nOut[0] * h, p[i][1] - nOut[1] * h])
      }
    } else {
      const n: Pt = [-d[1], d[0]]
      // an oblique knife cut: one corner forward, one back
      const k = (i === 0 ? (o.slantStart ?? slant) : -(o.slantEnd ?? slant)) * h
      left.push([p[i][0] + n[0] * h + d[0] * k, p[i][1] + n[1] * h + d[1] * k])
      right.push([p[i][0] - n[0] * h - d[0] * k, p[i][1] - n[1] * h - d[1] * k])
    }
  }
  return [...left, ...right.reverse()]
}

/** signed area (positive = clockwise in y-down screen space) */
export function area(poly: Pt[]): number {
  let a = 0
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) a += (poly[j][0] - poly[i][0]) * (poly[j][1] + poly[i][1])
  return a / 2
}

/** every polygon one way round, so overlapping strokes union under the nonzero fill rule */
export function orient(poly: Pt[]): Pt[] {
  return area(poly) < 0 ? poly.slice().reverse() : poly
}

/**
 * Roughen a closed polygon: resample its edge and push each vertex along the edge normal by fbm.
 * `amp` in units, `wave` the bump length in units. Gives the bitten edge of a cut block.
 */
export function roughen(poly: Pt[], amp: number, wave: number, seed: number, step = 1.6): Pt[] {
  const pts = resample([...poly, poly[0]], step)
  pts.pop()
  const out: Pt[] = []
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const a = pts[(i - 1 + pts.length) % pts.length]
    const b = pts[(i + 1) % pts.length]
    if (i > 0) s += len(sub(pts[i], pts[i - 1]))
    const t = norm(sub(b, a))
    const n: Pt = [t[1], -t[0]]
    const k = fbm(s / wave, seed) * amp
    out.push([pts[i][0] + n[0] * k, pts[i][1] + n[1] * k])
  }
  return out
}

const fmt = (prec: number) => (v: number): string => (Math.round(v * 10 ** prec) / 10 ** prec).toString()

export function toD(polys: Pt[][], closed = true, prec = 1): string {
  const f = fmt(prec)
  return polys.map((p) => 'M' + p.map((q) => `${f(q[0])} ${f(q[1])}`).join('L') + (closed ? 'Z' : '')).join('')
}

/** a smooth open path through points (Catmull-Rom → cubic) for monoline strokes */
export function smoothD(p: Pt[], prec = 1): string {
  const f = fmt(prec)
  if (p.length < 3) return 'M' + p.map((q) => `${f(q[0])} ${f(q[1])}`).join('L')
  let d = `M${f(p[0][0])} ${f(p[0][1])}`
  for (let i = 0; i < p.length - 1; i++) {
    const p0 = p[Math.max(0, i - 1)]
    const p1 = p[i]
    const p2 = p[i + 1]
    const p3 = p[Math.min(p.length - 1, i + 2)]
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6]
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6]
    d += `C${f(c1[0])} ${f(c1[1])} ${f(c2[0])} ${f(c2[1])} ${f(p2[0])} ${f(p2[1])}`
  }
  return d
}

export function bounds(polys: Pt[][]): { x0: number; y0: number; x1: number; y1: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of polys) for (const [x, y] of p) {
    if (x < x0) x0 = x
    if (y < y0) y0 = y
    if (x > x1) x1 = x
    if (y > y1) y1 = y
  }
  return { x0, y0, x1, y1 }
}

export const dirOf = (a: Pt, b: Pt): Pt => norm(sub(b, a))
export const dist = (a: Pt, b: Pt): number => len(sub(b, a))

/** clip a closed polygon to the band y0 <= y <= y1 (Sutherland–Hodgman, two half-planes) */
export function clipY(poly: Pt[], y0: number, y1: number): Pt[] {
  const half = (pts: Pt[], inside: (p: Pt) => boolean, y: number): Pt[] => {
    const out: Pt[] = []
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]
      const b = pts[(i + 1) % pts.length]
      const ia = inside(a)
      const ib = inside(b)
      if (ia) out.push(a)
      if (ia !== ib) {
        const t = (y - a[1]) / (b[1] - a[1])
        out.push([a[0] + (b[0] - a[0]) * t, y])
      }
    }
    return out
  }
  let r = poly
  if (Number.isFinite(y0)) r = half(r, (p) => p[1] >= y0, y0)
  if (Number.isFinite(y1) && r.length) r = half(r, (p) => p[1] <= y1, y1)
  return r
}
