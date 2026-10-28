/**
 * Design Config Panel — Cmd+Shift+D
 * Exposes layout mode toggle and visual parameter sliders.
 * All values persist to localStorage.
 */

const STORAGE_KEY = 'twlt-design-config';

export type LayoutMode = 'staggered' | 'grid';

export interface DesignConfig {
  layout: LayoutMode;
  gap: number;         // px between items (40–160)
  cardScale: number;   // 0.6–1.0 (multiplier on card width)
  borderRadius: number; // 0–24 px
  perspective: number; // 600–2400 px (staggered only)
  animIntensity: number; // 0–1 (rotation/translate multiplier)
  showInfo: boolean;   // show text beside cards (staggered only)
  filmGrain: number;   // 0–0.08 opacity
  scrollDamping: number; // 0–0.98, how much to smooth scroll (0 = none, 0.98 = very floaty)
}

const DEFAULTS: DesignConfig = {
  layout: 'staggered',
  gap: 100,
  cardScale: 1.0,
  borderRadius: 8,
  perspective: 1200,
  animIntensity: 1.0,
  showInfo: true,
  filmGrain: 0.035,
  scrollDamping: 0.85,
};

let config: DesignConfig = { ...DEFAULTS };
let panelEl: HTMLElement | null = null;
let visible = false;
let onChange: (() => void) | null = null;

export function getConfig(): DesignConfig {
  return config;
}

export function initDesignPanel(onConfigChange: () => void): void {
  onChange = onConfigChange;

  // Load saved config
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      config = { ...DEFAULTS, ...parsed };
    }
  } catch { /* use defaults */ }

  // Apply immediately
  applyConfig();

  // Keyboard shortcut: Cmd+Shift+D
  document.addEventListener('keydown', (e) => {
    if (e.metaKey && e.shiftKey && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      toggle();
    }
  });
}

function save(): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
}

function applyConfig(): void {
  const root = document.documentElement;
  root.style.setProperty('--gallery-gap', `${config.gap}px`);
  root.style.setProperty('--card-scale', String(config.cardScale));
  root.style.setProperty('--card-radius', `${config.borderRadius}px`);
  root.style.setProperty('--gallery-perspective', `${config.perspective}px`);

  // Film grain
  const grain = document.getElementById('film-grain');
  if (grain) grain.style.opacity = String(config.filmGrain);

  // Layout mode class
  const gallery = document.querySelector('.gallery');
  if (gallery) {
    gallery.classList.toggle('gallery--grid', config.layout === 'grid');
    gallery.classList.toggle('gallery--staggered', config.layout === 'staggered');
  }

  // Info visibility — show in both modes when enabled
  document.querySelectorAll<HTMLElement>('.gallery-piece__info').forEach((el) => {
    el.style.display = config.showInfo ? '' : 'none';
  });

  save();
  if (onChange) onChange();
}

function toggle(): void {
  visible = !visible;
  if (visible) {
    show();
  } else {
    hide();
  }
}

function hide(): void {
  visible = false;
  if (panelEl) {
    panelEl.style.opacity = '0';
    panelEl.style.transform = 'translateX(100%)';
    setTimeout(() => { if (panelEl && !visible) panelEl.style.display = 'none'; }, 300);
  }
}

function show(): void {
  if (!panelEl) {
    createPanel();
  }
  panelEl!.style.display = 'flex';
  requestAnimationFrame(() => {
    panelEl!.style.opacity = '1';
    panelEl!.style.transform = 'translateX(0)';
  });
}

