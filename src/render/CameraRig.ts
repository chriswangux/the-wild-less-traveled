/**
 * The camera rig. Two modes:
 *
 *  - **Free** (default): an orbit about a pivot, driven by intent. Drag orbits (the Look tool);
 *    the Pan tool, a held Space, Shift or a right/middle drag slides the camera in the picture plane —
 *    sideways *and* up/down. ⌘-scroll / pinch (or a plain wheel — the page never scrolls) zooms, a
 *    release with speed flings, arrows orbit, Q/E or PageDown/PageUp move straight down/up, and
 *    double-click / R / Esc glides home. Eight authored views; choosing one flies there on an eased
 *    arc that clears the ridges between, never a cut.
 *  - **Director**: the authored drift high on the valley's south slope (a pure function of film time)
 *    with pointer parallax. A drag looks around and springs back on release.
 *
 * Free keeps three copies of its state, as chriswang.design's motion does: the goal the hand sets,
 * the shown value that follows it (frame-rate independent damping), and a fling velocity that decays.
 * Every goal is legalised before it is shown: inside the world, under the ceiling, a margin above the
 * land or the water, and a pivot held clear of the land and the forest canopy (higher the further out
 * the camera orbits), so a tilt swings around something in the open rather than down in the trees.
 *
 * On top of the shown orbit, two critically damped springs keep the picture clear without a snap:
 * one pushes the eye in along the pivot→eye ray when a ridge or the canopy comes between them, the
 * other lifts it over the canopy. Both release slowly, so the camera eases back out once clear.
 *
 * Obstacles (`avoid`, persisted in `twlt-camera-avoid`): **soft** (default) keeps the canopy rules for
 * what the camera does on its own — glides, views, saved-view framing, the tour — but once a hand moves
 * it (drag, pan, dolly, arrows, Q/E, zoom) the canopy stops counting and the camera may go into the
 * forest, down to eye height among the trunks. **strict** always holds it over the canopy; **off** never
 * does. Every mode keeps the hard rules: never under the land or the water (an eye-height floor), never
 * inside a trunk or a boulder (a small radius slides the eye round it). The switch between the rule
 * sets is itself a spring, so taking the camera or starting a glide eases rather than snaps.
 *
 * Two first-person modes sit beside them (`X` switches; neither is persisted — a reload comes back in Free):
 *
 *  - **Walk**: an eye 1.7 m over the ground. WASD / ↑↓ walk, ←→ turn, Shift runs, a drag looks. The eye
 *    rides a smoothed ground on a spring (no jitter over the heightfield's facets) with a gentle head bob
 *    (none under reduced motion); a grade past ~0.6 stops the uphill part of a step (you slide along the
 *    contour instead of up a cliff), water deeper than wading turns you back along the shore, and trunks
 *    and boulders always collide. `walkTo` walks to a point; `followTrail` walks a trail on its own.
 *  - **Fly**: free flight with momentum — WASD / ↑↓ along the line of sight, Q / E down and up, Shift
 *    boosts, speed grows with height — over a soft cushion of clearance (a spring, not a wall).
 *
 * Between them, and in from Free or Director, the eye blends on an eased path (a landing comes down to
 * the ground under the centre of the picture and levels the pitch to the horizon; a lift-off rises up
 * and back), and a switch mid-way restarts from wherever the eye is.
 */
import * as THREE from 'three'
import { HOME_VIEW, VIEW_IDS, resolveView, type CanoeMark, type Landmarks, type ViewId } from './views'

export type CameraMode = 'free' | 'director' | 'fly' | 'walk'
export const CAMERA_MODES: CameraMode[] = ['free', 'director', 'fly', 'walk']
export type NavMode = 'fly' | 'walk'
export const isNavMode = (m: unknown): m is NavMode => m === 'fly' || m === 'walk'
/** a trail as the rig walks it: centreline x, y, z every ~2 m and the cumulative length at each point */
export interface RigTrail { name: string; to: string; points: Float32Array; length: number }
interface TrailPath extends RigTrail { cum: Float32Array }
const MODE_KEY = 'twlt-camera-mode'
export type AvoidMode = 'soft' | 'strict' | 'off'
export const AVOID_MODES: AvoidMode[] = ['soft', 'strict', 'off']
const AVOID_KEY = 'twlt-camera-avoid'
/** how a view change travels: an eased glide along a planned path, or a cut */
export type CameraMoves = 'glide' | 'cut'
export const CAMERA_MOVES: CameraMoves[] = ['glide', 'cut']
const MOVES_KEY = 'twlt-camera-moves'
const SPEED_KEY = 'twlt-camera-speed'
const LENS_KEY = 'twlt-camera-lens'
const BREATH_KEY = 'twlt-camera-breath'
export const SPEED_MIN = 0.5
export const SPEED_MAX = 2
/** the lenses a camera bag holds (null = Native: the view's own framing, the fov the Controls slider sets) */
export const LENSES = [null, 18, 24, 35, 50, 85] as const
export type LensChoice = (typeof LENSES)[number]
/** full-frame equivalent on a 16:9 crop: a 20.25 mm sensor height (the DOF pass uses the same) */
export const SENSOR_H = 20.25
export const lensFov = (mm: number): number => (2 * Math.atan(SENSOR_H / 2 / mm) * 180) / Math.PI
export const fovLens = (fov: number): number => SENSOR_H / 2 / Math.tan((fov * Math.PI) / 360)
const tanHalf = (fov: number): number => Math.tan((fov * Math.PI) / 360)
const fromTanHalf = (t: number): number => (Math.atan(t) * 360) / Math.PI
/** what the rig remembers as "the shot": the view or saved view it last went to, so a free look can glide back */
/** `exact`: return to this pose itself rather than re-resolving the view (the opening frame, which was never flown to) */
export interface Shot { kind: 'view' | 'saved' | 'pose'; id: string | null; eye: THREE.Vector3; target: THREE.Vector3; exact?: boolean }

const TAU = Math.PI * 2
const HALF = 2000
const CEIL = 3400
const MIN_D = 4
const MAX_D = 3600
const PITCH_MIN = -0.32
const PITCH_MAX = 1.45
const MARGIN = 2.2
/** eye height over the ground when a hand has taken the camera into the forest */
const EYE_MARGIN = 1.6
/** zooming in closer than this dollies the pivot forward instead (walk into the scene) */
const DOLLY_D = 10
/** obstacle grid cell, metres */
const CELL = 8
/** canopy counts as an obstacle only once the camera orbits further out than a close-up */
const canopyW = (dist: number): number => { const u = clamp((dist - 25) / 95, 0, 1); return u * u * (3 - 2 * u) }
/** how far a pivot is held over land + canopy: more the further out the camera orbits */
const pivotClear = (dist: number): number => clamp(0.05 * dist, 0.6, 50)
/** hold Space shorter than this without panning and it is a tap (pause / play time) */
const SPACE_TAP_MS = 450
/** walking, a tap is shorter (it still pauses the day); held this long, Space lifts off into Fly */
const WALK_TAP_MS = 220
const LAUNCH_MS = 420
/** the hold ring shows only after this, so a tap never flashes it */
const LAUNCH_SHOW_MS = 120
/** how many times a gesture is used before its hint waits for a long idle (persisted per gesture) */
const HINTS_KEY = 'twlt-hints'
const HINT_LEARNED = 3
/** seconds a tour holds on a view after arriving */
const DWELL = 3.4
/** walk: eye height over the ground, walking and running speed (m/s), the deepest water a walker wades */
const EYE_H = 1.7
const WALK_V = 2.8
const RUN_V = 8
const WADE = -0.5
/** fly: the clearance the cushion holds over land and water (metres) */
const FLY_CLEAR = 6
const PITCH_NAV = 1.35
const sst = (a: number, b: number, x: number): number => { const u = clamp((x - a) / (b - a), 0, 1); return u * u * (3 - 2 * u) }
/** the shortest signed turn from a to b */
const turn = (a: number, b: number): number => { const d = (b - a) % TAU; return d > Math.PI ? d - TAU : d < -Math.PI ? d + TAU : d }

const ease = (u: number): number => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2)
/** quintic smootherstep: zero velocity and acceleration at both ends (Axe & Kiln's glide) */
const UP = new THREE.Vector3(0, 1, 0)
const ease5 = (x: number): number => x * x * x * (x * (x * 6 - 15) + 10)
const damp = (c: number, t: number, r: number, dt: number): number => t + (c - t) * Math.pow(1 - r, dt * 60)
const clamp = (v: number, a: number, b: number): number => Math.min(b, Math.max(a, v))
interface Spring { x: number; v: number }
/** one exact step of a critically damped spring toward target at angular rate w */
function spring(s: Spring, target: number, w: number, dt: number): void {
  const y = s.x - target, e = Math.exp(-w * dt), j = (s.v + w * y) * dt
  s.x = target + (y + j) * e
  s.v = (s.v - w * j) * e
}

export type HandTool = 'look' | 'pan' | 'save'
export const HAND_TOOLS: HandTool[] = ['look', 'pan', 'save']
/** an orbit as numbers: pivot, yaw, pitch, distance — what `?view=@…` carries */
export interface OrbitPose { tx: number; ty: number; tz: number; yaw: number; pitch: number; dist: number }
/** hold a touch this long, still, while Save is armed, and it picks */
const PRESS_MS = 520
/** held-key intents: -1, 0 or 1 per axis (arrows, Shift+arrows, Q/E, PageUp/PageDown) */
export interface HeldKeys { yaw: number; pitch: number; panX: number; panY: number; lift: number; fwd: number; side: number; boost: number }

interface Orbit { tx: number; ty: number; tz: number; yaw: number; pitch: number; dist: number }
const ORBIT_KEYS = ['tx', 'ty', 'tz', 'yaw', 'pitch', 'dist'] as const

export function initialAvoid(params = new URLSearchParams(location.search)): AvoidMode {
  const q = params.get('avoid') as AvoidMode | null
  if (q && AVOID_MODES.includes(q)) return q
  try {
    const s = localStorage.getItem(AVOID_KEY) as AvoidMode | null
    if (s && AVOID_MODES.includes(s)) return s
  } catch { /* private mode */ }
  return 'soft'
}

export function initialCameraMode(params = new URLSearchParams(location.search)): CameraMode {
  const q = params.get('cam')
  // ?cam=walk|fly opens in Free and lands once the valley stands (main.ts)
  if (q === 'free' || q === 'director') return q
  if (q === 'walk' || q === 'fly') return 'free'
  try {
    const s = localStorage.getItem(MODE_KEY)
    if (s === 'free' || s === 'director') return s
  } catch { /* private mode */ }
  return 'free'
}

function initialMoves(params = new URLSearchParams(location.search)): CameraMoves {
  const q = params.get('moves') as CameraMoves | null
  if (q && CAMERA_MOVES.includes(q)) return q
  try { const s = localStorage.getItem(MOVES_KEY) as CameraMoves | null; if (s && CAMERA_MOVES.includes(s)) return s } catch { /* private mode */ }
  return 'glide'
}
function initialSpeed(): number {
  try { const v = parseFloat(localStorage.getItem(SPEED_KEY) ?? ''); if (Number.isFinite(v)) return clamp(v, SPEED_MIN, SPEED_MAX) } catch { /* private mode */ }
  return 1
}
function initialLens(params = new URLSearchParams(location.search)): number | null {
  const q = params.get('lens')
  if (q !== null) { const v = parseFloat(q); return Number.isFinite(v) && v >= 10 && v <= 200 ? v : null }
  try { const v = parseFloat(localStorage.getItem(LENS_KEY) ?? ''); if (Number.isFinite(v) && v >= 10 && v <= 200) return v } catch { /* private mode */ }
  return null
}
function initialBreath(params = new URLSearchParams(location.search)): boolean {
  if (params.has('breath')) return params.get('breath') !== '0'
  try { const v = localStorage.getItem(BREATH_KEY); if (v === '0' || v === '1') return v === '1' } catch { /* private mode */ }
  return true
}

