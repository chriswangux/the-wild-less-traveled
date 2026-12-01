/**
 * The shortcut sheet (?): every key the page answers to, grouped the way the chrome is — looks and
 * time, the camera, views and detail, the picture. A small modal card in TWLT's paper and ink; Esc,
 * ? again, the close button or a click outside closes it and focus returns to where it was. While it
 * is open no page shortcut fires (keys stop at the dialog).
 */
import { LOOKS } from '../look/looks'

const GROUPS: { title: string; rows: [string[], string][] }[] = [
  {
    title: 'Looks & time',
    rows: [
      [['1', '–', String(LOOKS.length)], 'Choose a look'],
      [['[', ']'], 'Previous / next look'],
      [['⇧1', '–', '⇧6'], 'Time of day'],
      [['Space'], 'Tap: pause or play the day'],
      [['P'], 'Scene panel'],
      [['M'], 'Moon: natural / cinematic'],
      [['H'], 'Sound: the valley’s ambience on / off'],
    ],
  },
  {
    title: 'Camera',
    rows: [
      [['F'], 'Free / Director'],
      [['Drag'], 'Look around the pivot'],
      [['Space', 'drag'], 'Pan — up, down and across'],
      [['⇧', 'drag'], 'Pan (or right-drag)'],
      [['←', '→', '↑', '↓'], 'Orbit and tilt'],
      [['⇧', '←→↑↓'], 'Pan'],
      [['Q', 'E'], 'Down / up (or PgDn / PgUp)'],
      [['+', '−'], 'Zoom (or ⌘-scroll, pinch)'],
      [['R'], 'Back to the shot you moved off; on it, home (or Esc)'],
      [['⇧R'], 'Glide home (or double-click)'],
      [['O'], 'Obstacles: soft / strict / off'],
    ],
  },
  {
    title: 'Lens & focus',
    rows: [
      [['K'], 'Camera panel: plan, lens, moves, focus'],
      [[',', '.'], 'Wider / longer lens (18 – 85 mm)'],
      [['⇧G'], 'Moves: glide / cut'],
      [['I'], 'Depth of field on / off'],
      [['⇧I'], 'Pick the focus: click the picture'],
    ],
  },
  {
    title: 'Walk & fly',
    rows: [
      [['U'], 'Field map: choose a place and a way to travel'],
      [['X'], 'Walk on the ground / fly (lands or lifts)'],
      [['Space', 'hold'], 'Walk: lift off into Fly (a tap still pauses)'],
      [['W', 'S'], 'Forward / back (or ↑ ↓)'],
      [['A', 'D'], 'Step left / right'],
      [['←', '→'], 'Turn'],
      [['⇧'], 'Hold to run / boost'],
      [['Q', 'E'], 'Fly: sink / climb'],
      [['J', '⇧J'], 'Follow the nearest / next trail'],
      [['B'], 'Save where you stand'],
      [['R'], 'Back to the orbit camera'],
    ],
  },
  {
    title: 'Views & detail',
    rows: [
      [['⌥1', '–', '⌥9'], 'Fly to one of the nine views'],
      [['C', '⇧C'], 'Next / previous view'],
      [['T'], 'Tour the views'],
      [['V'], 'Show / hide view markers'],
      [['B'], 'Save a view: click a point'],
      [['⌥', 'click'], 'Save a view of that point'],
      [['L', '⇧L'], 'Level of detail'],
      [['N'], 'Regenerate the valley'],
    ],
  },
  {
    title: 'Picture',
    rows: [
      [['S', '⇧S'], 'Next / previous shader (not while walking)'],
      [['G'], 'Shader: 3D / 2D'],
      [['⇧V'], 'The 2D view'],
      [['?'], 'This sheet'],
    ],
  },
]

export class ShortcutSheet {
  readonly el: HTMLElement
  private readonly card: HTMLElement
  private returnTo: HTMLElement | null = null
  onChange: ((open: boolean) => void) | null = null

  constructor() {
    const el = (this.el = document.createElement('div'))
    el.className = 'key-sheet'
    el.hidden = true
    const kbd = (k: string): string => (k === '–' ? '<span class="ks-to">–</span>' : `<kbd>${k}</kbd>`)
    el.innerHTML =
      `<div class="ks-card" role="dialog" aria-modal="true" aria-labelledby="ks-title" tabindex="-1">` +
      `<header class="ks-head"><h2 id="ks-title">Shortcuts</h2>` +
      `<button type="button" class="ks-close" aria-label="Close shortcuts"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></header>` +
      `<div class="ks-groups">` +
      GROUPS.map((g) =>
        `<section><h3>${g.title}</h3><dl>` +
        g.rows.map(([keys, what]) => `<div class="ks-row"><dt>${keys.map(kbd).join('')}</dt><dd>${what}</dd></div>`).join('') +
        `</dl></section>`).join('') +
      `</div></div>`
    this.card = el.querySelector('.ks-card')!
    document.body.appendChild(el)
    el.addEventListener('pointerdown', (e) => { if (e.target === el) this.close() })
    el.querySelector('.ks-close')!.addEventListener('click', () => this.close())
    // keys stop here while the sheet is open: page shortcuts never fire behind it
    // (captured on the window, so this holds even when focus never made it into the card)
    addEventListener('keydown', (e) => {
      if (!this.isOpen) return
      if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); this.close() }
      else if (e.key === 'Tab') { e.preventDefault(); (el.querySelector<HTMLElement>('.ks-close'))!.focus() }
      e.stopPropagation()
    }, { capture: true })
  }

  get isOpen(): boolean { return !this.el.hidden }

  open(): void {
    if (this.isOpen) return
    this.returnTo = document.activeElement as HTMLElement | null
    this.el.hidden = false
    // the card can take focus only once it is visible (closed, the sheet is visibility: hidden)
    this.el.classList.add('is-open')
    this.card.focus({ preventScroll: true })
    this.onChange?.(true)
  }

  close(): void {
    if (!this.isOpen) return
    this.el.classList.remove('is-open')
    this.el.hidden = true
    if (this.returnTo && document.contains(this.returnTo)) this.returnTo.focus()
    else (document.activeElement as HTMLElement | null)?.blur?.()
    this.onChange?.(false)
  }

  toggle(): void { if (this.isOpen) this.close(); else this.open() }
}
