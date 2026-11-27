/**
 * The look selector: a column of poster tiles on the right edge, one per look, each a small
 * window onto the same valley in that look. Keys 1–7 pick, [ and ] step, and the choice
 * persists in localStorage `twlt-look` and the `?look=` URL parameter. Also holds the chrome's
 * light / dark / system toggle (`twlt-theme`, shared with the wood pages).
 */
import { LOOKS, lookById, DEFAULT_LOOK, type Look } from './looks'

const LOOK_KEY = 'twlt-look'
const THEME_KEY = 'twlt-theme'
type Mode = 'dark' | 'light' | 'system'

const ICON_SUN = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>`
const ICON_MOON = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>`
const ICON_SYSTEM = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>`

export function initialLook(): string {
  const q = new URLSearchParams(location.search).get('look')
  if (q && LOOKS.some((l) => l.id === q)) return q
  const s = localStorage.getItem(LOOK_KEY)
  if (s && LOOKS.some((l) => l.id === s)) return s
  return DEFAULT_LOOK
}

export function persistLook(id: string): void {
  try { localStorage.setItem(LOOK_KEY, id) } catch { /* private mode */ }
  const u = new URL(location.href)
  u.searchParams.set('look', id)
  history.replaceState(null, '', u)
}

export function applyTheme(mode?: Mode): Mode {
  const m = mode ?? ((localStorage.getItem(THEME_KEY) as Mode | null) || 'dark')
  const resolved = m === 'system' ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : m
  document.documentElement.setAttribute('data-mode', resolved)
  if (mode) { try { localStorage.setItem(THEME_KEY, m) } catch { /* private mode */ } }
  return m
}

export class Picker {
  readonly el: HTMLElement
  private readonly tiles = new Map<string, HTMLButtonElement>()
  private readonly caption: HTMLElement
  private mode: Mode

  constructor(private current: string, private readonly onPick: (id: string) => void) {
    this.mode = applyTheme()
    matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => { if (this.mode === 'system') applyTheme('system') })

    this.el = document.createElement('nav')
    this.el.className = 'look-picker'
    this.el.setAttribute('aria-label', 'Looks')
    this.el.innerHTML = `
      <div class="look-picker__head">
        <span class="look-picker__label">Looks</span>
        <div class="theme-toggle" role="radiogroup" aria-label="Theme">
          <button data-mode="light" title="Light" aria-label="Light">${ICON_SUN}</button>
          <button data-mode="dark" title="Dark" aria-label="Dark">${ICON_MOON}</button>
          <button data-mode="system" title="System" aria-label="System">${ICON_SYSTEM}</button>
        </div>
      </div>
      <div class="look-picker__tiles"></div>
      <div class="look-picker__caption" aria-live="polite"></div>
      <div class="look-picker__shader" hidden>
        <span class="look-picker__label">Shader</span>
      </div>`
    const tiles = this.el.querySelector('.look-picker__tiles') as HTMLElement
    LOOKS.forEach((look, i) => {
      const b = document.createElement('button')
      b.className = 'look-tile'
      b.dataset.look = look.id
      b.style.setProperty('--look-accent', look.accent)
      b.title = `${look.name} (${i + 1})`
      b.setAttribute('aria-label', `${look.name}: ${look.blurb}`)
      b.innerHTML = `
        <span class="look-tile__poster" style="background-image:url('${import.meta.env.BASE_URL}looks/${look.id}.webp')"></span>
        <span class="look-tile__num">${i + 1}</span>
        <span class="look-tile__name">${look.name}</span>`
      b.addEventListener('click', () => this.pick(look.id))
      b.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') this.showCaption(look.id) })
      b.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') this.showCaption(this.current) })
      b.addEventListener('focus', () => { if (b.matches(':focus-visible')) this.showCaption(look.id) })
      b.addEventListener('blur', () => this.showCaption(this.current))
      tiles.appendChild(b)
      this.tiles.set(look.id, b)
    })
    this.caption = this.el.querySelector('.look-picker__caption') as HTMLElement
    // Every blurb sits in the same grid cell, so the caption is always as tall as the longest one and
    // hovering a tile swaps the text without resizing the panel.
    for (const look of LOOKS) {
      const s = document.createElement('span')
      s.dataset.look = look.id
      s.textContent = look.blurb
      this.caption.appendChild(s)
    }
    this.el.querySelector('.theme-toggle')!.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('[data-mode]') as HTMLElement | null
      if (!b) return
      this.mode = applyTheme(b.dataset.mode as Mode)
      this.sync()
    })
    document.getElementById('overlay')!.appendChild(this.el)
    window.addEventListener('keydown', (e) => this.key(e))
    this.sync()
  }

  private key(e: KeyboardEvent): void {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    const n = parseInt(e.key, 10)
    if (n >= 1 && n <= LOOKS.length) { this.pick(LOOKS[n - 1].id); return }
    const i = LOOKS.findIndex((l) => l.id === this.current)
    if (e.key === ']') this.pick(LOOKS[(i + 1) % LOOKS.length].id)
    if (e.key === '[') this.pick(LOOKS[(i - 1 + LOOKS.length) % LOOKS.length].id)
  }

  pick(id: string): void {
    if (id === this.current) return
    this.current = id
    persistLook(id)
    this.onPick(id)
    this.sync()
  }

  /** the shader menu lives here, under the looks: a look is the palette, the shader is how it is drawn */
  addShader(el: HTMLElement): void {
    const slot = this.el.querySelector<HTMLElement>('.look-picker__shader')!
    slot.appendChild(el)
    slot.hidden = false
  }

  /** reflect a change made elsewhere (agent API) */
  set(look: Look): void { this.current = look.id; persistLook(look.id); this.sync() }

  private showCaption(id: string): void {
    for (const s of this.caption.children as HTMLCollectionOf<HTMLElement>) {
      const on = s.dataset.look === id
      s.classList.toggle('is-shown', on)
      s.setAttribute('aria-hidden', String(!on))
    }
  }

  private sync(): void {
    const look = lookById(this.current)
    for (const [id, b] of this.tiles) {
      b.classList.toggle('look-tile--active', id === this.current)
      b.setAttribute('aria-pressed', String(id === this.current))
    }
    this.el.querySelectorAll<HTMLElement>('.theme-toggle [data-mode]').forEach((b) =>
      b.classList.toggle('is-active', b.dataset.mode === this.mode))
    this.showCaption(look.id)
    document.documentElement.style.setProperty('--look-accent', look.accent)
  }
}
