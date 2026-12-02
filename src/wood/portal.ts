import './portal.css'
import { params, onParam } from './config'
import { clamp, follow } from './ease'
import { onTick } from './loop'
import { onTheme, resolveTheme } from './theme'
import type { PortalScene } from './portalScene'

export function portalHTML() {
  return `
    <section class="wood-portal" id="wild-portal" aria-labelledby="wood-portal-title">
      <a class="wood-portal__link" href="/" aria-labelledby="wood-portal-title wood-portal-go" aria-describedby="wood-portal-description" data-cursor="Explore">
        <div class="wood-portal__copy">
          <p class="wood-portal__eyebrow">Beyond the gallery</p>
          <h2 class="wood-portal__title" id="wood-portal-title">The <em>wild</em> <br>is waiting.</h2>
          <p class="wood-portal__description" id="wood-portal-description">Follow the trails, linger by the lake, and find these pieces beside the fire.</p>
          <span class="wood-portal__go" id="wood-portal-go">Step into the wild
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h15M13 6l6 6-6 6"/></svg>
          </span>
          <span class="wood-portal__note">An interactive 3D landscape</span>
        </div>
        <div class="wood-portal__stage" aria-hidden="true">
          <svg class="wood-portal__sketch" viewBox="0 0 640 440" fill="none">
            <ellipse class="wood-portal__sketch-base" cx="320" cy="320" rx="232" ry="76"/>
            <path d="M88 310v20c0 42 104 76 232 76s232-34 232-76v-20M88 310c0 42 104 76 232 76s232-34 232-76"/>
            <path class="wood-portal__sketch-land" d="m99 302 72-76 55 21 117-140 103 146 56-23 42 69c-29 40-112 65-224 65-110 0-194-27-221-62Z"/>
            <path d="m280 182 27 9 36-32 28 9m-106 73 36-48m42-86 10 92 42 44M159 278l17-28 17 28h-13v21m276-8 20-40 20 40h-15v25"/>
            <ellipse cx="294" cy="297" rx="76" ry="22"/>
            <path d="M248 296c23 7 62 9 93 1m-15 58-7-19 19-9 10-19"/>
          </svg>
        </div>
      </a>
    </section>`
}

