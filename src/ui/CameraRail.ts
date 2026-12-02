/**
 * The camera rail: one column on the left edge (the look picker owns the right) that is the camera's
 * whole surface. At the top, Look Dev's visual camera controller — Look (drag) · Pan (Space) ·
 * Zoom + / % / − · Reset (R) — then Free / Director / Walk / Fly, Your views · Tour · Markers ·
 * Camera panel · Shortcuts, and Detail · Regenerate; plus the "Generating · Draft" status pill at top
 * centre. One system: the controller is not a second toolbar, it is the rail's first section, and the
 * old zoom / home buttons became it. The nine views live on the Camera
 * panel's map (numbered pins) and on ⌥1–9 · C / ⇧C — the rail no longer lists them.
 *
 * Collapsed it is a strip of icons; hover or focus opens the labels and their keys, and a delayed
 * tooltip says what each does. Look Dev's wake rule: the rail wakes on pointer movement and sleeps to
 * a hairline after 2.6 s idle — but never while hovered, focused, while a hand is on the camera
 * (drag, pinch, Space, a held key), while the shortcut sheet is open, or on a touch screen.
 * No backdrop-filter: a blur over a WebGL canvas that redraws every frame can show stale frames.
 *
 * Keys (skipped while typing, with ⌘/Ctrl, or while a menu or the sheet is open):
 *   F mode · C / ⇧C views · T tour · V markers · ? shortcuts · + / − zoom (⌥1–9: the nine views)
 *   R back to the shot you moved off (home when on one) · Esc the same, after closing the Camera panel
 *   or a focus pick · arrows orbit · ⇧arrows pan · Q / E (PgDn / PgUp) down / up
 *   Space tap = pause / play the day, hold = pan · N regenerate · L / ⇧L detail
 *   B save a view (click a point; ⌥-click saves without arming) · O obstacles soft / strict / off
 *   X walk ⇄ fly (from Free or Director: walk) · J follow the nearest trail, ⇧J the next one
 *   K the Camera panel · ⇧G glide ⇄ cut · , / . lens wider / longer · I depth of field · ⇧I pick focus
 *
 * Walk and Fly are first-person modes in the same radiogroup as Free / Director. In them W A S D (and
 * ↑ ↓) move, ← → turn, Shift runs / boosts, Q / E (PgDn / PgUp) sink / climb in Fly, a drag looks.
 * WASD is caught in the capture phase and only while walking or flying, so S still cycles the shader
 * in Free and Director. Pan and Save-a-point give way to Follow trail there (B keeps the pose as it is),
 * and touch screens get a hold-to-move pad (NavPad).
 *
 * "Your views" is one button (the rail has no height to spare): it opens a small card beside the rail
 * listing the views you saved — go, rename, delete, save this one, copy a link. They also show as diamonds on
 * the Camera panel's map; the card is where they are managed.
 */
import './camera-v2.css'
import type { CameraRig, HandTool } from '../render/CameraRig'
import type { LodController, LodPref } from '../render/Lod'
import { LOD_LABEL, LOD_LEVELS } from '../render/Lod'
import type { SavedViews } from './SavedViews'
import { AVOID_MODES, isNavMode, type AvoidMode, type CameraMode } from '../render/CameraRig'
import { NavPad } from './NavPad'

const svg = (body: string, size = 18): string =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
const ICON = {
  look: svg('<path d="M20.5 9.5C19.6 7 16.1 5 12 5c-5 0-9 2.9-9 6.5S7 18 12 18c4.4 0 8.1-2.2 8.9-5.2"/><path d="M21 6.5l-.5 3-3-.5"/><circle cx="12" cy="11.5" r="2"/>'),
  pan: svg('<path d="M12 3v18M3 12h18"/><path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>'),
  free: svg('<rect x="2.5" y="7" width="13.5" height="10.5" rx="2"/><path d="M16 11l5.5-3v8.5L16 13.5"/>'),
  director: svg('<rect x="3" y="8" width="18" height="12" rx="1.5"/><path d="M3 8l2.5-4.5L9 8M9 3.5L12.5 8M15 3.5L18.5 8"/>'),
  zoomIn: svg('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.4-4.4M11 8v6M8 11h6"/>'),
  zoomOut: svg('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.4-4.4M8 11h6"/>'),
  home: svg('<path d="M3 11.5L12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/>'),
  play: svg('<path d="M8 5.5v13l10.5-6.5z"/>'),
  pause: svg('<path d="M8.5 5.5v13M15.5 5.5v13"/>'),
  pin: svg('<path d="M12 21s-6-5.4-6-10.5a6 6 0 0 1 12 0C18 15.6 12 21 12 21z"/><circle cx="12" cy="10.5" r="2"/>'),
  keys: svg('<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17.5 10h.01M7.5 14h9"/>'),
  save: svg('<path d="M12 21s-6-5.4-6-10.5a6 6 0 0 1 12 0C18 15.6 12 21 12 21z"/><path d="M12 7.5v6M9 10.5h6"/>'),
  yours: svg('<path d="M7 3.5h10a1 1 0 0 1 1 1V21l-6-4-6 4V4.5a1 1 0 0 1 1-1z"/>'),
  avoid: svg('<path d="M12 3.5l5 7h-2.5l4 6h-13l4-6H7z"/><path d="M12 16.5V21"/>'),
  go: svg('<path d="M5 12h13M13 7l5 5-5 5"/>', 16),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>', 16),
  del: svg('<path d="M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13"/>', 16),
  link: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>', 16),
  walk: svg('<circle cx="13" cy="4.5" r="1.8"/><path d="M10.5 21l2-6 2.5 2.5V21M12.5 15l-1-5 4 2 2.5 1M11.5 10l-3 1.5-1 3.5"/>'),
  fly: svg('<path d="M2.5 13.5c3-1 5.5-1 9.5 1 4-4 6.5-6 10-6.5-1.5 3-4 6.5-8.5 9.5-3 0-7.5-1.5-11-4z"/><path d="M12 14.5l-1.5 5"/>'),
  trail: svg('<path d="M5 21c0-3 3-4 6-4.5s6-1.5 6-4.5-3-3.5-5.5-3.5S7 7.5 7 5.5 9 3 11 3" stroke-dasharray="2.6 2.4"/><circle cx="18.5" cy="4.5" r="1.6"/>'),
  camera: svg('<path d="M4 8.5h3l1.5-2.5h7L17 8.5h3a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.5" r="3.4"/>'),
  regen: svg('<path d="M20 11a8 8 0 0 0-14.3-4.6L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.6L20 16"/><path d="M20 20v-4h-4"/>'),
}

