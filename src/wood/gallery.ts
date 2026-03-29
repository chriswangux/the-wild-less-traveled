/**
 * Scroll-driven perspective reveal + 3D mouse hover on cards.
 *
 * Scroll dampening via lerped scroll position in rAF loop.
 * Per-piece stagger with individual child element timing.
 * Hover tilt + cinematic sibling blur.
 */

import { getConfig } from './design-panel';

let rafId: number | null = null;

// Per-card hover state (smoothly interpolated in the rAF loop)
const hoverState = new Map<HTMLElement, { targetRx: number; targetRy: number; rx: number; ry: number; active: boolean; scale: number }>();

export function initGallery(): void {
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }

  const pieces = document.querySelectorAll<HTMLElement>('.gallery-piece');
  if (!pieces.length) return;

  const cfg = getConfig();

  // Init hover state for each card
  pieces.forEach((piece) => {
    const card = piece.querySelector<HTMLElement>('.gallery-card');
    if (card && !hoverState.has(card)) {
      hoverState.set(card, { targetRx: 0, targetRy: 0, rx: 0, ry: 0, active: false, scale: 1 });
    }
  });

  const isGrid = cfg.layout === 'grid';

  // Per-piece 3D seeds — subtler in grid mode
  const perPiece = Array.from(pieces).map((_, i) => {
    const sign = i % 2 === 0 ? 1 : -1;
    const gridScale = isGrid ? 0.5 : 1; // subtler transforms in grid
    return {
      rotateX: (3 + (i % 3) * 0.5) * gridScale,
      rotateY: sign * (5 + (i % 3)) * gridScale,
      rotateZ: sign * (1 + (i % 2) * 0.5) * gridScale,
      translateX: sign * -90 * gridScale,
      translateY: 120 * gridScale,
      // In grid mode, right-column (even index) pieces start later
      scrollDelay: isGrid ? (i % 2 === 1 ? 0.2 : 0) : 0,
    };
  });

  function easeLongTail(t: number): number {
    return 1 - Math.pow(1 - t, 2);
  }

  function clamp01(v: number): number { return Math.max(0, Math.min(1, v)); }

  function staggerT(scrollRaw: number, offset: number): number {
    return clamp01((scrollRaw - offset) / (1 - offset));
  }

  let smoothScroll = window.scrollY;

  function tick(): void {
    const damping = getConfig().scrollDamping;
    const target = window.scrollY;

    smoothScroll += (target - smoothScroll) * (1 - damping);
    if (Math.abs(target - smoothScroll) < 0.5) smoothScroll = target;

    const vh = window.innerHeight;
    const intensity = getConfig().animIntensity;
    const perspective = getConfig().perspective;

    pieces.forEach((piece, i) => {
      const p = perPiece[i];
      const card = piece.querySelector<HTMLElement>('.gallery-card');

      const offsetTop = getOffsetTop(piece);
      const dampedTop = offsetTop - smoothScroll;

      // Raw scroll progress, delayed per-piece for grid stagger
      const scrollRaw = (vh * 0.7 - dampedTop) / (vh * 0.6) - p.scrollDelay;

      piece.style.opacity = '1';

      // ── Card ──
      const cardRaw = staggerT(scrollRaw, 0.0);
      const cardEase = easeLongTail(cardRaw);
      const cardOpacity = clamp01(cardRaw * 3);

      const rem = intensity * (1 - cardEase);

      if (card) {
        // Smoothly interpolate hover rotation + scale
        const hs = hoverState.get(card);
        let hx = 0, hy = 0, hScale = 1;
        if (hs) {
          hs.rx += (hs.targetRx - hs.rx) * 0.1;
          hs.ry += (hs.targetRy - hs.ry) * 0.1;
          const targetScale = hs.active ? 1.02 : 1;
          hs.scale += (targetScale - hs.scale) * 0.08;
          hx = hs.rx;
          hy = hs.ry;
          hScale = hs.scale;
          if (Math.abs(hs.rx) < 0.01) hs.rx = 0;
          if (Math.abs(hs.ry) < 0.01) hs.ry = 0;
          if (Math.abs(hs.scale - targetScale) < 0.0005) hs.scale = targetScale;
        }

        card.style.opacity = String(cardOpacity);
        card.style.transform =
          `perspective(${perspective}px) rotateX(${p.rotateX * rem + hx}deg) rotateY(${p.rotateY * rem + hy}deg) rotateZ(${p.rotateZ * rem}deg) translate3d(${p.translateX * rem}px, ${p.translateY * rem}px, 0) scale(${hScale})`;
      }

      // ── Staggered text children ──
      const staggerEls = piece.querySelectorAll<HTMLElement>('.gallery-piece__stagger');
      const offsets = [0.12, 0.22, 0.32, 0.42];
      const yTravel = [24, 36, 20, 20];

      staggerEls.forEach((el, j) => {
        const offset = offsets[j] ?? 0.42;
        const t = staggerT(scrollRaw, offset);
        const ease = easeLongTail(t);
        const opacity = clamp01(t * 3);
        const y = (yTravel[j] ?? 20) * intensity * (1 - ease);

        el.style.opacity = String(opacity);
        el.style.transform = `translateY(${y}px)`;
      });
    });

    rafId = requestAnimationFrame(tick);
  }

  smoothScroll = window.scrollY;
  rafId = requestAnimationFrame(tick);

  initHover(pieces);
}

function getOffsetTop(el: HTMLElement): number {
  let top = 0;
  let current: HTMLElement | null = el;
  while (current) {
    top += current.offsetTop;
    current = current.offsetParent as HTMLElement | null;
  }
  return top;
}

/** 3D hover tilt + cinematic blur on siblings */
function initHover(pieces: NodeListOf<HTMLElement>): void {
  if (window.matchMedia('(hover: none)').matches) return;

  const allCards = Array.from(pieces).map((p) => p.querySelector<HTMLElement>('.gallery-card'));

  pieces.forEach((piece, idx) => {
    const card = allCards[idx];
    if (!card) return;

    // Avoid duplicate listeners on re-init
    if (card.dataset.hoverBound === '1') return;
    card.dataset.hoverBound = '1';

    card.addEventListener('mouseenter', () => {
      const hs = hoverState.get(card);
      if (hs) hs.active = true;

      allCards.forEach((c, j) => {
        if (!c) return;
        c.style.filter = j === idx ? 'none' : 'blur(3px) brightness(0.75) sepia(0.15)';
        c.style.transition = 'filter 0.4s ease';
      });
    });

    card.addEventListener('mousemove', (e: MouseEvent) => {
      const rect = card.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = (e.clientY - rect.top) / rect.height;

      const hs = hoverState.get(card);
      if (hs) {
        hs.targetRx = (0.5 - y) * 10;   // ±5deg
        hs.targetRy = (x - 0.5) * 10;   // ±5deg
      }
    });

    card.addEventListener('mouseleave', () => {
      const hs = hoverState.get(card);
      if (hs) {
        hs.active = false;
        hs.targetRx = 0;
        hs.targetRy = 0;
      }

      allCards.forEach((c) => {
        if (!c) return;
        c.style.filter = 'none';
        c.style.transition = 'filter 0.5s ease';
      });
    });
  });
}
