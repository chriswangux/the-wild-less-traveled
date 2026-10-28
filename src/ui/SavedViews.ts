/**
 * Your views: click a point in the valley and keep a view of it. With Save armed (B, or the rail's
 * pin) the cursor is a crosshair and a reticle sits on what is under it — land, water or the forest
 * canopy; a click there composes a view of that point (the current distance, approached from where
 * the camera already is, the point on the lower third, a clear line of sight) and glides to it. ⌥-click
 * does the same without arming; on touch, a still long-press while armed. A click on the sky is
 * refused with a small shake (a blink under reduced motion). A click that ends a drag never saves.
 *
 * Saved views are { eye, target, at } in localStorage `twlt-saved-views` (at most 12, newest last),
 * named after the nearest landmark ("Hero Peak", "Hero Peak 2") or "View n", renamable and deletable.
 * Going to one flies the same arc as the authored views; its pose is the stored eye and pivot, so it
 * comes back exactly. A view can be shared as `?view=@x,y,z,yaw,pitch,dist` (the orbit). Saved while
 * walking or flying, a view keeps that mode (`nav`) and its link gains a 7th token, `w` or `f`, with
 * x, y, z the eye itself (dist unused) — older links without it still read as orbits.
 */
import * as THREE from 'three'
import type { CameraRig, OrbitPose } from '../render/CameraRig'

const KEY = 'twlt-saved-views'
const MAX = 12

export interface SavedView {
  id: string; name: string; eye: number[]; target: number[]; at: number[]; created: number
  /** kept while walking or flying: going back lands in that mode, at that eye */
  nav?: 'walk' | 'fly'
}

/** a shared link: an orbit, or (7th token `w` / `f`) a first-person eye at x, y, z looking along yaw, pitch */
export type LinkPose = OrbitPose & { nav?: 'walk' | 'fly' }

export interface SavedHost {
  rig: CameraRig
  /** the world's fire (null before the first world): one of the landmarks a view is named for */
  fire(): THREE.Vector3 | null
  /** the canoe on the shore (null on a seed with no beach for it) */
  canoe?(): THREE.Vector3 | null
  /** whether the 3D picture is on screen and risen (no picking in the 2D view or while booting) */
  live(): boolean
  /** a word on the status pill ("Saved · Hero Peak") */
  say(msg: string): void
}

const r2 = (n: number): number => Math.round(n * 100) / 100
const vec = (a: number[]): THREE.Vector3 => new THREE.Vector3(a[0], a[1], a[2])

function load(): SavedView[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown
    if (!Array.isArray(raw)) return []
    const ok = (a: unknown): a is number[] => Array.isArray(a) && a.length === 3 && a.every((n) => Number.isFinite(n))
    return raw.filter((v): v is SavedView =>
      !!v && typeof v.id === 'string' && typeof v.name === 'string' && ok(v.eye) && ok(v.target) && ok(v.at)
      && (v.nav === undefined || v.nav === 'walk' || v.nav === 'fly')).slice(-MAX)
  } catch { return [] }
}

export class SavedViews {
  list: SavedView[] = load()
  /** bumps on every change (the rail and the markers rebuild on it) */
  version = 0
  private readonly reticle: HTMLElement
  private readonly press: HTMLElement
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  private ptr: { x: number; y: number; alt: boolean; moved: boolean } | null = null
  private retName = ''

