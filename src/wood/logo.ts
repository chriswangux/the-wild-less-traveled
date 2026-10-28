// The gallery's mark: the valley's drawn capitals (src/brand: the same skeletons, the same W that
// climbs out of the cap line as a peak) burned into basswood instead of carved. Each stroke is laid
// down the way a pyrography pen travels it — a hot tip leading, the line cooling to char behind it,
// a little scorch bleeding into the grain. Imports from src/brand only; it changes nothing there.

import { lockup, carve, extend, type CarvePen, type Lockup } from '../brand/lockup'
import { arc, outline, orient, toD, polyLength, type Pt } from '../brand/geom'
import { COPY } from './data'

const NAME = COPY.brand

export interface LogoDef {
  id: LogoId
  name: string
  /** one line for the picker and the review page */
  line: string
  /** height multiplier against the nav's base mark height (wide or stacked marks need more) */
  k: number
}
export type LogoId = 'burnt-summit' | 'brand-iron' | 'single-line' | 'plaque'

export const LOGOS: LogoDef[] = [
  { id: 'burnt-summit', name: 'Burnt Summit', k: 1, line: "The valley's Summit mark, burned rather than carved: the W is the peak, its snow line is the wood left unburned." },
  { id: 'brand-iron', name: 'Brand Iron', k: 1, line: 'A branding-iron stamp of the peak W in a burned ring, pressed at once, with the name burned beside it.' },
  { id: 'single-line', name: 'Single Line', k: 0.56, line: 'One line of burned capitals for tight spaces, the peak W kept small so the family still reads.' },
  { id: 'plaque', name: 'Plaque', k: 1.18, line: 'The stacked name inside a burned double rule, like a routed gallery plaque.' },
]
export const DEFAULT_LOGO: LogoId = 'burnt-summit'
export const isLogo = (v: unknown): v is LogoId => LOGOS.some((l) => l.id === v)

// ---------------------------------------------------------------- geometry

interface Part {
  c: Pt[]
  pen: CarvePen
  clip?: [number, number]
  /** burn order group: strokes in the same group share a line gap; 'stamp' strokes land at once */
  grp: number
  stamp?: boolean
}

const f1 = (v: number): string => (Math.round(v * 10) / 10).toString()
const pathD = (c: Pt[]): string => 'M' + c.map((p) => `${f1(p[0])} ${f1(p[1])}`).join('L')

/** a burning tip: low contrast, the tip dwelling a moment at each end, a soft bitten edge, no gouges */
const tip = (hw: number, o: Partial<CarvePen> = {}): CarvePen => ({
  hw, contrast: 0.1, flare: 0.3, wander: 0.09, cap: 0.32, slant: 0, rough: Math.min(0.7, hw * 0.06), wave: 5.5, nicks: 0, slivers: 0, miter: 9, ...o,
})

const NAME_LINES = (peak: number) => [
  { text: 'THE WILD', hw: 8.5, hh: 5.5, track: 9, cond: 0.9, wPeak: peak },
  { text: 'LESS TRAVELED', hw: 10.5, hh: 7, track: 15, cond: 0.94, fit: true, gapBefore: 17 },
]

function nameParts(L: Lockup, scale: number, dx: number, dy: number, hw0: number, hw1: number, grp0: number, peakFree = true): Part[] {
  return L.strokes.map((s) => {
    const c = s.c.map(([x, y]) => [dx + x * scale, dy + y * scale] as Pt)
    const ln = L.lines[s.line]
    const clip: [number, number] = [peakFree && s.ch === 'W' ? -Infinity : dy + (ln.y0 - 0.6) * scale, dy + (ln.y1 + 0.6) * scale]
    return { c, pen: tip((s.line === 0 ? hw0 : hw1 * s.k) * scale), clip, grp: grp0 + s.line }
  })
}

/** the snow line: the unburned band across the peak, kept as bare wood */
function snowBand(peak: Pt, scale: number): Pt[] {
  const zig: Pt[] = []
  for (let k = -1; k <= 1.0001; k += 0.25) zig.push([peak[0] + k * 20 * scale, peak[1] + (26 + (Math.round(k * 4) % 2 ? -4 : 2) + Math.abs(k) * 8) * scale])
  return orient(outline(zig, { hw: () => 1.7 * scale, cap: 0.4 }))
}

interface Geo {
  parts: Part[]
  snow: Pt[][]
  /** the frame for the viewBox */
  pad: number
}

