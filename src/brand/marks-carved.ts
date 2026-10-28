// The carved directions: letters cut with a filled pen (woodcut, summit, blaze, badge).

import { roughen, orient, toD, rng, polyLength, dirOf, type Pt } from './geom'
import { lockup, carve, type CarvePen, type Lockup, type Stroke } from './lockup'
import { mist, spark } from './choreo'
import { all, ease, f1, filled, nonNull, pathD, play, sweepMask, type MarkBuild, type MarkDef } from './kit'

interface CarveOut {
  defs: string[]
  body: string[]
  flecks: string[]
  hwMax: number[]
  x0: number; y0: number; x1: number; y1: number
}

/** carve every stroke of a lockup; one masked path per stroke so each can be cut in on its own */
function carveAll(uid: string, L: Lockup, penFor: (s: Stroke) => CarvePen | null, o: { flecks?: boolean; group?: boolean; seed: number; clip?: (s: Stroke) => [number, number] | undefined }): CarveOut {
  const defs: string[] = []
  const body: string[] = []
  const flecks: string[] = []
  const hwMax: number[] = []
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  const R = rng(o.seed)
  let open = ''
  L.strokes.forEach((s, i) => {
    const pen = penFor(s)
    if (!pen) return
    const ln = L.lines[s.line]
    const box: [number, number] | undefined = o.clip ? o.clip(s) : ln ? [ln.y0 - 0.6, ln.y1 + 0.6] : undefined
    const cv = carve(s.c, pen, o.seed + i * 31, box)
    for (const [x, y] of cv.polys.flat()) {
      if (x < x0) x0 = x
      if (y < y0) y0 = y
      if (x > x1) x1 = x
      if (y > y1) y1 = y
    }
    hwMax[i] = cv.hwMax
    const key = `${s.line}-${s.gi}`
    if (o.group && key !== open) {
      if (open) body.push('</g>')
      body.push(`<g class="wm-glyph" data-line="${s.line}" data-gi="${s.gi}" data-ch="${s.ch}">`)
      open = key
    }
    defs.push(
      sweepMask(`${uid}-m${i}`, cv.c, cv.hwMax * 4.4 + 6, cv.hwMax * 1.6 + 3)
        .replace('</mask>', cv.holes.length ? `${filled(cv.holes, 'fill="#000"')}</mask>` : '</mask>'),
    )
    body.push(`<g mask="url(#${uid}-m${i})"><path class="wm-cut" data-i="${i}" data-line="${s.line}" data-len="${f1(cv.L)}" d="${toD(cv.polys)}"/></g>`)
    if (o.flecks && s.line === 0) {
      const end = cv.c[cv.c.length - 1]
      const d = dirOf(cv.c[cv.c.length - 2], end)
      const r = 1.6 + R() * 1.6
      const a = R() * Math.PI
      const tri: Pt[] = [0, 2.1, 4.2].map((t) => [end[0] + Math.cos(a + t) * r * (0.7 + R() * 0.6), end[1] + Math.sin(a + t) * r * (0.7 + R() * 0.6)])
      const fx = d[0] * (7 + R() * 6) + (R() - 0.5) * 6
      const fy = d[1] * (7 + R() * 6) - 3 - R() * 4
      flecks.push(`<path class="wm-fleck" data-i="${i}" data-fx="${f1(fx)}" data-fy="${f1(fy)}" data-rot="${Math.round((R() - 0.5) * 240)}" d="${toD([tri])}" opacity="0"/>`)
    }
  })
  if (o.group && open) body.push('</g>')
  return { defs, body, flecks, hwMax, x0, y0, x1, y1 }
}

/** viewBox around the carved ink, with room for terminals */
function frame(c: CarveOut, pad = 3): { w: number; h: number; tx: number; ty: number } {
  return { w: c.x1 - c.x0 + pad * 2, h: c.y1 - c.y0 + pad * 2, tx: pad - c.x0, ty: pad - c.y0 }
}

