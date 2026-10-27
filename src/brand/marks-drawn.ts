// The drawn directions: letters made with a moving point (ember, contour, trail, drybrush).

import { fbm, rng, resample, outline, orient, smoothD, toD, dirOf, polyLength, smooth, type Pt } from './geom'
import { lockup, type Lockup } from './lockup'
import { all, ease, f1, nonNull, play, sweepMask, type MarkBuild, type MarkDef } from './kit'

function box(L: Lockup, pad: number): { w: number; h: number; tx: number; ty: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const s of L.strokes) for (const [x, y] of s.c) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
  }
  return { w: x1 - x0 + pad * 2, h: y1 - y0 + pad * 2, tx: pad - x0, ty: pad - y0 }
}

/** a hand-held point wanders a little off the ideal line */
function jitter(c: Pt[], amp: number, seed: number, step = 3): Pt[] {
  const r = resample(c, step)
  return r.map((p, i) => {
    const a = r[Math.max(0, i - 1)]
    const b = r[Math.min(r.length - 1, i + 1)]
    const d = dirOf(a, b)
    const k = fbm(i * step / 14, seed) * amp
    return [p[0] - d[1] * k, p[1] + d[0] * k] as Pt
  })
}

const pathsOf = (L: Lockup, f: (c: Pt[], i: number) => Pt[]): string[] => L.strokes.map((s, i) => smoothD(f(s.c, i)))

export const ember: MarkDef = {
  id: 'ember',
  name: 'Brand Iron',
  line: 'A burned monoline: each letter scorched into wood by a hot tip, with a soft char bleed around it.',
  motion: 'The tip burns each stroke in order, glowing at the point and cooling behind it. Idle: a faint ember breath through the char.',
  build(uid) {
    const L = lockup([
      { text: 'THE WILD', hw: 5.5, hh: 5.5, track: 15, cond: 0.86 },
      { text: 'LESS TRAVELED', hw: 6, hh: 6, track: 19, cond: 0.92, fit: true, gapBefore: 20 },
    ])
    const b = box(L, 12)
    const widths = L.strokes.map((s) => (s.line === 0 ? 10 : 11 * s.k))
    const ds = pathsOf(L, (c, i) => jitter(c, 0.9, 40 + i))
    const ink = ds.map((d, i) => `<path class="wm-burn" data-i="${i}" d="${d}" pathLength="1" stroke-width="${f1(widths[i])}" stroke-dasharray="1 2"/>`).join('')
    const scorch = ds.map((d, i) => `<path d="${d}" stroke-width="${f1(widths[i] * 2.3)}"/>`).join('')
    const glow = ds.map((d, i) => `<path class="wm-hot" data-i="${i}" d="${d}" pathLength="1" stroke-width="${f1(widths[i] * 1.3)}" stroke-dasharray="1 2" opacity="0"/>`).join('')
    const svg = `<defs><filter id="${uid}-blur" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="3.2"/></filter>
<filter id="${uid}-bloom" x="-20%" y="-40%" width="140%" height="180%"><feGaussianBlur stdDeviation="2.2"/></filter></defs>
<g transform="translate(${f1(b.tx)} ${f1(b.ty)})" fill="none" stroke-linecap="round" stroke-linejoin="round">
<g class="wm-scorch" stroke="currentColor" opacity="0.22" filter="url(#${uid}-blur)">${scorch}</g>
<g class="wm-ink" stroke="currentColor">${ink}</g>
<g class="wm-glowset" stroke="#FF8A3C" filter="url(#${uid}-bloom)" style="mix-blend-mode:screen">${glow}</g></g>`
    const lens = L.strokes.map((s) => polyLength(s.c))
    return {
      svg, w: b.w, h: b.h,
      introMs: 2600,
      intro(svgEl, delay) {
        const out: (Animation | null)[] = []
        let t = delay
        let line = 0
        L.strokes.forEach((s, i) => {
          if (s.line !== line) { t += 120; line = s.line }
          const dur = Math.max(130, lens[i] * (s.line === 0 ? 2.1 : 1.5))
          out.push(play(svgEl.querySelector(`.wm-burn[data-i="${i}"]`), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: dur, delay: t, easing: 'cubic-bezier(0.4,0,0.6,1)' }))
          const hot = svgEl.querySelector(`.wm-hot[data-i="${i}"]`)
          out.push(play(hot, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: dur, delay: t, easing: 'cubic-bezier(0.4,0,0.6,1)' }))
          out.push(play(hot, [{ opacity: 0 }, { opacity: 0.9, offset: 0.12 }, { opacity: 0.75, offset: 0.4 }, { opacity: 0 }], { duration: dur + 900, delay: t, easing: 'linear' }))
          t += dur * 0.78 + 24
        })
        out.push(play(svgEl.querySelector('.wm-scorch'), [{ opacity: 0 }, { opacity: 0.22 }], { duration: t - delay, delay, easing: 'linear' }))
        return nonNull(out)
      },
      idle: (svgEl) => nonNull(all(svgEl, '.wm-hot').map((h, i) =>
        play(h, [{ opacity: 0, strokeDashoffset: 0 }, { opacity: 0.16, strokeDashoffset: 0, offset: 0.5 }, { opacity: 0, strokeDashoffset: 0 }], {
          duration: 7000 + (i % 5) * 900, delay: 2000 + ((i * 1370) % 5000), iterations: Infinity, easing: ease.inOut, fill: 'none',
        }))),
    }
  },
}

