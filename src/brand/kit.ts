// Shared kit for the marks: the build contract, SVG helpers and the WAAPI motion vocabulary.

import { polyLength, toD, type Pt } from './geom'
import { extend } from './lockup'

export interface MarkBuild {
  /** viewBox width and height (the SVG's own box — what the corner and calmTitle measure) */
  w: number
  h: number
  /** inner SVG markup; ids are prefixed with the uid passed to build() */
  svg: string
  /** the load reveal; every animation fills backwards so the first frame is already "before" */
  intro(svg: SVGSVGElement, delay: number): Animation[]
  /** quiet life after the intro (infinite, low amplitude) */
  idle?(svg: SVGSVGElement): Animation[]
  /** when the intro is done, ms after its delay */
  introMs: number
}

export interface MarkDef {
  id: string
  name: string
  /** one line for the review page and the picker */
  line: string
  motion: string
  /** monogram (favicon-sized) available */
  build(uid: string): MarkBuild
}

export const f1 = (v: number): string => (Math.round(v * 10) / 10).toString()

export const pathD = (c: Pt[]): string => 'M' + c.map((p) => `${f1(p[0])} ${f1(p[1])}`).join('L')

export const ease = {
  out: 'cubic-bezier(0.22, 0.8, 0.2, 1)',
  inOut: 'cubic-bezier(0.55, 0, 0.25, 1)',
  cut: 'cubic-bezier(0.45, 0.05, 0.25, 1)',
  settle: 'cubic-bezier(0.2, 0.9, 0.25, 1.06)',
}

/** a mask whose white stroke sweeps along the centre line: reveals a filled stroke the way it was cut */
export function sweepMask(id: string, c: Pt[], width: number, pad: number): string {
  const e = extend(c, pad)
  return `<mask id="${id}" maskUnits="userSpaceOnUse" x="-50" y="-80" width="2000" height="600"><path class="wm-sweep" d="${pathD(e)}" pathLength="1" stroke="#fff" stroke-width="${f1(width)}" fill="none" stroke-linecap="butt" stroke-linejoin="round" stroke-dasharray="1 2" stroke-dashoffset="0"/></mask>`
}

export function filled(polys: Pt[][], attrs = ''): string {
  return `<path d="${toD(polys)}" ${attrs}/>`
}

export function play(el: Element | null, kf: Keyframe[], o: KeyframeAnimationOptions): Animation | null {
  if (!el || !(el as HTMLElement).animate) return null
  return (el as HTMLElement).animate(kf, { fill: 'both', ...o })
}

export function all(svg: SVGSVGElement, sel: string): Element[] {
  return [...svg.querySelectorAll(sel)]
}

export const lengthOf = polyLength

/** stroke timing for a drawn-in-order intro: each stroke's start and duration, by length */
export function schedule(lengths: number[], o: { speed: number; overlap: number; min: number; lineGap?: number[]; lines?: number[] }): { at: number; dur: number }[] {
  let t = 0
  return lengths.map((L, i) => {
    if (o.lines && i > 0 && o.lines[i] !== o.lines[i - 1]) t += o.lineGap?.[o.lines[i]] ?? 0
    const dur = Math.max(o.min, (L / o.speed) * 1000)
    const at = t
    t += dur * (1 - o.overlap)
    return { at, dur }
  })
}

export const nonNull = (a: (Animation | null)[]): Animation[] => a.filter((x): x is Animation => !!x)
