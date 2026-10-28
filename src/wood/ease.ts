// Motion primitives: a cubic-bezier solver with named eases, time-based tweens that can be
// retargeted mid-flight (interruptible + reversible), and a critically damped follower for
// scroll/pointer smoothing. Everything is evaluated from elapsed time, never per-frame steps.

export type Ease = (t: number) => number

export function bezier(x1: number, y1: number, x2: number, y2: number): Ease {
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by
  const sx = (t: number) => ((ax * t + bx) * t + cx) * t
  const sy = (t: number) => ((ay * t + by) * t + cy) * t
  const dx = (t: number) => (3 * ax * t + 2 * bx) * t + cx
  return (x: number) => {
    if (x <= 0) return 0
    if (x >= 1) return 1
    let t = x
    for (let i = 0; i < 6; i++) {
      const e = sx(t) - x
      const d = dx(t)
      if (Math.abs(e) < 1e-5 || Math.abs(d) < 1e-6) break
      t -= e / d
    }
    // bisection fallback keeps steep curves honest
    if (Math.abs(sx(t) - x) > 1e-4) {
      let lo = 0, hi = 1
      t = x
      for (let i = 0; i < 20; i++) {
        if (sx(t) < x) lo = t
        else hi = t
        t = (lo + hi) / 2
      }
    }
    return sy(t)
  }
}

// Named curves (the ⌘⇧D selects pick from these). Values are the CSS cubic-bezier args.
export const EASES: Record<string, [number, number, number, number]> = {
  ember: [0.16, 1, 0.3, 1], // the house entrance curve: fast heat, long cool
  settle: [0.22, 0.9, 0.24, 1],
  glide: [0.65, 0, 0.35, 1],
  breath: [0.37, 0, 0.13, 1],
  exit: [0.4, 0, 1, 1],
  linear: [0, 0, 1, 1],
}
const cache = new Map<string, Ease>()
export function ease(name: string): Ease {
  const key = EASES[name] ? name : 'ember'
  let e = cache.get(key)
  if (!e) {
    e = bezier(...EASES[key])
    cache.set(key, e)
  }
  return e
}
export const cssEase = (name: string) => `cubic-bezier(${(EASES[name] ?? EASES.ember).join(',')})`

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v))
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t
export const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/**
 * A 0→1 (or any range) value animated toward a target over a duration, from wherever it is now.
 * Retargeting mid-flight starts a new segment from the current value and scales the duration by the
 * remaining distance, so reversing halfway takes half the time and never jumps.
 */
export class Tween {
  value: number
  private from: number
  private to: number
  private start = 0
  private dur = 1
  private easeFn: Ease = ease('ember')
  constructor(v = 0) {
    this.value = this.from = this.to = v
  }
  get target() {
    return this.to
  }
  get done() {
    return this.value === this.to
  }
  set(to: number, durMs: number, e: Ease, now = performance.now(), span = 1) {
    if (to === this.to && !this.done) return
    this.from = this.value
    this.to = to
    this.start = now
    const dist = Math.abs(to - this.from) / (span || 1)
    this.dur = Math.max(1, durMs * Math.min(1, Math.max(0.35, dist)))
    this.easeFn = e
    if (durMs <= 0) this.value = to
  }
  jump(v: number) {
    this.value = this.from = this.to = v
  }
  tick(now = performance.now()) {
    if (this.value === this.to) return this.value
    const t = clamp((now - this.start) / this.dur)
    this.value = t >= 1 ? this.to : lerp(this.from, this.to, this.easeFn(t))
    return this.value
  }
}

/** Critically damped follower (frame-rate independent). `halfLife` in ms. */
export function follow(current: number, target: number, dtMs: number, halfLife: number) {
  if (halfLife <= 0) return target
  return target + (current - target) * Math.pow(2, -dtMs / halfLife)
}

export const prefersReducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Deterministic PRNG so procedural art (rings, noise) is identical on every visit. */
export function mulberry32(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
