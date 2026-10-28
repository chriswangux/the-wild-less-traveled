// The wordmark's choreography: the entrance VFX the marks share (mist, a snow spark) and the glide home
// from the centre of the boot to its corner. One parameter store (LOGO_MOTION) feeds the ⌘⇧D panel
// (look/design.ts) and window.__twlt.logoMotion / setLogoMotion; replayEntrance() replays the whole
// arrival — centre, reveal, glide, landing — so the timing can be judged without a reload.
//
// The glide is sampled into WAAPI keyframes rather than one CSS transform, so the path can curve
// (x leads, y follows), anticipate (a breath in before it leaves), bank into the turn and settle.
// While it travels the letters trail behind in a staggered wave (composite 'add', on top of the
// intro's own holds), a directional blur tracks the speed, and on landing a raking light crosses
// the ink, the peak catches a spark and the lockup settles on its baseline.

import { reducedMotion } from './index'

export interface LogoMotion {
  /** the glide home, ms */
  glideMs: number
  /** 0 = a straight line, 1 = the full curve (the vertical follows the horizontal) */
  arc: number
  /** the breath in before it leaves (0–1) */
  anticipate: number
  /** banking into the turn, degrees */
  bank: number
  /** how far the trailing letters fall behind, CSS px */
  lag: number
  /** stagger between letters in the trailing wave, ms */
  stagger: number
  /** motion blur strength (0 = off) */
  blur: number
  /** landing and entrance effects: the light sweep, the spark, the mist (0 = off, 1 = full) */
  fx: number
}

export const LOGO_DEFAULTS: LogoMotion = { glideMs: 2100, arc: 0.7, anticipate: 0.6, bank: 1.4, lag: 12, stagger: 34, blur: 1, fx: 1 }
export const LOGO_MOTION: LogoMotion = { ...LOGO_DEFAULTS }
export const LOGO_EVENT = 'twlt:logo-motion'

export function setLogoMotion(p: Partial<LogoMotion>): LogoMotion {
  for (const k of Object.keys(p) as (keyof LogoMotion)[]) {
    const v = Number(p[k])
    if (k in LOGO_DEFAULTS && Number.isFinite(v)) LOGO_MOTION[k] = v
  }
  dispatchEvent(new CustomEvent(LOGO_EVENT, { detail: { ...LOGO_MOTION } }))
  return { ...LOGO_MOTION }
}

/** a CSS cubic-bezier as a function of time (Newton, then bisection) */
export function bezier(x1: number, y1: number, x2: number, y2: number): (t: number) => number {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by
  const X = (s: number): number => ((ax * s + bx) * s + cx) * s
  const Y = (s: number): number => ((ay * s + by) * s + cy) * s
  const dX = (s: number): number => (3 * ax * s + 2 * bx) * s + cx
  return (t) => {
    if (t <= 0) return 0
    if (t >= 1) return 1
    let s = t
    for (let i = 0; i < 6; i++) {
      const e = X(s) - t
      const d = dX(s)
      if (Math.abs(e) < 1e-5) return Y(s)
      if (Math.abs(d) < 1e-6) break
      s -= e / d
    }
    let lo = 0, hi = 1
    s = t
    for (let i = 0; i < 24; i++) {
      if (X(s) < t) lo = s
      else hi = s
      s = (lo + hi) / 2
    }
    return Y(s)
  }
}

const EX = bezier(0.3, 0, 0.12, 1) // the horizontal leads
const EY = bezier(0.62, 0, 0.18, 1) // the vertical gathers, then follows
const ES = bezier(0.4, 0, 0.2, 1) // the scale comes down in step with the move
const SVGNS = 'http://www.w3.org/2000/svg'

/** the glide's pose at t: offset from home (px), scale and bank */
function pose(t: number, from: { dx: number; dy: number; s: number }, m: LogoMotion): { x: number; y: number; s: number; r: number } {
  const px = EX(t)
  const py = EX(t) + (EY(t) - EX(t)) * m.arc
  const ps = ES(t)
  // anticipation: a breath in (lift against the direction of travel, swell a little) over the first 16%
  const a = t < 0.16 ? Math.sin((Math.PI * t) / 0.16) * m.anticipate : 0
  const len = Math.hypot(from.dx, from.dy) || 1
  const back = 7 * a
  return {
    x: from.dx * (1 - px) + (from.dx / len) * back,
    y: from.dy * (1 - py) + (from.dy / len) * back,
    s: (from.s - 1) * (1 - ps) + 1 + 0.025 * a,
    r: Math.sign(from.dx || 1) * m.bank * Math.pow(Math.sin(Math.PI * t), 1.4),
  }
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const e = document.createElementNS(SVGNS, tag)
  for (const k of Object.keys(attrs)) e.setAttribute(k, String(attrs[k]))
  return e
}