const IDLE_MS = 2600
const TIP_MS = 450

export interface RailHost {
  rig: CameraRig
  lod: LodController
  generating(): boolean
  regenerate(): void
  /** a tap of Space: pause / play the day */
  togglePause(): void
  markers: { readonly shown: boolean; toggle(): void }
  sheet: { readonly isOpen: boolean; toggle(): void }
  /** the saved views (lazy: they report through this rail's status pill) */
  saved(): SavedViews | null
  /** the Camera panel (lenses, moves, depth of field, the plan) */
  cameraPanel: { readonly isOpen: boolean; toggle(open?: boolean): void; close(): boolean; toggleDof(): boolean; pickFocus(on?: boolean): boolean }
}

const AVOID_LABEL: Record<AvoidMode, string> = { soft: 'Soft', strict: 'Strict', off: 'Off' }
const AVOID_TIP: Record<AvoidMode, string> = {
  soft: 'Soft: glides and views keep a clear line; your own moves may go into the forest',
  strict: 'Strict: the camera always stays above the canopy and keeps a clear line of sight',
  off: 'Off: only the ground, water and trunks hold the camera',
}

export class CameraRail {
  readonly el: HTMLElement
  readonly status: HTMLElement
  private readonly handle: HTMLElement
  private readonly tip: HTMLElement
  private readonly toolBtns: HTMLButtonElement[]
  private readonly modeBtns: HTMLButtonElement[]
  private readonly zoomOut: HTMLElement
  private readonly tourBtn: HTMLButtonElement
  private readonly markBtn: HTMLButtonElement
  private readonly lodBtn: HTMLButtonElement
  private readonly regenBtn: HTMLButtonElement
  private readonly yoursBtn: HTMLButtonElement
  private readonly avoidBtn: HTMLButtonElement
  private readonly trailBtn: HTMLButtonElement
  private readonly panelBtn: HTMLButtonElement
  private readonly pad: NavPad
  private trailIx = -1
  private readonly card: HTMLElement
  private cardFor = -1
  private sayTimer = 0
  private key = ''
  private zoomShown = ''
  private statusTimer = 0
  private wasGenerating = false
  private lastWake = performance.now()
  private asleep = false
  private tipTimer = 0
  private readonly pressed = new Set<string>()
  private readonly touch = window.matchMedia('(hover: none)')

