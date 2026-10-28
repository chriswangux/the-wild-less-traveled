// The Craft's illustration: a cross-section of a log, its growth rings drawn by a hot tip as you
// read. Scroll-scrubbed (reversible by nature), deterministic (seeded), one SVG.
import { mulberry32 } from './ease'

const NS = 'http://www.w3.org/2000/svg'
const el = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>) => {
  const e = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v))
  return e
}

export interface Rings {
  svg: SVGSVGElement
  set(p: number): void
}

export function buildRings(seed = 11): Rings {
  const rnd = mulberry32(seed)
  const S = 480, C = S / 2
  const svg = el('svg', { viewBox: `0 0 ${S} ${S}`, class: 'rings', 'aria-hidden': 'true', focusable: 'false' }) as SVGSVGElement
  const defs = el('defs', {})
  const glow = el('filter', { id: 'ring-glow', x: '-200%', y: '-200%', width: '500%', height: '500%' })
  glow.appendChild(el('feGaussianBlur', { stdDeviation: 5 }))
  defs.appendChild(glow)
  svg.appendChild(defs)

  // harmonics give each ring a shared, slowly varying wobble, like real growth around a lean
  const harm = Array.from({ length: 5 }, (_, k) => ({ a: (rnd() - 0.5) * (0.05 / (k + 1)), ph: rnd() * Math.PI * 2, f: k + 2 }))
  const pith = { x: C + 14, y: C - 10 }
  const N = 15
  const rings: { path: SVGPathElement; len: number; d: string }[] = []
  const g = el('g', { class: 'rings__lines', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
  let r = 10
  for (let i = 0; i < N; i++) {
    r += 9 + rnd() * 9 + (i > 9 ? -2 : 2)
    const pts: string[] = []
    const steps = 140
    const pull = (r / 210) * 0.9 // rings drift off-centre as they grow: the pith is not the middle
    for (let s = 0; s <= steps; s++) {
      const th = (s / steps) * Math.PI * 2 + rnd() * 0
      let k = 1
      for (const h of harm) k += h.a * Math.sin(th * h.f + h.ph) * (0.4 + (i / N) * 0.9)
      k += (rnd() - 0.5) * 0.006
      const rr = r * k
      const x = pith.x + (C - pith.x) * pull + Math.cos(th) * rr
      const y = pith.y + (C - pith.y) * pull + Math.sin(th) * rr
      pts.push(`${x.toFixed(1)} ${y.toFixed(1)}`)
    }
    const d = `M${pts.join('L')}Z`
    const late = i % 3 === 2
    const path = el('path', { d, 'stroke-width': i === N - 1 ? 3.2 : late ? 2 : 1.15, class: i === N - 1 ? 'rings__bark' : '' })
    g.appendChild(path)
    rings.push({ path, len: 0, d })
  }
  // a seasoning check: the crack every slab grows as it dries
  const crack = el('path', { d: `M${C + 182} ${C + 70} L${C + 140} ${C + 52} L${C + 118} ${C + 46} L${C + 86} ${C + 32}`, 'stroke-width': 1.4 }) as SVGPathElement
  g.appendChild(crack)
  rings.push({ path: crack, len: 0, d: crack.getAttribute('d')! })
  svg.appendChild(g)

  const hot = el('path', { class: 'rings__hot', fill: 'none', 'stroke-width': 2.4, 'stroke-linecap': 'round' }) as SVGPathElement
  const halo = el('circle', { class: 'rings__halo', r: 9, filter: 'url(#ring-glow)' })
  const tip = el('circle', { class: 'rings__tip', r: 2.6 })
  svg.append(hot, halo, tip)

  let total = 0
  let measured = false
  const measure = () => {
    total = 0
    for (const ring of rings) {
      ring.len = ring.path.getTotalLength()
      total += ring.len
      ring.path.style.strokeDasharray = `${ring.len} ${ring.len}`
    }
    measured = true
  }
  let lastHot = -1
  return {
    svg,
    set(p: number) {
      if (!measured) measure()
      let left = Math.max(0, Math.min(1, p)) * total
      let head: { ring: (typeof rings)[number]; at: number } | null = null
      for (const ring of rings) {
        const drawn = Math.min(ring.len, left)
        ring.path.style.strokeDashoffset = String(ring.len - drawn)
        if (drawn > 0 && drawn < ring.len) head = { ring, at: drawn }
        left -= drawn
      }
      const on = head && p < 0.999
      svg.classList.toggle('is-drawing', !!on)
      if (head) {
        const idx = rings.indexOf(head.ring)
        if (idx !== lastHot) {
          hot.setAttribute('d', head.ring.d)
          lastHot = idx
        }
        const hl = Math.min(56, head.at)
        hot.style.strokeDasharray = `${hl} ${head.ring.len + 60}`
        hot.style.strokeDashoffset = String(-(head.at - hl))
        const pt = head.ring.path.getPointAtLength(head.at)
        tip.setAttribute('cx', pt.x.toFixed(1))
        tip.setAttribute('cy', pt.y.toFixed(1))
        halo.setAttribute('cx', pt.x.toFixed(1))
        halo.setAttribute('cy', pt.y.toFixed(1))
      }
    },
  }
}
