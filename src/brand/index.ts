// The wordmark: a registry of drawn marks and one controller that mounts, animates and swaps them.
// `classic` is the old Playfair text and the fallback. Switch with ?wordmark=<id>, localStorage
// `twlt-wordmark`, or window.__twlt.setWordmark(id).

import type { MarkDef, MarkBuild } from './kit'
import { woodcut, summit, blaze, badge, summitMonogram } from './marks-carved'
import { ember, contour, trail, drybrush } from './marks-drawn'

export type { MarkDef, MarkBuild }
export { summitMonogram }

export const MARKS: MarkDef[] = [summit, woodcut, badge, contour, drybrush, trail, ember, blaze]

export type VerdictStatus = 'winner' | 'alternate' | 'killed'
/** The review's outcome (2026-10-27, two critique passes). Killed marks stay reachable via ?wordmark=. */
export const VERDICT: Record<string, { status: VerdictStatus; why: string }> = {
  summit: { status: 'winner', why: 'The only direction that is a mark, not just lettering: the W is the peak, its snowline is cut into the wood, and it reduces to a favicon. Carved wood-type bones make it rugged without costume, and the rise-from-haze reveal is the valley itself.' },
  woodcut: { status: 'alternate', why: 'Runner-up. The strongest pure lettering of the set, with gouge flecks and a raking sheen. It lacks one idea you would remember.' },
  badge: { status: 'alternate', why: 'Stacked and stamped, very outfitter. It is strong large, but at corner size THE and LESS TRAVELED shrink to about 9px caps, so it needs 1.35x the height.' },
  contour: { status: 'alternate', why: 'A topo-map sticker with surveyed rings that wander. It is distinctive, but the rings get busy small, and the core monoline is the closest to off-the-shelf.' },
  drybrush: { status: 'alternate', why: 'The most wild energy. The dry-out costs legibility at corner size: the T of TRAVELED loses its bar.' },
  trail: { status: 'killed', why: 'The dotted route is lovely, but the letters read as a generic geometric sans, which is exactly the off-the-shelf feel the brief rejects.' },
  ember: { status: 'killed', why: 'A monoline under a glow is a neon sign, not a brand. The glow is lighting, not a letterform.' },
  blaze: { status: 'killed', why: 'The stencil bridges vanish at 66px, leaving a distressed font with two orange bars.' },
}
/** taller lockups need more height to keep their small lines legible in the corner */
export const HEIGHT_SCALE: Record<string, number> = { badge: 1.35 }
export const DEFAULT_WORDMARK = 'summit'
export const CLASSIC = 'classic'
export const WORDMARK_KEY = 'twlt-wordmark'
export const NAME = 'The Wild Less Traveled'

export const wordmarkIds = (): string[] => [...MARKS.map((m) => m.id), CLASSIC]
export const markById = (id: string): MarkDef | undefined => MARKS.find((m) => m.id === id)
const valid = (id: string | null | undefined): id is string => !!id && (id === CLASSIC || !!markById(id))

/** ?wordmark= wins (and is remembered), then the stored choice, then the default */
export function resolveWordmark(): string {
  try {
    const q = new URLSearchParams(location.search).get('wordmark')
    if (valid(q)) {
      localStorage.setItem(WORDMARK_KEY, q)
      return q
    }
    const s = localStorage.getItem(WORDMARK_KEY)
    if (valid(s)) return s
  } catch { /* storage blocked: fall through */ }
  return DEFAULT_WORDMARK
}

export const reducedMotion = (): boolean =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

const BASE_CSS = `
.wm-svg{display:block;overflow:visible;height:calc(var(--wm-h,64px) * var(--wm-k,1));width:auto;color:var(--wm-ink,currentColor)}
`
let cssDone = false
function ensureCss(): void {
  if (cssDone || typeof document === 'undefined') return
  cssDone = true
  const st = document.createElement('style')
  st.dataset.twltBrand = ''
  st.textContent = BASE_CSS
  document.head.appendChild(st)
}

let uidN = 0

export interface Mounted {
  id: string
  svg: SVGSVGElement | null
  /** the reveal's length, ms (0 for classic) */
  introMs: number
  /** play the load reveal again (then the idle) */
  replay(delay?: number): void
  /** jump to the final frame, idle off */
  finish(): void
  destroy(): void
}

/**
 * Render a wordmark into `host` (its children are replaced). Marks get role=img with the name;
 * classic is plain text. `animate: false` (or reduced motion) shows the final frame.
 */
export function mountWordmark(host: HTMLElement, id: string, o: { animate?: boolean; delay?: number; idle?: boolean } = {}): Mounted {
  ensureCss()
  const def = markById(id)
  host.dataset.wordmark = def ? def.id : CLASSIC
  host.classList.toggle('brand-title--mark', !!def)
  if (!def) {
    host.removeAttribute('role')
    host.removeAttribute('aria-label')
    host.textContent = NAME
    return { id: CLASSIC, svg: null, introMs: 0, replay() {}, finish() {}, destroy() {} }
  }
  const uid = `wm${++uidN}`
  const b = def.build(uid)
  host.setAttribute('role', 'img')
  host.setAttribute('aria-label', NAME)
  host.innerHTML = `<svg class="wm-svg wm-${def.id}" viewBox="0 0 ${Math.ceil(b.w)} ${Math.ceil(b.h)}" width="${Math.ceil(b.w)}" height="${Math.ceil(b.h)}" aria-hidden="true" focusable="false" preserveAspectRatio="xMinYMin meet">${b.svg}</svg>`
  const svg = host.querySelector('svg') as SVGSVGElement
  svg.style.setProperty('--wm-k', String(HEIGHT_SCALE[def.id] ?? 1))
  let anims: Animation[] = []
  let timer = 0
  const stop = (): void => {
    clearTimeout(timer)
    anims.forEach((a) => a.cancel())
    anims = []
  }
  const startIdle = (): void => {
    if (!b.idle || o.idle === false || reducedMotion()) return
    anims.push(...b.idle(svg))
  }
  const run = (delay: number): void => {
    stop()
    if (reducedMotion()) return
    anims = b.intro(svg, delay)
    timer = window.setTimeout(startIdle, delay + b.introMs + 400)
  }
  const m: Mounted = {
    id: def.id,
    svg,
    introMs: b.introMs,
    replay: (delay = 250) => run(delay),
    finish: () => {
      stop()
      startIdle()
    },
    destroy: () => {
      stop()
      host.textContent = ''
    },
  }
  if (o.animate === false) m.finish()
  else run(o.delay ?? 250)
  return m
}

/** marks with a monogram: the tab icon follows the chosen wordmark (others keep /favicon.svg) */
const MONOGRAM: Record<string, () => string> = { summit: () => summitMonogram() }
let iconOrig: string | null = null
export function applyFavicon(id: string): void {
  const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
  if (!link) return
  if (iconOrig === null) iconOrig = link.getAttribute('href') ?? '/favicon.svg'
  const mk = MONOGRAM[id]
  link.href = mk ? `data:image/svg+xml,${encodeURIComponent(mk())}` : iconOrig
}
