import * as THREE from 'three'
import { FieldNavigation, TRAVEL_MODES, type MapPlace, type TravelMode } from '../render/FieldNavigation'
import type { World } from '../render/World'
import { FieldMapTerrain, MAP_SIZE } from './FieldMapTerrain'
import { mapParams } from './fieldMapParams'
import './field-map.css'

const svg = (path: string): string => `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`
export const MAP_ICON = svg('<path d="m3 5 6-2 6 2 6-2v16l-6 2-6-2-6 2Zm6-2v16M15 5v16"/>')
const CLOSE = svg('<path d="m6 6 12 12M18 6 6 18"/>')
const ICONS: Record<MapPlace['icon'], string> = {
  fire: svg('<path d="M12 3c1 5 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-6 0 3 2 4 2 4s3-4 1-10Z"/>'),
  water: svg('<path d="M3 7q3-3 6 0t6 0 6 0M3 12q3-3 6 0t6 0 6 0M3 17q3-3 6 0t6 0 6 0"/>'),
  peak: svg('<path d="m2 20 8-16 5 9 2-4 5 11ZM7 10l3 2 3-2"/>'),
  tree: svg('<path d="m12 2-6 8h3l-5 8h16l-5-8h3ZM12 18v4"/>'),
  meadow: svg('<path d="M4 20h16M8 20l-3-9M12 20V6m4 14 3-9M9 9l3 3 3-3"/>'),
  canoe: svg('<path d="M2 10q10 14 20 0H2ZM12 10l6-7M16 5l3-3 2 2-3 3"/>'),
}
const MODES: Record<TravelMode, { label: string; action: string; hint: string }> = {
  guided: { label: 'Guided Tour', action: 'Start tour', hint: 'Follow the trail automatically.' },
  wayfinding: { label: 'Find my way', action: 'Set compass', hint: 'Explore with your compass.' },
  glide: { label: 'Scenic glide', action: 'Fly here', hint: 'Take the scenic route.' },
}
const metres = (n: number): string => n >= 1000 ? `${(n / 1000).toFixed(1)} km` : `${Math.round(n)} m`
const NS = 'http://www.w3.org/2000/svg'

interface FieldMapHost {
  navigation: FieldNavigation
  world(): World | null
  closeOther(): void
}

export class FieldMap {
  readonly el = document.createElement('dialog')
  readonly button = document.createElement('button')
  private readonly terrain = new FieldMapTerrain()
  private readonly hud = document.createElement('div')
  private readonly chart: HTMLElement
  private readonly pins: HTMLElement
  private readonly trails: SVGGElement
  private readonly leaders: SVGGElement
  private readonly route: SVGPathElement
  private readonly approach: SVGPathElement
  private readonly here: SVGGElement
  private readonly bearing = new THREE.Vector3()
  private readonly mainAction: HTMLButtonElement
  private opened = false
  private returnTo: HTMLElement | null = null
  private closeTimer = 0
  private world: World | null = null
  private contentKey = ''
  private hudKey = ''
  private params = mapParams()
  onToggle: ((open: boolean) => void) | null = null