/** the cut-in: each stroke's mask sweeps along it in reading order, a gouge pass per stroke */
function cutIn(svg: SVGSVGElement, delay: number, o: { stagger: number[]; base: number; perUnit: number; lineGap: number }): Animation[] {
  const out: (Animation | null)[] = []
  let t = delay
  let line = -1
  const cuts = all(svg, '.wm-cut')
  cuts.forEach((el) => {
    const i = Number(el.getAttribute('data-i'))
    const ln = Number(el.getAttribute('data-line'))
    if (line >= 0 && ln !== line) t += o.lineGap
    line = ln
    const len = Number(el.getAttribute('data-len'))
    const dur = o.base + len * o.perUnit
    const sweep = svg.querySelector(`mask[id$="-m${i}"] .wm-sweep`)
    out.push(play(sweep, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: dur, delay: t, easing: ease.cut }))
    const fleck = svg.querySelector(`.wm-fleck[data-i="${i}"]`)
    if (fleck) {
      const fx = fleck.getAttribute('data-fx'), fy = fleck.getAttribute('data-fy'), rot = fleck.getAttribute('data-rot')
      out.push(play(fleck, [
        { opacity: 0, transform: 'translate(0px,0px) rotate(0deg)' },
        { opacity: 0.85, transform: 'translate(0px,0px) rotate(0deg)', offset: 0.08 },
        { opacity: 0, transform: `translate(${fx}px,${fy}px) rotate(${rot}deg)` },
      ], { duration: 620, delay: t + dur * 0.82, easing: 'cubic-bezier(0.15, 0.6, 0.3, 1)' }))
    }
    t += o.stagger[ln] ?? o.stagger[0]
  })
  return nonNull(out)
}

/** raking light: a soft band of light crossing the ink now and then, like a lamp over a carved block */
function sheenDefs(uid: string, w: number, h: number): string {
  return `<linearGradient id="${uid}-sg" gradientUnits="userSpaceOnUse" x1="-40" y1="0" x2="40" y2="${f1(h * 0.35)}">
<stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="0.5" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
<mask id="${uid}-ink" maskUnits="userSpaceOnUse" x="-20" y="-60" width="${f1(w + 40)}" height="${f1(h + 120)}"><use href="#${uid}-ink-g" color="#fff"/></mask>`
}
function sheenLayer(uid: string, h: number): string {
  return `<g class="wm-sheen" mask="url(#${uid}-ink)" opacity="0.3" style="mix-blend-mode:soft-light"><rect class="wm-sheen-bar" x="-40" y="-40" width="80" height="${f1(h + 80)}" fill="url(#${uid}-sg)" transform="translate(-200 0)"/></g>`
}
function sheenIdle(svg: SVGSVGElement, w: number): Animation[] {
  return nonNull([
    play(svg.querySelector('.wm-sheen-bar'), [
      { transform: 'translate(-60px, 0px)' },
      { transform: `translate(${f1(w + 60)}px, 0px)`, offset: 0.4 },
      { transform: `translate(${f1(w + 60)}px, 0px)` },
    ], { duration: 16000, delay: 900, iterations: Infinity, easing: 'linear', fill: 'none' }),
  ])
}

const WOOD_1: CarvePen = { hw: 12, contrast: 0.36, flare: 0.2, wander: 0.07, cap: 0.45, slant: 0.32, rough: 1.15, wave: 3.6, nicks: 1.4, slivers: 0.6 }
const WOOD_2 = (k: number): CarvePen => ({ hw: 15.5 * k, contrast: 0.3, flare: 0.16, wander: 0.05, cap: 0.45, slant: 0.3, rough: 0.8, wave: 3, nicks: 0.5, slivers: 0 })