/** the group the marks draw in (the translate group that holds .wm-ink) */
const stageOf = (svg: SVGSVGElement): SVGGElement | null => (svg.querySelector('.wm-ink')?.parentElement as SVGGElement | null) ?? null

function defsOf(svg: SVGSVGElement): SVGDefsElement {
  return svg.querySelector('defs') ?? svg.insertBefore(el('defs', {}), svg.firstChild)
}

/** an SVG blur filter (never CSS filter on SVG children — Safari drops it); returns its url() */
function blurFilter(svg: SVGSVGElement, std: number): { url: string; node: SVGFilterElement } {
  const id = `wm-bl-${Math.random().toString(36).slice(2, 8)}`
  const f = el('filter', { id, x: '-1', y: '-1', width: '3', height: '3', 'color-interpolation-filters': 'sRGB' })
  f.appendChild(el('feGaussianBlur', { stdDeviation: std.toFixed(2) }))
  defsOf(svg).appendChild(f)
  return { url: `url(#${id})`, node: f }
}

/** a four-point star at (x, y) that blooms, turns and goes out — snow catching the light */
export function spark(svg: SVGSVGElement, x: number, y: number, size: number, delay: number): Animation[] {
  const stage = stageOf(svg)
  if (!stage || LOGO_MOTION.fx <= 0) return []
  const r = size * LOGO_MOTION.fx
  const q = r * 0.16
  const d = `M${x} ${y - r}L${x + q} ${y - q}L${x + r} ${y}L${x + q} ${y + q}L${x} ${y + r}L${x - q} ${y + q}L${x - r} ${y}L${x - q} ${y - q}Z`
  const g = el('g', { class: 'wm-spark', 'pointer-events': 'none' })
  const bf = blurFilter(svg, r * 0.25)
  const halo = el('circle', { cx: x, cy: y, r: r * 0.55, style: 'fill:var(--wm-spark, #FFF4DC)', opacity: 0.5, filter: bf.url })
  g.append(halo, el('path', { d, style: 'fill:var(--wm-spark, #FFF4DC)' }))
  g.style.transformBox = 'fill-box'
  g.style.transformOrigin = '50% 50%'
  stage.appendChild(g)
  const a = g.animate(
    [
      { opacity: 0, transform: 'scale(0.1) rotate(-30deg)' },
      { opacity: 1, transform: 'scale(1) rotate(15deg)', offset: 0.35 },
      { opacity: 0, transform: 'scale(0.2) rotate(70deg)' },
    ],
    { duration: 900, delay, easing: 'cubic-bezier(0.3, 0, 0.2, 1)', fill: 'both' },
  )
  a.finished.then(() => { g.remove(); bf.node.remove() }, () => { g.remove(); bf.node.remove() })
  return [a]
}

/**
 * Mist lifting off the haze line as a letter rises through it: two soft puffs per glyph, behind the ink.
 * `boxes` are the glyphs in the stage's coordinates, each with the delay its own rise starts at.
 */