export const contour: MarkDef = {
  id: 'contour',
  name: 'Contour',
  line: 'Each line of type is a ridge on a survey map: a solid core with two contour rings stepping out.',
  motion: 'The core is surveyed first, then each contour ring traces out around it. Idle: the outer ring breathes like heat shimmer.',
  build(uid) {
    const L = lockup([
      { text: 'THE WILD', hw: 13, hh: 10, track: 12, cond: 0.88 },
      { text: 'LESS TRAVELED', hw: 16, hh: 12, track: 18, cond: 0.94, fit: true, gapBefore: 38 },
    ])
    const b = box(L, 26)
    const lineD = L.lines.map((_, li) => L.strokes.filter((s) => s.line === li).map((s) => toD([s.c], false)).join(''))
    const core = L.lines.map((ln) => (ln.k === 1 ? 9 : 9 * ln.k * 1.35))
    const rings = [16, 32]
    const t = 2
    const defs: string[] = []
    const layers: string[] = []
    L.lines.forEach((ln, li) => {
      const s = ln.k === 1 ? 1 : ln.k * 1.25
      rings.forEach((r, ri) => {
        const W = core[li] + r * s * 2
        // a surveyed ring wanders: each contour follows its own jittered line
        const dR = L.strokes.filter((st) => st.line === li).map((st) => smoothD(jitter(st.c, 1.6 + ri * 1.8, 200 + li * 10 + ri * 3 + st.n, 4))).join('')
        const id = `${uid}-r${li}-${ri}`
        defs.push(`<mask id="${id}" maskUnits="userSpaceOnUse" x="-60" y="-60" width="${f1(b.w + 120)}" height="${f1(b.h + 120)}">
<path class="wm-ringpen" data-line="${li}" data-ring="${ri}" d="${dR}" pathLength="1" stroke="#fff" stroke-width="${f1(W)}" stroke-dasharray="1 2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
<path d="${dR}" stroke="#000" stroke-width="${f1(W - t * 2 * (ri ? 0.85 : 1))}" fill="none" stroke-linecap="round" stroke-linejoin="round"/></mask>`)
        layers.push(`<g class="wm-ring" data-ring="${ri}" mask="url(#${id})" opacity="${ri ? 0.5 : 0.78}"><rect x="-60" y="-60" width="${f1(b.w + 120)}" height="${f1(b.h + 120)}" fill="currentColor"/></g>`)
      })
    })
    const cores = L.strokes.map((s, i) => `<path class="wm-core" data-i="${i}" d="${toD([s.c], false)}" pathLength="1" stroke-dasharray="1 2" stroke-width="${f1(core[s.line])}"/>`).join('')
    const svg = `<defs>${defs.join('')}</defs><g transform="translate(${f1(b.tx)} ${f1(b.ty)})">${layers.join('')}
<g class="wm-ink" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${cores}</g></g>`
    return {
      svg, w: b.w, h: b.h,
      introMs: 2600,
      intro(svgEl, delay) {
        const out: (Animation | null)[] = []
        const n = L.strokes.length
        L.strokes.forEach((s, i) => {
          out.push(play(svgEl.querySelector(`.wm-core[data-i="${i}"]`), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], {
            duration: 420, delay: delay + (i / n) * 1100 + s.line * 80, easing: ease.inOut,
          }))
        })
        all(svgEl, '.wm-ringpen').forEach((p) => {
          const ri = Number(p.getAttribute('data-ring'))
          const li = Number(p.getAttribute('data-line'))
          out.push(play(p, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 1500, delay: delay + 600 + ri * 380 + li * 160, easing: ease.inOut }))
        })
        return nonNull(out)
      },
      idle: (svgEl) => nonNull(all(svgEl, '.wm-ring[data-ring="1"]').map((g, i) =>
        play(g, [{ opacity: 0.5 }, { opacity: 0.22 }, { opacity: 0.5 }], { duration: 9000, delay: i * 1400, iterations: Infinity, easing: ease.inOut, fill: 'none' }))),
    }
  },
}

