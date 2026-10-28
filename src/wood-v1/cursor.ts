/**
 * Custom cursor — pyrography theme.
 *
 * Dot is a morphing fire orb rendered on a small canvas.
 * Leaves ember particle trail on movement.
 * States: default, pointer, view, press, close.
 */

let cursorEl: HTMLElement | null = null;
let orbCanvas: HTMLCanvasElement | null = null;
let orbCtx: CanvasRenderingContext2D | null = null;
let ringEl: HTMLElement | null = null;
let labelEl: HTMLElement | null = null;
let trailCanvas: HTMLCanvasElement | null = null;
let trailCtx: CanvasRenderingContext2D | null = null;

let mouseX = 0;
let mouseY = 0;
let cursorX = 0;
let cursorY = 0;
let prevX = 0;
let prevY = 0;
let visible = false;
let currentState: 'default' | 'pointer' | 'view' | 'press' | 'close' = 'default';
let time = 0;

interface Particle {
  x: number; y: number;
  vx: number; vy: number;
  life: number; size: number; hue: number;
}

const particles: Particle[] = [];
const MAX_PARTICLES = 100;

// Orb size per state
const ORB_SIZE: Record<string, number> = {
  default: 28,
  pointer: 34,
  view: 20,
  press: 40,
  close: 20,
};

export function initCursor(): void {
  if (window.matchMedia('(hover: none)').matches) return;
  createElements();
  bindEvents();
  startLoop();
}

function createElements(): void {
  // Trail canvas
  trailCanvas = document.createElement('canvas');
  trailCanvas.style.cssText = 'position:fixed;top:0;left:0;width:100vw;height:100vh;pointer-events:none;z-index:9998;';
  trailCanvas.width = window.innerWidth;
  trailCanvas.height = window.innerHeight;
  trailCtx = trailCanvas.getContext('2d');
  document.body.appendChild(trailCanvas);

  window.addEventListener('resize', () => {
    if (trailCanvas) { trailCanvas.width = window.innerWidth; trailCanvas.height = window.innerHeight; }
  });

  // Cursor container
  cursorEl = document.createElement('div');
  cursorEl.className = 'custom-cursor';

  // Orb canvas (small, follows mouse)
  orbCanvas = document.createElement('canvas');
  orbCanvas.className = 'custom-cursor__orb';
  orbCanvas.width = 80;
  orbCanvas.height = 80;
  orbCtx = orbCanvas.getContext('2d');

  ringEl = document.createElement('div');
  ringEl.className = 'custom-cursor__ring';

  labelEl = document.createElement('div');
  labelEl.className = 'custom-cursor__label';

  cursorEl.appendChild(ringEl);
  cursorEl.appendChild(orbCanvas);
  cursorEl.appendChild(labelEl);
  document.body.appendChild(cursorEl);

  const style = document.createElement('style');
  style.textContent = `
    *, *::before, *::after { cursor: none !important; }

    .custom-cursor {
      position: fixed; top: 0; left: 0;
      z-index: 9999; pointer-events: none;
    }

    .custom-cursor__orb {
      position: absolute;
      width: 80px; height: 80px;
      transform: translate(-50%, -50%);
    }

    .custom-cursor__ring {
      position: absolute;
      width: 32px; height: 32px;
      border-radius: 50%;
      border: 1px solid rgba(200, 160, 100, 0.3);
      transform: translate(-50%, -50%);
      transition: width 0.35s cubic-bezier(0.16, 1, 0.3, 1),
                  height 0.35s cubic-bezier(0.16, 1, 0.3, 1),
                  border-color 0.3s ease, opacity 0.3s ease;
      opacity: 0;
    }

    .custom-cursor__label {
      position: absolute;
      transform: translate(-50%, 20px);
      font-family: 'JetBrains Mono', monospace;
      font-weight: 300; font-size: 9px;
      letter-spacing: 0.12em; text-transform: uppercase;
      color: #C8A064; white-space: nowrap;
      opacity: 0; transition: opacity 0.3s ease, transform 0.3s ease;
    }

    .custom-cursor--pointer .custom-cursor__ring {
      width: 40px; height: 40px;
      border-color: rgba(212, 145, 90, 0.45); opacity: 1;
    }
    .custom-cursor--view .custom-cursor__ring {
      width: 64px; height: 64px;
      border-color: rgba(200, 160, 100, 0.5); opacity: 1;
    }
    .custom-cursor--view .custom-cursor__label {
      opacity: 1; transform: translate(-50%, 40px);
    }
    .custom-cursor--press .custom-cursor__ring {
      width: 28px; height: 28px;
      border-color: rgba(255, 209, 102, 0.5); opacity: 1;
    }
    .custom-cursor--close .custom-cursor__ring {
      width: 40px; height: 40px;
      border-color: rgba(200, 160, 100, 0.5); opacity: 1;
    }
    .custom-cursor--close .custom-cursor__label {
      opacity: 1; transform: translate(-50%, 28px);
    }
    .custom-cursor--hidden { opacity: 0; }
  `;
  document.head.appendChild(style);
}