  constructor(private readonly host: FieldMapHost) {
    const el = this.el
    el.id = 'field-map'
    el.className = 'field-map'
    el.setAttribute('aria-labelledby', 'fm-title')
    el.innerHTML = `
      <header class="fm-head">
        <h2 id="fm-title">Field map</h2>
        <button type="button" class="fm-close" data-action="close" aria-label="Put away the map">${CLOSE}</button>
      </header>
      <div class="fm-body">
        <div class="fm-atlas">
          <div class="fm-chart">
            <svg class="fm-lines" viewBox="0 0 ${MAP_SIZE} ${MAP_SIZE}" aria-hidden="true">
              <g class="fm-trails"></g><path class="fm-approach"/><path class="fm-route"/><g class="fm-leaders"></g>
            </svg>
            <div class="fm-pins" role="group" aria-label="Places to explore"></div>
            <svg class="fm-position" viewBox="0 0 ${MAP_SIZE} ${MAP_SIZE}" aria-label="Your position and facing direction" role="img">
              <g class="fm-here"><path d="M0-20 9-5 0-9-9-5Z"/><circle r="5"/></g>
            </svg>
            <div class="fm-north" aria-hidden="true">${svg('<path d="M12 21V3m-5 6 5-6 5 6"/>')}<span>N</span></div>
            <p class="fm-loading" role="status">Drawing the valley…</p>
          </div>
          <div class="fm-legend"><span><i></i>Footpaths</span><span class="fm-scale"><i></i>500 m</span><span class="fm-location">You</span></div>
        </div>
        <section class="fm-trip" aria-label="Plan a journey">
          <div class="fm-modes" role="group" aria-label="How would you like to travel?" aria-describedby="fm-mode-hint">${TRAVEL_MODES.map((mode) =>
            `<button type="button" data-travel="${mode}" aria-pressed="false">${MODES[mode].label}</button>`).join('')}
          </div>
          <div class="fm-destination" aria-live="polite" aria-atomic="true">
            <h3>Choose a place</h3>
            <p class="fm-distance">Tap a marker to begin</p>
          </div>
          <button type="button" class="fm-go" data-action="go" disabled><span>Go</span></button>
          <p class="fm-mode-hint" id="fm-mode-hint"></p>
          <p class="fm-error" role="alert"></p>
        </section>
      </div>`
    this.chart = el.querySelector('.fm-chart')!
    this.chart.prepend(this.terrain.canvas)
    this.pins = el.querySelector('.fm-pins')!
    this.trails = el.querySelector('.fm-trails')!
    this.leaders = el.querySelector('.fm-leaders')!
    this.route = el.querySelector('.fm-route')!
    this.approach = el.querySelector('.fm-approach')!
    this.here = el.querySelector('.fm-here')!
    this.mainAction = el.querySelector('.fm-go')!
    this.button.type = 'button'
    this.button.className = 'field-map-button'
    this.button.setAttribute('aria-controls', el.id)
    this.button.setAttribute('aria-expanded', 'false')
    this.button.innerHTML = `${MAP_ICON}<span>Open your map</span><kbd>U</kbd>`
    this.button.addEventListener('click', () => this.toggle())
    this.hud.className = 'fm-hud'
    this.hud.inert = true
    this.hud.innerHTML = `<button type="button" class="fm-bearing" data-action="open" aria-label="Open the journey map">
      <svg class="fm-compass" width="36" height="36" viewBox="0 0 36 36" aria-hidden="true"><circle cx="18" cy="18" r="15"/><g><path d="m18 6 5 19-5-4-5 4Z"/></g></svg>
      <span><strong></strong><small></small></span>${MAP_ICON}</button>
      <button type="button" class="fm-pause" data-action="pause" aria-label="Pause the tour">${svg('<path d="M8 5v14M16 5v14"/>')}</button>
      <button type="button" class="fm-cancel" data-action="cancel" aria-label="End this journey">${CLOSE}</button>`
    document.body.append(this.button, this.hud, el)
    el.addEventListener('click', (e) => {
      const b = (e.target as Element).closest<HTMLButtonElement>('button')
      if (!b || b.disabled) return
      if (b.dataset.place) this.select(b.dataset.place)
      else if (b.dataset.travel) { host.navigation.setMode(b.dataset.travel as TravelMode); this.contentKey = ''; this.update() }
      else if (b.dataset.action === 'close') this.close()
      else if (b.dataset.action === 'go') {
        try { this.start() } catch (error) { el.querySelector('.fm-error')!.textContent = (error as Error).message }
      }
    })
    el.addEventListener('cancel', (e) => { e.preventDefault(); this.close() })
    let backdropDown = false
    el.addEventListener('pointerdown', (e) => { backdropDown = e.target === el })
    el.addEventListener('pointerup', (e) => { if (backdropDown && e.target === el) this.close(); backdropDown = false })
    this.hud.addEventListener('click', (e) => {
      const action = (e.target as Element).closest<HTMLElement>('button')?.dataset.action
      if (action === 'open') this.toggle(true)
      else if (action === 'cancel') host.navigation.cancel()
      else if (action === 'pause') {
        try {
          if (host.navigation.journey?.status === 'walking') host.navigation.pause()
          else host.navigation.resume()
        } catch { this.toggle(true) }
      }
      this.update()
    })
    addEventListener('keydown', (e) => {
      const shortcut = e.code === 'KeyU' && !e.metaKey && !e.ctrlKey && !e.altKey
      if (el.open) {
        if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.code === 'KeyD') { this.close(); return }
        if (e.key === 'Escape' || shortcut) {
          e.preventDefault()
          if (!e.repeat) { if (shortcut) this.toggle(); else this.close() }
        }
        if (e.key === 'Tab') {
          const focusable = [...el.querySelectorAll<HTMLElement>('button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), [tabindex="0"]')]
            .filter((n) => n.getClientRects().length && !n.closest('[inert]'))
          const i = focusable.indexOf(document.activeElement as HTMLElement)
          e.preventDefault()
          focusable[(i + (e.shiftKey ? -1 : 1) + focusable.length) % focusable.length]?.focus()
        }
        if (e.key.startsWith('Arrow') && (e.target as HTMLElement).dataset.place) {
          e.preventDefault()
          const buttons = [...this.pins.querySelectorAll<HTMLButtonElement>('button')]
          const i = buttons.indexOf(e.target as HTMLButtonElement), step = ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 1
          buttons[(i + step + buttons.length) % buttons.length]?.focus({ preventScroll: true })
        }
        // Button activation stays native; scene shortcuts never reach the picture behind the map.
        e.stopImmediatePropagation()
      } else if (shortcut && !e.repeat && !e.defaultPrevented
        && !(e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable="true"]'))
        && !document.querySelector('.key-sheet.is-open, .vm-menu[aria-hidden="false"], dialog[open]')
        && document.documentElement.dataset.view !== '2d') {
        e.preventDefault()
        this.toggle()
      }
    }, { capture: true })
    new ResizeObserver(() => { if (this.isOpen) this.placePins() }).observe(this.chart)
    addEventListener('twlt:map-params', () => { this.params = mapParams(); this.update() })
  }

  get isOpen(): boolean { return this.opened }

  toggle(on = !this.opened): void {
    if (on === this.opened) return
    if (on && document.documentElement.dataset.view === '2d') throw new Error('The field map belongs to the 3D valley.')
    clearTimeout(this.closeTimer)
    if (on) {
      this.returnTo = document.activeElement as HTMLElement | null
      this.host.closeOther()
      this.opened = true
      this.params = mapParams()
      this.host.navigation.rig.holdNavigation(true)
      if (!this.el.open) this.el.showModal()
      this.el.getBoundingClientRect()
      this.el.classList.add('is-open')
      this.contentKey = ''
      this.update()
      this.placePins()
      this.el.querySelector<HTMLButtonElement>(this.host.navigation.selected ? `[data-place="${this.host.navigation.selected}"]` : '.fm-close')?.focus({ preventScroll: true })
    } else {
      this.opened = false
      this.el.classList.remove('is-open')
      this.host.navigation.rig.holdNavigation(false)
      const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
      this.closeTimer = window.setTimeout(() => {
        this.el.close()
        if (this.returnTo?.isConnected && this.returnTo.getClientRects().length && !this.returnTo.closest('[inert]')) this.returnTo.focus({ preventScroll: true })
      }, reduced ? 120 : Math.min(260, this.params.fold))
    }
    document.documentElement.classList.toggle('field-map-open', on)
    this.button.setAttribute('aria-expanded', String(on))
    this.onToggle?.(on)
  }

  close(): void { this.toggle(false) }

  select(id: string | null): void {
    this.host.navigation.select(id)
    this.contentKey = ''
    this.el.querySelector('.fm-error')!.textContent = ''
    this.update()
  }

  start(id?: string, mode?: TravelMode): void {
    this.host.navigation.start(id, mode)
    this.close()
    this.update()
  }

  update(): void {
    const nav = this.host.navigation
    nav.update()
    this.updateHud()
    const world = this.host.world()
    if (!this.opened) {
      if (this.world !== world) this.world = null
      return
    }
    const ready = nav.ready
    this.el.classList.toggle('is-ready', ready)
    this.pins.inert = !ready
    if (world && world !== this.world) {
      this.world = world
      this.terrain.setWorld(world, nav.places())
      this.trails.replaceChildren()
      for (const trail of world.trails) {
        const path = document.createElementNS(NS, 'path')
        path.setAttribute('d', this.terrain.path(trail.points))
        this.trails.append(path)
      }
      this.pins.innerHTML = nav.places().map((p) => `<button type="button" class="fm-pin" data-place="${p.id}" aria-pressed="false">${ICONS[p.icon]}<span>${p.name}</span></button>`).join('')
      this.placePins()
      this.contentKey = ''
    }
    this.terrain.draw(document.documentElement.dataset.mode === 'light' ? 'light' : 'dark', this.params)
    const { rig } = nav, eye = rig.camera.position
    const [x, y] = this.terrain.point(eye.x, eye.z), f = rig.camera.getWorldDirection(this.bearing)
    const a = Math.atan2(f.x, -f.z) * 180 / Math.PI
    this.here.setAttribute('transform', `translate(${Math.max(24, Math.min(MAP_SIZE - 24, x))} ${Math.max(40, Math.min(MAP_SIZE - 24, y))}) rotate(${a}) scale(${MAP_SIZE / Math.max(1, this.chart.clientWidth)})`)
    const outside = x < 0 || y < 0 || x > MAP_SIZE || y > MAP_SIZE
    const location = outside ? 'Beyond map' : 'You'
    if (this.el.querySelector('.fm-location')!.textContent !== location) this.el.querySelector('.fm-location')!.textContent = location
    const route = nav.plan(), place = nav.selected ? nav.place(nav.selected) : null
    const key = `${ready}|${nav.generation}|${place?.id}|${nav.mode}|${Math.round(route?.length ?? 0)}|${Math.round(route?.joinDistance ?? 0)}`
    if (key === this.contentKey) return
    this.contentKey = key
    this.pins.querySelectorAll<HTMLButtonElement>('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.place === nav.selected)))
    this.el.querySelectorAll<HTMLButtonElement>('[data-travel]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.travel === nav.mode)))
    this.el.querySelector('.fm-destination h3')!.textContent = place?.name ?? 'Choose a place'
    let detail = 'Tap a marker to begin'
    let hint = MODES[nav.mode].hint
    if (place) {
      if (nav.mode === 'guided' && route && route.gap <= 12) {
        detail = `${metres(route.length)} · ${Math.max(1, Math.round(route.length / 150))} min`
        if (route.joinDistance > 12) hint = `Joins the trail ${metres(route.joinDistance)} away.`
      } else if (nav.mode === 'glide') detail = `${metres(Math.hypot(place.x - eye.x, place.z - eye.z))} away`
      else {
        detail = route ? `${metres(route.length)} by trail` : 'No mapped trail'
        if (route && route.gap > 12) hint = 'Final approach is unmapped.'
      }
      if (nav.mode === 'guided' && (!route || route.gap > 12)) {
        detail = 'No guided route'
        hint = 'Choose Find my way or Scenic glide.'
      }
    }
    this.el.querySelector('.fm-distance')!.textContent = detail
    this.el.querySelector('.fm-mode-hint')!.textContent = hint
    this.mainAction.disabled = !ready || !place || (nav.mode === 'guided' && (!route || route.gap > 12))
    this.mainAction.querySelector('span')!.textContent = !ready ? 'Loading…' : !place ? 'Go' : MODES[nav.mode].action
    this.route.setAttribute('d', route && place && nav.mode !== 'glide' ? this.terrain.path(route.points) : '')
    this.approach.setAttribute('d', place && nav.mode === 'glide' ? `M${x},${y}L${this.terrain.point(place.x, place.z).join(',')}`
      : route && place && route.joinDistance > 4 ? `M${x},${y}L${this.terrain.point(route.points[0], route.points[2]).join(',')}` : '')
  }

  private placePins(): void {
    const width = this.chart.clientWidth
    if (!width || !this.world) return
    const compact = width < 240
    this.chart.classList.toggle('is-compact', compact)
    const scale = width / MAP_SIZE, used: { x: number; y: number; w: number }[] = []
    const eye = this.host.navigation.rig.camera.position, here = this.terrain.point(eye.x, eye.z)
    const hx = Math.max(24, Math.min(MAP_SIZE - 24, here[0])) * scale
    const hy = Math.max(40, Math.min(MAP_SIZE - 24, here[1])) * scale
    used.push({ x: hx, y: hy, w: 44 })
    this.leaders.replaceChildren()
    const layout: { pin: HTMLButtonElement; mx: number; my: number; x: number; y: number; w: number }[] = []
    let crowded = false
    for (const place of this.host.navigation.places()) {
      const pin = this.pins.querySelector<HTMLButtonElement>(`[data-place="${place.id}"]`)
      if (!pin) continue
      const [mx, my] = this.terrain.point(place.x, place.z)
      const w = compact ? width / 3 - 4 : Math.max(76, place.name.length * 6 + 12)
      let x = mx * scale, y = my * scale
      const collides = (cx: number, cy: number): boolean => used.some((p) => Math.abs(cx - p.x) < (w + p.w) / 2 + 4 && Math.abs(cy - p.y) < 52)
      let found = false
      for (const radius of [0, 44, 72, 100, 132, 168]) {
        for (let i = 0; i < 12; i++) {
          const angle = i * Math.PI / 6 - Math.PI / 2
          const cx = Math.max(w / 2 + 4, Math.min(width - w / 2 - 4, mx * scale + Math.cos(angle) * radius))
          const cy = Math.max(28, Math.min(width - 28, my * scale + Math.sin(angle) * radius))
          if (!collides(cx, cy)) { x = cx; y = cy; found = true; break }
        }
        if (found) break
      }
      if (!found) crowded = true
      used.push({ x, y, w })
      layout.push({ pin, mx, my, x, y, w })
    }
    // Twelve compact slots leave room for the seven places and the live position arrow.
    if (compact || crowded) {
      this.chart.classList.add('is-compact')
      const w = width / 3 - 4
      const slots = Array.from({ length: 12 }, (_, i) => ({
        x: width * (i % 3 + 0.5) / 3,
        y: width * (Math.floor(i / 3) + 0.5) / 4,
      })).filter((p) => Math.abs(p.x - hx) >= (w + 44) / 2 + 2 || Math.abs(p.y - hy) >= 46)
      layout.sort((a, b) => a.my - b.my || a.mx - b.mx)
      for (const p of layout) {
        slots.sort((a, b) => Math.hypot(a.x - p.mx * scale, a.y - p.my * scale) - Math.hypot(b.x - p.mx * scale, b.y - p.my * scale))
        const slot = slots.shift()
        if (slot) { p.x = slot.x; p.y = slot.y }
        p.w = w
      }
    }
    for (const { pin, mx, my, x, y, w } of layout) {
      pin.style.left = `${x / width * 100}%`
      pin.style.top = `${y / width * 100}%`
      pin.style.width = `${w}px`
      const line = document.createElementNS(NS, 'path')
      line.setAttribute('d', `M${mx},${my}L${x / scale},${y / scale}`)
      this.leaders.append(line)
      const dot = document.createElementNS(NS, 'circle')
      dot.setAttribute('cx', String(mx)); dot.setAttribute('cy', String(my)); dot.setAttribute('r', '3')
      this.leaders.append(dot)
    }
    this.el.querySelector<HTMLElement>('.fm-scale i')!.style.width = `${500 / this.terrain.metresAcross * width}px`
  }

  private updateHud(): void {
    const nav = this.host.navigation, j = nav.journey
    const html = document.documentElement
    const show = !!j && !this.opened && html.dataset.view !== '2d'
    this.hud.classList.toggle('is-on', show)
    this.hud.inert = !show
    if (!j) return
    const eye = nav.rig.camera.position, f = nav.rig.camera.getWorldDirection(this.bearing)
    const dx = j.place.walk.x - eye.x, dz = j.place.walk.z - eye.z
    const angle = Math.atan2(dx, -dz) - Math.atan2(f.x, -f.z)
    this.hud.querySelector('.fm-compass g')!.setAttribute('transform', `rotate(${angle * 180 / Math.PI} 18 18)`)
    const distance = metres(j.mode === 'guided' ? j.remaining : Math.hypot(dx, dz))
    const key = `${j.place.id}|${j.mode}|${j.status}|${distance}`
    if (key === this.hudKey) return
    this.hudKey = key
    this.hud.querySelector('strong')!.textContent = j.place.name
    this.hud.querySelector('small')!.textContent = j.status === 'arrived' ? 'Arrived'
      : j.status === 'paused' ? 'Tour paused'
      : j.status === 'interrupted' ? 'You have the controls'
      : j.mode === 'glide' ? 'Gliding'
      : j.mode === 'guided' ? `${distance} to go`
      : `${distance} away`
    const pause = this.hud.querySelector<HTMLButtonElement>('.fm-pause')!
    pause.hidden = j.mode !== 'guided' || j.status === 'arrived'
    pause.setAttribute('aria-label', j.status === 'walking' ? 'Pause the tour' : 'Resume the tour')
    pause.innerHTML = j.status === 'walking' ? svg('<path d="M8 5v14M16 5v14"/>') : svg('<path d="m9 5 11 7-11 7Z"/>')
  }

  state(): ReturnType<FieldNavigation['state']> & { open: boolean } {
    return { ...this.host.navigation.state(), open: this.isOpen }
  }
}