export const trail: MarkDef = {
  id: 'trail',
  name: 'Trail Map',
  line: 'Monoline capitals with a dashed switchback trail between the lines, trailhead to summit.',
  motion: 'The letters are walked on stroke by stroke, then the trail is hiked from the trailhead to the summit marker. Idle: the you-are-here dot pulses.',
  build(uid) {
    const L = lockup([
      { text: 'THE WILD', hw: 5, hh: 5, track: 17, cond: 0.86 },
      { text: 'LESS TRAVELED', hw: 4.5, hh: 4.5, track: 21, cond: 0.92, fit: true, gapBefore: 44 },
    ])
    const W = L.width
    const yA = L.lines[0].y1 + 8
    const yB = L.lines[1].y0 - 8
    const R = rng(5)
    const pts: Pt[] = []
    const turns = 5
    for (let k = 0; k <= turns; k++) {
      const x = 14 + (k / turns) * (W - 34) + (R() - 0.5) * 8
      pts.push([x, k % 2 ? yA + 3 : yB - 3])
    }
    const route = resample(pts, 4).map((p, i) => [p[0], p[1] + fbm(i / 3, 9) * 1.4] as Pt)
    const end = pts[pts.length - 1]
    const start = pts[0]
    const b = box(L, 10)
    const lens = L.strokes.map((s) => polyLength(s.c))
    const letters = L.strokes.map((s, i) => `<path class="wm-walk" data-i="${i}" d="${smoothD(jitter(s.c, 0.55, 70 + i))}" pathLength="1" stroke-dasharray="1 2" stroke-width="${f1(s.line ? 9.5 * s.k * 1.5 : 9.5)}"/>`).join('')
    const svg = `<defs><mask id="${uid}-hike" maskUnits="userSpaceOnUse" x="-40" y="-40" width="${f1(b.w + 80)}" height="${f1(b.h + 80)}"><path class="wm-hike" d="${smoothD(route)}" pathLength="1" stroke="#fff" stroke-width="14" stroke-dasharray="1 2" fill="none" stroke-linecap="round"/></mask></defs>
<g transform="translate(${f1(b.tx)} ${f1(b.ty)})"><g class="wm-ink" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${letters}</g>
<g mask="url(#${uid}-hike)"><path d="${smoothD(route)}" fill="none" stroke="var(--wm-accent, currentColor)" stroke-width="2.6" stroke-dasharray="5 5" stroke-linecap="round"/></g>
<circle class="wm-head" cx="${f1(start[0] - 6)}" cy="${f1(start[1])}" r="4.2" fill="none" stroke="var(--wm-accent, currentColor)" stroke-width="2.4"/>
<path class="wm-top" d="M${f1(end[0] + 2)} ${f1(end[1] + 7)}l8 -13l8 13z" fill="var(--wm-accent, currentColor)"/>
<circle class="wm-here" cx="${f1(end[0] + 10)}" cy="${f1(end[1] + 2.6)}" r="9" fill="none" stroke="var(--wm-accent, currentColor)" stroke-width="1.6" opacity="0"/></g>`
    return {
      svg, w: b.w, h: b.h,
      introMs: 2900,
      intro(svgEl, delay) {
        const out: (Animation | null)[] = []
        let t = delay
        L.strokes.forEach((s, i) => {
          const dur = Math.max(120, lens[i] * 2.2 * (s.line ? 0.8 : 1))
          out.push(play(svgEl.querySelector(`.wm-walk[data-i="${i}"]`), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: dur, delay: t, easing: ease.inOut }))
          t += dur * 0.55
        })
        const tr = delay + 700
        out.push(play(svgEl.querySelector('.wm-head'), [{ opacity: 0, transform: 'scale(0.4)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 380, delay: tr, easing: ease.settle }))
        out.push(play(svgEl.querySelector('.wm-hike'), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 1800, delay: tr + 200, easing: 'cubic-bezier(0.35,0.1,0.35,1)' }))
        out.push(play(svgEl.querySelector('.wm-top'), [{ opacity: 0, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0px)' }], { duration: 420, delay: tr + 1950, easing: ease.out }))
        for (const el of all(svgEl, '.wm-head, .wm-top, .wm-here')) { (el as SVGElement).style.transformBox = 'fill-box'; (el as SVGElement).style.transformOrigin = 'center' }
        return nonNull(out)
      },
      idle: (svgEl) => nonNull([
        play(svgEl.querySelector('.wm-here'), [{ opacity: 0, transform: 'scale(0.5)' }, { opacity: 0.7, transform: 'scale(0.8)', offset: 0.15 }, { opacity: 0, transform: 'scale(1.5)', offset: 0.5 }, { opacity: 0, transform: 'scale(1.5)' }], {
          duration: 6000, delay: 1200, iterations: Infinity, easing: 'ease-out', fill: 'none',
        }),
      ]),
    }
  },
}

export const drybrush: MarkDef = {
  id: 'drybrush',
  name: 'Dry Brush',
  line: 'Capitals laid with a stiff, half-loaded brush: bristle streaks, starved edges and dry breaks.',
  motion: 'Each stroke is brushed on in the direction it was painted, fast and committed. Idle: none — paint stays put.',
  build(uid) {
    const L = lockup([
      { text: 'THE WILD', hw: 12, hh: 9, track: 7, cond: 0.9 },
      { text: 'LESS TRAVELED', hw: 15, hh: 11, track: 14, cond: 0.94, fit: true, gapBefore: 16 },
    ])
    const b = box(L, 16)
    const defs: string[] = []
    const body: string[] = []
    L.strokes.forEach((s, i) => {
      const hw = s.line === 0 ? 12 : 15 * s.k
      const c = resample(s.c, 2)
      const len = polyLength(c)
      const R = rng(300 + i * 17)
      const n = 11
      const polys: Pt[][] = []
      for (let k = 0; k < n; k++) {
        const u = (k / (n - 1)) * 2 - 1
        const edge = Math.abs(u)
        const dryAt = len * (1 - edge * edge * (0.12 + 0.4 * R()))
        const seed = i * 13 + k
        const width = (hw / n) * (1.5 + 0.5 * R())
        const off = u * hw * 0.92
        const shifted = c.map((p, j) => {
          const d = dirOf(c[Math.max(0, j - 1)], c[Math.min(c.length - 1, j + 1)])
          const o = off + fbm(j / 9, seed) * 0.7
          return [p[0] - d[1] * o, p[1] + d[0] * o] as Pt
        })
        const poly = outline(shifted, {
          hw: (sx, Lx) => {
            const press = smooth(0, 10, sx) * (1 - 0.3 * smooth(Lx * 0.7, Lx, sx))
            const dry = 1 - smooth(dryAt - 18, dryAt, sx)
            const gap = smooth(-0.3, 0.05, fbm(sx / 7, seed + 99) + 0.5 - edge * 0.45)
            return Math.max(0.05, width * press * dry * gap)
          },
          cap: 0.2, slant: 0.4,
        })
        polys.push(orient(poly))
      }
      defs.push(sweepMask(`${uid}-b${i}`, s.c, hw * 4 + 8, hw * 1.2 + 4))
      body.push(`<g mask="url(#${uid}-b${i})"><path class="wm-brush" data-i="${i}" data-len="${f1(len)}" d="${toD(polys)}"/></g>`)
    })
    const svg = `<defs>${defs.join('')}</defs><g transform="translate(${f1(b.tx)} ${f1(b.ty)})"><g class="wm-ink" fill="currentColor">${body.join('')}</g></g>`
    return {
      svg, w: b.w, h: b.h,
      introMs: 2000,
      intro(svgEl, delay) {
        const out: (Animation | null)[] = []
        let t = delay
        L.strokes.forEach((s, i) => {
          const len = polyLength(s.c)
          const dur = 140 + len * 1.1
          out.push(play(svgEl.querySelector(`mask[id$="-b${i}"] .wm-sweep`), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: dur, delay: t, easing: 'cubic-bezier(0.3,0.4,0.2,1)' }))
          t += s.line ? 38 : 64
        })
        return nonNull(out)
      },
    }
  },
}

export type { MarkBuild }