  constructor(private readonly host: SavedHost) {
    const rig = host.rig
    this.reticle = document.createElement('div')
    this.reticle.className = 'save-reticle'
    this.reticle.setAttribute('aria-hidden', 'true')
    this.reticle.innerHTML = `<span class="save-reticle__ring"></span><span class="save-reticle__label"></span>`
    this.press = document.createElement('div')
    this.press.className = 'save-press'
    this.press.setAttribute('aria-hidden', 'true')
    this.press.innerHTML = `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="20"/></svg>`
    document.body.append(this.reticle, this.press)
    rig.onPick = (x, y) => { this.pickAndSave(x, y) }
    rig.onPress = (at) => {
      this.press.classList.remove('on')
      if (!at) return
      this.press.style.transform = `translate3d(${at.x}px, ${at.y}px, 0)`
      void this.press.offsetWidth
      this.press.classList.add('on')
    }
    const canvas = document.getElementById('canvas')
    const track = (e: PointerEvent): void => {
      if (e.pointerType !== 'mouse') { this.ptr = null; return }
      const over = e.target === canvas
      this.ptr = over ? { x: e.clientX, y: e.clientY, alt: e.altKey, moved: true } : null
    }
    addEventListener('pointermove', track, { passive: true })
    addEventListener('pointerdown', track, { passive: true })
    addEventListener('keydown', (e) => { if (e.key === 'Alt' && this.ptr) { this.ptr.alt = true; this.ptr.moved = true } })
    addEventListener('keyup', (e) => { if (e.key === 'Alt' && this.ptr) { this.ptr.alt = false; this.ptr.moved = true } })
    addEventListener('blur', () => { if (this.ptr) { this.ptr.alt = false; this.ptr.moved = true } })
  }

  // ── the agent / rail surface ─────────────────────────────────────────────

  /** save a composed view of world point P and glide there (reduced motion cuts) */
  saveAt(P: THREE.Vector3, opts: { name?: string; instant?: boolean } = {}): SavedView {
    if (![P.x, P.y, P.z].every(Number.isFinite)) throw new Error('saveAt needs a finite point (x, y, z)')
    const { eye, target } = this.host.rig.composeAt(P)
    const v = this.add(eye, target, P, opts.name)
    this.host.rig.flyToPose(eye, target, { saved: v.id, instant: opts.instant })
    this.host.say(`Saved · ${v.name}`)
    return v
  }

  /** keep the view exactly as it stands now */
  saveCurrent(name?: string): SavedView {
    const rig = this.host.rig
    const { eye, target } = rig.currentPose()
    const at = rig.pick(innerWidth / 2, innerHeight / 2) ?? target
    const v = this.add(eye, target, at, name, rig.mode === 'walk' || rig.mode === 'fly' ? rig.mode : undefined)
    rig.saved = v.id
    this.host.say(`Saved · ${v.name}`)
    return v
  }

  /** the click path: what is under (x, y)? Save a view of it — or refuse the sky */
  pickAndSave(x: number, y: number): SavedView | null {
    if (!this.host.live()) return null
    const P = this.host.rig.pick(x, y)
    if (!P) { this.refuse(x, y); return null }
    const v = this.saveAt(P)
    if (this.host.rig.tool === 'save') this.host.rig.setTool('look')
    return v
  }

  go(id: string, instant = false): void {
    const v = this.get(id)
    if (v.nav) this.host.rig.navTo(v.nav, vec(v.eye), vec(v.target), { saved: v.id, instant })
    else this.host.rig.flyToPose(vec(v.eye), vec(v.target), { saved: v.id, instant })
  }

  rename(id: string, name: string): SavedView {
    const v = this.get(id)
    const n = name.replace(/\s+/g, ' ').trim().slice(0, 40)
    if (!n) throw new Error('a saved view needs a name')
    v.name = n
    this.commit()
    return v
  }

  remove(id: string): void {
    this.get(id)
    this.list = this.list.filter((v) => v.id !== id)
    if (this.host.rig.saved === id) this.host.rig.saved = null
    this.host.rig.forgetShot(id)
    this.commit()
  }

  /** a shareable orbit string: `@x,y,z,yaw,pitch,dist` */
  link(): string {
    const n = this.host.rig.navPose()
    if (n) return '@' + [n.eye.x, n.eye.y, n.eye.z, n.yaw, n.pitch, 1].map((v, i) => (i >= 3 && i < 5 ? v.toFixed(4) : v.toFixed(1))).join(',') + ',' + this.host.rig.mode[0]
    const o = this.host.rig.orbit()
    return '@' + [o.tx, o.ty, o.tz, o.yaw, o.pitch, o.dist].map((n, i) => (i >= 3 && i < 5 ? n.toFixed(4) : n.toFixed(1))).join(',')
  }