  constructor(private readonly host: RailHost) {
    const el = (this.el = document.createElement('nav'))
    el.className = 'camera-rail'
    el.setAttribute('aria-label', 'Camera')
    const btn = (cls: string, ico: string, label: string, kbd = '', attrs: Record<string, string> = {}): string =>
      `<button type="button" class="cam-btn ${cls}" ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}>` +
      `<span class="cam-ico">${ico}</span><span class="cam-label">${label}</span>${kbd ? `<kbd>${kbd}</kbd>` : ''}</button>`
    el.innerHTML =
      `<div class="cam-group cam-hand" role="group" aria-label="Camera controller">` +
      `<div class="cam-group" role="radiogroup" aria-label="Drag tool">` +
      btn('', ICON.look, 'Look', 'Drag', { role: 'radio', 'data-tool': 'look', 'data-tip': 'Drag to look around the pivot' }) +
      btn('', ICON.pan, 'Pan', 'Space', { role: 'radio', 'data-tool': 'pan', 'data-tip': 'Drag to pan — up, down and across. Or hold Space, or ⇧-drag' }) +
      btn('cam-save', ICON.save, 'Save a view', 'B', { role: 'radio', 'data-tool': 'save', 'data-tip': 'Click a point to save a view of it — or ⌥-click anytime' }) +
      `</div>` +
      btn('cam-zoom-in', ICON.zoomIn, 'Zoom in', '+', { 'data-act': 'zoom-in', 'data-tip': 'Zoom in — or ⌘-scroll, pinch' }) +
      `<output class="cam-zoom" aria-live="off" aria-label="Zoom">100%</output>` +
      btn('cam-zoom-out', ICON.zoomOut, 'Zoom out', '−', { 'data-act': 'zoom-out', 'data-tip': 'Zoom out' }) +
      btn('', ICON.home, 'Reset', 'R', { 'data-act': 'home', 'data-tip': 'Glide home — or Esc, double-click' }) +
      `</div><span class="cam-sep" aria-hidden="true"></span>` +
      `<div class="cam-group cam-mode" role="radiogroup" aria-label="Camera mode">` +
      btn('', ICON.free, 'Free', 'F', { role: 'radio', 'data-cam': 'free', 'data-tip': 'Free camera — yours to move' }) +
      btn('', ICON.director, 'Director', 'F', { role: 'radio', 'data-cam': 'director', 'data-tip': 'Director — the authored drift' }) +
      btn('', ICON.walk, 'Walk', 'X', { role: 'radio', 'data-cam': 'walk', 'data-tip': 'Walk — land at eye height. WASD to walk, ⇧ to run, drag to look' }) +
      btn('', ICON.fly, 'Fly', 'X', { role: 'radio', 'data-cam': 'fly', 'data-tip': 'Fly — WASD, Q / E to sink and climb, ⇧ to boost' }) +
      `</div>` +
      btn('cam-trail', ICON.trail, 'Follow trail', 'J', { 'data-act': 'trail', 'aria-pressed': 'false', 'data-tip': 'Walk the nearest trail — ⇧J the next; any move key takes over' }) +
      `<span class="cam-sep" aria-hidden="true"></span>` +
      btn('cam-yours', ICON.yours, 'Your views', '', { 'data-act': 'yours', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', 'data-tip': 'The views you saved — go, rename, delete, share' }) +
      `<span class="cam-sep" aria-hidden="true"></span>` +
      `<div class="cam-group">` +
      btn('cam-tour', ICON.play, 'Tour the views', 'T', { 'data-act': 'tour', 'aria-pressed': 'false', 'data-tip': 'Fly through every view; a hand on the camera stops it' }) +
      btn('cam-marks', ICON.pin, 'View markers', 'V', { 'data-act': 'markers', 'aria-pressed': 'true', 'data-tip': 'Show the views as beacons in the valley' }) +
      btn('cam-avoid', ICON.avoid, 'Obstacles', 'O', { 'data-act': 'avoid', 'data-tip': AVOID_TIP.soft }) +
      btn('cam-panel', ICON.camera, 'Camera', 'K', { 'data-act': 'panel', 'aria-pressed': 'false', 'aria-controls': 'camera-panel', 'data-tip': 'Lenses, glides, depth of field and the plan' }) +
      btn('', ICON.keys, 'Shortcuts', '?', { 'data-act': 'keys', 'data-tip': 'Every key on one card' }) +
      `</div><span class="cam-sep" aria-hidden="true"></span>` +
      `<div class="cam-group">` +
      btn('cam-lod', `<span class="cam-pips">${'<i></i>'.repeat(4)}</span>`, 'Detail', 'L', { 'data-act': 'lod', 'data-tip': 'Level of detail — ⇧L steps down' }) +
      btn('cam-regen', ICON.regen, 'Regenerate', 'N', { 'data-act': 'regen', 'data-tip': 'A new valley from a new seed' }) +
      `</div>`
    this.toolBtns = [...el.querySelectorAll<HTMLButtonElement>('[data-tool]')]
    this.modeBtns = [...el.querySelectorAll<HTMLButtonElement>('[data-cam]')]
    this.zoomOut = el.querySelector('.cam-zoom')!
    this.tourBtn = el.querySelector('.cam-tour')!
    this.markBtn = el.querySelector('.cam-marks')!
    this.lodBtn = el.querySelector('.cam-lod')!
    this.regenBtn = el.querySelector('.cam-regen')!
    this.yoursBtn = el.querySelector('.cam-yours')!
    this.avoidBtn = el.querySelector('.cam-avoid')!
    this.trailBtn = el.querySelector('.cam-trail')!
    this.panelBtn = el.querySelector('.cam-panel')!
    this.yoursBtn.insertAdjacentHTML('beforeend', `<span class="cam-count" aria-hidden="true">0</span>`)
    this.card = document.createElement('div')
    this.card.className = 'cam-yours-card'
    this.card.id = 'cam-yours-card'
    this.card.setAttribute('role', 'dialog')
    this.card.setAttribute('aria-label', 'Your views')
    this.card.hidden = true
    this.yoursBtn.setAttribute('aria-controls', this.card.id)

    this.status = document.createElement('p')
    this.status.className = 'cam-status'
    this.status.setAttribute('role', 'status')
    this.status.setAttribute('aria-live', 'polite')
    this.handle = document.createElement('span')
    this.handle.className = 'cam-handle'
    this.handle.setAttribute('aria-hidden', 'true')
    this.tip = document.createElement('span')
    this.tip.className = 'cam-tip'
    this.tip.setAttribute('aria-hidden', 'true')
    document.body.append(el, this.handle, this.tip, this.status, this.card)
    this.wireCard()

    // a button press never steals focus from the picture (keys keep working)
    el.addEventListener('mousedown', (e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault() })
    el.addEventListener('click', (e) => this.click(e))
    window.addEventListener('keydown', (e) => this.keys(e))
    // W A S D belong to Walk and Fly — caught first, so the shader's S never sees them there
    window.addEventListener('keydown', (e) => this.navKeys(e), { capture: true })
    window.addEventListener('keyup', (e) => this.keyUp(e))
    window.addEventListener('blur', () => this.letGo())
    this.wireTips()
    this.wireWake()
    requestAnimationFrame(() => el.classList.add('is-in'))
    this.pad = new NavPad((code, down) => {
      // the pad's launch button is a held Space (a long press lifts off; a short one does nothing)
      if (code === 'Launch') { this.host.rig.holdSpace(down, 'pad'); this.wake(); return }
      if (down) this.pressed.add(code); else this.pressed.delete(code)
      this.steer(false)
      this.wake()
    })
  }

  /** X: walk ⇄ fly; from Free or Director it lands and walks */
  private toggleNav(): void {
    const rig = this.host.rig
    const to = rig.mode === 'walk' ? 'fly' : 'walk'
    if (isNavMode(rig.mode)) rig.noteGesture(to === 'fly' ? 'launch' : 'land')
    rig.setMode(to)
  }

  /** J: the nearest trail; ⇧J (or J again while following) the next one */
  private followTrail(next: boolean): void {
    const rig = this.host.rig
    const names = rig.trailNames()
    if (!names.length) { this.say('No trails yet'); return }
    let name: string
    if (next || rig.following) {
      const at = rig.following ? names.indexOf(rig.following) : this.trailIx
      this.trailIx = (at + 1) % names.length
      name = rig.followTrail(this.trailIx)
    } else {
      name = rig.followTrail()
      this.trailIx = names.indexOf(name)
    }
    this.say(`Trail · ${name}`)
  }

  private navKeys(e: KeyboardEvent): void {
    if (!NAV_KEYS.has(e.code) || !isNavMode(this.host.rig.mode)) return
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
    const t = e.target as HTMLElement | null
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable) return
    if (document.querySelector('[aria-expanded="true"], dialog[open]') || this.host.sheet.isOpen) return
    if (document.documentElement.dataset.view === '2d') return
    e.preventDefault()
    this.pressed.add(e.code)
    this.steer(e.shiftKey)
    this.wake()
  }

  /** in Director, reaching for the controller takes the camera (Free), from where it is */
  private take(): void {
    if (this.host.rig.mode === 'director') this.host.rig.setMode('free')
  }

  private click(e: MouseEvent): void {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button')
    if (!b || b.disabled) return
    const { rig, lod } = this.host
    this.hideTip()
    if (b.dataset.tool) { this.take(); rig.setTool(b.dataset.tool as HandTool) }
    else if (b.dataset.cam) rig.setMode(b.dataset.cam as CameraMode)
    else switch (b.dataset.act) {
      case 'zoom-in': this.take(); rig.zoomBy(0.35); break
      case 'zoom-out': this.take(); rig.zoomBy(-0.35); break
      case 'home': rig.resetView(); break
      case 'panel': this.host.cameraPanel.toggle(); break
      case 'tour': rig.tour(); break
      case 'markers': this.host.markers.toggle(); break
      case 'keys': this.host.sheet.toggle(); break
      case 'yours': this.openCard(this.card.hidden); break
      case 'avoid': this.cycleAvoid(e.shiftKey ? -1 : 1); break
      case 'lod': lod.cycle(e.shiftKey ? -1 : 1); break
      case 'regen': this.host.regenerate(); break
      case 'trail': if (rig.following && !e.shiftKey) rig.stopAuto(); else this.followTrail(e.shiftKey); break
    }
    this.update()
  }

  private keys(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey) return
    const t = e.target as HTMLElement | null
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || t?.isContentEditable) return
    if (document.querySelector('[aria-expanded="true"]') || this.host.sheet.isOpen) return
    const { rig, lod } = this.host
    // Space belongs to a focused button or link (it presses it); otherwise tap = pause, hold = pan
    if (e.code === 'Space') {
      if (t?.closest('button, a, [role="radio"], [role="menuitemradio"], summary')) return
      e.preventDefault()
      if (!e.repeat) { rig.holdSpace(true); this.wake() }
      return
    }
    if (e.key === 'Shift') { if (this.pressed.size) this.steer(true); return }
    if (e.key === '?') { e.preventDefault(); this.host.sheet.toggle(); return }
    if (e.altKey) return
    if (document.documentElement.dataset.view === '2d' && e.code !== 'KeyN' && e.code !== 'KeyL') return
    if (MOVE_KEYS.has(e.code)) {
      e.preventDefault()
      if (!this.pressed.has(e.code)) { this.take(); this.pressed.add(e.code) }
      this.steer(e.shiftKey)
      this.wake()
      return
    }
    let hit = true
    switch (e.code) {
      case 'KeyF': rig.setMode(rig.mode === 'free' ? 'director' : 'free'); break
      case 'KeyC': rig.cycleView(e.shiftKey ? -1 : 1); break
      case 'KeyT': rig.tour(); break
      // R: back to the shot a hand moved off (the panel's ↺ back); on a shot, home
      case 'KeyR': if (e.shiftKey || !rig.offShot || !rig.returnToShot()) rig.resetView(); break
      // Esc steps back one thing at a time: the Camera panel, an armed focus pick, then as R
      case 'Escape':
        if (this.host.cameraPanel.close()) break
        if (rig.focusArmed) { rig.armFocus(false); this.say('Focus pick cancelled'); break }
        if (!rig.offShot || !rig.returnToShot()) rig.resetView()
        break
      case 'KeyV': if (e.shiftKey) hit = false; else this.host.markers.toggle(); break // ⇧V is the 2D view (Controls)
      case 'Equal': case 'NumpadAdd': this.take(); rig.zoomBy(0.35); break
      case 'Minus': case 'NumpadSubtract': this.take(); rig.zoomBy(-0.35); break
      case 'KeyN': this.host.regenerate(); break
      case 'KeyB':
        // walking or flying, B keeps the pose as it stands (a click would leave for an orbit)
        if (isNavMode(rig.mode)) this.host.saved()?.saveCurrent()
        else { this.take(); rig.setTool(rig.tool === 'save' ? 'look' : 'save') }
        break
      case 'KeyX': this.toggleNav(); break
      case 'KeyJ': this.followTrail(e.shiftKey); break
      case 'KeyO': this.cycleAvoid(e.shiftKey ? -1 : 1); break
      case 'KeyL': lod.cycle(e.shiftKey ? -1 : 1); break
      case 'KeyK': this.host.cameraPanel.toggle(); break
      case 'KeyG':
        // G alone is 2D / 3D (ShaderPicker); ⇧G: glide ⇄ cut
        if (!e.shiftKey) { hit = false; break }
        rig.setMoves(rig.moves === 'glide' ? 'cut' : 'glide')
        this.say(rig.moves === 'glide' ? 'Moves · Glide' : 'Moves · Cut')
        break
      case 'Comma': case 'Period': {
        const mm = rig.stepLens(e.code === 'Comma' ? -1 : 1)
        this.say(`Lens · ${mm} mm`)
        break
      }
      case 'KeyI':
        if (e.shiftKey) { if (this.host.cameraPanel.pickFocus()) this.say('Click the picture to focus') }
        else this.say(this.host.cameraPanel.toggleDof() ? 'Depth of field · on' : 'Depth of field · off')
        break
      default: hit = false
    }
    if (hit) { e.preventDefault(); this.wake(); this.update() }
  }

  private keyUp(e: KeyboardEvent): void {
    if (e.code === 'Space') {
      if (this.host.rig.holdSpace(false)) this.host.togglePause()
      return
    }
    if (this.pressed.delete(e.code) || e.key === 'Shift') this.steer(e.shiftKey)
  }

  /**
   * held arrows orbit (⇧ pans), Q / E and PgDn / PgUp lower and raise the camera. Walking or flying:
   * W / ↑ and S / ↓ go, A / D sidestep, ← / → turn, ⇧ runs, Q / E sink and climb (Fly)
   */
  private steer(shift: boolean): void {
    const k = (c: string): number => (this.pressed.has(c) ? 1 : 0)
    const h = this.host.rig.held
    const x = k('ArrowRight') - k('ArrowLeft'), y = k('ArrowUp') - k('ArrowDown')
    if (isNavMode(this.host.rig.mode)) {
      h.fwd = k('KeyW') + k('ArrowUp') - k('KeyS') - k('ArrowDown')
      h.side = k('KeyD') - k('KeyA')
      h.yaw = x
      h.boost = shift ? 1 : 0
      h.lift = k('KeyE') + k('PageUp') - k('KeyQ') - k('PageDown')
      h.pitch = h.panX = h.panY = 0
      return
    }
    h.fwd = h.side = 0
    h.boost = 0
    h.yaw = shift ? 0 : x
    h.pitch = shift ? 0 : -y
    h.panX = shift ? x : 0
    h.panY = shift ? y : 0
    h.lift = k('KeyE') + k('PageUp') - k('KeyQ') - k('PageDown')
  }

  private letGo(): void {
    this.pressed.clear()
    this.steer(false)
    this.host.rig.holdSpace(false)
  }

  dismissTransient(): void {
    this.letGo()
    this.hideTip()
    this.openCard(false, false)
    this.pad.show(false, this.host.rig.mode === 'fly')
  }

  /** called every frame from main's chrome loop; touches the DOM only when something changed */
  update(): void {
    const { rig, lod } = this.host
    const ls = lod.state()
    const gen = this.host.generating()
    const sv = this.host.saved()
    const k = `${rig.mode}|${rig.view}|${rig.touring}|${rig.tool}|${this.host.markers.shown}|${ls.pref}|${ls.level}|${gen}|${sv?.version}|${rig.saved}|${rig.avoid}|${rig.following}|${this.host.cameraPanel.isOpen}`
    if (sv && !this.card.hidden && sv.version !== this.cardFor) this.renderCard()
    this.sleepTick()
    const z = rig.mode !== 'director' ? `${rig.zoomPercent()}%` : '—'
    if (z !== this.zoomShown) { this.zoomShown = z; this.zoomOut.textContent = z }
    this.pad.progress(rig.launchProgress())
    const html = document.documentElement
    const panelOpen = html.classList.contains('field-map-open') || html.classList.contains('fireside-open') || (html.classList.contains('is-mobile') && html.dataset.mobilePanel !== 'none')
    this.pad.show(isNavMode(rig.mode) && this.touch.matches && !panelOpen && html.dataset.view !== '2d', rig.mode === 'fly')
    if (k === this.key) return
    const modeChanged = this.key.split('|')[0] !== rig.mode || this.key.split('|')[1] !== String(rig.view)
    if (this.key.split('|')[0] !== rig.mode) this.steer(false)
    this.key = k
    const nav = isNavMode(rig.mode)
    this.el.classList.toggle('is-nav', nav)
    this.trailBtn.setAttribute('aria-pressed', String(!!rig.following))
    this.trailBtn.querySelector('.cam-label')!.innerHTML = rig.following ? `Following<b>${rig.following}</b>` : 'Follow trail'
    for (const b of this.toolBtns) b.setAttribute('aria-checked', String((rig.mode === 'free' && b.dataset.tool === rig.tool) || (nav && b.dataset.tool === 'look')))
    for (const b of this.modeBtns) b.setAttribute('aria-checked', String(b.dataset.cam === rig.mode))
    this.panelBtn.setAttribute('aria-pressed', String(this.host.cameraPanel.isOpen))
    this.tourBtn.setAttribute('aria-pressed', String(rig.touring))
    this.tourBtn.querySelector('.cam-ico')!.innerHTML = rig.touring ? ICON.pause : ICON.play
    this.tourBtn.querySelector('.cam-label')!.textContent = rig.touring ? 'Stop the tour' : 'Tour the views'
    this.markBtn.setAttribute('aria-pressed', String(this.host.markers.shown))
    const n = sv?.list.length ?? 0
    const count = this.yoursBtn.querySelector('.cam-count')!
    count.textContent = String(n)
    count.classList.toggle('on', n > 0)
    this.yoursBtn.classList.toggle('is-here', !!rig.saved)
    this.yoursBtn.setAttribute('aria-label', `Your views: ${n} saved`)
    this.avoidBtn.querySelector('.cam-label')!.innerHTML = `Obstacles<b>${AVOID_LABEL[rig.avoid]}</b>`
    this.avoidBtn.setAttribute('aria-label', `Obstacles: ${AVOID_LABEL[rig.avoid]}. Press to change.`)
    this.avoidBtn.dataset.tip = AVOID_TIP[rig.avoid]
    this.avoidBtn.dataset.avoid = rig.avoid
    this.avoidBtn.dataset.avoid = rig.avoid
    // pips: 4 = High … 1 = Draft
    const on = LOD_LEVELS.length - LOD_LEVELS.indexOf(ls.level)
    this.lodBtn.querySelectorAll('i').forEach((i, n) => i.classList.toggle('on', n < on))
    const prefLabel = ls.pref === 'auto' ? `Auto · ${LOD_LABEL[ls.target]}` : LOD_LABEL[ls.pref as Exclude<LodPref, 'auto'>]
    this.lodBtn.querySelector('.cam-label')!.innerHTML = `Detail<b>${prefLabel}</b>`
    this.lodBtn.setAttribute('aria-label', `Detail: ${prefLabel}. Press to change.`)
    this.el.classList.toggle('is-generating', gen)
    this.regenBtn.disabled = gen
    // status pill: present while the valley builds, then names the level it settled on
    if (gen) clearTimeout(this.sayTimer)
    clearTimeout(this.statusTimer)
    if (gen) {
      this.status.textContent = `Generating · ${LOD_LABEL[ls.level]}`
      this.status.classList.add('on')
    } else if (this.wasGenerating) {
      this.status.textContent = LOD_LABEL[ls.level]
      this.statusTimer = window.setTimeout(() => this.status.classList.remove('on'), 900)
    }
    this.wasGenerating = gen
    if (modeChanged) this.wake()
  }

  // ── tooltips: one floating card beside the rail, after a beat ──

  private wireTips(): void {
    this.el.addEventListener('pointerover', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tip]')
      if (!b || e.pointerType === 'touch') return
      clearTimeout(this.tipTimer)
      this.tipTimer = window.setTimeout(() => this.showTip(b), this.tip.classList.contains('on') ? 60 : TIP_MS)
    })
    this.el.addEventListener('pointerleave', () => this.hideTip())
    this.el.addEventListener('scroll', () => this.hideTip(), { passive: true })
    this.el.addEventListener('focusin', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tip]')
      if (b?.matches(':focus-visible')) { clearTimeout(this.tipTimer); this.tipTimer = window.setTimeout(() => this.showTip(b), TIP_MS) }
    })
    this.el.addEventListener('focusout', () => this.hideTip())
  }

  private showTip(b: HTMLElement): void {
    if (this.asleep || !b.isConnected) return
    const r = b.getBoundingClientRect(), rail = this.el.getBoundingClientRect()
    this.tip.textContent = b.dataset.tip ?? ''
    this.tip.style.left = `${Math.round(rail.right + 10)}px`
    this.tip.style.top = `${Math.round(r.top + r.height / 2)}px`
    this.tip.classList.add('on')
  }

  private hideTip(): void {
    clearTimeout(this.tipTimer)
    this.tip.classList.remove('on')
  }

  // ── a word on the status pill ("Saved · Hero Peak", "Obstacles · Strict") ──

  say(msg: string): void {
    if (this.host.generating()) return
    clearTimeout(this.sayTimer)
    this.status.textContent = msg
    this.status.classList.add('on')
    this.sayTimer = window.setTimeout(() => this.status.classList.remove('on'), 1600)
  }

  private cycleAvoid(step: number): void {
    const rig = this.host.rig
    const i = AVOID_MODES.indexOf(rig.avoid)
    const next = AVOID_MODES[(i + step + AVOID_MODES.length) % AVOID_MODES.length]
    rig.setAvoid(next)
    this.say(`Obstacles · ${AVOID_LABEL[next]}`)
    this.update()
  }

  // ── your views: the card beside the rail ──

  private openCard(open: boolean, focusBack = true): void {
    if (open === !this.card.hidden) return
    this.card.hidden = !open
    this.yoursBtn.setAttribute('aria-expanded', String(open))
    this.hideTip()
    if (open) {
      this.renderCard()
      this.placeCard()
      requestAnimationFrame(() => this.card.querySelector<HTMLElement>('[data-go], [data-act="save-here"]')?.focus())
      this.wake()
    } else if (focusBack) {
      this.yoursBtn.focus({ preventScroll: true })
    }
  }

  private placeCard(): void {
    const r = this.yoursBtn.getBoundingClientRect(), rail = this.el.getBoundingClientRect()
    const h = this.card.offsetHeight || 240
    const top = Math.max(12, Math.min(innerHeight - h - 12, r.top + r.height / 2 - 40))
    this.card.style.left = `${Math.round(rail.right + 10)}px`
    this.card.style.top = `${Math.round(top)}px`
  }

  private renderCard(): void {
    const sv = this.host.saved()
    if (!sv) return
    this.cardFor = sv.version
    const here = this.host.rig.saved
    const esc = (t: string): string => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
    const rows = sv.list.map((v) =>
      `<li class="cam-yours-row${v.id === here ? ' is-here' : ''}" data-id="${v.id}">` +
      `<button type="button" class="cam-yours-go" data-go="${v.id}"${v.id === here ? ' aria-current="true"' : ''}>` +
      `<span class="cam-yours-dot" aria-hidden="true"></span><span class="cam-yours-name">${esc(v.name)}</span></button>` +
      `<button type="button" class="cam-yours-icon" data-rename="${v.id}" aria-label="Rename ${esc(v.name)}" title="Rename">${ICON.edit}</button>` +
      `<button type="button" class="cam-yours-icon" data-del="${v.id}" aria-label="Delete ${esc(v.name)}" title="Delete">${ICON.del}</button>` +
      `</li>`).join('')
    this.card.innerHTML =
      `<header class="cam-yours-head"><span>Your views</span><span class="cam-yours-n">${sv.list.length} of 12</span></header>` +
      (rows ? `<ul class="cam-yours-list">${rows}</ul>` :
        `<p class="cam-yours-empty">${matchMedia('(hover: hover) and (pointer: fine)').matches
          ? 'Press <kbd>B</kbd> and click a point in the valley — or <kbd>⌥</kbd>-click anywhere — to keep a view of it.'
          : 'Choose Save in Explore, then press and hold a spot in the valley — or save the current view below.'}</p>`) +
      `<footer class="cam-yours-foot">` +
      `<button type="button" class="cam-yours-act" data-act="save-here">${ICON.save}<span>Save this view</span></button>` +
      `<button type="button" class="cam-yours-act" data-act="copy-link">${ICON.link}<span>Copy link</span></button>` +
      `</footer>`
    if (!this.card.hidden) this.placeCard()
  }

  private wireCard(): void {
    const card = this.card
    card.addEventListener('mousedown', (e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault() })
    card.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button')
      const sv = this.host.saved()
      if (!b || !sv) return
      if (b.dataset.go) { sv.go(b.dataset.go); this.update() }
      else if (b.dataset.rename) this.renameRow(b.dataset.rename)
      else if (b.dataset.del) {
        const row = b.closest('li')
        const next = (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLElement>('[data-go]')?.dataset.go
        sv.remove(b.dataset.del)
        this.renderCard()
        ;(next ? card.querySelector<HTMLElement>(`[data-go="${next}"]`) : card.querySelector<HTMLElement>('[data-act="save-here"]'))?.focus()
      } else if (b.dataset.act === 'save-here') {
        this.take()
        const v = sv.saveCurrent()
        this.renderCard()
        card.querySelector<HTMLElement>(`[data-go="${v.id}"]`)?.focus()
      } else if (b.dataset.act === 'copy-link') {
        const url = new URL(location.href)
        url.searchParams.set('view', sv.link())
        void navigator.clipboard?.writeText(url.toString()).then(() => this.say('Link copied'), () => this.say(url.search))
      }
    })
    card.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement) instanceof HTMLInputElement) return
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.openCard(false); return }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
        const items = [...card.querySelectorAll<HTMLElement>('[data-go], .cam-yours-act')]
        const i = items.indexOf(document.activeElement as HTMLElement)
        const j = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
        e.preventDefault()
        items[j]?.focus()
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        const id = (document.activeElement as HTMLElement | null)?.dataset.go
        if (id) { e.preventDefault(); card.querySelector<HTMLButtonElement>(`[data-del="${id}"]`)?.click() }
      } else if (e.key === 'F2') {
        const id = (document.activeElement as HTMLElement | null)?.dataset.go
        if (id) { e.preventDefault(); this.renameRow(id) }
      }
      e.stopPropagation()
    })
    // a press anywhere else closes it
    addEventListener('pointerdown', (e) => {
      if (card.hidden) return
      const t = e.target as Node
      if (card.contains(t) || this.yoursBtn.contains(t)) return
      this.openCard(false, false)
    }, { capture: true })
    addEventListener('resize', () => { if (!card.hidden) this.placeCard() })
  }

  private renameRow(id: string): void {
    const sv = this.host.saved()
    const row = this.card.querySelector<HTMLElement>(`li[data-id="${id}"]`)
    const v = sv?.list.find((s) => s.id === id)
    if (!sv || !row || !v) return
    const go = row.querySelector<HTMLElement>('[data-go]')!
    const input = document.createElement('input')
    input.className = 'cam-yours-input'
    input.value = v.name
    input.maxLength = 40
    input.setAttribute('aria-label', 'View name')
    go.replaceWith(input)
    input.focus()
    input.select()
    let done = false
    const finish = (commit: boolean): void => {
      if (done) return
      done = true
      if (commit && input.value.trim()) sv.rename(id, input.value)
      this.renderCard()
      this.card.querySelector<HTMLElement>(`[data-go="${id}"]`)?.focus()
    }
    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') { e.preventDefault(); finish(true) }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false) }
    })
    input.addEventListener('blur', () => finish(true))
  }

  // ── wake and sleep, Look Dev's rule ──

  private wireWake(): void {
    const poke = (): void => this.wake()
    addEventListener('pointermove', poke, { passive: true })
    addEventListener('pointerdown', poke, { passive: true })
    addEventListener('wheel', poke, { passive: true })
    this.el.addEventListener('focusin', poke)
  }

  private wake(): void {
    this.lastWake = performance.now()
    if (this.asleep) this.setAsleep(false)
  }

  private sleepTick(): void {
    const stay =
      this.touch.matches || this.host.rig.handActive || this.host.sheet.isOpen || !this.card.hidden ||
      this.host.rig.tool === 'save' ||
      this.el.matches(':hover, :focus-within') || document.documentElement.classList.contains('is-booting')
    if (stay) { this.lastWake = performance.now(); if (this.asleep) this.setAsleep(false); return }
    if (!this.asleep && performance.now() - this.lastWake > IDLE_MS) this.setAsleep(true)
  }

  private setAsleep(on: boolean): void {
    this.asleep = on
    this.el.classList.toggle('is-asleep', on)
    this.handle.classList.toggle('on', on)
    if (on) this.hideTip()
  }
}

const MOVE_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyQ', 'KeyE', 'PageUp', 'PageDown'])
const NAV_KEYS = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD'])