function createPanel(): void {
  panelEl = document.createElement('div');
  panelEl.className = 'design-panel';
  panelEl.innerHTML = `
    <div class="design-panel__header">
      <span class="design-panel__title">Design Controls</span>
      <span class="design-panel__shortcut">&#8984;&#8679;D</span>
    </div>

    <div class="design-panel__section">
      <label class="design-panel__label">Layout</label>
      <div class="design-panel__toggle-group">
        <button class="design-panel__toggle-btn" data-layout="staggered">Staggered</button>
        <button class="design-panel__toggle-btn" data-layout="grid">Grid</button>
      </div>
    </div>

    <div class="design-panel__section">
      <label class="design-panel__label">Gap <span class="design-panel__value" data-for="gap">${config.gap}px</span></label>
      <input type="range" class="design-panel__slider" data-param="gap" min="40" max="160" step="4" value="${config.gap}" />
    </div>

    <div class="design-panel__section">
      <label class="design-panel__label">Card Scale <span class="design-panel__value" data-for="cardScale">${(config.cardScale * 100).toFixed(0)}%</span></label>
      <input type="range" class="design-panel__slider" data-param="cardScale" min="0.5" max="1" step="0.02" value="${config.cardScale}" />
    </div>

    <div class="design-panel__section">
      <label class="design-panel__label">Border Radius <span class="design-panel__value" data-for="borderRadius">${config.borderRadius}px</span></label>
      <input type="range" class="design-panel__slider" data-param="borderRadius" min="0" max="24" step="1" value="${config.borderRadius}" />
    </div>

    <div class="design-panel__section" data-staggered-only>
      <label class="design-panel__label">Perspective <span class="design-panel__value" data-for="perspective">${config.perspective}px</span></label>
      <input type="range" class="design-panel__slider" data-param="perspective" min="600" max="2400" step="50" value="${config.perspective}" />
    </div>

    <div class="design-panel__section" data-staggered-only>
      <label class="design-panel__label">Animation <span class="design-panel__value" data-for="animIntensity">${(config.animIntensity * 100).toFixed(0)}%</span></label>
      <input type="range" class="design-panel__slider" data-param="animIntensity" min="0" max="1" step="0.05" value="${config.animIntensity}" />
    </div>

    <div class="design-panel__section">
      <label class="design-panel__label">Film Grain <span class="design-panel__value" data-for="filmGrain">${(config.filmGrain * 100).toFixed(1)}%</span></label>
      <input type="range" class="design-panel__slider" data-param="filmGrain" min="0" max="0.08" step="0.005" value="${config.filmGrain}" />
    </div>

    <div class="design-panel__section" data-staggered-only>
      <label class="design-panel__label">Scroll Damping <span class="design-panel__value" data-for="scrollDamping">${(config.scrollDamping * 100).toFixed(0)}%</span></label>
      <input type="range" class="design-panel__slider" data-param="scrollDamping" min="0" max="0.98" step="0.02" value="${config.scrollDamping}" />
    </div>

    <div class="design-panel__section" data-staggered-only>
      <label class="design-panel__label">
        <input type="checkbox" class="design-panel__checkbox" data-param="showInfo" ${config.showInfo ? 'checked' : ''} />
        Show piece info
      </label>
    </div>

    <button class="design-panel__reset">Reset to defaults</button>
  `;

  // Styles
  Object.assign(panelEl.style, {
    position: 'fixed',
    top: '80px',
    right: '20px',
    width: '260px',
    zIndex: '300',
    display: 'none',
    flexDirection: 'column',
    gap: '0',
    background: 'rgba(28, 25, 21, 0.92)',
    backdropFilter: 'blur(20px)',
    WebkitBackdropFilter: 'blur(20px)',
    border: '1px solid rgba(200, 160, 100, 0.15)',
    borderRadius: '12px',
    padding: '16px',
    color: '#E8DFD2',
    fontFamily: "'JetBrains Mono', monospace",
    fontSize: '11px',
    opacity: '0',
    transform: 'translateX(100%)',
    transition: 'opacity 0.3s ease, transform 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
    boxShadow: '0 16px 48px rgba(0,0,0,0.4)',
    maxHeight: 'calc(100vh - 120px)',
    overflowY: 'auto',
  });

  document.body.appendChild(panelEl);

  // Style children
  stylePanel();

  // Event listeners
  bindEvents();
  updateStaggeredOnly();
}