function geoOf(id: LogoId): Geo {
  switch (id) {
    case 'burnt-summit': {
      const L = lockup(NAME_LINES(-34))
      const parts = nameParts(L, 1, 0, 0, 7.6, 9.4, 0)
      const w = L.strokes.find((s) => s.ch === 'W')!
      const peak = w.c.reduce((m, p) => (p[1] < m[1] ? p : m), w.c[0])
      return { parts, snow: [snowBand(peak, 0.8)], pad: 10 }
    }
    case 'single-line': {
      const L = lockup([{ text: 'THE WILD LESS TRAVELED', hw: 9, hh: 6, track: 13, cond: 0.9, wPeak: -22 }])
      const parts = nameParts(L, 1, 0, 0, 8, 8, 0)
      return { parts, snow: [], pad: 10 }
    }
    case 'plaque': {
      const L = lockup(NAME_LINES(-26))
      const inner = L.width
      const top = -26 - 14
      const bottom = L.lines[1].y1
      const mx = 46, my = 36
      const x0 = -mx, x1 = inner + mx, y0 = top - my, y1 = bottom + my
      const r = 26
      const rect = (ix: number, iy: number, rr: number): Pt[] => {
        const a = x0 + ix, b = x1 - ix, c = y0 + iy, d = y1 - iy
        // starts at top centre and runs clockwise, back to top centre
        const cx = (a + b) / 2
        return [
          [cx, c], [b - rr, c], ...arc(b - rr, c + rr, rr, rr, -Math.PI / 2, 0, 8).slice(1),
          [b, d - rr], ...arc(b - rr, d - rr, rr, rr, 0, Math.PI / 2, 8).slice(1),
          [a + rr, d], ...arc(a + rr, d - rr, rr, rr, Math.PI / 2, Math.PI, 8).slice(1),
          [a, c + rr], ...arc(a + rr, c + rr, rr, rr, Math.PI, Math.PI * 1.5, 8).slice(1),
          [cx + 0.01, c],
        ]
      }
      const parts: Part[] = [
        { c: rect(0, 0, r), pen: tip(5.2, { flare: 0, cap: 0 }), grp: 0 },
        { c: rect(12, 12, r - 12), pen: tip(1.9, { flare: 0, cap: 0, rough: 0.25 }), grp: 0 },
        ...nameParts(L, 1, 0, 0, 7.2, 9, 1),
      ]
      const w = L.strokes.find((s) => s.ch === 'W')!
      const peak = w.c.reduce((m, p) => (p[1] < m[1] ? p : m), w.c[0])
      return { parts, snow: [snowBand(peak, 0.75)], pad: 8 }
    }
    case 'brand-iron': {
      // the stamp: the peak W in a ring, pressed in one go
      const M = lockup([{ text: 'W', hw: 15, hh: 8, track: 0, cond: 0.92, wPeak: -34 }])
      const ms = 0.82
      const mw = M.width * ms
      const R = 96
      const cx = R, cy = R
      const mdx = cx - mw / 2
      const mdy = cy - ((-34 + 100) / 2) * ms - 6
      const mono = M.strokes.map((s): Part => ({
        c: s.c.map(([x, y]) => [mdx + x * ms, mdy + y * ms] as Pt),
        pen: tip(14 * ms, { flare: 0.12 }),
        clip: [-Infinity, mdy + (M.lines[0].y1 + 0.6) * ms],
        grp: 0, stamp: true,
      }))
      const ring: Pt[] = arc(cx, cy, R - 6, R - 6, -Math.PI / 2, Math.PI * 1.5, 64)
      const ringPart: Part = { c: ring, pen: tip(6.5, { flare: 0, cap: 0, wander: 0.05 }), grp: 0, stamp: true }
      const w = M.strokes[0]
      const peakL = w.c.reduce((m, p) => (p[1] < m[1] ? p : m), w.c[0])
      const peak: Pt = [mdx + peakL[0] * ms, mdy + peakL[1] * ms]
      // the name beside it, burned by hand after the press
      const T = lockup(NAME_LINES(18))
      const th = T.lines[1].y1
      const ts = (R * 2 * 0.6) / th
      const tdx = R * 2 + 30
      const tdy = cy - (th * ts) / 2
      return { parts: [ringPart, ...mono, ...nameParts(T, ts, tdx, tdy, 7.6, 9.4, 1, false)], snow: [snowBand(peak, ms)], pad: 8 }
    }
  }
}

// ---------------------------------------------------------------- SVG

