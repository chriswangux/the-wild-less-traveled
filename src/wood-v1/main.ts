/**
 * Wood — Pyrography Art Showcase
 * Orchestrator: renders all HTML sections, initializes modules.
 */

import './style.css';
import { initWoodgrain } from './woodgrain';
import { initScrollReveals, initParallax, initNavScroll } from './motion';
import { initGallery } from './gallery';
import { initDesignPanel, getConfig, type LayoutMode } from './design-panel';
import { initCursor } from './cursor';

// ─── Theme ───

type Mode = 'dark' | 'light' | 'system';

function getPreferredMode(): Mode {
  return (localStorage.getItem('twlt-theme') as Mode) || 'light';
}

function applyMode(mode: Mode): void {
  const resolved = mode === 'system'
    ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
    : mode;
  document.documentElement.setAttribute('data-mode', resolved);
  localStorage.setItem('twlt-theme', mode);
}

function cycleMode(): void {
  const order: Mode[] = ['dark', 'light', 'system'];
  const current = getPreferredMode();
  const next = order[(order.indexOf(current) + 1) % order.length];
  applyMode(next);
  updateThemeIcon(next);
  // Re-render woodgrain for correct palette
  initWoodgrain();
}

function updateThemeIcon(mode: Mode): void {
  const btn = document.querySelector('.nav__theme-toggle');
  if (!btn) return;
  const icons: Record<Mode, string> = {
    dark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,
    light: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>`,
    system: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>`,
  };
  btn.innerHTML = icons[mode];
}

// ─── Placeholder works ───

interface Work {
  title: string;
  medium: string;
  dimensions: string;
  image?: string;
}

const WORKS: Work[] = [
  { title: 'To Wild', medium: 'Basswood panel', dimensions: '10 x 14 in', image: '/wood/images/To-Wild.jpeg' },
  { title: 'Walk in the Woods', medium: 'Basswood panel', dimensions: '10 x 14 in', image: '/wood/images/walk-in-the-woods.jpeg' },
  { title: 'The Raven', medium: 'Live-edge slab', dimensions: '12 x 8 in', image: '/wood/images/raven.jpeg' },
  { title: 'The Drummer', medium: 'Birch panel', dimensions: '8 x 12 in', image: '/wood/images/drummer.jpeg' },
  { title: 'Bush Pilot', medium: 'Birch panel', dimensions: '8 x 12 in', image: '/wood/images/IMG_7487.jpg_202603281459.jpeg' },
];

// ─── Render ───