export function mist(svg: SVGSVGElement, boxes: { x: number; y: number; w: number; delay: number }[], scale: number): Animation[] {
  const stage = stageOf(svg)
  if (!stage || LOGO_MOTION.fx <= 0) return []
  stage.querySelector(':scope > .wm-mist')?.remove()
  const bf = blurFilter(svg, scale * 7)
  const g = el('g', { class: 'wm-mist', 'pointer-events': 'none', filter: bf.url })
  stage.insertBefore(g, stage.firstChild)
  const out: Animation[] = []
  boxes.forEach((b, i) => {
    for (let k = 0; k < 2; k++) {
      const rx = b.w * (0.62 + 0.25 * k)
      const e = el('ellipse', { cx: b.x + (k ? 0.22 : -0.18) * b.w, cy: b.y, rx, ry: rx * 0.34, style: 'fill:var(--wm-mist, rgba(238, 228, 212, 0.9))' })
      e.style.transformBox = 'fill-box'
      e.style.transformOrigin = '50% 50%'
      g.appendChild(e)
      const drift = (i % 2 ? 1 : -1) * b.w * (0.18 + 0.12 * k)
      out.push(e.animate(
        [
          { opacity: 0, transform: 'translate(0px, 0px) scale(0.45, 0.6)' },
          { opacity: 0.55 * LOGO_MOTION.fx, transform: `translate(${(drift * 0.4).toFixed(1)}px, ${(-scale * 10).toFixed(1)}px) scale(1.05, 1)`, offset: 0.3 },
          { opacity: 0, transform: `translate(${drift.toFixed(1)}px, ${(-scale * 34).toFixed(1)}px) scale(1.7, 1.25)` },
        ],
        { duration: 1700 + k * 300, delay: b.delay + 60 + k * 140, easing: 'cubic-bezier(0.2, 0.6, 0.3, 1)', fill: 'both' },
      ))
    }
  })
  const clean = (): void => { g.remove(); bf.node.remove() }
  Promise.all(out.map((a) => a.finished)).then(clean, clean)
  return out
}

/** the topmost glyph's crown, in the stage's coordinates (where the snow sits on the summit) */
export function crownOf(svg: SVGSVGElement): { x: number; y: number } | null {
  let best: DOMRect | null = null
  for (const g of svg.querySelectorAll<SVGGraphicsElement>('.wm-glyph')) {
    const b = g.getBBox()
    if (b.width > 0 && (!best || b.y < best.y)) best = b
  }
  return best ? { x: best.x + best.width / 2, y: best.y + 2 } : null
}

let gliding: { cancel(): void } | null = null

/**
 * Glide the wordmark home from the centre (`from`: the boot's offset and scale), then land it.
 * Call while the boot transform still holds; this takes over in the same frame, so the hand-off
 * never shows. Resolves when it has landed.
 */
