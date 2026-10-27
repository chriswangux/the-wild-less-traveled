/**
 * The walk ⇄ fly hints: two small chips at the bottom centre, in the camera rail's paper and ink.
 *
 * - **Land** (Fly): eases in as the ground comes up — the rig blends it from the clearance a second and
 *   a half ahead — and out again as you climb away. Keycap X; on a touch screen the chip itself lands.
 * - **Hold Space · Fly** (Walk): after a landing settles; it fades once you have walked a few seconds
 *   and returns after an idle spell. While Space (or the pad's lift-off button) is held, the keycap
 *   fills toward lift-off.
 *
 * Opacity comes from `rig.hints()` every frame (continuous, never a pop); without reduced motion the
 * chip also rises a few pixels as it appears. A learned gesture (`twlt-hints`) waits for a long idle.
 */
import type { CameraRig } from '../render/CameraRig'

const KEY_X = `<svg class="nav-hint__key" width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
  <rect x="0.75" y="0.75" width="20.5" height="20.5" rx="5" class="nav-hint__cap"/>
  <path d="M7.5 7.5l7 7M14.5 7.5l-7 7" class="nav-hint__glyph"/></svg>`
const KEY_SPACE = `<svg class="nav-hint__key nav-hint__key--space" width="58" height="22" viewBox="0 0 58 22" aria-hidden="true">
  <defs><clipPath id="nav-hint-cap"><rect x="0.75" y="0.75" width="56.5" height="20.5" rx="5"/></clipPath></defs>
  <rect class="nav-hint__fill" x="0" y="0" width="0" height="22" clip-path="url(#nav-hint-cap)"/>
  <rect x="0.75" y="0.75" width="56.5" height="20.5" rx="5" class="nav-hint__cap"/>
  <path d="M19 10v4h20v-4" class="nav-hint__glyph"/></svg>`
const PAD_LIFT = `<svg class="nav-hint__key" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
  <path d="M12 20v-9M7 15l5-5 5 5M6 5h12" class="nav-hint__glyph"/></svg>`

export class NavHints {
  readonly el: HTMLElement
  private readonly land: HTMLButtonElement
  private readonly launch: HTMLElement
  private readonly fill: SVGRectElement
  private readonly live: HTMLElement
  private readonly touch = window.matchMedia('(hover: none) and (pointer: coarse)')
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  private shown = { land: -1, launch: -1, fill: -1 }
  private said = { land: false, launch: false }

  constructor(private readonly rig: CameraRig, private readonly onLand: () => void) {
    const el = (this.el = document.createElement('div'))
    el.className = 'nav-hints'
    el.innerHTML = `
      <button type="button" class="nav-hint nav-hint--land" tabindex="-1" aria-hidden="true">
        <span class="nav-hint__keys">${KEY_X}</span><span class="nav-hint__word">Land</span>
      </button>
      <div class="nav-hint nav-hint--launch" aria-hidden="true">
        <span class="nav-hint__word nav-hint__word--quiet">Hold</span>
        <span class="nav-hint__keys nav-hint__keys--key">${KEY_SPACE}</span>
        <span class="nav-hint__keys nav-hint__keys--touch">${PAD_LIFT}</span>
        <span class="nav-hint__word">Fly</span>
      </div>
      <p class="nav-hints__live" role="status" aria-live="polite"></p>`
    this.land = el.querySelector('.nav-hint--land')!
    this.launch = el.querySelector('.nav-hint--launch')!
    this.fill = el.querySelector('.nav-hint__fill')!
    this.live = el.querySelector('.nav-hints__live')!
    // a press on the chip lands (on a touch screen it is the only X there is); it never takes focus
    this.land.addEventListener('mousedown', (e) => e.preventDefault())
    this.land.addEventListener('click', () => this.onLand())
    document.body.append(el)
  }

  /** every frame from main's chrome loop: DOM writes only when a value moved */
  update(): void {
    const h = this.rig.hints()
    const touch = this.touch.matches
    this.el.classList.toggle('is-touch', touch)
    this.set('land', this.land, h.land.opacity)
    this.set('launch', this.launch, h.launch.opacity)
    const f = Math.round(h.launch.progress * 100) / 100
    if (f !== this.shown.fill) {
      this.shown.fill = f
      this.fill.setAttribute('width', (58 * f).toFixed(1))
      this.launch.classList.toggle('is-holding', f > 0)
    }
    this.announce('land', h.land.visible, 'Near the ground: press X to land')
    this.announce('launch', h.launch.visible && !h.launch.holding, touch ? 'Hold the lift-off button to fly' : 'Hold Space to fly')
  }

  private set(k: 'land' | 'launch', chip: HTMLElement, o: number): void {
    const q = Math.round(o * 100) / 100
    if (q === this.shown[k]) return
    this.shown[k] = q
    chip.style.opacity = String(q)
    // a few pixels of rise as it arrives; opacity only under reduced motion
    chip.style.translate = this.reduced.matches ? '' : `0 ${((1 - q) * 6).toFixed(1)}px`
    const on = q > 0.5
    chip.classList.toggle('is-on', on)
    chip.setAttribute('aria-hidden', String(!on))
    if (chip === this.land) chip.tabIndex = on ? 0 : -1
  }

  private announce(k: 'land' | 'launch', on: boolean, text: string): void {
    if (on === this.said[k]) return
    this.said[k] = on
    if (on) this.live.textContent = text
  }
}
