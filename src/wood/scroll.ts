// Scroll choreography. One smoothed scroll value drives the continuous things (hero handoff, nav
// glass, wall parallax, smoke heat, the lamp travelling to whichever piece you are looking at, the
// growth rings); an IntersectionObserver drives the discrete reveals, which play forward on the
// way in and rewind when an element leaves below the fold, so scrolling back up re-stages them.
import { params } from './config'
import { onTick } from './loop'
import { clamp, follow, lerp, prefersReducedMotion, smoothstep } from './ease'
import type { Atmosphere } from './atmosphere'
import type { Rings } from './rings'
import type { TextBurn } from './textburn'

export function initScroll(o: {
  root: HTMLElement
  atmosphere: Atmosphere
  rings: Rings
  quote: TextBurn
  entranceDone: () => boolean
}) {
  const { root, atmosphere } = o
  const html = document.documentElement
  const hero = root.querySelector<HTMLElement>('.hero__inner')!
  const pieces = Array.from(root.querySelectorAll<HTMLElement>('.piece'))
  const ringsBox = root.querySelector<HTMLElement>('.craft__rings')!
  const quoteEl = root.querySelector<HTMLElement>('.quote')!

  // reveals
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const t = e.target as HTMLElement
        if (e.isIntersecting) t.classList.add('is-in')
        else if (e.boundingClientRect.top > innerHeight * 0.5) t.classList.remove('is-in')
      }
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0 },
  )
  root.querySelectorAll('.rv').forEach((n) => io.observe(n))

  // the quote burns in as it arrives and un-burns when you scroll back above it
  new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) o.quote.play(prefersReducedMotion() ? 0 : 1900 * params().motionScale, 150)
        else if (e.boundingClientRect.top > innerHeight * 0.5) o.quote.reset()
      }
    },
    { rootMargin: '0px 0px -18% 0px' },
  ).observe(quoteEl)

  let sy = scrollY
  let mx = 0.5, my = 0.5
  addEventListener('pointermove', (e) => {
    mx = e.clientX / innerWidth
    my = e.clientY / innerHeight
  }, { passive: true })

  let last = { glass: -1, hero: -1, rings: -1 }
  onTick((_now, dt) => {
    if (html.classList.contains('is-viewing')) return
    const p = params()
    const reduced = prefersReducedMotion()
    const y = scrollY
    sy = follow(sy, y, dt, reduced ? 0 : p.scrollHalfLife)
    const vh = innerHeight

    // nav glass, continuous
    const glass = smoothstep(vh * 0.25, vh * 0.7, sy)
    if (Math.abs(glass - last.glass) > 1e-3) {
      html.style.setProperty('--nav-glass', glass.toFixed(3))
      last.glass = glass
    }

    // hero handoff: the title recedes into the wall as the first piece rises
    const h = clamp(sy / (vh * 0.85))
    if (Math.abs(h - last.hero) > 1e-4 && o.entranceDone()) {
      const k = reduced ? 0 : p.parallax
      hero.style.transform = `translate3d(0, ${(h * vh * 0.22 * k).toFixed(1)}px, 0) scale(${(1 - h * 0.04 * k).toFixed(4)})`
      hero.style.opacity = (1 - smoothstep(0.15, 0.85, h)).toFixed(3)
      hero.style.filter = h > 0.01 && !reduced ? `blur(${(h * 3).toFixed(2)}px)` : ''
      last.hero = h
    }
    atmosphere.heat = 1 - smoothstep(0, 0.9, h)
    atmosphere.scroll = sy

    // the lamp follows your attention: the piece nearest the eye-line, else the hero
    let lx = 0.5, ly = 0.3, best = Infinity
    if (h > 0.4) {
      for (const el of pieces) {
        const frame = el.firstElementChild as HTMLElement
        const r = frame.getBoundingClientRect()
        const c = r.top + r.height / 2
        const d = Math.abs(c - vh * 0.48)
        if (d < best && r.bottom > 0 && r.top < vh) {
          best = d
          lx = (r.left + r.width / 2) / innerWidth
          ly = clamp((r.top + r.height * 0.3) / vh, -0.2, 1.1)
        }
      }
      if (best === Infinity) {
        lx = 0.5
        ly = 0.4
      }
    }
    // and leans a little toward the pointer
    atmosphere.lampX = lerp(lx, mx, 0.12)
    atmosphere.lampY = lerp(ly, my, 0.08)

    // growth rings, scrubbed by the section's progress through the viewport
    const rb = ringsBox.getBoundingClientRect()
    const rp = reduced ? 1 : clamp((vh * 0.92 - rb.top) / (vh * 0.62 + rb.height * 0.6))
    if (Math.abs(rp - last.rings) > 1e-4) {
      o.rings.set(rp)
      last.rings = rp
    }
  })
}