/** a glide: an arc-length cubic Bézier for the eye, the look-at racked a little ahead of it */
interface Travel {
  t0: number; dur: number
  curve: THREE.CubicBezierCurve3
  e1: THREE.Vector3; l0: THREE.Vector3; l1: THREE.Vector3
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
  /** the Native lens (vertical fov, degrees): the Controls slider sets it; a chosen lens overrides it */
  fov = 42
  /** a chosen focal length in mm (full-frame equivalent), or null for Native; persisted */
  lensMm: number | null = initialLens()
  /** glide or cut between shots; persisted */
  moves: CameraMoves = initialMoves()
  /** glide speed multiplier (0.5–2); persisted */
  speed = initialSpeed()
  /** operator breath: a resting shot carries a hand-held camera's faint life; persisted */
  breathOn = initialBreath()
  /** the shot the camera last went to (a view, a saved view or a link), kept through a free look */
  shot: Shot | null = null
  /** the next plain click on the picture picks the depth-of-field focus (onFocusPick) instead of anything else */
  focusArmed = false
  onFocusPick: ((x: number, y: number) => void) | null = null
  /** the last glide's plan: the eye path, its length (m), samples that hit something, whether it cut */
  route: { path: number[][]; length: number; collisions: number; cut: boolean; reason: string | null; duration: number } = { path: [], length: 0, collisions: 0, cut: false, reason: null, duration: 0 }
  frozen = false
  /** the authored view the camera is on (or flying to); null once a hand moves it */
  view: ViewId | null = HOME_VIEW
  touring = false
  /** fired when mode, view, tour or travel state changes (the rail listens) */
  onChange: (() => void) | null = null
  /** what a plain drag does in Free: orbit (look) or slide the camera in the picture plane (pan); 'save' orbits too, and a click picks a point to save */
  tool: HandTool = 'look'
  /** the saved view the camera is on (or flying to); null once a hand moves it */
  saved: string | null = null
  /**
   * a pick: a click (no drag) with Save armed or ⌥ held, or a still long-press on touch with Save armed.
   * The host raycasts and saves; client coordinates.
   */
  onPick: ((x: number, y: number) => void) | null = null
  /** a touch long-press began (x, y) or ended (null): the host draws the filling ring */
  onPress: ((at: { x: number; y: number } | null) => void) | null = null
  /** a word for the status pill ("Obstructed route — cut") */
  onSay: ((msg: string) => void) | null = null
  /** canopy height above the ground at x, z (metres; 0 in the open) — set by the host once a world exists */
  canopyAt: ((x: number, z: number) => number) | null = null
  /** held keys, written by the keyboard layer and integrated each frame */
  readonly held: HeldKeys = { yaw: 0, pitch: 0, panX: 0, panY: 0, lift: 0, fwd: 0, side: 0, boost: 0 }
  /** how obstacles hold the camera: soft (default), strict or off */
  avoid: AvoidMode = initialAvoid()
  /** a hand moved the camera since the last glide (soft lets it into the forest) */
  private handFlown = false
  // the rule set as springs: auto = canopy counted as for a glide (0..1), strict = canopy counted fully
  private readonly autoK: Spring = { x: 1, v: 0 }
  private readonly strictK: Spring = { x: 0, v: 0 }
  /** trunks and boulders as cylinders in a hash grid: x, z, radius, top */
  private obstacles: Map<number, number[]> | null = null

  private clock = 0
  private navigationHeld = false
  private navigationTick = 0
  private filmT = 0
  private goal: Orbit = { tx: 0, ty: 0, tz: 0, yaw: 0, pitch: 0.2, dist: 600 }
  private shown: Orbit = { ...this.goal }
  private fling = { yaw: 0, pitch: 0, px: 0, py: 0, pz: 0 }
  // collision: push-in along pivot→eye and lift over the canopy, both springs (metres)
  private readonly push: Spring = { x: 0, v: 0 }
  private readonly lift: Spring = { x: 0, v: 0 }
  /** the orbit distance the current view was framed at (100 % zoom) */
  private refDist = 650
  private space: { at: number; panned: boolean; launched: boolean; walk: boolean; pad: boolean } | null = null
  /**
   * the contextual hints: Land in Fly (near the ground), Hold Space in Walk (after a landing). Opacity
   * is eased from continuous terms (clearance, descent, time walked, idle) — nothing pops on a threshold
   */
  private readonly hint = { land: 0, launch: 0, landT: 0, launchT: 0, walkedFor: 0, settledFor: 0, idleFor: 0, clearance: Infinity, agl: Infinity, lastY: NaN }
  private hintCounts: { land: number; launch: number } = (() => {
    try {
      const v = JSON.parse(localStorage.getItem(HINTS_KEY) ?? '{}')
      return { land: Math.max(0, +v.land || 0), launch: Math.max(0, +v.launch || 0) }
    } catch { return { land: 0, launch: 0 } }
  })()
  private heldWas = false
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
  private drag: { id: number; x0: number; y0: number; pan: boolean; live: boolean; lastT: number; vy: number; vp: number; vx: number; vyy: number; vz: number; pick: boolean; picked?: boolean } | null = null
  private pinch: { d0: number; mx: number; my: number } | null = null
  private readonly reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  private readonly ac = new AbortController()
  private pressTimer = 0
  /** a double-click right after a pick is the pick's own second click, not "go home" */
  private pickedAt = -Infinity
  // fly / walk: the body (position, velocity, heading), the ground spring, the stride and the lens
  private readonly nav = { p: new THREE.Vector3(), v: new THREE.Vector3(), yaw: 0, pitch: 0, gyaw: 0, gpitch: 0, y: { x: 0, v: 0 } as Spring, bob: 0, bobA: 0, fov: 42, speed: 0, slope: 0 }
  /** the eased path into (or between) the first-person modes, from wherever the eye was */
  private navBlend: { t0: number; dur: number; e0: THREE.Vector3; yaw0: number; pitch0: number; arc: number } | null = null
  /** walk on its own: to a point, or along a trail (s = metres along it, dir = which way) */
  private auto: { kind: 'to'; x: number; z: number } | { kind: 'trail'; trail: TrailPath; s: number; dir: 1 | -1 } | null = null
  private trailPaths: TrailPath[] = []
  /** the lens as shown: eases between Free's and the first-person zoom */
  private lens = 42
  private lensUntil = 0
  /** the lens a pick changes is eased in tan space over 450 ms (Axe & Kiln) */
  private lensTo = 42
  private lensTw: { t0: number; from: number } | null = null
  /** breath: eased weight, and the offsets added this frame (taken off again for poses and state) */
  private breathW = 0
  private readonly breathE = new THREE.Vector3()
  private readonly breathL = new THREE.Vector3()
  /** the picture's principal point slides left by this share of its width (a docked panel), eased */
  private shiftTo = 0
  private shift = 0

  constructor(
    private readonly dom: HTMLElement,
    private readonly heightAt: (x: number, z: number) => number,
    private readonly fire: () => THREE.Vector3 | null,
    mode: CameraMode = 'free',
    private readonly canoe: () => CanoeMark | null = () => null,
  ) {
    this.camera = new THREE.PerspectiveCamera(this.fov, 1, 0.3, 20000)
    this.mode = mode
    this.strictK.x = this.avoid === 'strict' ? 1 : 0
    this.wire()
    this.pose(0)
    this.hand()
  }

  /** choose what a plain drag does in Free: orbit (look) or pan */
  setTool(t: HandTool): void {
    if (!HAND_TOOLS.includes(t)) throw new Error(`unknown tool "${t}" — valid: ${HAND_TOOLS.join(', ')}`)
    if (t === this.tool) return
    this.tool = t
    this.emit()
  }

  /** how obstacles hold the camera; persisted */
  setAvoid(m: AvoidMode, persist = true): void {
    if (!AVOID_MODES.includes(m)) throw new Error(`unknown avoid mode "${m}" — valid: ${AVOID_MODES.join(', ')}`)
    if (persist) try { localStorage.setItem(AVOID_KEY, m) } catch { /* private mode */ }
    if (m === this.avoid) return
    this.avoid = m
    this.emit()
  }

  /** glide or cut between shots, and the glide speed (0.5–2); persisted. A cut chosen mid-glide lands now */
  setMoves(m: CameraMoves, speed = this.speed, persist = true): { moves: CameraMoves; speed: number } {
    if (!CAMERA_MOVES.includes(m)) throw new Error(`unknown camera moves "${m}" — valid: ${CAMERA_MOVES.join(', ')}`)
    if (!Number.isFinite(speed) || speed <= 0) throw new Error(`camera speed must be a positive number (${SPEED_MIN}–${SPEED_MAX})`)
    const sp = Math.round(clamp(speed, SPEED_MIN, SPEED_MAX) * 100) / 100
    if (persist) try { localStorage.setItem(MOVES_KEY, m); localStorage.setItem(SPEED_KEY, String(sp)) } catch { /* private mode */ }
    const changed = m !== this.moves || sp !== this.speed
    this.moves = m
    this.speed = sp
    if (m === 'cut' && this.travel) this.arrive(this.travel)
    if (changed) this.emit()
    return { moves: m, speed: sp }
  }

  /** choose a focal length in mm (full-frame equivalent, 10–200), or null for Native; eased, persisted */
  setLens(mm: number | null, persist = true): void {
    if (mm !== null && (!Number.isFinite(mm) || mm < 10 || mm > 200)) throw new Error('lens must be null (Native) or 10–200 mm — the bag holds 18, 24, 35, 50, 85')
    if (persist) try { if (mm === null) localStorage.removeItem(LENS_KEY); else localStorage.setItem(LENS_KEY, String(mm)) } catch { /* private mode */ }
    if (mm === this.lensMm) return
    this.lensMm = mm
    this.emit()
  }

  /** the next longer (+1) or wider (−1) lens in the bag, from what is on now; returns it */
  stepLens(dir: 1 | -1): number {
    const cur = this.lensMm ?? fovLens(this.fov)
    const bag = LENSES.filter((n): n is Exclude<LensChoice, null> => n !== null)
    const next = dir > 0 ? bag.find((n) => n > cur + 0.1) ?? bag[bag.length - 1] : [...bag].reverse().find((n) => n < cur - 0.1) ?? bag[0]
    this.setLens(next)
    return next
  }

  /** the vertical fov (degrees) the lens choice asks for in Free: the chosen lens, or Native */
  targetFov(): number { return this.lensMm === null ? this.fov : lensFov(this.lensMm) }
  /** the vertical fov as drawn this frame (eases between lenses and into Walk / Fly) */
  get shownFov(): number { return this.lens }

  /** operator breath on a resting shot; persisted */
  setBreath(on: boolean, persist = true): void {
    if (persist) try { localStorage.setItem(BREATH_KEY, on ? '1' : '0') } catch { /* private mode */ }
    if (on === this.breathOn) return
    this.breathOn = on
    this.emit()
  }

  /** arm (or disarm) the focus pick: the next plain click or tap on the picture sets the focus */
  armFocus(on = !this.focusArmed): boolean {
    if (on === this.focusArmed) return on
    this.focusArmed = on
    this.emit()
    return on
  }

  /** a hand has taken the camera off the shot it last went to (Free, at rest or moving by hand) */
  get offShot(): boolean {
    return this.mode === 'free' && this.shot !== null && this.view === null && this.saved === null && this.travel === null
  }

  /** glide back to the shot (the Camera panel's ↺, R); false if there is none */
  returnToShot(): boolean {
    const s = this.shot
    if (!s) return false
    if (s.kind === 'view' && s.id && s.exact) {
      this.flyTo(s.eye.clone(), s.target.clone(), {})
      this.view = s.id as ViewId
      this.emit()
    } else if (s.kind === 'view' && s.id) this.goToView(s.id as ViewId)
    else this.flyToPose(s.eye, s.target, { saved: s.kind === 'saved' ? s.id : null })
    return true
  }

  /**
   * a docked panel covers `px` CSS px of the picture's right edge: the projection's centre glides to the
   * middle of what is left, so the subject stays framed and the canvas is never resized (a view offset,
   * which every raycast, marker and post pass follows through the projection matrix)
   */
  setPictureShift(px: number, cssWidth: number): void {
    this.shiftTo = cssWidth > 1 ? clamp(px / 2 / cssWidth, 0, 0.4) : 0
    if (this.reduced.matches || !this.placed) this.shift = this.shiftTo
  }

  /**
   * how far the lens should focus on its own (DOF auto focus): the pivot's depth along the view axis
   * in Free; in Walk, Fly and Director, where the centre ray meets the land, the water or the canopy
   */
  focusDistance(): number {
    const cam = this.camera
    const fwd = cam.getWorldDirection(new THREE.Vector3())
    if (this.mode === 'free') {
      const d = new THREE.Vector3(this.goal.tx, this.goal.ty, this.goal.tz).sub(cam.position).dot(fwd)
      if (d > 0.5) return d
    }
    const r = this.dom.getBoundingClientRect()
    // the projection's axis sits in the middle of what a docked panel leaves of the picture
    const hit = this.pick(r.left + r.width * (0.5 - this.shift), r.top + r.height / 2)
    return hit ? Math.max(0.5, hit.sub(cam.position).dot(fwd)) : 2000
  }

  /** a saved view was deleted: a shot that named it is let go */
  forgetShot(savedId: string): void {
    if (this.shot?.kind === 'saved' && this.shot.id === savedId) { this.shot = null; this.emit() }
  }

