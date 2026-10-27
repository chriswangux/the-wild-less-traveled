// Setting drawn capitals into lines and lines into a lockup, plus the filled-pen machinery
// (outline → roughen → gouges) shared by the carved directions.

import { glyph, KERN, type GlyphOpts } from './glyphs'
import { outline, orient, roughen, resample, polyLength, fbm, rng, dirOf, clipY, type Pt } from './geom'

export interface LineSpec extends GlyphOpts {
  text: string
  /** stem half width in this line's local units (cap 100) — spaces the letters */
  hw: number
  /** horizontal-stroke half width in local units — insets bars inside the cap box */
  hh: number
  track: number
}

export interface Stroke {
  /** centre line in final (lockup) coordinates */
  c: Pt[]
  line: number
  /** glyph index within its line, stroke index within its glyph, running order in the lockup */
  gi: number
  si: number
  n: number
  ch: string
  /** this line's scale: final units per local unit */
  k: number
}

export interface GlyphBox { ch: string; line: number; gi: number; x0: number; x1: number; y0: number; y1: number }

export interface Lockup {
  strokes: Stroke[]
  glyphs: GlyphBox[]
  width: number
  lines: { y0: number; y1: number; k: number; x0: number; x1: number }[]
}

function setLine(L: LineSpec): { glyphs: { ch: string; x: number; strokes: Pt[][]; w: number }[]; width: number } {
  const out: { ch: string; x: number; strokes: Pt[][]; w: number }[] = []
  let x = 0
  const chars = [...L.text]
  chars.forEach((ch, i) => {
    const g = glyph(ch, L)
    const ink = ch === ' ' ? 0 : L.hw
    const map = (p: Pt): Pt => [x + ink + p[0], L.hh + (p[1] * (100 - 2 * L.hh)) / 100]
    out.push({ ch, x, w: g.w + 2 * ink, strokes: g.strokes.map((s) => s.map(map)) })
    x += g.w + 2 * ink
    if (i < chars.length - 1) x += L.track + (KERN[ch + chars[i + 1]] ?? 0)
  })
  return { glyphs: out, width: x }
}

/**
 * Lines stacked top to bottom. The first line sets the measure; any line with `fit` is scaled to
 * it (a justified stack), otherwise it keeps `scale` and is aligned by `align`.
 */
export function lockup(
  lines: (LineSpec & { fit?: boolean; scale?: number; align?: 'left' | 'center' | 'right'; gapBefore?: number })[],
): Lockup {
  const set = lines.map(setLine)
  const measure = set[0].width
  const strokes: Stroke[] = []
  const glyphs: GlyphBox[] = []
  const meta: Lockup['lines'] = []
  let y = 0
  let n = 0
  lines.forEach((L, li) => {
    const s = set[li]
    const k = L.fit ? measure / s.width : (L.scale ?? 1)
    const w = s.width * k
    const x0 = L.fit ? 0 : L.align === 'center' ? (measure - w) / 2 : L.align === 'right' ? measure - w : 0
    y += li === 0 ? 0 : (L.gapBefore ?? 18)
    const y0 = y
    s.glyphs.forEach((g, gi) => {
      if (g.ch !== ' ') glyphs.push({ ch: g.ch, line: li, gi, x0: x0 + g.x * k, x1: x0 + (g.x + g.w) * k, y0, y1: y0 + 100 * k })
      g.strokes.forEach((st, si) => {
        strokes.push({ c: st.map((p) => [x0 + p[0] * k, y0 + p[1] * k] as Pt), line: li, gi, si, n: n++, ch: g.ch, k })
      })
    })
    meta.push({ y0, y1: y0 + 100 * k, k, x0, x1: x0 + w })
    y = y0 + 100 * k
  })
  return { strokes, glyphs, width: measure, lines: meta }
}

