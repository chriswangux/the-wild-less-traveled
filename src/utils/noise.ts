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
