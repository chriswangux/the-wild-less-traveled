/**
 * Hiking trails, laid by the bake worker after the forest is scattered (so the trees, rocks and
 * ferns come out exactly as they would without trails, minus the ones a path clears).
 *
 * How a trail finds its way: A* over an 8 m lattice with 16 move directions, on a cost a trail
 * builder would recognise —
 *   - grade: (g / 0.14)², so the cheapest way up anything steeper than ~14 % is a traverse, and a
 *     slope steeper than that turns into switchbacks on its own; past 55 % it is a scramble
 *   - side slope: walking across a cliff costs, so traverses keep to benches and gentle ground
 *   - water: the lake is impassable and the wet shore costs; a stream costs per metre in it, so a
 *     path crosses square-on at its narrowest
 *   - altitude: the high ground above the treeline costs a little more
 *   - re-use: an existing trail is cheaper, so later paths join earlier ones at junctions
 * The node path is Chaikin-smoothed, resampled every 2 m and given a centreline whose height is a
 * running mean of the ground's — the tread a crew would cut. The land is then carved toward that
 * tread (a small bench across a slope, bumps planed off), every prop keeps its footing on the
 * carved ground, and anything standing on the tread is cleared. Streams get stepping stones.
 *
 * The shader sees one R8 texture: distance to the tread edge (0.6 m = the edge), 1 m per texel over
 * the trails' bounding box. Everything is deterministic from the land, so from the seed.
 */

export interface Trail {
  name: string
  /** where it leads */
  to: string
  /** centreline every 2 m: x, y, z (y on the carved ground) */
  points: Float32Array
  /** metres */
  length: number
}

export interface TrailInput {
  world: number
  res: number
  eRes: number
  /** the upsampled heightfield, carved in place */
  out: Float32Array
  eco: Uint8Array
  fire: [number, number, number]
  meadow: [number, number, number]
  trees: number[]
  rocks: number[]
  logs: number[]
  ferns: number[]
}

export interface TrailBake {
  trails: Trail[]
  /** R8: distance beyond the tread edge, ×40 (255 = none within 6.4 m) */
  mask: Uint8Array
  maskSize: [number, number]
  /** world rect the mask covers: minX, minZ, sizeX, sizeZ */
  rect: [number, number, number, number]
  trees: number[]
  rocks: number[]
  logs: number[]
  ferns: number[]
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const sst = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}

const S = 8 // lattice step, m
const R = 1600 // lattice half-extent, m
const N = (2 * R) / S + 1
const DIRS: [number, number][] = [
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
  [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2],
]