  /**
   * the world's trunks and boulders, as the bake packs them (8 floats each: x, y, z, scale, …); a
   * trunk is a cylinder ~0.55·scale + 0.55 m round, a boulder ~0.8·scale + 0.5 m; `extra` adds ready
   * circles (x, z, r, top — 4 floats each)
   */
  setObstacles(trees: Float32Array | null, rocks: Float32Array | null, extra: ArrayLike<number> | null = null): void {
    const grid = new Map<number, number[]>()
    const put = (x: number, z: number, r: number, top: number): void => {
      const i0 = Math.floor((x - r) / CELL), i1 = Math.floor((x + r) / CELL)
      const j0 = Math.floor((z - r) / CELL), j1 = Math.floor((z + r) / CELL)
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const k = i * 4096 + j
        let c = grid.get(k)
        if (!c) grid.set(k, (c = []))
        c.push(x, z, r, top)
      }
    }
    if (trees) for (let o = 0; o + 7 < trees.length; o += 8) put(trees[o], trees[o + 2], 0.55 * trees[o + 3] + 0.55, trees[o + 1] + 16 * trees[o + 3])
    if (rocks) for (let o = 0; o + 7 < rocks.length; o += 8) if (rocks[o + 3] > 0.9) put(rocks[o], rocks[o + 2], 0.8 * rocks[o + 3] + 0.5, rocks[o + 1] + 0.95 * rocks[o + 3])
    // anything else that stands on the ground, already as circles (the canoe: x, z, r, top)
    if (extra) for (let o = 0; o + 3 < extra.length; o += 4) put(extra[o], extra[o + 1], extra[o + 2], extra[o + 3])
    this.obstacles = grid.size ? grid : null
  }

  /** slide a point out of any trunk or boulder it stands in (horizontally, so it goes round) */
  private pushAside(p: THREE.Vector3): void {
    const g = this.obstacles
    if (!g) return
    for (let pass = 0; pass < 4; pass++) {
      const c = g.get(Math.floor(p.x / CELL) * 4096 + Math.floor(p.z / CELL))
      if (!c) return
      let moved = false
      for (let n = 0; n < c.length; n += 4) {
        if (p.y > c[n + 3]) continue
        const dx = p.x - c[n], dz = p.z - c[n + 1], r = c[n + 2]
        const d2 = dx * dx + dz * dz
        if (d2 >= r * r) continue
        const d = Math.sqrt(d2)
        const ux = d > 1e-4 ? dx / d : 1, uz = d > 1e-4 ? dz / d : 0
        p.x = c[n] + ux * r; p.z = c[n + 1] + uz * r
        moved = true
      }
      if (!moved) return
    }
  }

  /** is (x, z) inside a trunk or boulder at height y (a little inside counts as out) */
  private inObstacle(x: number, y: number, z: number): boolean {
    const c = this.obstacles?.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL))
    if (c) for (let n = 0; n < c.length; n += 4) {
      if (y > c[n + 3]) continue
      const r = c[n + 2] - 0.02
      if ((x - c[n]) ** 2 + (z - c[n + 1]) ** 2 < r * r) return true
    }
    return false
  }

  // ── public: the agent / rail surface ─────────────────────────────────────

  setMode(m: CameraMode, persist = true): void {
    if (!CAMERA_MODES.includes(m)) throw new Error(`unknown camera mode "${m}" — valid: ${CAMERA_MODES.join(', ')}`)
    // fly and walk are a visit, not a preference: a reload comes back in Free
    if (persist) try { localStorage.setItem(MODE_KEY, isNavMode(m) ? 'free' : m) } catch { /* private mode */ }
    if (m === this.mode) return
    if (isNavMode(m)) { this.enterNav(m); return }
    if (isNavMode(this.mode)) {
      this.leaveNav()
      if (m === 'free') { this.emit(); return }
    }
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

  /** where a view puts the eye and what it looks at, for this world (the view markers anchor on it) */
  viewPose(id: ViewId): { eye: THREE.Vector3; target: THREE.Vector3 } {
    const v = resolveView(id, this.landmarks())
    return { eye: v.eye.clone(), target: v.target.clone() }
  }

  /** fly to an authored view: an eased arc over whatever stands between, never a cut */
  goToView(id: ViewId, opts: { instant?: boolean; fromTour?: boolean; glide?: boolean } = {}): void {
    const v = resolveView(id, this.landmarks())
    this.flyTo(v.eye, v.target, opts)
    this.view = id
    this.shot = { kind: 'view', id, eye: v.eye.clone(), target: v.target.clone() }
    this.emit()
  }

  /**
   * fly to any pose (a saved view, a shared link): the same eased arc as the views. `saved` names the
   * saved view it is, so the rail can light it.
   */
  flyToPose(eye: THREE.Vector3, target: THREE.Vector3, opts: { instant?: boolean; saved?: string | null; glide?: boolean } = {}): void {
    this.flyTo(eye.clone(), target.clone(), opts)
    this.view = null
    this.saved = opts.saved ?? null
    this.shot = { kind: this.saved ? 'saved' : 'pose', id: this.saved, eye: eye.clone(), target: target.clone() }
    this.emit()
  }

  private flyTo(eye: THREE.Vector3, target: THREE.Vector3, opts: { instant?: boolean; fromTour?: boolean; glide?: boolean }): void {
    if (!opts.fromTour) this.stopTour()
    if (this.mode === 'director') { this.mode = 'free'; this.blend = null; try { localStorage.setItem(MODE_KEY, 'free') } catch { /* */ } }
    if (isNavMode(this.mode)) this.leaveNav()
    this.zeroFling()
    this.saved = null
    this.handFlown = false
    const e0 = this.camera.position.clone().sub(this.breathE), l0 = this.lookPt.clone().sub(this.breathL)
    const d = e0.distanceTo(eye) + 0.35 * l0.distanceTo(target)
    const reason = opts.instant ? 'instant' : this.reduced.matches ? 'reduced motion' : !this.placed || d < 0.05 ? 'still' : this.moves === 'cut' && !opts.glide ? 'cut' : null
    if (!reason) {
      const plan = this.planRoute(e0, l0, eye, target)
      const a = l0.clone().sub(e0).normalize(), b = target.clone().sub(eye).normalize()
      if (plan.collisions === 0) {
        const dur = clamp(1.2 + plan.length / 1100 + a.angleTo(b) * 0.35, 1.3, 5) / this.speed
        this.travel = { t0: this.clock, dur, curve: plan.curve, e1: eye, l0, l1: target }
        this.route = { path: plan.curve.getPoints(48).map((p) => p.toArray().map((n) => Math.round(n * 10) / 10)), length: Math.round(plan.length), collisions: 0, cut: false, reason: null, duration: Math.round(dur * 100) / 100 }
        this.settleSprings()
        return
      }
      // an obstructed route is an explicit cut, never a camera through a hill or the trees
      this.route = { path: [], length: Math.round(plan.length), collisions: plan.collisions, cut: true, reason: 'obstructed', duration: 0 }
      this.onSay?.('Obstructed route — cut')
    } else this.route = { path: [], length: 0, collisions: 0, cut: true, reason, duration: 0 }
    this.travel = null
    this.adopt(eye, target)
    this.shown = { ...this.goal }
    this.refDist = this.goal.dist
    this.settleSprings()
    if (this.touring) this.tourAt = this.clock + DWELL
  }

  /**
   * Axe & Kiln's planner, at landscape scale: a cubic Bézier that leaves backward along the old line of
   * sight and arrives forward along the new one, tried with lifts, handle lengths and a swing to either
   * side; each is sampled against the land (a clearance that grows away from the ends), the canopy (once
   * clear of the ends) and the trunks. The shortest clean one wins; if none is clean, the caller cuts.
   */
  private planRoute(e0: THREE.Vector3, l0: THREE.Vector3, e1: THREE.Vector3, l1: THREE.Vector3): { curve: THREE.CubicBezierCurve3; length: number; collisions: number } {
    const up = new THREE.Vector3(0, 1, 0)
    const chord = e1.clone().sub(e0)
    const d = chord.length()
    const back = e0.clone().sub(l0).normalize()
    const arrive = l1.clone().sub(e1).normalize()
    const side = chord.clone().cross(up)
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0)
    side.normalize()
    const handle = clamp(d * 0.3, 2, 900), swing = Math.min(900, d * 0.26)
    // the straight line's worst shortfall under the land (+ 60 m), met where the arc is low
    let need = 0
    for (let i = 1; i < 24; i++) {
      const u = i / 24
      const x = e0.x + chord.x * u, z = e0.z + chord.z * u, y = e0.y + chord.y * u
      const short = Math.max(this.heightAt(x, z), 0) + 60 - y
      if (short > 0) need = Math.max(need, short / 0.75)
    }
    let best: { curve: THREE.CubicBezierCurve3; length: number; collisions: number; score: number } | null = null
    const consider = (lift: number, s: number, lat: number): void => {
      lift = Math.min(lift, 2400)
      const c0 = e0.clone().addScaledVector(back, handle * s).addScaledVector(side, lat * swing)
      const c1 = e1.clone().addScaledVector(arrive, -handle * s).addScaledVector(side, lat * swing)
      c0.y += lift; c1.y += lift
      const curve = new THREE.CubicBezierCurve3(e0.clone(), c0, c1, e1.clone())
      curve.arcLengthDivisions = 64
      const length = curve.getLength()
      const base = length + lift * 0.25 + Math.abs(lat) * swing * 0.1
      if (best && best.collisions === 0 && base >= best.score) return
      const collisions = this.routeHits(curve, e0, e1)
      const score = collisions * 1e6 + base
      if (!best || score < best.score) best = { curve, length, collisions, score }
    }
    for (const lift of [0, d * 0.15, d * 0.3, d * 0.5, need]) for (const s of [0.5, 1, 1.6]) for (const lat of [0, -1, 1]) consider(lift, s, lat)
    if (best!.collisions) for (const lift of [d * 0.8, d * 1.2, d * 1.8, need * 1.5 + 120]) for (const lat of [-1.6, 0, 1.6]) consider(lift, 1, lat)
    const b = best!
    return { curve: b.curve, length: b.length, collisions: b.collisions }
  }

  /** samples of a route that are under the land (plus clearance), in the canopy, in a trunk or off the world */
  private routeHits(curve: THREE.CubicBezierCurve3, e0: THREE.Vector3, e1: THREE.Vector3): number {
    let n = 0
    const p = new THREE.Vector3()
    for (let i = 1; i < 48; i++) {
      curve.getPoint(i / 48, p)
      if (Math.abs(p.x) > HALF + 400 || Math.abs(p.z) > HALF + 400 || p.y > CEIL + 400) { n++; continue }
      const endD = Math.min(p.distanceTo(e0), p.distanceTo(e1))
      const canopy = this.canopyAt ? this.canopyAt(p.x, p.z) * canopyW(endD) : 0
      if (p.y < Math.max(this.heightAt(p.x, p.z), 0) + Math.min(40, endD * 0.25) + canopy) { n++; continue }
      if (endD > 3 && this.inObstacle(p.x, p.y, p.z)) n++
    }
    return n
  }

  /** a glide lands: the orbit adopts the shot, springs settle, the tour holds */
  private arrive(tr: Travel): void {
    this.travel = null
    this.adopt(tr.e1, tr.l1)
    this.shown = { ...this.goal }
    this.refDist = this.goal.dist
    this.settleSprings()
    if (this.touring) this.tourAt = this.clock + DWELL
    this.emit()
  }

  /** where the camera is now: eye and pivot (what a saved view stores) */
  currentPose(): { eye: THREE.Vector3; target: THREE.Vector3 } {
    if (isNavMode(this.mode)) {
      // the walker's own eye, without the stride's bob
      const n = this.nav, c = Math.cos(n.pitch), e = n.p.clone()
      return { eye: e, target: new THREE.Vector3(e.x - Math.sin(n.yaw) * c * 10, e.y + Math.sin(n.pitch) * 10, e.z - Math.cos(n.yaw) * c * 10) }
    }
    return { eye: this.camera.position.clone().sub(this.breathE), target: this.lookPt.clone().sub(this.breathL) }
  }

  /** the first-person pose (eye, yaw, pitch), or null outside Walk and Fly */
  navPose(): { eye: THREE.Vector3; yaw: number; pitch: number } | null {
    return isNavMode(this.mode) ? { eye: this.nav.p.clone(), yaw: this.nav.yaw, pitch: this.nav.pitch } : null
  }

  /** the free orbit the hand is steering toward (pivot, yaw, pitch, distance) */
  orbit(): OrbitPose { return { ...this.goal } }

  /** the eye and pivot an orbit puts the camera at */
  orbitPose(o: OrbitPose): { eye: THREE.Vector3; target: THREE.Vector3 } {
    return { eye: this.eyeOf(o), target: new THREE.Vector3(o.tx, o.ty, o.tz) }
  }

  /**
   * what is under the picture at client (x, y): the land, the water (y = 0) or the forest canopy.
   * A march along the ray with steps that grow with distance, then a bisection; null for the sky,
   * or past the edge of the world.
   */
  pick(clientX: number, clientY: number): THREE.Vector3 | null {
    const r = this.dom.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return null
    const ndc = new THREE.Vector3(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1, 0.5)
    const cam = this.camera
    cam.updateMatrixWorld()
    const o = cam.position.clone()
    const dir = ndc.unproject(cam).sub(o).normalize()
    const surf = (x: number, z: number): number => Math.max(this.heightAt(x, z), 0) + (this.canopyAt ? this.canopyAt(x, z) : 0)
    const below = (t: number): boolean => { const x = o.x + dir.x * t, z = o.z + dir.z * t; return o.y + dir.y * t <= surf(x, z) }
    let prev = 0, t = 0.5
    while (t < 9000) {
      const x = o.x + dir.x * t, z = o.z + dir.z * t, y = o.y + dir.y * t
      if (Math.abs(x) > HALF || Math.abs(z) > HALF) return null
      if (y > CEIL + 600 && dir.y >= 0) return null
      if (below(t)) {
        let lo = prev, hi = t
        for (let i = 0; i < 20; i++) { const m = (lo + hi) / 2; if (below(m)) hi = m; else lo = m }
        const p = o.clone().addScaledVector(dir, hi)
        p.y = Math.max(p.y, surf(p.x, p.z) - 0.05)
        return p
      }
      prev = t
      t += Math.max(1.5, t * 0.012)
    }
    return null
  }

  /**
   * a composed view of point P: the current orbit distance (clamped to taste), approached from where
   * the camera already is, a gentle downward look, P on the lower third. The first pose that stands
   * inside the world, clear of the land and canopy and with a clear line to P wins.
   */
  composeAt(P: THREE.Vector3): { eye: THREE.Vector3; target: THREE.Vector3 } {
    const cur = this.camera.position
    const d = clamp(Math.min(this.shown.dist, cur.distanceTo(P)), 45, 1400)
    const yaw0 = Math.atan2(cur.x - P.x, cur.z - P.z)
    const p0 = clamp(this.shown.pitch, 0.12, 0.6)
    const lift = 0.33 * d * Math.tan(THREE.MathUtils.degToRad(this.targetFov()) / 2)
    const yaws = [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.2, -1.2, 1.7, -1.7, 2.4, -2.4, Math.PI]
    const pitches = [p0, p0 + 0.12, p0 + 0.26, p0 + 0.42, 0.95]
    const e = new THREE.Vector3()
    for (const dp of pitches) {
      for (const dy of yaws) {
        const yaw = yaw0 + dy, pitch = Math.min(dp, 1.2), c = Math.cos(pitch)
        e.set(P.x + d * c * Math.sin(yaw), P.y + d * Math.sin(pitch), P.z + d * c * Math.cos(yaw))
        if (Math.abs(e.x) > HALF - 20 || Math.abs(e.z) > HALF - 20 || e.y > CEIL) continue
        if (e.y < this.softFloor(e.x, e.z, d, true) + 2) continue
        if (!this.sees(e, P)) continue
        return { eye: e.clone(), target: P.clone().add(new THREE.Vector3(0, lift * c, 0)) }
      }
    }
    // nothing clean: straight over it, looking down
    const c = Math.cos(1.2)
    e.set(P.x + d * c * Math.sin(yaw0), P.y + d * Math.sin(1.2), P.z + d * c * Math.cos(yaw0))
    return { eye: e, target: P.clone() }
  }

  /** a clear line from eye to (just short of) P over the land and the canopy */
  private sees(eye: THREE.Vector3, P: THREE.Vector3): boolean {
    const N = 32
    for (let i = 1; i < N; i++) {
      const u = (i / N) * 0.95
      const x = eye.x + (P.x - eye.x) * u, y = eye.y + (P.y - eye.y) * u, z = eye.z + (P.z - eye.z) * u
      if (y < Math.max(this.heightAt(x, z), 0) + (this.canopyAt ? this.canopyAt(x, z) : 0) + 0.5) return false
    }
    return true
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
    if (isNavMode(this.mode)) { this.nav.fov = clamp(this.nav.fov * Math.exp(-step * 0.6), 22, 70); return }
    if (this.mode !== 'free') return
    this.handTook()
    this.zoomGoal(Math.exp(-step))
  }

  /**
   * move the eye forward (positive) or back along the line of sight, in metres: a long orbit is spent
   * first (the eye walks toward the pivot), then pivot and eye travel together, slower near the ground
   */
  dollyBy(m: number): void {
    if (isNavMode(this.mode)) { this.navStep(m, 0, 0); return }
    if (this.mode !== 'free') return
    this.handTook()
    const f = this.camera.getWorldDirection(new THREE.Vector3())
    const g = this.goal
    let walk = m
    if (m > 0 && g.dist > DOLLY_D) {
      const spent = Math.min(m, g.dist - DOLLY_D)
      g.dist -= spent
      walk = (m - spent) * this.groundK()
    } else if (m > 0) walk = m * this.groundK()
    g.tx += f.x * walk; g.ty += f.y * walk; g.tz += f.z * walk
    this.legalise(g)
  }

  /**
   * scale the orbit distance by f; zooming in past a close-up dollies the pivot forward instead, so a
   * held zoom walks into the scene (slower near the ground)
   */
  private zoomGoal(f: number): void {
    const g = this.goal
    const nd = g.dist * f
    if (f < 1 && nd < DOLLY_D) {
      const kept = Math.max(nd, Math.min(g.dist, DOLLY_D))
      const over = (g.dist > DOLLY_D ? DOLLY_D / nd : 1 / f) - 1
      g.dist = clamp(kept, MIN_D, MAX_D)
      const fwd = this.camera.getWorldDirection(new THREE.Vector3())
      const m = DOLLY_D * over * 2.5 * this.groundK()
      g.tx += fwd.x * m; g.ty += fwd.y * m; g.tz += fwd.z * m
    } else g.dist = clamp(nd, MIN_D, MAX_D)
    this.legalise(g)
  }

  /** near the ground the hand moves slower, so walking among the trees stays controllable */
  private groundK(): number {
    const p = this.camera.position
    return clamp((p.y - Math.max(this.heightAt(p.x, p.z), 0)) / 30, 0.15, 1)
  }

  /**
   * slide the camera in the picture plane by (x, y) picture heights — right and up are positive —
   * so a pan moves up and down as well as sideways
   */
  panBy(x: number, y: number): void {
    if (isNavMode(this.mode)) { this.navStep(0, x * 20, y * 20); return }
    if (this.mode !== 'free') return
    this.handTook()
    this.slide(x, y)
    this.legalise(this.goal)
  }

  /** move straight up (positive) or down, in metres; the pivot stays clear of land and canopy */
  liftBy(m: number): void {
    if (isNavMode(this.mode)) { this.navStep(0, 0, m); return }
    if (this.mode !== 'free') return
    this.handTook()
    this.goal.ty += m * (m < 0 ? this.groundK() : 1)
    this.legalise(this.goal)
  }

  /** zoom relative to how the current (or last) view was framed: 100 at the view, more when closer */
  zoomPercent(): number {
    if (isNavMode(this.mode)) return Math.round((100 * 42) / this.nav.fov)
    return Math.round((100 * this.refDist) / Math.max(this.shown.dist, MIN_D))
  }

  /**
   * Space, Look Dev's way: hold it and a drag pans; let go quickly without panning and it was a tap.
   * Returns true on a tap release (the caller plays / pauses time).
   */
  holdSpace(down: boolean, from: 'key' | 'pad' = 'key'): boolean {
    if (down) {
      if (!this.space) this.space = { at: performance.now(), panned: false, launched: false, walk: this.mode === 'walk', pad: from === 'pad' }
      this.emit()
      return false
    }
    const s = this.space
    this.space = null
    this.emit()
    // walking, a hold that did not reach lift-off is a cancelled launch: nothing at all (not a pause)
    if (!s || s.panned || s.launched || s.pad) return false
    return performance.now() - s.at < (s.walk ? WALK_TAP_MS : SPACE_TAP_MS)
  }

  /** a walk ⇄ fly gesture the visitor made (X, a held Space, the pad): its hint waits once it is learned */
  noteGesture(g: 'land' | 'launch'): void {
    this.hintCounts[g]++
    try { localStorage.setItem(HINTS_KEY, JSON.stringify(this.hintCounts)) } catch { /* private mode */ }
  }

  /** forget the learned gestures (the hints come back as on a first visit) */
  resetHints(): void {
    this.hintCounts = { land: 0, launch: 0 }
    try { localStorage.removeItem(HINTS_KEY) } catch { /* private mode */ }
  }

  /** the hints as shown: opacity (eased), whether each is up, the hold's progress and the learned counts */
  hints(): {
    land: { visible: boolean; opacity: number; clearance: number | null; height: number | null }
    launch: { visible: boolean; opacity: number; holding: boolean; progress: number }
    counts: { land: number; launch: number }
  } {
    const k = (n: number): number => Math.round(n * 1000) / 1000
    const s = this.space
    return {
      land: { visible: this.hint.land > 0.5, opacity: k(this.hint.land), clearance: Number.isFinite(this.hint.clearance) ? Math.round(this.hint.clearance * 10) / 10 : null, height: Number.isFinite(this.hint.agl) ? Math.round(this.hint.agl * 10) / 10 : null },
      launch: { visible: this.hint.launch > 0.5, opacity: k(this.hint.launch), holding: !!s?.walk && !s.launched, progress: k(this.launchProgress()) },
      counts: { ...this.hintCounts },
    }
  }

  /** how far a held Space (or the pad's launch button) is toward lift-off, 0 … 1; 0 when nothing is held */
  launchProgress(): number {
    const s = this.space
    if (!s || !s.walk || s.launched || this.mode !== 'walk') return 0
    return clamp((performance.now() - s.at) / LAUNCH_MS, 0, 1)
  }

  /** whether a plain drag would pan right now (the Pan tool or a held Space) */
  get panArmed(): boolean { return this.mode === 'free' && (this.tool === 'pan' || this.space !== null) }

  /** a hand is on the camera (dragging, pinching, holding Space or a key): chrome stays awake */
  get handActive(): boolean {
    const h = this.held
    return !!this.drag?.live || !!this.pinch || this.space !== null || !!(h.yaw || h.pitch || h.panX || h.panY || h.lift || h.fwd || h.side)
  }

  /** glide home: the opening shot in Free; the authored drift's own framing in Director */
  resetView(): void {
    if (this.mode === 'director') { this.look.gy = 0; this.look.gp = 0; return }
    this.goToView(HOME_VIEW)
  }

  get travelling(): boolean { return this.travel !== null || this.blend !== null || this.navBlend !== null }
  get navigationFrame(): number { return this.navigationTick }

  /** Reading the field map holds the journey's clock, not the world's clock. */
  holdNavigation(on: boolean): void {
    this.navigationHeld = on
    if (!on) return
    const pointers = [...this.pointers.keys()]
    this.pointers.clear()
    this.drag = null
    this.pinch = null
    this.space = null
    clearTimeout(this.pressTimer)
    this.onPress?.(null)
    this.zeroFling()
    this.nav.v.set(0, 0, 0)
    for (const key of Object.keys(this.held) as (keyof HeldKeys)[]) this.held[key] = 0
    for (const id of pointers) if (this.dom.hasPointerCapture(id)) this.dom.releasePointerCapture(id)
    this.hand()
  }

  cancelGlide(): void { if (this.mode === 'free' && this.travel) this.handTook() }

  state(): {
    mode: CameraMode; view: ViewId | null; saved: string | null; touring: boolean; travelling: boolean; tool: HandTool; zoom: number
    eye: number[]; target: number[]; ground: number; pivotGround: number; pushIn: number; lift: number
    avoid: AvoidMode; canopy: number; underCanopy: boolean; handFlown: boolean
    moves: CameraMoves; speed: number; lens: number | null; fov: number; nativeFov: number; offShot: boolean
    shot: null | { kind: Shot['kind']; id: string | null }; breath: { on: boolean; weight: number }; focusArmed: boolean; pictureShift: number
    nav: null | { speed: number; agl: number; slope: number; yaw: number; pitch: number; fov: number; transitioning: boolean; following: string | null; walkingTo: number[] | null }
  } {
    const r = (v: THREE.Vector3): number[] => v.toArray().map((n) => Math.round(n * 10) / 10)
    const p = this.camera.position.clone().sub(this.breathE), t = this.lookPt.clone().sub(this.breathL), k = (n: number): number => Math.round(n * 10) / 10
    return {
      mode: this.mode, view: this.view, saved: this.saved, touring: this.touring, travelling: this.travelling, tool: this.tool, zoom: this.zoomPercent(),
      eye: r(p), target: r(t),
      /** metres above the land (or the water) under the eye and under the pivot */
      ground: k(p.y - Math.max(this.heightAt(p.x, p.z), 0)), pivotGround: k(t.y - Math.max(this.heightAt(t.x, t.z), 0)),
      pushIn: k(this.push.x), lift: k(this.lift.x),
      avoid: this.avoid, canopy: k(this.canopyAt ? this.canopyAt(p.x, p.z) : 0),
      /** the eye is below the canopy top where it stands (in the forest) */
      underCanopy: !!this.canopyAt && this.canopyAt(p.x, p.z) > 2 && p.y < Math.max(this.heightAt(p.x, p.z), 0) + this.canopyAt(p.x, p.z) - 1,
      handFlown: this.handFlown,
      moves: this.moves, speed: this.speed, lens: this.lensMm, fov: Math.round(this.lens * 100) / 100, nativeFov: this.fov, offShot: this.offShot,
      shot: this.shot && { kind: this.shot.kind, id: this.shot.id },
      breath: { on: this.breathOn, weight: Math.round(this.breathW * 1000) / 1000 }, focusArmed: this.focusArmed, pictureShift: Math.round(this.shift * 1000) / 1000,
      nav: isNavMode(this.mode) ? {
        speed: k(this.nav.speed), agl: k(p.y - (this.mode === 'walk' ? this.heightAt(p.x, p.z) : Math.max(this.heightAt(p.x, p.z), 0))), slope: Math.round(this.nav.slope * 100) / 100,
        yaw: Math.round(this.nav.yaw * 1000) / 1000, pitch: Math.round(this.nav.pitch * 1000) / 1000, fov: k(this.nav.fov),
        transitioning: this.navBlend !== null,
        following: this.auto?.kind === 'trail' ? this.auto.trail.name : null,
        walkingTo: this.auto?.kind === 'to' ? [k(this.auto.x), k(this.auto.z)] : null,
      } : null,
    }
  }

  /** absolute film time, so verify scripts and posters can pin a director frame */
  setFilmTime(t: number): void { this.filmT = t }
  get filmTime(): number { return this.filmT }

  // ── the frame ────────────────────────────────────────────────────────────

  update(dtS: number, aspect: number): void {
    const cam = this.camera
    // the lens eases between Free's and the first-person zoom; otherwise it is exactly the set fov
    const nav = isNavMode(this.mode)
    const want = this.targetFov()
    if (want !== this.lensTo) {
      // a lens pick (or a Native fov change) eases over 450 ms in tan space — a constant-rate zoom
      if (!nav && this.placed && !this.reduced.matches && this.clock >= this.lensUntil) this.lensTw = { t0: this.clock, from: this.lens }
      this.lensTo = want
    }
    if (nav || this.clock < this.lensUntil) { this.lensTw = null; this.lens = damp(this.lens, nav ? this.nav.fov : want, this.reduced.matches ? 1 : 0.12, Math.min(dtS, 0.1)) }
    else if (this.lensTw) {
      const u = clamp((this.clock - this.lensTw.t0) / 0.45, 0, 1)
      this.lens = fromTanHalf(tanHalf(this.lensTw.from) + (tanHalf(want) - tanHalf(this.lensTw.from)) * ease5(u))
      if (u >= 1) this.lensTw = null
    } else this.lens = want
    const sk = this.reduced.matches ? 1 : 1 - Math.exp(-Math.min(dtS, 0.1) / 0.11)
    this.shift += (this.shiftTo - this.shift) * sk
    if (Math.abs(this.shiftTo - this.shift) < 1e-4) this.shift = this.shiftTo
    if (this.shift > 0) {
      cam.fov = this.lens
      cam.aspect = aspect
      // the full picture, viewed through a window slid right: the scene moves left by the shift
      const W = 1000 * aspect
      cam.setViewOffset(W, 1000, this.shift * W, 0, W, 1000)
    } else if (cam.fov !== this.lens || cam.aspect !== aspect || cam.view?.enabled) {
      cam.fov = this.lens
      cam.aspect = aspect
      if (cam.view?.enabled) cam.clearViewOffset()
      else cam.updateProjectionMatrix()
    }
    if (this.navigationHeld) return
    this.navigationTick++
    this.clock += dtS
    // the rule set eases between glide (auto) and hand (loose) rather than switching
    const d = Math.min(dtS, 0.1)
    spring(this.autoK, this.avoid === 'strict' || (this.avoid === 'soft' && !this.handFlown) ? 1 : 0, 6, d)
    spring(this.strictK, this.avoid === 'strict' ? 1 : 0, 6, d)
    // a Space held long enough while walking lifts off (the walk → fly spring); its release is no tap
    const sp = this.space
    if (sp?.walk && !sp.launched && !sp.panned && this.mode === 'walk' && performance.now() - sp.at >= LAUNCH_MS) {
      sp.launched = true
      this.noteGesture('launch')
      this.setMode('fly')
    }
    if (this.mode === 'director') this.directorFrame(dtS)
    else if (nav) this.navFrame(dtS)
    else this.freeFrame(dtS)
    this.hintFrame(d)
    this.placed = true
  }

  /**
   * Land: in Fly, from the clearance a little ahead (height over the land, plus 0.6 s of the climb or
   * descent rate) — it eases in from 45 m down to 22 m, so a low hover shows it too, and out again
   * when you climb away.
   * Hold Space: in Walk, once a landing has settled; it fades after a few seconds of walking and comes
   * back after an idle spell. A learned gesture's hint waits for a long idle.
   */
  private hintFrame(dt: number): void {
    const h = this.hint, n = this.nav, p = this.camera.position
    const moving = this.handActive || (isNavMode(this.mode) && n.speed > 0.3) || this.auto !== null
    h.idleFor = moving ? 0 : h.idleFor + dt
    let land = 0, launch = 0
    if (this.mode === 'fly' && dt > 0) {
      const agl = p.y - Math.max(this.heightAt(p.x, p.z), 0)
      const vy = Number.isFinite(h.lastY) ? (p.y - h.lastY) / dt : 0
      h.lastY = p.y
      // the rate on a short damp, so a bump in the land under the eye does not flicker the hint
      h.clearance = Number.isFinite(h.clearance) ? damp(h.clearance, agl + clamp(vy, -60, 60) * 0.6, 0.2, dt) : agl
      h.agl = agl
      const learned = this.hintCounts.land >= HINT_LEARNED && h.idleFor < 25
      land = this.navBlend || learned ? 0 : sst(45, 22, h.clearance)
    } else { h.clearance = Infinity; h.agl = Infinity; h.lastY = NaN }
    if (this.mode === 'walk' && !this.navBlend) {
      h.settledFor += dt
      if (n.speed > 0.3) h.walkedFor += dt
      const learned = this.hintCounts.launch >= HINT_LEARNED
      const fresh = (1 - sst(3, 5, h.walkedFor)) * sst(0.6, 1.1, h.settledFor)
      const idle = sst(learned ? 25 : 6, learned ? 27 : 7.5, h.idleFor)
      launch = Math.max(learned ? 0 : fresh, idle)
    } else { h.settledFor = 0; h.walkedFor = 0 }
    // a hold under way always shows its ring
    if (this.launchProgress() > 0 && performance.now() - this.space!.at > LAUNCH_SHOW_MS) launch = 1
    h.landT = land; h.launchT = launch
    const r = 1 - Math.exp(-dt / 0.18)
    h.land += (land - h.land) * r
    h.launch += (launch - h.launch) * r
    if (h.land < 1e-3) h.land = 0
    if (h.launch < 1e-3) h.launch = 0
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
      if (u >= 1) this.arrive(tr)
      else {
        // the eye travels the path by arc length; the look-at racks ahead and lands at 87 % (Axe & Kiln)
        const eye = tr.curve.getPointAt(ease5(clamp(u, 0, 1)))
        const look = new THREE.Vector3().lerpVectors(tr.l0, tr.l1, ease5(clamp(u / 0.87, 0, 1)))
        if (eye.distanceTo(look) < 1) look.copy(eye).add(tr.l1.clone().sub(tr.e1).normalize())
        this.breathe(eye, look, dt, false)
        this.place(eye, look)
        return
      }
    }
    this.heldFrame(dt)
    if (!this.drag?.live && !this.pinch) {
      const f = this.fling
      if (Math.abs(f.yaw) + Math.abs(f.pitch) + Math.abs(f.px) + Math.abs(f.py) + Math.abs(f.pz) > 1e-4) {
        this.goal.yaw += f.yaw * dt
        this.goal.pitch += f.pitch * dt
        this.goal.tx += f.px * dt
        this.goal.ty += f.py * dt
        this.goal.tz += f.pz * dt
        const decay = Math.exp(-4.2 * dt)
        f.yaw *= decay; f.pitch *= decay; f.px *= decay; f.py *= decay; f.pz *= decay
        this.legalise(this.goal)
      }
    }
    const r = this.drag?.live || this.pinch ? 0.3 : 0.2
    for (const k of ORBIT_KEYS) this.shown[k] = damp(this.shown[k], this.goal[k], r, dt)
    const s = this.shown
    const pivot = new THREE.Vector3(s.tx, s.ty, s.tz)
    const want = this.eyeOf(s)
    // collision, softly: push in when land or canopy stands between pivot and eye (fast in, slow out),
    // then lift the eye over the canopy and a cushion above the hard floor (same rule)
    const pushTo = s.dist - this.clearReach(pivot, want, s.dist)
    spring(this.push, pushTo, pushTo > this.push.x ? 22 : 3.2, dt)
    const pushed = Math.max(0, Math.min(this.push.x, s.dist - MIN_D))
    const eye = pushed > 1e-3 ? want.clone().sub(pivot).multiplyScalar((s.dist - pushed) / s.dist).add(pivot) : want
    const liftTo = Math.max(0, this.softFloor(eye.x, eye.z, s.dist) - eye.y)
    spring(this.lift, liftTo, liftTo > this.lift.x ? 16 : 2.6, dt)
    eye.y += Math.max(0, this.lift.x)
    this.breathe(eye, pivot, dt, this.view !== null || this.saved !== null)
    this.place(eye, pivot)
    if (this.touring && this.clock >= this.tourAt) { this.tourAt = Infinity; this.cycleView(1, true) }
  }

  /**
   * operator breath (Axe & Kiln's track.ts breath, at landscape scale): a resting shot carries two slow,
   * incommensurate sways — the eye drifts a hair, the aim a little more (≈ 0.1°) — so a held frame reads
   * as a camera somebody is holding. It eases in over about a second once the camera is at rest on a shot
   * and out the moment a hand, a glide or the tour takes it. Never under reduced motion, a frozen frame,
   * Walk / Fly or Director. The offsets are kept so poses, links and state() stay exact.
   */
  private breathe(eye: THREE.Vector3, look: THREE.Vector3, dt: number, onShot: boolean): void {
    const f = this.fling
    const rest = onShot && this.breathOn && !this.reduced.matches && !this.frozen && !this.travel && !this.touring &&
      !this.handActive && Math.abs(f.yaw) + Math.abs(f.pitch) + Math.abs(f.px) + Math.abs(f.py) + Math.abs(f.pz) < 1e-3
    this.breathW += ((rest ? 1 : 0) - this.breathW) * (1 - Math.exp(-dt / (rest ? 0.45 : 0.18)))
    if (this.reduced.matches || this.frozen) this.breathW = 0
    this.breathE.set(0, 0, 0)
    this.breathL.set(0, 0, 0)
    if (this.breathW < 1e-4) return
    const t = this.clock
    const fwd = look.clone().sub(eye)
    const dist = fwd.length() || 1
    fwd.divideScalar(dist)
    const right = new THREE.Vector3().crossVectors(fwd, UP)
    if (right.lengthSq() < 1e-6) right.set(1, 0, 0)
    right.normalize()
    const up = new THREE.Vector3().crossVectors(right, fwd)
    const a = 0.0006 * Math.min(dist, 1500) * this.breathW
    this.breathE.addScaledVector(right, a * (Math.sin(t * 0.61 + 0.4) + 0.5 * Math.sin(t * 1.37 + 2.1)))
      .addScaledVector(up, a * 0.8 * (Math.sin(t * 0.47 + 1.3) + 0.4 * Math.sin(t * 1.13 + 0.2)))
    this.breathL.copy(this.breathE)
      .addScaledVector(right, a * 2.2 * Math.sin(t * 0.53 + 2.7))
      .addScaledVector(up, a * 1.6 * Math.sin(t * 0.41 + 0.9))
    eye.add(this.breathE)
    look.add(this.breathL)
  }

  /** arrows orbit, Shift+arrows pan in the picture plane, Q/E and PageDown/PageUp move down/up */
  private heldFrame(dt: number): void {
    const h = this.held
    const any = !!(h.yaw || h.pitch || h.panX || h.panY || h.lift)
    if (any && !this.heldWas) { this.handTook(); this.zeroFling() }
    this.heldWas = any
    if (!any) return
    const g = this.goal
    g.yaw += h.yaw * 1.1 * dt
    g.pitch += h.pitch * 0.7 * dt
    if (h.panX || h.panY) this.slide(h.panX * 0.55 * dt, h.panY * 0.55 * dt)
    if (h.lift) g.ty += h.lift * Math.max(12, g.dist * 0.45) * (h.lift < 0 ? this.groundK() : 1) * dt
    this.legalise(g)
  }

  /** the allowed pivot→eye distance before land or (far enough out) canopy is in the way */
  private clearReach(pivot: THREE.Vector3, eye: THREE.Vector3, dist: number): number {
    const w = this.cw(dist)
    const land = 0.6 + 0.6 * this.autoK.x
    const N = 22
    let clearSeen = false, safe = 0
    for (let i = 0; i <= N; i++) {
      const u = i / N
      const x = pivot.x + (eye.x - pivot.x) * u, y = pivot.y + (eye.y - pivot.y) * u, z = pivot.z + (eye.z - pivot.z) * u
      const floor = Math.max(this.heightAt(x, z), 0) + land + (w > 0 && this.canopyAt ? w * this.canopyAt(x, z) : 0)
      if (y >= floor) { clearSeen = true; safe = u; continue }
      // a pivot that sits in the trees (a close-up) is not an obstruction until the ray has been clear
      if (clearSeen) return Math.max(MIN_D, (safe - 0.5 / N) * dist)
    }
    return dist
  }

  /** where the eye is held softly: a cushion over the hard floor, plus the canopy once orbiting out */
  private softFloor(x: number, z: number, dist: number, full = false): number {
    const w = full ? Math.max(canopyW(dist), this.strictK.x) : this.cw(dist)
    const a = full ? 1 : this.autoK.x
    return this.floorAt(x, z, full) + 0.3 + 1.2 * a + (w > 0 && this.canopyAt ? w * (this.canopyAt(x, z) + 2) : 0)
  }

  /** how much the canopy counts at orbit distance `dist` under the current (eased) rule set */
  private cw(dist: number): number {
    return Math.max(this.autoK.x * canopyW(dist), this.strictK.x)
  }

  /** the lowest a pivot may sit at x, z when the camera orbits `dist` out */
  private pivotFloor(x: number, z: number, dist: number): number {
    const w = this.cw(dist)
    return Math.max(this.heightAt(x, z), 0) + pivotClear(dist) + (w > 0 && this.canopyAt ? w * this.canopyAt(x, z) : 0)
  }

  private settleSprings(): void { this.push.x = this.push.v = 0; this.lift.x = this.lift.v = 0 }

  /** move the goal pivot in the picture plane by (x, y) picture heights */
  private slide(x: number, y: number): void {
    const g = this.goal
    const span = 2 * g.dist * Math.tan(THREE.MathUtils.degToRad(this.lens) / 2)
    const q = this.camera.quaternion
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q), up = new THREE.Vector3(0, 1, 0).applyQuaternion(q)
    g.tx += (right.x * x + up.x * y) * span
    g.ty += (right.y * x + up.y * y) * span
    g.tz += (right.z * x + up.z * y) * span
  }

  // ── fly / walk ───────────────────────────────────────────────────────────

  /** the trails a walker can follow (the world hands them over once it is built) */
  setTrails(trails: readonly RigTrail[] | null): void {
    this.trailPaths = (trails ?? []).filter((t) => t.points.length >= 6).map((t) => {
      const n = t.points.length / 3, cum = new Float32Array(n)
      for (let i = 1; i < n; i++) {
        const dx = t.points[i * 3] - t.points[i * 3 - 3], dz = t.points[i * 3 + 2] - t.points[i * 3 - 1]
        cum[i] = cum[i - 1] + Math.hypot(dx, dz)
      }
      return { name: t.name, to: t.to, points: t.points, length: cum[n - 1], cum }
    })
    if (this.auto?.kind === 'trail') { this.auto = null; this.emit() }
  }

  trailNames(): string[] { return this.trailPaths.map((t) => t.name) }

  /** the nearest trunk or boulder to (x, z) within 40 m, as the walker meets it: centre, radius, top */
  obstacleNear(x: number, z: number): { x: number; z: number; r: number; top: number } | null {
    const g = this.obstacles
    if (!g) return null
    let best: { x: number; z: number; r: number; top: number } | null = null, bd = 40
    const i0 = Math.floor(x / CELL), j0 = Math.floor(z / CELL)
    for (let i = i0 - 5; i <= i0 + 5; i++) for (let j = j0 - 5; j <= j0 + 5; j++) {
      const c = g.get(i * 4096 + j)
      if (c) for (let n = 0; n < c.length; n += 4) {
        const d = Math.hypot(c[n] - x, c[n + 1] - z)
        if (d < bd) { bd = d; best = { x: c[n], z: c[n + 1], r: c[n + 2], top: c[n + 3] } }
      }
    }
    return best
  }

  /** the trail being followed, if any */
  get following(): string | null { return this.auto?.kind === 'trail' ? this.auto.trail.name : null }

  walkProgress(): { name: string; distance: number; length: number } | null {
    const a = this.auto
    return a?.kind === 'trail' ? { name: a.trail.name, distance: clamp(a.s, 0, a.trail.length), length: a.trail.length } : null
  }

  /** A field-map route uses the same walking, collision and interruption rules as a baked trail. */
  followRoute(name: string, points: Float32Array): void {
    if (points.length < 6 || points.length % 3 || !points.every(Number.isFinite)) throw new Error('A walking route needs finite x, y, z points')
    for (let i = 0; i < points.length; i += 3) {
      if (Math.abs(points[i]) > HALF - 20 || Math.abs(points[i + 2]) > HALF - 20) throw new Error('Walking route leaves the valley')
    }
    const cum = new Float32Array(points.length / 3)
    for (let i = 1; i < cum.length; i++) cum[i] = cum[i - 1] + Math.hypot(points[i * 3] - points[i * 3 - 3], points[i * 3 + 2] - points[i * 3 - 1])
    const trail: TrailPath = { name, to: name, points: points.slice(), cum, length: cum[cum.length - 1] }
    const p = this.camera.position
    if (this.mode !== 'walk' || Math.hypot(points[0] - p.x, points[2] - p.z) > 4) {
      this.enterNav('walk', { at: { x: points[0], z: points[2] }, keepAuto: true })
    }
    this.auto = { kind: 'trail', trail, s: 0, dir: 1 }
    this.emit()
  }

  /**
   * walk to (x, z): from Free, Director or Fly the eye lands there; already walking, it walks there on
   * its own (running when it is far), and any movement key takes over
   */
  walkTo(x: number, z: number): void {
    if (!Number.isFinite(x) || !Number.isFinite(z)) throw new Error('walkTo(x, z) wants two numbers (metres)')
    if (Math.abs(x) > HALF - 20 || Math.abs(z) > HALF - 20) throw new Error(`(${x}, ${z}) is outside the valley — x and z run ${-(HALF - 20)}…${HALF - 20}`)
    if (this.mode !== 'walk') { this.enterNav('walk', { at: { x, z } }); return }
    this.auto = { kind: 'to', x, z }
    this.emit()
  }

  /**
   * walk a trail: land on its nearest point (or start from where you stand) and walk on along it toward
   * its destination. No name: the nearest trail. A number: that trail by index. Movement keys take over.
   */
  followTrail(which?: string | number | null): string {
    const ts = this.trailPaths
    if (!ts.length) throw new Error('no trails yet — the valley is still being built')
    const p = this.camera.position
    let tr: TrailPath | undefined
    if (typeof which === 'number') tr = ts[((Math.round(which) % ts.length) + ts.length) % ts.length]
    else if (which) {
      const q = which.toLowerCase()
      tr = ts.find((t) => t.name.toLowerCase() === q) ?? ts.find((t) => t.name.toLowerCase().includes(q) || t.to.toLowerCase().includes(q))
      if (!tr) throw new Error(`no trail "${which}" — trails: ${ts.map((t) => t.name).join(', ')}`)
    } else {
      let best = Infinity
      for (const t of ts) { const d = this.nearestOn(t, p.x, p.z).d; if (d < best) { best = d; tr = t } }
    }
    const t = tr!
    const { s } = this.nearestOn(t, p.x, p.z)
    // toward the destination, unless that is all but walked already
    const dir: 1 | -1 = t.length - s > 40 ? 1 : -1
    const at = this.trailAt(t, s)
    if (this.mode !== 'walk' || Math.hypot(at.x - p.x, at.z - p.z) > 12) this.enterNav('walk', { at: { x: at.x, z: at.z }, keepAuto: true })
    this.auto = { kind: 'trail', trail: t, s, dir }
    this.emit()
    return t.name
  }

  /** stop walking on its own */
  stopAuto(): void { if (this.auto) { this.auto = null; this.emit() } }

  /**
   * put a first-person eye at exactly this pose (a saved fly / walk view, a shared link): an eased path
   * there, or a cut under reduced motion / `instant`
   */
  navTo(m: NavMode, eye: THREE.Vector3, target: THREE.Vector3, opts: { instant?: boolean; saved?: string | null } = {}): void {
    const d = target.clone().sub(eye)
    const len = d.length() || 1
    this.enterNav(m, { pose: { eye: eye.clone(), yaw: Math.atan2(-d.x, -d.z), pitch: Math.asin(clamp(d.y / len, -1, 1)) }, instant: opts.instant })
    this.saved = opts.saved ?? null
    this.emit()
  }

  private enterNav(m: NavMode, o: { at?: { x: number; z: number }; pose?: { eye: THREE.Vector3; yaw: number; pitch: number }; instant?: boolean; keepAuto?: boolean } = {}): void {
    const n = this.nav
    const from = this.camera.position.clone()
    const a = this.camAngles()
    const was = this.mode
    this.stopTour()
    this.travel = null
    this.blend = null
    this.zeroFling()
    if (!o.keepAuto) this.auto = null
    this.view = null
    this.saved = null
    this.handFlown = true
    n.v.set(0, 0, 0)
    n.bob = 0
    if (was !== 'walk' && was !== 'fly') n.fov = this.fov
    let yaw = a.yaw, pitch = a.pitch
    if (o.pose) {
      n.p.copy(o.pose.eye)
      yaw = o.pose.yaw; pitch = o.pose.pitch
    } else if (m === 'walk') {
      // a landing: on the ground under the centre of the picture (near enough), level to the horizon
      const P = o.at ? new THREE.Vector3(o.at.x, 0, o.at.z) : this.landing()
      const [x, z] = this.walkableNear(P.x, P.z)
      n.p.set(x, this.groundEye(x, z), z)
      this.pushAside(n.p)
      n.p.y = this.groundEye(n.p.x, n.p.z)
      pitch = -0.04
    } else if (was === 'walk') {
      // a lift-off: up and back over where you stood, looking down a little
      const f = this.fwdH(a.yaw)
      n.p.set(from.x - f.x * 60, 0, from.z - f.z * 60)
      n.p.y = Math.max(from.y + 40, Math.max(this.heightAt(n.p.x, n.p.z), 0) + FLY_CLEAR + 30)
      pitch = -0.25
    } else {
      // Free or Director into Fly: from exactly where the eye is
      n.p.copy(from)
      pitch = clamp(a.pitch, -PITCH_NAV, PITCH_NAV)
    }
    n.yaw = n.gyaw = yaw
    n.pitch = n.gpitch = clamp(pitch, -PITCH_NAV, PITCH_NAV)
    n.y.x = n.p.y; n.y.v = 0
    const dist = from.distanceTo(n.p)
    const cut = o.instant || this.reduced.matches || !this.placed || dist + Math.abs(turn(a.yaw, yaw)) + Math.abs(a.pitch - pitch) < 0.05
    if (cut) this.navBlend = null
    else {
      const dur = m === 'walk' && was !== 'fly' && was !== 'walk' && !o.pose
        ? clamp(1.3 + dist / 700, 1.4, 3.4)
        : clamp(1.2 + dist / 900, 1.3, 3.2)
      this.navBlend = { t0: this.clock, dur, e0: from, yaw0: a.yaw, pitch0: a.pitch, arc: this.arcOver(from, n.p, 25) }
    }
    this.mode = m
    this.emit()
  }

  /** back to Free from a first-person mode: an orbit about a pivot ahead, with no jump */
  private leaveNav(): void {
    this.navBlend = null
    this.auto = null
    this.mode = 'free'
    this.lensUntil = this.clock + 1.2
    const eye = this.camera.position.clone()
    const fwd = this.camera.getWorldDirection(new THREE.Vector3())
    const pivot = this.pivotAhead()
    this.adopt(eye, pivot)
    this.shown = { ...this.goal }
    this.settleSprings()
    const e1 = this.eyeOf(this.goal), l1 = new THREE.Vector3(this.goal.tx, this.goal.ty, this.goal.tz)
    if (!this.reduced.matches && e1.distanceTo(eye) > 0.3) {
      const l0 = eye.clone().addScaledVector(fwd, eye.distanceTo(l1))
      const curve = new THREE.CubicBezierCurve3(eye.clone(), eye.clone().lerp(e1, 1 / 3), eye.clone().lerp(e1, 2 / 3), e1.clone())
      curve.arcLengthDivisions = 32
      this.travel = { t0: this.clock, dur: 0.9, curve, e1, l0, l1 }
    }
  }

  /** how high an eased path from a to b must bow to stay `clear` over the land between */
  private arcOver(a: THREE.Vector3, b: THREE.Vector3, clear: number): number {
    let need = 0
    for (let i = 1; i < 24; i++) {
      const u = i / 24, k = ease(u)
      const x = a.x + (b.x - a.x) * k, z = a.z + (b.z - a.z) * k, y = a.y + (b.y - a.y) * k
      // near the ends the path is where it has to be: only the middle must clear
      const want = Math.max(this.heightAt(x, z), 0) + clear * Math.sin(Math.PI * u)
      if (want > y) need = Math.max(need, (want - y) / Math.max(Math.sin(Math.PI * u), 0.3))
    }
    return Math.min(need, 1200)
  }

  /** the yaw and pitch the camera looks along now (yaw 0 = north, −z; pitch up is positive) */
  private camAngles(): { yaw: number; pitch: number } {
    const f = this.camera.getWorldDirection(new THREE.Vector3())
    return { yaw: Math.atan2(-f.x, -f.z), pitch: Math.asin(clamp(f.y, -1, 1)) }
  }

  private fwdH(yaw: number): THREE.Vector3 { return new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)) }

  /** where a landing comes down: the ground under the centre of the picture, or a little ahead */
  private landing(): THREE.Vector3 {
    const r = this.dom.getBoundingClientRect()
    const cam = this.camera.position
    const hit = r.width > 1 ? this.pick(r.left + r.width / 2, r.top + r.height / 2) : null
    if (hit && Math.hypot(hit.x - cam.x, hit.z - cam.z) <= 400) return hit
    const f = this.fwdH(this.camAngles().yaw)
    const agl = cam.y - Math.max(this.heightAt(cam.x, cam.z), 0)
    const ahead = clamp(agl * 0.5, 20, 160)
    return new THREE.Vector3(cam.x + f.x * ahead, 0, cam.z + f.z * ahead)
  }

  /** the nearest place to (x, z) a walker can stand: dry (or wading), not a cliff, inside the world */
  private walkableNear(x: number, z: number): [number, number] {
    const lim = HALF - 20
    const ok = (px: number, pz: number): boolean => Math.abs(px) < lim && Math.abs(pz) < lim && this.heightAt(px, pz) > WADE + 0.2 && this.slopeAt(px, pz) < 0.7
    x = clamp(x, -lim, lim); z = clamp(z, -lim, lim)
    if (ok(x, z)) return [x, z]
    for (let r = 4; r <= 800; r += r < 40 ? 4 : 12) for (let i = 0; i < 24; i++) {
      const t = (i / 24) * TAU, px = x + r * Math.cos(t), pz = z + r * Math.sin(t)
      if (ok(px, pz)) return [px, pz]
    }
    return [x, z]
  }

  private slopeAt(x: number, z: number): number {
    const h = this.heightAt
    return Math.hypot(h(x + 1, z) - h(x - 1, z), h(x, z + 1) - h(x, z - 1)) / 2
  }

  /**
   * the ground a walker's eye rides: the bed averaged over a 1.2 m ring (the heightfield is bilinear,
   * so its facets would otherwise kink the eye at every cell), plus eye height
   */
  private groundEye(x: number, z: number): number {
    const h = this.heightAt, r = 1.2, q = r * 0.7071
    const g = (2 * h(x, z) + h(x + r, z) + h(x - r, z) + h(x, z + r) + h(x, z - r) + h(x + q, z + q) + h(x - q, z - q) + h(x + q, z - q) + h(x - q, z + q)) / 10
    return g + EYE_H
  }

  private nearestOn(t: TrailPath, x: number, z: number): { s: number; d: number } {
    const P = t.points
    let best = Infinity, bi = 0
    for (let i = 0; i < P.length; i += 3) { const d = (P[i] - x) ** 2 + (P[i + 2] - z) ** 2; if (d < best) { best = d; bi = i / 3 } }
    return { s: t.cum[bi], d: Math.sqrt(best) }
  }

  /** the trail's centreline `s` metres along it (clamped to its ends) */
  private trailAt(t: TrailPath, s: number): { x: number; z: number } {
    const c = t.cum, P = t.points, n = c.length
    s = clamp(s, 0, t.length)
    let lo = 0, hi = n - 1
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m }
    const seg = c[hi] - c[lo], u = seg > 1e-6 ? (s - c[lo]) / seg : 0
    return { x: P[lo * 3] + (P[hi * 3] - P[lo * 3]) * u, z: P[lo * 3 + 2] + (P[hi * 3 + 2] - P[lo * 3 + 2]) * u }
  }

  /** a nudge from the agent or a button: forward / right / up metres, through the same rules as a step */
  private navStep(fwd: number, right: number, up: number): void {
    const n = this.nav
    this.handTookNav()
    if (this.mode === 'walk') {
      const f = this.fwdH(n.yaw), r = new THREE.Vector3(Math.cos(n.yaw), 0, -Math.sin(n.yaw))
      this.walkMove(f.x * fwd + r.x * right, f.z * fwd + r.z * right, false)
      return
    }
    const c = Math.cos(n.pitch)
    n.p.x += -Math.sin(n.yaw) * c * fwd + Math.cos(n.yaw) * right
    n.p.z += -Math.cos(n.yaw) * c * fwd - Math.sin(n.yaw) * right
    n.p.y += Math.sin(n.pitch) * fwd + up
  }

  private navWheel(dy: number): void {
    const n = this.nav
    if (this.mode === 'walk') { n.fov = clamp(n.fov * Math.exp(dy * 0.0015), 22, 70); return }
    // fly: a push along the line of sight, as strong as the height makes the flight fast
    const p = n.p, agl = Math.max(p.y - Math.max(this.heightAt(p.x, p.z), 0), 0)
    const k = (-dy / 100) * 0.6 * (25 + 0.6 * agl), c = Math.cos(n.pitch)
    n.v.x += -Math.sin(n.yaw) * c * k; n.v.z += -Math.cos(n.yaw) * c * k; n.v.y += Math.sin(n.pitch) * k
    this.handTookNav()
  }

  /** a hand on a first-person camera ends the saved / view highlight (the walk itself carries on) */
  private handTookNav(): void {
    if (this.view !== null || this.saved !== null) { this.view = null; this.saved = null; this.emit() }
  }

  /**
   * one walking step by (dx, dz) metres: water past wading depth and faces past a scramble turn it along
   * the edge, and trunks and boulders push it round
   */
  private walkMove(dx: number, dz: number, onTrail: boolean): void {
    const n = this.nav, lim = HALF - 20
    let nx = clamp(n.p.x + dx, -lim, lim), nz = clamp(n.p.z + dz, -lim, lim)
    if (!onTrail) {
      const h = this.heightAt, h0 = h(n.p.x, n.p.z)
      const deep = (x: number, z: number): boolean => { const b = h(x, z); return b < WADE && b < h0 - 1e-4 }
      // no step onto a face steeper than a scramble, up or down; from steep ground any less steep step is fine
      const slopeAt = (x: number, z: number): number => Math.hypot(h(x + 1, z) - h(x - 1, z), h(x, z + 1) - h(x, z - 1)) / 2
      const s0 = slopeAt(n.p.x, n.p.z)
      const steep = (x: number, z: number): boolean => { const sl = slopeAt(x, z); return sl > 1 && sl > s0 }
      const no = (x: number, z: number): boolean => deep(x, z) || steep(x, z)
      if (no(nx, nz)) {
        if (!no(nx, n.p.z)) { nz = n.p.z; n.v.z = 0 }
        else if (!no(n.p.x, nz)) { nx = n.p.x; n.v.x = 0 }
        else { nx = n.p.x; nz = n.p.z; n.v.x = n.v.z = 0 }
      }
    }
    // the body, not the eye, meets the obstacles: anything over knee height is stepped round
    const q = new THREE.Vector3(nx, this.heightAt(nx, nz) + 0.3, nz)
    this.pushAside(q)
    // wedged between two trunks: stay where you were rather than end up inside either
    if (this.inObstacle(q.x, q.y, q.z)) { n.v.x = n.v.z = 0; return }
    n.p.x = q.x; n.p.z = q.z
  }

  private navFrame(dtS: number): void {
    const n = this.nav, h = this.held, walk = this.mode === 'walk'
    const dt = Math.min(dtS, 0.1)
    // keys take over from an autopilot; a drag only looks around
    if (this.auto && (h.fwd || h.side || (!walk && h.lift))) { this.auto = null; this.emit() }
    if (h.fwd || h.side || h.yaw || h.lift) this.handTookNav()
    n.gyaw -= h.yaw * 1.5 * dt
    n.gpitch = clamp(n.gpitch - h.pitch * 0.9 * dt, -PITCH_NAV, PITCH_NAV)
    const f = this.fwdH(n.yaw), right = new THREE.Vector3(Math.cos(n.yaw), 0, -Math.sin(n.yaw))
    const want = new THREE.Vector3()
    if (walk) {
      let speed = h.boost ? RUN_V : WALK_V
      const a = this.auto
      let onTrail = false
      if (a?.kind === 'to') {
        const dx = a.x - n.p.x, dz = a.z - n.p.z, d = Math.hypot(dx, dz)
        if (d < 1.2) { this.auto = null; this.emit() } else {
          speed = (d > 60 ? RUN_V : WALK_V) * clamp(d / 4, 0.25, 1)
          want.set(dx / d, 0, dz / d).multiplyScalar(speed)
          n.gyaw += turn(n.gyaw, Math.atan2(-dx, -dz)) * (1 - Math.exp(-2.4 * dt))
        }
      } else if (a?.kind === 'trail') {
        onTrail = true
        const t = a.trail
        const P = this.trailAt(t, a.s)
        const lag = Math.hypot(P.x - n.p.x, P.z - n.p.z)
        // the carrot moves on at walking pace while the walker keeps up with it
        a.s += a.dir * WALK_V * dt * clamp(1.6 - lag / 4, 0, 1)
        const end = a.dir > 0 ? a.s >= t.length : a.s <= 0
        const C = this.trailAt(t, a.s + a.dir * 2.5), L = this.trailAt(t, a.s + a.dir * 8)
        const dx = C.x - n.p.x, dz = C.z - n.p.z, d = Math.hypot(dx, dz)
        if (end && d < 1.5) { this.auto = null; this.emit() } else if (d > 1e-3) {
          want.set(dx / d, 0, dz / d).multiplyScalar(WALK_V * clamp(d / 2, 0.3, 1.15))
          n.gyaw += turn(n.gyaw, Math.atan2(-(L.x - n.p.x), -(L.z - n.p.z))) * (1 - Math.exp(-1.6 * dt))
        }
      } else if (h.fwd || h.side) {
        want.copy(f).multiplyScalar(h.fwd).addScaledVector(right, h.side)
        want.setLength(speed)
      }
      // the grade: past ~0.6 the uphill part of a step fades out — you go along the contour, not up the cliff
      const gx = (this.heightAt(n.p.x + 1, n.p.z) - this.heightAt(n.p.x - 1, n.p.z)) / 2
      const gz = (this.heightAt(n.p.x, n.p.z + 1) - this.heightAt(n.p.x, n.p.z - 1)) / 2
      const sl = Math.hypot(gx, gz)
      n.slope = sl
      if (!onTrail && sl > 1e-3) {
        const up = (want.x * gx + want.z * gz) / sl
        if (up > 0) { const k = sst(0.55, 0.95, sl); want.x -= (k * up * gx) / sl; want.z -= (k * up * gz) / sl }
      }
      n.v.lerp(want, 1 - Math.exp(-10 * dt))
      if (!onTrail && sl > 0.6) {
        // and the same for momentum already carried uphill
        const up = (n.v.x * gx + n.v.z * gz) / sl
        if (up > 0) { const k = sst(0.55, 0.95, sl); n.v.x -= (k * up * gx) / sl; n.v.z -= (k * up * gz) / sl }
      }
      n.v.y = 0
      this.walkMove(n.v.x * dt, n.v.z * dt, onTrail)
      const hs = Math.hypot(n.v.x, n.v.z)
      n.speed = hs
      // the eye rides the smoothed ground on a stiff spring, never below 1.2 m over the bed
      spring(n.y, this.groundEye(n.p.x, n.p.z), 18, dt)
      n.y.x = Math.max(n.y.x, this.heightAt(n.p.x, n.p.z) + 1.2)
      n.p.y = n.y.x
      // the stride: one bob per step, a step longer the faster you go; still under reduced motion
      if (!this.reduced.matches && hs > 0.05) n.bob += (dt * hs * TAU) / (0.6 + 0.25 * hs)
      const aim = this.reduced.matches ? 0 : (0.025 + 0.006 * hs) * Math.min(1, hs / 1.5)
      n.bobA += (aim - n.bobA) * (1 - Math.exp(-6 * dt))
    } else {
      const c = Math.cos(n.pitch)
      const look = new THREE.Vector3(-Math.sin(n.yaw) * c, Math.sin(n.pitch), -Math.cos(n.yaw) * c)
      const g0 = Math.max(this.heightAt(n.p.x, n.p.z), 0)
      const agl = Math.max(n.p.y - g0, 0)
      const sp = (25 + 0.6 * agl) * (h.boost ? 3.5 : 1)
      want.copy(look).multiplyScalar(h.fwd).addScaledVector(right, h.side)
      want.y += h.lift
      if (want.lengthSq() > 1) want.normalize()
      want.multiplyScalar(sp)
      n.v.lerp(want, 1 - Math.exp(-2.5 * dt))
      // the land ahead counts too; the canopy only under strict obstacles
      const clearAt = (x: number, z: number) => Math.max(this.heightAt(x, z), 0) + (this.avoid === 'strict' && this.canopyAt ? this.canopyAt(x, z) : 0)
      const gAhead = Math.max(clearAt(n.p.x, n.p.z), clearAt(n.p.x + n.v.x * 0.6, n.p.z + n.v.z * 0.6))
      // a sink slows as the cushion nears, so it settles onto it instead of punching through
      const room = n.p.y - (gAhead + FLY_CLEAR)
      if (n.v.y < 0) n.v.y = Math.max(n.v.y, -Math.max(room, 0) * 2.5)
      n.p.addScaledVector(n.v, dt)
      n.p.x = clamp(n.p.x, -HALF, HALF); n.p.z = clamp(n.p.z, -HALF, HALF)
      if (n.p.y > CEIL) { n.p.y = CEIL; n.v.y = Math.min(n.v.y, 0) }
      // a soft cushion of clearance, a hard floor below it
      const g = Math.max(clearAt(n.p.x, n.p.z), gAhead)
      if (n.p.y < g + FLY_CLEAR) n.p.y += (g + FLY_CLEAR - n.p.y) * (1 - Math.exp(-3 * dt))
      const hard = Math.max(this.heightAt(n.p.x, n.p.z), 0) + 1.5
      if (n.p.y < hard) { n.p.y = hard; n.v.y = Math.max(n.v.y, 0) }
      this.pushAside(n.p)
      n.speed = n.v.length()
      n.slope = 0
      n.bobA += (0 - n.bobA) * (1 - Math.exp(-6 * dt))
      n.y.x = n.p.y; n.y.v = 0
    }
    // the look follows the hand on a short damp (no fling: a first-person view stops where you leave it)
    n.yaw = n.gyaw - turn(n.yaw, n.gyaw) * Math.pow(1 - 0.35, dt * 60)
    n.pitch = damp(n.pitch, n.gpitch, 0.35, dt)
    if (Math.abs(n.yaw) > 1e4) { n.yaw %= TAU; n.gyaw = n.yaw }
    const eye = n.p.clone()
    let yaw = n.yaw, pitch = n.pitch
    if (n.bobA > 1e-4) {
      eye.y += n.bobA * Math.sin(n.bob)
      eye.addScaledVector(right, n.bobA * 0.4 * Math.sin(n.bob * 0.5))
    }
    const b = this.navBlend
    if (b) {
      const u = b.dur > 0 ? (this.clock - b.t0) / b.dur : 1
      if (u >= 1) { this.navBlend = null; this.emit() } else {
        const k = ease(u)
        eye.lerpVectors(b.e0, eye, k)
        eye.y += b.arc * Math.sin(Math.PI * u)
        // the eye never dips under the land on the way
        eye.y = Math.max(eye.y, Math.max(this.heightAt(eye.x, eye.z), 0) + 1.5)
        yaw = b.yaw0 + turn(b.yaw0, yaw) * k
        pitch = b.pitch0 + (pitch - b.pitch0) * k
      }
    }
    this.placeNav(eye, yaw, pitch)
  }

  /** a first-person eye: exactly here, turned by yaw and pitch (no orbit floor — the modes keep their own) */
  private placeNav(eye: THREE.Vector3, yaw: number, pitch: number): void {
    const cam = this.camera
    cam.position.copy(eye)
    cam.rotation.order = 'YXZ'
    cam.rotation.set(pitch, yaw, 0)
    const c = Math.cos(pitch)
    this.lookPt.set(eye.x - Math.sin(yaw) * c * 10, eye.y + Math.sin(pitch) * 10, eye.z - Math.cos(yaw) * c * 10)
    cam.updateMatrixWorld()
  }

  /** put the camera at eye looking at target, lifted clear of the land and kept inside the world */
  private place(eye: THREE.Vector3, target: THREE.Vector3): void {
    const cam = this.camera
    cam.position.copy(eye)
    cam.position.x = clamp(cam.position.x, -HALF - 400, HALF + 400)
    cam.position.z = clamp(cam.position.z, -HALF - 400, HALF + 400)
    this.pushAside(cam.position)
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
    target = this.raisePivot(eye, target)
    const d = eye.clone().sub(target)
    const dist = Math.max(d.length(), MIN_D)
    let yaw = Math.atan2(d.x, d.z)
    const ref = this.shown.yaw
    yaw += TAU * Math.round((ref - yaw) / TAU)
    this.goal = { tx: target.x, ty: target.y, tz: target.z, yaw, pitch: Math.asin(clamp(d.y / dist, -1, 1)), dist }
    this.legalise(this.goal)
  }

  /**
   * a pivot under the land or in the trees is drawn back along the line of sight until it stands
   * clear — the framing does not change, only what a drag swings around
   */
  private raisePivot(eye: THREE.Vector3, target: THREE.Vector3): THREE.Vector3 {
    const dir = target.clone().sub(eye)
    const len = dir.length()
    if (len < 1e-3) return target
    dir.divideScalar(len)
    const at = (t: number): THREE.Vector3 => eye.clone().addScaledVector(dir, t)
    const ok = (t: number): boolean => { const p = at(t); return p.y >= this.pivotFloor(p.x, p.z, t) }
    if (ok(len)) return target
    let lo = Math.min(MIN_D, len), hi = len
    if (!ok(lo)) return target
    for (let i = 0; i < 16; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m }
    return at(lo)
  }

  /** the hard floor: land (a small cross, so a slope never cuts the near plane) or water, plus eye height */
  private floorAt(x: number, z: number, full = false): number {
    const h = this.heightAt
    const a = full ? 1 : this.autoK.x
    const r = 1 + 2 * a
    const g = Math.max(h(x, z), h(x + r, z), h(x - r, z), h(x, z + r), h(x, z - r))
    return Math.max(g + EYE_MARGIN + (MARGIN - EYE_MARGIN) * a, 0.9 + 0.3 * a)
  }

  private legal(o: Orbit, e = new THREE.Vector3()): boolean {
    this.eyeOf(o, e)
    return Math.abs(e.x) <= HALF && Math.abs(e.z) <= HALF && e.y <= CEIL && e.y >= this.floorAt(e.x, e.z)
  }

  /** pull a goal back inside the rules: shorter if it left the world, higher if it went underground */
  private legalise(o: Orbit): void {
    o.tx = clamp(o.tx, -HALF, HALF)
    o.tz = clamp(o.tz, -HALF, HALF)
    o.dist = clamp(o.dist, MIN_D, MAX_D)
    o.ty = clamp(Math.max(o.ty, this.pivotFloor(o.tx, o.tz, o.dist)), -40, CEIL)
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

  /**
   * a pivot ahead of the camera: short of where the line of sight would meet the land or the
   * canopy (with the clearance a pivot that far out keeps), at most 650 m out
   */
  private pivotAhead(): THREE.Vector3 {
    const p = this.camera.position, dir = this.camera.getWorldDirection(new THREE.Vector3())
    let t = 650
    for (let s = 20; s <= 650; s += 20) {
      const x = p.x + dir.x * s, y = p.y + dir.y * s, z = p.z + dir.z * s
      if (y <= this.pivotFloor(x, z, s)) { t = Math.max(30, s * 0.85); break }
    }
    return p.clone().addScaledVector(dir, t)
  }

  private landmarks(): Landmarks {
    this.pose(0)
    return { heightAt: this.heightAt, fire: this.fire(), canoe: this.canoe(), home: { eye: this.dEye.clone(), look: this.dLook.clone() } }
  }

  // ── the hand ─────────────────────────────────────────────────────────────

  /** a hand on the camera: an in-flight trip stops where it is, the tour ends, the view is let go */
  private handTook(): void {
    this.handFlown = true
    if (this.travel) {
      this.travel = null
      this.adopt(this.camera.position.clone().sub(this.breathE), this.lookPt.clone().sub(this.breathL))
      this.shown = { ...this.goal }
    }
    this.stopTour()
    // the opening frame never flew to its view, so it has no shot yet: the view it is named for is it
    if (!this.shot && this.view) {
      this.shot = { kind: 'view', id: this.view, eye: this.camera.position.clone().sub(this.breathE), target: this.lookPt.clone().sub(this.breathL), exact: true }
    }
    if (this.view !== null || this.saved !== null) { this.view = null; this.saved = null; this.emit() }
  }

  private stopTour(): void {
    if (!this.touring) return
    this.touring = false
    this.tourAt = Infinity
    this.emit()
  }

  private zeroFling(): void { this.fling = { yaw: 0, pitch: 0, px: 0, py: 0, pz: 0 } }

  private emit(): void { this.hand(); this.onChange?.() }

  /** the cursor says what a drag will do: grab (look), move (pan armed) or grabbing (in a drag) */
  private hand(): void {
    const v = this.drag?.live ? 'grabbing' : isNavMode(this.mode) ? 'look' : this.tool === 'save' ? 'save' : this.panArmed ? 'pan' : this.mode === 'free' ? 'look' : 'director'
    if (this.dom.dataset.hand !== v) this.dom.dataset.hand = v
  }

  private wire(): void {
    const el = this.dom, sig = { signal: this.ac.signal }
    const cancel = (): void => {
      this.pointers.clear()
      this.drag = null
      this.pinch = null
      clearTimeout(this.pressTimer)
      this.onPress?.(null)
      this.zeroFling()
      this.look.gy = this.look.gp = 0
      this.hand()
    }
    el.style.touchAction = 'none'
    window.addEventListener('blur', cancel, sig)
    document.addEventListener('visibilitychange', () => { if (document.hidden) cancel() }, sig)
    el.addEventListener('lostpointercapture', (e) => { if (this.pointers.has(e.pointerId)) cancel() }, sig)
    window.addEventListener('pointermove', (e) => {
      this.pointer.set((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1)
    }, sig)
    el.addEventListener('contextmenu', (e) => e.preventDefault(), sig)
    el.addEventListener('pointerdown', (e) => {
      if (this.navigationHeld) return
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      try { el.setPointerCapture(e.pointerId) } catch { /* synthetic */ }
      if (this.pointers.size === 2 && this.mode === 'free') {
        const [a, b] = [...this.pointers.values()]
        clearTimeout(this.pressTimer)
        this.onPress?.(null)
        this.zeroFling()
        this.drag = null
        this.handTook()
        this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }
        return
      }
      if (this.pointers.size > 1) return
      const pan = e.shiftKey || e.button === 1 || e.button === 2 || this.panArmed
      // a pick is a primary click (no drag) with Save armed, or with ⌥ held
      const pick = e.button === 0 && !e.shiftKey && !this.focusArmed && (this.tool === 'save' || e.altKey)
      const d: NonNullable<CameraRig['drag']> = (this.drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, pan, live: false, lastT: performance.now(), vy: 0, vp: 0, vx: 0, vyy: 0, vz: 0, pick })
      // touch and pen: Save armed takes a still long-press (a tap is too easy to make by accident)
      if (pick && e.pointerType !== 'mouse') {
        this.onPress?.({ x: e.clientX, y: e.clientY })
        clearTimeout(this.pressTimer)
        this.pressTimer = window.setTimeout(() => {
          if (this.drag !== d || d.live || this.pointers.size !== 1) return
          d.picked = true
          this.onPress?.(null)
          this.pickedAt = performance.now()
          this.onPick?.(d.x0, d.y0)
        }, PRESS_MS)
      }
      this.hand()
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
        clearTimeout(this.pressTimer)
        if (d.pick && !d.picked) this.onPress?.(null)
        this.zeroFling()
        if (this.mode === 'free') this.handTook()
        if (this.space && d.pan) this.space.panned = true
        this.hand()
      }
      this.dragBy(dx, dy, d)
    }, sig)
    const up = (e: PointerEvent): void => {
      if (e.type === 'pointercancel') { cancel(); return }
      this.pointers.delete(e.pointerId)
      if (this.pinch) {
        if (this.pointers.size < 2) {
          this.pinch = null
          const remaining = [...this.pointers.entries()][0]
          // Continue from the finger still on the glass, without turning its release into a pick.
          this.drag = remaining ? {
            id: remaining[0], x0: remaining[1].x, y0: remaining[1].y,
            pan: this.panArmed, live: true, lastT: performance.now(),
            vy: 0, vp: 0, vx: 0, vyy: 0, vz: 0, pick: false,
          } : null
          this.hand()
        } else {
          const [a, b] = [...this.pointers.values()]
          this.pinch = { d0: Math.hypot(a.x - b.x, a.y - b.y), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 }
        }
        return
      }
      const d = this.drag
      if (!d || d.id !== e.pointerId) return
      this.drag = null
      this.hand()
      clearTimeout(this.pressTimer)
      if (d.pick && e.pointerType !== 'mouse' && !d.picked) this.onPress?.(null)
      if (!d.live) {
        // the focus pick, while armed, owns the next plain click or tap (it never saves, never resets)
        if (this.focusArmed && e.type === 'pointerup' && !d.picked) {
          this.pickedAt = performance.now()
          this.focusArmed = false
          this.onFocusPick?.(e.clientX, e.clientY)
          this.emit()
          return
        }
        // a click that ends a drag never saves: only a release that never became a drag picks
        if (d.pick && !d.picked && e.pointerType === 'mouse' && e.type === 'pointerup') {
          this.pickedAt = performance.now()
          this.onPick?.(e.clientX, e.clientY)
        }
        return
      }
      if (this.mode === 'director') { this.look.gy = 0; this.look.gp = 0; return }
      if (isNavMode(this.mode)) return
      // a release while the hand is still moving carries on as a fling
      if (performance.now() - d.lastT < 90) {
        const m = 2 * this.goal.dist
        this.fling = { yaw: clamp(d.vy, -3, 3), pitch: clamp(d.vp, -1.2, 1.2), px: clamp(d.vx, -m, m), py: clamp(d.vyy, -m, m), pz: clamp(d.vz, -m, m) }
      }
    }
    el.addEventListener('pointerup', up, sig)
    el.addEventListener('pointercancel', up, sig)
    el.addEventListener('wheel', (e) => {
      if (isNavMode(this.mode)) { e.preventDefault(); this.navWheel(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY); return }
      if (this.mode !== 'free') return
      e.preventDefault()
      this.handTook()
      const k = e.ctrlKey ? 0.01 : e.metaKey ? 0.004 : 0.0022
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY
      this.zoomGoal(Math.exp(dy * k))
    }, { passive: false, signal: this.ac.signal })
    el.addEventListener('dblclick', (e) => {
      if (this.tool === 'save' || e.altKey || performance.now() - this.pickedAt < 650) return
      this.resetView()
    }, sig)
  }

  private dragBy(dx: number, dy: number, d: NonNullable<CameraRig['drag']>): void {
    const h = Math.max(240, this.dom.clientHeight || innerHeight)
    const now = performance.now()
    const dt = Math.max(1, now - d.lastT) / 1000
    d.lastT = now
    const blend = (v: number, inst: number): number => v + (inst - v) * Math.min(1, dt / 0.05)
    if (isNavMode(this.mode)) {
      // first person: grab the world — a drag to the right turns the view left, down looks up
      const n = this.nav
      n.gyaw += (dx / h) * 1.5
      n.gpitch = clamp(n.gpitch + (dy / h) * 1.1, -PITCH_NAV, PITCH_NAV)
      return
    }
    if (this.mode === 'director') {
      this.look.gy = clamp(this.look.gy - (dx / h) * 1.1, -0.7, 0.7)
      this.look.gp = clamp(this.look.gp - (dy / h) * 0.8, -0.3, 0.35)
      return
    }
    if (d.pan) {
      // slide in the picture plane, so what is under the hand follows it — up and down as well
      const g = this.goal, x0 = g.tx, y0 = g.ty, z0 = g.tz
      this.slide(-dx / h, dy / h)
      d.vx = blend(d.vx, (g.tx - x0) / dt); d.vyy = blend(d.vyy, (g.ty - y0) / dt); d.vz = blend(d.vz, (g.tz - z0) / dt)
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
    this.zoomGoal(Math.exp(-Math.log(Math.max(dd, 1) / Math.max(pc.d0, 1)) * 1.8))
    const fake = { id: -1, x0: 0, y0: 0, pan: true, live: true, lastT: performance.now(), vy: 0, vp: 0, vx: 0, vyy: 0, vz: 0, pick: false }
    this.dragBy(mx - pc.mx, my - pc.my, fake)
    pc.d0 = dd; pc.mx = mx; pc.my = my
  }

  dispose(): void { this.ac.abort() }
}
