/**
 * The camera rail: a column on the left edge (the look picker owns the right) holding the camera's
 * whole surface — Free / Director, the eight views, zoom, home, the tour, the level of detail and
 * Regenerate — plus the "Generating · Draft" status pill at top centre.
 *
 * Collapsed it is a strip of 32 px icons; hover or focus opens the labels and their keys. Where the
 * rail would sit over text (the title block on a short window, the footer on a phone) it sleeps to
 * a 4 px edge handle after a moment and wakes when the pointer nears the left edge, on focus, or
 * when the camera changes. Everywhere else it stays awake.
 *
 * Keys (skipped while typing, with a modifier, or while a menu is open):
 *   F mode · C / ⇧C views · T tour · + / − zoom · R or Esc home · N regenerate · L / ⇧L detail
 */
import type { CameraRig } from '../render/CameraRig'
import type { LodController, LodPref } from '../render/Lod'
import { LOD_LABEL, LOD_LEVELS } from '../render/Lod'
import { VIEWS, resolveView, type ViewId } from '../render/views'
import * as THREE from 'three'

const svg = (body: string, size = 18): string =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
const ICON = {
  free: svg('<path d="M12 3v18M3 12h18"/><path d="M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/>'),
  director: svg('<rect x="3" y="8" width="18" height="12" rx="1.5"/><path d="M3 8l2.5-4.5L9 8M9 3.5L12.5 8M15 3.5L18.5 8"/>'),
  zoomIn: svg('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.4-4.4M11 8v6M8 11h6"/>'),
  zoomOut: svg('<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.4-4.4M8 11h6"/>'),
  home: svg('<path d="M3 11.5L12 4l9 7.5"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5h4v5"/>'),
  play: svg('<path d="M8 5.5v13l10.5-6.5z"/>'),
  pause: svg('<path d="M8.5 5.5v13M15.5 5.5v13"/>'),
  regen: svg('<path d="M20 11a8 8 0 0 0-14.3-4.6L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.6L20 16"/><path d="M20 20v-4h-4"/>'),
}

export interface RailHost {
  rig: CameraRig
  lod: LodController
  generating(): boolean
  regenerate(): void
  /** the world's ground and campfire, for the view glyphs (null before the first world) */
  landmarks(): { heightAt(x: number, z: number): number; fire: THREE.Vector3 | null } | null
}

export class CameraRail {
  readonly el: HTMLElement
  readonly status: HTMLElement
  private readonly handle: HTMLElement
  private readonly modeBtns: HTMLButtonElement[]
  private readonly viewBtns: HTMLButtonElement[]
  private readonly zoomBtns: HTMLButtonElement[]
  private readonly tourBtn: HTMLButtonElement
  private readonly lodBtn: HTMLButtonElement
  private readonly regenBtn: HTMLButtonElement
  private key = ''
  private glyphsFor: unknown = null
  private statusTimer = 0
  private wasGenerating = false
  private crowded = false
  private idle = 0

