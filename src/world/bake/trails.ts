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
 * A path that is walked is never a ruler line, so each one is also given what feet and weather do:
 *   - it wanders half a metre inside its corridor, and its width breathes along its length —
 *     narrower on steep ground, under trees and far from camp; wider on bends, at the ends, at
 *     junctions and in the trodden clearing round the fire
 *   - wear: busy near camp, thinning with distance, so the far stretches keep a grassy crown
 *   - switchbacks get a corner-cutting braid; steep grades get water bars; forest paths get roots
 *   - stones kicked to the shoulders, the odd boulder it bends round, cairns at junctions and on
 *     high ends, ferns leaning in under the trees
 *
 * The shader sees one RGBA8 texture, 1 m per texel over the trails' bounding box: R the distance
 * past the tread edge (twTrail), G wear, B grade, A the distance to the centreline (twTrailX).
 * Everything is deterministic from the land, so from the seed.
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

/** a named place on the network, for agents and QA (where to look at a ford, a cairn, a braid) */
export interface TrailFeature {
  kind: 'junction' | 'end' | 'cairn' | 'ford' | 'switchback' | 'braid' | 'clearing'
  x: number
  z: number
  trail: string
}

export interface TrailBake {
  trails: Trail[]
  /** RGBA8: R (distance beyond the tread edge + 1.6) ×40, G wear ×255, B grade/0.6 ×255,
   *  A distance to the centreline ×40 (R = A = 255: no trail within reach) */
  mask: Uint8Array
  maskSize: [number, number]
  /** world rect the mask covers: minX, minZ, sizeX, sizeZ */
  rect: [number, number, number, number]
  trees: number[]
  rocks: number[]
  logs: number[]
  ferns: number[]
  features: TrailFeature[]
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const sst = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1)
  return t * t * (3 - 2 * t)
}
const hash1 = (n: number) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s) }
/** smooth 1-D value noise in [0, 1] */
const vn1 = (x: number, seed: number) => {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f)
  return hash1(i + seed * 57.3) * (1 - u) + hash1(i + 1 + seed * 57.3) * u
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

  // ── smooth, resample, meander; then width and wear along each path ──
  type Lane = {
    name: string; to: string; x: Float32Array; z: Float32Array; y: Float32Array; w: Float32Array
    /** 0..1 how trodden: busy near camp and at junctions, thinning with distance */
    wear: Float32Array
    /** rise over run along the path */
    grade: Float32Array
    forest: Float32Array
    len: number
    fromHead: boolean
  }
  const ecoAt = (wx: number, wz: number, c: number) => {
    const x = clamp(Math.floor((wx / world + 0.5) * eRes), 0, eRes - 1)
    const z = clamp(Math.floor((wz / world + 0.5) * eRes), 0, eRes - 1)
    return eco[(z * eRes + x) * 4 + c] / 255
  }
  const features: TrailFeature[] = []
  const braids: { ax: number; az: number; bx: number; bz: number; ga: number }[] = []
  const hx = nx(head), hz = nz(head)
  let li = 0
  const lanes: Lane[] = []
  for (const r of raws) {
    li++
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
    const seed = li * 7.31
    const len = (n - 1) * 2
    // heading, and how much it turns over ±k samples (prefix sums of the wrapped turn)
    const hd = new Float32Array(n), cum = new Float32Array(n)
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); hd[i] = Math.atan2(sz[b] - sz[a], sx[b] - sx[a]) }
    for (let i = 1; i < n; i++) { const d = hd[i] - hd[i - 1]; cum[i] = cum[i - 1] + Math.atan2(Math.sin(d), Math.cos(d)) }
    const turn = (i: number, k: number) => cum[Math.min(n - 1, i + k)] - cum[Math.max(0, i - k)]
    const curv = new Float32Array(n)
    for (let i = 0; i < n; i++) curv[i] = Math.abs(turn(i, 3)) / 12
    // a worn path never holds a surveyed line: it wanders half a metre inside its corridor, less on
    // the bends (which already turn) and not at all at a ford (crossed square-on) or near its ends
    for (let i = 0; i < n; i++) {
      const s = i * 2
      const k = sst(0, 14, s) * sst(0, 14, len - s) * (1 - sst(0.03, 0.1, curv[i])) * (1 - sst(0.78, 0.9, flowAt(sx[i], sz[i])))
      const m = 0.45 * k * (0.62 * Math.sin(s * 0.2 + seed) + 0.38 * Math.sin(s * 0.47 + seed * 2.3))
      sx[i] += -Math.sin(hd[i]) * m; sz[i] += Math.cos(hd[i]) * m
    }
    const raw = new Float32Array(n)
    for (let i = 0; i < n; i++) raw[i] = hAt(sx[i], sz[i])
    const y = new Float32Array(n), w = new Float32Array(n), wear = new Float32Array(n), grade = new Float32Array(n), fo = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      let s = 0, c = 0
      for (let k = Math.max(0, i - 5); k <= Math.min(n - 1, i + 5); k++) { s += raw[k]; c++ }
      y[i] = Math.max(s / c, 0.45)
    }
    const fromHead = Math.hypot(sx[0] - hx, sz[0] - hz) < 12
    const s0 = Math.hypot(sx[0] - fire[0], sz[0] - fire[2])
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2)
      grade[i] = Math.abs(y[b] - y[a]) / ((b - a) * 2)
      fo[i] = ecoAt(sx[i], sz[i], 3)
      const s = i * 2
      const busy = 1 - sst(0, 1500, s0 + s)
      const n1 = vn1(s / 23, seed), n2 = vn1(s / 7, seed + 3)
      // clearings: the camp end, a junction, the far end (a view, a meadow edge)
      const endK = Math.max((1 - sst(2, 16, s)) * (fromHead ? 1 : 0.7), 1 - sst(2, 18, len - s))
      const fireK = 1 - sst(4, 14, Math.hypot(sx[i] - fire[0], sz[i] - fire[2]))
      wear[i] = clamp(0.28 + 0.5 * busy + 0.35 * (n1 - 0.5) + 0.4 * Math.max(endK, fireK) + 0.25 * sst(0.12, 0.3, grade[i]), 0, 1)
      let ww = 1.5 * (0.78 + 0.44 * n1 + 0.14 * (n2 - 0.5))
      ww *= 1 - 0.38 * sst(0.1, 0.32, grade[i]) // steep: a narrow rut
      ww *= 1 - 0.22 * fo[i] // forest: hemmed in by trunks
      ww *= 0.72 + 0.38 * busy
      ww *= 1 - 0.3 * sst(160, 420, y[i]) // high: a thin line over turf and rock
      ww += 0.9 * sst(0.035, 0.12, curv[i]) + 0.9 * endK + 1.0 * fireK
      w[i] = clamp(ww, 0.7, 2.6)
    }
    // widths change over a few metres, never in a step
    const ws = Float32Array.from(w)
    for (let i = 0; i < n; i++) {
      let s = 0, c = 0
      for (let k = Math.max(0, i - 2); k <= Math.min(n - 1, i + 2); k++) { s += ws[k]; c++ }
      w[i] = s / c
    }
    // switchbacks: hikers cut the corner, and the shortcut wears in as a narrow braid
    for (let i = 8; i < n - 8; i++) {
      const t6 = Math.abs(turn(i, 6))
      if (t6 < 1.9) continue
      let peak = true
      for (let k = i - 4; k <= i + 4 && peak; k++) if (k !== i && Math.abs(turn(k, 6)) > t6) peak = false
      if (!peak) continue
      features.push({ kind: 'switchback', x: sx[i], z: sz[i], trail: r.name })
      const a = i - 5, b = i + 5
      const c = Math.hypot(sx[b] - sx[a], sz[b] - sz[a])
      const ga = Math.abs(y[b] - y[a]) / Math.max(c, 1)
      if (c > 3 && c < 15 && ga < 0.6 && hash1(i * 1.7 + seed) < 0.8) {
        braids.push({ ax: sx[a], az: sz[a], bx: sx[b], bz: sz[b], ga })
        features.push({ kind: 'braid', x: (sx[a] + sx[b]) / 2, z: (sz[a] + sz[b]) / 2, trail: r.name })
      }
      i += 8
    }
    if (!fromHead) features.push({ kind: 'junction', x: sx[0], z: sz[0], trail: r.name })
    features.push({ kind: 'end', x: sx[n - 1], z: sz[n - 1], trail: r.name })
    lanes.push({ name: r.name, to: r.to, x: Float32Array.from(sx), z: Float32Array.from(sz), y, w, wear, grade, forest: fo, len, fromHead })
  }
  features.push({ kind: 'clearing', x: fire[0], z: fire[2], trail: '' })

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
  const md = new Float32Array(mw * mh).fill(99), me = new Float32Array(mw * mh).fill(99), dc = new Float32Array(mw * mh).fill(99)
  const wr = new Float32Array(mw * mh), gd = new Float32Array(mw * mh)
  const RM = 7.5
  // one stroke of the mask: a segment (or a disc, a = b) with a half-width, wear and grade along it;
  // each texel keeps the stroke whose tread edge is nearest
  const stamp = (ax: number, az: number, bx: number, bz: number, ha: number, hb: number, wa: number, wb: number, ga: number, gb: number, clear: boolean) => {
    const reach = RM + Math.max(0, Math.max(ha, hb) - 1.3)
    const x0 = Math.floor((Math.min(ax, bx) - reach - minX) / ms), x1 = Math.ceil((Math.max(ax, bx) + reach - minX) / ms)
    const z0 = Math.floor((Math.min(az, bz) - reach - minZ) / ms), z1 = Math.ceil((Math.max(az, bz) + reach - minZ) / ms)
    for (let z = Math.max(0, z0); z <= Math.min(mh - 1, z1); z++) for (let x = Math.max(0, x0); x <= Math.min(mw - 1, x1); x++) {
      const [d, t] = segD(minX + (x + 0.5) * ms, minZ + (z + 0.5) * ms, ax, az, bx, bz)
      if (d > reach) continue
      const k = z * mw + x
      if (clear && d < md[k]) md[k] = d
      const e = d - (ha + (hb - ha) * t) + 0.6
      if (e < me[k]) { me[k] = e; dc[k] = d; wr[k] = wa + (wb - wa) * t; gd[k] = ga + (gb - ga) * t }
    }
  }
  for (const l of lanes) for (let i = 0; i + 1 < l.x.length; i++)
    stamp(l.x[i], l.z[i], l.x[i + 1], l.z[i + 1], l.w[i] * 0.5, l.w[i + 1] * 0.5, l.wear[i], l.wear[i + 1], l.grade[i], l.grade[i + 1], true)
  for (const b of braids) stamp(b.ax, b.az, b.bx, b.bz, 0.32, 0.32, 0.12, 0.12, b.ga, b.ga, false)
  // trodden pads: the camp clearing (the fire ring sits on it), the junctions, the ends
  stamp(fire[0], fire[2], fire[0], fire[2], 3.1, 3.1, 0.95, 0.95, 0, 0, false)
  for (const l of lanes) {
    const e = l.x.length - 1
    stamp(l.x[e], l.z[e], l.x[e], l.z[e], 1.5 + 0.5 * sst(120, 300, l.y[e]), 0, 0.55, 0.55, 0, 0, false)
    if (!l.fromHead) stamp(l.x[0], l.z[0], l.x[0], l.z[0], 1.7, 0, 0.8, 0.8, 0, 0, false)
  }
  // RGBA8: R edge distance (+1.6 so the inside of a wide tread still reads), G wear, B grade (×1/0.6),
  // A distance to the centreline; the half-width is A − R + 0.6
  const mask = new Uint8Array(mw * mh * 4)
  for (let i = 0; i < mw * mh; i++) {
    mask[i * 4] = Math.round(clamp(me[i] + 1.6, 0, 6.375) * 40)
    mask[i * 4 + 1] = Math.round(clamp(wr[i], 0, 1) * 255)
    mask[i * 4 + 2] = Math.round(clamp(gd[i] / 0.6, 0, 1) * 255)
    mask[i * 4 + 3] = Math.round(clamp(dc[i], 0, 6.375) * 40)
  }
  const nearD = (wx: number, wz: number) => {
    const x = Math.floor((wx - minX) / ms), z = Math.floor((wz - minZ) / ms)
    if (x < 0 || z < 0 || x >= mw || z >= mh) return 99
    return md[z * mw + x]
  }
  /** metres past the nearest tread edge, as the shader's twTrail (< 0.6 is on a tread) */
  const edgeAt = (wx: number, wz: number) => {
    const x = Math.floor((wx - minX) / ms), z = Math.floor((wz - minZ) / ms)
    if (x < 0 || z < 0 || x >= mw || z >= mh) return 99
    return me[z * mw + x]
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
    // a log lies along (cos, sin) of its yaw in xz (Ground's PROP_VERT)
    const c = Math.cos(L[o + 4]), s = Math.sin(L[o + 4])
    for (let t = -0.5; t <= 0.5; t += 0.25) if (nearD(x + c * L[o + 3] * t, z + s * L[o + 3] * t) < 1.3 + L[o + 5]) return false
    return true
  })

  // stepping stones where a trail fords a drainage line. Flow is log-normalised, so nearly every
  // hillside reads 0.5–0.8; only the top of the range is a real gully with water in it.
  const WET = 0.84
  let stones = 0
  for (const l of lanes) {
    let i = 0
    while (i < l.x.length && stones < 60) {
      if (flowAt(l.x[i], l.z[i]) < WET) { i++; continue }
      let j = i
      while (j + 1 < l.x.length && flowAt(l.x[j + 1], l.z[j + 1]) >= WET) j++
      const m = (i + j) >> 1, a = Math.max(0, m - 1), b = Math.min(l.x.length - 1, m + 1)
      const tx = l.x[b] - l.x[a], tz = l.z[b] - l.z[a], tl = Math.hypot(tx, tz) || 1
      for (let k = -1; k <= 1; k++) {
        const x = l.x[m] + (tx / tl) * 0.95 * k + (tz / tl) * 0.18 * k, z = l.z[m] + (tz / tl) * 0.95 * k - (tx / tl) * 0.18 * k
        const s = 0.42 + 0.06 * ((stones * 7 + k + 3) % 3)
        rocks.push(x, hAt(x, z) - s * 0.22, z, s, (stones * 2.39 + k) % 6.283, (stones + k + 3) % 4, 0, 0)
      }
      features.push({ kind: 'ford', x: l.x[m], z: l.z[m], trail: l.name })
      stones++
      i = j + 1
    }
  }

  // ── what a path gathers: stones kicked to its edges, boulders it bends around, water bars and
  // roots across the tread, cairns where it forks or tops out, ferns leaning in under the trees.
  // Small stones are variants 4–7 (Ground draws them low-poly, near only, no shadow). ──
  const nearFire = (x: number, z: number) => Math.hypot(x - fire[0], z - fire[2]) < 5.5
  let nStones = 0, nBoulders = 0, nBars = 0, nRoots = 0, nFerns = 0
  for (const [lk, l] of lanes.entries()) {
    const n = l.x.length
    let nextBar = 6 + hash1(lk * 3.1) * 10
    for (let i = 1; i < n - 1; i++) {
      const tx = l.x[i + 1] - l.x[i - 1], tz = l.z[i + 1] - l.z[i - 1], tl = Math.hypot(tx, tz) || 1
      const ux = tx / tl, uz = tz / tl, px = -uz, pz = ux
      const hw = l.w[i] * 0.5, g = l.grade[i], f = l.forest[i], s = i * 2
      const scree = ecoAt(l.x[i], l.z[i], 1)
      for (let side = -1; side <= 1; side += 2) {
        const q = hash1(i * 12.9898 + side * 4.1 + lk * 78.233)
        // pebbles and cobbles along the shoulder, in little clusters, more on steep or stony ground
        const pr = 0.14 + 0.32 * sst(0.08, 0.3, g) + 0.3 * scree + 0.12 * (1 - l.wear[i]) - 0.1 * f
        if (q < pr && nStones < 2600) {
          const cl = 1 + Math.floor(hash1(q * 91.7) * 3)
          for (let c = 0; c < cl; c++) {
            const r1 = hash1(q * 37.1 + c * 5.3), r2 = hash1(q * 53.9 + c * 2.7), r3 = hash1(q * 17.3 + c * 9.1)
            const lat = side * (hw - 0.1 + 0.9 * r1 * r1)
            const x = l.x[i] + px * lat + ux * (r2 - 0.5) * 1.6, z = l.z[i] + pz * lat + uz * (r2 - 0.5) * 1.6
            if (nearFire(x, z) || flowAt(x, z) > WET || edgeAt(x, z) < 0.45) continue
            const sc = 0.07 + 0.24 * r3 * r3 + 0.08 * scree
            rocks.push(x, hAt(x, z) - sc * 0.38, z, sc, r1 * 6.283, 4 + ((i + c) & 3), (r2 - 0.5) * 0.6, (r3 - 0.5) * 0.6)
            nStones++
          }
        }
        // the odd boulder set back from the edge: the path bends to miss it
        const qb = hash1(i * 4.17 + side * 9.3 + lk * 1.7)
        if (qb < 0.008 + 0.03 * sst(0.1, 0.3, g) + 0.03 * scree && nBoulders < 180) {
          const sc = 0.45 + 0.4 * hash1(qb * 77.7)
          const lat = side * (hw + 0.7 + sc + 0.8 * hash1(qb * 13.1))
          const x = l.x[i] + px * lat, z = l.z[i] + pz * lat
          if (!nearFire(x, z) && flowAt(x, z) < WET && edgeAt(x, z) > 0.6 + sc * 0.8 && hAt(x, z) > 0.6) {
            rocks.push(x, hAt(x, z) - sc * 0.3, z, sc, qb * 40 % 6.283, Math.floor(hash1(qb * 3.3) * 4), (hash1(qb * 5.1) - 0.5) * 0.3, (hash1(qb * 6.7) - 0.5) * 0.3)
            nBoulders++
          }
        }
        // ferns and seedlings lean into a forest path
        const qf = hash1(i * 7.77 + side * 3.3 + lk * 2.9)
        if (f > 0.35 && qf < 0.3 * f && nFerns < 900) {
          const lat = side * (hw + 0.25 + 0.7 * hash1(qf * 19.3))
          const x = l.x[i] + px * lat, z = l.z[i] + pz * lat
          if (!nearFire(x, z) && edgeAt(x, z) > 0.75) {
            ferns.push(x, hAt(x, z), z, 0.32 + 0.3 * hash1(qf * 7.9), qf * 50 % 6.283, hash1(qf * 3.7), 0, 0)
            nFerns++
          }
        }
      }
      if (nearFire(l.x[i], l.z[i]) || flowAt(l.x[i], l.z[i]) > WET || l.y[i] < 1.2) continue
      // a log lies level, so on a slope it has to run along the contour or one end hangs in the air;
      // across the trail it must still cross the tread (|sin| between it and the path)
      const gx = (hAt(l.x[i] + 1, l.z[i]) - hAt(l.x[i] - 1, l.z[i])) / 2, gz = (hAt(l.x[i], l.z[i] + 1) - hAt(l.x[i], l.z[i] - 1)) / 2
      const slope = Math.hypot(gx, gz), contour = Math.atan2(gx, -gz), ta = Math.atan2(uz, ux)
      const bend = i >= 3 && i + 3 < l.x.length ? Math.abs(Math.atan2(Math.sin(Math.atan2(l.z[i + 3] - l.z[i], l.x[i + 3] - l.x[i]) - Math.atan2(l.z[i] - l.z[i - 3], l.x[i] - l.x[i - 3])), Math.cos(Math.atan2(l.z[i + 3] - l.z[i], l.x[i + 3] - l.x[i]) - Math.atan2(l.z[i] - l.z[i - 3], l.x[i] - l.x[i - 3])))) : 1
      // water bars: a half-buried log on the contour across a steep tread every 14–22 m turns the
      // runoff off it; not in a bend, and not where the path itself runs along the contour
      if (s >= nextBar && g > 0.13 && s > 10 && s < l.len - 10 && nBars < 240 && bend < 0.35) {
        const cross = Math.abs(Math.sin(contour - ta))
        if (cross > 0.55) {
          const r = 0.085 + 0.035 * hash1(s * 0.37 + lk)
          const L = Math.min(3.2, (2 * hw + 0.6) / cross)
          logs.push(l.x[i], hAt(l.x[i], l.z[i]) - r * 0.85, l.z[i], L, contour, r, 0, 0)
          nBars++
          nextBar = s + 14 + 8 * hash1(s * 0.71 + lk)
        }
      }
      // roots: under trees the tread wears down to the roots that cross it; level on a slope
      const qr = hash1(i * 2.71 + lk * 5.5)
      if (f > 0.4 && qr < 0.16 * f && nRoots < 300) {
        const r = 0.03 + 0.035 * hash1(qr * 9.1)
        const k = sst(0.08, 0.3, slope)
        const a = (k > 0.5 ? contour : ta + Math.PI / 2) + (hash1(qr * 4.4) - 0.5) * (1.3 - 1.0 * k)
        const off = (hash1(qr * 6.6) - 0.5) * 2 * (hw + 0.6)
        const x = l.x[i] + px * off, z = l.z[i] + pz * off
        if (Math.abs(Math.sin(a - ta)) > 0.5) {
          logs.push(x, hAt(x, z) - r * (0.95 + 3 * slope), z, Math.min(2 * hw + 1.2 + 1.4 * hash1(qr * 8.8), 1.6 / Math.max(0.3, slope)), a, r, 1, 0)
          nRoots++
        }
      }
    }
  }
  // cairns: a junction and a high end get a stack of four or five stones beside the path
  const cairn = (x: number, z: number, ux: number, uz: number, hw: number, k: number, trail: string) => {
    for (const side of [1, -1]) {
      const cx = x - uz * side * (hw + 1.1), cz = z + ux * side * (hw + 1.1)
      if (nearFire(cx, cz) || edgeAt(cx, cz) < 1.0 || flowAt(cx, cz) > WET || hAt(cx, cz) < 0.8) continue
      let yy = hAt(cx, cz) - 0.06
      const m = 4 + (k & 1)
      for (let j = 0; j < m; j++) {
        const sc = 0.46 * (1 - j * 0.16) * (0.9 + 0.2 * hash1(k * 3.3 + j))
        const jx = (hash1(k + j * 1.9) - 0.5) * 0.08, jz = (hash1(k * 2.1 + j) - 0.5) * 0.08
        rocks.push(cx + jx, yy + sc * 0.22, cz + jz, sc, hash1(k * 5.7 + j) * 6.283, (k + j) % 4, (hash1(j * 3.1 + k) - 0.5) * 0.12, (hash1(j * 7.3 + k) - 0.5) * 0.12)
        yy += sc * 0.62
      }
      features.push({ kind: 'cairn', x: cx, z: cz, trail })
      return
    }
  }
  for (const [lk, l] of lanes.entries()) {
    const n = l.x.length
    const dir = (i: number, j: number): [number, number] => { const tx = l.x[j] - l.x[i], tz = l.z[j] - l.z[i], tl = Math.hypot(tx, tz) || 1; return [tx / tl, tz / tl] }
    if (!l.fromHead && n > 8) { const [ux, uz] = dir(2, 6); cairn(l.x[4], l.z[4], ux, uz, l.w[4] * 0.5, lk * 2 + 1, l.name) }
    if (l.y[n - 1] > 110 && n > 8) { const [ux, uz] = dir(n - 6, n - 2); cairn(l.x[n - 3], l.z[n - 3], ux, uz, l.w[n - 3] * 0.5, lk * 2 + 2, l.name) }
  }

  const trails: Trail[] = lanes.map((l) => {
    const pts = new Float32Array(l.x.length * 3)
    for (let i = 0; i < l.x.length; i++) {
      pts[i * 3] = l.x[i]; pts[i * 3 + 1] = hAt(l.x[i], l.z[i]); pts[i * 3 + 2] = l.z[i]
    }
    return { name: l.name, to: l.to, points: pts, length: Math.round(l.len) }
  })
  return { trails, mask, maskSize: [mw, mh], rect: [minX, minZ, sizeX, sizeZ], trees, rocks, logs, ferns, features }
}