export function glideHome(title: HTMLElement, from: { dx: number; dy: number; s: number }, o: { introBusy?: boolean } = {}): Promise<void> {
  gliding?.cancel()
  const m = { ...LOGO_MOTION }
  if (reducedMotion() || m.glideMs < 50) return Promise.resolve()
  const svg = title.querySelector<SVGSVGElement>('.wm-svg')
  const anims: Animation[] = []
  let raf = 0
  let blurNode: SVGFEGaussianBlurElement | null = null
  let inkEl: SVGGElement | null = null
  const clips: [Element, string][] = []

  // the path, sampled: linear between samples so the curve is exactly the one drawn above
  const N = 36
  const frames: Keyframe[] = []
  for (let i = 0; i <= N; i++) {
    const p = pose(i / N, from, m)
    frames.push({ transform: `translate(${p.x.toFixed(2)}px, ${p.y.toFixed(2)}px) scale(${p.s.toFixed(4)}) rotate(${p.r.toFixed(3)}deg)`, offset: i / N })
  }
  title.classList.add('is-gliding')
  anims.push(title.animate(frames, { duration: m.glideMs, easing: 'linear', fill: 'backwards' }))

  if (svg) {
    const vb = svg.viewBox.baseVal
    const restPx = (svg.getBoundingClientRect().width / Math.max(1, from.s)) / Math.max(1, vb.width)
    const unit = 1 / Math.max(1e-3, restPx) // svg units per CSS px at rest
    const len = Math.hypot(from.dx, from.dy) || 1
    // the trailing wave: letters fall behind against the travel, the lead letter first, then catch up
    const glyphs = [...svg.querySelectorAll<SVGGraphicsElement>('.wm-glyph')]
    if (glyphs.length && m.lag > 0) {
      // while the intro is still raising line one out of the haze, its clip must stay; after, it would cut the trailing letters
      if (!o.introBusy) for (const c of svg.querySelectorAll('[clip-path]')) { clips.push([c, c.getAttribute('clip-path')!]); c.removeAttribute('clip-path') }
      const ux = from.dx / len, uy = from.dy / len // the travel: towards home is -from
      const proj = glyphs.map((g) => { const b = g.getBBox(); return -(ux * (b.x + b.width / 2) + uy * (b.y + b.height / 2)) })
      const lo = Math.min(...proj), hi = Math.max(...proj)
      const lagDur = Math.max(m.glideMs * 0.45, m.glideMs * 0.74 - glyphs.length * m.stagger * 0.5)
      glyphs.forEach((g, i) => {
        const lead = (hi - proj[i]) / Math.max(1e-3, hi - lo) // 0 = the leading letter
        const amt = m.lag * unit * (0.35 + 0.65 * lead) * (o.introBusy ? 0.4 : 1)
        const lx = ux * amt, ly = uy * amt // behind = back towards where it came from
        anims.push(g.animate(
          [
            { transform: 'translate(0px, 0px)' },
            { transform: `translate(${lx.toFixed(2)}px, ${ly.toFixed(2)}px)`, offset: 0.34, easing: 'cubic-bezier(0.4, 0, 0.2, 1)' },
            { transform: `translate(${(-lx * 0.2).toFixed(2)}px, ${(-ly * 0.2).toFixed(2)}px)`, offset: 0.72, easing: 'cubic-bezier(0.3, 0, 0.3, 1)' },
            { transform: 'translate(0px, 0px)' },
          ],
          { duration: lagDur, delay: lead * glyphs.length * m.stagger * 0.5 + m.glideMs * 0.06, composite: 'add', fill: 'none', easing: 'linear' },
        ))
      })
    }
    // motion blur along the travel, tracking the speed of the sampled path
    inkEl = svg.querySelector<SVGGElement>('.wm-ink')
    if (inkEl && m.blur > 0) {
      const id = `wm-mb-${Math.random().toString(36).slice(2, 8)}`
      const f = el('filter', { id, x: '-0.2', y: '-0.5', width: '1.4', height: '2', 'color-interpolation-filters': 'sRGB' })
      blurNode = el('feGaussianBlur', { stdDeviation: '0 0' })
      f.appendChild(blurNode)
      defsOf(svg).appendChild(f)
      inkEl.setAttribute('filter', `url(#${id})`)
      const t0 = performance.now()
      const step = (): void => {
        const t = (performance.now() - t0) / m.glideMs
        if (t >= 1 || !blurNode) { inkEl?.removeAttribute('filter'); f.remove(); blurNode = null; return }
        const a = pose(Math.max(0, t - 0.01), from, m), b = pose(Math.min(1, t + 0.01), from, m)
        const vx = (b.x - a.x) / (0.02 * m.glideMs), vy = (b.y - a.y) / (0.02 * m.glideMs) // px per ms
        const sc = unit / Math.max(0.2, pose(t, from, m).s)
        const k = 7 * m.blur * sc
        blurNode.setAttribute('stdDeviation', `${Math.min(12 * sc, Math.abs(vx) * k).toFixed(2)} ${Math.min(12 * sc, Math.abs(vy) * k).toFixed(2)}`)
        raf = requestAnimationFrame(step)
      }
      raf = requestAnimationFrame(step)
    }
  }

  let landTimer = 0
  const land = (): void => {
    if (!svg) return
    // the lockup sets down on its baseline: a small give, then still
    svg.style.transformOrigin = '0% 100%'
    anims.push(svg.animate(
      [
        { transform: 'scale(1, 1)' },
        { transform: 'scale(1.014, 0.982)', offset: 0.32 },
        { transform: 'scale(0.996, 1.004)', offset: 0.68 },
        { transform: 'scale(1, 1)' },
      ],
      { duration: 620, easing: 'cubic-bezier(0.3, 0, 0.3, 1)', fill: 'none' },
    ))
    anims.push(...sheen(svg, 0), ...(crownOf(svg) ? spark(svg, crownOf(svg)!.x, crownOf(svg)!.y, svg.viewBox.baseVal.height * 0.14, 260) : []))
    const glow = svg.querySelector('.wm-glow')
    const ga = glow?.animate([{ opacity: 0 }, { opacity: 0.5 * m.fx }, { opacity: 0 }], { duration: 1500, delay: 120, easing: 'cubic-bezier(0.45, 0, 0.3, 1)', fill: 'none' })
    if (ga) anims.push(ga)
  }
  landTimer = window.setTimeout(land, m.glideMs * 0.84)

  const end = (): void => {
    cancelAnimationFrame(raf)
    clearTimeout(landTimer)
    if (blurNode) { inkEl?.removeAttribute('filter'); blurNode.parentElement?.remove(); blurNode = null }
    for (const [c, v] of clips) c.setAttribute('clip-path', v)
    clips.length = 0
    title.classList.remove('is-gliding')
  }
  const done = new Promise<void>((res) => {
    window.setTimeout(() => { end(); gliding = null; res() }, m.glideMs + 80)
  })
  gliding = { cancel: () => { end(); anims.forEach((a) => a.cancel()) } }
  return done
}

