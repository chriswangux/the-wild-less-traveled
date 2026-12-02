// Reverence for Wood — "The Burning Room".
// A candlelit room of burned wood: each piece hangs in its own pool of light on a living wall of
// basswood (light) or charred walnut (dark), and burns in from its placeholder the way a pen tip
// draws it. This file renders the page from data.ts, runs the entrance, and exposes window.__wood.
import './style.css'
import { COPY, WORKS } from './data'
import { initConfig, params, setParam, onParam, DEFAULTS, type Params } from './config'
import { initTheme, setTheme, themeMode, resolveTheme, type ThemeMode } from './theme'
import { initAtmosphere } from './atmosphere'
import { initPen } from './cursor'
import { galleryHTML, initGallery } from './gallery'
import { viewerHTML, initViewer } from './viewer'
import { initScroll } from './scroll'
import { splitBurn } from './textburn'
import { buildRings } from './rings'
import { onTick } from './loop'
import { clamp, prefersReducedMotion } from './ease'
import type { Slabs } from './slabs3d'
import { mountLogo, isLogo, LOGOS, DEFAULT_LOGO, type LogoId, type MountedLogo } from './logo'
import { portalHTML, initPortal } from './portal'

// Checked here, inline, so three.js stays out of the first chunk: the boards are a lazy upgrade.
function canBoard() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2')
    gl?.getExtension('WEBGL_lose_context')?.loseContext()
    return !!gl
  } catch {
    return false
  }
}