  constructor(private readonly host: RailHost) {
    const el = (this.el = document.createElement('nav'))
    el.className = 'camera-rail'
    el.setAttribute('aria-label', 'Camera')
    const btn = (cls: string, ico: string, label: string, kbd = '', attrs: Record<string, string> = {}): string =>
      `<button type="button" class="cam-btn ${cls}" ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}>` +
      `<span class="cam-ico">${ico}</span><span class="cam-label">${label}</span>${kbd ? `<kbd>${kbd}</kbd>` : ''}</button>`
    el.innerHTML =
      `<div class="cam-group cam-mode" role="radiogroup" aria-label="Camera mode">` +
      btn('', ICON.free, 'Free', 'F', { role: 'radio', 'data-cam': 'free', title: 'Free camera — drag, pan, zoom' }) +
      btn('', ICON.director, 'Director', 'F', { role: 'radio', 'data-cam': 'director', title: 'Director — the authored drift' }) +
      `</div><span class="cam-sep" aria-hidden="true"></span>` +
      `<div class="cam-group cam-views" role="radiogroup" aria-label="Views">` +
      VIEWS.map((v, i) => btn('', `<span class="cam-glyph" data-glyph="${v.id}"></span>`, v.label, i === 0 ? 'C' : '',
        { role: 'radio', 'data-view': v.id, title: v.hint })).join('') +
      `</div><span class="cam-sep" aria-hidden="true"></span>` +
      `<div class="cam-group">` +
      btn('cam-zoom-in', ICON.zoomIn, 'Zoom in', '+', { 'data-act': 'zoom-in' }) +
      btn('cam-zoom-out', ICON.zoomOut, 'Zoom out', '−', { 'data-act': 'zoom-out' }) +
      btn('', ICON.home, 'Home', 'R', { 'data-act': 'home', title: 'Glide home (R, Esc or double-click)' }) +
      btn('cam-tour', ICON.play, 'Tour the views', 'T', { 'data-act': 'tour', 'aria-pressed': 'false' }) +
      `</div><span class="cam-sep" aria-hidden="true"></span>` +
      `<div class="cam-group">` +
      btn('cam-lod', `<span class="cam-pips">${'<i></i>'.repeat(4)}</span>`, 'Detail', 'L', { 'data-act': 'lod' }) +
      btn('cam-regen', ICON.regen, 'Regenerate', 'N', { 'data-act': 'regen', title: 'A new valley from a new seed (N)' }) +
      `</div>`
    this.modeBtns = [...el.querySelectorAll<HTMLButtonElement>('[data-cam]')]
    this.viewBtns = [...el.querySelectorAll<HTMLButtonElement>('[data-view]')]
    this.zoomBtns = [...el.querySelectorAll<HTMLButtonElement>('.cam-zoom-in, .cam-zoom-out')]
    this.tourBtn = el.querySelector('.cam-tour')!
    this.lodBtn = el.querySelector('.cam-lod')!
    this.regenBtn = el.querySelector('.cam-regen')!

    this.status = document.createElement('p')
    this.status.className = 'cam-status'
    this.status.setAttribute('role', 'status')
    this.status.setAttribute('aria-live', 'polite')
    this.handle = document.createElement('span')
    this.handle.className = 'cam-handle'
    this.handle.setAttribute('aria-hidden', 'true')
    document.body.append(el, this.handle, this.status)

    // a button press never steals focus from the picture (keys keep working)
    el.addEventListener('mousedown', (e) => { if ((e.target as HTMLElement).closest('button')) e.preventDefault() })
    el.addEventListener('click', (e) => this.click(e))
    window.addEventListener('keydown', (e) => this.keys(e))
    this.wireSleep()
    requestAnimationFrame(() => el.classList.add('is-in'))
  }

  private click(e: MouseEvent): void {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button')
    if (!b || b.disabled) return
    const { rig, lod } = this.host
    if (b.dataset.cam) rig.setMode(b.dataset.cam as 'free' | 'director')
    else if (b.dataset.view) rig.goToView(b.dataset.view as ViewId)
    else switch (b.dataset.act) {
      case 'zoom-in': rig.zoomBy(0.35); break
      case 'zoom-out': rig.zoomBy(-0.35); break
      case 'home': rig.resetView(); break
      case 'tour': rig.tour(); break
      case 'lod': lod.cycle(e.shiftKey ? -1 : 1); break
      case 'regen': this.host.regenerate(); break
    }
    this.update()
  }

