/**
 * Scroll-driven perspective reveal + 3D mouse hover on cards.
 *
 * Scroll dampening: lerps between real and animated scroll position
 * so transforms lag behind for a smooth, floaty feel.
 *
 * Each piece has staggered children: card, number, title, medium, dims.
 * Easing: fast burst then long lingering tail.
 */

import { getConfig } from './design-panel';

let rafId: number | null = null;

export function initGallery(): void {
  // Cancel previous loop
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }

  const pieces = document.querySelectorAll<HTMLElement>('.gallery-piece');
  if (!pieces.length) return;

  const cfg = getConfig();

  if (cfg.layout === 'grid') {
    pieces.forEach((piece) => {
      piece.style.opacity = '1';
      piece.style.transform = 'none';
      const card = piece.querySelector<HTMLElement>('.gallery-card');
      if (card) { card.style.opacity = '1'; card.style.transform = 'none'; }
      piece.querySelectorAll<HTMLElement>('.gallery-piece__stagger').forEach((el) => {
        el.style.opacity = '1'; el.style.transform = 'none';
      });
    });
    initHover(pieces);
    return;
  }

  // Per-piece 3D seeds
  const perPiece = Array.from(pieces).map((_, i) => {
    const sign = i % 2 === 0 ? 1 : -1;
    return {
      rotateX: 3 + (i % 3) * 0.5,
      rotateY: sign * (5 + (i % 3)),
      rotateZ: sign * (1 + (i % 2) * 0.5),
      translateX: sign * -90,
      translateY: 120,
    };
  });

  // Smooth ease-out with a long, gentle tail
  // Reaches ~50% at t=0.3, ~80% at t=0.6, then drifts slowly to 1.0
  function easeLongTail(t: number): number {
    return 1 - Math.pow(1 - t, 2);
  }

  function clamp01(v: number): number { return Math.max(0, Math.min(1, v)); }

  function staggerT(scrollRaw: number, offset: number): number {
    return clamp01((scrollRaw - offset) / (1 - offset));
  }

  // Dampened scroll: lerp toward real scroll each frame
  let smoothScroll = window.scrollY;

  function tick(): void {
    const damping = getConfig().scrollDamping;
    const target = window.scrollY;

    // Lerp: smoothScroll approaches target. Higher damping = slower approach
    smoothScroll = smoothScroll + (target - smoothScroll) * (1 - damping);

    // Snap when close enough to avoid infinite drift
    if (Math.abs(target - smoothScroll) < 0.5) smoothScroll = target;

    const vh = window.innerHeight;
    const intensity = getConfig().animIntensity;
    const perspective = getConfig().perspective;

    pieces.forEach((piece, i) => {
      const p = perPiece[i];

      // Use dampened scroll to compute rect.top equivalent
      // Real rect.top = element.offsetTop - window.scrollY
      // Dampened rect.top = element.offsetTop - smoothScroll
      const offsetTop = getOffsetTop(piece);
      const dampedTop = offsetTop - smoothScroll;

      // Raw: 0 when top crosses 70% of viewport, 1 at 10% from top
      const scrollRaw = (vh * 0.7 - dampedTop) / (vh * 0.6);

      piece.style.opacity = '1';

      // ── Card ──
      const cardRaw = staggerT(scrollRaw, 0.0);
      const cardEase = easeLongTail(cardRaw);
      const cardOpacity = clamp01(cardRaw * 3);

      const rem = intensity * (1 - cardEase);
      const card = piece.querySelector<HTMLElement>('.gallery-card');
      if (card) {
        card.style.opacity = String(cardOpacity);
        card.style.transform =
          `perspective(${perspective}px) rotateX(${p.rotateX * rem}deg) rotateY(${p.rotateY * rem}deg) rotateZ(${p.rotateZ * rem}deg) translate3d(${p.translateX * rem}px, ${p.translateY * rem}px, 0)`;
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

  // Start the rAF loop (runs every frame, not just on scroll)
  smoothScroll = window.scrollY;
  rafId = requestAnimationFrame(tick);

  // Hover
  initHover(pieces);
}

/** Get element's absolute offset from document top */
function getOffsetTop(el: HTMLElement): number {
  let top = 0;
  let current: HTMLElement | null = el;
  while (current) {
    top += current.offsetTop;
    current = current.offsetParent as HTMLElement | null;
  }
  return top;
}

/** 3D mouse-tracked tilt on gallery cards */
function initHover(pieces: NodeListOf<HTMLElement>): void {
  if (window.matchMedia('(hover: none)').matches) return;

  pieces.forEach((piece) => {
    const card = piece.querySelector<HTMLElement>('.gallery-card');
    if (!card) return;

    card.addEventListener('mousemove', (e: MouseEvent) => {
      const rect = card.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = (e.clientY - rect.top) / rect.height;

      const rotateX = (0.5 - y) * 8;  // ±4deg
      const rotateY = (x - 0.5) * 8;  // ±4deg

      // Layer on top of whatever scroll transform the card already has
      const current = card.style.transform || '';
      const base = current.replace(/\s*rotateX\([^)]*\)\s*rotateY\([^)]*\)\s*scale\([^)]*\)$/g, '');
      card.style.transform = `${base} rotateX(${rotateX}deg) rotateY(${rotateY}deg) scale(1.02)`;
      card.style.transition = 'none';
    });

    card.addEventListener('mouseleave', () => {
      card.style.transition = 'transform 0.5s cubic-bezier(0.16, 1, 0.3, 1)';
      // The next rAF tick will reset the transform to the scroll-driven value
    });
  });
}
