/**
 * The Camera panel (ported from Axe & Kiln's ui/CameraPanel.tsx + DofSection.tsx, re-made for a valley):
 * a small director's desk docked on the right. Opening it does not resize the canvas: the rig glides the
 * projection's centre into what is left of the picture (CameraRig.setPictureShift — a view offset, so
 * every raycast, marker and post pass follows), which is Axe & Kiln's one-FLIP stage move, done in the
 * lens instead of the layout.
 *
 * - The plan: the valley from above, north up. Relief is lit by the live sun, so the shadow side of every
 *   ridge turns with the time of day; contours every 50 m, the lake, the forest, the trails, the campfire
 *   and the canoe. The nine views are numbered pins (⌥1–⌥9) with a wedge toward what each frames, your
 *   saved views are diamonds, and the camera itself is the accent wedge — its true lens width. Click a pin
 *   to fly there.
 * - Lens: Native (the view's own 42° lens) or 18 / 24 / 35 / 50 / 85 mm, full-frame equivalent.
 * - Moves: Glide or Cut, and the glide speed. Obstacles: Soft / Strict / Off.
 * - Depth of field (Dof.ts): aperture, focus (Auto / Point — click the picture / Manual distance), film
 *   format, focus peaking, and a readout of the zone that is sharp. Operator breath.
 *
 * One dock at a time: it and the Controls panel (P) close each other. Esc closes it (CameraRail's Esc).
 * No backdrop-filter: blur over the live canvas can show stale frames; the card is a dense paper instead.
 */
import * as THREE from 'three'
import { CAMERA_MOVES, LENSES, SPEED_MAX, SPEED_MIN, fovLens, type AvoidMode, type CameraRig } from '../render/CameraRig'
import { DOF_FOCUS, FORMAT_LABEL, FORMATS, FSTOPS, type Dof, type DofFocus, type DofFormat } from '../render/Dof'
import { sunDirection } from '../render/sky'
import { VIEWS, type ViewId } from '../render/views'
import type { World } from '../render/World'
import type { SavedViews } from './SavedViews'
import { MOBILE_QUERY } from './MobileControls'
import './camera-panel.css'

export interface CameraPanelHost {
  rig: CameraRig
  dof: Dof
  world(): World | null
  /** 0–1, the day's clock (the plan's relief is lit by its sun) */
  timeOfDay(): number
  saved(): SavedViews | null
  /** the other dock (Controls): closed when this one opens */
  closeOther(): void
  say(msg: string): void
  /** the render tier ('low' has no depth of field) */
  tier(): string
}

const PLAN = 272
const GRID = 136
/** the card's width and its margin from the window edge, CSS px */
const CARD_W = 304
const CARD_INSET = 16
const NS = 'http://www.w3.org/2000/svg'
const AVOID: { id: AvoidMode; label: string; tip: string }[] = [
  { id: 'soft', label: 'Soft', tip: 'Glides and views keep a clear line; your own moves may go into the forest' },
  { id: 'strict', label: 'Strict', tip: 'The camera always stays above the canopy with a clear line of sight' },
  { id: 'off', label: 'Off', tip: 'Only the ground, the water and the trunks hold the camera' },
]
const FOCUS_LABEL: Record<DofFocus, string> = { auto: 'Auto', point: 'Point', manual: 'Distance' }
const FOCUS_TIP: Record<DofFocus, string> = {
  auto: 'Focus on what the camera is framed on (the pivot in Free; the centre of the picture walking or flying)',
  point: 'Focus on a point you click in the picture',
  manual: 'Focus at a set distance',
}
const BACK = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>'
const CLOSE = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>'
const TARGET = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg>'
/** the Camera button's glyph: a camera body whose lens is an aperture (the blades turn on hover / while open) */
const CAMERA_GLYPH = '<svg class="cam-cta__glyph" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 8.5h3.2l1.7-2.5h7.2l1.7 2.5h3.2v10.5H3.5z"/><g class="cam-cta__iris"><circle cx="12" cy="13.5" r="3.6"/><path d="M12 9.9l1.6 2.8M15.1 12.3l-1.6 2.8M13.6 16.6h-3.2M8.9 14.7l1.6-2.8M10.4 11.1h3.2"/></g></svg>'
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const metres = (m: number): string => (!Number.isFinite(m) ? '∞' : m >= 1000 ? `${(m / 1000).toFixed(m >= 10000 ? 0 : 1)} km` : m >= 10 ? `${Math.round(m)} m` : `${m.toFixed(1)} m`)
const fstopText = (n: number): string => `f/${n < 10 ? n.toFixed(1).replace(/\.0$/, '') : Math.round(n)}`
/** the manual focus slider is logarithmic: 1 m to 3 km */
const DIST_LO = Math.log(1), DIST_HI = Math.log(3000)
const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] => {
  const n = document.createElementNS(NS, tag)
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v))
  return n
}

/** the plan's palette, per theme: land, forest, rock, water (rgb 0–255), contour ink */
const PALETTE = {
  dark: { land: [60, 56, 48], forest: [46, 60, 44], rock: [74, 70, 63], snow: [108, 106, 102], water: [46, 86, 108], deep: [28, 56, 76], night: 0.42 },
  light: { land: [226, 219, 204], forest: [184, 198, 168], rock: [206, 198, 186], snow: [246, 244, 240], water: [168, 196, 208], deep: [120, 160, 180], night: 0.7 },
}

