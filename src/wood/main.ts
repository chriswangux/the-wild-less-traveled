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
    <a class="nav__brand" href="/wood/">${esc(COPY.brand)}</a>
    <div class="nav__right">
      <a class="nav__link" href="/">${COPY.home}</a>
      <div class="seg" role="group" aria-label="Layout">
        <button type="button" data-layout-set="staggered" aria-label="Staggered layout" title="Staggered">${ICON.staggered}</button>
        <button type="button" data-layout-set="grid" aria-label="Grid layout" title="Grid">${ICON.grid}</button>
      </div>
      <div class="seg" role="group" aria-label="Theme">
        <button type="button" data-theme-set="light" aria-label="Light theme" title="Light">${ICON.light}</button>
        <button type="button" data-theme-set="dark" aria-label="Dark theme" title="Dark">${ICON.dark}</button>
        <button type="button" data-theme-set="system" aria-label="System theme" title="System">${ICON.system}</button>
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
      <blockquote class="quote"><p class="quote__text">${esc(COPY.quote.replace(/^"/, '\u201C').replace(/"$/, '\u201D'))}</p></blockquote>
    </section>
  </main>
  <footer class="foot">
    <p class="foot__title">${esc(COPY.footerTitle)}</p>
    <p class="foot__credit">${COPY.footerCredit.map(esc).join('<br />')}</p>
  </footer>`
  document.body.insertAdjacentHTML('beforeend', viewerHTML())
}

function syncLayoutButtons(l: string) {
  document.querySelectorAll<HTMLButtonElement>('[data-layout-set]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.layoutSet === l)))
}

function main() {
  initConfig()
  const app = document.getElementById('app')!
  render(app)
  initTheme()
  const atmosphere = initAtmosphere(document.getElementById('wall') as HTMLCanvasElement)
  const pen = initPen()
  const gallery = initGallery(app)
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
  const quote = splitBurn(app.querySelector<HTMLElement>('.quote__text')!)

  const viewer = initViewer({
    root: document.body,
    app,
    atmosphere,
    pen,
    frameOf: gallery.frameOf,
    reveal: (slug) => {
      const li = app.querySelector<HTMLElement>(`[data-piece="${slug}"]`)
      if (li && !li.classList.contains('is-burnt')) {
        li.querySelector('canvas.burn')?.remove()
        li.classList.remove('is-burning', 'is-waiting')
        li.classList.add('is-burnt', 'is-lit')
      }
    },
  })
  // open from the wall, with the flight
  app.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('.piece__frame')
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return
    e.preventDefault()
    viewer.open(a.closest<HTMLElement>('.piece')!.dataset.piece!)
  })

  // ---- entrance: absolute time from arrival, hurried (never skipped) by any intent to move on ----
  const html = document.documentElement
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
  const hurry = () => (rate = 4)
  addEventListener('wheel', hurry, { passive: true, once: true })
  addEventListener('touchmove', hurry, { passive: true, once: true })
  addEventListener('keydown', hurry, { once: true })
  const skip = WORKS.some((w) => `#${w.slug}` === location.hash) || scrollY > innerHeight * 0.5
  const finishEntrance = () => {
    done = true
    title.seek(1)
    STEPS.forEach(([, c]) => html.classList.add(c))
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
      if (elapsed >= 2700) {
        finishEntrance()
        stop()
      }
    })
  })

  initScroll({ root: app, atmosphere, rings, quote, entranceDone: () => done })

  // ---- agent parity: everything a visitor can do ----
  const api = {
    pieces: () =>
      WORKS.map((w, i) => ({
        n: i + 1,
        slug: w.slug,
        title: w.title,
        medium: w.medium,
        dimensions: w.dimensions,
        pixels: { w: w.image.w, h: w.image.h },
        link: `/wood/#${w.slug}`,
      })),
    open: (slug: string) => viewer.open(slug),
    close: () => viewer.close(),
    next: () => viewer.next(),
    prev: () => viewer.prev(),
    zoom: (z: number) => viewer.zoom(z),
    loupe: (on?: boolean) => viewer.loupe(on),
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
    burnAll: () => gallery.burnAll(),
    state: () => ({
      viewer: viewer.state(),
      layout: gallery.layout(),
      theme: themeMode(),
      resolvedTheme: resolveTheme(),
      entranceDone: done,
      webgl: atmosphere.ok,
      reducedMotion: prefersReducedMotion(),
      scrollY: Math.round(scrollY),
      burnt: Array.from(app.querySelectorAll<HTMLElement>('.piece.is-burnt')).map((li) => li.dataset.piece),
    }),
  }
  ;(window as unknown as { __wood: typeof api }).__wood = api
}

main()
