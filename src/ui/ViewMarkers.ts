/**
 * Viewpoints of interest: the nine views as small beacons standing in the valley itself, at the
 * spot each view puts the eye. A thin stem drops from the beacon toward the ground beneath it; the
 * label shows on hover; a click flies there (the same eased arc as the rail and ⌥1–9).
 * Touch previews the name first; a second tap visits, and a tap elsewhere dismisses it.
 *
 * They are DOM, projected every frame from the 3D anchor, so they stay crisp in every look and
 * shader. Occlusion is a march along camera → beacon against the terrain; opacity follows its target
 * exponentially (never a pop): hidden behind land, off screen, within 40 m (you are there) or past
 * 3 km, dimmed at rest and full under the hand. The layer is off in Director, during the tour, while
 * the camera is flying, in the 2D view, while the valley boots, and when V turns it off
 * (persisted as `twlt-poi`).
 *
 * Your saved views stand among them as beacons of their own ("yours": a hollow ring with a dot, the
 * look's accent), floating just above the point you saved, so the valley shows what you kept.
 */
import * as THREE from 'three'
import type { CameraRig } from '../render/CameraRig'
import { VIEWS, type ViewId } from '../render/views'

const KEY = 'twlt-poi'
const NEAR = 40
const FAR = 3200

export interface MarkerHost {
  rig: CameraRig
  camera: THREE.PerspectiveCamera
  /** the world's ground and fire (null before the first world): anchors are re-resolved when it changes */
  world(): { heightAt(x: number, z: number): number; fire: THREE.Vector3 | null } | null
  look(): { id: string; accent: string }
  /** whether the 3D picture is the one on screen and the valley has risen */
  live(): boolean
  /** your saved views (the beacons rebuild when `version` changes) and the flight to one */
  saved?: { readonly version: number; readonly list: readonly { id: string; name: string; at: number[] }[]; go(id: string): void }
}

interface Pin {
  id: string
  mine: boolean
  el: HTMLButtonElement
  head: THREE.Vector3
  foot: THREE.Vector3
  alpha: number
  hidden: boolean
  occluded: boolean
}

export function initialMarkers(): boolean {
  try { return localStorage.getItem(KEY) !== 'off' } catch { return true }
}

export class ViewMarkers {
  readonly el: HTMLElement
  private pins: Pin[]
  private savedVersion = -1
  private on = initialMarkers()
  private anchoredFor: unknown = undefined
  private hover: string | null = null
  private peek: string | null = null
  private frame = 0
  private last = performance.now()
  private lookId = ''
  private readonly v = new THREE.Vector3()
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  private readonly fine = window.matchMedia('(hover: hover) and (pointer: fine)')
  onToggle: ((on: boolean) => void) | null = null

