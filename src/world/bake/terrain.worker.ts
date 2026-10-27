/**
 * Terrain bake worker — the world's land, built once per seed, off the main thread.
 *
 *  1. base relief: domain-warped ridged multifractal mountains around a glacial valley with a lake
 *     basin, a hero peak to the north, rolling moraine on the valley floor (eRes², ~8 m cells);
 *  2. hydraulic erosion: particle droplets (after Beyer 2015 / Lague 2019) carve gullies and
 *     deposit fans; flow and deposition are recorded for the ecology;
 *  3. thermal erosion: material above the talus angle slides, giving scree aprons;
 *  4. upsampled to res² with Catmull-Rom plus a little altitude-weighted detail;
 *  5. ecology (flow, deposition, moisture, forest) and scattering of every tree, rock, log and
 *     fern, the deer's meadow and the campfire's shore — all deterministic from the seed.
 *
 * Coordinates: x east, z south, y up, metres; a world square of side `world` centred on the lake.
 * Texel convention (shared with sl:terrain/heightfield): texel i's centre is (i + 0.5)·cell − world/2.
 */

import { layTrails, type Trail, type TrailFeature } from './trails'
export type { Trail, TrailFeature } from './trails'

export interface BakeRequest {
  seed: number
  world: number
  res: number
  eRes: number
  droplets: number
  treeSpacing: number
}

export interface BakeResult {
  res: number
  eRes: number
  world: number
  height: Float32Array
  /** eRes² RGBA8: flow, deposition, moisture, forest */
  eco: Uint8Array
  /** eRes² R8: horizon-based ambient occlusion (1 = open sky) */
  ao: Uint8Array
  /** per tree (8): x, y, z, scale, rotY, variant, hue, crowding */
  trees: Float32Array
  /** per rock (8): x, y, z, scale, rotY, variant, tiltX, tiltZ */
  rocks: Float32Array
  /** per log (8): x, y, z, length, rotY, radius, root (1 = a tree root across a trail), 0 */
  logs: Float32Array
  /** per fern (8): x, y, z, scale, rotY, hue, 0, 0 */
  ferns: Float32Array
  /** deer meadow: x, z, radius */
  meadow: [number, number, number]
  /** campfire: x, y, z */
  fire: [number, number, number]
  /** hiking trails (trails.ts): named centrelines, and the tread mask the ground shaders read */
  trails: Trail[]
  trailMask: Uint8Array
  trailMaskSize: [number, number]
  trailRect: [number, number, number, number]
  /** junctions, ends, cairns, fords, switchbacks, braids and the camp clearing */
  trailFeatures: TrailFeature[]
  ms: { relief: number; erosion: number; upsample: number; scatter: number; trails: number }
}

// ── deterministic noise ──────────────────────────────────────────────────────
let SEED = 0
function hash2(ix: number, iz: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(SEED, 2246822519)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  h ^= h >>> 16
  return (h >>> 0) / 4294967295
}
function vnoise(x: number, z: number): number {
  const ix = Math.floor(x), iz = Math.floor(z)
  const fx = x - ix, fz = z - iz
  const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10)
  const uz = fz * fz * fz * (fz * (fz * 6 - 15) + 10)
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1)
  return (a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz) * 2 - 1
}
function fbm(x: number, z: number, oct: number): number {
  let s = 0, a = 0.5, n = 0
  for (let i = 0; i < oct; i++) {
    s += a * vnoise(x, z); n += a
    const nx = 0.8 * x - 0.6 * z, nz = 0.6 * x + 0.8 * z
    x = nx * 2.03 + 17.1; z = nz * 2.03 - 9.7; a *= 0.5
  }
  return s / n
}
function ridged(x: number, z: number, oct: number): number {
  let s = 0, a = 0.5, w = 1, n = 0
  for (let i = 0; i < oct; i++) {
    let r = 1 - Math.abs(vnoise(x, z))
    r *= r
    s += r * a * w; n += a
    w = Math.min(1, Math.max(0, r * 1.6))
    const nx = 0.8 * x - 0.6 * z, nz = 0.6 * x + 0.8 * z
    x = nx * 2.1 + 3.3; z = nz * 2.1 + 41.7; a *= 0.5
  }
  return s / n
}
const sstep = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t) }
function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296 }
}

