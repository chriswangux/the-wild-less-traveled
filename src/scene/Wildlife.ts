import * as THREE from 'three'
import cowVert from '../shaders/cow.vert'
import cowFrag from '../shaders/cow.frag'
import { fbm2D, fbm3D, simplex3D, simplex2D } from '../utils/noise'
import type { SharedUniforms } from './SceneManager'

const WATER_LEVEL = 3.0
const TERRAIN_SCALE = Math.fround(0.008)
const HEIGHT_SCALE = Math.fround(55.0)

// Seed offset — synced from shared uniforms at construction
let _seed = Math.fround(0)

// ─── Terrain height (duplicated from Forest.ts — must match GPU exactly) ───

function smoothstepCPU(a: number, b: number, x: number): number {
  const f = Math.fround
  const t = Math.max(0, Math.min(1, f(f(x - a) / f(b - a))))
  return f(f(t * t) * f(3 - f(2 * t)))
}

function getTerrainHeight(x: number, z: number): number {
  const f = Math.fround
  const npx = f(f(x * TERRAIN_SCALE) + _seed)
  const npy = f(f(z * TERRAIN_SCALE) + _seed)
  const npz = f(_seed * 0.37)

  let h = fbm3D(npx, npy, npz, 6)
  const ridge = f(1 - Math.abs(simplex3D(f(npx * 0.5), f(npy * 0.5), f(npz * 0.5))))
  h = f(f(h * 0.7) + f(f(ridge * ridge) * 0.3))
  h = f(h * HEIGHT_SCALE)
  const valleyFlatten = smoothstepCPU(-5, 8, h)
  h = f(-3 + f(f(h - (-3)) * valleyFlatten))
  return h
}

function getTerrainSlope(x: number, z: number): number {
  const eps = 1.0
  const hL = getTerrainHeight(x - eps, z)
  const hR = getTerrainHeight(x + eps, z)
  const hD = getTerrainHeight(x, z - eps)
  const hU = getTerrainHeight(x, z + eps)
  const nx = hL - hR
  const nz = hD - hU
  const ny = 2 * eps
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz)
  return 1 - ny / len
}

// ─── Types ──────────────────────────────────────────────

interface CowInstance {
  position: THREE.Vector3
  scale: number
  rotation: number
}

// ─── Wildlife ───────────────────────────────────────────

export class Wildlife {
  private meshes: THREE.InstancedMesh[] = []