  /** parse `@x,y,z,yaw,pitch,dist` into an orbit (null if it is not one) */
  static parseLink(s: string | null): LinkPose | null {
    if (!s || s[0] !== '@') return null
    const t = s.slice(1).split(',')
    const nav = t.length === 7 ? ({ w: 'walk', f: 'fly' } as const)[t[6] as 'w' | 'f'] : undefined
    if (t.length === 7 && !nav) return null
    const n = t.slice(0, 6).map(Number)
    if (n.length !== 6 || !n.every(Number.isFinite) || n[5] <= 0) return null
    return { tx: n[0], ty: n[1], tz: n[2], yaw: n[3], pitch: n[4], dist: n[5], ...(nav ? { nav } : {}) }
  }

  /** the name a view of P would get: the nearest landmark it is close to, else "View n" */
  nameFor(P: THREE.Vector3): string {
    const f = this.host.fire()
    const c = this.host.canoe?.() ?? null
    const marks: [string, number, number, number][] = [
      ...(c ? [['The Canoe', c.x, c.z, 22] as [string, number, number, number]] : []),
      ['Campfire', f?.x ?? 27, f?.z ?? 313, 110],
      ['The Lake', 0, 0, 430],
      ['Hero Peak', 180, -1300, 720],
      ['Ridgeline', -980, -330, 480],
      ['Valley Floor', -330, 120, 300],
      ['The Forest', 560, 820, 520],
    ]
    let best = '', score = 1
    for (const [n, x, z, r] of marks) {
      const s = Math.hypot(P.x - x, P.z - z) / r
      if (s < score) { score = s; best = n }
    }
    const taken = new Set(this.list.map((v) => v.name))
    if (best) {
      if (!taken.has(best)) return best
      for (let i = 2; ; i++) if (!taken.has(`${best} ${i}`)) return `${best} ${i}`
    }
    for (let i = 1; ; i++) if (!taken.has(`View ${i}`)) return `View ${i}`
  }

  // ── the reticle, each frame from the chrome loop ─────────────────────────

  update(): void {
    const rig = this.host.rig
    const armed = (rig.tool === 'save' || !!this.ptr?.alt) && !!this.ptr && this.host.live() && !rig.handActive
    this.reticle.classList.toggle('on', armed)
    if (!armed || !this.ptr || !this.ptr.moved) return
    this.ptr.moved = false
    const { x, y } = this.ptr
    const P = rig.pick(x, y)
    this.reticle.style.transform = `translate3d(${x}px, ${y}px, 0)`
    this.reticle.classList.toggle('is-sky', !P)
    const name = P ? this.nameFor(P) : 'Sky — pick land, water or trees'
    if (name !== this.retName) { this.retName = name; this.reticle.querySelector('.save-reticle__label')!.textContent = name }
  }

  // ── internals ────────────────────────────────────────────────────────────

  private get(id: string): SavedView {
    const v = this.list.find((s) => s.id === id)
    if (!v) throw new Error(`no saved view "${id}" — saved: ${this.list.map((s) => s.id).join(', ') || 'none'}`)
    return v
  }

  private add(eye: THREE.Vector3, target: THREE.Vector3, at: THREE.Vector3, name?: string, nav?: 'walk' | 'fly'): SavedView {
    const v: SavedView = {
      id: `v${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`,
      name: name?.replace(/\s+/g, ' ').trim().slice(0, 40) || this.nameFor(at),
      eye: eye.toArray().map(r2), target: target.toArray().map(r2), at: at.toArray().map(r2),
      created: Date.now(),
      ...(nav ? { nav } : {}),
    }
    this.list.push(v)
    if (this.list.length > MAX) this.list.splice(0, this.list.length - MAX)
    this.commit()
    return v
  }

  private commit(): void {
    try { localStorage.setItem(KEY, JSON.stringify(this.list)) } catch { /* private mode */ }
    this.version++
  }

  private refuse(x: number, y: number): void {
    const cls = this.reduced.matches ? 'is-blink' : 'is-shake'
    this.reticle.style.transform = `translate3d(${x}px, ${y}px, 0)`
    for (const el of [this.reticle, document.querySelector<HTMLElement>('.cam-save')]) {
      if (!el) continue
      el.classList.remove(cls)
      void el.offsetWidth
      el.classList.add(cls)
      window.setTimeout(() => el.classList.remove(cls), 420)
    }
    this.reticle.classList.add('is-sky', 'on')
  }
}
