/**
 * The camera rig. Two modes:
 *
 *  - **Free** (default): an orbit about a pivot, driven by intent. Drag orbits, Shift/right/middle
 *    drag pans over the land, ⌘-scroll / pinch (or a plain wheel — the page never scrolls) zooms,
 *    a release with speed flings, double-click / R / Esc glides home. Eight authored views; choosing
 *    one flies there on an eased arc that clears the ridges between, never a cut.
 *  - **Director**: the authored drift high on the valley's south slope (a pure function of film time)
 *    with pointer parallax. A drag looks around and springs back on release.
 *
 * Free keeps three copies of its state, as chriswang.design's motion does: the goal the hand sets,
 * the shown value that follows it (frame-rate independent damping), and a fling velocity that decays.
 * Every goal is legalised before it is shown: inside the world, under the ceiling, and a margin
 * above the land or the water — the camera never clips the ground.
 */
import * as THREE from 'three'
import { HOME_VIEW, VIEW_IDS, resolveView, type Landmarks, type ViewId } from './views'

export type CameraMode = 'free' | 'director'
export const CAMERA_MODES: CameraMode[] = ['free', 'director']
const MODE_KEY = 'twlt-camera-mode'

const TAU = Math.PI * 2
const HALF = 2000
const CEIL = 3400
const MIN_D = 4
const MAX_D = 3600
const PITCH_MIN = -0.32
const PITCH_MAX = 1.45
const MARGIN = 2.2
/** seconds a tour holds on a view after arriving */
const DWELL = 3.4

const ease = (u: number): number => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2)
const damp = (c: number, t: number, r: number, dt: number): number => t + (c - t) * Math.pow(1 - r, dt * 60)
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))

interface Orbit { tx: number; ty: number; tz: number; yaw: number; pitch: number; dist: number }
const ORBIT_KEYS = ['tx', 'ty', 'tz', 'yaw', 'pitch', 'dist'] as const

export function initialCameraMode(params = new URLSearchParams(location.search)): CameraMode {
  const q = params.get('cam')
  if (q === 'free' || q === 'director') return q
  try {
    const s = localStorage.getItem(MODE_KEY)
    if (s === 'free' || s === 'director') return s
  } catch { /* private mode */ }
  return 'free'
}

