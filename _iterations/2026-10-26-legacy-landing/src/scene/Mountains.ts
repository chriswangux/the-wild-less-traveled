import * as THREE from 'three'
import mountainVert from '../shaders/mountain.vert'
import mountainFrag from '../shaders/mountain.frag'
import { simplex2D, fbm2D } from '../utils/noise'
import type { SharedUniforms } from './SceneManager'

// Ring definitions — 3 layers of mountain ranges
// Inspired by BC Coast Mountains / Alaska Range:
// near = foothills with detail, mid = main range, far = massive distant peaks
interface RingConfig {
  radius: number       // distance from center
  segments: number     // horizontal resolution
  rows: number         // vertical resolution
  baseHeight: number   // bottom of ring (hidden below terrain)
  minPeak: number      // minimum peak height
  maxPeak: number      // maximum peak height
  noiseFreq: number    // controls peak width (lower = broader)
  noiseOctaves: number // detail level
  ridginess: number    // 0-1, how sharp/ridged the peaks are
  seedOffset: number   // unique seed per ring
}

const RING_CONFIGS: RingConfig[] = [
  {
    // Near range — detailed foothills and sub-peaks
    radius: 380,
    segments: 192,
    rows: 24,
    baseHeight: -15,
    minPeak: 60,
    maxPeak: 180,
    noiseFreq: 1.8,
    noiseOctaves: 5,
    ridginess: 0.4,
    seedOffset: 0,
  },
  {
    // Mid range — main Coast Mountains / Chugach-style
    radius: 520,
    segments: 160,
    rows: 20,
    baseHeight: -20,
    minPeak: 100,
    maxPeak: 300,
    noiseFreq: 1.2,
    noiseOctaves: 5,
    ridginess: 0.6,
    seedOffset: 100,
  },
  {
    // Far range — massive glacier peaks like St. Elias / Fairweather
    radius: 680,
    segments: 128,
    rows: 16,
    baseHeight: -25,
    minPeak: 140,
    maxPeak: 400,
    noiseFreq: 0.8,
    noiseOctaves: 4,
    ridginess: 0.7,
    seedOffset: 200,
  },
]

export class Mountains {
  private meshes: THREE.Mesh[] = []

  constructor(uniforms: SharedUniforms) {
    const seed = uniforms.uSeed.value

    for (let ringIdx = 0; ringIdx < RING_CONFIGS.length; ringIdx++) {
      const cfg = RING_CONFIGS[ringIdx]
      const geo = this.generateRing(cfg, seed)
      const mat = new THREE.ShaderMaterial({
        vertexShader: mountainVert,
        fragmentShader: mountainFrag,
        uniforms: {
          uSunDirection: uniforms.uSunDirection,
          uSunColor: uniforms.uSunColor,
          uSunIntensity: uniforms.uSunIntensity,
          uAmbientColor: uniforms.uAmbientColor,
          uFogColor: uniforms.uFogColor,
          uFogDensity: uniforms.uFogDensity,
          uMoonIntensity: uniforms.uMoonIntensity,
          uRingIndex: { value: ringIdx },
        },
        side: THREE.FrontSide,
      })

      const mesh = new THREE.Mesh(geo, mat)
      mesh.frustumCulled = false
      this.meshes.push(mesh)
    }
  }

  private generateRing(cfg: RingConfig, seed: number): THREE.BufferGeometry {
    const { radius, segments, rows, baseHeight, minPeak, maxPeak,
            noiseFreq, noiseOctaves, ridginess, seedOffset } = cfg

    const totalVerts = (segments + 1) * (rows + 1)
    const positions = new Float32Array(totalVerts * 3)
    const normals = new Float32Array(totalVerts * 3)
    const uvs = new Float32Array(totalVerts * 2)
    const indices: number[] = []

    const s = seed + seedOffset

    // Generate peak height profile along the ring
    const peakHeights = new Float32Array(segments + 1)
    for (let i = 0; i <= segments; i++) {
      const angle = (i / segments) * Math.PI * 2
      const nx = Math.cos(angle) * noiseFreq + s * 0.1
      const ny = Math.sin(angle) * noiseFreq + s * 0.1

      // Base mountain shape from fbm
      let h = fbm2D(nx, ny, noiseOctaves) * 0.5 + 0.5

      // Ridge noise — creates sharp spines (abs(noise) inverted)
      const ridge = 1 - Math.abs(simplex2D(nx * 0.7 + s, ny * 0.7 + s))
      h = h * (1 - ridginess) + (ridge * ridge) * ridginess

      // Secondary peaks — another noise layer for variety
      const secondary = simplex2D(nx * 2.5 + 50 + s, ny * 2.5 + 50 + s) * 0.5 + 0.5
      h = h * 0.75 + secondary * 0.25

      peakHeights[i] = minPeak + h * (maxPeak - minPeak)
    }

    // Build vertices
    for (let row = 0; row <= rows; row++) {
      const v = row / rows // 0 at base, 1 at peak
      for (let seg = 0; seg <= segments; seg++) {
        const angle = (seg / segments) * Math.PI * 2
        const idx = row * (segments + 1) + seg

        const peakH = peakHeights[seg]
        const y = baseHeight + v * (peakH - baseHeight)

        // Slight inward/outward variation for depth
        const radiusVar = 1 + simplex2D(
          Math.cos(angle) * 3 + s * 0.3,
          Math.sin(angle) * 3 + v * 2 + s * 0.3,
        ) * 0.04
        const r = radius * radiusVar

        const x = Math.cos(angle) * r
        const z = Math.sin(angle) * r

        positions[idx * 3] = x
        positions[idx * 3 + 1] = y
        positions[idx * 3 + 2] = z

        uvs[idx * 2] = seg / segments  // u = angle
        uvs[idx * 2 + 1] = v           // v = elevation (0=base, 1=peak)
      }
    }

    // Build indices (triangles facing inward)
    for (let row = 0; row < rows; row++) {
      for (let seg = 0; seg < segments; seg++) {
        const a = row * (segments + 1) + seg
        const b = a + 1
        const c = (row + 1) * (segments + 1) + seg
        const d = c + 1

        // Two triangles per quad — winding for inward-facing normals
        indices.push(a, c, b)
        indices.push(b, c, d)
      }
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geo.setIndex(indices)
    geo.computeVertexNormals()

    return geo
  }

  addTo(scene: THREE.Scene) {
    for (const mesh of this.meshes) {
      scene.add(mesh)
    }
  }

  removeFrom(scene: THREE.Scene) {
    for (const mesh of this.meshes) {
      scene.remove(mesh)
      mesh.geometry.dispose()
      ;(mesh.material as THREE.Material).dispose()
    }
    this.meshes = []
  }
}
