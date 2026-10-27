/**
 * The lake map: what the wind and the shore do to the water, baked once per valley (and per wind
 * direction) from the CPU heightfield into a small RGBA16F texture over the lake's bounds:
 *   r = upwind fetch, m (how much open water the wind has crossed — short fetch = small waves,
 *       which is why the lee shore is calm)
 *   g = signed distance to the shoreline, m (+ water, − land)
 *   ba = the offshore direction (unit), for waves that turn to meet the beach
 */
import * as THREE from 'three'
import type { Heightfield } from '../../world/Heightfield'

export interface LakeMap {
  texture: THREE.DataTexture
  /** world rect (minX, minZ, sizeX, sizeZ) */
  rect: THREE.Vector4
  /** median fetch over open water, m — the spectrum's reference */
  fetch: number
  ms: number
}

const MAX_FETCH = 1600

export function bakeLakeMap(hf: Heightfield, windDir: THREE.Vector2): LakeMap {
  const t0 = performance.now()
  const N = hf.res, H = hf.height, cell = hf.world / N
  let x0 = N, z0 = N, x1 = -1, z1 = -1
  for (let z = 0; z < N; z++) for (let x = 0; x < N; x++) if (H[z * N + x] < 0) {
    if (x < x0) x0 = x; if (x > x1) x1 = x
    if (z < z0) z0 = z; if (z > z1) z1 = z
  }
  if (x1 < 0) { x0 = z0 = N / 2 - 8; x1 = z1 = N / 2 + 8 }
  const pad = 12
  x0 = Math.max(0, x0 - pad); z0 = Math.max(0, z0 - pad)
  x1 = Math.min(N - 1, x1 + pad); z1 = Math.min(N - 1, z1 + pad)
  // a cap keeps a valley of many lakes affordable; the map clamps to its edge outside
  if (x1 - x0 + 1 > 640) { const c = (x0 + x1) >> 1; x0 = c - 320; x1 = c + 319 }
  if (z1 - z0 + 1 > 640) { const c = (z0 + z1) >> 1; z0 = c - 320; z1 = c + 319 }
  const w = x1 - x0 + 1, h = z1 - z0 + 1
  const water = new Uint8Array(w * h)
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) water[z * w + x] = H[(z + z0) * N + (x + x0)] < 0 ? 1 : 0

  // signed distance: two-pass 3-4 chamfer on each side
  const INF = 1e9
  const chamfer = (inside: number): Float32Array => {
    const d = new Float32Array(w * h)
    for (let i = 0; i < w * h; i++) d[i] = water[i] === inside ? INF : 0
    const a = 1, b = Math.SQRT2
    for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
      const i = z * w + x
      let v = d[i]
      if (v === 0) continue
      if (x > 0) v = Math.min(v, d[i - 1] + a)
      if (z > 0) {
        v = Math.min(v, d[i - w] + a)
        if (x > 0) v = Math.min(v, d[i - w - 1] + b)
        if (x < w - 1) v = Math.min(v, d[i - w + 1] + b)
      }
      d[i] = v
    }
    for (let z = h - 1; z >= 0; z--) for (let x = w - 1; x >= 0; x--) {
      const i = z * w + x
      let v = d[i]
      if (v === 0) continue
      if (x < w - 1) v = Math.min(v, d[i + 1] + a)
      if (z < h - 1) {
        v = Math.min(v, d[i + w] + a)
        if (x < w - 1) v = Math.min(v, d[i + w + 1] + b)
        if (x > 0) v = Math.min(v, d[i + w - 1] + b)
      }
      d[i] = v
    }
    return d
  }
  const dIn = chamfer(1), dOut = chamfer(0)
  const sd = new Float32Array(w * h)
  for (let i = 0; i < w * h; i++) sd[i] = (water[i] ? Math.min(dIn[i], 4096) - 0.5 : 0.5 - Math.min(dOut[i], 4096)) * cell

  // fetch: march upwind through the heightfield (finer than the map near the shore)
  const wd = windDir.clone().normalize()
  const fetch = new Float32Array(w * h)
  const step = cell * 0.75
  const all: number[] = []
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    const i = z * w + x
    if (!water[i]) continue
    const px = (x + x0 + 0.5) / N * hf.world - hf.world / 2, pz = (z + z0 + 0.5) / N * hf.world - hf.world / 2
    // a texel deep inside open water: skip ahead by its distance to shore (nothing is closer)
    let s = Math.max(step, sd[i] - cell)
    while (s < MAX_FETCH && hf.heightAt(px - wd.x * s, pz - wd.y * s) < 0) s += Math.max(step, s * 0.02)
    fetch[i] = Math.min(s, MAX_FETCH)
    all.push(fetch[i])
  }
  // soften the fetch (it is a field the waves grow along, not a hard shadow)
  const tmp = new Float32Array(w * h)
  for (let pass = 0; pass < 2; pass++) {
    for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
      let s = 0, c = 0
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, zz = z + dz
        if (xx < 0 || zz < 0 || xx >= w || zz >= h || !water[zz * w + xx]) continue
        s += fetch[zz * w + xx]; c++
      }
      tmp[z * w + x] = c ? s / c : 0
    }
    fetch.set(tmp)
  }
  all.sort((a, b) => a - b)
  const median = all.length ? all[all.length >> 1] : 400

  const data = new Uint16Array(w * h * 4)
  const hfl = THREE.DataUtils.toHalfFloat
  for (let z = 0; z < h; z++) for (let x = 0; x < w; x++) {
    const i = z * w + x
    const gx = sd[z * w + Math.min(w - 1, x + 1)] - sd[z * w + Math.max(0, x - 1)]
    const gz = sd[Math.min(h - 1, z + 1) * w + x] - sd[Math.max(0, z - 1) * w + x]
    const l = Math.hypot(gx, gz) || 1
    data[i * 4] = hfl(fetch[i])
    data[i * 4 + 1] = hfl(Math.max(-2000, Math.min(2000, sd[i])))
    data[i * 4 + 2] = hfl(gx / l)
    data[i * 4 + 3] = hfl(gz / l)
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType)
  tex.minFilter = tex.magFilter = THREE.LinearFilter
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping
  tex.needsUpdate = true
  const rect = new THREE.Vector4(x0 / N * hf.world - hf.world / 2, z0 / N * hf.world - hf.world / 2, w * cell, h * cell)
  return { texture: tex, rect, fetch: median, ms: performance.now() - t0 }
}