function render(): void {
  const app = document.getElementById('app');
  if (!app) return;

  app.innerHTML = `
    <!-- Nav -->
    <nav class="nav">
      <a href="/wood/" class="nav__brand">The Wild Less Traveled</a>
      <div class="nav__links">
        <a href="/" class="nav__link">Home</a>
        <button class="nav__view-toggle" aria-label="Toggle view">
          <svg class="nav__view-icon nav__view-icon--staggered" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.2">
            <rect x="1" y="1" width="16" height="6" rx="1"/><rect x="1" y="11" width="16" height="6" rx="1"/>
          </svg>
          <svg class="nav__view-icon nav__view-icon--grid" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.2">
            <rect x="1" y="1" width="7" height="7" rx="1"/><rect x="10" y="1" width="7" height="7" rx="1"/><rect x="1" y="10" width="7" height="7" rx="1"/><rect x="10" y="10" width="7" height="7" rx="1"/>
          </svg>
        </button>
        <button class="nav__theme-toggle" aria-label="Toggle theme"></button>
      </div>
    </nav>

    <!-- Hero -->
    <section class="hero">
      <h1 class="hero__title">Reverence for Wood</h1>
      <p class="hero__subtitle">Pyrography by Chris Wang</p>
      <div class="hero__rule"></div>
      <p class="hero__tagline">Burning stories into wood, one line at a time</p>
      <div class="hero__scroll">
        <span class="hero__scroll-text">Scroll</span>
        <div class="hero__scroll-line"></div>
      </div>
    </section>

    <!-- Gallery -->
    <section class="section">
      <p class="section__label reveal">Selected Works</p>
      <div class="gallery">
        ${WORKS.map((work, i) => `
          <div class="gallery-piece" data-index="${i}">
            <article class="gallery-card">
              ${work.image
                ? `<img class="gallery-card__image" src="${work.image}" alt="${work.title}" loading="lazy" />`
                : `<canvas class="gallery-card__woodgrain" aria-hidden="true"></canvas>`
              }
              <div class="gallery-card__inner">
                <h3 style="font-family:'Cormorant Garamond',Georgia,serif;font-weight:400;font-size:22px;color:var(--text-primary);margin-bottom:4px">${work.title}</h3>
                <p style="font-family:'JetBrains Mono',monospace;font-weight:300;font-size:11px;color:var(--text-muted);letter-spacing:0.06em">${work.medium} &middot; ${work.dimensions}</p>
              </div>
            </article>
            <div class="gallery-piece__info">
              <p class="gallery-piece__number gallery-piece__stagger">${String(i + 1).padStart(2, '0')}</p>
              <h3 class="gallery-piece__title gallery-piece__stagger">${work.title}</h3>
              <p class="gallery-piece__medium gallery-piece__stagger">${work.medium}</p>
              <p class="gallery-piece__dims gallery-piece__stagger">${work.dimensions}</p>
            </div>
          </div>
        `).join('')}
      </div>
    </section>

    <!-- Process -->
    <section class="section">
      <p class="section__label reveal">The Craft</p>
      <div class="process">
        <div class="process__text reveal delay-1">
          <p>Pyrography is the art of decorating wood with burn marks. Using a heated metal tip,
          each line is drawn by hand — controlling temperature, pressure, and speed to create
          tonal variation from pale gold to deep umber.</p>
          <p>Unlike paint or ink, every mark is permanent from the moment it touches the surface.
          There is no undo, no eraser. The wood grain becomes part of the composition, its natural
          patterns weaving through the design like a collaborator.</p>
        </div>
        <div class="reveal delay-2">
          <p class="process__sidebar-title">Tools &amp; Materials</p>
          <ul class="process__list">
            <li>Colwood Detailer woodburning unit</li>
            <li>Interchangeable wire-nib tips</li>
            <li>Basswood &amp; birch panels</li>
            <li>Graphite transfer paper</li>
            <li>Fine-grit sandpaper (320+)</li>
            <li>Tung oil finish</li>
          </ul>
        </div>
      </div>
    </section>

    <!-- About -->
    <section class="section">
      <p class="section__label reveal">About</p>
      <div class="about reveal delay-1">
        <div class="about__text">
          <p>I came to pyrography through a love of both drawing and woodworking — it sits
          at the intersection of patience and precision, where every stroke is a small commitment.</p>
          <p>These pieces explore natural forms — landscapes, botanicals, textures found on
          trails and in forests. Each one takes between 20 and 60 hours to complete.</p>
        </div>
        <p class="about__quote">"The grain remembers what the flame forgets."</p>
      </div>
    </section>

    <!-- Footer -->
    <footer class="site-footer">
      <p class="site-footer__title">The Wild Less Traveled</p>
      <p class="site-footer__credit">Directed by Chris Wang<br>Made by Claude Code</p>
    </footer>

    <!-- Lightbox -->
    <div class="lightbox" id="lightbox">
      <div class="lightbox__content">
        <button class="lightbox__close" aria-label="Close">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M18 6L6 18M6 6l12 12"/></svg>
        </button>
        <button class="lightbox__nav lightbox__nav--prev" aria-label="Previous">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M15 18l-6-6 6-6"/></svg>
        </button>
        <button class="lightbox__nav lightbox__nav--next" aria-label="Next">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M9 18l6-6-6-6"/></svg>
        </button>
        <img class="lightbox__image" src="" alt="" />
        <div class="lightbox__caption">
          <p class="lightbox__title"></p>
          <p class="lightbox__meta"></p>
        </div>
      </div>
    </div>
  `;
}

// ─── Init ───

function init(): void {
  // Apply saved theme
  const mode = getPreferredMode();
  applyMode(mode);

  // Render DOM
  render();

  // Theme toggle
  updateThemeIcon(mode);
  document.querySelector('.nav__theme-toggle')?.addEventListener('click', cycleMode);

  // View toggle
  updateViewIcon(getConfig().layout);
  document.querySelector('.nav__view-toggle')?.addEventListener('click', () => {
    const cfg = getConfig();
    const next: LayoutMode = cfg.layout === 'staggered' ? 'grid' : 'staggered';
    cfg.layout = next;
    localStorage.setItem('twlt-design-config', JSON.stringify(cfg));
    updateViewIcon(next);
    // Re-apply layout
    const gallery = document.querySelector('.gallery');
    if (gallery) {
      gallery.classList.toggle('gallery--grid', next === 'grid');
      gallery.classList.toggle('gallery--staggered', next === 'staggered');
    }
    document.querySelectorAll<HTMLElement>('.gallery-piece__info').forEach((el) => {
      el.style.display = cfg.showInfo && next === 'staggered' ? '' : 'none';
    });
    initGallery();
  });

  // Procedural background
  initWoodgrain();

  // Render mini wood grains in gallery card canvases
  renderCardGrains();

  // Motion
  initScrollReveals();
  initParallax();
  initNavScroll();

  // Gallery interactions
  initGallery();

  // Lightbox
  initLightbox();

  // Custom cursor
  initCursor();

  // Design panel (Cmd+Shift+D)
  initDesignPanel(() => {
    // Re-init gallery when config changes (layout mode, animation params)
    initGallery();
  });
}

