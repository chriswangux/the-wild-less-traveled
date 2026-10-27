// CPU-side simplex 2D noise — matches GPU noise.glsl for tree placement
// Based on Stefan Gustavson's implementation

const F2 = 0.5 * (Math.sqrt(3) - 1)
const G2 = (3 - Math.sqrt(3)) / 6

const grad3 = [
  [1, 1], [-1, 1], [1, -1], [-1, -1],
  [1, 0], [-1, 0], [0, 1], [0, -1],
]

const perm = new Uint8Array(512)
const permMod8 = new Uint8Array(512)

// Initialize permutation table
;(function initPerm() {
  const p = new Uint8Array(256)
  for (let i = 0; i < 256; i++) p[i] = i
  // Deterministic shuffle with seed
  let seed = 42
  for (let i = 255; i > 0; i--) {
    seed = (seed * 16807 + 0) % 2147483647
    const j = seed % (i + 1)
    const tmp = p[i]
    p[i] = p[j]
    p[j] = tmp
  }
  for (let i = 0; i < 512; i++) {
    perm[i] = p[i & 255]
    permMod8[i] = perm[i] % 8
  }
})()

function dot2(g: number[], x: number, y: number): number {
  return g[0] * x + g[1] * y
}

export function simplex2D(x: number, y: number): number {
  const s = (x + y) * F2
  const i = Math.floor(x + s)
  const j = Math.floor(y + s)
  const t = (i + j) * G2
  const X0 = i - t
  const Y0 = j - t
  const x0 = x - X0
  const y0 = y - Y0

  let i1: number, j1: number
  if (x0 > y0) {
    i1 = 1; j1 = 0
  } else {
    i1 = 0; j1 = 1
  }

  const x1 = x0 - i1 + G2
  const y1 = y0 - j1 + G2
  const x2 = x0 - 1 + 2 * G2
  const y2 = y0 - 1 + 2 * G2

  const ii = i & 255
  const jj = j & 255

  let n0 = 0, n1 = 0, n2 = 0

  let t0 = 0.5 - x0 * x0 - y0 * y0
  if (t0 > 0) {
    t0 *= t0
    const gi0 = permMod8[ii + perm[jj]]
    n0 = t0 * t0 * dot2(grad3[gi0], x0, y0)
  }

  let t1 = 0.5 - x1 * x1 - y1 * y1
  if (t1 > 0) {
    t1 *= t1
    const gi1 = permMod8[ii + i1 + perm[jj + j1]]
    n1 = t1 * t1 * dot2(grad3[gi1], x1, y1)
  }

  let t2 = 0.5 - x2 * x2 - y2 * y2
  if (t2 > 0) {
    t2 *= t2
    const gi2 = permMod8[ii + 1 + perm[jj + 1]]
    n2 = t2 * t2 * dot2(grad3[gi2], x2, y2)
  }

  return 70 * (n0 + n1 + n2)
}

export function fbm2D(x: number, y: number, octaves: number = 6): number {
  let value = 0
  let amplitude = 0.5
  let frequency = 1
  for (let i = 0; i < octaves; i++) {
    value += amplitude * simplex2D(x * frequency, y * frequency)
    frequency *= 2
    amplitude *= 0.5
  }
  return value
}

// ─── 3D Simplex Noise — float32-precise CPU port of Ashima Arts GLSL noise ───
// Uses Math.fround to simulate GPU float32 precision so CPU terrain heights
// match the GPU vertex shader exactly. Without this, float64 diverges through
// permute/mod289 and 6 FBM octaves, causing trees to float above terrain.

const f = Math.fround

function mod289(x: number): number {
  return f(x - f(Math.floor(f(x * f(1.0 / 289.0))) * 289.0))
}

function permute(x: number): number {
  return mod289(f(f(f(x * 34.0) + 10.0) * x))
}

function taylorInvSqrt(r: number): number {
  return f(1.79284291400159 - f(0.85373472095314 * r))
}

// ns constants — precomputed from GLSL: ns = n_ * D.wyz - D.xzx
// where n_ = 1/7, D = vec4(0, 0.5, 1, 2)
const N_ = f(0.142857142857)
const NS_X = f(2.0 * N_)               // 0.285714
const NS_Y = f(f(0.5 * N_) - 1.0)      // -0.928571
const NS_Z = N_                          // 0.142857

function computeGrad(pp: number): [number, number, number] {
  pp = f(pp)
  const jj = f(pp - f(49.0 * Math.floor(f(pp * f(NS_Z * NS_Z)))))
  const xx = Math.floor(f(jj * NS_Z))
  const yy = Math.floor(f(jj - f(7.0 * xx)))

  const ggx = f(f(xx * NS_X) + NS_Y)
  const ggy = f(f(yy * NS_X) + NS_Y)
  const h = f(1.0 - f(Math.abs(ggx) + Math.abs(ggy)))

  const sx = f(f(Math.floor(ggx) * 2.0) + 1.0)
  const sy = f(f(Math.floor(ggy) * 2.0) + 1.0)
  // GLSL: sh = -step(h, 0.0) → -1 when h <= 0, 0 when h > 0
  const sh = h <= 0 ? -1.0 : 0.0

  const ax = f(ggx + f(sx * sh))
  const ay = f(ggy + f(sy * sh))

  const len2 = f(f(ax * ax) + f(f(ay * ay) + f(h * h)))
  const norm = taylorInvSqrt(len2)
  return [f(ax * norm), f(ay * norm), f(h * norm)]
}