// ── relief ───────────────────────────────────────────────────────────────────
/** face normal angle (radians, x→z) and reach (km) of the hero horn's four cirque walls. One
 *  arête points at the camera (south, ≈1.62 rad), so dawn lights one face and leaves the other. */
const HORN_FACES: [number, number][] = [[0.86, 0.5], [2.4, 0.56], [3.95, 0.62], [5.35, 0.54]]
function horn(kx: number, kz: number): number {
  const qx = kx - 0.18, qz = kz + 1.3
  // the arêtes wander a little, so the horn is not a machined pyramid
  const wob = fbm(qx * 6 + 4.1, qz * 6 - 7.3, 3) * 0.06
  let d = 0
  for (const [a, s] of HORN_FACES) d = Math.max(d, (Math.cos(a) * qx + Math.sin(a) * qz) / s + wob)
  const pyramid = Math.pow(Math.max(0, 1 - d), 1.7)
  const skirt = Math.exp(-((qx * qx) / 0.11 + (qz * qz) / 0.14))
  return pyramid * 0.82 + skirt * 0.3
}
function relief(x: number, z: number): number {
  const kx = x / 1000, kz = z / 1000
  const wx = fbm(kx * 0.7 + 11.3, kz * 0.7 - 4.1, 3) * 0.3
  const wz = fbm(kx * 0.7 - 37.9, kz * 0.7 + 21.6, 3) * 0.3
  const qx = kx + wx, qz = kz + wz
  // the valley opens to the south (behind the camera) and closes in a cirque to the north
  const vr = Math.hypot(qx, qz < 0 ? qz * 1.1 : qz * 0.75)
  const ring = sstep(0.34, 1.3, vr)
  const rid = ridged(qx * 1.3 + 5.0, qz * 1.3 - 2.0, 7)
  const big = fbm(qx * 0.45 + 2.0, qz * 0.45 + 8.0, 3)
  let h = Math.pow(ring, 1.3) * (260 + 480 * rid + 150 * big)
  // hero peak NNE across the lake: a glacier-carved horn — concave faces meeting in sharp arêtes
  h += horn(kx, kz) * (470 + 160 * rid)
  h += Math.exp(-(((kx + 0.95) ** 2) / 0.12 + ((kz + 0.55) ** 2) / 0.2)) * 170 * (0.6 + rid)
  h += Math.exp(-(((kx - 1.0) ** 2) / 0.1 + ((kz + 0.2) ** 2) / 0.35)) * 120 * (0.5 + rid)
  // valley floor: moraine hummocks rising gently away from the lake
  const r = Math.hypot(kx, kz)
  h += (1 - ring) * (fbm(kx * 6 + 3.1, kz * 6 - 2.2, 4) * 5 + 24 * sstep(0.14, 0.55, r))
  // lake basin with a lobed shoreline
  const ang = Math.atan2(kz, kx)
  const lobe = 0.215 * (1 + 0.2 * Math.sin(ang * 2 + 0.7) + 0.12 * Math.sin(ang * 3 - 1.3) + 0.14 * fbm(kx * 9, kz * 9, 2))
  const lr = Math.hypot(kx, kz * 1.2) / lobe
  h -= 28 * Math.pow(1 - sstep(0.0, 1.0, lr), 1.5) + 4 * (1 - sstep(0.8, 1.15, lr))
  return h + 3
}