export function layTrails(p: TrailInput): TrailBake {
  const { world, res, eRes, out, eco, fire, meadow } = p
  const hAt = (wx: number, wz: number) => {
    const fx = (wx / world + 0.5) * res - 0.5, fz = (wz / world + 0.5) * res - 0.5
    const ix = clamp(Math.floor(fx), 0, res - 2), iz = clamp(Math.floor(fz), 0, res - 2)
    const tx = clamp(fx - ix, 0, 1), tz = clamp(fz - iz, 0, 1)
    const i = iz * res + ix
    return (out[i] * (1 - tx) + out[i + 1] * tx) * (1 - tz) + (out[i + res] * (1 - tx) + out[i + res + 1] * tx) * tz
  }
  const flowAt = (wx: number, wz: number) => {
    const x = clamp(Math.floor((wx / world + 0.5) * eRes), 0, eRes - 1)
    const z = clamp(Math.floor((wz / world + 0.5) * eRes), 0, eRes - 1)
    return eco[(z * eRes + x) * 4] / 255
  }

  // ── the lattice ──
  const NN = N * N
  const nh = new Float32Array(NN), nc = new Float32Array(NN), nsl = new Float32Array(NN)
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) nh[j * N + i] = hAt(-R + i * S, -R + j * S)
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = j * N + i, h = nh[k]
    const l = nh[j * N + Math.max(0, i - 1)], r = nh[j * N + Math.min(N - 1, i + 1)]
    const u = nh[Math.max(0, j - 1) * N + i], d = nh[Math.min(N - 1, j + 1) * N + i]
    const sl = Math.hypot(r - l, d - u) / (2 * S)
    nsl[k] = sl
    if (h < 0.4) { nc[k] = Infinity; continue }
    const fl = flowAt(-R + i * S, -R + j * S)
    nc[k] = 1 + (h < 1.5 ? 0.5 : 0) + 25 * sst(0.35, 0.7, fl) + 3 * sst(0.8, 1.2, sl) + 3 * sst(380, 480, h)
  }
  const used = new Uint8Array(NN)
  const nodeOf = (x: number, z: number) => clamp(Math.round((z + R) / S), 0, N - 1) * N + clamp(Math.round((x + R) / S), 0, N - 1)
  const nx = (k: number) => -R + (k % N) * S
  const nz = (k: number) => -R + Math.floor(k / N) * S

  // a good place to end: dry, gentle ground nearest the wish
  const snap = (x: number, z: number, reach = 96): number => {
    const c = nodeOf(x, z), ci = c % N, cj = Math.floor(c / N), rr = Math.ceil(reach / S)
    let best = -1, bs = Infinity
    for (let j = Math.max(0, cj - rr); j <= Math.min(N - 1, cj + rr); j++)
      for (let i = Math.max(0, ci - rr); i <= Math.min(N - 1, ci + rr); i++) {
        const k = j * N + i
        if (!(nh[k] >= 1.5) || nsl[k] > 0.35 || !isFinite(nc[k])) continue
        const s = Math.hypot(i - ci, j - cj) + nsl[k] * 20
        if (s < bs) { bs = s; best = k }
      }
    return best < 0 ? c : best
  }

  // ── A* ──
  const g = new Float64Array(NN), par = new Int32Array(NN), closed = new Uint8Array(NN)
  const hk: number[] = [], hv: number[] = []
  const push = (f: number, v: number) => {
    let i = hk.length
    hk.push(f); hv.push(v)
    while (i > 0) {
      const q = (i - 1) >> 1
      if (hk[q] <= f) break
      hk[i] = hk[q]; hv[i] = hv[q]; i = q
    }
    hk[i] = f; hv[i] = v
  }
  const pop = (): number => {
    const top = hv[0]
    const f = hk.pop()!, v = hv.pop()!
    const n = hk.length
    if (n > 0) {
      let i = 0
      for (;;) {
        let c = 2 * i + 1
        if (c >= n) break
        if (c + 1 < n && hk[c + 1] < hk[c]) c++
        if (hk[c] >= f) break
        hk[i] = hk[c]; hv[i] = hv[c]; i = c
      }
      hk[i] = f; hv[i] = v
    }
    return top
  }
  const astar = (s: number, t: number): number[] | null => {
    if (s === t) return [s]
    g.fill(Infinity); closed.fill(0); hk.length = 0; hv.length = 0
    const ti = t % N, tj = Math.floor(t / N)
    const heur = (k: number) => 0.6 * S * Math.hypot((k % N) - ti, Math.floor(k / N) - tj)
    g[s] = 0; par[s] = -1
    push(heur(s), s)
    while (hk.length) {
      const a = pop()
      if (closed[a]) continue
      if (a === t) break
      closed[a] = 1
      const ai = a % N, aj = Math.floor(a / N), ha = nh[a]
      for (const [di, dj] of DIRS) {
        const bi = ai + di, bj = aj + dj
        if (bi < 0 || bj < 0 || bi >= N || bj >= N) continue
        const b = bj * N + bi
        if (closed[b] || !isFinite(nc[b])) continue
        const L = S * Math.hypot(di, dj)
        let grade: number
        if (Math.abs(di) + Math.abs(dj) === 3) {
          const hm = hAt(-R + (ai + di * 0.5) * S, -R + (aj + dj * 0.5) * S)
          if (hm < 0.4) continue
          grade = Math.max(Math.abs(hm - ha), Math.abs(nh[b] - hm)) / (L * 0.5)
        } else grade = Math.abs(nh[b] - ha) / L
        // a trail climbs at about a tenth; past a quarter it would rather zig-zag than go straight up
        const gc = (grade / 0.08) ** 2 + (grade > 0.2 ? 30 * ((grade - 0.2) / 0.1) ** 2 : 0)
        let c = L * (gc + 0.5 * (nc[a] + nc[b]))
        if (used[b]) c *= 0.55
        const ng = g[a] + c
        if (ng < g[b]) { g[b] = ng; par[b] = a; push(ng + heur(b), b) }
      }
    }
    if (!isFinite(g[t])) return null
    const path: number[] = []
    for (let k = t; k !== -1; k = par[k]) path.push(k)
    return path.reverse()
  }

  // ── where the trails go ──
  // the lookout: a gentle shoulder near the ridgeline view, high but below the snow and the scree
  let lookout = nodeOf(-980, -330), lh = -Infinity
  {
    const c = lookout, ci = c % N, cj = Math.floor(c / N), rr = Math.ceil(420 / S)
    for (let j = Math.max(0, cj - rr); j <= Math.min(N - 1, cj + rr); j++)
      for (let i = Math.max(0, ci - rr); i <= Math.min(N - 1, ci + rr); i++) {
        const k = j * N + i, d = Math.hypot(i - ci, j - cj) * S
        if (d > 420 || nsl[k] > 0.3 || !(nh[k] > 1.5)) continue
        const sc = Math.min(nh[k], 400) - Math.max(0, nh[k] - 400) * 2 - d * 0.12
        if (sc > lh) { lh = sc; lookout = k }
      }
  }
  const head = snap(fire[0], fire[2], 24)
  const plans: { name: string; to: string; via: number[] }[] = [
    { name: 'Meadow Trail', to: 'the deer meadow', via: [snap(meadow[0], meadow[1], 40)] },
    { name: 'Shore Path', to: 'the north shore', via: [snap(-330, 120), snap(20, -170)] },
    { name: 'Ridge Trail', to: 'the ridge lookout', via: [lookout] },
    { name: 'Horn Approach', to: 'the col under the Horn', via: [snap(-330, -560, 120)] },
    { name: 'Forest Walk', to: 'the old forest', via: [snap(560, 820, 120)] },
  ]

  type Raw = { name: string; to: string; xz: number[] }
  const raws: Raw[] = []
  for (const plan of plans) {
    let from = head
    const nodes: number[] = []
    let ok = true
    for (const v of plan.via) {
      const leg = astar(from, v)
      if (!leg) { ok = false; break }
      if (nodes.length) leg.shift()
      nodes.push(...leg)
      from = v
    }
    if (!ok || nodes.length < 4) continue
    // start at the junction: drop the stretch that runs along an earlier trail
    let first = 0
    while (first < nodes.length - 1 && used[nodes[first]]) first++
    const kept = nodes.slice(Math.max(0, first - 1))
    if (kept.length < 4) continue
    for (const k of kept) used[k] = 1
    const xz: number[] = []
    for (const k of kept) xz.push(nx(k), nz(k))
    raws.push({ name: plan.name, to: plan.to, xz })
  }

  // ── smooth, resample, centreline ──
  type Lane = { name: string; to: string; x: Float32Array; z: Float32Array; y: Float32Array; w: Float32Array; len: number }
  const lanes: Lane[] = []
  for (const r of raws) {
    let pts = r.xz
    for (let it = 0; it < 3; it++) {
      const q: number[] = [pts[0], pts[1]]
      for (let i = 0; i + 3 < pts.length; i += 2) {
        const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3]
        q.push(ax * 0.75 + bx * 0.25, az * 0.75 + bz * 0.25, ax * 0.25 + bx * 0.75, az * 0.25 + bz * 0.75)
      }
      q.push(pts[pts.length - 2], pts[pts.length - 1])
      pts = q
    }
    const sx: number[] = [], sz: number[] = []
    let carry = 0
    sx.push(pts[0]); sz.push(pts[1])
    for (let i = 0; i + 3 < pts.length; i += 2) {
      const ax = pts[i], az = pts[i + 1], bx = pts[i + 2], bz = pts[i + 3]
      const L = Math.hypot(bx - ax, bz - az)
      let t = 2 - carry
      while (t <= L) { sx.push(ax + ((bx - ax) * t) / L); sz.push(az + ((bz - az) * t) / L); t += 2 }
      carry = L - (t - 2)
    }
    const n = sx.length
    if (n < 4) continue
    const raw = new Float32Array(n)
    for (let i = 0; i < n; i++) raw[i] = hAt(sx[i], sz[i])
    const y = new Float32Array(n), w = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      let s = 0, c = 0
      for (let k = Math.max(0, i - 5); k <= Math.min(n - 1, i + 5); k++) { s += raw[k]; c++ }
      y[i] = Math.max(s / c, 0.45)
      w[i] = 1.8 - 0.9 * Math.max(sst(0, 1400, i * 2), sst(140, 400, y[i]))
    }
    lanes.push({ name: r.name, to: r.to, x: Float32Array.from(sx), z: Float32Array.from(sz), y, w, len: (n - 1) * 2 })
  }

  // ── carve the tread into the heightfield ──
  const cell = world / res
  const bestD = new Map<number, number>()
  const tgt = new Map<number, number>()
  const wgt = new Map<number, number>()
  const RC = 7
  const segs = (fn: (ax: number, az: number, bx: number, bz: number, ay: number, by: number, hw: number) => void) => {
    for (const l of lanes) for (let i = 0; i + 1 < l.x.length; i++)
      fn(l.x[i], l.z[i], l.x[i + 1], l.z[i + 1], l.y[i], l.y[i + 1], (l.w[i] + l.w[i + 1]) * 0.25)
  }
  const segD = (px: number, pz: number, ax: number, az: number, bx: number, bz: number): [number, number] => {
    const dx = bx - ax, dz = bz - az
    const t = clamp(((px - ax) * dx + (pz - az) * dz) / (dx * dx + dz * dz || 1), 0, 1)
    return [Math.hypot(px - ax - dx * t, pz - az - dz * t), t]
  }
  segs((ax, az, bx, bz, ay, by, hw) => {
    const x0 = Math.floor(((Math.min(ax, bx) - RC) / world + 0.5) * res), x1 = Math.ceil(((Math.max(ax, bx) + RC) / world + 0.5) * res)
    const z0 = Math.floor(((Math.min(az, bz) - RC) / world + 0.5) * res), z1 = Math.ceil(((Math.max(az, bz) + RC) / world + 0.5) * res)
    for (let z = Math.max(0, z0); z <= Math.min(res - 1, z1); z++) for (let x = Math.max(0, x0); x <= Math.min(res - 1, x1); x++) {
      const wx = (x + 0.5) * cell - world / 2, wz = (z + 0.5) * cell - world / 2
      const [d, t] = segD(wx, wz, ax, az, bx, bz)
      if (d > RC) continue
      const k = z * res + x
      if (d < (bestD.get(k) ?? Infinity)) {
        bestD.set(k, d)
        tgt.set(k, ay + (by - ay) * t)
        wgt.set(k, 1 - sst(hw + 0.3, hw + 0.3 + Math.max(4, cell * 1.2), d))
      }
    }
  })
  const dl = new Map<number, number>()
  for (const [k, w] of wgt) {
    const d = clamp(tgt.get(k)! - out[k], -1.2, 0.6) * w * 0.8
    if (d !== 0 && !(out[k] < 0.4)) dl.set(k, d)
  }
  for (const [k, d] of dl) out[k] += d
  const dlAt = (wx: number, wz: number) => {
    if (!dl.size) return 0
    const fx = (wx / world + 0.5) * res - 0.5, fz = (wz / world + 0.5) * res - 0.5
    const ix = clamp(Math.floor(fx), 0, res - 2), iz = clamp(Math.floor(fz), 0, res - 2)
    const tx = clamp(fx - ix, 0, 1), tz = clamp(fz - iz, 0, 1)
    const i = iz * res + ix
    const v = (k: number) => dl.get(k) ?? 0
    return (v(i) * (1 - tx) + v(i + 1) * tx) * (1 - tz) + (v(i + res) * (1 - tx) + v(i + res + 1) * tx) * tz
  }

  // ── the mask the shader reads ──
  let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity
  for (const l of lanes) for (let i = 0; i < l.x.length; i++) {
    minX = Math.min(minX, l.x[i]); maxX = Math.max(maxX, l.x[i]); minZ = Math.min(minZ, l.z[i]); maxZ = Math.max(maxZ, l.z[i])
  }
  if (!lanes.length) { minX = minZ = 0; maxX = maxZ = 1 }
  minX -= 8; minZ -= 8; maxX += 8; maxZ += 8
  const ms = Math.max(1, Math.max(maxX - minX, maxZ - minZ) / 2048)
  const mw = Math.max(1, Math.ceil((maxX - minX) / ms)), mh = Math.max(1, Math.ceil((maxZ - minZ) / ms))
  const sizeX = mw * ms, sizeZ = mh * ms
  const md = new Float32Array(mw * mh).fill(99), me = new Float32Array(mw * mh).fill(99)
  const RM = 7.5
  segs((ax, az, bx, bz, _ay, _by, hw) => {
    const x0 = Math.floor((Math.min(ax, bx) - RM - minX) / ms), x1 = Math.ceil((Math.max(ax, bx) + RM - minX) / ms)
    const z0 = Math.floor((Math.min(az, bz) - RM - minZ) / ms), z1 = Math.ceil((Math.max(az, bz) + RM - minZ) / ms)
    for (let z = Math.max(0, z0); z <= Math.min(mh - 1, z1); z++) for (let x = Math.max(0, x0); x <= Math.min(mw - 1, x1); x++) {
      const [d] = segD(minX + (x + 0.5) * ms, minZ + (z + 0.5) * ms, ax, az, bx, bz)
      if (d > RM) continue
      const k = z * mw + x
      if (d < md[k]) md[k] = d
      const e = d - hw + 0.6
      if (e < me[k]) me[k] = e
    }
  })
  const mask = new Uint8Array(mw * mh)
  for (let i = 0; i < mask.length; i++) mask[i] = Math.round(clamp(me[i], 0, 6.375) * 40)
  const nearD = (wx: number, wz: number) => {
    const x = Math.floor((wx - minX) / ms), z = Math.floor((wz - minZ) / ms)
    if (x < 0 || z < 0 || x >= mw || z >= mh) return 99
    return md[z * mw + x]
  }

  // ── clear the tread, keep every prop on the carved ground ──
  const byFire = (x: number, z: number) => Math.hypot(x - fire[0], z - fire[2]) < 4.6
  const sift = (a: number[], keep: (o: number) => boolean, lift = true): number[] => {
    const r: number[] = []
    for (let o = 0; o < a.length; o += 8) {
      if (!keep(o)) continue
      const row = a.slice(o, o + 8)
      if (lift) row[1] += dlAt(row[0], row[2])
      r.push(...row)
    }
    return r
  }
  const trees = sift(p.trees, (o) => nearD(p.trees[o], p.trees[o + 2]) > 1.4 + 1.5 * p.trees[o + 3])
  const ferns = sift(p.ferns, (o) => nearD(p.ferns[o], p.ferns[o + 2]) > 1.3)
  const rocks = sift(p.rocks, (o) => byFire(p.rocks[o], p.rocks[o + 2]) || nearD(p.rocks[o], p.rocks[o + 2]) > 0.8 + p.rocks[o + 3] * 0.9)
  const logs = sift(p.logs, (o) => {
    const L = p.logs, x = L[o], z = L[o + 2]
    if (byFire(x, z)) return true
    const c = Math.cos(L[o + 4]), s = -Math.sin(L[o + 4])
    for (let t = -0.5; t <= 0.5; t += 0.25) if (nearD(x + c * L[o + 3] * t, z + s * L[o + 3] * t) < 1.3 + L[o + 5]) return false
    return true
  })

  // stepping stones where a trail fords running water
  let stones = 0
  for (const l of lanes) {
    let i = 0
    while (i < l.x.length && stones < 60) {
      if (flowAt(l.x[i], l.z[i]) < 0.5) { i++; continue }
      let j = i
      while (j + 1 < l.x.length && flowAt(l.x[j + 1], l.z[j + 1]) >= 0.5) j++
      const m = (i + j) >> 1, a = Math.max(0, m - 1), b = Math.min(l.x.length - 1, m + 1)
      const tx = l.x[b] - l.x[a], tz = l.z[b] - l.z[a], tl = Math.hypot(tx, tz) || 1
      for (let k = -1; k <= 1; k++) {
        const x = l.x[m] + (tx / tl) * 0.95 * k + (tz / tl) * 0.18 * k, z = l.z[m] + (tz / tl) * 0.95 * k - (tx / tl) * 0.18 * k
        const s = 0.42 + 0.06 * ((stones * 7 + k + 3) % 3)
        rocks.push(x, hAt(x, z) - s * 0.22, z, s, (stones * 2.39 + k) % 6.283, (stones + k + 3) % 4, 0, 0)
      }
      stones++
      i = j + 1
    }
  }

  const trails: Trail[] = lanes.map((l) => {
    const pts = new Float32Array(l.x.length * 3)
    for (let i = 0; i < l.x.length; i++) {
      pts[i * 3] = l.x[i]; pts[i * 3 + 1] = hAt(l.x[i], l.z[i]); pts[i * 3 + 2] = l.z[i]
    }
    return { name: l.name, to: l.to, points: pts, length: Math.round(l.len) }
  })
  return { trails, mask, maskSize: [mw, mh], rect: [minX, minZ, sizeX, sizeZ], trees, rocks, logs, ferns }
}