/** the Director drift's knobs on the rig (moved here from the old Controls panel) */
type DriftKey = 'orbitSpeed' | 'baseRadius' | 'baseHeight'
const DRIFT_TEXT: Record<DriftKey, (v: number) => string> = {
  orbitSpeed: (v) => `${(v / 0.05).toFixed(2).replace(/0$/, '')}×`,
  baseRadius: (v) => `${Math.round(v)} m`,
  baseHeight: (v) => `${Math.round(v)} m`,
}

export class CameraPanel {
  readonly el: HTMLElement
  private open = false
  private readonly plan: HTMLCanvasElement
  private readonly vec: SVGSVGElement
  private readonly live: SVGGElement
  private readonly sun: SVGGElement
  private readonly pins: SVGGElement
  private readonly paths: SVGGElement
  private readonly status: HTMLElement
  private readonly back: HTMLButtonElement
  private readonly lensRow: HTMLElement
  private readonly lensNote: HTMLElement
  private readonly speed: HTMLInputElement
  private readonly speedLabel: HTMLElement
  private readonly dofBody: HTMLElement
  private readonly dist: HTMLInputElement
  private readonly readout: HTMLElement
  private key = ''
  /** the Camera button: its own place beside the Controls button, not a row inside that panel */
  private readonly cta: HTMLButtonElement
  private ctaKey = ''
  // the plan: the world it was drawn for, the square it covers (centre x, z and side, m), the baked relief
  private planWorld: World | null = null
  private span = { cx: 0, cz: 0, side: 4000 }
  private cells: { h: Float32Array; nx: Float32Array; ny: Float32Array; nz: Float32Array; forest: Float32Array; contour: Uint8Array } | null = null
  private shadeKey = ''
  private pinsKey = ''
  private readonly img = new ImageData(GRID, GRID)
  private readonly grid = document.createElement('canvas')
  private readonly sunDir = new THREE.Vector3()
  private readonly fwd = new THREE.Vector3()

