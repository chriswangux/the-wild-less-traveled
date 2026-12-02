// The terrain and turned plinth adapt ChrisWangDesign/js/portal/world.js by value.
// No portfolio or full-size valley engine is loaded by the gallery.
import * as THREE from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { lerp, mulberry32, smoothstep } from './ease'

export const LAKE = { x: -0.12, z: 0.12, rx: 0.44, rz: 0.28 }
export const FIRE = { x: 0, z: -0.205 }
export const TRAIL = [
  [0.50, 0.86], [0.44, 0.66], [0.36, 0.50], [0.30, 0.38],
  [0.33, 0.20], [0.27, 0.02], [0.15, -0.12], [0.04, -0.19],
  [0.14, -0.27], [0.26, -0.24], [0.36, -0.30], [0.33, -0.40],
]

function hash(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}
export function noise(x: number, y: number) {
  const ix = Math.floor(x), iy = Math.floor(y)
  let fx = x - ix, fy = y - iy
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy)
  return lerp(lerp(hash(ix, iy), hash(ix + 1, iy), fx), lerp(hash(ix, iy + 1), hash(ix + 1, iy + 1), fx), fy)
}
function fbm(x: number, z: number) {
  let v = 0, a = 0.5
  for (let i = 0; i < 4; i++) { v += a * noise(x, z); x *= 2.03; z *= 2.03; a *= 0.5 }
  return v
}
export const lakeDistance = (x: number, z: number) => Math.hypot((x - LAKE.x) / LAKE.rx, (z - LAKE.z) / LAKE.rz)
export function trailDistance(x: number, z: number) {
  let d = Infinity
  for (let i = 1; i < TRAIL.length; i++) {
    const [ax, az] = TRAIL[i - 1], [bx, bz] = TRAIL[i]
    const ex = bx - ax, ez = bz - az
    const t = THREE.MathUtils.clamp(((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez), 0, 1)
    d = Math.min(d, Math.hypot(x - ax - t * ex, z - az - t * ez))
  }
  return d
}
export function height(x: number, z: number) {
  let h = 0.075 + (fbm(x * 2.6 + 4, z * 2.6 + 1) - 0.5) * 0.09
    + (fbm(x * 7 + 9, z * 7) - 0.5) * 0.025
  const ridge = 1 - Math.abs(fbm(x * 4 + 2, z * 4 + 7) * 2 - 1)
  const horn = Math.hypot(x - 0.32, (z + 0.44) / 0.82)
  const bearing = Math.atan2((z + 0.44) / 0.82, x - 0.32)
  const crest = Math.max(0, 1 - horn / (0.47 + 0.09 * (0.5 + 0.5 * Math.cos(bearing * 3 - 0.7))))
  const shoulder = Math.hypot(x + 0.44, (z + 0.42) / 0.7)
  h += crest ** 1.25 * (0.80 + ridge * 0.1)
  h += (fbm(x * 12 + 4, z * 12 + 6) - 0.45) * 0.06 * crest * smoothstep(0, 0.1, horn)
  h += Math.max(0, 1 - shoulder / 0.5) ** 1.5 * (0.4 + ridge * 0.08)
  h += Math.max(0, 1 - Math.hypot(x - 0.66, z - 0.22) / 0.3) ** 2 * 0.1
  h = lerp(h, -0.1, 1 - smoothstep(0.55, 1.15, lakeDistance(x, z)))
  h = lerp(h, 0.1, 1 - smoothstep(0.08, 0.15, Math.hypot(x + 0.06, z + 0.23)))
  h -= (1 - smoothstep(0, 0.03, trailDistance(x, z))) * 0.006
  return h - smoothstep(0.86, 1, Math.hypot(x, z)) * 0.03
}

export function terrainGeometry(rings = 44, segments = 128) {
  const positions = [0, height(0, 0), 0], indices: number[] = []
  for (let i = 1; i <= rings; i++) {
    const r = (i / rings) ** 0.92
    for (let j = 0; j < segments; j++) {
      const a = j / segments * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r
      positions.push(x, height(x, z), z)
    }
  }
  const v = (i: number, j: number) => 1 + (i - 1) * segments + j % segments
  for (let j = 0; j < segments; j++) indices.push(0, v(1, j + 1), v(1, j))
  for (let i = 1; i < rings; i++) for (let j = 0; j < segments; j++) {
    indices.push(v(i, j), v(i, j + 1), v(i + 1, j), v(i, j + 1), v(i + 1, j + 1), v(i + 1, j))
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

export function wallGeometry() {
  const positions: number[] = [], indices: number[] = []
  const segments = 128, rows = 8
  for (let j = 0; j <= segments; j++) {
    const a = j / segments * Math.PI * 2, x = Math.cos(a), z = Math.sin(a)
    for (let i = 0; i <= rows; i++) positions.push(x, lerp(height(x, z), -0.23, i / rows), z)
  }
  for (let j = 0; j < segments; j++) for (let i = 0; i < rows; i++) {
    const a = j * (rows + 1) + i, b = a + 1, c = a + rows + 1
    indices.push(a, c, b, b, c, c + 1)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

export function plinthGeometry() {
  const profile = [
    [0, -0.22], [1, -0.22], [1.052, -0.23], [1.075, -0.25],
    [1.08, -0.27], [1.068, -0.28], [1.068, -0.36],
    [1.08, -0.37], [1.07, -0.39], [1.04, -0.40], [0, -0.40],
  ]
  return new THREE.LatheGeometry(profile.reverse().map(([x, y]) => new THREE.Vector2(x, y)), 128)
}

export function waterGeometry() {
  const g = new THREE.PlaneGeometry(LAKE.rx * 2.5, LAKE.rz * 2.5, 48, 32)
  g.rotateX(-Math.PI / 2)
  g.translate(LAKE.x, 0, LAKE.z)
  const p = g.getAttribute('position'), depth = new Float32Array(p.count)
  for (let i = 0; i < p.count; i++) depth[i] = -height(p.getX(i), p.getZ(i))
  g.setAttribute('aDepth', new THREE.BufferAttribute(depth, 1))
  return g
}

export function treeGeometry() {
  const parts: THREE.BufferGeometry[] = []
  const trunk = new THREE.CylinderGeometry(0.025, 0.04, 0.22, 6)
  trunk.translate(0, 0.11, 0)
  parts.push(trunk.toNonIndexed())
  trunk.dispose()
  for (const [k, [b, t, w]] of [[0.12, 0.62, 0.30], [0.36, 0.84, 0.24], [0.58, 1, 0.17]].entries()) {
    const profile = [[0.0001, t], [w * 0.32, t - (t - b) * 0.42], [w, b + 0.01], [w * 0.78, b + 0.04], [0.0001, b + 0.06]]
    const lathe = new THREE.LatheGeometry(profile.reverse().map(([x, y]) => new THREE.Vector2(x, y)), 9, k * 0.6)
    const g = lathe.toNonIndexed(), p = g.getAttribute('position')
    lathe.dispose()
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), z = p.getZ(i), y = p.getY(i)
      const skirt = 1 - Math.min(1, (y - b) / (t - b))
      const s = lerp(1, 0.86 + 0.14 * Math.cos((Math.atan2(z, x) - k * 0.6) * 9), skirt)
      p.setXYZ(i, x * s, y, z * s)
    }
    parts.push(g)
  }
  const g = mergeGeometries(parts)!
  parts.forEach(p => p.dispose())
  const p = g.getAttribute('position'), colors = new Float32Array(p.count * 3)
  for (let i = 0; i < p.count; i++) colors.fill(0.65 + p.getY(i) * 0.35, i * 3, i * 3 + 3)
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  g.computeVertexNormals()
  return g
}

export function treePlacements() {
  const r = mulberry32(7), trees: { x: number; y: number; z: number; size: number; angle: number; tint: number }[] = []
  for (let attempt = 0; trees.length < 110 && attempt < 12000; attempt++) {
    const a = r() * Math.PI * 2, radius = Math.sqrt(r()) * 0.94
    const x = Math.cos(a) * radius, z = Math.sin(a) * radius, y = height(x, z)
    if (y < 0.035 || y > 0.48 || lakeDistance(x, z) < 1 || trailDistance(x, z) < 0.035) continue
    if (Math.hypot(x - FIRE.x, z - FIRE.z) < 0.15 || (z > 0.45 && Math.abs(x - 0.1) < 0.4)) continue
    const slope = Math.hypot(height(x + 0.01, z) - height(x - 0.01, z), height(x, z + 0.01) - height(x, z - 0.01)) / 0.02
    if (slope > 1.5 || fbm(x * 3.2 + 11, z * 3.2 + 5) < 0.42 + r() * 0.1) continue
    if (trees.some(t => Math.hypot(t.x - x, t.z - z) < 0.035)) continue
    trees.push({ x, y: y - 0.003, z, size: 0.09 + r() * 0.08, angle: r() * Math.PI * 2, tint: 0.72 + r() * 0.28 })
  }
  return trees
}

export function canoeGeometry() {
  const g = new THREE.SphereGeometry(1, 24, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)
  const p = g.getAttribute('position')
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    p.setXYZ(i, x * 0.095, y * 0.022 + (y > -0.05 ? x * x * 0.014 : 0), z * 0.022 * Math.max(0, 1 - x * x) ** 0.35)
  }
  g.computeVertexNormals()
  return g
}