  constructor(private readonly host: MarkerHost) {
    const el = (this.el = document.createElement('div'))
    el.className = 'view-markers'
    el.setAttribute('role', 'group')
    el.setAttribute('aria-label', 'Viewpoints')
    this.pins = VIEWS.map((v, i) => this.pin(v.id, false, v.label, v.hint, `⌥${i + 1}`, () => this.host.rig.goToView(v.id as ViewId)))
    document.body.appendChild(el)
    document.addEventListener('pointerdown', (e) => {
      if (!(e.target as Element).closest('.poi')) this.preview(null)
    })
    addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.peek) { this.preview(null); e.preventDefault() }
    })
    addEventListener('blur', () => this.preview(null))
  }

  private pin(id: string, mine: boolean, label: string, hint: string, kbd: string, go: () => void): Pin {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = mine ? 'poi poi--mine is-hidden' : 'poi is-hidden'
    b.tabIndex = -1 // the keyboard path is ⌥1–9 and the rail; beacons are for the pointer
    b.dataset[mine ? 'saved' : 'view'] = id
    b.setAttribute('aria-label', label)
    b.setAttribute('aria-expanded', 'false')
    const esc = (t: string): string => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
    b.innerHTML =
      `<span class="poi-stem"></span><span class="poi-head"><i></i></span>` +
      `<span class="poi-label"><b>${esc(label)}</b><span>${esc(hint)}</span>${kbd ? `<kbd>${kbd}</kbd>` : ''}<span class="poi-action">Tap again to visit</span></span>`
    let pointerType = ''
    b.addEventListener('pointerdown', (e) => { pointerType = e.pointerType })
    b.addEventListener('pointerenter', (e) => {
      if (e.pointerType !== 'mouse') return
      this.hover = id; b.classList.add('is-hover')
    })
    b.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return
      if (this.hover === id) this.hover = null
      b.classList.remove('is-hover')
    })
    b.addEventListener('click', (e) => {
      const touch = e.detail > 0 && (pointerType ? pointerType !== 'mouse' : !this.fine.matches)
      if (touch && this.peek !== id) { this.preview(id); return }
      this.preview(null)
      go(); b.classList.remove('is-hover'); this.hover = null
    })
    this.el.appendChild(b)
    return { id, mine, el: b, head: new THREE.Vector3(), foot: new THREE.Vector3(), alpha: 0, hidden: true, occluded: false }
  }

  /** rebuild your beacons when the saved list changes; they float 6 m over the point you saved */
  private syncSaved(world: NonNullable<ReturnType<MarkerHost['world']>>): void {
    const s = this.host.saved
    if (!s || s.version === this.savedVersion) return
    this.savedVersion = s.version
    if (this.pins.some((p) => p.mine && p.id === this.peek)) this.preview(null)
    for (const p of this.pins.filter((q) => q.mine)) p.el.remove()
    this.pins = this.pins.filter((q) => !q.mine)
    for (const v of s.list) {
      const p = this.pin(v.id, true, v.name, 'Your view', '', () => s.go(v.id))
      const g = Math.max(world.heightAt(v.at[0], v.at[2]), 0)
      p.head.set(v.at[0], Math.max(v.at[1], g) + 6, v.at[2])
      p.foot.set(v.at[0], g, v.at[2])
      this.pins.push(p)
    }
  }

  get shown(): boolean { return this.on }

  set(on: boolean): void {
    if (on === this.on) return
    this.on = on
    if (!on) this.preview(null)
    try { localStorage.setItem(KEY, on ? 'on' : 'off') } catch { /* private mode */ }
    this.onToggle?.(on)
  }

  toggle(): void { this.set(!this.on) }

  preview(id: string | null): string | null {
    if (id !== null) {
      const pin = this.pins.find((p) => p.id === id)
      if (!pin) throw new Error(`Unknown viewpoint: ${id}; valid: ${this.pins.map((p) => p.id).join(', ')}`)
      if (!this.on || pin.hidden || this.el.classList.contains('is-off')) id = null
    }
    if (this.peek === id) return id
    this.peek = id
    for (const p of this.pins) {
      p.el.classList.toggle('is-preview', p.id === id)
      p.el.setAttribute('aria-expanded', String(p.id === id))
    }
    return id
  }

  /** what the markers are doing, for the agent API and QA */
  state(): { on: boolean; preview: string | null; visible: { id: string; mine: boolean; x: number; y: number; alpha: number }[] } {
    return {
      on: this.on,
      preview: this.peek,
      visible: this.pins.filter((p) => p.alpha > 0.05 && !p.hidden).map((p) => {
        const r = p.el.getBoundingClientRect()
        const h = p.el.querySelector('.poi-head')!.getBoundingClientRect()
        return { id: p.id, mine: p.mine, x: Math.round(h.left + h.width / 2 || r.left), y: Math.round(h.top + h.height / 2 || r.top), alpha: Math.round(p.alpha * 100) / 100 }
      }),
    }
  }

  /** each frame from the chrome loop: project, test, ease */
  update(): void {
    const now = performance.now()
    const dt = Math.min(0.1, (now - this.last) / 1000)
    this.last = now
    const { rig } = this.host
    const world = this.host.world()
    const look = this.host.look()
    if (look.id !== this.lookId) {
      this.lookId = look.id
      this.el.dataset.look = look.id
      this.el.style.setProperty('--poi-accent', look.accent)
    }
    const want = this.on && !!world && this.host.live() && rig.mode === 'free' && !rig.touring && !rig.travelling
      && rig.tool === 'look' && !rig.focusArmed
    this.el.classList.toggle('is-off', !want)
    if (!want) this.preview(null)
    if (world && this.anchoredFor !== world.fire) { this.anchor(world); this.savedVersion = -1 }
    if (!world) return
    this.syncSaved(world)
    const cam = this.host.camera
    const W = innerWidth, H = innerHeight
    const k = this.reduced.matches ? 1 : 1 - Math.exp(-dt * 9)
    const occlStep = this.frame++ % 4
    for (let i = 0; i < this.pins.length; i++) {
      const p = this.pins[i]
      const d = cam.position.distanceTo(p.head)
      if (want && i % 4 === occlStep) p.occluded = this.occluded(cam.position, p.head, world.heightAt)
      const v = this.v.copy(p.head).project(cam)
      const onScreen = v.z < 1 && v.x > -1.1 && v.x < 1.1 && v.y > -1.1 && v.y < 1.1
      const here = p.mine ? rig.saved === p.id : rig.view === p.id && d < 160
      const dist = smooth(NEAR, NEAR * 2.5, d) * (1 - smooth(FAR * 0.6, FAR, d))
      const target = want && onScreen && !p.occluded && !here ? dist * (this.hover === p.id || this.peek === p.id ? 1 : 0.82) : 0
      if (!target && this.peek === p.id) this.preview(null)
      p.alpha += (target - p.alpha) * k
      if (p.alpha < 0.01 && target === 0) {
        if (!p.hidden) { p.hidden = true; p.el.classList.add('is-hidden') }
        continue
      }
      if (p.hidden) { p.hidden = false; p.el.classList.remove('is-hidden') }
      const x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H
      const f = this.v.copy(p.foot).project(cam)
      const stem = Math.min(34, Math.max(6, (-f.y * 0.5 + 0.5) * H - y))
      const scale = Math.min(1.1, Math.max(0.72, 1.15 - d / 3600))
      p.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`
      p.el.style.opacity = this.peek === p.id ? '1' : p.alpha.toFixed(3)
      p.el.style.setProperty('--poi-stem', `${stem.toFixed(1)}px`)
      p.el.style.setProperty('--poi-scale', scale.toFixed(3))
      p.el.style.zIndex = String(this.peek === p.id ? 11000 : Math.round(10000 - d / 2))
      if (this.peek === p.id) {
        const label = p.el.querySelector<HTMLElement>('.poi-label')!
        const dock = document.querySelector<HTMLElement>('.mobile-dock')!
        const compact = document.documentElement.classList.contains('is-mobile')
        const top = compact ? document.querySelector('.chrome-top')!.getBoundingClientRect().bottom + 64 : 12
        const bottom = compact ? dock.getBoundingClientRect().top - 12 : H - 12
        const beside = x + 24 + label.offsetWidth <= W - 12
        const lx = Math.max(12, Math.min(W - label.offsetWidth - 12, beside ? x + 24 : x - label.offsetWidth / 2))
        const ly = Math.max(top, Math.min(bottom - label.offsetHeight, beside ? y - label.offsetHeight / 2 : y - label.offsetHeight - 24))
        p.el.style.setProperty('--poi-label-x', `${(lx - x).toFixed(1)}px`)
        p.el.style.setProperty('--poi-label-y', `${(ly - y).toFixed(1)}px`)
      }
    }
  }

  /** the beacon floats at the view's eye; its foot is the ground beneath (the campfire's is the fire) */
  private anchor(world: NonNullable<ReturnType<MarkerHost['world']>>): void {
    this.anchoredFor = world.fire
    for (const p of this.pins) {
      if (p.mine) continue
      const { eye } = this.host.rig.viewPose(p.id as ViewId)
      const g = Math.max(world.heightAt(eye.x, eye.z), 0)
      // a beacon just above head height for a standing view; the high views float where the eye will be
      p.head.set(eye.x, Math.max(eye.y, g + 6), eye.z)
      p.foot.set(eye.x, g, eye.z)
    }
  }

  private occluded(from: THREE.Vector3, to: THREE.Vector3, heightAt: (x: number, z: number) => number): boolean {
    const N = 28
    for (let i = 2; i < N; i++) {
      const t = i / N
      const x = from.x + (to.x - from.x) * t, y = from.y + (to.y - from.y) * t, z = from.z + (to.z - from.z) * t
      if (y < heightAt(x, z) - 1.5) return true
    }
    return false
  }
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