  constructor(private readonly host: CameraPanelHost) {
    const el = (this.el = document.createElement('aside'))
    el.className = 'camera-panel'
    el.id = 'camera-panel'
    el.setAttribute('aria-label', 'Camera')
    el.inert = true
    el.innerHTML = `
      <header class="cmp-head">
        <div><h2 class="cmp-title">Camera</h2><p class="cmp-sub">A small director’s desk</p></div>
        <button type="button" class="cmp-close" data-act="close" title="Close (K or Esc)" aria-label="Close the Camera panel">${CLOSE}</button>
      </header>
      <div class="cmp-scroll">
        <div class="cmp-plan">
          <canvas width="${PLAN * 2}" height="${PLAN * 2}" aria-hidden="true"></canvas>
          <svg viewBox="0 0 ${PLAN} ${PLAN}" role="group" aria-label="Plan of the valley, north up, with the views"></svg>
        </div>
        <div class="cmp-status"><span class="cmp-shot"></span><button type="button" class="cmp-back" data-act="back" hidden>${BACK}<span></span></button></div>
        <section class="cmp-view-chooser">
          <h3 class="cmp-label">Choose a viewpoint</h3>
          <div class="cmp-views" role="group" aria-label="Scenic views">${VIEWS.map((v, i) =>
            `<button type="button" data-pin="v:${v.id}" aria-pressed="false"><span class="cmp-view-num">${i + 1}</span><span>${esc(v.label)}</span></button>`).join('')}</div>
        </section>
        <section class="cmp-sec">
          <h3 class="cmp-label">Lens <span>full-frame equivalent</span></h3>
          <div class="cmp-seg cmp-lens" role="group" aria-label="Lens">${LENSES.map((mm) => `<button type="button" data-lens="${mm ?? 'native'}" aria-pressed="false" title="${mm === null ? 'The view’s own lens' : `${mm} mm`}">${mm === null ? 'Native' : mm}</button>`).join('')}</div>
          <p class="cmp-note cmp-lens-note"></p>
        </section>
        <section class="cmp-sec">
          <div class="cmp-row"><span class="cmp-key">Camera moves</span>
            <div class="cmp-seg cmp-mini" role="group" aria-label="Camera moves">${CAMERA_MOVES.map((m) => `<button type="button" data-moves="${m}" aria-pressed="false" title="${m === 'glide' ? 'Glide between shots along a clear arc' : 'Cut straight to each shot'} (⇧G)">${m === 'glide' ? 'Glide' : 'Cut'}</button>`).join('')}</div>
          </div>
          <div class="cmp-row"><label class="cmp-key" for="cmp-speed">Speed</label>
            <input id="cmp-speed" class="cmp-range" type="range" min="${SPEED_MIN}" max="${SPEED_MAX}" step="0.05">
            <span class="cmp-val cmp-speed-val"></span>
          </div>
          <div class="cmp-row"><span class="cmp-key">Obstacles</span>
            <div class="cmp-seg cmp-mini" role="group" aria-label="Obstacles">${AVOID.map((a) => `<button type="button" data-avoid="${a.id}" aria-pressed="false" title="${esc(a.tip)} (O)">${a.label}</button>`).join('')}</div>
          </div>
          <p class="cmp-note cmp-touch-note cmp-avoid-note"></p>
          <div class="cmp-row"><span class="cmp-key" title="A slow hand-held drift on a resting shot">Operator breath</span>
            <button type="button" class="cmp-switch" role="switch" aria-checked="false" data-act="breath" aria-label="Operator breath"><i></i></button>
          </div>
        </section>
        <section class="cmp-sec cmp-drift" hidden>
          <h3 class="cmp-label">Director’s drift <span>the authored flight, F</span></h3>
          <div class="cmp-row"><label class="cmp-key" for="cmp-drift-speed" title="How fast the drift travels its path">Pace</label>
            <input id="cmp-drift-speed" class="cmp-range" type="range" min="0" max="0.15" step="0.001" data-drift="orbitSpeed">
            <span class="cmp-val" data-drift-val="orbitSpeed"></span>
          </div>
          <div class="cmp-row"><label class="cmp-key" for="cmp-drift-range" title="How far the drift wanders from its centre">Range</label>
            <input id="cmp-drift-range" class="cmp-range" type="range" min="0" max="160" step="1" data-drift="baseRadius">
            <span class="cmp-val" data-drift-val="baseRadius"></span>
          </div>
          <div class="cmp-row"><label class="cmp-key" for="cmp-drift-height" title="How high above the ground the drift flies">Height</label>
            <input id="cmp-drift-height" class="cmp-range" type="range" min="4" max="80" step="1" data-drift="baseHeight">
            <span class="cmp-val" data-drift-val="baseHeight"></span>
          </div>
        </section>
        <section class="cmp-sec cmp-dof">
          <div class="cmp-row"><h3 class="cmp-key cmp-key--head">Depth of field <kbd>I</kbd></h3>
            <button type="button" class="cmp-switch" role="switch" aria-checked="false" data-act="dof" aria-label="Depth of field"><i></i></button>
          </div>
          <div class="cmp-dof-body">
            <div class="cmp-row"><span class="cmp-key" title="A wider aperture (smaller number) blurs more">Aperture</span>
              <div class="cmp-seg cmp-stops" role="group" aria-label="Aperture">${FSTOPS.map((n) => `<button type="button" data-fstop="${n}" aria-pressed="false">${n}</button>`).join('')}</div>
            </div>
            <div class="cmp-row"><span class="cmp-key">Focus</span>
              <div class="cmp-seg cmp-mini" role="group" aria-label="Focus">${DOF_FOCUS.map((m) => `<button type="button" data-focus="${m}" aria-pressed="false" title="${esc(FOCUS_TIP[m])}">${FOCUS_LABEL[m]}</button>`).join('')}</div>
            </div>
            <button type="button" class="cmp-wide cmp-pick" data-act="pick" aria-pressed="false">${TARGET}<span>Pick a focus point</span><kbd>⇧I</kbd></button>
            <div class="cmp-row cmp-dist-row"><label class="cmp-key" for="cmp-dist">Distance</label>
              <input id="cmp-dist" class="cmp-range" type="range" min="0" max="1" step="0.001">
              <span class="cmp-val cmp-dist-val"></span>
            </div>
            <div class="cmp-row"><span class="cmp-key" title="A larger sheet of film at the same framing blurs more">Format</span>
              <div class="cmp-seg cmp-mini" role="group" aria-label="Film format">${(Object.keys(FORMATS) as DofFormat[]).map((f) => `<button type="button" data-format="${f}" aria-pressed="false">${FORMAT_LABEL[f].replace('Large 4×5', '4×5')}</button>`).join('')}</div>
            </div>
            <div class="cmp-row"><span class="cmp-key" title="Paints in-focus edges, as a camera monitor does">Focus peaking</span>
              <button type="button" class="cmp-switch" role="switch" aria-checked="false" data-act="peaking" aria-label="Focus peaking"><i></i></button>
            </div>
            <p class="cmp-note cmp-readout" aria-live="polite"></p>
          </div>
        </section>
        <p class="cmp-foot cmp-mouse-note">Drag the picture to look around · right- or ⇧-drag to pan · scroll to dolly. R glides back to the shot.</p>
        <p class="cmp-foot cmp-touch-note">Drag to look around. Pinch to zoom. Choose Pan or Save in Explore for more ways to move and keep a view.</p>
        <div class="cmp-actions">
          <button type="button" class="cmp-text" data-act="defaults" title="Native lens, Glide at 1×, Soft obstacles, breath on, depth of field off">Camera defaults</button>
          <button type="button" class="cmp-text" data-act="home" title="Glide home to the opening shot (⇧R)">Home <kbd>⇧R</kbd></button>
        </div>
      </div>`
    document.body.appendChild(el)

    const cta = (this.cta = document.createElement('button'))
    cta.type = 'button'
    cta.className = 'cam-cta'
    cta.setAttribute('aria-controls', 'camera-panel')
    cta.setAttribute('aria-expanded', 'false')
    cta.title = 'Camera — lens, moves, depth of field and the plan (K)'
    cta.innerHTML = `${CAMERA_GLYPH}<span class="cam-cta__text"><span class="cam-cta__label">Camera</span><span class="cam-cta__lens"></span></span><i class="cam-cta__dof" aria-hidden="true"></i>`
    cta.addEventListener('click', () => this.toggle())
    document.body.appendChild(cta)

    // on a phone the Looks sit just above the sheet, so they need its height as it is laid out
    new ResizeObserver(() => document.documentElement.style.setProperty('--cmp-sheet-h', `${Math.round(el.offsetHeight)}px`)).observe(el)

    this.plan = el.querySelector('canvas')!
    this.vec = el.querySelector('.cmp-plan svg')!
    this.paths = this.vec.appendChild(svg('g', { class: 'pl-paths' }))
    this.sun = this.vec.appendChild(svg('g', { class: 'pl-sun' }))
    this.live = this.vec.appendChild(svg('g', { class: 'pl-live', 'pointer-events': 'none' }))
    this.pins = this.vec.appendChild(svg('g', { class: 'pl-pins' }))
    this.live.innerHTML = '<path class="pl-wedge"/><circle class="pl-eye" r="3.2"/>'
    this.sun.innerHTML = '<circle class="pl-sun-disc" r="5"/><path class="pl-sun-rays"/><text class="pl-sun-label" text-anchor="middle"></text>'
    const n = svg('text', { class: 'pl-north', x: PLAN - 12, y: 17, 'text-anchor': 'middle' }); n.textContent = 'N'
    this.vec.append(svg('path', { class: 'pl-north-arrow', d: `M${PLAN - 12},20l-3.5,7h7z` }), n)
    this.status = el.querySelector('.cmp-shot')!
    this.back = el.querySelector('.cmp-back')!
    this.lensRow = el.querySelector('.cmp-lens')!
    this.lensNote = el.querySelector('.cmp-lens-note')!
    this.speed = el.querySelector('#cmp-speed')!
    this.speedLabel = el.querySelector('.cmp-speed-val')!
    this.dofBody = el.querySelector('.cmp-dof-body')!
    this.dist = el.querySelector('#cmp-dist')!
    this.readout = el.querySelector('.cmp-readout')!
    this.grid.width = this.grid.height = GRID

    el.addEventListener('click', (e) => this.click(e))
    this.vec.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      const p = (e.target as Element).closest('[data-pin]')
      if (!p) return
      e.preventDefault(); e.stopPropagation()
      this.goPin(p.getAttribute('data-pin')!)
    })
    this.speed.addEventListener('input', () => this.host.rig.setMoves(this.host.rig.moves, Number(this.speed.value)))
    this.dist.addEventListener('input', () => {
      const m = Math.exp(DIST_LO + Number(this.dist.value) * (DIST_HI - DIST_LO))
      this.host.dof.set({ focus: 'manual', distance: Math.round(m * 10) / 10 })
    })
    el.querySelectorAll<HTMLInputElement>('[data-drift]').forEach((r) => r.addEventListener('input', () => {
      const k = r.dataset.drift as DriftKey
      this.host.rig[k] = Number(r.value)
      this.key = ''
    }))
    addEventListener('resize', () => this.shift())
    addEventListener('twlt:mobile-layout', () => this.shift())
  }

  get isOpen(): boolean { return this.open }
  onToggle: ((open: boolean) => void) | null = null

  /** CSS px the open card covers on the right of a desktop window (0 when shut or on a phone) */
  rightInset(): number { return this.open && !this.phone() ? CARD_W + CARD_INSET : 0 }

  toggle(open = !this.open): boolean {
    if (open === this.open) return open
    this.open = open
    if (open) this.host.closeOther()
    const back = !open && this.el.contains(document.activeElement)
    this.el.classList.toggle('is-open', open)
    this.cta.setAttribute('aria-expanded', String(open))
    this.el.inert = !open
    document.documentElement.classList.toggle('camera-docked', open)
    if (!open && this.host.rig.focusArmed) this.host.rig.armFocus(false)
    if (back) document.querySelector<HTMLElement>('.camera-rail [data-act="panel"]')?.focus()
    this.shift()
    this.onToggle?.(open)
    this.key = ''
    if (open) this.update()
    return open
  }

  /** for the rail's Esc: true if it was open */
  close(): boolean { if (!this.open) return false; this.toggle(false); return true }

  /** I: depth of field on or off */
  toggleDof(): boolean {
    const d = this.host.dof
    const on = !d.settings.on
    d.set({ on })
    this.host.say(on ? (this.host.tier() === 'low' ? 'Depth of field on (not drawn on the Low tier)' : `Depth of field · ${fstopText(d.settings.fstop)}`) : 'Depth of field off')
    return on
  }

  /** ⇧I: arm the focus pick (turning depth of field on, focus Point) — the next click on the picture focuses */
  pickFocus(on = !this.host.rig.focusArmed): boolean {
    const { rig, dof } = this.host
    if (on && !dof.settings.on) dof.set({ on: true })
    // Closing a compact panel normally cancels a pick; close it before arming this one.
    if (on && this.phone()) this.toggle(false)
    rig.armFocus(on)
    if (on) this.host.say(matchMedia('(hover: none), (pointer: coarse)').matches ? 'Tap the picture to focus' : 'Click the picture to focus')
    return on
  }

  /** the rig picked a point (CameraRig.onFocusPick) */
  focusAt(p: THREE.Vector3 | null): void {
    const { dof, rig } = this.host
    if (!p) { this.host.say('Nothing there to focus on'); return }
    dof.point.copy(p)
    dof.hasPoint = true
    const d = p.clone().sub(rig.camera.position).dot(rig.camera.getWorldDirection(this.fwd))
    dof.set({ on: true, focus: 'point', distance: Math.round(Math.max(0.5, d) * 10) / 10 })
    this.host.say(`Focused at ${metres(d)}`)
  }

  private phone(): boolean { return matchMedia(MOBILE_QUERY).matches }

  private shift(): void {
    this.host.rig.setPictureShift(this.rightInset(), innerWidth)
  }

  private click(e: MouseEvent): void {
    const t = (e.target as Element).closest<HTMLElement | SVGElement>('button, [data-pin]')
    if (!t) return
    const { rig, dof } = this.host
    const d = t.dataset
    if (d.pin) { this.goPin(d.pin); return }
    if (d.lens) { rig.setLens(d.lens === 'native' ? null : Number(d.lens)); return }
    if (d.moves) { rig.setMoves(d.moves as typeof rig.moves); return }
    if (d.avoid) { rig.setAvoid(d.avoid as AvoidMode); return }
    if (d.fstop) { dof.set({ fstop: Number(d.fstop), on: true }); return }
    if (d.focus) {
      const f = d.focus as DofFocus
      dof.set({ focus: f, on: true })
      if (f === 'point' && !dof.hasPoint) this.pickFocus(true)
      return
    }
    if (d.format) { dof.set({ format: d.format as DofFormat }); return }
    switch (d.act) {
      case 'close': this.toggle(false); break
      case 'back': rig.returnToShot(); break
      case 'breath': rig.setBreath(!rig.breathOn); break
      case 'dof': this.toggleDof(); break
      case 'peaking': dof.set({ peaking: !dof.settings.peaking }); break
      case 'pick': this.pickFocus(); break
      case 'home': rig.resetView(); break
      case 'defaults':
        rig.setLens(null); rig.setMoves('glide', 1); rig.setAvoid('soft'); rig.setBreath(true)
        dof.set({ on: false, peaking: false, focus: 'auto' })
        this.host.say('Camera defaults')
        break
    }
  }

  private goPin(id: string): void {
    const { rig } = this.host
    if (id.startsWith('v:')) rig.goToView(id.slice(2) as ViewId)
    else this.host.saved()?.go(id.slice(2))
    if (this.phone()) this.toggle(false)
  }

  /** per frame from main.ts: controls when something changed; the live plan every frame while open */
  update(): void {
    this.syncCta()
    if (!this.open) return
    const { rig, dof } = this.host
    const s = dof.settings, L = dof.last
    const shot = rig.shot
    const viewName = (id: string | null | undefined): string => VIEWS.find((v) => v.id === id)?.label ?? ''
    const savedName = (id: string | null | undefined): string => this.host.saved()?.list.find((v) => v.id === id)?.name ?? 'your view'
    const shotName = rig.view ? viewName(rig.view) : rig.saved ? savedName(rig.saved) : shot ? (shot.kind === 'view' ? viewName(shot.id) : shot.kind === 'saved' ? savedName(shot.id) : 'Your pick') : ''
    const how = rig.mode === 'walk' ? 'walking' : rig.mode === 'fly' ? 'flying' : rig.mode === 'director' ? 'director' : rig.offShot ? 'free look' : rig.travelling ? (rig.route.cut ? 'cut — the way was blocked' : 'gliding') : ''
    const k = [shotName, how, rig.mode, rig.orbitSpeed, rig.baseRadius, rig.baseHeight, rig.offShot, rig.lensMm, Math.round(rig.fov), rig.moves, rig.speed, rig.avoid, rig.breathOn, rig.focusArmed,
      s.on, s.fstop, s.focus, Math.round(s.distance), s.format, s.peaking, dof.hasPoint, Math.round(L.focus), Math.round(L.hyperfocal), L.reason, this.host.tier()].join('|')
    if (k !== this.key) {
      this.key = k
      this.status.textContent = [shotName || 'Free', how].filter(Boolean).join(' · ')
      this.back.hidden = !rig.offShot || !shot
      this.back.querySelector('span')!.textContent = `Back to the shot`
      this.back.title = `Glide back to ${shotName || 'the shot'}, keeping the lens (R)`
      const press = (sel: string, on: (b: HTMLElement) => boolean): void =>
        this.el.querySelectorAll<HTMLElement>(sel).forEach((b) => b.setAttribute('aria-pressed', String(on(b))))
      press('[data-lens]', (b) => (b.dataset.lens === 'native' ? rig.lensMm === null : Number(b.dataset.lens) === rig.lensMm))
      press('[data-moves]', (b) => b.dataset.moves === rig.moves)
      press('[data-avoid]', (b) => b.dataset.avoid === rig.avoid)
      this.el.querySelector('.cmp-avoid-note')!.textContent = AVOID.find((a) => a.id === rig.avoid)!.tip
      press('[data-fstop]', (b) => Math.abs(Number(b.dataset.fstop) - s.fstop) < 0.05)
      press('[data-focus]', (b) => b.dataset.focus === s.focus)
      press('[data-format]', (b) => b.dataset.format === s.format)
      press('[data-act="pick"]', () => rig.focusArmed)
      const sw = (act: string, on: boolean): void => this.el.querySelector(`[data-act="${act}"]`)!.setAttribute('aria-checked', String(on))
      sw('breath', rig.breathOn); sw('dof', s.on); sw('peaking', s.peaking)
      const mm = rig.lensMm ?? fovLens(rig.fov)
      const hfov = 2 * Math.atan(Math.tan((rig.targetFov() * Math.PI) / 360) * (innerWidth / Math.max(1, innerHeight))) * (180 / Math.PI)
      this.lensNote.textContent = `${rig.lensMm === null ? `Native ≈ ${Math.round(mm)} mm` : `${mm} mm`} · ${Math.round(hfov)}° across`
      if (document.activeElement !== this.speed) this.speed.value = String(rig.speed)
      this.speedLabel.textContent = `${rig.speed.toFixed(2).replace(/0$/, '').replace(/\.0$/, '')}×`
      this.dofBody.classList.toggle('is-on', s.on)
      this.el.querySelector('.cmp-dof')!.classList.toggle('is-on', s.on)
      this.el.classList.toggle('dof-manual', s.focus === 'manual')
      if (document.activeElement !== this.dist) this.dist.value = String((Math.log(Math.max(1, s.distance)) - DIST_LO) / (DIST_HI - DIST_LO))
      this.el.querySelector('.cmp-dist-val')!.textContent = metres(s.distance)
      this.readout.textContent = this.zone()
      const drift = this.el.querySelector<HTMLElement>('.cmp-drift')!
      drift.hidden = rig.mode !== 'director'
      drift.querySelectorAll<HTMLInputElement>('[data-drift]').forEach((r) => {
        const k = r.dataset.drift as DriftKey
        if (document.activeElement !== r) r.value = String(rig[k])
        drift.querySelector(`[data-drift-val="${k}"]`)!.textContent = DRIFT_TEXT[k](rig[k])
      })
    }
    this.drawPlan()
  }

  /** the Camera button's live readout: the lens in use, and a lit dot while depth of field is on */
  private syncCta(): void {
    const { rig, dof } = this.host
    const mm = Math.round(rig.lensMm ?? fovLens(rig.fov))
    const k = `${mm}|${dof.settings.on}|${rig.mode}|${this.open}`
    if (k === this.ctaKey) return
    this.ctaKey = k
    this.cta.querySelector('.cam-cta__lens')!.textContent = `${mm} mm`
    this.cta.classList.toggle('has-dof', dof.settings.on)
    this.cta.setAttribute('aria-label', `Camera: ${mm} mm lens${dof.settings.on ? ', depth of field on' : ''}. ${this.open ? 'Close' : 'Open'} the camera panel (K)`)
  }

  /** the depth of field as a photographer reads it: the focus, and the zone from near to far that is sharp */
  private zone(): string {
    const { dof } = this.host
    const s = dof.settings, L = dof.last
    if (!s.on) return ''
    if (L.reason === 'Low tier' || this.host.tier() === 'low') return 'Not drawn on the Low tier — choose Medium or High to see it.'
    if (!L.active || !L.focus) return `${fstopText(s.fstop)} · waiting for a frame`
    const S = L.focus, H = L.hyperfocal
    const near = (H * S) / (H + S), far = S < H ? (H * S) / (H - S) : Infinity
    return `${Math.round(L.mm)} mm ${fstopText(L.fstop)} · focus ${metres(S)} · sharp ${metres(near)} – ${metres(far)}${S >= H ? ' (past hyperfocal)' : ''}`
  }

  // ─── the plan ───

  private toPlan(x: number, z: number): [number, number] {
    const { cx, cz, side } = this.span
    return [((x - cx) / side + 0.5) * PLAN, ((z - cz) / side + 0.5) * PLAN]
  }

  /** what the plan covers: the square around everything worth pointing at (the views, the camp), padded */
  private frame(w: World): void {
    const { rig } = this.host
    const xs: number[] = [w.fire.x], zs: number[] = [w.fire.z]
    for (const v of VIEWS) {
      try { const p = rig.viewPose(v.id); xs.push(p.eye.x, p.target.x); zs.push(p.eye.z, p.target.z) } catch { /* not yet resolvable */ }
    }
    const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs)
    const half = w.hf.world / 2
    const side = Math.min(w.hf.world, Math.max(x1 - x0, z1 - z0) * 1.18 + 200)
    const clampC = (c: number): number => Math.min(half - side / 2, Math.max(-half + side / 2, c))
    this.span = { cx: clampC((x0 + x1) / 2), cz: clampC((z0 + z1) / 2), side }
  }

  /** sample the land once per world: heights, normals, forest, and where a 50 m contour crosses */
  private bake(w: World): void {
    const N = GRID, n = N * N
    const h = new Float32Array(n), forest = new Float32Array(n)
    const { cx, cz, side } = this.span
    const step = side / N
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = cx + (i + 0.5 - N / 2) * step, z = cz + (j + 0.5 - N / 2) * step
      h[j * N + i] = w.heightAt(x, z)
      forest[j * N + i] = w.hf.ecoAt(x, z, 3)
    }
    const nx = new Float32Array(n), ny = new Float32Array(n), nz = new Float32Array(n), contour = new Uint8Array(n)
    const at = (i: number, j: number): number => Math.max(0, h[Math.min(N - 1, Math.max(0, j)) * N + Math.min(N - 1, Math.max(0, i))])
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i
      const dx = (at(i + 1, j) - at(i - 1, j)) / (2 * step), dz = (at(i, j + 1) - at(i, j - 1)) / (2 * step)
      const l = Math.hypot(dx, 1, dz)
      nx[k] = -dx / l; ny[k] = 1 / l; nz[k] = -dz / l
      const c = Math.floor(Math.max(0, h[k]) / 50)
      const major = (c % 5 === 0) ? 2 : 1
      // on a cliff the 50 m lines crowd into noise: there only the 250 m ones are drawn
      if (h[k] > 0 && (major === 2 || ny[k] > 0.82) && (Math.floor(at(i + 1, j) / 50) !== c || Math.floor(at(i, j + 1) / 50) !== c)) contour[k] = major
    }
    this.cells = { h, nx, ny, nz, forest, contour }
  }

  /** light the relief with the day's sun (re-lit when the sun has moved a little, or the theme flips) */
  private shade(): void {
    const c = this.cells
    if (!c) return
    const theme = document.documentElement.dataset.mode === 'light' ? 'light' : 'dark'
    const P = PALETTE[theme]
    const sun = sunDirection(this.host.timeOfDay(), this.sunDir)
    const key = `${theme}|${sun.x.toFixed(2)}|${sun.y.toFixed(2)}|${sun.z.toFixed(2)}`
    if (key === this.shadeKey) return
    this.shadeKey = key
    // above the horizon the sun lights it; at night the plan dims to a flat moonlit read
    const day = Math.min(1, Math.max(0, (sun.y + 0.05) / 0.25))
    const d = this.img.data
    const mix = (a: number[], b: number[], t: number, ch: number): number => a[ch] + (b[ch] - a[ch]) * t
    for (let k = 0; k < GRID * GRID; k++) {
      const h = c.h[k]
      let r: number, g: number, b: number
      if (h < 0) {
        const t = Math.min(1, -h / 30)
        r = mix(P.water, P.deep, t, 0); g = mix(P.water, P.deep, t, 1); b = mix(P.water, P.deep, t, 2)
      } else {
        const f = Math.min(1, Math.max(0, (c.forest[k] - 0.05) / 0.35))
        const steep = 0.7 * Math.min(1, Math.max(0, (0.86 - c.ny[k]) / 0.3))
        const snow = Math.min(1, Math.max(0, (h - 380) / 120)) * (1 - steep * 0.6)
        const base = [0, 1, 2].map((ch) => {
          let v = mix(P.land, P.forest, f, ch)
          v = v + (P.rock[ch] - v) * steep
          return v + (P.snow[ch] - v) * snow
        })
        const lambert = Math.max(0, c.nx[k] * sun.x + c.ny[k] * sun.y + c.nz[k] * sun.z)
        // the cartographer's oblique light from the north-west, kept faint so the plan reads at night too
        const ob = Math.max(0, c.nx[k] * -0.5 + c.ny[k] * 0.7 + c.nz[k] * -0.5)
        const lit = day * (0.62 + 0.5 * lambert) + (1 - day) * (P.night + 0.25 * ob)
        r = base[0] * lit; g = base[1] * lit; b = base[2] * lit
        if (c.contour[k]) {
          const a = (c.contour[k] === 2 ? 0.26 : 0.1) * (theme === 'light' ? 1 : 0.6)
          const ink = theme === 'light' ? 40 : 235
          r += (ink - r) * a; g += (ink - g) * a; b += (ink - b) * a
        }
      }
      const o = k * 4
      d[o] = r; d[o + 1] = g; d[o + 2] = b; d[o + 3] = 255
    }
    this.grid.getContext('2d')!.putImageData(this.img, 0, 0)
    const ctx = this.plan.getContext('2d')!
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(this.grid, 0, 0, this.plan.width, this.plan.height)
  }

  /** the plan's static marks for a world: trails, the camp, the canoe; and the pins for views and saved views */
  private drawMarks(w: World): void {
    const P = (x: number, z: number): string => this.toPlan(x, z).map((n) => n.toFixed(1)).join(',')
    let trails = ''
    for (const t of w.trails) {
      const p = t.points
      let d = ''
      for (let i = 0; i < p.length; i += 3 * 6) d += `${d ? 'L' : 'M'}${P(p[i], p[i + 2])}`
      trails += `<path class="pl-trail" d="${d}"/>`
    }
    const [fx, fz] = this.toPlan(w.fire.x, w.fire.z)
    let canoe = ''
    const s = w.canoe.site
    if (s) {
      const [ax, az] = this.toPlan(s.stern.x, s.stern.z), [bx, bz] = this.toPlan(s.bow.x, s.bow.z)
      canoe = `<line class="pl-canoe" x1="${ax.toFixed(1)}" y1="${az.toFixed(1)}" x2="${bx.toFixed(1)}" y2="${bz.toFixed(1)}"/>`
    }
    this.paths.innerHTML = `${trails}${canoe}<circle class="pl-fire-glow" cx="${fx.toFixed(1)}" cy="${fz.toFixed(1)}" r="5"/><circle class="pl-fire" cx="${fx.toFixed(1)}" cy="${fz.toFixed(1)}" r="2.2"><title>Campfire</title></circle>`
    this.pinsKey = ''
  }

  private drawPins(): void {
    const { rig } = this.host
    const saved = this.host.saved()
    const active = rig.view ? `v:${rig.view}` : rig.saved ? `s:${rig.saved}` : rig.offShot && rig.shot?.id ? `${rig.shot.kind === 'view' ? 'v' : 's'}:${rig.shot.id}` : ''
    const key = `${saved?.version}|${active}|${this.span.cx}|${this.span.side}`
    if (key === this.pinsKey) return
    this.pinsKey = key
    this.el.querySelectorAll<HTMLElement>('.cmp-views [data-pin]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.pin === active)))
    const ang = (ex: number, ez: number, tx: number, tz: number): number => (Math.atan2(tx - ex, -(tz - ez)) * 180) / Math.PI
    const pin = (id: string, x: number, z: number, a: number, mark: string, label: string, shape: 'circle' | 'diamond'): string => {
      const [px, py] = this.toPlan(x, z)
      const inside = px > 4 && px < PLAN - 4 && py > 4 && py < PLAN - 4
      if (!inside) return ''
      const head = shape === 'circle' ? '<circle class="pl-pin-head" r="7"/>' : '<rect class="pl-pin-head" x="-5" y="-5" width="10" height="10" rx="1.5" transform="rotate(45)"/>'
      return `<g class="pl-pin${id === active ? ' is-on' : ''}" data-pin="${esc(id)}" role="button" tabindex="0" aria-label="${esc(label)}" transform="translate(${px.toFixed(1)} ${py.toFixed(1)})">` +
        `<title>${esc(label)}</title><circle class="pl-hit" r="12"/><path class="pl-pin-wedge" d="M-4,-6L-7,-14L7,-14L4,-6Z" transform="rotate(${a.toFixed(1)})"/>${head}` +
        (mark ? `<text class="pl-pin-num" text-anchor="middle" dominant-baseline="central">${mark}</text>` : '') + '</g>'
    }
    let h = ''
    VIEWS.forEach((v, i) => {
      try {
        const p = rig.viewPose(v.id)
        h += pin(`v:${v.id}`, p.eye.x, p.eye.z, ang(p.eye.x, p.eye.z, p.target.x, p.target.z), String(i + 1), `${i + 1} · ${v.label} (⌥${i + 1})`, 'circle')
      } catch { /* no world yet */ }
    })
    for (const v of saved?.list ?? []) h += pin(`s:${v.id}`, v.eye[0], v.eye[2], ang(v.eye[0], v.eye[2], v.target[0], v.target[2]), '', `${v.name} — your view`, 'diamond')
    this.pins.innerHTML = h
  }

  private drawPlan(): void {
    const w = this.host.world()
    if (!w) return
    if (w !== this.planWorld) {
      this.planWorld = w
      this.frame(w)
      this.bake(w)
      this.shadeKey = ''
      this.drawMarks(w)
    }
    this.shade()
    this.drawPins()
    // the camera: where it stands, and a wedge as wide as the lens that is on
    const cam = this.host.rig.camera
    const [ex, ez] = this.toPlan(cam.position.x, cam.position.z)
    const f = cam.getWorldDirection(this.fwd)
    const yaw = Math.atan2(f.x, -f.z)
    const half = Math.atan(Math.tan((cam.fov * Math.PI) / 360) * cam.aspect)
    const len = 46
    const a = yaw - half, b = yaw + half
    const px = Math.min(PLAN - 3, Math.max(3, ex)), pz = Math.min(PLAN - 3, Math.max(3, ez))
    this.live.firstElementChild!.setAttribute('d', `M${px.toFixed(1)},${pz.toFixed(1)}L${(px + Math.sin(a) * len).toFixed(1)},${(pz - Math.cos(a) * len).toFixed(1)}A${len},${len} 0 0 1 ${(px + Math.sin(b) * len).toFixed(1)},${(pz - Math.cos(b) * len).toFixed(1)}Z`)
    this.live.lastElementChild!.setAttribute('cx', px.toFixed(1))
    this.live.lastElementChild!.setAttribute('cy', pz.toFixed(1))
    // the sun on the plan's rim, where it stands in the sky; hollow once it is down
    const s = this.sunDir
    const az = Math.atan2(s.x, -s.z)
    const r = PLAN / 2 - 13
    const sx = PLAN / 2 + Math.sin(az) * r, sy = PLAN / 2 - Math.cos(az) * r
    const up = s.y > -0.02
    const elev = Math.round((Math.asin(Math.min(1, Math.max(-1, s.y))) * 180) / Math.PI)
    this.sun.setAttribute('transform', `translate(${sx.toFixed(1)} ${sy.toFixed(1)})`)
    this.sun.classList.toggle('is-down', !up)
    const rays = up ? Array.from({ length: 8 }, (_, i) => { const t = (i * Math.PI) / 4; return `M${(Math.cos(t) * 7).toFixed(1)},${(Math.sin(t) * 7).toFixed(1)}L${(Math.cos(t) * 9.5).toFixed(1)},${(Math.sin(t) * 9.5).toFixed(1)}` }).join('') : ''
    this.sun.children[1].setAttribute('d', rays)
    const label = this.sun.children[2] as SVGTextElement
    label.setAttribute('y', sy > PLAN / 2 ? '-13' : '20')
    label.setAttribute('x', String(Math.round(Math.max(26 - sx, Math.min(PLAN - 26 - sx, 0)))))
    label.textContent = up ? `sun ${elev}°` : 'sun down'
    this.sun.setAttribute('aria-label', label.textContent)
  }

  /** for QA and agents: what the panel shows */
  state(): { open: boolean; inset: number; span: { cx: number; cz: number; side: number }; pins: number; readout: string } {
    return { open: this.open, inset: this.rightInset(), span: { ...this.span }, pins: this.pins.childElementCount, readout: this.readout.textContent ?? '' }
  }
}