/** Render small wood grain texture into each gallery card canvas */
function renderCardGrains(): void {
  const canvases = document.querySelectorAll<HTMLCanvasElement>('.gallery-card__woodgrain');
  canvases.forEach((canvas) => {
    const parent = canvas.parentElement;
    if (!parent) return;

    const rect = parent.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio, 2);
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    canvas.style.width = '100%';
    canvas.style.height = '100%';

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    const w = rect.width;
    const h = rect.height;
    const isDark = document.documentElement.getAttribute('data-mode') !== 'light';
    const grainColor = isDark ? 'rgba(200, 160, 100,' : 'rgba(100, 80, 40,';

    // Random seed offset per card
    const seed = Math.random() * 1000;

    for (let i = 0; i < Math.floor(h / 4); i++) {
      const y = (i / Math.floor(h / 4)) * h;
      const opacity = 0.04 + Math.random() * 0.05;
      const amplitude = 1 + Math.sin((i + seed) * 0.03) * 1.5;
      const frequency = 0.005 + Math.sin((i + seed) * 0.007) * 0.002;

      ctx.beginPath();
      ctx.strokeStyle = `${grainColor} ${opacity})`;
      ctx.lineWidth = 0.5;

      for (let x = 0; x <= w; x += 3) {
        const dy = Math.sin(x * frequency + (i + seed) * 0.12) * amplitude;
        if (x === 0) ctx.moveTo(x, y + dy);
        else ctx.lineTo(x, y + dy);
      }
      ctx.stroke();
    }
  });
}

function updateViewIcon(layout: LayoutMode): void {
  const staggeredIcon = document.querySelector('.nav__view-icon--staggered') as HTMLElement | null;
  const gridIcon = document.querySelector('.nav__view-icon--grid') as HTMLElement | null;
  if (staggeredIcon) staggeredIcon.style.display = layout === 'staggered' ? 'none' : 'block';
  if (gridIcon) gridIcon.style.display = layout === 'grid' ? 'none' : 'block';
}

// ─── Lightbox ───

function initLightbox(): void {
  const lightbox = document.getElementById('lightbox')!;
  if (!lightbox) return;

  const img = lightbox.querySelector<HTMLImageElement>('.lightbox__image')!;
  const title = lightbox.querySelector<HTMLElement>('.lightbox__title')!;
  const meta = lightbox.querySelector<HTMLElement>('.lightbox__meta')!;
  const closeBtn = lightbox.querySelector<HTMLElement>('.lightbox__close')!;
  const prevBtn = lightbox.querySelector<HTMLElement>('.lightbox__nav--prev')!;
  const nextBtn = lightbox.querySelector<HTMLElement>('.lightbox__nav--next')!;

  let currentIndex = 0;
  // Only works with images are lightbox-able
  const imageWorks = WORKS.filter((w) => w.image);

  function show(index: number): void {
    currentIndex = ((index % imageWorks.length) + imageWorks.length) % imageWorks.length;
    const work = imageWorks[currentIndex];
    img.src = work.image!;
    img.alt = work.title;
    title.textContent = work.title;
    meta.textContent = `${work.medium} \u00B7 ${work.dimensions}`;
    lightbox.classList.add('lightbox--open');
    document.body.style.overflow = 'hidden';
  }

  function close(): void {
    lightbox.classList.remove('lightbox--open');
    document.body.style.overflow = '';
  }

  // Card clicks open lightbox
  const pieces = document.querySelectorAll<HTMLElement>('.gallery-piece');
  pieces.forEach((piece) => {
    const card = piece.querySelector('.gallery-card');
    if (!card) return;
    card.addEventListener('click', () => {
      const idx = parseInt(piece.dataset.index || '0', 10);
      const work = WORKS[idx];
      const imageIdx = imageWorks.indexOf(work);
      if (imageIdx >= 0) show(imageIdx);
    });
  });

  closeBtn.addEventListener('click', (e) => { e.stopPropagation(); close(); });
  prevBtn.addEventListener('click', (e) => { e.stopPropagation(); show(currentIndex - 1); });
  nextBtn.addEventListener('click', (e) => { e.stopPropagation(); show(currentIndex + 1); });

  // Click backdrop to close
  lightbox.addEventListener('click', (e) => {
    if (e.target === lightbox) close();
  });

  // Keyboard navigation
  document.addEventListener('keydown', (e) => {
    if (!lightbox.classList.contains('lightbox--open')) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowLeft') show(currentIndex - 1);
    if (e.key === 'ArrowRight') show(currentIndex + 1);
  });
}

// Listen for system theme changes
window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
  if (getPreferredMode() === 'system') {
    applyMode('system');
    initWoodgrain();
  }
});

document.addEventListener('DOMContentLoaded', init);