export interface CarvePen {
  /** stem half width in final units */
  hw: number
  /** thin/thick: horizontal strokes are hw × (1 - contrast) */
  contrast: number
  /** terminal flare (0 = none) */
  flare: number
  /** stroke-width wander along the stroke */
  wander: number
  cap: number
  slant: number
  /** edge bite: amplitude and wavelength in final units */
  rough: number
  wave: number
  /** gouge nicks along the edges, per 100 units of stroke */
  nicks: number
  /** long white gouge slivers inside heavy stems (0–1 chance per stem) */
  slivers: number
  /** mitre limit at corners (high = sharp peaks) */
  miter?: number
}

export interface Carved { polys: Pt[][]; holes: Pt[][]; hwMax: number; c: Pt[]; L: number }

/** a stroke cut with a carving pen: one outline, plus nicks and slivers as reverse-wound holes */
export function carve(c0: Pt[], pen: CarvePen, seed: number, clip?: [number, number]): Carved {
  const c = resample(c0, 2.5)
  const R = rng(seed * 977 + 13)
  const hwAt = (s: number, L: number, d: Pt): number => {
    const dir = 1 - pen.contrast * (1 - Math.abs(d[1]))
    const fl = pen.flare * (Math.exp(-s / (pen.hw * 1.1)) + Math.exp(-(L - s) / (pen.hw * 1.1)))
    return pen.hw * dir * (1 + fl) * (1 + pen.wander * fbm(s / 22, seed))
  }
  // Split at sharp corners and outline each arm on its own: one offset outline around a tight
  // vertex folds back on itself (a swallowtail) and cancels ink under the nonzero rule. Each arm
  // plus a corner wedge, all wound the same way, union cleanly.
  const Ltot = polyLength(c0)
  const pieces: { pts: Pt[]; s0: number }[] = []
  const wedges: Pt[][] = []
  let cur: Pt[] = [c0[0]]
  let sAcc = 0
  let sStart = 0
  for (let i = 1; i < c0.length; i++) {
    sAcc += Math.hypot(c0[i][0] - c0[i - 1][0], c0[i][1] - c0[i - 1][1])
    cur.push(c0[i])
    if (i < c0.length - 1) {
      const dIn = dirOf(c0[i - 1], c0[i])
      const dOut = dirOf(c0[i], c0[i + 1])
      if (dIn[0] * dOut[0] + dIn[1] * dOut[1] < 0.8) {
        pieces.push({ pts: cur, s0: sStart })
        cur = [c0[i]]
        sStart = sAcc
        const V = c0[i]
        const h = hwAt(sAcc, Ltot, [(dIn[0] + dOut[0]) / 2, (dIn[1] + dOut[1]) / 2])
        const cross = dIn[0] * dOut[1] - dIn[1] * dOut[0]
        const sg = cross < 0 ? 1 : -1
        const nIn: Pt = [-dIn[1] * sg, dIn[0] * sg]
        const nOut: Pt = [-dOut[1] * sg, dOut[0] * sg]
        const mx = nIn[0] + nOut[0], my = nIn[1] + nOut[1]
        const ml = Math.hypot(mx, my)
        const cosHalf = Math.max(0.05, ((mx / ml) * nIn[0] + (my / ml) * nIn[1]))
        const w: Pt[] = [V, [V[0] + nIn[0] * h, V[1] + nIn[1] * h]]
        if (1 / cosHalf <= (pen.miter ?? 2.4)) w.push([V[0] + (mx / ml) * (h / cosHalf), V[1] + (my / ml) * (h / cosHalf)])
        w.push([V[0] + nOut[0] * h, V[1] + nOut[1] * h])
        wedges.push(orient(w))
      }
    }
  }
  pieces.push({ pts: cur, s0: sStart })
  let polys: Pt[][] = pieces.map((pc, k) => orient(outline(resample(pc.pts, 2.5), {
    hw: (s, _L, d) => hwAt(pc.s0 + s, Ltot, d),
    cap: pen.cap, slant: pen.slant, miterLimit: pen.miter ?? 2.4,
    capStart: k === 0 ? pen.cap : 0.15, slantStart: k === 0 ? pen.slant : 0,
    capEnd: k === pieces.length - 1 ? pen.cap : 0.15, slantEnd: k === pieces.length - 1 ? pen.slant : 0,
  })))
  polys.push(...wedges)
  // pointed vertices (V, W, A) are cut flat at the cap and base lines, as in wood type
  if (clip) polys = polys.map((p) => clipY(p, clip[0], clip[1])).filter((p) => p.length > 2).map(orient)
  if (pen.rough > 0) polys = polys.map((p, k) => (p.length > 3 ? roughen(p, pen.rough, pen.wave, seed + k * 7, Math.min(1.6, pen.wave / 3)) : p))
  const L = polyLength(c)
  const holes: Pt[][] = []
  const at = (s: number): { p: Pt; d: Pt } => {
    let acc = 0
    for (let i = 1; i < c.length; i++) {
      const seg = Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1])
      if (acc + seg >= s) {
        const t = (s - acc) / (seg || 1)
        return { p: [c[i - 1][0] + (c[i][0] - c[i - 1][0]) * t, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * t], d: dirOf(c[i - 1], c[i]) }
      }
      acc += seg
    }
    return { p: c[c.length - 1], d: dirOf(c[c.length - 2], c[c.length - 1]) }
  }
  // nicks: small triangular bites out of an edge, the mark of a gouge slipping
  const count = Math.round((L / 100) * pen.nicks + R() * 0.6)
  for (let i = 0; i < count; i++) {
    const s = L * (0.18 + 0.64 * R())
    const { p, d } = at(s)
    const h = hwAt(s, L, d)
    const side = R() < 0.5 ? 1 : -1
    const n: Pt = [-d[1] * side, d[0] * side]
    const depth = h * (0.35 + 0.3 * R())
    const half = h * (0.22 + 0.2 * R())
    const lean = (R() - 0.5) * half
    holes.push([
      [p[0] + n[0] * (h + 2) - d[0] * half, p[1] + n[1] * (h + 2) - d[1] * half],
      [p[0] + n[0] * (h - depth) + d[0] * lean, p[1] + n[1] * (h - depth) + d[1] * lean],
      [p[0] + n[0] * (h + 2) + d[0] * half, p[1] + n[1] * (h + 2) + d[1] * half],
    ])
  }
  // slivers: one long tapering cut down a heavy stem, as a woodcutter clears the block
  // (kept to the longest straight arm, so it never has to turn a corner)
  const arm = pieces.map((pc) => ({ s0: pc.s0, len: polyLength(pc.pts) })).sort((x, y) => y.len - x.len)[0]
  if (pen.slivers > 0 && arm.len > 70 && R() < pen.slivers) {
    const a = arm.s0 + arm.len * (0.12 + 0.2 * R())
    const b = arm.s0 + arm.len * (0.62 + 0.26 * R())
    const off = (R() < 0.5 ? -1 : 1) * pen.hw * (0.22 + 0.2 * R())
    const pts: Pt[] = []
    for (let s = a; s <= b; s += 2.5) {
      const { p, d } = at(s)
      pts.push([p[0] - d[1] * off, p[1] + d[0] * off])
    }
    if (pts.length > 3) {
      const thick = 0.55 + pen.hw * 0.06
      holes.push(outline(pts, { hw: (s, Lx) => 0.08 + thick * Math.sin((Math.PI * s) / Lx), cap: 0 }))
    }
  }
  const hwMax = pen.hw * (1 + pen.flare * 1.2) * (1 + pen.wander) + pen.rough
  return { polys, holes: holes.map((h) => orient(h).slice().reverse()), hwMax, c, L }
}

/** extend a centre line at both ends (for reveal masks that must cover a square cap) */
export function extend(c: Pt[], by: number): Pt[] {
  const d0 = dirOf(c[1], c[0])
  const d1 = dirOf(c[c.length - 2], c[c.length - 1])
  return [[c[0][0] + d0[0] * by, c[0][1] + d0[1] * by], ...c.slice(1, -1), [c[c.length - 1][0] + d1[0] * by, c[c.length - 1][1] + d1[1] * by]]
}