export interface LogoBuild {
  w: number
  h: number
  svg: string
  intro(svg: SVGSVGElement, delay: number, speed: number): Animation[]
  idle(svg: SVGSVGElement): Animation[]
  /** the reveal's length at speed 1, ms */
  introMs: number
}

const cache = new Map<LogoId, { geo: Geo; carved: ReturnType<typeof carve>[]; box: { x0: number; y0: number; x1: number; y1: number } }>()

function carved(id: LogoId) {
  let c = cache.get(id)
  if (c) return c
  const geo = geoOf(id)
  const cv = geo.parts.map((p, i) => carve(p.c, p.pen, 31 + i * 3, p.clip))
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const k of cv) for (const poly of k.polys) for (const [x, y] of poly) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
  }
  c = { geo, carved: cv, box: { x0, y0, x1, y1 } }
  cache.set(id, c)
  return c
}

/** timing of the burn: the tip's speed in units/ms, with a pause between groups (lines) */
function schedule(id: LogoId): { at: number; dur: number }[] {
  const { geo } = carved(id)
  let t = 0
  let grp = geo.parts[0]?.grp ?? 0
  const raw = geo.parts.map((p) => {
    if (p.stamp) return { at: 0, dur: 520 }
    if (p.grp !== grp) {
      t += 140
      grp = p.grp
    }
    const L = polyLength(p.c)
    // short strokes still take a beat; long frames run faster, as a steady hand does
    const dur = Math.max(110, Math.min(900, L * (L > 600 ? 0.62 : 1.45)))
    const at = (id === 'brand-iron' ? 620 : 0) + t
    t += dur * 0.74 + 22
    return { at, dur }
  })
  // a mark is read at a glance: the whole burn fits a fixed budget however long the name is
  const budget = BURN_MS[id]
  const off = id === 'brand-iron' ? 620 : 0
  const total = Math.max(...raw.map((s) => s.at + s.dur)) - off
  const k = total > budget ? budget / total : 1
  return raw.map((s, i) => (geo.parts[i].stamp ? s : { at: off + (s.at - off) * k, dur: Math.max(70, s.dur * k) }))
}
const BURN_MS: Record<LogoId, number> = { 'burnt-summit': 1500, 'brand-iron': 1900, 'single-line': 1400, plaque: 2000 }

