/**
 * Scroll reveals, parallax RAF loop, and nav scroll state.
 */

/** IntersectionObserver-based one-shot scroll reveals */
export function initScrollReveals(): void {
  const elements = document.querySelectorAll('.reveal');
  if (!elements.length) return;

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('reveal--visible');
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.15 }
  );

  elements.forEach((el) => observer.observe(el));
}

/** Parallax layers driven by scroll position */
export function initParallax(): void {
  // Disable on touch/no-hover devices
  if (window.matchMedia('(hover: none)').matches) return;

  const layers = document.querySelectorAll<HTMLElement>('[data-speed]');
  if (!layers.length) return;

  let ticking = false;

  function update() {
    const scrollY = window.scrollY;
    layers.forEach((layer) => {
      const speed = parseFloat(layer.dataset.speed || '0');
      layer.style.transform = `translateY(${scrollY * speed}px)`;
    });
    ticking = false;
  }

  window.addEventListener('scroll', () => {
    if (!ticking) {
      requestAnimationFrame(update);
      ticking = true;
    }
  }, { passive: true });
}

/** Nav frosted-glass transition on scroll */
export function initNavScroll(): void {
  const nav = document.querySelector('.nav');
  if (!nav) return;

  let scrolled = false;
  const navEl = nav;

  function check() {
    const isScrolled = window.scrollY > 80;
    if (isScrolled !== scrolled) {
      scrolled = isScrolled;
      navEl.classList.toggle('nav--scrolled', scrolled);
    }
  }

  window.addEventListener('scroll', check, { passive: true });
  check();
}
