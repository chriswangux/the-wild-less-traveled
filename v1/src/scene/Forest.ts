import * as THREE from 'three'
import treeVert from '../shaders/tree.vert'
import treeFrag from '../shaders/tree.frag'
import { fbm2D, fbm3D, simplex3D, simplex2D } from '../utils/noise'
import { activeQuality } from '../config'
import type { SharedUniforms } from './SceneManager'

const WATER_LEVEL = 3.0
const TERRAIN_SCALE = Math.fround(0.008)
const HEIGHT_SCALE = Math.fround(55.0)

// Seed offset — set by Forest constructor from shared uniforms (fround to match GPU float32)
let _seed = Math.fround(0)

function getTerrainHeight(x: number, z: number): number {
  // Must match terrain.vert getHeight() exactly — uses Math.fround to
  // simulate GPU float32 precision at every step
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

function smoothstepCPU(a: number, b: number, x: number): number {
  const f = Math.fround
  const t = Math.max(0, Math.min(1, f(f(x - a) / f(b - a))))
  return f(f(t * t) * f(3 - f(2 * t)))
}

function getTerrainSlope(x: number, z: number): number {
  // Slope doesn't need float32 precision — it's only used for placement filtering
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

interface TreeInstance {
  position: THREE.Vector3
  scale: number
  type: number // 0=conifer, 1=deciduous, 2=bush
  rotation: number
}

export class Forest {
  private meshes: THREE.InstancedMesh[] = []

  constructor(uniforms: SharedUniforms) {
    // Sync CPU seed with GPU seed (fround to match float32)
    _seed = Math.fround(uniforms.uSeed.value)
    const instances = this.generatePlacements()

    const lodDist = activeQuality.treeLodDist

    // Split by type AND LOD band
    const byTypeAndLOD: TreeInstance[][][] = [
      [[], []], [[], []], [[], []],
    ]

    for (const inst of instances) {
      const dist = Math.sqrt(inst.position.x ** 2 + inst.position.z ** 2)
      const lod = dist < lodDist ? 0 : 1
      byTypeAndLOD[inst.type][lod].push(inst)
    }

    // High-detail geometries (near camera)
    const hiGeos = [
      this.createConiferHi(),
      this.createDeciduousHi(),
      this.createBushHi(),
    ]

    // Low-detail geometries (far from camera)
    const loGeos = [
      this.createConiferLo(),
      this.createDeciduousLo(),
      this.createBushLo(),
    ]

    const makeMaterial = () => new THREE.ShaderMaterial({
      vertexShader: treeVert,
      fragmentShader: treeFrag,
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

    for (let type = 0; type < 3; type++) {
      for (let lod = 0; lod < 2; lod++) {
        const group = byTypeAndLOD[type][lod]
        if (group.length === 0) continue

        const geo = lod === 0 ? hiGeos[type] : loGeos[type]

        // Stamp tree type into per-vertex attribute
        const typeArr = new Float32Array(geo.getAttribute('position').count)
        typeArr.fill(type)
        geo.setAttribute('aTreeType', new THREE.Float32BufferAttribute(typeArr, 1))

        const mesh = new THREE.InstancedMesh(geo, makeMaterial(), group.length)

        const dummy = new THREE.Object3D()
        for (let i = 0; i < group.length; i++) {
          const inst = group[i]
          dummy.position.copy(inst.position)
          dummy.scale.setScalar(inst.scale)
          dummy.rotation.y = inst.rotation
          dummy.updateMatrix()
          mesh.setMatrixAt(i, dummy.matrix)
        }
        mesh.instanceMatrix.needsUpdate = true
        mesh.frustumCulled = false
        this.meshes.push(mesh)
      }
    }
  }

  // ─── Placement ──────────────────────────────────────────

  private generatePlacements(): TreeInstance[] {
    const instances: TreeInstance[] = []
    const gridSize = activeQuality.treeGrid
    const halfExtent = activeQuality.treeExtent

    for (let gx = -halfExtent; gx < halfExtent; gx += gridSize) {
      for (let gz = -halfExtent; gz < halfExtent; gz += gridSize) {
        const x = gx + (simplex2D(gx * 0.7 + _seed * 3.1, gz * 0.7 + _seed * 2.7) * 0.5 + 0.5) * gridSize * 0.85
        const z = gz + (simplex2D(gx * 0.3 + 100 + _seed * 1.9, gz * 0.3 + 100 + _seed * 2.3) * 0.5 + 0.5) * gridSize * 0.85

        // Density noise
        const density = fbm2D(x * 0.015 + _seed * 0.5, z * 0.015 + _seed * 0.5, 3) * 0.5 + 0.5
        if (density < 0.32) continue

        const height = getTerrainHeight(x, z)
        const slope = getTerrainSlope(x, z)

        if (height < WATER_LEVEL + 1.5) continue
        if (height > 38) continue
        if (slope > 0.5) continue

        const distFromCenter = Math.sqrt(x * x + z * z)
        if (distFromCenter > 230) continue

        // Thin out at distance edges
        if (distFromCenter > 180 && Math.random() > 0.5) continue

        let type: number
        if (height > 30) {
          type = 0
        } else if (height < 8) {
          type = 2
        } else {
          type = simplex2D(x * 0.05, z * 0.05) > 0 ? 1 : 0
        }

        const baseScale = type === 2 ? 0.6 : type === 0 ? 1.0 : 0.9
        const scale = baseScale * (0.7 + simplex2D(x * 0.2 + 50, z * 0.2 + 50) * 0.3 + 0.3)

        instances.push({
          position: new THREE.Vector3(x, height, z),
          scale,
          type,
          rotation: simplex2D(x * 0.5, z * 0.5) * Math.PI * 2,
        })
      }
    }

    return instances
  }

  // ─── Vertex displacement for organic shapes ─────────────

  private displaceVertices(geo: THREE.BufferGeometry, amount: number, seed: number) {
    const pos = geo.getAttribute('position') as THREE.BufferAttribute
    const norm = geo.getAttribute('normal') as THREE.BufferAttribute
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i)
      // Deterministic pseudo-noise displacement along normal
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

  // ─── High-detail geometry ───────────────────────────────

  private createConiferHi(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = []

    // Trunk — tapered with slight curve
    const trunk = new THREE.CylinderGeometry(0.12, 0.35, 4, 8)
    trunk.translate(0, 2, 0)
    parts.push(trunk)

    // Root flare
    const roots = new THREE.CylinderGeometry(0.35, 0.6, 0.8, 8)
    roots.translate(0, 0.4, 0)
    this.displaceVertices(roots, 0.15, 1)
    parts.push(roots)

    // 6-tier crown — each slightly rotated and displaced for organic feel
    const tiers = [
      { r: 2.8, h: 5.5, y: 5.5 },
      { r: 2.3, h: 4.5, y: 7.2 },
      { r: 1.9, h: 3.8, y: 8.8 },
      { r: 1.4, h: 3.0, y: 10.0 },
      { r: 0.9, h: 2.2, y: 11.0 },
      { r: 0.5, h: 1.5, y: 11.8 },
    ]

    for (let i = 0; i < tiers.length; i++) {
      const t = tiers[i]
      const cone = new THREE.ConeGeometry(t.r, t.h, 10, 1)
      cone.translate(0, t.y, 0)
      // Rotate each tier slightly
      const angle = i * 0.3
      cone.rotateY(angle)
      // Displace for organic edges
      this.displaceVertices(cone, t.r * 0.12, i * 7.3)
      parts.push(cone)
    }

    // Small branch stubs
    for (let i = 0; i < 6; i++) {
      const angle = (i / 6) * Math.PI * 2
      const h = 3.5 + i * 1.2
      const stub = new THREE.CylinderGeometry(0.04, 0.08, 1.2, 4)
      stub.rotateZ(Math.PI * 0.35)
      stub.rotateY(angle)
      stub.translate(Math.cos(angle) * 0.6, h, Math.sin(angle) * 0.6)
      parts.push(stub)
    }

    return this.mergeGeometries(parts)
  }

  private createDeciduousHi(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = []

    // Main trunk
    const trunk = new THREE.CylinderGeometry(0.15, 0.45, 4, 8)
    trunk.translate(0, 2, 0)
    parts.push(trunk)

    // Root flare
    const roots = new THREE.CylinderGeometry(0.45, 0.65, 0.6, 8)
    roots.translate(0, 0.3, 0)
    this.displaceVertices(roots, 0.12, 5)
    parts.push(roots)

    // Fork into 2-3 branches
    const branches = [
      { angle: 0.4, tilt: 0.25, len: 2.5, y: 3.5 },
      { angle: 2.5, tilt: 0.3, len: 2.2, y: 3.8 },
      { angle: 4.5, tilt: 0.2, len: 1.8, y: 4.0 },
    ]

    for (const b of branches) {
      const branch = new THREE.CylinderGeometry(0.06, 0.14, b.len, 5)
      branch.translate(0, b.len / 2, 0)
      branch.rotateZ(b.tilt)
      branch.rotateY(b.angle)
      branch.translate(0, b.y, 0)
      parts.push(branch)
    }

    // Multi-lobe crown — 4-5 overlapping displaced spheres
    const lobes = [
      { x: 0, y: 6.8, z: 0, r: 2.5 },
      { x: 1.2, y: 6.2, z: 0.5, r: 2.0 },
      { x: -1.0, y: 6.5, z: -0.6, r: 1.8 },
      { x: 0.3, y: 7.5, z: -0.8, r: 1.6 },
      { x: -0.5, y: 5.8, z: 1.0, r: 1.4 },
    ]

    for (let i = 0; i < lobes.length; i++) {
      const l = lobes[i]
      const lobe = new THREE.IcosahedronGeometry(l.r, 2)
      lobe.scale(1, 0.8, 1)
      this.displaceVertices(lobe, l.r * 0.18, i * 13.7)
      lobe.translate(l.x, l.y, l.z)
      parts.push(lobe)
    }

    return this.mergeGeometries(parts)
  }

  private createBushHi(): THREE.BufferGeometry {
    const parts: THREE.BufferGeometry[] = []

    // Multi-lobe bush — 3 overlapping displaced spheres
    const lobes = [
      { x: 0, y: 1.0, z: 0, r: 1.5, sx: 1.3, sy: 0.8 },
      { x: 0.8, y: 0.8, z: 0.4, r: 1.1, sx: 1.2, sy: 0.7 },
      { x: -0.6, y: 0.9, z: -0.5, r: 1.2, sx: 1.1, sy: 0.75 },
    ]

    for (let i = 0; i < lobes.length; i++) {
      const l = lobes[i]
      const lobe = new THREE.IcosahedronGeometry(l.r, 2)
      lobe.scale(l.sx, l.sy, l.sx)
      this.displaceVertices(lobe, l.r * 0.15, i * 19.1)
      lobe.translate(l.x, l.y, l.z)
      parts.push(lobe)
    }

    // Small stem
    const stem = new THREE.CylinderGeometry(0.06, 0.1, 0.6, 5)
    stem.translate(0, 0.3, 0)
    parts.push(stem)

    return this.mergeGeometries(parts)
  }

  // ─── Low-detail geometry (LOD far) ─────────────────────

  private createConiferLo(): THREE.BufferGeometry {
    const trunk = new THREE.CylinderGeometry(0.15, 0.25, 2.5, 4)
    trunk.translate(0, 1.25, 0)
    const crown = new THREE.ConeGeometry(2.2, 8, 6)
    crown.translate(0, 7, 0)
    this.displaceVertices(crown, 0.3, 42)
    return this.mergeGeometries([trunk, crown])
  }

  private createDeciduousLo(): THREE.BufferGeometry {
    const trunk = new THREE.CylinderGeometry(0.15, 0.3, 3, 4)
    trunk.translate(0, 1.5, 0)
    const crown = new THREE.IcosahedronGeometry(2.8, 1)
    crown.scale(1, 0.8, 1)
    this.displaceVertices(crown, 0.4, 77)
    crown.translate(0, 6, 0)
    return this.mergeGeometries([trunk, crown])
  }

  private createBushLo(): THREE.BufferGeometry {
    const bush = new THREE.IcosahedronGeometry(1.4, 1)
    bush.scale(1.2, 0.7, 1.2)
    this.displaceVertices(bush, 0.2, 99)
    bush.translate(0, 0.8, 0)
    return bush
  }

  // ─── Merge utility ─────────────────────────────────────

  private mergeGeometries(geometries: THREE.BufferGeometry[]): THREE.BufferGeometry {
    let totalVerts = 0
    for (const geo of geometries) {
      totalVerts += geo.getAttribute('position').count
    }

    const positions = new Float32Array(totalVerts * 3)
    const normals = new Float32Array(totalVerts * 3)
    const indices: number[] = []

    let vertOffset = 0

    for (const geo of geometries) {
      const pos = geo.getAttribute('position') as THREE.BufferAttribute
      const norm = geo.getAttribute('normal') as THREE.BufferAttribute

      for (let i = 0; i < pos.count; i++) {
        positions[(vertOffset + i) * 3] = pos.getX(i)
        positions[(vertOffset + i) * 3 + 1] = pos.getY(i)
        positions[(vertOffset + i) * 3 + 2] = pos.getZ(i)
        normals[(vertOffset + i) * 3] = norm.getX(i)
        normals[(vertOffset + i) * 3 + 1] = norm.getY(i)
        normals[(vertOffset + i) * 3 + 2] = norm.getZ(i)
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
    merged.setIndex(indices)
    return merged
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