function assemble(uid: string, c: CarveOut, extraDefs: string, under: string, over: string, opts: { sheen?: boolean } = {}): { svg: string; w: number; h: number } {
  const fr = frame(c)
  const sheen = opts.sheen ? sheenLayer(uid, fr.h) : ''
  const svg = `<defs>${c.defs.join('')}${opts.sheen ? sheenDefs(uid, fr.w, fr.h) : ''}${extraDefs}</defs>
<g transform="translate(${f1(fr.tx)} ${f1(fr.ty)})">${under}<g id="${uid}-ink-g" class="wm-ink" fill="currentColor">${c.body.join('')}</g>${sheen}<g class="wm-flecks" fill="currentColor">${c.flecks.join('')}</g>${over}</g>`
  return { svg, w: fr.w, h: fr.h }
}

export const woodcut: MarkDef = {
  id: 'woodcut',
  name: 'Woodcut',
  line: 'Heavy capitals cut from a block: wedge terminals, bitten edges, gouge nicks and slivers.',
  motion: 'Each stroke is cut in along its own direction, in reading order, and a few chips flick off. Idle: a slow raking light crosses the block.',
  build(uid) {
    const L = lockup([
      { text: 'THE WILD', hw: 12, hh: 8, track: 7, cond: 0.9 },
      { text: 'LESS TRAVELED', hw: 15.5, hh: 10, track: 13, cond: 0.94, fit: true, gapBefore: 15 },
    ])
    const c = carveAll(uid, L, (s) => (s.line === 0 ? WOOD_1 : WOOD_2(s.k)), { flecks: true, seed: 7 })
    const a = assemble(uid, c, '', '', '', { sheen: true })
    return {
      ...a,
      introMs: 2300,
      intro: (svg, delay) => cutIn(svg, delay, { stagger: [70, 44], base: 210, perUnit: 1.5, lineGap: 90 }),
      idle: (svg) => sheenIdle(svg, a.w),
    }
  },
}