  constructor(uniforms: SharedUniforms) {
    _seed = Math.fround(uniforms.uSeed.value)

    const instances = this.generatePlacements()
    if (instances.length === 0) return

    const geo = this.createCowGeometry()

    const mat = new THREE.ShaderMaterial({
      vertexShader: cowVert,
      fragmentShader: cowFrag,
      uniforms: {
        uTime: uniforms.uTime,
        uSunDirection: uniforms.uSunDirection,
        uSunColor: uniforms.uSunColor,
        uSunIntensity: uniforms.uSunIntensity,
        uAmbientColor: uniforms.uAmbientColor,
        uFogColor: uniforms.uFogColor,
        uFogDensity: uniforms.uFogDensity,
        uMoonIntensity: uniforms.uMoonIntensity,
      },
      side: THREE.DoubleSide,
    })

    const mesh = new THREE.InstancedMesh(geo, mat, instances.length)

    const dummy = new THREE.Object3D()
    for (let i = 0; i < instances.length; i++) {
      const inst = instances[i]
      dummy.position.copy(inst.position)
      dummy.scale.setScalar(inst.scale)
      dummy.rotation.set(0, inst.rotation, 0)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
    mesh.frustumCulled = false
    this.meshes.push(mesh)
  }

  // ─── Placement ──────────────────────────────────────────

  private generatePlacements(): CowInstance[] {
    const instances: CowInstance[] = []

    // Scan a grid to find candidate meadow positions, then pick herd sites
    const candidates: { x: number; z: number; h: number }[] = []
    const scanStep = 12
    const scanExtent = 150

    for (let gx = -scanExtent; gx < scanExtent; gx += scanStep) {
      for (let gz = -scanExtent; gz < scanExtent; gz += scanStep) {
        // Jitter with noise for organic placement
        const x = gx + simplex2D(gx * 0.3 + _seed, gz * 0.3 + _seed) * scanStep * 0.4
        const z = gz + simplex2D(gx * 0.7 + 50 + _seed, gz * 0.7 + 50 + _seed) * scanStep * 0.4

        const h = getTerrainHeight(x, z)
        const slope = getTerrainSlope(x, z)

        // Meadow: above water, moderate height, flat
        if (h < WATER_LEVEL + 1.5 || h > 25) continue
        if (slope > 0.25) continue

        // Prefer open areas — skip dense forest zones
        const treeDensity = fbm2D(x * 0.015 + _seed * 0.5, z * 0.015 + _seed * 0.5) * 0.5 + 0.5
        if (treeDensity > 0.55) continue

        // Not too close to camera origin
        const distFromCenter = Math.sqrt(x * x + z * z)
        if (distFromCenter < 15 || distFromCenter > 140) continue

        candidates.push({ x, z, h })
      }
    }

    // Pick up to 3 herd sites from candidates, spaced apart
    const herds: { x: number; z: number }[] = []
    // Shuffle candidates deterministically using seed
    candidates.sort((a, b) => {
      const sa = simplex2D(a.x * 0.1 + _seed * 3, a.z * 0.1 + _seed * 3)
      const sb = simplex2D(b.x * 0.1 + _seed * 3, b.z * 0.1 + _seed * 3)
      return sa - sb
    })

    for (const c of candidates) {
      if (herds.length >= 3) break
      let tooClose = false
      for (const h2 of herds) {
        if (Math.sqrt((c.x - h2.x) ** 2 + (c.z - h2.z) ** 2) < 30) {
          tooClose = true
          break
        }
      }
      if (tooClose) continue
      herds.push({ x: c.x, z: c.z })
    }

    console.log(`[Wildlife] Found ${candidates.length} meadow candidates, ${herds.length} herds`)

    // Place 3-5 cows per herd
    for (const herd of herds) {
      const cowCount = 3 + Math.floor(Math.abs(simplex2D(herd.x * 0.5, herd.z * 0.5)) * 3)

      for (let i = 0; i < cowCount; i++) {
        const offsetAngle = (i / cowCount) * Math.PI * 2 +
          simplex2D(herd.x + i * 5.3, herd.z + i * 3.7) * 0.8
        const offsetDist = 2 + Math.abs(simplex2D(herd.x * 0.3 + i * 5, herd.z * 0.3 + i * 7)) * 6

        const x = herd.x + Math.cos(offsetAngle) * offsetDist
        const z = herd.z + Math.sin(offsetAngle) * offsetDist
        const h = getTerrainHeight(x, z)

        if (h < WATER_LEVEL + 1.0 || h > 28) continue
        if (getTerrainSlope(x, z) > 0.3) continue

        const scale = 0.9 + Math.abs(simplex2D(x * 0.8, z * 0.8)) * 0.3

        // Face roughly toward herd center with variation
        const toCenter = -Math.atan2(herd.z - z, herd.x - x)
        const rotation = toCenter + simplex2D(x * 0.2, z * 0.2) * Math.PI * 0.5

        instances.push({
          position: new THREE.Vector3(x, h, z),
          scale,
          rotation,
        })
      }
    }

    console.log(`[Wildlife] Placed ${instances.length} cows`)
    return instances
  }

  // ─── Cow Geometry ─────────────────────────────────────

  private createCowGeometry(): THREE.BufferGeometry {
    const parts: { geo: THREE.BufferGeometry; part: number }[] = []

    // Body — elongated barrel shape
    const body = new THREE.BoxGeometry(2.8, 1.4, 1.3, 3, 2, 2)
    body.translate(0, 1.9, 0)
    this.displaceVertices(body, 0.08, 1)
    parts.push({ geo: body, part: 0 })

    // Chest — rounder front
    const chest = new THREE.SphereGeometry(0.72, 6, 5)
    chest.scale(0.9, 1.0, 1.0)
    chest.translate(1.0, 1.95, 0)
    parts.push({ geo: chest, part: 0 })

    // Rump — rounded back
    const rump = new THREE.SphereGeometry(0.70, 6, 5)
    rump.scale(0.9, 0.95, 1.0)
    rump.translate(-1.0, 1.95, 0)
    parts.push({ geo: rump, part: 0 })

    // Udder
    const udder = new THREE.SphereGeometry(0.20, 5, 4)
    udder.translate(-0.3, 1.15, 0)
    parts.push({ geo: udder, part: 0 })

    // Neck
    const neck = new THREE.CylinderGeometry(0.32, 0.42, 0.9, 6)
    neck.rotateZ(-0.5)
    neck.translate(1.5, 2.35, 0)
    parts.push({ geo: neck, part: 1 })

    // Head
    const head = new THREE.BoxGeometry(0.85, 0.65, 0.70, 2, 2, 2)
    head.translate(2.0, 2.4, 0)
    this.displaceVertices(head, 0.04, 3)
    parts.push({ geo: head, part: 1 })

    // Muzzle
    const muzzle = new THREE.BoxGeometry(0.30, 0.38, 0.52, 1, 1, 1)
    muzzle.translate(2.42, 2.2, 0)
    this.displaceVertices(muzzle, 0.03, 5)
    parts.push({ geo: muzzle, part: 1 })

    // Ears
    for (const side of [1, -1]) {
      const ear = new THREE.ConeGeometry(0.10, 0.22, 4)
      ear.scale(0.6, 1, 1)
      ear.rotateZ(0.6)
      ear.translate(1.85, 2.82, 0.35 * side)
      parts.push({ geo: ear, part: 1 })
    }

    // Horns
    for (const side of [1, -1]) {
      const horn = new THREE.ConeGeometry(0.04, 0.28, 4)
      horn.rotateZ(-0.3)
      horn.translate(1.85, 2.92, 0.20 * side)
      parts.push({ geo: horn, part: 3 })
    }

    // Legs — 4 sturdy cylinders with upper + lower segments
    const legPositions = [
      [0.85, 0.35],   // front-right
      [0.85, -0.35],  // front-left
      [-0.85, 0.35],  // back-right
      [-0.85, -0.35], // back-left
    ]

    for (const [lx, lz] of legPositions) {
      const upper = new THREE.CylinderGeometry(0.15, 0.17, 0.75, 5)
      upper.translate(lx, 1.0, lz)
      parts.push({ geo: upper, part: 2 })

      const lower = new THREE.CylinderGeometry(0.11, 0.13, 0.65, 5)
      lower.translate(lx, 0.33, lz)
      parts.push({ geo: lower, part: 2 })
    }

    // Tail
    const tail = new THREE.CylinderGeometry(0.03, 0.05, 1.0, 4)
    tail.rotateZ(0.7)
    tail.translate(-1.7, 2.45, 0)
    parts.push({ geo: tail, part: 3 })

    // Tail tuft
    const tuft = new THREE.SphereGeometry(0.07, 4, 3)
    tuft.translate(-2.1, 2.75, 0)
    parts.push({ geo: tuft, part: 3 })

    return this.mergeWithParts(parts)
  }

  // ─── Helpers ──────────────────────────────────────────

  private displaceVertices(geo: THREE.BufferGeometry, amount: number, seed: number) {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute
    const norm = geo.getAttribute('normal') as THREE.BufferAttribute
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
      const n = Math.sin(x * 3.7 + seed) * Math.cos(z * 4.1 + seed * 0.7) * Math.sin(y * 2.3 + seed * 1.3)
      pos.setXYZ(i,
        x + norm.getX(i) * n * amount,
        y + norm.getY(i) * n * amount,
        z + norm.getZ(i) * n * amount,
      )
    }
    pos.needsUpdate = true
    geo.computeVertexNormals()
  }