interface Travel {
  t0: number; dur: number
  e0: THREE.Vector3; e1: THREE.Vector3; l0: THREE.Vector3; l1: THREE.Vector3
  arc: number
}

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera
  mode: CameraMode
  /** director drift rate (0.05 = the authored pace) */
  orbitSpeed = 0.05
  /** director drift range in metres */
  baseRadius = 60
  /** director eye height above the ground */
  baseHeight = 40
  fov = 42
  frozen = false
  /** the authored view the camera is on (or flying to); null once a hand moves it */
  view: ViewId | null = HOME_VIEW
  touring = false
  /** fired when mode, view, tour or travel state changes (the rail listens) */
  onChange: (() => void) | null = null

  private clock = 0
  private filmT = 0
  private goal: Orbit = { tx: 0, ty: 0, tz: 0, yaw: 0, pitch: 0.2, dist: 600 }
  private shown: Orbit = { ...this.goal }
  private fling = { yaw: 0, pitch: 0, px: 0, pz: 0 }
  private travel: Travel | null = null
  private blend: { t0: number; dur: number; e0: THREE.Vector3; l0: THREE.Vector3 } | null = null
  private tourAt = Infinity
  private placed = false
  private readonly lookPt = new THREE.Vector3()
  private readonly dEye = new THREE.Vector3()
  private readonly dLook = new THREE.Vector3()
  // director: pointer parallax and the drag-to-look offset that springs home
  private readonly pointer = new THREE.Vector2()
  private readonly parallax = new THREE.Vector2()
  private look = { yaw: 0, pitch: 0, gy: 0, gp: 0 }
  // the hand
  private readonly pointers = new Map<number, { x: number; y: number }>()
  private drag: { id: number; x0: number; y0: number; pan: boolean; live: boolean; lastT: number; vy: number; vp: number; vx: number; vz: number } | null = null
  private pinch: { d0: number; mx: number; my: number } | null = null
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  private readonly ac = new AbortController()

  constructor(
    private readonly dom: HTMLElement,
    private readonly heightAt: (x: number, z: number) => number,
    private readonly fire: () => THREE.Vector3 | null,
    mode: CameraMode = 'free',
  ) {
    this.camera = new THREE.PerspectiveCamera(this.fov, 1, 0.3, 20000)
    this.mode = mode
    this.wire()
    this.pose(0)
  }

  // ── public: the agent / rail surface ─────────────────────────────────────

  setMode(m: CameraMode, persist = true): void {
    if (!CAMERA_MODES.includes(m)) throw new Error(`unknown camera mode "${m}" — valid: ${CAMERA_MODES.join(', ')}`)
    if (persist) try { localStorage.setItem(MODE_KEY, m) } catch { /* private mode */ }
    if (m === this.mode) return
    this.stopTour()
    this.travel = null
    this.zeroFling()
    if (m === 'director') {
      this.blend = { t0: this.clock, dur: this.reduced.matches ? 0 : 1.3, e0: this.camera.position.clone(), l0: this.lookPt.clone() }
      this.look = { yaw: 0, pitch: 0, gy: 0, gp: 0 }
    } else {
      this.blend = null
      this.adopt(this.camera.position, this.pivotAhead())
    }
    this.view = null
    this.mode = m
    this.emit()
  }

  views(): ViewId[] { return [...VIEW_IDS] }

  /** fly to an authored view: an eased arc over whatever stands between, never a cut */
  goToView(id: ViewId, opts: { instant?: boolean; fromTour?: boolean } = {}): void {
    const v = resolveView(id, this.landmarks())
    if (!opts.fromTour) this.stopTour()
    if (this.mode === 'director') { this.mode = 'free'; this.blend = null; try { localStorage.setItem(MODE_KEY, 'free') } catch { /* */ } }
    this.zeroFling()
    this.view = id
    const e0 = this.camera.position.clone(), l0 = this.lookPt.clone()
    const d = e0.distanceTo(v.eye) + 0.35 * l0.distanceTo(v.target)
    if (opts.instant || this.reduced.matches || d < 0.05 || !this.placed) {
      this.travel = null
      this.adopt(v.eye, v.target)
      this.shown = { ...this.goal }
      this.emit()
      return
    }
    // the arc: the straight line's worst shortfall under the land (+ 60 m), weighted so it is met
    // where the arc is low, plus a lift that grows with the distance flown
    let need = 0
    for (let i = 1; i < 24; i++) {
      const u = i / 24, k = ease(u)
      const x = e0.x + (v.eye.x - e0.x) * k, z = e0.z + (v.eye.z - e0.z) * k
      const y = e0.y + (v.eye.y - e0.y) * k
      const short = Math.max(this.heightAt(x, z), 0) + 60 - y
      if (short > 0) need = Math.max(need, short / Math.max(Math.sin(Math.PI * u), 0.3))
    }
    const arc = Math.min(1600, Math.max(need, 0.1 * e0.distanceTo(v.eye)))
    const dur = clamp(1.5 + d / 1100, 1.5, 4.6)
    this.travel = { t0: this.clock, dur, e0, e1: v.eye, l0, l1: v.target, arc }
    this.emit()
  }

  cycleView(step = 1, fromTour = false): void {
    const n = VIEW_IDS.length
    const i = this.view ? VIEW_IDS.indexOf(this.view) : step > 0 ? -1 : 0
    this.goToView(VIEW_IDS[(((i + step) % n) + n) % n], { fromTour })
  }

  /** toggle (or set) the tour: every view in turn, a short hold on each; a hand stops it */
  tour(on = !this.touring): boolean {
    if (on === this.touring) return on
    if (on) {
      this.touring = true
      this.cycleView(1, true)
    } else this.stopTour()
    this.emit()
    return this.touring
  }

  zoomBy(step: number): void {
    if (this.mode !== 'free') return
    this.handTook()
    this.goal.dist = clamp(this.goal.dist * Math.exp(-step), MIN_D, MAX_D)
    this.legalise(this.goal)
  }

  /** glide home: the opening shot in Free; the authored drift's own framing in Director */
  resetView(): void {
    if (this.mode === 'director') { this.look.gy = 0; this.look.gp = 0; return }
    this.goToView(HOME_VIEW)
  }

  get travelling(): boolean { return this.travel !== null || this.blend !== null }

  state(): { mode: CameraMode; view: ViewId | null; touring: boolean; travelling: boolean; eye: number[]; target: number[] } {
    const r = (v: THREE.Vector3): number[] => v.toArray().map((n) => Math.round(n * 10) / 10)
    return { mode: this.mode, view: this.view, touring: this.touring, travelling: this.travelling, eye: r(this.camera.position), target: r(this.lookPt) }
  }

  /** absolute film time, so verify scripts and posters can pin a director frame */
  setFilmTime(t: number): void { this.filmT = t }
  get filmTime(): number { return this.filmT }

  // ── the frame ────────────────────────────────────────────────────────────

  update(dtS: number, aspect: number): void {
    const cam = this.camera
    if (cam.fov !== this.fov || cam.aspect !== aspect) {
      cam.fov = this.fov
      cam.aspect = aspect
      cam.updateProjectionMatrix()
    }
    this.clock += dtS
    if (this.mode === 'director') this.directorFrame(dtS)
    else this.freeFrame(dtS)
    this.placed = true
  }

  /** the authored drift at film time t (seconds) into dEye / dLook */
  pose(t: number): void {
    const k = this.orbitSpeed / 0.05
    const s = t * k
    const r = this.baseRadius / 60
    const x = 60 + 70 * r * Math.sin((TAU * s) / 97)
    const z = 1250 + 50 * r * Math.sin((TAU * s) / 131 + 1.1)
    const ground = Math.max(this.heightAt(x, z), 0)
    this.dEye.set(x, ground + this.baseHeight + 4 * Math.sin((TAU * s) / 71), z)
    this.dLook.set(150 + 60 * Math.sin((TAU * s) / 113), 400 + 15 * Math.sin((TAU * s) / 89), -1300)
  }

  private directorFrame(dt: number): void {
    const still = this.reduced.matches || this.frozen
    if (!still) this.filmT += dt
    this.pose(this.filmT)
    const a = 1 - Math.exp(-dt * 2.2)
    this.parallax.lerp(still ? new THREE.Vector2() : this.pointer, a)
    const eye = this.dEye.clone()
    const fwd = this.dLook.clone().sub(eye).normalize()
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize()
    eye.addScaledVector(right, this.parallax.x * 3.5)
    eye.y += -this.parallax.y * 1.6
    const look = this.dLook.clone().addScaledVector(right, this.parallax.x * 22)
    // drag-to-look: turn the line of sight about the eye, springing home when the hand lets go
    const r = this.drag?.live ? 0.3 : 0.06
    this.look.yaw = damp(this.look.yaw, this.look.gy, r, dt)
    this.look.pitch = damp(this.look.pitch, this.look.gp, r, dt)
    if (Math.abs(this.look.yaw) + Math.abs(this.look.pitch) > 1e-5) {
      const v = look.clone().sub(eye)
      v.applyAxisAngle(right, this.look.pitch).applyAxisAngle(new THREE.Vector3(0, 1, 0), this.look.yaw)
      look.copy(eye).add(v)
    }
    if (this.blend) {
      const u = this.blend.dur > 0 ? (this.clock - this.blend.t0) / this.blend.dur : 1
      if (u >= 1) { this.blend = null; this.emit() } else {
        const k = ease(u)
        eye.lerpVectors(this.blend.e0, eye, k)
        look.lerpVectors(this.blend.l0, look, k)
      }
    }
    this.place(eye, look)
  }

  private freeFrame(dt: number): void {
    const tr = this.travel
    if (tr) {
      const u = (this.clock - tr.t0) / tr.dur
      if (u >= 1) {
        this.travel = null
        this.adopt(tr.e1, tr.l1)
        this.shown = { ...this.goal }
        if (this.touring) this.tourAt = this.clock + DWELL
        this.emit()
      } else {
        const k = ease(u)
        const eye = new THREE.Vector3().lerpVectors(tr.e0, tr.e1, k)
        eye.y += tr.arc * Math.sin(Math.PI * u)
        this.place(eye, new THREE.Vector3().lerpVectors(tr.l0, tr.l1, k))
        return
      }
    }
    if (!this.drag?.live && !this.pinch) {
      const f = this.fling
      if (Math.abs(f.yaw) + Math.abs(f.pitch) + Math.abs(f.px) + Math.abs(f.pz) > 1e-4) {
        this.goal.yaw += f.yaw * dt
        this.goal.pitch += f.pitch * dt
        this.goal.tx += f.px * dt
        this.goal.tz += f.pz * dt
        const decay = Math.exp(-4.2 * dt)
        f.yaw *= decay; f.pitch *= decay; f.px *= decay; f.pz *= decay
        this.legalise(this.goal)
      }
    }
    const r = this.drag?.live || this.pinch ? 0.3 : 0.2
    for (const k of ORBIT_KEYS) this.shown[k] = damp(this.shown[k], this.goal[k], r, dt)
    const s = this.shown
    this.place(this.eyeOf(s), new THREE.Vector3(s.tx, s.ty, s.tz))
    if (this.touring && this.clock >= this.tourAt) { this.tourAt = Infinity; this.cycleView(1, true) }
  }

  /** put the camera at eye looking at target, lifted clear of the land and kept inside the world */
  private place(eye: THREE.Vector3, target: THREE.Vector3): void {
    const cam = this.camera
    cam.position.copy(eye)
    cam.position.x = clamp(cam.position.x, -HALF - 400, HALF + 400)
    cam.position.z = clamp(cam.position.z, -HALF - 400, HALF + 400)
    cam.position.y = Math.min(Math.max(cam.position.y, this.floorAt(cam.position.x, cam.position.z)), CEIL + 400)
    this.lookPt.copy(target)
    cam.lookAt(target)
    cam.updateMatrixWorld()
  }

  // ── orbit state ──────────────────────────────────────────────────────────

  private eyeOf(o: Orbit, out = new THREE.Vector3()): THREE.Vector3 {
    const c = Math.cos(o.pitch)
    return out.set(o.tx + o.dist * c * Math.sin(o.yaw), o.ty + o.dist * Math.sin(o.pitch), o.tz + o.dist * c * Math.cos(o.yaw))
  }

  /** set the goal from an eye and a pivot, keeping yaw continuous with what is shown */
  private adopt(eye: THREE.Vector3, target: THREE.Vector3): void {
    const d = eye.clone().sub(target)
    const dist = Math.max(d.length(), MIN_D)
    let yaw = Math.atan2(d.x, d.z)
    const ref = this.shown.yaw
    yaw += TAU * Math.round((ref - yaw) / TAU)
    this.goal = { tx: target.x, ty: target.y, tz: target.z, yaw, pitch: Math.asin(clamp(d.y / dist, -1, 1)), dist }
    this.legalise(this.goal)
  }

  private floorAt(x: number, z: number): number {
    const h = this.heightAt
    const g = Math.max(h(x, z), h(x + 3, z), h(x - 3, z), h(x, z + 3), h(x, z - 3))
    return Math.max(g + MARGIN, 1.2)
  }

  private legal(o: Orbit, e = new THREE.Vector3()): boolean {
    this.eyeOf(o, e)
    return Math.abs(e.x) <= HALF && Math.abs(e.z) <= HALF && e.y <= CEIL && e.y >= this.floorAt(e.x, e.z)
  }

  /** pull a goal back inside the rules: shorter if it left the world, higher if it went underground */
  private legalise(o: Orbit): void {
    o.tx = clamp(o.tx, -HALF, HALF)
    o.tz = clamp(o.tz, -HALF, HALF)
    o.ty = clamp(o.ty, -40, CEIL)
    o.dist = clamp(o.dist, MIN_D, MAX_D)
    o.pitch = clamp(o.pitch, PITCH_MIN, PITCH_MAX)
    if (this.legal(o)) return
    const e = new THREE.Vector3()
    this.eyeOf(o, e)
    if (Math.abs(e.x) > HALF || Math.abs(e.z) > HALF || e.y > CEIL) {
      let lo = MIN_D, hi = o.dist
      for (let i = 0; i < 14; i++) {
        const m = (lo + hi) / 2
        this.eyeOf({ ...o, dist: m }, e)
        if (Math.abs(e.x) <= HALF && Math.abs(e.z) <= HALF && e.y <= CEIL) lo = m; else hi = m
      }
      o.dist = lo
      if (this.legal(o)) return
    }
    // underground: tilt up over the land
    if (this.legal({ ...o, pitch: PITCH_MAX })) {
      let lo = o.pitch, hi = PITCH_MAX
      for (let i = 0; i < 14; i++) {
        const m = (lo + hi) / 2
        if (this.legal({ ...o, pitch: m })) hi = m; else lo = m
      }
      o.pitch = hi
      return
    }
    // the pivot itself is inside the hill: raise it
    o.ty = Math.max(o.ty, this.floorAt(o.tx, o.tz) + 2)
    o.pitch = PITCH_MAX * 0.6
  }

  /** a pivot ahead of the camera: where the line of sight meets the land, at most 650 m out */
  private pivotAhead(): THREE.Vector3 {
    const p = this.camera.position, dir = this.camera.getWorldDirection(new THREE.Vector3())
    let t = 650
    for (let s = 20; s <= 650; s += 20) {
      const x = p.x + dir.x * s, y = p.y + dir.y * s, z = p.z + dir.z * s
      if (y <= Math.max(this.heightAt(x, z), 0)) { t = Math.max(30, s * 0.92); break }
    }
    return p.clone().addScaledVector(dir, t)
  }

  private landmarks(): Landmarks {
    this.pose(0)
    return { heightAt: this.heightAt, fire: this.fire(), home: { eye: this.dEye.clone(), look: this.dLook.clone() } }
  }

  // ── the hand ─────────────────────────────────────────────────────────────

  /** a hand on the camera: an in-flight trip stops where it is, the tour ends, the view is let go */
  private handTook(): void {
    if (this.travel) {
      this.travel = null
      this.adopt(this.camera.position, this.lookPt)
      this.shown = { ...this.goal }
    }
    this.stopTour()
    if (this.view !== null) { this.view = null; this.emit() }
  }

  private stopTour(): void {
    if (!this.touring) return
    this.touring = false
    this.tourAt = Infinity
    this.emit()
  }

  private zeroFling(): void { this.fling = { yaw: 0, pitch: 0, px: 0, pz: 0 } }

  private emit(): void { this.onChange?.() }

  private wire(): void {
    const el = this.dom, sig = { signal: this.ac.signal }
    el.style.touchAction = 'none'
    window.addEventListener('pointermove', (e) => {
      this.pointer.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1)
    }, sig)
    el.addEventListener('contextmenu', (e) => e.preventDefault(), sig)
    el.addEventListener('pointerdown', (e) => {
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      try { el.setPointerCapture(e.pointerId) } catch { /* synthetic */ }
      if (this.pointers.size === 2 && this.mode === 'free') {
        const [a, b] = [...this.pointers.values()]
        this.drag = null
        this.handTook()
        this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }
        return
      }
      if (this.pointers.size > 1) return
      this.drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, pan: e.shiftKey || e.button === 1 || e.button === 2, live: false, lastT: performance.now(), vy: 0, vp: 0, vx: 0, vz: 0 }
    }, sig)
    el.addEventListener('pointermove', (e) => {
      const p = this.pointers.get(e.pointerId)
      if (!p) return
      const dx = e.clientX - p.x, dy = e.clientY - p.y
      p.x = e.clientX; p.y = e.clientY
      if (this.pinch) { this.pinchMove(); return }
      const d = this.drag
      if (!d || d.id !== e.pointerId) return
      if (!d.live) {
        if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return
        d.live = true
        this.zeroFling()
        if (this.mode === 'free') this.handTook()
      }
      this.dragBy(dx, dy, d)
    }, sig)
    const up = (e: PointerEvent): void => {
      this.pointers.delete(e.pointerId)
      if (this.pinch) { if (this.pointers.size < 2) this.pinch = null; return }
      const d = this.drag
      if (!d || d.id !== e.pointerId) return
      this.drag = null
      if (!d.live) return
      if (this.mode === 'director') { this.look.gy = 0; this.look.gp = 0; return }
      // a release while the hand is still moving carries on as a fling
      if (performance.now() - d.lastT < 90) {
        this.fling = { yaw: clamp(d.vy, -3, 3), pitch: clamp(d.vp, -1.2, 1.2), px: clamp(d.vx, -2 * this.goal.dist, 2 * this.goal.dist), pz: clamp(d.vz, -2 * this.goal.dist, 2 * this.goal.dist) }
      }
    }
    el.addEventListener('pointerup', up, sig)
    el.addEventListener('pointercancel', up, sig)
    el.addEventListener('wheel', (e) => {
      if (this.mode !== 'free') return
      e.preventDefault()
      this.handTook()
      const k = e.ctrlKey ? 0.01 : e.metaKey ? 0.004 : 0.0022
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      this.goal.dist = clamp(this.goal.dist * Math.exp(dy * k), MIN_D, MAX_D)
      this.legalise(this.goal)
    }, { passive: false, signal: this.ac.signal })
    el.addEventListener('dblclick', () => this.resetView(), sig)
  }

  private dragBy(dx: number, dy: number, d: NonNullable<CameraRig['drag']>): void {
    const h = Math.max(240, this.dom.clientHeight || innerHeight)
    const now = performance.now()
    const dt = Math.max(1, now - d.lastT) / 1000
    d.lastT = now
    const blend = (v: number, inst: number): number => v + (inst - v) * Math.min(1, dt / 0.05)
    if (this.mode === 'director') {
      this.look.gy = clamp(this.look.gy - (dx / h) * 1.1, -0.7, 0.7)
      this.look.gp = clamp(this.look.gp - (dy / h) * 0.8, -0.3, 0.35)
      return
    }
    if (d.pan) {
      // slide the pivot over the land, so the ground under the hand follows it
      const k = (2 * this.goal.dist * Math.tan(THREE.MathUtils.degToRad(this.fov) / 2)) / h
      const yaw = this.goal.yaw
      const rx = Math.cos(yaw), rz = -Math.sin(yaw)
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw)
      const mx = (-dx * rx + dy * fx) * k, mz = (-dx * rz + dy * fz) * k
      this.goal.tx += mx; this.goal.tz += mz
      d.vx = blend(d.vx, mx / dt); d.vz = blend(d.vz, mz / dt)
    } else {
      const ay = -(dx / h) * Math.PI, ap = (dy / h) * Math.PI * 0.75
      this.goal.yaw += ay
      this.goal.pitch += ap
      d.vy = blend(d.vy, ay / dt); d.vp = blend(d.vp, ap / dt)
    }
    this.legalise(this.goal)
  }

  private pinchMove(): void {
    const pc = this.pinch!
    const [a, b] = [...this.pointers.values()]
    if (!a || !b) return
    const dd = Math.hypot(a.x - b.x, a.y - b.y)
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2
    this.goal.dist = clamp(this.goal.dist * Math.exp(-Math.log(dd / Math.max(pc.d0, 1)) * 1.8), MIN_D, MAX_D)
    const fake = { id: -1, x0: 0, y0: 0, pan: true, live: true, lastT: performance.now(), vy: 0, vp: 0, vx: 0, vz: 0 }
    this.dragBy(mx - pc.mx, my - pc.my, fake)
    pc.d0 = dd; pc.mx = mx; pc.my = my
  }

  dispose(): void { this.ac.abort() }
}