export const summit: MarkDef = {
  id: 'summit',
  name: 'Summit',
  line: 'Carved capitals where the W climbs out of the cap line as a peak, with a cut snow line.',
  motion: 'The letters rise out of the haze from behind a baseline, the peak first, then outward, tipping and settling square as mist lifts off the haze line; the second line tracks in from wide-set and a spark catches the summit. Idle: alpenglow warms the peak and fades.',
  build(uid) {
    const L = lockup([
      { text: 'THE WILD', hw: 12.5, hh: 8, track: 7, cond: 0.9, wPeak: -34 },
      { text: 'LESS TRAVELED', hw: 15.5, hh: 10, track: 13, cond: 0.94, fit: true, gapBefore: 15 },
    ])
    const pen1: CarvePen = { ...WOOD_1, hw: 12.5, rough: 0.75, wave: 4.5, nicks: 0.5, slivers: 0.25 }
    const c = carveAll(uid, L, (s) => (s.line === 0 ? (s.ch === 'W' ? { ...pen1, miter: 9 } : pen1) : WOOD_2(s.k)), {
      group: true, seed: 11,
      clip: (s) => [s.ch === 'W' ? -Infinity : L.lines[s.line].y0 - 0.6, L.lines[s.line].y1 + 0.6],
    })
    // the snow line: a jagged knife cut across the W's peak
    const wS = L.strokes.find((s) => s.ch === 'W')!
    const peak = wS.c.reduce((m, p) => (p[1] < m[1] ? p : m), wS.c[0])
    const sy = peak[1] + 27
    const zig: Pt[] = []
    for (let k = -1; k <= 1.0001; k += 0.2) zig.push([peak[0] + k * 24, sy + (Math.round(k * 5) % 2 ? -5 : 2.5) + Math.abs(k) * 9])
    const snow = orient(roughen(orient(zigBand(zig, 2.3)), 0.3, 2, 5))
    const wI = L.strokes.indexOf(wS)
    c.defs[wI] = c.defs[wI].replace('</mask>', `${filled([snow], 'fill="#000"')}</mask>`)
    const fr = frame(c)
    const line0Bottom = L.lines[0].y1 + 3
    const extra = `<clipPath id="${uid}-haze"><rect x="-40" y="-120" width="${f1(fr.w + 80)}" height="${f1(line0Bottom + 120)}"/></clipPath>
<radialGradient id="${uid}-glow" gradientUnits="userSpaceOnUse" cx="${f1(peak[0])}" cy="${f1(peak[1] + 20)}" r="70"><stop offset="0" stop-color="#FFC890" stop-opacity="1"/><stop offset="1" stop-color="#FFC890" stop-opacity="0"/></radialGradient>
<mask id="${uid}-ink" maskUnits="userSpaceOnUse" x="-20" y="-80" width="${f1(fr.w + 40)}" height="${f1(fr.h + 120)}"><use href="#${uid}-ink-g" color="#fff"/></mask>`
    // line 0 sits inside the haze clip; line 1 outside it
    const body0: string[] = []
    const body1: string[] = []
    let cur = body0
    for (const part of c.body) {
      if (part.startsWith('<g class="wm-glyph" data-line="1"')) cur = body1
      cur.push(part)
    }
    const svg = `<defs>${c.defs.join('')}${extra}</defs>
<g transform="translate(${f1(fr.tx)} ${f1(fr.ty)})"><g id="${uid}-ink-g" class="wm-ink" fill="currentColor"><g clip-path="url(#${uid}-haze)">${body0.join('')}</g>${body1.join('')}</g>
<g class="wm-glow" mask="url(#${uid}-ink)" opacity="0"><rect x="${f1(peak[0] - 80)}" y="${f1(peak[1] - 40)}" width="160" height="150" fill="url(#${uid}-glow)"/></g></g>`
    const wGi = wS.gi
    return {
      svg, w: fr.w, h: fr.h,
      introMs: 2200,
      intro(svgEl, delay) {
        const out: (Animation | null)[] = []
        const puffs: { x: number; y: number; w: number; delay: number }[] = []
        for (const g of all(svgEl, '.wm-glyph[data-line="0"]')) {
          const gi = Number(g.getAttribute('data-gi'))
          const d = Math.abs(gi - wGi)
          const isW = gi === wGi
          const at = delay + (isW ? 0 : 260 + d * 85)
          // each letter tips as it climbs, overshoots the cap line a hair, and settles back square
          const tilt = isW ? 0 : (gi < wGi ? -1 : 1) * Math.min(5, 2 + d * 0.6)
          const gs = (g as SVGGraphicsElement).style
          gs.transformBox = 'fill-box'
          gs.transformOrigin = '50% 100%'
          out.push(play(g, [
            { transform: `translate(0px, ${isW ? 150 : 112}px) rotate(${f1(tilt)}deg)`, easing: 'cubic-bezier(0.2, 0.7, 0.25, 1)' },
            { transform: `translate(0px, ${isW ? -6 : -4}px) rotate(${f1(-tilt * 0.25)}deg)`, offset: 0.74, easing: 'cubic-bezier(0.45, 0, 0.35, 1)' },
            { transform: 'translate(0px, 0px) rotate(0deg)' },
          ], { duration: isW ? 1650 : 1300, delay: at, easing: 'linear' }))
          const b = (g as SVGGraphicsElement).getBBox()
          if (b.width > 0) puffs.push({ x: b.x + b.width / 2, y: line0Bottom, w: b.width, delay: at + (isW ? 140 : 60) })
        }
        out.push(...mist(svgEl, puffs, fr.h / 120))
        // the second line tracks in: wide-set letters close up, centre first, and set down on the baseline
        const line1 = all(svgEl, '.wm-glyph[data-line="1"]')
        const mid = (line1.length - 1) / 2
        line1.forEach((g, i) => {
          out.push(play(g, [{ opacity: 0, transform: `translate(${f1((i - mid) * 6)}px, 7px)` }, { opacity: 1, transform: 'translate(0px, 0px)' }], {
            duration: 1100, delay: delay + 860 + Math.abs(i - mid) * 45, easing: ease.settle,
          }))
        })
        // snow glints once the peak is up, and the summit catches a spark
        out.push(play(svgEl.querySelector('.wm-glow'), [{ opacity: 0 }, { opacity: 0.55 }, { opacity: 0 }], { duration: 1600, delay: delay + 1250, easing: ease.inOut, fill: 'none' }))
        out.push(...spark(svgEl, peak[0], peak[1] + 3, fr.h * 0.13, delay + 1380))
        return nonNull(out)
      },
      idle: (svgEl) => nonNull([
        play(svgEl.querySelector('.wm-glow'), [{ opacity: 0 }, { opacity: 0.42, offset: 0.3 }, { opacity: 0, offset: 0.62 }, { opacity: 0 }], { duration: 15000, delay: 3000, iterations: Infinity, easing: ease.inOut, fill: 'none' }),
      ]),
    }
  },
}