  private mergeWithParts(parts: { geo: THREE.BufferGeometry; part: number }[]): THREE.BufferGeometry {
    let totalVerts = 0
    for (const { geo } of parts) {
      totalVerts += geo.getAttribute('position').count
    }

    const positions = new Float32Array(totalVerts * 3)
    const normals = new Float32Array(totalVerts * 3)
    const bodyParts = new Float32Array(totalVerts)
    const indices: number[] = []
    let vertOffset = 0

    for (const { geo, part } of parts) {
      const pos = geo.getAttribute('position') as THREE.BufferAttribute
      const norm = geo.getAttribute('normal') as THREE.BufferAttribute

      for (let i = 0; i < pos.count; i++) {
        positions[(vertOffset + i) * 3] = pos.getX(i)
        positions[(vertOffset + i) * 3 + 1] = pos.getY(i)
        positions[(vertOffset + i) * 3 + 2] = pos.getZ(i)
        normals[(vertOffset + i) * 3] = norm.getX(i)
        normals[(vertOffset + i) * 3 + 1] = norm.getY(i)
        normals[(vertOffset + i) * 3 + 2] = norm.getZ(i)
        bodyParts[vertOffset + i] = part
      }

      if (geo.index) {
        for (let i = 0; i < geo.index.count; i++) {
          indices.push(geo.index.array[i] + vertOffset)
        }
      } else {
        for (let i = 0; i < pos.count; i++) {
          indices.push(vertOffset + i)
        }
      }

      vertOffset += pos.count
    }

    const merged = new THREE.BufferGeometry()
    merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
    merged.setAttribute('aBodyPart', new THREE.Float32BufferAttribute(bodyParts, 1))
    merged.setIndex(indices)
    return merged
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  update(_dt: number, _timeOfDay: number) {
    // Animation is handled in the vertex shader via uTime uniform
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
