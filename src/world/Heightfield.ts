/**
 * The baked land as the CPU and GPU both see it: one Float32 texture (height + normal) and one
 * RGBA8 ecology texture, with CPU twins that use the exact texel convention of
 * sl:terrain/heightfield so props sit on the ground the shader draws.
 */
import * as THREE from 'three'
import type { BakeResult } from './bake/terrain.worker'

export class Heightfield {
  readonly world: number
  readonly res: number
  readonly eRes: number
  readonly height: Float32Array
  readonly eco: Uint8Array
  /** RGBA32F: height, normal.x, normal.y, normal.z */
  readonly texture: THREE.DataTexture
  /** RGBA8 linear: flow, deposition, moisture, forest */
  readonly ecoTexture: THREE.DataTexture
  /** R8 linear: baked horizon ambient occlusion */
  readonly aoTexture: THREE.DataTexture
  /** R32F linear twin of the height, for one-fetch marching (terrain shadows) */
  readonly heightLinear: THREE.DataTexture
  /** per 64 m leaf: min, max height — for CDLOD bounds */
  readonly leafMinMax: Float32Array
  readonly leafCount: number

  constructor(b: BakeResult) {
    this.world = b.world
    this.res = b.res
    this.eRes = b.eRes
    this.height = b.height
    this.eco = b.eco
    const N = b.res, cell = b.world / N
    const data = new Float32Array(N * N * 4)
    const H = b.height
    for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) {
      const i = z * N + x
      const l = H[z * N + Math.max(0, x - 1)], r = H[z * N + Math.min(N - 1, x + 1)]
      const u = H[Math.max(0, z - 1) * N + x], d = H[Math.min(N - 1, z + 1) * N + x]
      const nx = (l - r) / (2 * cell), nz = (u - d) / (2 * cell)
      const inv = 1 / Math.hypot(nx, 1, nz)
      data[i * 4] = H[i]
      data[i * 4 + 1] = nx * inv
      data[i * 4 + 2] = inv
      data[i * 4 + 3] = nz * inv
    }
    this.texture = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.FloatType)
    this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter
    this.texture.needsUpdate = true
    this.ecoTexture = new THREE.DataTexture(b.eco as Uint8Array<ArrayBuffer>, b.eRes, b.eRes, THREE.RGBAFormat, THREE.UnsignedByteType)
    this.ecoTexture.minFilter = THREE.LinearMipmapLinearFilter
    this.ecoTexture.magFilter = THREE.LinearFilter
    this.ecoTexture.generateMipmaps = true
    this.ecoTexture.needsUpdate = true
    this.aoTexture = new THREE.DataTexture(b.ao as Uint8Array<ArrayBuffer>, b.eRes, b.eRes, THREE.RedFormat, THREE.UnsignedByteType)
    this.aoTexture.minFilter = this.aoTexture.magFilter = THREE.LinearFilter
    this.aoTexture.needsUpdate = true
    this.heightLinear = new THREE.DataTexture(Float32Array.from(H), N, N, THREE.RedFormat, THREE.FloatType)
    this.heightLinear.minFilter = this.heightLinear.magFilter = THREE.LinearFilter
    this.heightLinear.needsUpdate = true

    const L = 64
    const n = Math.round(b.world / L)
    this.leafCount = n
    this.leafMinMax = new Float32Array(n * n * 2)
    const per = N / n
    for (let lz = 0; lz < n; lz++) for (let lx = 0; lx < n; lx++) {
      let mn = 1e9, mx = -1e9
      for (let z = Math.max(0, lz * per - 1); z <= Math.min(N - 1, (lz + 1) * per); z++)
        for (let x = Math.max(0, lx * per - 1); x <= Math.min(N - 1, (lx + 1) * per); x++) {
          const h = H[z * N + x]
          if (h < mn) mn = h
          if (h > mx) mx = h
        }
      this.leafMinMax[(lz * n + lx) * 2] = mn
      this.leafMinMax[(lz * n + lx) * 2 + 1] = mx
    }
  }

  /** bilinear height, identical to slHeightBilinear */
  heightAt(x: number, z: number): number {
    const N = this.res
    const gx = (x / this.world + 0.5) * N - 0.5, gz = (z / this.world + 0.5) * N - 0.5
    const ix = Math.floor(gx), iz = Math.floor(gz)
    const fx = gx - ix, fz = gz - iz
    const c = (v: number) => Math.min(N - 1, Math.max(0, v))
    const x0 = c(ix), x1 = c(ix + 1), z0 = c(iz), z1 = c(iz + 1)
    const H = this.height
    const a = H[z0 * N + x0], b = H[z0 * N + x1], cc = H[z1 * N + x0], d = H[z1 * N + x1]
    return (a + (b - a) * fx) * (1 - fz) + (cc + (d - cc) * fx) * fz
  }

  /** min/max height over a square region (CDLOD node bounds) */
  rangeOver(x0: number, z0: number, size: number): [number, number] {
    const n = this.leafCount, L = this.world / n
    const ax = Math.max(0, Math.floor((x0 + this.world / 2) / L)), az = Math.max(0, Math.floor((z0 + this.world / 2) / L))
    const bx = Math.min(n - 1, Math.ceil((x0 + size + this.world / 2) / L) - 1), bz = Math.min(n - 1, Math.ceil((z0 + size + this.world / 2) / L) - 1)
    let mn = 1e9, mx = -1e9
    for (let z = az; z <= bz; z++) for (let x = ax; x <= bx; x++) {
      const i = (z * n + x) * 2
      if (this.leafMinMax[i] < mn) mn = this.leafMinMax[i]
      if (this.leafMinMax[i + 1] > mx) mx = this.leafMinMax[i + 1]
    }
    return [mn, mx]
  }

  ecoAt(x: number, z: number, channel: number): number {
    const n = this.eRes
    const ix = Math.max(0, Math.min(n - 1, Math.floor((x / this.world + 0.5) * n)))
    const iz = Math.max(0, Math.min(n - 1, Math.floor((z / this.world + 0.5) * n)))
    return this.eco[(iz * n + ix) * 4 + channel] / 255
  }

  dispose(): void {
    this.texture.dispose()
    this.ecoTexture.dispose()
    this.aoTexture.dispose()
    this.heightLinear.dispose()
  }
}