const ICON = {
  staggered: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="2.5" width="9" height="6.5" rx="1"/><rect x="8.5" y="11" width="9" height="6.5" rx="1"/></svg>',
  grid: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="2.5" width="6.5" height="6.5" rx="1"/><rect x="11" y="2.5" width="6.5" height="6.5" rx="1"/><rect x="2.5" y="11" width="6.5" height="6.5" rx="1"/><rect x="11" y="11" width="6.5" height="6.5" rx="1"/></svg>',
  light: '<svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="10" cy="10" r="3.4"/><path d="M10 2.2v1.8M10 16v1.8M2.2 10h1.8M16 10h1.8M4.5 4.5l1.3 1.3M14.2 14.2l1.3 1.3M4.5 15.5l1.3-1.3M14.2 5.8l1.3-1.3"/></svg>',
  dark: '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M16.4 12.6A6.8 6.8 0 0 1 7.4 3.6a6.8 6.8 0 1 0 9 9z"/></svg>',
  system: '<svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2.5" y="3.5" width="15" height="10" rx="1.4"/><path d="M7 17h6M10 13.5V17"/></svg>',
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')

function render(app: HTMLElement) {
  const head = (id: string, label: string) =>
    `<header class="sec-head rv"><h2 class="sec-head__label" id="${id}-h">${esc(label)}</h2><span class="sec-head__rule" aria-hidden="true"></span></header>`
  app.innerHTML = `
  <a class="skip" href="#works">Skip to the works</a>
  <header class="nav">
    <a class="nav__brand" href="/wood/" aria-label="${esc(COPY.brand)}"></a>
    <div class="nav__right">
      <a class="nav__link" href="/">${COPY.home}</a>
      <div class="seg" role="group" aria-label="Layout">
        <button type="button" data-layout-set="staggered" aria-label="Staggered layout" title="Staggered">${ICON.staggered}<span class="seg__label">Staggered</span></button>
        <button type="button" data-layout-set="grid" aria-label="Grid layout" title="Grid">${ICON.grid}<span class="seg__label">Grid</span></button>
      </div>
      <div class="seg" role="group" aria-label="Theme">
        <button type="button" data-theme-set="light" aria-label="Light theme" title="Light">${ICON.light}<span class="seg__label">Light</span></button>
        <button type="button" data-theme-set="dark" aria-label="Dark theme" title="Dark">${ICON.dark}<span class="seg__label">Dark</span></button>
        <button type="button" data-theme-set="system" aria-label="System theme" title="System">${ICON.system}<span class="seg__label">System</span></button>
      </div>
    </div>
  </header>
  <main id="main">
    <section class="hero" aria-labelledby="hero-title">
      <div class="hero__inner">
        <h1 class="hero__title" id="hero-title">${esc(COPY.title)}</h1>
        <p class="hero__byline">${esc(COPY.byline)}</p>
        <span class="hero__rule" aria-hidden="true"><i></i></span>
        <p class="hero__tagline">${COPY.tagline.split(' ').map((w, i) => `<span style="--i:${i}">${esc(w)}</span>`).join(' ')}</p>
      </div>
      <a class="hero__cue" href="#works"><span>${COPY.scroll}</span><i aria-hidden="true"></i></a>
    </section>
    <section class="works" id="works" aria-labelledby="works-h">
      ${head('works', COPY.works)}
      ${galleryHTML()}
    </section>
    <section class="craft" id="craft" aria-labelledby="craft-h">
      ${head('craft', COPY.craft)}
      <div class="craft__grid">
        <figure class="craft__rings rv" aria-hidden="true"></figure>
        <div class="craft__text">
          ${COPY.craftBody.map((p, i) => `<p class="rv" style="--i:${i}">${esc(p)}</p>`).join('')}
          <div class="tools rv" style="--i:2">
            <h3 class="tools__title">${esc(COPY.tools)}</h3>
            <ul class="tools__list">${COPY.toolsList.map((t, i) => `<li class="rv" style="--i:${i + 3}">${esc(t)}</li>`).join('')}</ul>
          </div>
        </div>
      </div>
    </section>
    <section class="about" id="about" aria-labelledby="about-h">
      ${head('about', COPY.about)}
      <div class="about__text">
        ${COPY.aboutBody.map((p, i) => `<p class="rv" style="--i:${i}">${esc(p)}</p>`).join('')}
      </div>
    </section>
    ${portalHTML()}
  </main>
  <footer class="foot">
    <p class="foot__title" role="img" aria-label="${esc(COPY.footerTitle)}"></p>
    <p class="foot__credit">${COPY.footerCredit.map(esc).join('<br />')}</p>
  </footer>`
  document.body.insertAdjacentHTML('beforeend', viewerHTML())
}

function syncLayoutButtons(l: string) {
  document.querySelectorAll<HTMLButtonElement>('[data-layout-set]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.layoutSet === l)))
}

function main() {
  initConfig()
  const html = document.documentElement
  const app = document.getElementById('app')!
  // boards in 3D need WebGL2; decided before the first paint so only one picture of each piece loads
  const gl2 = canBoard()
  const boardsWanted = () => gl2 && params().slabs === 'on' && !slabsLost
  let slabsLost = false
  html.classList.toggle('has-slabs', boardsWanted())
  render(app)
  initTheme()
  const atmosphere = initAtmosphere(document.getElementById('wall') as HTMLCanvasElement)
  const pen = initPen()
  let slabs: Slabs | null = null
  let slabsResolve: (s: Slabs | null) => void = () => {}
  const slabsComing = new Promise<Slabs | null>((r) => (slabsResolve = r))
  const gallery = initGallery(app, slabsComing)
  syncLayoutButtons(params().layout)
  onParam((k, p) => k === 'layout' && syncLayoutButtons(p.layout))
  app.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-layout-set]')
    if (b) gallery.setLayout(b.dataset.layoutSet as 'staggered' | 'grid')
  })

  // the room's furniture
  const rings = buildRings()
  app.querySelector('.craft__rings')!.appendChild(rings.svg)
  const title = splitBurn(app.querySelector<HTMLElement>('.hero__title')!)
  app.querySelector('.hero__title .bw[data-t="for"]')?.classList.add('is-it')

  const viewer = initViewer({
    root: document.body,
    app,
    atmosphere,
    pen,
    frameOf: gallery.frameOf,
    reveal: (slug) => gallery.reveal(slug),
    slabReady: (slug) => !!slabs?.ready(slug) && !!app.querySelector(`[data-piece="${slug}"].is-3d`),
  })

  // ---- the boards: three.js arrives after the room is up, and every piece upgrades in place ----
  const loadSlabs = async () => {
    if (slabs || !boardsWanted()) return slabsResolve(slabs)
    try {
      const m = await import('./slabs3d')
      if (!boardsWanted()) return slabsResolve(null)
      slabs = m.initSlabs({
        app,
        viewer: document.querySelector<HTMLElement>('.viewer')!,
        flight: () => viewer.flight(),
        onLost: () => {
          slabsLost = true
          html.classList.remove('has-slabs')
          gallery.attachSlabs(null)
        },
      })
      gallery.attachSlabs(slabs)
      slabsResolve(slabs)
    } catch (err) {
      console.warn('[wood] 3D boards unavailable, keeping the photographs', err)
      slabsLost = true
      html.classList.remove('has-slabs')
      slabsResolve(null)
    }
  }
  if (boardsWanted()) {
    const idle = (window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback
    idle ? idle(loadSlabs, { timeout: 600 }) : setTimeout(loadSlabs, 200)
  } else slabsResolve(null)
  onParam((k, p) => {
    if (k !== 'slabs') return
    const on = p.slabs === 'on' && gl2 && !slabsLost
    html.classList.toggle('has-slabs', on)
    slabs?.setEnabled(on)
    if (on && !slabs) loadSlabs()
    gallery.attachSlabs(on ? slabs : null)
    if (viewer.state().open) viewer.setMode(on ? 'panel' : 'studio')
  })
  // open from the wall, with the flight
  app.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('.piece__frame, .piece__view')
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return
    e.preventDefault()
    viewer.open(a.closest<HTMLElement>('.piece')!.dataset.piece!)
  })

  // ---- entrance: absolute time from arrival, hurried (never skipped) by any intent to move on ----
  const S = () => (prefersReducedMotion() ? 0 : params().motionScale)
  const STEPS: [number, string][] = [
    [1050, 'e-byline'],
    [1650, 'e-tag'],
    [2050, 'e-nav'],
    [2350, 'e-cue'],
  ]
  let elapsed = 0
  let rate = 1
  let done = false
  // ---- the mark: burned in when the nav arrives, again in the footer the first time it is reached ----
  const navBrand = app.querySelector<HTMLElement>('.nav__brand')!
  const footBrand = app.querySelector<HTMLElement>('.foot__title')!
  const logoId = (): LogoId => (isLogo(params().logo) ? (params().logo as LogoId) : DEFAULT_LOGO)
  const logoSpeed = () => rate / Math.max(0.05, S() || 1)
  let navLogo: MountedLogo = mountLogo(navBrand, logoId(), { animate: true, delay: 1e7, speed: logoSpeed })
  let footLogo: MountedLogo = mountLogo(footBrand, logoId(), { animate: true, delay: 1e7, speed: logoSpeed })
  let footSeen = false
  const footIO = new IntersectionObserver((es) => {
    if (!es.some((e) => e.isIntersecting) || footSeen) return
    footSeen = true
    footLogo.replay(120)
    footIO.disconnect()
  }, { threshold: 0.6 })
  footIO.observe(footBrand)
  const setLogo = (id: LogoId, replay = true) => {
    navLogo.destroy()
    footLogo.destroy()
    navLogo = mountLogo(navBrand, id, { animate: replay, speed: logoSpeed })
    footLogo = mountLogo(footBrand, id, { animate: replay && footSeen, delay: replay && footSeen ? 0 : 1e7, speed: logoSpeed })
  }
  onParam((k, p) => k === 'logo' && isLogo(p.logo) && p.logo !== navLogo.id && setLogo(p.logo as LogoId))
  let navBurnt = false
  const burnNav = (instant: boolean) => {
    if (navBurnt) return
    navBurnt = true
    if (instant) navLogo.finish()
    else navLogo.replay(0)
  }
  const hurry = () => (rate = 4)
  addEventListener('wheel', hurry, { passive: true, once: true })
  addEventListener('touchmove', hurry, { passive: true, once: true })
  addEventListener('keydown', hurry, { once: true })
  const skip = WORKS.some((w) => `#${w.slug}` === location.hash) || scrollY > innerHeight * 0.5
  const finishEntrance = () => {
    done = true
    title.seek(1)
    STEPS.forEach(([, c]) => html.classList.add(c))
    burnNav(true)
    html.style.setProperty('--rule', '1')
    html.classList.add('e-done')
  }
  const fontsReady = Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1200))])
  fontsReady.then(() => {
    html.classList.add('e-start')
    if (skip || S() === 0) return finishEntrance()
    const stop = onTick((_now, dt) => {
      if (done) return stop()
      elapsed += (dt * rate) / S()
      title.seek(clamp((elapsed - 150) / 1150))
      html.style.setProperty('--rule', clamp((elapsed - 1250) / 650).toFixed(3))
      for (const [t, c] of STEPS) if (elapsed >= t) html.classList.add(c)
      if (elapsed >= 1900) burnNav(false)
      if (elapsed >= 2700) {
        finishEntrance()
        stop()
      }
    })
  })

  initScroll({ root: app, atmosphere, rings, entranceDone: () => done })
  const portal = initPortal(app.querySelector<HTMLElement>('#wild-portal')!, gl2, () => viewer.state().open)

  // ---- agent parity: everything a visitor can do ----
  const api = {
    portal: { state: portal.state, enter: portal.enter, freeze: portal.freeze },
    pieces: () =>
      WORKS.map((w, i) => ({
        n: i + 1,
        slug: w.slug,
        title: w.title,
        medium: w.medium,
        dimensions: w.dimensions,
        pixels: { w: w.image.w, h: w.image.h },
        board: { w: w.panel.w, h: w.panel.h, liveEdges: w.panel.live },
        link: `/wood/#${w.slug}`,
      })),
    open: (slug: string) => viewer.open(slug),
    close: () => viewer.close(),
    next: () => viewer.next(),
    prev: () => viewer.prev(),
    zoom: (z: number) => viewer.zoom(z),
    loupe: (on?: boolean) => viewer.loupe(on),
    /** in the viewer: the lifted board ('panel') or the full studio photograph ('studio') */
    viewMode: () => viewer.mode(),
    setViewMode: (m: 'panel' | 'studio') => viewer.setMode(m),
    /** phones: turn the board with the device (asks for motion permission where the OS requires it) */
    tilt: (on?: boolean) => viewer.tilt(on),
    /** the 3D boards: on/off, which are loaded, fps, render DPR */
    boards: () => (slabs ? slabs.state() : { ok: false, enabled: false, wanted: boardsWanted(), webgl2: gl2 }),
    setBoards: (on: boolean) => setParam('slabs', on ? 'on' : 'off'),
    layout: () => gallery.layout(),
    setLayout: (l: 'staggered' | 'grid') => gallery.setLayout(l),
    theme: () => ({ mode: themeMode(), resolved: resolveTheme() }),
    setTheme: (m: ThemeMode) => setTheme(m),
    params: () => ({ ...params() }),
    defaults: () => ({ ...DEFAULTS }),
    set: <K extends keyof Params>(key: K, value: Params[K]) => setParam(key, value),
    panel: (open?: boolean) => {
      const dc = window.DesignController
      if (!dc) return false
      if (open === undefined || open !== dc.isOpen()) dc.toggle()
      return dc.isOpen()
    },
    skipEntrance: () => finishEntrance(),
    /** the drawn mark: which exploration is showing, the choices, and switching (burns it in again) */
    logo: () => navLogo.id,
    logos: () => LOGOS.map(({ id, name, line }) => ({ id, name, line })),
    setLogo: (id: LogoId) => (isLogo(id) ? (setParam('logo', id), true) : false),
    replayLogo: () => (navLogo.replay(0), footSeen && footLogo.replay(0), true),
    burnAll: () => gallery.burnAll(),
    state: () => ({
      viewer: viewer.state(),
      layout: gallery.layout(),
      theme: themeMode(),
      resolvedTheme: resolveTheme(),
      entranceDone: done,
      webgl: atmosphere.ok,
      boards: html.classList.contains('has-slabs'),
      boards3d: Array.from(app.querySelectorAll<HTMLElement>('.piece.is-3d')).map((li) => li.dataset.piece),
      reducedMotion: prefersReducedMotion(),
      scrollY: Math.round(scrollY),
      burnt: Array.from(app.querySelectorAll<HTMLElement>('.piece.is-burnt')).map((li) => li.dataset.piece),
    }),
  }
  ;(window as unknown as { __wood: typeof api }).__wood = api
}

main()
