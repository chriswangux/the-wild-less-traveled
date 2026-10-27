// Centre-line skeletons for the drawn capitals. Drawn for this wordmark, not traced from a font:
// each letter is the path a carving tool or a burning tip would travel, in the order it would
// travel it. Cap height is 100 units, y runs down, x from 0 to the glyph's skeleton width.
// The pens in ./marks.ts give these strokes their weight, their terminals and their edge.

import { arc, bez, type Pt } from './geom'

export interface GlyphOpts {
  /** horizontal scale of every skeleton (1 = regular, <1 condensed) */
  cond?: number
  /** y of the W's middle apex: 18 sits inside the cap line, negative rises above it as a peak */
  wPeak?: number
  /** y of the crossbars in A and H */
  bar?: number
}

export interface Glyph {
  ch: string
  /** skeleton width (the stroke weight is added around it by the pen) */
  w: number
  /** strokes in drawing order; each runs the way the tool would cut it */
  strokes: Pt[][]
}

const BASE_W: Record<string, number> = {
  T: 60, H: 56, E: 44, W: 104, I: 0, L: 44, D: 60, S: 52, R: 54, A: 64, V: 62, ' ': 30,
}

export function glyph(ch: string, o: GlyphOpts = {}): Glyph {
  const k = o.cond ?? 1
  const w = BASE_W[ch] * k
  const bar = o.bar ?? 56
  switch (ch) {
    case 'T':
      return { ch, w, strokes: [[[0, 0], [w, 0]], [[w / 2, 0], [w / 2, 100]]] }
    case 'H':
      return { ch, w, strokes: [[[0, 0], [0, 100]], [[w, 0], [w, 100]], [[0, bar - 4], [w, bar - 4]]] }
    case 'E':
      return { ch, w, strokes: [[[w, 0], [0, 0], [0, 100], [w * 1.05, 100]], [[0, 49], [w * 0.8, 49]]] }
    case 'L':
      return { ch, w, strokes: [[[0, 0], [0, 100], [w * 1.04, 100]]] }
    case 'I':
      return { ch, w, strokes: [[[0, 0], [0, 100]]] }
    case 'D': {
      const r = w * 0.4
      const bowl: Pt[] = [[0, 0], [r, 0], ...arc(r, 50, w - r, 50, -Math.PI / 2, Math.PI / 2, 22).slice(1), [0, 100]]
      return { ch, w, strokes: [[[0, 0], [0, 100]], bowl] }
    }
    case 'R': {
      const a = w * 0.5
      const ry = 26
      const bowl: Pt[] = [[0, 0], [a, 0], ...arc(a, ry, w * 0.92 - a, ry, -Math.PI / 2, Math.PI / 2, 16).slice(1), [0, ry * 2]]
      return { ch, w, strokes: [[[0, 0], [0, 100]], bowl, [[a * 0.86, ry * 2], [w, 100]]] }
    }
    case 'S': {
      const s = w / 52
      const P = (x: number, y: number): Pt => [x * s, y]
      return {
        ch, w,
        strokes: [bez([
          P(49, 15), P(43, 3), P(34, 0), P(25, 0),
          P(10, 0), P(2, 9), P(2, 23),
          P(2, 39), P(17, 45), P(27, 49),
          P(40, 54), P(52, 61), P(52, 76),
          P(52, 92), P(40, 100), P(26, 100),
          P(14, 100), P(5, 95), P(0, 83),
        ], 10)],
      }
    }
    case 'A': {
      const yb = 64
      const x = ((100 - yb) / 100) * (w / 2)
      return { ch, w, strokes: [[[0, 100], [w / 2, 0], [w, 100]], [[x, yb], [w - x, yb]]] }
    }
    case 'V':
      return { ch, w, strokes: [[[0, 0], [w / 2, 100], [w, 0]]] }
    case 'W': {
      const p = o.wPeak ?? 18
      return { ch, w, strokes: [[[0, 0], [w * 0.235, 100], [w * 0.5, p], [w * 0.765, 100], [w, 0]]] }
    }
    case ' ':
      return { ch, w, strokes: [] }
    default:
      throw new Error(`no glyph for "${ch}"`)
  }
}

/** optical pair adjustments, in units at cap 100 (negative = tighter) */
export const KERN: Record<string, number> = {
  AV: -14, VA: -14, RA: -8, TR: -2, AT: -10, TA: -10, VE: -6, LT: -8, EW: -2, LE: 0, EL: 0, LS: 2,
}
