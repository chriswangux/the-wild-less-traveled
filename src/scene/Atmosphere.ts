import * as THREE from 'three'
import { activeQuality } from '../config'
import type { SharedUniforms } from './SceneManager'

// Firefly vertex shader — per-particle size, phase, and color variation
const fireflyVert = /* glsl */ `
  attribute float aPhase;
  attribute float aSize;
  attribute float aColorSeed;

  uniform float uTime;
  uniform float uActivity;

  varying float vAlpha;
  varying float vColorSeed;

  void main() {
    vColorSeed = aColorSeed;

    // Firefly blink pattern — quick flash on, slow fade, long pause
    // Each firefly has its own phase offset so they blink independently
    float cycle = mod(uTime * 0.4 + aPhase * 6.283, 6.283);

    // Flash: sharp ramp up over ~0.3 radians, hold briefly, slow decay over ~1.5
    float flash = smoothstep(0.0, 0.3, cycle) * (1.0 - smoothstep(0.5, 2.0, cycle));

    // Second smaller flash (some firefly species double-blink)
    float flash2 = smoothstep(2.5, 2.7, cycle) * (1.0 - smoothstep(2.8, 3.5, cycle)) * 0.4;

    float brightness = max(flash, flash2);

    // Faint residual glow even when "off"
    brightness = max(brightness, 0.08);

    vAlpha = brightness * uActivity;

    // Size pulses with brightness
    float size = aSize * (0.6 + brightness * 0.4);

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = size * (350.0 / -mvPosition.z);
    gl_Position = projectionMatrix * mvPosition;
  }
`

// Firefly fragment shader — soft radial glow with warm color
const fireflyFrag = /* glsl */ `
  varying float vAlpha;
  varying float vColorSeed;

  void main() {
    // Soft circular glow — gaussian-like falloff
    vec2 center = gl_PointCoord - 0.5;
    float dist = length(center) * 2.0;

    // Bright core with soft halo
    float core = exp(-dist * dist * 8.0);    // tight bright center
    float halo = exp(-dist * dist * 2.0);    // soft wide glow
    float glow = core * 0.7 + halo * 0.3;

    // Discard outside the glow radius
    if (glow < 0.01) discard;

    // Color variation: warm gold → yellow-green → pale green
    vec3 goldColor = vec3(0.95, 0.75, 0.20);
    vec3 greenGold = vec3(0.75, 0.90, 0.25);
    vec3 paleGreen = vec3(0.65, 0.95, 0.40);

    vec3 color = mix(goldColor, mix(greenGold, paleGreen, vColorSeed), vColorSeed);

    // Core is slightly whiter/brighter than edges
    color = mix(color, vec3(1.0, 0.98, 0.85), core * 0.4);

    float alpha = glow * vAlpha;

    // Use non-premultiplied output — AdditiveBlending applies SrcAlpha internally
    gl_FragColor = vec4(color, alpha);
  }
`

export class Atmosphere {
  fireflies: THREE.Points
  mist: THREE.Points
  private fireflyCount: number
  private mistCount: number
  private mistPhases: Float32Array
  private fireflyUniforms: {
    uTime: { value: number }
    uActivity: { value: number }
  }

  constructor(uniforms: SharedUniforms) {
    const q = activeQuality
    this.fireflyCount = q.fireflyCount
    this.mistCount = q.mistCount

    // --- Fireflies (custom shader for per-particle pulsing) ---
    const ffPositions = new Float32Array(this.fireflyCount * 3)
    const ffPhases = new Float32Array(this.fireflyCount)
    const ffSizes = new Float32Array(this.fireflyCount)
    const ffColorSeeds = new Float32Array(this.fireflyCount)

    for (let i = 0; i < this.fireflyCount; i++) {
      ffPositions[i * 3] = (Math.random() - 0.5) * 280
      ffPositions[i * 3 + 1] = 4 + Math.random() * 14
      ffPositions[i * 3 + 2] = (Math.random() - 0.5) * 280

      ffPhases[i] = Math.random()               // blink phase offset
      ffSizes[i] = 3 + Math.random() * 5        // size variation
      ffColorSeeds[i] = Math.random()            // color variation
    }

    const ffGeo = new THREE.BufferGeometry()
    ffGeo.setAttribute('position', new THREE.Float32BufferAttribute(ffPositions, 3))
    ffGeo.setAttribute('aPhase', new THREE.Float32BufferAttribute(ffPhases, 1))
    ffGeo.setAttribute('aSize', new THREE.Float32BufferAttribute(ffSizes, 1))
    ffGeo.setAttribute('aColorSeed', new THREE.Float32BufferAttribute(ffColorSeeds, 1))

    this.fireflyUniforms = {
      uTime: { value: 0 },
      uActivity: { value: 0 },
    }

    const ffMat = new THREE.ShaderMaterial({
      vertexShader: fireflyVert,
      fragmentShader: fireflyFrag,
      uniforms: this.fireflyUniforms,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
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
    // Firefly activity — active at dusk/night/dawn
    const fireflyActivity = timeOfDay > 0.7 || timeOfDay < 0.22
      ? (timeOfDay > 0.7 ? ss(0.7, 0.85, timeOfDay) : ss(0.22, 0.1, timeOfDay))
      : 0

    // Update firefly shader uniforms
    this.fireflyUniforms.uTime.value = time
    this.fireflyUniforms.uActivity.value = fireflyActivity

    // Gentle drift movement
    if (fireflyActivity > 0.01) {
      const positions = this.fireflies.geometry.getAttribute('position') as THREE.BufferAttribute
      const phases = this.fireflies.geometry.getAttribute('aPhase') as THREE.BufferAttribute
      for (let i = 0; i < this.fireflyCount; i++) {
        const phase = phases.array[i]
        // Slow wandering drift — more organic than before
        positions.array[i * 3] += Math.sin(time * 0.2 + phase * 10) * 0.02
        positions.array[i * 3 + 1] += Math.sin(time * 0.35 + phase * 15) * 0.012
        positions.array[i * 3 + 2] += Math.cos(time * 0.25 + phase * 12) * 0.02
      }
      positions.needsUpdate = true
    }

    // Mist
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
