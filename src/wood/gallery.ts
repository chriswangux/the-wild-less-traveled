/**
 * 3D mouse-tracked tilt on gallery cards + lens blur on siblings.
 */

export function initGallery(): void {
  // Disable 3D tilt on touch devices
  if (window.matchMedia('(hover: none)').matches) return;

  const cards = document.querySelectorAll<HTMLElement>('.gallery-card');
  if (!cards.length) return;

  cards.forEach((card) => {
    card.addEventListener('mouseenter', () => {
      // Focus this card, blur siblings
      cards.forEach((c) => {
        if (c === card) {
          c.classList.add('gallery-card--focused');
          c.classList.remove('gallery-card--blurred');
        } else {
          c.classList.add('gallery-card--blurred');
          c.classList.remove('gallery-card--focused');
        }
      });
    });

    card.addEventListener('mousemove', (e: MouseEvent) => {
      const rect = card.getBoundingClientRect();
      const x = (e.clientX - rect.left) / rect.width;
      const y = (e.clientY - rect.top) / rect.height;

      const rotateX = (0.5 - y) * 12; // ±6deg
      const rotateY = (x - 0.5) * 12; // ±6deg

      card.style.transform = `perspective(800px) rotateX(${rotateX}deg) rotateY(${rotateY}deg) scale(1.02)`;
    });

    card.addEventListener('mouseleave', () => {
      card.style.transform = '';
      cards.forEach((c) => {
        c.classList.remove('gallery-card--focused', 'gallery-card--blurred');
      });
    });
  });
}