  private keys(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
    const t = e.target as HTMLElement | null
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t?.isContentEditable) return
    if (document.querySelector('[aria-expanded="true"]')) return
    if (document.documentElement.dataset.view === '2d' && e.code !== 'KeyN' && e.code !== 'KeyL') return
    const { rig, lod } = this.host
    let hit = true
    switch (e.code) {
      case 'KeyF': rig.setMode(rig.mode === 'free' ? 'director' : 'free'); break
      case 'KeyC': rig.cycleView(e.shiftKey ? -1 : 1); break
      case 'KeyT': rig.tour(); break
      case 'KeyR': rig.resetView(); break
      case 'Escape': rig.resetView(); break
      case 'Equal': case 'NumpadAdd': rig.zoomBy(0.35); break
      case 'Minus': case 'NumpadSubtract': rig.zoomBy(-0.35); break
      case 'KeyN': this.host.regenerate(); break
      case 'KeyL': lod.cycle(e.shiftKey ? -1 : 1); break
      default: hit = false
    }
    if (hit) { e.preventDefault(); this.wake(); this.update() }
  }

  /** called every frame from main's chrome loop; touches the DOM only when something changed */
  update(): void {
    const { rig, lod } = this.host
    const ls = lod.state()
    const gen = this.host.generating()
    const k = `${rig.mode}|${rig.view}|${rig.touring}|${ls.pref}|${ls.level}|${gen}`
    this.glyphs()
    if (k === this.key) return
    const modeChanged = this.key.split('|')[0] !== rig.mode || this.key.split('|')[1] !== String(rig.view)
    this.key = k
    for (const b of this.modeBtns) b.setAttribute('aria-checked', String(b.dataset.cam === rig.mode))
    for (const b of this.viewBtns) b.setAttribute('aria-checked', String(b.dataset.view === rig.view))
    for (const b of this.zoomBtns) b.disabled = rig.mode !== 'free'
    this.tourBtn.setAttribute('aria-pressed', String(rig.touring))
    this.tourBtn.querySelector('.cam-ico')!.innerHTML = rig.touring ? ICON.pause : ICON.play
    this.tourBtn.querySelector('.cam-label')!.textContent = rig.touring ? 'Stop the tour' : 'Tour the views'
    // pips: 4 = High … 1 = Draft
    const on = LOD_LEVELS.length - LOD_LEVELS.indexOf(ls.level)
    this.lodBtn.querySelectorAll('i').forEach((i, n) => i.classList.toggle('on', n < on))
    const prefLabel = ls.pref === 'auto' ? `Auto · ${LOD_LABEL[ls.target]}` : LOD_LABEL[ls.pref as Exclude<LodPref, 'auto'>]
    this.lodBtn.querySelector('.cam-label')!.innerHTML = `Detail<b>${prefLabel}</b>`
    this.lodBtn.setAttribute('aria-label', `Detail: ${prefLabel}. Press to change.`)
    this.el.classList.toggle('is-generating', gen)
    this.regenBtn.disabled = gen
    // status pill: present while the valley builds, then names the level it settled on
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

  /** each view's mini-map: the valley square, the eye as a dot, a tick along the line of sight */
  private glyphs(): void {
    const L = this.host.landmarks()
    if (!L || this.glyphsFor === L.fire) return
    this.glyphsFor = L.fire
    this.host.rig.pose(0)
    for (const v of VIEWS) {
      const home = { eye: new THREE.Vector3(), look: new THREE.Vector3() }
      const rig = this.host.rig as unknown as { dEye: THREE.Vector3; dLook: THREE.Vector3 }
      home.eye.copy(rig.dEye); home.look.copy(rig.dLook)
      const r = resolveView(v.id, { heightAt: L.heightAt, fire: L.fire, home })
      const m = (n: number): number => 12 + (n / 2000) * 8.5
      const ex = m(r.eye.x), ez = m(r.eye.z)
      const d = new THREE.Vector2(r.target.x - r.eye.x, r.target.z - r.eye.z).normalize()
      const high = Math.min(1, Math.max(0, (r.eye.y - 300) / 1500))
      const slot = this.el.querySelector(`[data-glyph="${v.id}"]`)!
      slot.innerHTML = svg(
        `<rect x="3.5" y="3.5" width="17" height="17" rx="2.5" opacity=".55"/>` +
        `<path d="M8.5 7.5c2.5-1.5 5.5-1.5 7 .5" opacity=".45"/>` +
        `<line x1="${ex.toFixed(1)}" y1="${ez.toFixed(1)}" x2="${(ex + d.x * 5.5).toFixed(1)}" y2="${(ez + d.y * 5.5).toFixed(1)}"/>` +
        `<circle cx="${ex.toFixed(1)}" cy="${ez.toFixed(1)}" r="${(1.6 + high * 1.2).toFixed(1)}" fill="currentColor" stroke="none"/>`)
    }
  }

  // ── sleep where the rail would cover text ──

  private wireSleep(): void {
    const measure = (): void => {
      const r = this.el.getBoundingClientRect()
      const pad = 8
      const texts = [...document.querySelectorAll<HTMLElement>('.brand-title, .brand-subtitle, .site-footer, .time-label, .look-picker')]
      this.crowded = texts.some((t) => {
        const b = t.getBoundingClientRect()
        return b.width > 0 && b.right > r.left - pad && b.left < r.right + pad && b.bottom > r.top - pad && b.top < r.bottom + pad
      })
      if (this.crowded) this.wake(); else { clearTimeout(this.idle); this.sleep(false) }
    }
    let rt = 0
    addEventListener('resize', () => { clearTimeout(rt); rt = window.setTimeout(measure, 200) })
    addEventListener('pointermove', (e) => { if (this.crowded && e.clientX < 96) this.wake() }, { passive: true })
    this.el.addEventListener('focusin', () => this.wake())
    this.el.addEventListener('pointerleave', () => this.wake())
    document.fonts?.ready.then(() => setTimeout(measure, 300))
    setTimeout(measure, 1200)
    // the boot centres the title over the scene; measure again once it has glided home
    addEventListener('twlt:settled', () => setTimeout(measure, 900))
  }

  private sleep(on: boolean): void {
    this.el.classList.toggle('is-asleep', on)
    this.handle.classList.toggle('on', on)
  }

  private wake(): void {
    if (!this.crowded) return
    this.sleep(false)
    clearTimeout(this.idle)
    this.idle = window.setTimeout(() => { if (!this.el.matches(':hover, :focus-within')) this.sleep(true) }, 2600)
  }
}