/** a raking light across the ink, left to right: the cut faces of the letters catch it in turn */
export function sheen(svg: SVGSVGElement, delay: number): Animation[] {
  const stage = stageOf(svg)
  const ink = svg.querySelector<SVGGElement>('.wm-ink')
  if (!stage || !ink || LOGO_MOTION.fx <= 0) return []
  if (!ink.id) ink.id = `wm-ink-${Math.random().toString(36).slice(2, 8)}`
  const vb = svg.viewBox.baseVal
  const uid = `${ink.id}-sh${Math.random().toString(36).slice(2, 6)}`
  const defs = defsOf(svg)
  const mask = el('mask', { id: `${uid}-m`, maskUnits: 'userSpaceOnUse', x: -vb.width, y: -vb.height, width: vb.width * 3, height: vb.height * 3 })
  const use = el('use', { href: `#${ink.id}` })
  use.setAttribute('color', '#fff')
  use.style.color = '#fff'
  mask.appendChild(use)
  const grad = el('linearGradient', { id: `${uid}-g`, x1: 0, y1: 0, x2: 1, y2: 0 })
  grad.append(
    el('stop', { offset: 0, 'stop-color': '#FFF3DA', 'stop-opacity': 0 }),
    el('stop', { offset: 0.5, 'stop-color': '#FFF3DA', 'stop-opacity': 0.85 * LOGO_MOTION.fx }),
    el('stop', { offset: 1, 'stop-color': '#FFF3DA', 'stop-opacity': 0 }),
  )
  defs.append(mask, grad)
  const band = vb.width * 0.22
  const g = el('g', { class: 'wm-sheen', mask: `url(#${uid}-m)`, 'pointer-events': 'none' })
  const r = el('rect', { x: -band, y: -vb.height * 0.5, width: band, height: vb.height * 2, fill: `url(#${uid}-g)`, transform: 'skewX(-18)' })
  r.style.mixBlendMode = 'screen'
  g.appendChild(r)
  stage.appendChild(g)
  const a = r.animate([{ translate: '0px 0px' }, { translate: `${(vb.width + band * 2).toFixed(0)}px 0px` }], { duration: 1100, delay, easing: 'cubic-bezier(0.45, 0.05, 0.3, 1)', fill: 'both' })
  const clean = (): void => { g.remove(); mask.remove(); grad.remove() }
  a.finished.then(clean, clean)
  return [a]
}

/**
 * Replay the arrival: snap the wordmark to the boot's centre, play its reveal there, then glide it home.
 * The scene does not re-boot — this is the logo's choreography only, for judging it.
 */
export function replayEntrance(title: HTMLElement, replayIntro: (delay: number) => void, introMs: number): Promise<void> {
  const root = document.documentElement
  const r = { left: title.offsetLeft, top: title.offsetTop, width: title.offsetWidth, height: title.offsetHeight }
  const s = Number(getComputedStyle(title).getPropertyValue('--wm-boot-s')) || (innerWidth < 720 ? 1.15 : 1.4)
  const from = { dx: innerWidth / 2 - (r.left + r.width / 2), dy: innerHeight * 0.44 - (r.top + r.height / 2), s }
  gliding?.cancel()
  title.classList.add('is-gliding')
  const hold = title.animate(
    [
      { opacity: 0, transform: `translate(${from.dx}px, ${from.dy}px) scale(${s})` },
      { opacity: 1, transform: `translate(${from.dx}px, ${from.dy}px) scale(${s})`, offset: 0.08 },
      { opacity: 1, transform: `translate(${from.dx}px, ${from.dy}px) scale(${s})` },
    ],
    { duration: introMs + 700, fill: 'forwards' },
  )
  root.classList.add('wm-replaying')
  replayIntro(120)
  return hold.finished.then(() => {
    const p = glideHome(title, from)
    hold.cancel()
    root.classList.remove('wm-replaying')
    return p
  }, () => { root.classList.remove('wm-replaying') })
}