/** a band of even half-width along a zigzag, as one polygon */
function zigBand(z: Pt[], hw: number): Pt[] {
  const left: Pt[] = []
  const right: Pt[] = []
  z.forEach((p, i) => {
    const a = z[Math.max(0, i - 1)]
    const b = z[Math.min(z.length - 1, i + 1)]
    const d = dirOf(a, b)
    left.push([p[0] - d[1] * hw, p[1] + d[0] * hw])
    right.push([p[0] + d[1] * hw, p[1] - d[0] * hw])
  })
  return [...left, ...right.reverse()]
}

export const blaze: MarkDef = {
  id: 'blaze',
  name: 'Trail Blaze',
  line: 'Stencilled capitals with bridges, beside a double painted blaze — the mark for a turn in the trail.',
  motion: 'The two blazes are painted down the tree, then the stencil letters are sprayed in. No idle.',
  build(uid) {
    const L = lockup([
      { text: 'THE WILD', hw: 11.5, hh: 8, track: 9, cond: 0.9 },
      { text: 'LESS TRAVELED', hw: 15, hh: 10, track: 14, cond: 0.94, fit: true, gapBefore: 15 },
    ])
    const gap = 3.2
    // stencil: secondary strokes stop short of the stem they spring from
    const stencil = L.strokes.map((s) => {
      const trimStart = s.si > 0 || (s.ch === 'A' && s.si === 1)
      const trimEnd = (s.ch === 'D' || s.ch === 'R') && s.si === 1
      const hw = s.line === 0 ? 11.5 : 15 * s.k
      let c = s.c
      if (trimStart || (s.ch === 'H' && s.si === 2)) c = trim(c, hw + gap, 0)
      if (trimEnd || (s.ch === 'A' && s.si === 1) || (s.ch === 'H' && s.si === 2)) c = trim(c, 0, hw + gap)
      return { ...s, c }
    })
    const L2 = { ...L, strokes: stencil }
    const pen = (s: Stroke): CarvePen => ({ hw: s.line === 0 ? 11.5 : 15 * s.k, contrast: 0.2, flare: 0, wander: 0.02, cap: 1, slant: 0, rough: 0.35, wave: 2.2, nicks: 0, slivers: 0 })
    const c = carveAll(uid, L2, pen, { group: true, seed: 3 })
    // the blazes, left of the type
    const H = L.lines[1].y1
    const bw = 15
    const bx = -bw - 13
    const b1 = orient(roughen(rect(bx, 1, bw, H * 0.44), 0.7, 2.5, 21))
    const b2 = orient(roughen(rect(bx, H * 0.56, bw, H * 0.44 - 1), 0.7, 2.5, 22))
    c.x0 = Math.min(c.x0, bx - 2)
    const extra = `<mask id="${uid}-paint" maskUnits="userSpaceOnUse" x="${f1(bx - 10)}" y="-10" width="${f1(bw + 20)}" height="${f1(H + 20)}"><path class="wm-paint" d="M${f1(bx + bw / 2)} -6V${f1(H + 6)}" pathLength="1" stroke="#fff" stroke-width="${bw + 8}" stroke-dasharray="1 2" fill="none"/></mask>`
    const under = `<g class="wm-blaze" mask="url(#${uid}-paint)" fill="var(--wm-accent, currentColor)">${filled([b1])}${filled([b2])}</g>`
    const a = assemble(uid, c, extra, under, '')
    return {
      ...a,
      introMs: 1700,
      intro(svg, delay) {
        const out: (Animation | null)[] = [
          play(svg.querySelector('.wm-paint'), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 640, delay, easing: ease.inOut }),
          ...all(svg, '.wm-sweep').map((s) => play(s, [{ strokeDashoffset: 0 }, { strokeDashoffset: 0 }], { duration: 1, delay: 0 })),
        ]
        all(svg, '.wm-glyph').forEach((g, i) => {
          out.push(play(g, [{ opacity: 0 }, { opacity: 0.55, offset: 0.35 }, { opacity: 1 }], { duration: 420, delay: delay + 520 + i * 52, easing: 'ease-out' }))
        })
        return nonNull(out)
      },
    }
  },
}

