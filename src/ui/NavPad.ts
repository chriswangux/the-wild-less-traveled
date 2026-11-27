/**
 * Walk and Fly on a touch screen: a small hold-to-move pad at the bottom right, above the look strip.
 * Forward / back and turn left / right in a cross; climb and sink beside it in Fly. Each button is a
 * held key (the same codes the keyboard uses), released on pointerup, cancel or leave — a finger that
 * slides off stops. A drag on the picture still looks around. Hidden on hover-capable screens and
 * outside Walk / Fly. Walking, the top-right button is Lift off: a long press (a held Space) fills its
 * ring and launches into Fly; let go early and nothing happens.
 */
const svg = (d: string): string =>
  `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`

const BUTTONS: { code: string; label: string; d: string; area: string; fly?: true; walk?: true }[] = [
  { code: 'KeyW', label: 'Forward', d: 'M12 19V5M6 11l6-6 6 6', area: 'f' },
  { code: 'KeyS', label: 'Back', d: 'M12 5v14M6 13l6 6 6-6', area: 'b' },
  { code: 'ArrowLeft', label: 'Turn left', d: 'M9 7l-4 4 4 4M5 11h9a5 5 0 0 1 5 5v2', area: 'l' },
  { code: 'ArrowRight', label: 'Turn right', d: 'M15 7l4 4-4 4M19 11h-9a5 5 0 0 0-5 5v2', area: 'r' },
  { code: 'KeyE', label: 'Climb', d: 'M5 15l7-7 7 7', area: 'u', fly: true },
  { code: 'KeyQ', label: 'Sink', d: 'M5 9l7 7 7-7', area: 'd', fly: true },
  { code: 'Launch', label: 'Hold to lift off and fly', d: 'M12 20v-9M7 15l5-5 5 5M6 5h12', area: 'u', walk: true },
]
const RING = 2 * Math.PI * 20

export class NavPad {
  readonly el: HTMLElement
  private shown = false
  private fly = false
  private ring: SVGCircleElement | null = null
  private shownP = -1
  private release = (): void => {}

  constructor(private readonly press: (code: string, down: boolean) => void) {
    const el = (this.el = document.createElement('div'))
    el.className = 'nav-pad'
    el.setAttribute('role', 'group')
    el.setAttribute('aria-label', 'Move')
    el.hidden = true
    el.innerHTML = BUTTONS.map((b) =>
      `<button type="button" class="nav-pad__btn nav-pad--${b.area}${b.fly ? ' is-fly' : ''}${b.walk ? ' is-walk' : ''}" data-code="${b.code}" aria-label="${b.label}">${svg(b.d)}${b.walk
        ? `<svg class="nav-pad__ring" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20" stroke-dasharray="${RING.toFixed(2)}" stroke-dashoffset="${RING.toFixed(2)}"/></svg>`
        : ''}</button>`).join('')
    this.ring = el.querySelector('.nav-pad__ring circle')
    const held = new Map<number, string>()
    const up = (e: PointerEvent): void => {
      const code = held.get(e.pointerId)
      if (!code) return
      held.delete(e.pointerId)
      el.querySelector(`[data-code="${code}"]`)?.classList.remove('is-down')
      this.press(code, false)
    }
    this.release = () => {
      for (const code of held.values()) {
        el.querySelector(`[data-code="${code}"]`)?.classList.remove('is-down')
        this.press(code, false)
      }
      held.clear()
    }
    el.addEventListener('pointerdown', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-code]')
      if (!b) return
      e.preventDefault()
      e.stopPropagation()
      try { b.setPointerCapture(e.pointerId) } catch { /* synthetic input */ }
      held.set(e.pointerId, b.dataset.code!)
      b.classList.add('is-down')
      this.press(b.dataset.code!, true)
    })
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
    el.addEventListener('lostpointercapture', up)
    el.addEventListener('pointermove', (e) => {
      const code = held.get(e.pointerId)
      const r = code && el.querySelector(`[data-code="${code}"]`)?.getBoundingClientRect()
      if (r && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) up(e)
    })
    window.addEventListener('blur', this.release)
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.release() })
    el.addEventListener('contextmenu', (e) => e.preventDefault())
    document.body.append(el)
  }

  /** the launch ring, 0 … 1 (the rig's hold progress) */
  progress(p: number): void {
    const q = Math.round(p * 100) / 100
    if (q === this.shownP || !this.ring) return
    this.shownP = q
    this.ring.setAttribute('stroke-dashoffset', (RING * (1 - q)).toFixed(2))
  }

  show(on: boolean, fly: boolean): void {
    if (on === this.shown && fly === this.fly) return
    this.release()
    this.shown = on
    this.fly = fly
    this.el.hidden = !on
    this.el.classList.toggle('is-fly', fly)
  }
}