// ── hydraulic erosion (droplets) ─────────────────────────────────────────────
function erode(H: Float32Array, N: number, drops: number, rand: () => number, flow: Float32Array, dep: Float32Array) {
  const S = 1 / 800 // normalised height, like the reference implementation
  for (let i = 0; i < H.length; i++) H[i] *= S
  const inertia = 0.05, capacityK = 4, minSlope = 0.01, depositK = 0.3, erodeK = 0.3, evap = 0.015, gravity = 4, life = 48
  const R = 2
  const bOff: number[] = [], bW: number[] = []
  let wsum = 0
  for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
    const d = Math.hypot(dx, dz)
    if (d <= R) { bOff.push(dz * N + dx); const w = 1 - d / (R + 0.5); bW.push(w); wsum += w }
  }
  for (let i = 0; i < bW.length; i++) bW[i] /= wsum
  const g = [0, 0, 0], g2 = [0, 0, 0]
  const gradAt = (px: number, pz: number, out: number[]) => {
    const ix = px | 0, iz = pz | 0, fx = px - ix, fz = pz - iz, i = iz * N + ix
    const a = H[i], b = H[i + 1], c = H[i + N], d = H[i + N + 1]
    out[0] = (b - a) * (1 - fz) + (d - c) * fz
    out[1] = (c - a) * (1 - fx) + (d - b) * fx
    out[2] = a * (1 - fx) * (1 - fz) + b * fx * (1 - fz) + c * (1 - fx) * fz + d * fx * fz
  }
  for (let n = 0; n < drops; n++) {
    let px = 3 + rand() * (N - 7), pz = 3 + rand() * (N - 7)
    let dx = 0, dz = 0, speed = 1, water = 1, sed = 0
    for (let step = 0; step < life; step++) {
      const ix = px | 0, iz = pz | 0, ci = iz * N + ix
      const fx = px - ix, fz = pz - iz
      gradAt(px, pz, g)
      dx = dx * inertia - g[0] * (1 - inertia)
      dz = dz * inertia - g[1] * (1 - inertia)
      const len = Math.hypot(dx, dz)
      if (len < 1e-9) break
      dx /= len; dz /= len
      px += dx; pz += dz
      if (px < 3 || pz < 3 || px > N - 4 || pz > N - 4) break
      gradAt(px, pz, g2)
      const dh = g2[2] - g[2]
      const cap = Math.max(-dh, minSlope) * speed * water * capacityK
      flow[ci] += water
      if (sed > cap || dh > 0) {
        const amt = dh > 0 ? Math.min(dh, sed) : (sed - cap) * depositK
        sed -= amt
        H[ci] += amt * (1 - fx) * (1 - fz); H[ci + 1] += amt * fx * (1 - fz)
        H[ci + N] += amt * (1 - fx) * fz; H[ci + N + 1] += amt * fx * fz
        dep[ci] += amt
      } else {
        const amt = Math.min((cap - sed) * erodeK, -dh)
        for (let k = 0; k < bOff.length; k++) {
          const take = amt * bW[k]
          H[ci + bOff[k]] -= take
          sed += take
        }
      }
      speed = Math.sqrt(Math.max(0, speed * speed + dh * gravity))
      water *= 1 - evap
    }
  }
  for (let i = 0; i < H.length; i++) H[i] /= S
}

/** talus creep. Soft valley sediments rest at 34°; the high bedrock holds cliffs up to ~62°, so
 *  thermal erosion builds scree aprons below the walls instead of melting the peaks into cones. */
function thermal(H: Float32Array, N: number, cell: number, iters: number, world: number) {
  const talus = new Float32Array(H.length)
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
    const i = z * N + x
    const wx = (x + 0.5) * cell - world / 2, wz = (z + 0.5) * cell - world / 2
    const hard = sstep(140, 420, H[i]) * (0.65 + 0.35 * sstep(-0.3, 0.3, fbm(wx / 260 + 9.1, wz / 260 - 4.4, 3)))
    talus[i] = Math.tan(((34 + 28 * hard) * Math.PI) / 180) * cell
  }
  const D = new Float32Array(H.length)
  for (let it = 0; it < iters; it++) {
    D.fill(0)
    for (let z = 1; z < N - 1; z++) for (let x = 1; x < N - 1; x++) {
      const i = z * N + x, h = H[i], t = talus[i]
      for (const j of [i - 1, i + 1, i - N, i + N]) {
        const d = h - H[j]
        if (d > t) { const m = (d - t) * 0.12; D[i] -= m; D[j] += m }
      }
    }
    for (let i = 0; i < H.length; i++) H[i] += D[i]
  }
}

/** horizon-based ambient occlusion over the final field: for 8 azimuths, the steepest horizon
 *  within ~600 m, cosine-weighted. Gullies, couloirs and the feet of walls darken; ridges stay open. */
