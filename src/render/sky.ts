/**
 * The sky's clock: sun, moon and exposure as pure functions of the time of day
 * (0 = midnight, 0.25 = sunrise, 0.5 = noon, 0.75 = sunset — the same convention as
 * DayNightCycle). Nothing here accumulates, so any time can be jumped to and looks identical.
 *
 * The sun rises east-north-east, culminates in the south (lighting the faces the camera sees)
 * and sets west-north-west, raking across the peak at golden hour. The moon rides opposite,
 * over the northern ridges at midnight where the cinematic camera is looking.
 */
import * as THREE from 'three'

const TAU = Math.PI * 2

export function sunDirection(t: number, out = new THREE.Vector3()): THREE.Vector3 {
  const h = TAU * (t - 0.25)
  const s = Math.sin(h)
  return out.set(Math.cos(h), 0.86 * s, -0.36 + 0.56 * s).normalize()
}

export type MoonMode = 'natural' | 'cinematic'

/**
 * Natural: the moon rides opposite the sun, up from dusk to dawn, physically sized.
 * Cinematic: a theatrical arc held inside the north-looking frame — just clearing the western ridge at
 * dawn (~13°, above the cloud bank), highest (~18°) at midnight, rising over the eastern ridge at
 * dusk. Around noon it sinks behind the ridges, so it fades into the morning and afternoon sky
 * instead of vanishing at twilight.
 */
export function moonDirection(t: number, out = new THREE.Vector3(), mode: MoonMode = 'natural'): THREE.Vector3 {
  if (mode === 'cinematic') {
    const dt = ((t + 0.5) % 1 + 1) % 1 - 0.5   // signed time from midnight
    const u = Math.max(-1.25, Math.min(1.25, dt / 0.42))
    return out.set(-0.32 * Math.sin(u * Math.PI / 2), 0.1 + 0.18 * Math.cos(u * Math.PI / 2), -0.85).normalize()
  }
  const h = TAU * (t - 0.25) + Math.PI
  return out.set(0.62 * Math.cos(h), 0.5 * Math.sin(h) + 0.04, -0.85).normalize()
}

const smooth = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** how much of the moon's light reaches the valley (0 by day, 1 at full night with the moon up) */
export function moonlight(t: number, mode: MoonMode = 'natural'): number {
  const sun = sunDirection(t)
  const moon = moonDirection(t, undefined, mode)
  return smooth(0.02, -0.12, sun.y) * smooth(-0.02, 0.12, moon.y)
}

/**
 * Scene-referred exposure. The world is lit in physical-ish relative units (sun illuminance 1),
 * so the eye adapts: bright noon, a lifted golden hour, and a night that still reads.
 * Analytic rather than metered so frames are deterministic and looks never pump.
 */
export function exposureFor(t: number, sunColorLuma: number, mode: MoonMode = 'natural'): number {
  const sun = sunDirection(t)
  const day = sunColorLuma * Math.max(sun.y + 0.03, 0) * 0.42 + 0.004
  const night = 0.0045 * moonlight(t, mode) + 0.0018
  const key = day + night
  // the eye adapts fully down to twilight, then only partly: night stays night but still reads
  const K = 0.08
  return key >= K ? 1.2 / key : (1.2 / K) * Math.pow(K / key, 0.3)
}

/** a time's phase, for labels */
export function phaseOf(t: number): string {
  if (t < 0.2 || t >= 0.82) return 'night'
  if (t < 0.29) return 'dawn'
  if (t < 0.42) return 'morning'
  if (t < 0.6) return 'midday'
  if (t < 0.68) return 'afternoon'
  if (t < 0.76) return 'golden hour'
  return 'dusk'
}
