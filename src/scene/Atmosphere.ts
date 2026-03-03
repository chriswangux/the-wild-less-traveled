import * as THREE from 'three'
import { activeQuality } from '../config'
import type { SharedUniforms } from './SceneManager'

export class Atmosphere {
  fireflies: THREE.Points
  mist: THREE.Points
  private fireflyCount: number
  private mistCount: number
  private fireflyPhases: Float32Array
  private mistPhases: Float32Array

  constructor(uniforms: SharedUniforms) {
    const q = activeQuality
    this.fireflyCount = q.fireflyCount
    this.mistCount = q.mistCount

    // --- Fireflies ---
    const ffPositions = new Float32Array(this.fireflyCount * 3)
    const ffSizes = new Float32Array(this.fireflyCount)
    this.fireflyPhases = new Float32Array(this.fireflyCount)

    for (let i = 0; i < this.fireflyCount; i++) {
      ffPositions[i * 3] = (Math.random() - 0.5) * 280
      ffPositions[i * 3 + 1] = 4 + Math.random() * 14
      ffPositions[i * 3 + 2] = (Math.random() - 0.5) * 280
      ffSizes[i] = 2 + Math.random() * 3
      this.fireflyPhases[i] = Math.random() * Math.PI * 2
    }

    const ffGeo = new THREE.BufferGeometry()
    ffGeo.setAttribute('position', new THREE.Float32BufferAttribute(ffPositions, 3))
    ffGeo.setAttribute('size', new THREE.Float32BufferAttribute(ffSizes, 1))

    const ffMat = new THREE.PointsMaterial({
      color: 0xccaa44,
      size: 1.5,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    })
    this.fireflies = new THREE.Points(ffGeo, ffMat)

    // --- Mist ---
    const mistPositions = new Float32Array(this.mistCount * 3)
    this.mistPhases = new Float32Array(this.mistCount)

    for (let i = 0; i < this.mistCount; i++) {
      mistPositions[i * 3] = (Math.random() - 0.5) * 350
      mistPositions[i * 3 + 1] = 3 + Math.random() * 6
      mistPositions[i * 3 + 2] = (Math.random() - 0.5) * 350
      this.mistPhases[i] = Math.random() * Math.PI * 2
    }

    const mistGeo = new THREE.BufferGeometry()
    mistGeo.setAttribute('position', new THREE.Float32BufferAttribute(mistPositions, 3))

    const mistMat = new THREE.PointsMaterial({
      color: 0xcccccc,
      size: 22,
      transparent: true,
      opacity: 0,
      blending: THREE.NormalBlending,
      depthWrite: false,
      sizeAttenuation: true,
      map: this.createMistTexture(),
    })
    this.mist = new THREE.Points(mistGeo, mistMat)
  }

  private createMistTexture(): THREE.Texture {
    const size = 128
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const ctx = canvas.getContext('2d')!
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
    gradient.addColorStop(0, 'rgba(255,255,255,0.3)')
    gradient.addColorStop(0.4, 'rgba(255,255,255,0.12)')
    gradient.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, size, size)
    return new THREE.CanvasTexture(canvas)
  }

  update(dt: number, time: number, timeOfDay: number, sunIntensity: number) {
    const fireflyActivity = timeOfDay > 0.7 || timeOfDay < 0.22
      ? (timeOfDay > 0.7 ? ss(0.7, 0.85, timeOfDay) : ss(0.22, 0.1, timeOfDay))
      : 0

    const ffMat = this.fireflies.material as THREE.PointsMaterial
    ffMat.opacity = fireflyActivity * 0.8

    if (fireflyActivity > 0.01) {
      const positions = this.fireflies.geometry.getAttribute('position') as THREE.BufferAttribute
      for (let i = 0; i < this.fireflyCount; i++) {
        const phase = this.fireflyPhases[i]
        positions.array[i * 3] += Math.sin(time * 0.3 + phase) * 0.03
        positions.array[i * 3 + 1] += Math.sin(time * 0.5 + phase * 2) * 0.02
        positions.array[i * 3 + 2] += Math.cos(time * 0.4 + phase * 1.5) * 0.03
      }
      positions.needsUpdate = true
    }

    const ffColor = ffMat.color
    if (timeOfDay > 0.85 || timeOfDay < 0.15) {
      ffColor.setRGB(0.6, 0.5, 0.15)
    } else {
      ffColor.setRGB(0.8, 0.65, 0.2)
    }

    const mistActivity = (timeOfDay > 0.15 && timeOfDay < 0.35)
      ? ss(0.15, 0.22, timeOfDay) * (1 - ss(0.28, 0.35, timeOfDay))
      : 0

    const mistMat = this.mist.material as THREE.PointsMaterial
    mistMat.opacity = mistActivity * 0.4

    if (mistActivity > 0.01) {
      const positions = this.mist.geometry.getAttribute('position') as THREE.BufferAttribute
      for (let i = 0; i < this.mistCount; i++) {
        positions.array[i * 3] += Math.sin(time * 0.05 + this.mistPhases[i]) * 0.02
        positions.array[i * 3 + 2] += Math.cos(time * 0.04 + this.mistPhases[i] * 1.3) * 0.02
      }
      positions.needsUpdate = true
    }

    mistMat.color.setRGB(0.5 + sunIntensity * 0.3, 0.45 + sunIntensity * 0.3, 0.4 + sunIntensity * 0.2)
  }

  addTo(scene: THREE.Scene) {
    scene.add(this.fireflies)
    scene.add(this.mist)
  }

  removeFrom(scene: THREE.Scene) {
    scene.remove(this.fireflies)
    scene.remove(this.mist)
    this.fireflies.geometry.dispose()
    ;(this.fireflies.material as THREE.Material).dispose()
    this.mist.geometry.dispose()
    const mm = this.mist.material as THREE.PointsMaterial
    mm.map?.dispose()
    mm.dispose()
  }
}

function ss(a: number, b: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