function stylePanel(): void {
  if (!panelEl) return;

  // Header
  const header = panelEl.querySelector<HTMLElement>('.design-panel__header')!;
  Object.assign(header.style, {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    marginBottom: '16px', paddingBottom: '12px',
    borderBottom: '1px solid rgba(200,160,100,0.15)',
  });

  const title = panelEl.querySelector<HTMLElement>('.design-panel__title')!;
  Object.assign(title.style, { fontWeight: '400', fontSize: '12px', letterSpacing: '0.06em' });

  const shortcut = panelEl.querySelector<HTMLElement>('.design-panel__shortcut')!;
  Object.assign(shortcut.style, {
    fontSize: '10px', color: '#8A7E70', background: 'rgba(200,160,100,0.1)',
    padding: '2px 6px', borderRadius: '4px',
  });

  // Sections
  panelEl.querySelectorAll<HTMLElement>('.design-panel__section').forEach((s) => {
    Object.assign(s.style, { marginBottom: '14px' });
  });

  // Labels
  panelEl.querySelectorAll<HTMLElement>('.design-panel__label').forEach((l) => {
    Object.assign(l.style, {
      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
      marginBottom: '6px', color: '#B8AF89', fontSize: '10px',
      letterSpacing: '0.08em', textTransform: 'uppercase',
    });
  });

  // Values
  panelEl.querySelectorAll<HTMLElement>('.design-panel__value').forEach((v) => {
    Object.assign(v.style, { color: '#C8A064', fontWeight: '400' });
  });

  // Sliders
  panelEl.querySelectorAll<HTMLElement>('.design-panel__slider').forEach((s) => {
    Object.assign(s.style, {
      width: '100%', height: '4px', appearance: 'none', WebkitAppearance: 'none',
      background: 'rgba(200,160,100,0.2)', borderRadius: '2px', outline: 'none',
      cursor: 'pointer',
    });
  });

  // Toggle group
  const toggleGroup = panelEl.querySelector<HTMLElement>('.design-panel__toggle-group');
  if (toggleGroup) {
    Object.assign(toggleGroup.style, {
      display: 'flex', gap: '0', borderRadius: '6px', overflow: 'hidden',
      border: '1px solid rgba(200,160,100,0.2)',
    });
    toggleGroup.querySelectorAll<HTMLElement>('.design-panel__toggle-btn').forEach((btn) => {
      const isActive = btn.dataset.layout === config.layout;
      Object.assign(btn.style, {
        flex: '1', padding: '6px 0', border: 'none', cursor: 'pointer',
        fontSize: '10px', letterSpacing: '0.06em', fontFamily: "'JetBrains Mono', monospace",
        transition: 'background 0.2s, color 0.2s',
        background: isActive ? 'rgba(200,160,100,0.2)' : 'transparent',
        color: isActive ? '#C8A064' : '#8A7E70',
      });
    });
  }

  // Reset button
  const resetBtn = panelEl.querySelector<HTMLElement>('.design-panel__reset')!;
  Object.assign(resetBtn.style, {
    marginTop: '8px', padding: '8px', border: '1px solid rgba(200,160,100,0.15)',
    borderRadius: '6px', background: 'transparent', color: '#8A7E70',
    cursor: 'pointer', fontFamily: "'JetBrains Mono', monospace",
    fontSize: '10px', letterSpacing: '0.06em', transition: 'color 0.2s, border-color 0.2s',
  });
}

function bindEvents(): void {
  if (!panelEl) return;

  // Layout toggle
  panelEl.querySelectorAll<HTMLElement>('.design-panel__toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      config.layout = btn.dataset.layout as LayoutMode;
      // Update button styles
      panelEl!.querySelectorAll<HTMLElement>('.design-panel__toggle-btn').forEach((b) => {
        const active = b.dataset.layout === config.layout;
        b.style.background = active ? 'rgba(200,160,100,0.2)' : 'transparent';
        b.style.color = active ? '#C8A064' : '#8A7E70';
      });
      updateStaggeredOnly();
      applyConfig();
    });
  });

  // Sliders
  panelEl.querySelectorAll<HTMLInputElement>('.design-panel__slider').forEach((slider) => {
    slider.addEventListener('input', () => {
      const param = slider.dataset.param as keyof DesignConfig;
      const val = parseFloat(slider.value);
      (config as any)[param] = val;

      // Update value display
      const display = panelEl!.querySelector<HTMLElement>(`.design-panel__value[data-for="${param}"]`);
      if (display) {
        if (param === 'cardScale' || param === 'animIntensity' || param === 'scrollDamping') {
          display.textContent = `${(val * 100).toFixed(0)}%`;
        } else if (param === 'filmGrain') {
          display.textContent = `${(val * 100).toFixed(1)}%`;
        } else {
          display.textContent = `${val}px`;
        }
      }

      applyConfig();
    });
  });

  // Checkbox
  panelEl.querySelectorAll<HTMLInputElement>('.design-panel__checkbox').forEach((cb) => {
    cb.addEventListener('change', () => {
      const param = cb.dataset.param as keyof DesignConfig;
      (config as any)[param] = cb.checked;
      applyConfig();
    });
  });

  // Reset
  panelEl.querySelector('.design-panel__reset')!.addEventListener('click', () => {
    config = { ...DEFAULTS };
    save();
    // Rebuild panel to reset all inputs
    if (panelEl) {
      panelEl.remove();
      panelEl = null;
    }
    visible = false;
    applyConfig();
    show();
  });
}

function updateStaggeredOnly(): void {
  if (!panelEl) return;
  const isStaggered = config.layout === 'staggered';
  panelEl.querySelectorAll<HTMLElement>('[data-staggered-only]').forEach((el) => {
    el.style.opacity = isStaggered ? '1' : '0.35';
    el.style.pointerEvents = isStaggered ? '' : 'none';
  });
}