function rect(x: number, y: number, w: number, h: number): Pt[] {
  return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]
}

function trim(c: Pt[], a: number, b: number): Pt[] {
  const L = polyLength(c)
  const out: Pt[] = []
  let acc = 0
  const at = (s: number): Pt => {
    let t0 = 0
    for (let i = 1; i < c.length; i++) {
      const seg = Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1])
      if (t0 + seg >= s) {
        const t = (s - t0) / (seg || 1)
        return [c[i - 1][0] + (c[i][0] - c[i - 1][0]) * t, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * t]
      }
      t0 += seg
    }
    return c[c.length - 1]
  }
  out.push(at(a))
  for (let i = 1; i < c.length - 1; i++) {
    acc += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1])
    if (acc > a && acc < L - b) out.push(c[i])
  }
  out.push(at(L - b))
  return out
}

export const badge: MarkDef = {
  id: 'badge',
  name: 'Park Badge',
  line: 'A stacked lockup: THE over a heavy WILD, a ridge rule, and LESS TRAVELED set wide below.',
  motion: 'Stamped in: the block lands with a settle, then the ridge rule draws out from its peak. No idle.',
  build(uid) {
    const L = lockup([
      { text: 'WILD', hw: 15, hh: 10, track: 8, cond: 0.92, wPeak: 14 },
      { text: 'LESS TRAVELED', hw: 17, hh: 11, track: 14, cond: 0.94, fit: true, gapBefore: 40 },
    ])
    const T = lockup([{ text: 'THE', hw: 18, hh: 12, track: 26, cond: 0.94 }])
    const tk = 0.27
    const tw = T.width * tk
    const shiftY = 100 * tk + 12
    const strokes: Stroke[] = [
      ...T.strokes.map((s) => ({ ...s, line: 2, k: tk, c: s.c.map((p) => [(L.width - tw) / 2 + p[0] * tk, p[1] * tk] as Pt) })),
      ...L.strokes.map((s) => ({ ...s, c: s.c.map((p) => [p[0], p[1] + shiftY] as Pt) })),
    ]
    const pen = (s: Stroke): CarvePen => {
      if (s.line === 0) return { ...WOOD_1, hw: 15, rough: 1, nicks: 1, slivers: 0.5 }
      if (s.line === 2) return { ...WOOD_2(1), hw: 18 * tk, rough: 0.5, nicks: 0 }
      return WOOD_2(s.k)
    }
    const yBox = (s: Stroke): [number, number] => (s.line === 2 ? [-0.6, 100 * tk + 0.6] : [L.lines[s.line].y0 + shiftY - 0.6, L.lines[s.line].y1 + shiftY + 0.6])
    const c = carveAll(uid, { ...L, strokes }, pen, { seed: 19, clip: yBox })
    // ridge rule between WILD and LESS TRAVELED, with a small summit at its middle
    const ry = shiftY + 100 + 22
    const mid = L.width / 2
    const rule = `M0 ${f1(ry)}H${f1(mid - 22)}L${f1(mid - 9)} ${f1(ry - 11)}L${f1(mid - 3)} ${f1(ry - 6)}L${f1(mid + 6)} ${f1(ry - 16)}L${f1(mid + 22)} ${f1(ry)}H${f1(L.width)}`
    // THE flanking rules
    const ty = 100 * tk / 2
    const flank = `M0 ${f1(ty)}H${f1((L.width - tw) / 2 - 12)}M${f1((L.width + tw) / 2 + 12)} ${f1(ty)}H${f1(L.width)}`
    const over = `<path class="wm-rule" d="${rule}" pathLength="1" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linejoin="round" stroke-dasharray="1 2"/><path class="wm-flank" d="${flank}" fill="none" stroke="currentColor" stroke-width="2.4"/>`
    c.y0 = Math.min(c.y0, 0)
    const a = assemble(uid, c, '', '', over)
    return {
      ...a,
      introMs: 1500,
      intro(svg, delay) {
        const ink = svg.querySelector('.wm-ink') as SVGGElement | null
        if (ink) ink.style.transformOrigin = 'center'
        if (ink) ink.style.transformBox = 'fill-box'
        return nonNull([
          ...all(svg, '.wm-sweep').map((s) => play(s, [{ strokeDashoffset: 0 }, { strokeDashoffset: 0 }], { duration: 1 })),
          play(ink, [{ opacity: 0, transform: 'scale(1.07)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 560, delay, easing: ease.settle }),
          play(svg.querySelector('.wm-rule'), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 760, delay: delay + 420, easing: ease.inOut }),
          play(svg.querySelector('.wm-flank'), [{ opacity: 0 }, { opacity: 1 }], { duration: 500, delay: delay + 700, easing: 'ease-out' }),
        ])
      },
    }
  },
}

export { pathD }

/** The summit's peak W on its own, as a standalone square SVG (favicon / app icon). */
export function summitMonogram(o: { ink?: string; bg?: string; size?: number } = {}): string {
  const ink = o.ink ?? '#EDD3A0'
  const bg = o.bg ?? '#1C1915'
  const L = lockup([{ text: 'W', hw: 15, hh: 8, track: 0, cond: 0.92, wPeak: -34 }])
  const c = carveAll('mono', L, () => ({ ...WOOD_1, hw: 15, rough: 0.5, wave: 5, nicks: 0, slivers: 0, miter: 9 }), {
    seed: 11, clip: () => [-Infinity, L.lines[0].y1 + 0.6],
  })
  const wS = L.strokes[0]
  const peak = wS.c.reduce((m, p) => (p[1] < m[1] ? p : m), wS.c[0])
  const zig: Pt[] = []
  for (let k = -1; k <= 1.0001; k += 0.25) zig.push([peak[0] + k * 26, peak[1] + 30 + (Math.round(k * 4) % 2 ? -6 : 3) + Math.abs(k) * 10])
  const snow = orient(zigBand(zig, 3.4))
  c.defs[0] = c.defs[0].replace('</mask>', `${filled([snow], 'fill="#000"')}</mask>`)
  const w = c.x1 - c.x0
  const h = c.y1 - c.y0
  const side = Math.max(w, h) * 1.08
  const tx = (side - w) / 2 - c.x0
  const ty = (side - h) / 2 - c.y0 + side * 0.02
  const s = o.size ?? 64
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f1(side)} ${f1(side)}" width="${s}" height="${s}"><rect width="${f1(side)}" height="${f1(side)}" rx="${f1(side * 0.2)}" fill="${bg}"/><defs>${c.defs.join('')}</defs><g transform="translate(${f1(tx)} ${f1(ty)})" fill="${ink}">${c.body.join('')}</g></svg>`
}
