import * as THREE from 'three'
import { lerp, smoothstep } from '../utils/math'

export interface TimeColors {
  sunColor: THREE.Color
  sunIntensity: number
  ambientColor: THREE.Color
  fogColor: THREE.Color
  fogDensity: number
}

interface ColorStop {
  time: number
  sunColor: [number, number, number]
  sunIntensity: number
  ambientColor: [number, number, number]
  fogColor: [number, number, number]
  fogDensity: number
}

// 6 time-of-day stops — full cycle = 5 minutes
const COLOR_STOPS: ColorStop[] = [
  {
    time: 0.0,   // Midnight
    sunColor: [0.1, 0.1, 0.3],
    sunIntensity: 0.0,
    ambientColor: [0.02, 0.02, 0.06],
    fogColor: [0.01, 0.01, 0.04],
    fogDensity: 0.006,
  },
  {
    time: 0.2,   // Dawn
    sunColor: [1.0, 0.45, 0.2],
    sunIntensity: 0.4,
    ambientColor: [0.2, 0.1, 0.15],
    fogColor: [0.25, 0.12, 0.1],
    fogDensity: 0.008,
  },
  {
    time: 0.3,   // Morning
    sunColor: [1.0, 0.85, 0.6],
    sunIntensity: 0.8,
    ambientColor: [0.35, 0.38, 0.5],
    fogColor: [0.5, 0.48, 0.4],
    fogDensity: 0.004,
  },
  {
    time: 0.5,   // Midday
    sunColor: [1.0, 0.98, 0.92],
    sunIntensity: 1.0,
    ambientColor: [0.4, 0.45, 0.55],
    fogColor: [0.6, 0.65, 0.72],
    fogDensity: 0.003,
  },
  {
    time: 0.72,  // Sunset
    sunColor: [1.0, 0.4, 0.15],
    sunIntensity: 0.5,
    ambientColor: [0.25, 0.12, 0.1],
    fogColor: [0.3, 0.15, 0.1],
    fogDensity: 0.006,
  },
  {
    time: 0.85,  // Dusk
    sunColor: [0.3, 0.2, 0.5],
    sunIntensity: 0.1,
    ambientColor: [0.06, 0.04, 0.1],
    fogColor: [0.04, 0.03, 0.08],
    fogDensity: 0.007,
  },
]

function lerpColor(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
}

export class DayNightCycle {
  timeOfDay = 0.2  // Start at dawn
  sunDirection = new THREE.Vector3()
  private baseCycleSpeed = 1 / 300 // 5 min full cycle
  private _speedMultiplier = 1
  private _paused = false
  private _overrideTime: number | null = null

  get paused() { return this._paused }
  set paused(v: boolean) { this._paused = v }

  get speedMultiplier() { return this._speedMultiplier }
  set speedMultiplier(v: number) { this._speedMultiplier = v }

  get colors(): TimeColors {
    const t = this.timeOfDay

    // Find surrounding stops
    let i0 = COLOR_STOPS.length - 1
    let i1 = 0
    for (let i = 0; i < COLOR_STOPS.length - 1; i++) {
      if (t >= COLOR_STOPS[i].time && t < COLOR_STOPS[i + 1].time) {
        i0 = i
        i1 = i + 1
        break
      }
    }

    // Handle wrap-around (dusk → midnight)
    if (t >= COLOR_STOPS[COLOR_STOPS.length - 1].time) {
      i0 = COLOR_STOPS.length - 1
      i1 = 0
    }

    const s0 = COLOR_STOPS[i0]
    const s1 = COLOR_STOPS[i1]

    // Compute interpolation factor
    let range = s1.time - s0.time
    if (range <= 0) range += 1 // wrap
    let local = t - s0.time
    if (local < 0) local += 1
    const factor = smoothstep(0, 1, local / range)

    const sc = lerpColor(s0.sunColor, s1.sunColor, factor)
    const ac = lerpColor(s0.ambientColor, s1.ambientColor, factor)
    const fc = lerpColor(s0.fogColor, s1.fogColor, factor)

    return {
      sunColor: new THREE.Color(sc[0], sc[1], sc[2]),
      sunIntensity: lerp(s0.sunIntensity, s1.sunIntensity, factor),
      ambientColor: new THREE.Color(ac[0], ac[1], ac[2]),
      fogColor: new THREE.Color(fc[0], fc[1], fc[2]),
      fogDensity: lerp(s0.fogDensity, s1.fogDensity, factor),
    }
  }

  setOverrideTime(t: number | null) {
    this._overrideTime = t
  }

  update(dt: number) {
    if (this._overrideTime !== null) {
      this.timeOfDay = this._overrideTime
    } else if (!this._paused) {
      this.timeOfDay = (this.timeOfDay + dt * this.baseCycleSpeed * this._speedMultiplier) % 1
    }

    // Sun orbit — rises in east, sets in west
    const angle = this.timeOfDay * Math.PI * 2 - Math.PI * 0.5
    this.sunDirection.set(
      Math.cos(angle) * 0.8,
      Math.sin(angle),
      Math.sin(angle * 0.3) * 0.3,
    ).normalize()
  }

  getPhaseLabel(): string {
    const t = this.timeOfDay
    if (t < 0.15) return 'night'
    if (t < 0.25) return 'dawn'
    if (t < 0.4) return 'morning'
    if (t < 0.6) return 'midday'
    if (t < 0.78) return 'sunset'
    if (t < 0.9) return 'dusk'
    return 'night'
  }
}
