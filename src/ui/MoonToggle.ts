import type { MoonMode } from '../render/sky'

export const MOON_MODES: MoonMode[] = ['natural', 'cinematic']
const KEY = 'twlt-moon'

/** `?moon=` wins for this load; otherwise the last choice; otherwise Cinematic. */
export function initialMoon(params: URLSearchParams): MoonMode {
  const q = params.get('moon')
  if (q === 'natural' || q === 'cinematic') return q
  try {
    const s = localStorage.getItem(KEY)
    if (s === 'natural' || s === 'cinematic') return s
  } catch { /* private mode */ }
  return 'cinematic'
}

const GLYPH = `<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M10.6 2.2a6 6 0 1 0 3.2 9.6A5 5 0 0 1 10.6 2.2Z" fill="currentColor"/></svg>`

/**
 * Moon: Natural | Cinematic, in the top chrome row beside the 2D/3D switch.
 * Natural is the physically scaled disc; Cinematic is the long-lens moon (`moonCine` in Composite.ts).
 */
export class MoonToggle {
  readonly el: HTMLElement
  private mode: MoonMode

  constructor(initial: MoonMode, private onChange: (m: MoonMode) => void) {
    this.mode = initial
    this.el = document.createElement('div')
    this.el.className = 'seg-toggle moon-toggle'
    this.el.setAttribute('role', 'radiogroup')
    this.el.setAttribute('aria-label', 'Moon')
    this.el.title = 'Moon (M)'
    this.el.innerHTML = `<span class="seg-toggle__glyph">${GLYPH}</span>${MOON_MODES.map((m) =>
      `<button class="seg-toggle__btn" type="button" role="radio" data-moon="${m}">${m === 'natural' ? 'Natural' : 'Cinematic'}</button>`).join('')}`
    this.el.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-moon]')
      this.set(b ? (b.dataset.moon as MoonMode) : this.mode === 'natural' ? 'cinematic' : 'natural')
    })
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
      if (e.key === 'm' || e.key === 'M') this.set(this.mode === 'natural' ? 'cinematic' : 'natural')
    })
    this.sync()
  }

  get(): MoonMode { return this.mode }

  set(m: MoonMode, persist = true): void {
    if (!MOON_MODES.includes(m)) throw new Error(`unknown moon "${m}" — valid: ${MOON_MODES.join(', ')}`)
    this.mode = m
    if (persist) { try { localStorage.setItem(KEY, m) } catch { /* private mode */ } }
    this.sync()
    this.onChange(m)
  }

  private sync(): void {
    this.el.querySelectorAll<HTMLElement>('[data-moon]').forEach((b) => {
      const on = b.dataset.moon === this.mode
      b.classList.toggle('is-active', on)
      b.setAttribute('aria-checked', String(on))
    })
    this.el.dataset.moon = this.mode
  }
}