export function simplex3D(vx: number, vy: number, vz: number): number {
  vx = f(vx); vy = f(vy); vz = f(vz)

  const C1 = f(1.0 / 6.0)
  const C2 = f(1.0 / 3.0)

  // Skew input space to determine simplex cell
  const s = f(f(vx + f(vy + vz)) * C2)
  let i = Math.floor(f(vx + s))
  let j = Math.floor(f(vy + s))
  let k = Math.floor(f(vz + s))

  const t = f(f(i + f(j + k)) * C1)
  const x0 = f(vx - f(i - t))
  const y0 = f(vy - f(j - t))
  const z0 = f(vz - f(k - t))

  // Simplex corner offsets — matches GLSL step(x0.yzx, x0.xyz) approach
  const gx = x0 >= y0 ? 1 : 0
  const gy = y0 >= z0 ? 1 : 0
  const gz = z0 >= x0 ? 1 : 0
  const lx = 1 - gx, ly = 1 - gy, lz = 1 - gz
  const i1x = Math.min(gx, lz), i1y = Math.min(gy, lx), i1z = Math.min(gz, ly)
  const i2x = Math.max(gx, lz), i2y = Math.max(gy, lx), i2z = Math.max(gz, ly)

  const x1 = f(f(x0 - i1x) + C1)
  const y1 = f(f(y0 - i1y) + C1)
  const z1 = f(f(z0 - i1z) + C1)
  const x2 = f(f(x0 - i2x) + C2)
  const y2 = f(f(y0 - i2y) + C2)
  const z2 = f(f(z0 - i2z) + C2)
  const x3 = f(x0 - 0.5)
  const y3 = f(y0 - 0.5)
  const z3 = f(z0 - 0.5)

  i = mod289(i); j = mod289(j); k = mod289(k)

  // Permutation hash for each simplex corner
  const p0 = permute(f(permute(f(permute(f(k)) + j)) + i))
  const p1 = permute(f(permute(f(permute(f(k + i1z)) + f(j + i1y))) + f(i + i1x)))
  const p2 = permute(f(permute(f(permute(f(k + i2z)) + f(j + i2y))) + f(i + i2x)))
  const p3 = permute(f(permute(f(permute(f(k + 1)) + f(j + 1))) + f(i + 1)))

  // Compute gradients for each corner
  const g0 = computeGrad(p0)
  const g1 = computeGrad(p1)
  const g2 = computeGrad(p2)
  const g3 = computeGrad(p3)

  // Radial attenuation kernels
  let m0 = f(0.5 - f(f(x0 * x0) + f(f(y0 * y0) + f(z0 * z0))))
  let m1 = f(0.5 - f(f(x1 * x1) + f(f(y1 * y1) + f(z1 * z1))))
  let m2 = f(0.5 - f(f(x2 * x2) + f(f(y2 * y2) + f(z2 * z2))))
  let m3 = f(0.5 - f(f(x3 * x3) + f(f(y3 * y3) + f(z3 * z3))))
  if (m0 < 0) m0 = 0; if (m1 < 0) m1 = 0
  if (m2 < 0) m2 = 0; if (m3 < 0) m3 = 0
  m0 = f(m0 * m0); m1 = f(m1 * m1)
  m2 = f(m2 * m2); m3 = f(m3 * m3)

  // Dot products of gradients with distance vectors
  const d0 = f(f(g0[0] * x0) + f(f(g0[1] * y0) + f(g0[2] * z0)))
  const d1 = f(f(g1[0] * x1) + f(f(g1[1] * y1) + f(g1[2] * z1)))
  const d2 = f(f(g2[0] * x2) + f(f(g2[1] * y2) + f(g2[2] * z2)))
  const d3 = f(f(g3[0] * x3) + f(f(g3[1] * y3) + f(g3[2] * z3)))

  return f(105.0 * f(
    f(f(m0 * m0) * d0) +
    f(f(f(m1 * m1) * d1) +
    f(f(f(m2 * m2) * d2) +
    f(f(m3 * m3) * d3)))
  ))
}

export function fbm3D(x: number, y: number, z: number, octaves: number = 6): number {
  let value = f(0)
  let amplitude = f(0.5)
  let frequency = f(1)
  for (let i = 0; i < octaves; i++) {
    value = f(value + f(amplitude * simplex3D(f(x * frequency), f(y * frequency), f(z * frequency))))
    frequency = f(frequency * 2)
    amplitude = f(amplitude * 0.5)
  }
  return value
}