export function buildLogo(id: LogoId, uid: string): LogoBuild {
  const { geo, carved: cv, box } = carved(id)
  const pad = geo.pad
  const tx = pad - box.x0
  const ty = pad - box.y0
  const w = box.x1 - box.x0 + pad * 2
  const h = box.y1 - box.y0 + pad * 2
  const sch = schedule(id)
  const masks: string[] = []
  const ink: string[] = []
  const scorch: string[] = []
  const cool: string[] = []
  const tips: string[] = []
  cv.forEach((k, i) => {
    const part = geo.parts[i]
    const hw = part.pen.hw
    const body = `d="${toD(k.polys)}${k.holes.length ? toD(k.holes) : ''}"`
    const line = pathD(k.c)
    const sw = (k.hwMax + 3) * 2
    if (part.stamp) {
      ink.push(`<path class="wl-ink wl-stamp" ${body}/>`)
    } else {
      // a stroke reveals behind a sweep along its own centre line: laid down the way it was burned
      masks.push(`<mask id="${uid}-m${i}" maskUnits="userSpaceOnUse" x="${f1(box.x0 - 60)}" y="${f1(box.y0 - 60)}" width="${f1(w + 120)}" height="${f1(h + 120)}"><path class="wl-sweep" data-i="${i}" d="${pathD(extend(k.c, k.hwMax + 3))}" pathLength="1" stroke="#fff" stroke-width="${f1(sw)}" fill="none" stroke-linecap="butt" stroke-linejoin="round" stroke-dasharray="1 2" stroke-dashoffset="0"/></mask>`)
      ink.push(`<path class="wl-ink" data-i="${i}" ${body} mask="url(#${uid}-m${i})"/>`)
      cool.push(`<path class="wl-cool" data-i="${i}" d="${line}" pathLength="1" stroke-width="${f1(hw * 1.5)}" stroke-dasharray="1 2" stroke-dashoffset="0" opacity="0"/>`)
      tips.push(`<path class="wl-tip" data-i="${i}" d="${line}" pathLength="1" stroke-width="${f1(Math.max(5, hw * 1.7))}" stroke-dasharray="0.0001 3" opacity="0"/>`)
    }
    scorch.push(`<path d="${line}" stroke-width="${f1(hw * 3.4)}"/>`)
  })
  const snow = geo.snow.length
    ? `<mask id="${uid}-snow" maskUnits="userSpaceOnUse" x="${f1(box.x0 - 60)}" y="${f1(box.y0 - 60)}" width="${f1(w + 120)}" height="${f1(h + 120)}"><rect x="${f1(box.x0 - 60)}" y="${f1(box.y0 - 60)}" width="${f1(w + 120)}" height="${f1(h + 120)}" fill="#fff"/><path d="${toD(geo.snow)}" fill="#000"/></mask>`
    : ''
  const snowAttr = snow ? ` mask="url(#${uid}-snow)"` : ''
  const svg = `<defs>${masks.join('')}${snow}
<filter id="${uid}-scorch" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="5"/></filter>
<filter id="${uid}-bloom" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="2.6"/></filter>
<filter id="${uid}-halo" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="7"/></filter></defs>
<g transform="translate(${f1(tx)} ${f1(ty)})">
<g class="wl-scorchset"><g class="wl-scorch" fill="none" stroke="var(--logo-scorch, currentColor)" stroke-linecap="round" stroke-linejoin="round" filter="url(#${uid}-scorch)">${scorch.join('')}</g></g>
<g class="wl-inkset" fill="currentColor"${snowAttr}>${ink.join('')}</g>
<g class="wl-ember" fill="none" stroke-linecap="round" stroke-linejoin="round">
<g class="wl-coolset" stroke="var(--logo-hot, #FF6A1E)" filter="url(#${uid}-bloom)">${cool.join('')}</g>
<g class="wl-haloset"><g class="wl-halo" fill="var(--logo-hot, #FF6A1E)" filter="url(#${uid}-halo)" opacity="0"${snowAttr}>${cv.map((k) => `<path d="${toD(k.polys)}"/>`).join('')}</g></g>
<g class="wl-tipset" stroke="var(--logo-tip, #FFC46A)" filter="url(#${uid}-bloom)">${tips.join('')}</g></g></g>`
  const introMs = Math.max(...sch.map((s) => s.at + s.dur)) + 500
  const play = (el: Element | null, kf: Keyframe[], o: KeyframeAnimationOptions): Animation | null =>
    el && (el as HTMLElement).animate ? (el as HTMLElement).animate(kf, { fill: 'both', ...o }) : null

  return {
    w, h, svg, introMs,
    intro(svgEl, delay, speed) {
      const k = 1 / Math.max(0.05, speed)
      const out: (Animation | null)[] = []
      const q = (sel: string) => svgEl.querySelector(sel)
      cv.forEach((_, i) => {
        const part = geo.parts[i]
        const at = delay + sch[i].at * k
        const dur = sch[i].dur * k
        if (part.stamp) return
        const ease = 'cubic-bezier(0.42, 0, 0.58, 1)'
        out.push(play(q(`.wl-sweep[data-i="${i}"]`), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: dur, delay: at, easing: ease }))
        out.push(play(q(`.wl-cool[data-i="${i}"]`), [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: dur, delay: at, easing: ease }))
        out.push(play(q(`.wl-cool[data-i="${i}"]`), [{ opacity: 0 }, { opacity: 0.85, offset: 0.14 }, { opacity: 0.55, offset: 0.45 }, { opacity: 0 }], { duration: dur + 1000 * k, delay: at, easing: 'linear' }))
        out.push(play(q(`.wl-tip[data-i="${i}"]`), [{ strokeDashoffset: 0 }, { strokeDashoffset: -1 }], { duration: dur, delay: at, easing: ease }))
        out.push(play(q(`.wl-tip[data-i="${i}"]`), [{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], { duration: dur, delay: at, easing: 'linear' }))
      })
      const stamps = [...svgEl.querySelectorAll('.wl-stamp')]
      if (stamps.length) {
        // the iron lands: a hair proud, the wood flashes hot, then cools to char
        stamps.forEach((s) => out.push(play(s, [{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1 }], { duration: 520 * k, delay, easing: 'cubic-bezier(0.2,0.8,0.2,1)' })))
        // the flash shows in both themes; afterwards the theme's own halo level (CSS) takes back over
        out.push(play(q('.wl-haloset'), [{ opacity: 0 }, { opacity: 0.95, offset: 0.12 }, { opacity: 0.4, offset: 0.5 }, { opacity: 0 }], { duration: 1800 * k, delay, easing: 'linear', fill: 'backwards' }))
        out.push(play(q('.wl-halo'), [{ opacity: 1 }, { opacity: 1 }], { duration: 1800 * k, delay, fill: 'none' }))
      }
      out.push(play(q('.wl-scorch'), [{ opacity: 0 }, { opacity: 1 }], { duration: Math.max(400, introMs * k - 400), delay, easing: 'linear' }))
      return out.filter((a): a is Animation => !!a)
    },
    idle: (svgEl) => {
      // a faint ember breath through the char (only visible where the theme lets the ember show)
      const g = svgEl.querySelector('.wl-halo') as HTMLElement | null
      return g?.animate
        ? [g.animate([{ opacity: 0 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], { duration: 7200, iterations: Infinity, easing: 'cubic-bezier(0.45,0,0.55,1)', delay: 600 })]
        : []
    },
  }
}

// ---------------------------------------------------------------- mounting

export interface MountedLogo {
  id: LogoId
  replay(delay?: number): void
  finish(): void
  destroy(): void
}

let uidN = 0
const reduced = (): boolean => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** render the mark into `host` (its children are replaced); the host carries the name for AT */
export function mountLogo(host: HTMLElement, id: LogoId, o: { animate?: boolean; delay?: number; speed?: () => number; idle?: boolean } = {}): MountedLogo {
  const def = LOGOS.find((l) => l.id === id) ?? LOGOS[0]
  const b = buildLogo(def.id, `wl${++uidN}`)
  host.dataset.logo = def.id
  host.style.setProperty('--logo-k', String(def.k))
  host.setAttribute('aria-label', NAME)
  host.innerHTML = `<svg class="wlogo wlogo--${def.id}" viewBox="0 0 ${f1(b.w)} ${f1(b.h)}" aria-hidden="true" focusable="false" preserveAspectRatio="xMinYMid meet">${b.svg}</svg>`
  const svg = host.querySelector('svg') as SVGSVGElement
  let anims: Animation[] = []
  let timer = 0
  const stop = () => {
    clearTimeout(timer)
    anims.forEach((a) => a.cancel())
    anims = []
  }
  const idle = () => {
    if (o.idle === false || reduced()) return
    anims.push(...b.idle(svg))
  }
  const run = (delay: number) => {
    stop()
    if (reduced()) return idle()
    const sp = o.speed?.() ?? 1
    anims = b.intro(svg, delay, sp)
    timer = window.setTimeout(idle, delay + b.introMs / Math.max(0.05, sp))
  }
  const m: MountedLogo = {
    id: def.id,
    replay: (delay = 0) => run(delay),
    finish: () => {
      stop()
      idle()
    },
    destroy: () => {
      stop()
      host.textContent = ''
    },
  }
  if (o.animate) run(o.delay ?? 0)
  else m.finish()
  return m
}

/** the favicon / monogram: the peak W in its burned ring, basswood and umber; char and ember in dark */
export function woodMonogram(size = 64): string {
  const { geo, carved: cv } = carved('brand-iron')
  const n = geo.parts.findIndex((p) => !p.stamp)
  const polys = cv.slice(0, n).flatMap((k) => k.polys)
  const holes = cv.slice(0, n).flatMap((k) => k.holes)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity
  for (const p of polys) for (const [x, y] of p) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
  }
  const side = Math.max(x1 - x0, y1 - y0) * 1.04
  const tx = (side - (x1 - x0)) / 2 - x0
  const ty = (side - (y1 - y0)) / 2 - y0
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${f1(side)} ${f1(side)}" width="${size}" height="${size}"><style>.b{fill:#EADBC2}.i{fill:#4A2812}@media (prefers-color-scheme:dark){.b{fill:#1B1511}.i{fill:#F0A85A}}</style><defs><mask id="s" maskUnits="userSpaceOnUse" x="-50" y="-50" width="${f1(side + 100)}" height="${f1(side + 100)}"><rect x="-50" y="-50" width="${f1(side + 100)}" height="${f1(side + 100)}" fill="#fff"/><path d="${toD(geo.snow)}" fill="#000"/></mask></defs><circle class="b" cx="${f1(side / 2)}" cy="${f1(side / 2)}" r="${f1(side / 2)}"/><g transform="translate(${f1(tx)} ${f1(ty)})"><path class="i" d="${toD(polys)}${toD(holes)}" mask="url(#s)"/></g></svg>`
}
