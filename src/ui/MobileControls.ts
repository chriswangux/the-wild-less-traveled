import type { CameraPanel } from './CameraPanel'
import type { Controls } from './Controls'
import type { CameraRig } from '../render/CameraRig'
import { MAP_ICON, type FieldMap } from './FieldMap'
import './mobile.css'

export const MOBILE_QUERY = '(max-width: 720px), (pointer: coarse) and (max-width: 1100px)'
export type MobilePanel = 'map' | 'explore' | 'looks' | 'camera' | 'settings'
const PANEL_IDS = ['explore', 'looks', 'camera', 'settings'] as const

const svg = (path: string): string =>
  `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
const ITEMS: { id: MobilePanel; label: string; icon: string }[] = [
  { id: 'map', label: 'Map', icon: MAP_ICON },
  { id: 'explore', label: 'Explore', icon: svg('<circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5Z"/>') },
  { id: 'looks', label: 'Looks', icon: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m3 16 5-5 4 4 3-3 6 5"/><circle cx="16" cy="8" r="1"/>') },
  { id: 'settings', label: 'Controls', icon: svg('<path d="M5 3v7m0 4v7M12 3v11m0 4v3M19 3v3m0 4v11M2 10h6m1 8h6m1-12h6"/>') },
]
const CLOSE = svg('<path d="m6 6 12 12M18 6 6 18"/>')

interface MobileHost {
  rig: CameraRig
  explore: HTMLElement
  looks: HTMLElement
  camera: CameraPanel
  settings: Controls
  map: FieldMap
  moon: HTMLElement
  footer: HTMLElement
}

export class MobileControls {
  private readonly media = matchMedia(MOBILE_QUERY)
  private readonly el = document.createElement('nav')
  private readonly gesture = document.createElement('div')
  private readonly help = document.createElement('p')
  private readonly fine = matchMedia('(hover: hover) and (pointer: fine)')
  private readonly panels: Record<Exclude<MobilePanel, 'map'>, HTMLElement>
  private active: MobilePanel | null = null
  private touch = false
  private hint = ''

  constructor(private readonly host: MobileHost) {
    this.panels = { explore: host.explore, looks: host.looks, camera: host.camera.el, settings: host.settings.element }
    this.el.className = 'mobile-dock'
    this.el.setAttribute('aria-label', 'Scene controls')
    this.el.innerHTML = ITEMS.map(({ id, label, icon }) =>
      `<button type="button" data-panel="${id}" aria-expanded="false" aria-controls="mobile-${id}">${icon}<span>${label}</span></button>`).join('')
    this.el.querySelector('[data-panel="map"]')!.setAttribute('aria-controls', host.map.el.id)
    for (const id of PANEL_IDS) {
      const label = id === 'looks' ? 'Looks' : 'Explore'
      const panel = this.panels[id]
      panel.classList.add('mobile-panel')
      if (!panel.id) panel.id = `mobile-${id}`
      this.el.querySelector(`[data-panel="${id}"]`)?.setAttribute('aria-controls', panel.id)
      if (id !== 'explore' && id !== 'looks') continue
      const close = document.createElement('button')
      close.className = 'mobile-close'
      close.type = 'button'
      close.setAttribute('aria-label', `Close ${label}`)
      close.innerHTML = CLOSE
      close.addEventListener('click', () => this.set(null))
      if (id === 'looks') panel.querySelector('.look-picker__head')!.append(close)
      else {
        const head = document.createElement('div')
        head.className = 'mobile-panel-head'
        head.innerHTML = `<span>${label}</span>`
        head.append(close)
        panel.prepend(head)
      }
    }
    this.help.className = 'mobile-help'
    host.explore.querySelector('.mobile-panel-head')!.after(this.help)
    this.gesture.className = 'mobile-gesture'
    this.gesture.inert = true
    this.gesture.innerHTML = '<span role="status"></span><button type="button">Cancel</button>'
    this.gesture.querySelector('button')!.addEventListener('click', () => {
      host.rig.armFocus(false)
      host.rig.setTool('look')
      this.update()
    })
    document.body.append(this.el, this.gesture)
    const label = (button: Element | null, text: string): void => {
      if (!button) return
      const span = document.createElement('span')
      span.className = 'mobile-control-label'
      span.textContent = text
      button.append(span)
    }
    label(document.querySelector('.chrome-top .vm-button'), 'Versions')
    host.looks.querySelectorAll('.theme-toggle button').forEach((b) => label(b, b.getAttribute('aria-label')!))

    const moonHome = document.createComment('Moon control')
    const footerHome = document.createComment('Scene credit')
    host.moon.before(moonHome)
    host.footer.before(footerHome)
    const moonSlot = document.createElement('section')
    moonSlot.className = 'cp-section mobile-moon'
    moonSlot.innerHTML = '<div class="cp-section-label">Moon</div>'
    host.settings.element.querySelector('.cp-header')!.after(moonSlot)
    const layout = (): void => {
      const compact = this.media.matches
      const wasCompact = document.documentElement.classList.contains('is-mobile')
      document.documentElement.classList.toggle('is-mobile', compact)
      moonSlot.hidden = !compact
      if (compact) { moonSlot.append(host.moon); host.explore.append(host.footer) }
      else { moonHome.after(host.moon); footerHome.after(host.footer) }
      this.active = compact ? host.map.isOpen ? 'map' : host.camera.isOpen ? 'camera' : host.settings.opened ? 'settings' : null : null
      this.sync()
      if (wasCompact && !compact) {
        // Restoring desktop chrome must not replay its delayed boot fades.
        document.querySelectorAll<HTMLElement>('.look-picker, .site-footer, .controls-toggle, .cam-cta').forEach((el) => {
          el.getAnimations().forEach((a) => { if (a instanceof CSSAnimation && a.animationName === 'fadeIn') a.finish() })
        })
      }
      dispatchEvent(new Event('twlt:mobile-layout'))
    }
    this.media.addEventListener('change', layout)
    layout()

    this.el.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('button[data-panel]')
      if (b && !b.disabled) this.set(this.active === b.dataset.panel ? null : b.dataset.panel as MobilePanel)
    })
    host.explore.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLElement>('button')
      if (b?.dataset.tool || b?.dataset.cam || ['home', 'tour', 'trail', 'keys', 'yours'].includes(b?.dataset.act ?? '')) this.set(null)
    })
    document.addEventListener('pointerdown', (e) => {
      this.touch = e.pointerType !== 'mouse'
      if (this.active && (e.target as Element).matches('#canvas, #canvas2d')) this.set(null)
    }, true)
    addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !this.active) return
      if (document.querySelector('.shader-menu.is-open, .key-sheet.is-open')) return
      this.set(null)
      e.preventDefault()
    })
  }

  state(): { compact: boolean; panel: MobilePanel | null; hint: string | null } {
    return { compact: this.media.matches, panel: this.active, hint: this.gesture.inert ? null : this.hint }
  }

  set(panel: MobilePanel | null): ReturnType<MobileControls['state']> {
    if (panel !== null && panel !== 'map' && !(PANEL_IDS as readonly string[]).includes(panel)) throw new Error('Unknown mobile panel: use map, explore, looks, camera, settings, or null')
    if (!this.media.matches) return this.state()
    if (document.documentElement.dataset.view === '2d' && (panel === 'map' || panel === 'camera' || panel === 'explore')) return this.state()
    if (panel === this.active) return this.state()
    const previous = this.active
    const refocus = previous && (previous === 'map' ? this.host.map.el : this.panels[previous]).contains(document.activeElement)
    this.active = panel
    this.host.camera.toggle(panel === 'camera')
    if (this.host.settings.opened !== (panel === 'settings')) this.host.settings.toggle()
    this.host.map.toggle(panel === 'map')
    this.sync()
    const focus = panel ?? previous
    if (refocus && panel !== 'map') this.el.querySelector<HTMLButtonElement>(`[data-panel="${focus === 'camera' ? 'explore' : focus}"]`)?.focus({ preventScroll: true })
    return this.state()
  }

  reflect(panel: 'map' | 'camera' | 'settings', open: boolean): void {
    if (open) this.set(panel)
    else if (this.active === panel) this.set(null)
  }

  viewChanged(): void {
    this.set(null)
    this.sync()
  }

  update(): void {
    const { rig } = this.host
    const touch = this.touch || !this.fine.matches
    const help = rig.mode === 'walk' || rig.mode === 'fly'
      ? 'Use the movement pad to travel. Drag the scene to look around.'
      : 'Drag to look. Pinch to zoom. Tap a marker to see its name before visiting.'
    if (this.help.textContent !== help) this.help.textContent = help
    const hint = rig.focusArmed ? `${touch ? 'Tap' : 'Click'} a spot in the scene to focus.`
      : rig.tool === 'save' ? `${touch ? 'Press and hold' : 'Click'} a spot to save a view.`
      : rig.tool === 'pan' && rig.mode === 'free' ? 'Drag to move the view. Pinch to zoom.' : ''
    const on = !!hint && this.media.matches && !this.active && document.documentElement.dataset.view !== '2d'
      && !document.querySelector('.cam-yours-card:not([hidden]), .key-sheet.is-open')
    this.gesture.classList.toggle('is-on', on)
    this.gesture.classList.toggle('is-nav', rig.mode === 'walk' || rig.mode === 'fly')
    this.gesture.inert = !on
    if (hint && hint !== this.hint) {
      this.hint = hint
      this.gesture.querySelector('span')!.textContent = hint
    }
  }

  private sync(): void {
    const compact = this.media.matches
    const is2d = document.documentElement.dataset.view === '2d'
    document.documentElement.dataset.mobilePanel = this.active ?? 'none'
    for (const id of PANEL_IDS) {
      const open = compact && this.active === id
      this.panels[id].classList.toggle('is-mobile-open', open)
      this.panels[id].inert = compact ? !open : id === 'camera' ? !this.host.camera.isOpen : id === 'settings' ? !this.host.settings.opened : false
    }
    for (const { id } of ITEMS) {
      const open = compact && this.active === id
      const button = this.el.querySelector<HTMLButtonElement>(`[data-panel="${id}"]`)!
      button.setAttribute('aria-expanded', String(open))
      button.disabled = is2d && (id === 'map' || id === 'explore')
    }
    this.update()
  }
}