function bakeAO(out: Float32Array, res: number, world: number, aoRes: number): Uint8Array {
  const ao = new Uint8Array(aoRes * aoRes)
  const cell = world / res, step = res / aoRes
  const dirs: [number, number][] = []
  for (let k = 0; k < 8; k++) { const a = (k + 0.5) * Math.PI / 4; dirs.push([Math.cos(a), Math.sin(a)]) }
  const dist: number[] = []
  for (let s = 1.5, i = 0; i < 14; i++, s *= 1.42) dist.push(s)
  const hAt = (x: number, z: number) => out[Math.min(res - 1, Math.max(0, z | 0)) * res + Math.min(res - 1, Math.max(0, x | 0))]
  for (let z = 0; z < aoRes; z++) for (let x = 0; x < aoRes; x++) {
    const cx = (x + 0.5) * step, cz = (z + 0.5) * step
    const h0 = hAt(cx, cz) + 0.5
    let occ = 0
    for (const [dx, dz] of dirs) {
      let best = 0
      for (const s of dist) {
        const t = (hAt(cx + dx * s, cz + dz * s) - h0) / (s * cell)
        if (t > best) best = t
      }
      occ += 1 - 1 / Math.sqrt(1 + best * best) // sin(horizon elevation)
    }
    occ /= dirs.length
    ao[z * aoRes + x] = Math.round(Math.max(0, Math.min(1, 1 - occ * 1.25)) * 255)
  }
  return ao
}

function blur(src: Float32Array, N: number, passes: number): Float32Array {
  let a = Float32Array.from(src), b = new Float32Array(src.length)
  for (let p = 0; p < passes; p++) {
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      const i = z * N + x
      const l = x > 0 ? a[i - 1] : a[i], r = x < N - 1 ? a[i + 1] : a[i]
      const u = z > 0 ? a[i - N] : a[i], d = z < N - 1 ? a[i + N] : a[i]
      b[i] = (a[i] * 4 + l + r + u + d) / 8
    }
    const t = a; a = b; b = t
  }
  return a
}

function cubic(p0: number, p1: number, p2: number, p3: number, t: number) {
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)))
}

