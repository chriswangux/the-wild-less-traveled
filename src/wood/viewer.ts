// The viewing room. Opening a piece lifts the photograph off the wall (FLIP from its hung rect),
// darkens the room around it and brings in a placard. Everything is driven by one retargetable
// progress value, so opening, closing and reversing mid-way are the same motion. Inside: keyboard
// navigation, zoom/pan (click, wheel, pinch, double-tap, drag), a brass loupe for the burn texture,
// a Detail zoom that frames the panel inside the photograph, and deep links (/wood/#raven).
import { WORKS, largest, pad2, type Work } from './data'
import { dur, params } from './config'
import { Tween, clamp, ease, follow, lerp, prefersReducedMotion } from './ease'
import { onTick } from './loop'
import type { Atmosphere } from './atmosphere'
import type { Pen } from './cursor'

interface Rect { x: number; y: number; w: number; h: number }

const ICON = {
  close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>',
  loupe: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/></svg>',
  detail: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><rect x="8.5" y="8.5" width="7" height="7" rx="1"/></svg>',
  fit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4H4v5M15 4h5v5M9 20H4v-5M15 20h5v-5"/></svg>',
}

export function viewerHTML() {
  return `
  <div class="viewer" role="dialog" aria-modal="true" aria-labelledby="viewer-title" hidden>
    <div class="viewer__backdrop" aria-hidden="true"></div>
    <div class="viewer__stage" data-art data-cursor="Close">
      <div class="viewer__photo">
        <span class="viewer__lqip" aria-hidden="true"></span>
        <img class="viewer__lo" alt="" decoding="async" />
        <img class="viewer__hi" alt="" decoding="async" />
      </div>
      <div class="viewer__ghost" aria-hidden="true"></div>
      <div class="viewer__loupe" aria-hidden="true"><span></span></div>
    </div>
    <aside class="viewer__side">
      <p class="viewer__count"><span class="viewer__n">01</span><span class="viewer__of" aria-hidden="true"></span><span class="viewer__total">${pad2(WORKS.length)}</span></p>
      <h2 class="viewer__title" id="viewer-title" tabindex="-1"></h2>
      <span class="viewer__rule" aria-hidden="true"></span>
      <p class="viewer__meta"><span class="viewer__medium"></span><span class="piece__dot" aria-hidden="true"></span><span class="viewer__dims"></span></p>
      <div class="viewer__tools" role="toolbar" aria-label="View">
        <button class="vbtn" type="button" data-v="detail" aria-pressed="false"><span class="vbtn__i">${ICON.detail}</span><span class="vbtn__l">Detail</span><kbd>Z</kbd></button>
        <button class="vbtn vbtn--fine" type="button" data-v="loupe" aria-pressed="false"><span class="vbtn__i">${ICON.loupe}</span><span class="vbtn__l">Loupe</span><kbd>L</kbd></button>
      </div>
      <div class="viewer__nav">
        <button class="vnav" type="button" data-v="prev" aria-label="Previous piece">${ICON.prev}</button>
        <ol class="viewer__strip">${WORKS.map((w, i) => `<li><button type="button" data-go="${w.slug}" aria-label="${w.title}" style="background-image:url(${w.image.lqip})"><img src="${w.image.sizes[0].url}" alt="" loading="lazy" decoding="async" /><span class="sr-only">${pad2(i + 1)}</span></button></li>`).join('')}</ol>
        <button class="vnav" type="button" data-v="next" aria-label="Next piece">${ICON.next}</button>
      </div>
    </aside>
    <button class="viewer__close" type="button" data-v="close" aria-label="Close">${ICON.close}</button>
    <p class="viewer__status sr-only" aria-live="polite"></p>
  </div>`
}

export interface Viewer {
  open(slug: string, opts?: { push?: boolean; instant?: boolean }): void
  close(opts?: { fromPop?: boolean }): void
  next(): void
  prev(): void
  zoom(z: number): void
  loupe(on?: boolean): boolean
  state(): { open: boolean; slug: string | null; zoom: number; loupe: boolean; progress: number }
}

