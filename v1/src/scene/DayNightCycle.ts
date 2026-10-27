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
// Palette inspired by Firewatch / WPA national park posters:
// warm golden-amber daytime, deep orange-purple sunsets, teal-navy nights
const COLOR_STOPS: ColorStop[] = [
  {
    time: 0.0,   // Midnight — deep navy with warm undertone
    sunColor: [0.08, 0.08, 0.22],
    sunIntensity: 0.0,
    ambientColor: [0.045, 0.04, 0.08],
    fogColor: [0.015, 0.012, 0.04],
    fogDensity: 0.005,
  },
  {
    time: 0.2,   // Dawn — peach and rose tones
    sunColor: [1.0, 0.52, 0.25],
    sunIntensity: 0.45,
    ambientColor: [0.25, 0.14, 0.16],
    fogColor: [0.35, 0.18, 0.14],
    fogDensity: 0.007,
  },
  {
    time: 0.3,   // Morning — warm golden light
    sunColor: [1.0, 0.88, 0.62],
    sunIntensity: 0.85,
    ambientColor: [0.38, 0.36, 0.42],
    fogColor: [0.55, 0.50, 0.38],
    fogDensity: 0.004,
  },
  {
    time: 0.5,   // Midday — golden-amber horizon instead of cold blue-gray
    sunColor: [1.0, 0.96, 0.88],
    sunIntensity: 1.0,
    ambientColor: [0.42, 0.42, 0.48],
    fogColor: [0.62, 0.58, 0.52],
    fogDensity: 0.003,
  },
  {
    time: 0.72,  // Sunset — deep orange-red into purple
    sunColor: [1.0, 0.38, 0.12],
    sunIntensity: 0.55,
    ambientColor: [0.30, 0.14, 0.10],
    fogColor: [0.40, 0.18, 0.12],
    fogDensity: 0.006,
  },
  {
    time: 0.85,  // Dusk — rich purple-indigo
    sunColor: [0.35, 0.18, 0.50],
    sunIntensity: 0.1,
    ambientColor: [0.09, 0.06, 0.14],
    fogColor: [0.05, 0.03, 0.09],
    fogDensity: 0.006,
  },
]

function lerpColor(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
}

export class DayNightCycle {
  timeOfDay = 0.5  // Start at midday
  sunDirection = new THREE.Vector3()
  private baseCycleSpeed = 1 / 300 // 5 min full cycle
  private _speedMultiplier = 1
  private _paused = true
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