export function initPortal(root: HTMLElement, webgl: boolean, viewing: () => boolean) {
  const stage = root.querySelector<HTMLElement>('.wood-portal__stage')!
  const link = root.querySelector<HTMLAnchorElement>('.wood-portal__link')!
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const fine = matchMedia('(hover: hover) and (pointer: fine)')
  const events = new AbortController()
  let scene: PortalScene | null = null, canvas: HTMLCanvasElement | null = null
  let status: 'idle' | 'loading' | 'ready' | 'fallback' = webgl ? 'idle' : 'fallback'
  let visible = false, disposed = false, suspended = false, dirty = true
  let clock = 12, frozen: number | null = null, elapsed = 0, frames = 0, themeUntil = 0
  let x = 0, y = 0, tx = 0, ty = 0, lean = 0, leanTo = 0
  root.dataset.portalState = status
  const limits = () => ({
    motion: clamp(params().portalMotion, 0, 1.5),
    parallax: clamp(params().portalParallax, 0, 1.5),
    dpr: clamp(params().portalDpr, 1, 2),
  })
  function draw(dt = 0, instant = false) {
    if (!scene || status !== 'ready') return
    const p = limits(), still = reduce.matches || frozen !== null
    scene.frame(frozen ?? (reduce.matches ? 12 : clock), dt, {
      x: still ? 0 : x, y: still ? 0 : y, lean: still ? 0 : lean,
      motion: still ? 0 : p.motion, parallax: still ? 0 : p.parallax,
    }, instant || reduce.matches)
    frames++; dirty = false
  }
  function resize() {
    if (!scene) return
    scene.resize(stage.clientWidth, stage.clientHeight, Math.min(devicePixelRatio || 1, limits().dpr))
    dirty = true
  }
  function fail() {
    if (disposed || status === 'fallback') return
    status = 'fallback'
    root.dataset.portalState = status
    scene?.dispose(); scene = null
    canvas?.remove(); canvas = null
  }
  async function boot() {
    if (status !== 'idle' || disposed) return
    status = 'loading'; root.dataset.portalState = status
    try {
      const { createPortalScene } = await import('./portalScene')
      if (disposed) return
      canvas = document.createElement('canvas')
      canvas.className = 'wood-portal__canvas'
      canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); fail() }, { signal: events.signal })
      scene = createPortalScene(canvas, resolveTheme())
      stage.append(canvas)
      resize()
      status = 'ready'
      draw(0, true)
      root.dataset.portalState = status
    } catch (error) {
      console.warn('[wood] Miniature unavailable; the invitation still works.', error)
      fail()
    }
  }
  const near = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) { near.disconnect(); void boot() }
  }, { rootMargin: '480px 0px' })
  const seen = new IntersectionObserver(entries => {
    visible = entries.some(e => e.isIntersecting)
    dirty = true; elapsed = 0
  })
  near.observe(stage); seen.observe(stage)
  const sizes = new ResizeObserver(resize)
  sizes.observe(stage)
  addEventListener('resize', resize, { signal: events.signal })
  link.addEventListener('pointermove', e => {
    if (!fine.matches || reduce.matches) return
    const r = stage.getBoundingClientRect()
    tx = clamp((e.clientX - r.left) / r.width * 2 - 1, -1, 1)
    ty = clamp((e.clientY - r.top) / r.height * 2 - 1, -1, 1)
  }, { passive: true, signal: events.signal })
  link.addEventListener('pointerenter', () => { if (fine.matches) leanTo = 1 }, { signal: events.signal })
  link.addEventListener('pointerleave', () => { tx = ty = 0; leanTo = 0 }, { signal: events.signal })
  link.addEventListener('focus', () => { leanTo = 1 }, { signal: events.signal })
  link.addEventListener('blur', () => { leanTo = 0 }, { signal: events.signal })
  reduce.addEventListener('change', () => { dirty = true; tx = ty = x = y = lean = leanTo = 0 }, { signal: events.signal })
  const offTheme = onTheme(theme => {
    scene?.setTheme(theme)
    themeUntil = performance.now() + 1800
    dirty = true
  })
  const offParams = onParam(key => {
    if (!String(key).startsWith('portal')) return
    resize(); dirty = true
  })
  const stop = onTick((now, dt) => {
    if (disposed || suspended || !visible || document.hidden || viewing() || status !== 'ready') return
    const still = reduce.matches || frozen !== null
    const moving = !still && (limits().motion > 0 || Math.abs(tx - x) + Math.abs(ty - y) + Math.abs(lean - leanTo) > 0.001)
    if (!moving && !dirty && now > themeUntil) return
    if (!still) clock += dt / 1000 * limits().motion
    elapsed += dt
    if (!dirty && elapsed < 1000 / (fine.matches ? 30 : 24)) return
    x = follow(x, tx, elapsed, 160); y = follow(y, ty, elapsed, 160); lean = follow(lean, leanTo, elapsed, 100)
    draw(elapsed)
    elapsed = 0
  })
  function dispose() {
    if (disposed) return
    disposed = true
    events.abort(); near.disconnect(); seen.disconnect(); sizes.disconnect()
    offTheme(); offParams(); stop()
    scene?.dispose(); scene = null
  }
  addEventListener('pagehide', e => { suspended = true; if (!e.persisted) dispose() }, { signal: events.signal })
  addEventListener('pageshow', () => { suspended = false; dirty = true; resize() }, { signal: events.signal })
  return {
    state: () => ({ status, visible, running: status === 'ready' && visible && !document.hidden && !viewing() && !suspended
      && !reduce.matches && frozen === null && limits().motion > 0,
      reducedMotion: reduce.matches, frozen, frames, time: clock, theme: resolveTheme(), href: link.getAttribute('href'),
      ...scene?.info() }),
    enter: () => link.click(),
    freeze(t: number | null) {
      if (t !== null && (!Number.isFinite(t) || t < 0)) throw new Error('Portal time must be a non-negative number or null')
      frozen = t; dirty = true
      if (visible && !document.hidden && !viewing()) draw(0, true)
    },
    dispose,
  }
}