export function initViewer(opts: {
  root: HTMLElement
  app: HTMLElement
  atmosphere: Atmosphere
  pen: Pen
  frameOf: (slug: string) => HTMLElement | null
  reveal: (slug: string) => void
}): Viewer {
  const { root, app, atmosphere, pen } = opts
  const el = root.querySelector<HTMLElement>('.viewer')!
  const stage = el.querySelector<HTMLElement>('.viewer__stage')!
  const photo = el.querySelector<HTMLElement>('.viewer__photo')!
  const lqip = el.querySelector<HTMLElement>('.viewer__lqip')!
  const lo = el.querySelector<HTMLImageElement>('.viewer__lo')!
  const hi = el.querySelector<HTMLImageElement>('.viewer__hi')!
  const ghost = el.querySelector<HTMLElement>('.viewer__ghost')!
  const loupeEl = el.querySelector<HTMLElement>('.viewer__loupe')!
  const side = el.querySelector<HTMLElement>('.viewer__side')!
  const titleEl = el.querySelector<HTMLElement>('.viewer__title')!
  const status = el.querySelector<HTMLElement>('.viewer__status')!
  const fine = matchMedia('(hover: hover) and (pointer: fine)')

  let work: Work | null = null
  let isOpen = false
  let pushed = false
  let returnFocus: HTMLElement | null = null
  const prog = new Tween(0)
  const swap = new Tween(1) // 0→1 as a newly navigated piece arrives
  let swapDir = 0
  let loupeOn = false
  let detailOn = false
  // the hung piece leaves its wall while it is in the viewer, so the flight never shows two copies
  let away: HTMLElement | null = null
  const setAway = (slug: string | null) => {
    away?.classList.remove('is-away')
    away = slug ? (opts.frameOf(slug)?.closest('.piece') as HTMLElement | null) : null
    away?.classList.add('is-away')
  }

  // displayed photo rect (shown follows target: zoom and pan are continuous and interruptible)
  const shown: Rect = { x: 0, y: 0, w: 1, h: 1 }
  const target: Rect = { x: 0, y: 0, w: 1, h: 1 }
  let from: Rect = { x: 0, y: 0, w: 1, h: 1 } // the hung rect, re-measured while animating

  const ar = () => (work ? work.image.w / work.image.h : 1)
  function stageBox(): Rect {
    const W = innerWidth, H = innerHeight
    if (W >= 900) {
      const sideW = Math.min(380, Math.max(300, W * 0.24))
      return { x: 56, y: 64, w: W - sideW - 56 - 40, h: H - 128 }
    }
    const sideH = side.offsetHeight || 190
    return { x: 16, y: 60, w: W - 32, h: H - 60 - sideH - 12 }
  }
  function fitRect(): Rect {
    const b = stageBox()
    const a = ar()
    let w = b.w, h = w / a
    if (h > b.h) {
      h = b.h
      w = h * a
    }
    return { x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h }
  }
  const zoomLevel = () => target.w / fitRect().w

  function clampTarget() {
    const f = fitRect()
    const b = stageBox()
    target.h = target.w / ar()
    if (target.w <= f.w + 0.5) {
      Object.assign(target, f)
      return
    }
    // a zoomed photo may not leave a gap inside the stage on either axis
    const cx = (lo2: number, size: number, bx: number, bw: number) =>
      size <= bw ? bx + (bw - size) / 2 : clamp(lo2, bx + bw - size, bx)
    const W = innerWidth >= 900 ? { x: 0, w: b.x + b.w + 40 } : { x: 0, w: innerWidth }
    target.x = cx(target.x, target.w, W.x, W.w)
    target.y = cx(target.y, target.h, 0, innerHeight)
  }
  function zoomAt(k: number, px: number, py: number) {
    const f = fitRect()
    const max = f.w * 4
    const nw = clamp(target.w * k, f.w, max)
    const kk = nw / target.w
    target.x = px - (px - target.x) * kk
    target.y = py - (py - target.y) * kk
    target.w = nw
    clampTarget()
    setDetail(false, true)
    sync()
  }
  function fit() {
    Object.assign(target, fitRect())
    setDetail(false, true)
    sync()
  }
  function setDetail(on: boolean, quiet = false) {
    detailOn = on
    el.querySelector('[data-v="detail"]')!.setAttribute('aria-pressed', String(on))
    if (quiet || !work) return
    if (!on) return fit()
    // frame the panel inside the photograph: a presentation zoom, never a crop
    const b = stageBox()
    const [fx, fy, fw, fh] = work.focus
    const f = fitRect()
    const k = Math.min(b.w / (fw * f.w), b.h / (fh * f.h), 4) * 0.94
    target.w = f.w * k
    target.h = target.w / ar()
    target.x = b.x + b.w / 2 - (fx + fw / 2) * target.w
    target.y = b.y + b.h / 2 - (fy + fh / 2) * target.h
    clampTarget()
    sync()
  }

  function setLoupe(on: boolean) {
    loupeOn = on && fine.matches
    el.querySelector('[data-v="loupe"]')!.setAttribute('aria-pressed', String(loupeOn))
    el.classList.toggle('has-loupe', loupeOn)
    if (!loupeOn) loupeEl.classList.remove('is-on')
    sync()
  }

  function sync() {
    const zoomed = zoomLevel() > 1.02
    el.classList.toggle('is-zoomed', zoomed)
    if (loupeOn) delete photo.dataset.cursor
    else photo.dataset.cursor = zoomed ? 'Fit' : 'Zoom'
  }

  function load(w: Work) {
    const hung = opts.frameOf(w.slug)?.querySelector('img') as HTMLImageElement | null
    lqip.style.backgroundImage = `url(${w.image.lqip})`
    lo.src = hung?.currentSrc || w.image.sizes[0].url
    lo.alt = ''
    hi.classList.remove('is-ready')
    const url = largest(w.image)
    hi.alt = `${w.title}, pyrography on ${w.medium.toLowerCase()}`
    if (hi.getAttribute('src') !== url) {
      hi.src = url
      hi.decode().then(() => work === w && hi.classList.add('is-ready')).catch(() => {})
    } else hi.classList.add('is-ready')
    loupeEl.querySelector('span')!.style.backgroundImage = `url(${url})`
    titleEl.textContent = w.title
    el.querySelector('.viewer__medium')!.textContent = w.medium
    el.querySelector('.viewer__dims')!.textContent = w.dimensions
    const i = WORKS.indexOf(w)
    el.querySelector('.viewer__n')!.textContent = pad2(i + 1)
    el.querySelectorAll<HTMLButtonElement>('[data-go]').forEach((b) => b.setAttribute('aria-current', String(b.dataset.go === w.slug)))
    status.textContent = `${w.title}, ${i + 1} of ${WORKS.length}`
  }

  function measureFrom() {
    const f = work && opts.frameOf(work.slug)
    if (!f) {
      const t = fitRect()
      from = { x: t.x + t.w * 0.06, y: t.y + t.h * 0.06 + 24, w: t.w * 0.88, h: t.h * 0.88 }
      return
    }
    const r = f.getBoundingClientRect()
    if (r.bottom < 0 || r.top > innerHeight || !r.width) {
      // the hung piece is off-screen (a deep link): rise gently into place instead of flying in
      const t = fitRect()
      from = { x: t.x + t.w * 0.04, y: t.y + t.h * 0.04 + 28, w: t.w * 0.92, h: t.h * 0.92 }
      return
    }
    from = { x: r.left, y: r.top, w: r.width, h: r.height }
  }

  let scrollY = 0
  function lock(on: boolean) {
    const html = document.documentElement
    if (on) {
      scrollY = window.scrollY
      const sb = innerWidth - html.clientWidth
      html.style.setProperty('--sbw', `${sb}px`)
      html.classList.add('is-viewing')
    } else {
      html.classList.remove('is-viewing')
      html.style.removeProperty('--sbw')
    }
  }

  function open(slug: string, o: { push?: boolean; instant?: boolean } = {}) {
    const w = WORKS.find((x) => x.slug === slug)
    if (!w) throw new Error(`unknown piece "${slug}" — valid: ${WORKS.map((x) => x.slug).join(', ')}`)
    if (isOpen && work) return navigate(w, Math.sign(WORKS.indexOf(w) - WORKS.indexOf(work)) || 1, false)
    work = w
    opts.reveal(w.slug)
    returnFocus = (opts.frameOf(slug)?.closest('a') as HTMLElement) || null
    load(w)
    isOpen = true
    el.hidden = false
    app.inert = true
    lock(true)
    setLoupe(loupeOn)
    setDetail(false, true)
    Object.assign(target, fitRect())
    Object.assign(shown, target)
    measureFrom()
    setAway(slug)
    if (o.push !== false) {
      if (location.hash.slice(1) !== slug) {
        history.pushState({ wood: slug }, '', `#${slug}`)
        pushed = true
      }
    }
    const d = o.instant ? 0 : dur(params().viewerDur)
    prog.set(1, d, ease(params().viewerEase))
    swap.jump(1)
    el.classList.add('is-open')
    requestAnimationFrame(() => titleEl.focus({ preventScroll: true }))
  }

  function close(o: { fromPop?: boolean } = {}) {
    if (!isOpen) return
    if (!o.fromPop && pushed) {
      pushed = false
      history.back() // popstate brings us back here with fromPop
      return
    }
    if (!o.fromPop && location.hash) history.replaceState(null, '', location.pathname + location.search)
    pushed = false
    isOpen = false
    setLoupe(false)
    loupeEl.classList.remove('is-on')
    el.classList.remove('is-open')
    // bring the piece we are returning to into view behind the dark, so the flight lands on it
    const f = work && opts.frameOf(work.slug)
    lock(false)
    if (f) {
      const r = f.getBoundingClientRect()
      if (r.bottom < 0 || r.top > innerHeight) {
        window.scrollTo({ top: window.scrollY + r.top - (innerHeight - r.height) / 2, behavior: 'instant' as ScrollBehavior })
      }
    } else window.scrollTo({ top: scrollY, behavior: 'instant' as ScrollBehavior })
    app.inert = false
    prog.set(0, dur(params().viewerDur * 0.85), ease(params().viewerEase))
    returnFocus?.focus({ preventScroll: true })
  }

  function navigate(w: Work, dir: number, replace = true) {
    if (!work || w === work) return
    // the outgoing photograph leaves as a ghost; the new one arrives from the other side
    ghost.style.backgroundImage = `url(${hi.classList.contains('is-ready') ? hi.currentSrc : lo.currentSrc})`
    Object.assign(ghost.style, { left: `${shown.x}px`, top: `${shown.y}px`, width: `${shown.w}px`, height: `${shown.h}px` })
    const d = dur(params().viewerDur * 0.7)
    ghost.getAnimations().forEach((a) => a.cancel())
    if (d > 0)
      ghost.animate(
        [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: `translateX(${-dir * 4}vw) scale(.985)` }],
        // the old piece is gone before the new one is more than a breath in: a hand-off, not a double exposure
        { duration: d * 0.5, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'forwards' },
      )
    work = w
    load(w)
    opts.reveal(w.slug)
    setAway(w.slug)
    setDetail(false, true)
    Object.assign(target, fitRect())
    Object.assign(shown, target)
    swapDir = dir
    swap.jump(0)
    swap.set(1, d * 1.2, ease('settle'))
    if (replace) history.replaceState({ wood: w.slug }, '', `#${w.slug}`)
    returnFocus = (opts.frameOf(w.slug)?.closest('a') as HTMLElement) || null
  }
  const step = (d: number) => {
    if (!work) return
    const i = WORKS.indexOf(work)
    navigate(WORKS[(i + d + WORKS.length) % WORKS.length], d)
  }

  // ---- input ----
  el.addEventListener('click', (e) => {
    const t = e.target as HTMLElement
    const b = t.closest<HTMLElement>('[data-v], [data-go]')
    if (b?.dataset.go) {
      const w = WORKS.find((x) => x.slug === b.dataset.go)!
      return navigate(w, Math.sign(WORKS.indexOf(w) - WORKS.indexOf(work!)) || 1)
    }
    switch (b?.dataset.v) {
      case 'close': return close()
      case 'prev': return step(-1)
      case 'next': return step(1)
      case 'loupe': return setLoupe(!loupeOn)
      case 'detail': return setDetail(!detailOn)
    }
    if (t.classList.contains('viewer__backdrop') || t === stage) close()
  })

  addEventListener('keydown', (e) => {
    if (!isOpen || e.metaKey || e.ctrlKey || e.altKey) return
    const k = e.key
    if (k === 'Escape') {
      e.preventDefault()
      // step out one level at a time: loupe, then zoom, then the room
      if (loupeOn) return setLoupe(false)
      if (zoomLevel() > 1.02) return fit()
      return close()
    }
    if (k === 'ArrowRight') return e.preventDefault(), step(1)
    if (k === 'ArrowLeft') return e.preventDefault(), step(-1)
    if (k === 'l' || k === 'L') return setLoupe(!loupeOn)
    if (k === 'z' || k === 'Z') return setDetail(!detailOn)
    const c = { x: innerWidth / 2, y: innerHeight / 2 }
    if (k === '+' || k === '=') return zoomAt(1.4, c.x, c.y)
    if (k === '-' || k === '_') return zoomAt(1 / 1.4, c.x, c.y)
    if (k === '0') return fit()
  })

  // pointer: click to zoom, drag to pan, pinch, double-tap, swipe to navigate
  const pts = new Map<number, { x: number; y: number }>()
  let drag: { x: number; y: number; tx: number; ty: number; moved: number; t: number; touch: boolean } | null = null
  let pinch: { d: number; w: number; cx: number; cy: number } | null = null
  let lastTap = 0
  let swipeX = 0
  stage.addEventListener('pointerdown', (e) => {
    if (!isOpen || e.button > 0) return
    const onPhoto = (e.target as HTMLElement).closest('.viewer__photo')
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY })
    stage.setPointerCapture(e.pointerId)
    if (pts.size === 2) {
      const [a, b] = [...pts.values()]
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), w: target.w, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }
      drag = null
      return
    }
    drag = { x: e.clientX, y: e.clientY, tx: target.x, ty: target.y, moved: 0, t: performance.now(), touch: e.pointerType !== 'mouse' }
    if (!onPhoto) drag.moved = -1 // backdrop press: a click there closes
  })
  stage.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId)
    if (p) {
      p.x = e.clientX
      p.y = e.clientY
    }
    if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()]
      const d = Math.hypot(a.x - b.x, a.y - b.y)
      const k = (pinch.w * (d / pinch.d)) / target.w
      zoomAt(k, pinch.cx, pinch.cy)
      return
    }
    if (drag && drag.moved >= 0) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y
      drag.moved = Math.max(drag.moved, Math.hypot(dx, dy))
      if (zoomLevel() > 1.02) {
        target.x = drag.tx + dx
        target.y = drag.ty + dy
        clampTarget()
        Object.assign(shown, { x: lerp(shown.x, target.x, 0.6), y: lerp(shown.y, target.y, 0.6) })
      } else if (drag.touch) swipeX = dx
    }
    // the loupe
    if (loupeOn && e.pointerType === 'mouse') moveLoupe(e.clientX, e.clientY)
  })
  const end = (e: PointerEvent) => {
    pts.delete(e.pointerId)
    if (pinch) {
      if (pts.size < 2) pinch = null
      return
    }
    const d = drag
    drag = null
    if (!d) return
    const now = performance.now()
    if (d.touch && zoomLevel() <= 1.02 && Math.abs(swipeX) > 60 && now - d.t < 600) {
      step(swipeX < 0 ? 1 : -1)
      swipeX = 0
      return
    }
    swipeX = 0
    if (d.moved > 6) return
    if (d.moved < 0) return // backdrop: handled by click
    if (d.touch) {
      if (now - lastTap < 300) {
        zoomLevel() > 1.02 ? fit() : zoomAt(2.5, e.clientX, e.clientY)
        lastTap = 0
      } else lastTap = now
      return
    }
    if (loupeOn) return
    zoomLevel() > 1.02 ? fit() : zoomAt(2.5, e.clientX, e.clientY)
  }
  stage.addEventListener('pointerup', end)
  stage.addEventListener('pointercancel', end)
  stage.addEventListener('wheel', (e) => {
    if (!isOpen) return
    e.preventDefault()
    zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.012 : 0.0022)), e.clientX, e.clientY)
  }, { passive: false })
  // block the photo's own click from bubbling to the "click outside closes" rule
  photo.addEventListener('click', (e) => e.stopPropagation())

  let loupeAt = { x: 0, y: 0 }
  function moveLoupe(x: number, y: number) {
    loupeAt = { x, y }
    const inside = x >= shown.x && x <= shown.x + shown.w && y >= shown.y && y <= shown.y + shown.h
    loupeEl.classList.toggle('is-on', inside && prog.value > 0.98)
    pen.hide(inside)
  }
  stage.addEventListener('pointerleave', () => {
    loupeEl.classList.remove('is-on')
    pen.hide(false)
  })

  addEventListener('resize', () => {
    if (!isOpen) return
    if (detailOn) setDetail(true)
    else if (zoomLevel() <= 1.02) Object.assign(target, fitRect())
    clampTarget()
  })

  // ---- frame ----
  onTick((now, dt) => {
    const wasAnimating = prog.value > 0 || isOpen
    if (!wasAnimating) return
    prog.tick(now)
    swap.tick(now)
    const reduced = prefersReducedMotion()
    const hl = reduced ? 0 : 70
    shown.x = follow(shown.x, target.x, dt, hl)
    shown.y = follow(shown.y, target.y, dt, hl)
    shown.w = follow(shown.w, target.w, dt, hl)
    shown.h = shown.w / ar()
    if (!isOpen && prog.value < 1) measureFrom()
    const p = prog.value
    // the flight: from the hung rect to the shown rect, with a slight lift at the midpoint
    const r = {
      x: lerp(from.x, shown.x, p),
      y: lerp(from.y, shown.y, p),
      w: lerp(from.w, shown.w, p),
      h: lerp(from.h, shown.h, p),
    }
    const s = swap.value
    const sx = (1 - s) * swapDir * 48
    photo.style.width = `${shown.w}px`
    photo.style.height = `${shown.h}px`
    photo.style.transform = `translate3d(${r.x + sx}px, ${r.y}px, 0) scale(${r.w / shown.w}, ${r.h / shown.h})`
    // the arriving piece waits for the leaving one to clear (see navigate), then settles in
    const a = Math.min(1, Math.max(0, (s - 0.42) / 0.58))
    photo.style.opacity = String(s < 1 ? a * a * (3 - 2 * a) : 1)
    el.style.setProperty('--p', p.toFixed(4))
    el.style.setProperty('--lift', (Math.sin(Math.PI * p) * (isOpen ? 1 : 0.6)).toFixed(3))
    atmosphere.dim = p
    if (loupeOn && loupeEl.classList.contains('is-on')) {
      const L = params().loupeSize
      const Z = params().loupeZoom
      const u = (loupeAt.x - shown.x) / shown.w, v = (loupeAt.y - shown.y) / shown.h
      const bw = shown.w * Z, bh = shown.h * Z
      loupeEl.style.setProperty('--ls', `${L}px`)
      loupeEl.style.transform = `translate3d(${loupeAt.x - L / 2}px, ${loupeAt.y - L / 2}px, 0)`
      const span = loupeEl.firstElementChild as HTMLElement
      span.style.backgroundSize = `${bw}px ${bh}px`
      span.style.backgroundPosition = `${L / 2 - u * bw}px ${L / 2 - v * bh}px`
    }
    if (!isOpen && p <= 0) {
      el.hidden = true
      atmosphere.dim = 0
      photo.style.transform = ''
      pen.hide(false)
      setAway(null)
      work = null
    }
  })

  // deep links
  const fromHash = () => {
    const slug = decodeURIComponent(location.hash.slice(1))
    return WORKS.some((w) => w.slug === slug) ? slug : null
  }
  addEventListener('popstate', () => {
    const slug = fromHash()
    if (slug) {
      if (!isOpen) open(slug, { push: false })
      else if (work?.slug !== slug) open(slug, { push: false })
    } else if (isOpen) {
      pushed = false
      close({ fromPop: true })
    }
  })
  addEventListener('hashchange', () => {
    const slug = fromHash()
    if (slug && !isOpen) open(slug, { push: false })
  })
  const initial = fromHash()
  if (initial) requestAnimationFrame(() => open(initial, { push: false, instant: prefersReducedMotion() }))

  return {
    open,
    close: () => close(),
    next: () => step(1),
    prev: () => step(-1),
    zoom(z: number) {
      if (!isOpen) throw new Error('no piece is open — call open(slug) first')
      const f = fitRect()
      const k = (clamp(z, 1, 4) * f.w) / target.w
      zoomAt(k, f.x + f.w / 2, f.y + f.h / 2)
    },
    loupe(on?: boolean) {
      setLoupe(on ?? !loupeOn)
      return loupeOn
    },
    state: () => ({ open: isOpen, slug: work?.slug ?? null, zoom: +zoomLevel().toFixed(2), loupe: loupeOn, progress: +prog.value.toFixed(3) }),
  }
}