function bake(req: BakeRequest): BakeResult {
  SEED = Math.floor(req.seed * 7919) | 0
  const t0 = performance.now()
  const { world, res, eRes } = req
  const cellE = world / eRes
  const H = new Float32Array(eRes * eRes)
  for (let z = 0; z < eRes; z++) for (let x = 0; x < eRes; x++) {
    H[z * eRes + x] = relief((x + 0.5) * cellE - world / 2, (z + 0.5) * cellE - world / 2)
  }
  const t1 = performance.now()
  const flow = new Float32Array(eRes * eRes), dep = new Float32Array(eRes * eRes)
  erode(H, eRes, req.droplets, rng(SEED ^ 0x9e3779b9), flow, dep)
  thermal(H, eRes, cellE, 12, world)
  const t2 = performance.now()

  // upsample with Catmull-Rom, plus altitude-weighted detail the erosion grid can't hold
  const out = new Float32Array(res * res)
  const cell = world / res
  const at = (x: number, z: number) => H[Math.min(eRes - 1, Math.max(0, z)) * eRes + Math.min(eRes - 1, Math.max(0, x))]
  for (let z = 0; z < res; z++) {
    const ez = ((z + 0.5) * cell) / cellE - 0.5
    const iz = Math.floor(ez), tz = ez - iz
    for (let x = 0; x < res; x++) {
      const ex = ((x + 0.5) * cell) / cellE - 0.5
      const ix = Math.floor(ex), tx = ex - ix
      const r0 = cubic(at(ix - 1, iz - 1), at(ix, iz - 1), at(ix + 1, iz - 1), at(ix + 2, iz - 1), tx)
      const r1 = cubic(at(ix - 1, iz), at(ix, iz), at(ix + 1, iz), at(ix + 2, iz), tx)
      const r2 = cubic(at(ix - 1, iz + 1), at(ix, iz + 1), at(ix + 1, iz + 1), at(ix + 2, iz + 1), tx)
      const r3 = cubic(at(ix - 1, iz + 2), at(ix, iz + 2), at(ix + 1, iz + 2), at(ix + 2, iz + 2), tx)
      let h = cubic(r0, r1, r2, r3, tz)
      const wx = (x + 0.5) * cell - world / 2, wz = (z + 0.5) * cell - world / 2
      const hi = sstep(30, 240, h)
      h += fbm(wx / 34, wz / 34, 3) * (0.5 + 4 * hi) + (ridged(wx / 85, wz / 85, 3) - 0.5) * 9 * hi
      // couloirs: ridged noise stretched down the fall line, cut into steep high ground
      const gx = (at(ix + 1, iz) - at(ix - 1, iz)) / (2 * cellE), gz = (at(ix, iz + 1) - at(ix, iz - 1)) / (2 * cellE)
      const g = Math.hypot(gx, gz)
      const steep = sstep(0.45, 1.1, g) * sstep(120, 380, h)
      if (steep > 0.001) {
        const ux = gx / g, uz = gz / g
        const along = wx * ux + wz * uz, across = -wx * uz + wz * ux
        const c = ridged(across / 26 + 3.7, along / 140 - 1.9, 3)
        h -= (c * c) * 16 * steep
        h += (ridged(wx / 44 + 8.2, wz / 44 - 2.6, 2) - 0.5) * 6 * steep
      }
      out[z * res + x] = h
    }
  }
  const ao = bakeAO(out, res, world, eRes)
  const t3 = performance.now()

  // ── ecology at eRes ──
  const fl = blur(flow, eRes, 2), dp = blur(dep, eRes, 2)
  let fMax = 0, dMax = 0
  for (let i = 0; i < fl.length; i++) { fMax = Math.max(fMax, Math.log1p(fl[i])); dMax = Math.max(dMax, dp[i]) }
  const eco = new Uint8Array(eRes * eRes * 4)
  const slopeAt = (x: number, z: number) => {
    const xl = Math.max(0, x - 1), xr = Math.min(eRes - 1, x + 1), zu = Math.max(0, z - 1), zd = Math.min(eRes - 1, z + 1)
    const gx = (H[z * eRes + xr] - H[z * eRes + xl]) / ((xr - xl) * cellE)
    const gz = (H[zd * eRes + x] - H[zu * eRes + x]) / ((zd - zu) * cellE)
    return Math.hypot(gx, gz)
  }
  for (let z = 0; z < eRes; z++) for (let x = 0; x < eRes; x++) {
    const i = z * eRes + x, h = H[i]
    const wx = (x + 0.5) * cellE - world / 2, wz = (z + 0.5) * cellE - world / 2
    const f = Math.log1p(fl[i]) / Math.max(fMax, 1e-6)
    const d = Math.min(1, Math.pow(dp[i] / Math.max(dMax * 0.25, 1e-9), 0.6))
    const shore = 1 - sstep(0, 6, h)
    const moist = Math.min(1, f * 1.3 + shore * 0.8 + (1 - sstep(10, 120, h)) * 0.25)
    const sl = slopeAt(x, z)
    const treeline = 1 - sstep(320, 440, h + fbm(wx / 120, wz / 120, 2) * 50)
    const clearing = sstep(-0.16, 0.14, fbm(wx / 240 + 7.7, wz / 240 - 3.1, 3))
    const forest = Math.max(0, Math.min(1, (1 - sstep(0.6, 1.0, sl)) * treeline * sstep(1.4, 4, h) * clearing))
    eco[i * 4] = Math.round(f * 255)
    eco[i * 4 + 1] = Math.round(d * 255)
    eco[i * 4 + 2] = Math.round(moist * 255)
    eco[i * 4 + 3] = Math.round(forest * 255)
  }

  // ── scattering ──
  const t4 = performance.now()
  const rand = rng(SEED ^ 0x51ed270b)
  const hAt = (wx: number, wz: number) => {
    const fx = (wx / world + 0.5) * res - 0.5, fz = (wz / world + 0.5) * res - 0.5
    const ix = Math.max(0, Math.min(res - 2, Math.floor(fx))), iz = Math.max(0, Math.min(res - 2, Math.floor(fz)))
    const tx = Math.min(1, Math.max(0, fx - ix)), tz = Math.min(1, Math.max(0, fz - iz))
    const i = iz * res + ix
    return (out[i] * (1 - tx) + out[i + 1] * tx) * (1 - tz) + (out[i + res] * (1 - tx) + out[i + res + 1] * tx) * tz
  }
  const ecoAt = (wx: number, wz: number, c: number) => {
    const x = Math.max(0, Math.min(eRes - 1, Math.floor((wx / world + 0.5) * eRes)))
    const z = Math.max(0, Math.min(eRes - 1, Math.floor((wz / world + 0.5) * eRes)))
    return eco[(z * eRes + x) * 4 + c] / 255
  }
  const slopeW = (wx: number, wz: number) => {
    const e = 3
    return Math.hypot(hAt(wx + e, wz) - hAt(wx - e, wz), hAt(wx, wz + e) - hAt(wx, wz - e)) / (2 * e)
  }

  // campfire: the flattest dry spot on the near (south) shore
  let fire: [number, number, number] = [40, 2, 230]
  let best = 1e9
  for (let n = 0; n < 2400; n++) {
    const a = Math.PI * (0.3 + rand() * 0.4), rr = 180 + rand() * 160
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr
    const h = hAt(x, z)
    if (h < 1.8 || h > 8) continue
    const s = slopeW(x, z) + Math.abs(h - 3.5) * 0.02 + Math.abs(a - Math.PI * 0.5) * 0.05
    if (s < best) { best = s; fire = [x, h, z] }
  }
  // meadow: an open, gentle patch near the shore, to one side of the camera's view
  let meadow: [number, number, number] = [-120, 260, 40]
  best = 1e9
  for (let n = 0; n < 2400; n++) {
    const a = Math.PI * (0.05 + rand() * 0.9), rr = 200 + rand() * 260
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr
    const h = hAt(x, z)
    if (h < 2) continue
    const d = Math.hypot(x - fire[0], z - fire[2])
    const s = slopeW(x, z) + Math.abs(d - 130) * 0.003 + (z < fire[2] - 40 ? 0 : 0.5)
    if (s < best) { best = s; meadow = [x, z, 45] }
  }
  // keep the fire's surroundings and the camera's foreground open
  const openAt = (x: number, z: number) => {
    const df = Math.hypot(x - fire[0], z - fire[2])
    const dm = Math.hypot(x - meadow[0], z - meadow[1])
    return Math.min(sstep(14, 40, df), sstep(meadow[2] * 0.6, meadow[2] * 1.2, dm))
  }

  const trees: number[] = []
  const sp = req.treeSpacing
  const span = 1950
  for (let gz = -span; gz < span; gz += sp) for (let gx = -span; gx < span; gx += sp) {
    const x = gx + (rand() - 0.5) * sp * 0.95, z = gz + (rand() - 0.5) * sp * 0.95
    const forest = ecoAt(x, z, 3) * openAt(x, z)
    const clump = 0.6 + 0.5 * fbm(x / 40 + 1.3, z / 40 - 8.1, 2)
    if (rand() > forest * clump * 1.3) continue
    const h = hAt(x, z)
    if (h < 1.2) continue
    const moist = ecoAt(x, z, 2)
    // species by ecology: 0-2 conifers, 3-4 deciduous, 5-6 birch, 7 snag
    const r = rand()
    let v: number
    const birchP = moist * (1 - sstep(40, 150, h)) * 0.5
    const decidP = (1 - sstep(50, 200, h)) * 0.35
    if (h > 300 && r < 0.07) v = 7
    else if (r < birchP) v = 5 + (rand() < 0.5 ? 0 : 1)
    else if (r < birchP + decidP) v = 3 + (rand() < 0.5 ? 0 : 1)
    else v = Math.floor(rand() * 3)
    const tl = 1 - sstep(220, 430, h) * 0.55
    const scale = (0.7 + rand() * 0.55) * tl
    trees.push(x, h, z, scale, rand() * Math.PI * 2, v, rand(), Math.min(1, forest * clump))
  }

  const rocks: number[] = []
  for (let n = 0; n < 16000 && rocks.length < 1400 * 8; n++) {
    const a = rand() * Math.PI * 2, rr = Math.sqrt(rand()) * 1500
    const x = Math.cos(a) * rr, z = Math.sin(a) * rr
    const h = hAt(x, z)
    if (h < -1) continue
    const dpst = ecoAt(x, z, 1), sl = slopeW(x, z)
    const shore = 1 - sstep(0, 2.5, Math.abs(h - 0.5))
    const near = 1 - sstep(60, 400, Math.hypot(x - fire[0], z - fire[2]))
    const p = dpst * 0.5 + sstep(0.35, 0.8, sl) * 0.35 + shore * 0.6 + near * 0.15 + 0.02
    if (rand() > p) continue
    const big = rand()
    const s = big > 0.95 ? 2.5 + rand() * 4 : 0.3 + rand() * 1.2
    rocks.push(x, h - s * 0.3, z, s, rand() * Math.PI * 2, Math.floor(rand() * 4), (rand() - 0.5) * 0.5, (rand() - 0.5) * 0.5)
  }
  // a ring of stones around the fire
  for (let k = 0; k < 9; k++) {
    const a = (k / 9) * Math.PI * 2
    const x = fire[0] + Math.cos(a) * 1.05, z = fire[2] + Math.sin(a) * 1.05
    rocks.push(x, hAt(x, z) - 0.05, z, 0.32 + rand() * 0.08, rand() * 6.28, Math.floor(rand() * 4), 0, 0)
  }

  const logs: number[] = []
  for (let n = 0; n < 5000 && logs.length < 80 * 8; n++) {
    const x = (rand() - 0.5) * 1000, z = (rand() - 0.5) * 1000
    const h = hAt(x, z)
    if (h < 2 || ecoAt(x, z, 3) < 0.35 || slopeW(x, z) > 0.45) continue
    logs.push(x, h + 0.1, z, 4 + rand() * 7, rand() * Math.PI * 2, 0.18 + rand() * 0.2, 0, 0)
  }
  // a seat log by the fire
  {
    const a = Math.atan2(fire[2], fire[0])
    const x = fire[0] + Math.cos(a) * 3.2, z = fire[2] + Math.sin(a) * 3.2
    logs.push(x, hAt(x, z) + 0.3, z, 3.6, -a, 0.3, 0, 0)
  }

  const ferns: number[] = []
  for (let n = 0; n < 60000 && ferns.length < 6000 * 8; n++) {
    const x = (rand() - 0.5) * 1100, z = (rand() - 0.5) * 1100
    const h = hAt(x, z)
    if (h < 1.5) continue
    const p = ecoAt(x, z, 3) * 0.65 + ecoAt(x, z, 2) * 0.35
    if (rand() > p * p) continue
    if (slopeW(x, z) > 0.6) continue
    ferns.push(x, h, z, 0.6 + rand() * 0.7, rand() * Math.PI * 2, rand(), 0, 0)
  }
  const t5 = performance.now()
  // trails go in last, so the forest above is exactly the forest without them, minus the cleared tread
  const tr = layTrails({ world, res, eRes, out, eco, fire, meadow, trees, rocks, logs, ferns })
  fire[1] = hAt(fire[0], fire[2])
  const t6 = performance.now()

  return {
    res, eRes, world, height: out, eco, ao,
    trees: new Float32Array(tr.trees), rocks: new Float32Array(tr.rocks), logs: new Float32Array(tr.logs), ferns: new Float32Array(tr.ferns),
    meadow, fire,
    trails: tr.trails, trailMask: tr.mask, trailMaskSize: tr.maskSize, trailRect: tr.rect, trailFeatures: tr.features,
    ms: { relief: t1 - t0, erosion: t2 - t1, upsample: t3 - t2, scatter: t5 - t4, trails: t6 - t5 },
  }
}

self.onmessage = (e: MessageEvent<BakeRequest>) => {
  const r = bake(e.data)
  ;(self as unknown as Worker).postMessage(r, [r.height.buffer, r.eco.buffer, r.ao.buffer, r.trees.buffer, r.rocks.buffer, r.logs.buffer, r.ferns.buffer, r.trailMask.buffer, ...r.trails.map((t) => t.points.buffer)])
}