/** Draw the morphing fire orb on its small canvas */
function drawOrb(): void {
  if (!orbCtx || !orbCanvas) return;
  const ctx = orbCtx;
  const w = orbCanvas.width;
  const h = orbCanvas.height;
  const cx = w / 2;
  const cy = h / 2;

  ctx.clearRect(0, 0, w, h);

  const baseR = (ORB_SIZE[currentState] || 14) / 2;
  const speed = Math.sqrt((mouseX - prevX) ** 2 + (mouseY - prevY) ** 2);
  const stretch = Math.min(speed * 0.04, 1.5); // elongate with movement

  // Draw 3 layered blobs with different phase offsets for morphing
  const layers = [
    { r: baseR * 1.2, alpha: 0.15, hue: 30, sat: 90, light: 55 },  // outer glow
    { r: baseR * 0.9, alpha: 0.4,  hue: 35, sat: 85, light: 60 },  // mid flame
    { r: baseR * 0.5, alpha: 0.9,  hue: 42, sat: 80, light: 75 },  // hot core
  ];

  layers.forEach((layer, li) => {
    ctx.beginPath();
    const points = 64;
    for (let i = 0; i <= points; i++) {
      const angle = (i / points) * Math.PI * 2;

      // Morphing radius using layered sine waves
      const noise1 = Math.sin(angle * 3 + time * 4 + li * 2) * 0.15;
      const noise2 = Math.sin(angle * 5 - time * 6 + li * 1.5) * 0.1;
      const noise3 = Math.sin(angle * 2 + time * 3 + li * 3) * 0.08;
      const flicker = 1 + noise1 + noise2 + noise3;

      // Stretch upward (flame rises) — make top radius larger
      const riseBoost = Math.sin(angle) > 0 ? 0 : Math.abs(Math.sin(angle)) * 0.2 * (1 + stretch);

      const r = layer.r * (flicker + riseBoost + stretch * 0.1);
      const x = cx + Math.cos(angle) * r;
      const y = cy + Math.sin(angle) * r;

      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();

    const grad = ctx.createRadialGradient(cx, cy - 2, 0, cx, cy, layer.r * 1.5);
    grad.addColorStop(0, `hsla(${layer.hue}, ${layer.sat}%, ${layer.light + 10}%, ${layer.alpha})`);
    grad.addColorStop(0.6, `hsla(${layer.hue}, ${layer.sat}%, ${layer.light}%, ${layer.alpha * 0.7})`);
    grad.addColorStop(1, `hsla(${layer.hue - 5}, ${layer.sat}%, ${layer.light - 15}%, 0)`);
    ctx.fillStyle = grad;
    ctx.fill();
  });
}

function bindEvents(): void {
  document.addEventListener('mousemove', (e) => {
    mouseX = e.clientX; mouseY = e.clientY;
    if (!visible) {
      visible = true; cursorX = mouseX; cursorY = mouseY; prevX = mouseX; prevY = mouseY;
      cursorEl!.classList.remove('custom-cursor--hidden');
    }
  });
  document.addEventListener('mouseleave', () => { visible = false; cursorEl!.classList.add('custom-cursor--hidden'); });
  document.addEventListener('mouseenter', () => { visible = true; cursorEl!.classList.remove('custom-cursor--hidden'); });

  document.addEventListener('mousedown', () => setState('press'));
  document.addEventListener('mouseup', () => {
    const el = document.elementFromPoint(mouseX, mouseY);
    if (el) {
      if (el.closest('.gallery-card')) setState('view');
      else if (el.closest('a, button, [role="button"]')) setState('pointer');
      else if (el.closest('.lightbox--open')) setState('close');
      else setState('default');
    } else setState('default');
  });

  document.addEventListener('mouseover', (e) => {
    const target = e.target as HTMLElement;
    if (target.closest('.lightbox--open') && !target.closest('.lightbox__content')) {
      setState('close'); labelEl!.textContent = 'close';
    } else if (target.closest('.gallery-card')) {
      setState('view'); labelEl!.textContent = 'view';
    } else if (target.closest('a, button, [role="button"], .nav__theme-toggle, .nav__view-toggle')) {
      setState('pointer');
    } else setState('default');
  });
}

function setState(state: typeof currentState): void {
  if (state === currentState) return;
  currentState = state;
  cursorEl!.className = `custom-cursor custom-cursor--${state}`;
}

function pushParticle(x: number, y: number, vx: number, vy: number, size: number, hue: number): void {
  const p: Particle = { x, y, vx, vy, life: 1, size, hue };
  if (particles.length >= MAX_PARTICLES) {
    const old = particles.shift()!;
    Object.assign(old, p);
    particles.push(old);
  } else {
    particles.push(p);
  }
}

function spawnParticles(): void {
  const dx = mouseX - prevX;
  const dy = mouseY - prevY;
  const speed = Math.sqrt(dx * dx + dy * dy);

  const isHover = currentState === 'view' || currentState === 'pointer';

  // ── Movement trail ──
  const moveCount = Math.min(Math.floor(speed * 0.3), 4);
  for (let i = 0; i < moveCount; i++) {
    pushParticle(
      mouseX + (Math.random() - 0.5) * 6,
      mouseY + (Math.random() - 0.5) * 6,
      (Math.random() - 0.5) * 0.8 - dx * 0.05,
      (Math.random() - 0.5) * 0.8 - dy * 0.05 - Math.random() * 0.6,
      1.5 + Math.random() * 2.5,
      25 + Math.random() * 20,
    );
  }

  // ── Idle ambient embers (when barely moving) ──
  if (speed < 2 && Math.random() < 0.15) {
    const angle = Math.random() * Math.PI * 2;
    pushParticle(
      mouseX + Math.cos(angle) * 3,
      mouseY + Math.sin(angle) * 3,
      Math.cos(angle) * 0.2,
      -0.3 - Math.random() * 0.4,
      1 + Math.random() * 1.5,
      30 + Math.random() * 15,
    );
  }

  // ── Hover fire burst — dramatic upward sparks ──
  if (isHover) {
    const burstCount = 1 + Math.floor(Math.random() * 2);
    for (let i = 0; i < burstCount; i++) {
      const spread = 8 + Math.random() * 6;
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.2; // mostly upward
      pushParticle(
        mouseX + (Math.random() - 0.5) * spread,
        mouseY + (Math.random() - 0.5) * 4,
        Math.cos(angle) * (0.8 + Math.random() * 1.2),
        Math.sin(angle) * (1.2 + Math.random() * 1.5),
        2 + Math.random() * 3,
        20 + Math.random() * 25, // wider warm hue range
      );
    }
  }
}

function updateParticles(): void {
  if (!trailCtx || !trailCanvas) return;
  trailCtx.clearRect(0, 0, trailCanvas.width, trailCanvas.height);

  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= 0.018; p.x += p.vx; p.y += p.vy;
    p.vy -= 0.01; p.vx *= 0.98; p.vy *= 0.98;
    if (p.life <= 0) { particles.splice(i, 1); continue; }

    const alpha = p.life * 0.6;
    const size = p.size * (0.3 + p.life * 0.7);
    trailCtx.beginPath();
    const grad = trailCtx.createRadialGradient(p.x, p.y, 0, p.x, p.y, size * 2);
    grad.addColorStop(0, `hsla(${p.hue}, 80%, 65%, ${alpha})`);
    grad.addColorStop(0.4, `hsla(${p.hue}, 70%, 50%, ${alpha * 0.5})`);
    grad.addColorStop(1, `hsla(${p.hue}, 60%, 40%, 0)`);
    trailCtx.fillStyle = grad;
    trailCtx.arc(p.x, p.y, size * 2, 0, Math.PI * 2);
    trailCtx.fill();
  }
}

function startLoop(): void {
  function tick(): void {
    time += 0.016;

    cursorX += (mouseX - cursorX) * 0.15;
    cursorY += (mouseY - cursorY) * 0.15;
    if (Math.abs(mouseX - cursorX) < 0.5) cursorX = mouseX;
    if (Math.abs(mouseY - cursorY) < 0.5) cursorY = mouseY;

    // Orb snaps to mouse, ring lerps
    if (orbCanvas) {
      orbCanvas.style.transform = `translate(${mouseX - cursorX - 40}px, ${mouseY - cursorY - 40}px)`;
    }
    cursorEl!.style.transform = `translate(${cursorX}px, ${cursorY}px)`;

    drawOrb();

    if (visible) spawnParticles();
    updateParticles();

    prevX = mouseX; prevY = mouseY;
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}
