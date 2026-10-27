/**
 * Procedural tree species — geometry generated from growth rules, no assets.
 *
 *   0 spruce   narrow cone, whorled drooping branches with upturned tips
 *   1 fir      denser, flatter sprays, a sharper spire
 *   2 pine     tall clean bole, crown only in the upper third, tufted
 *   3 maple    recursive branching into a broad rounded crown of leaf clusters
 *   4 oak      lower, wider, more tortuous limbs
 *   5 birch    slender pale stem, ascending limbs with weeping tips
 *   6 aspen    birch-like, narrower, rounder leaves
 *   7 snag     dead trunk, broken top, a few bare stubs
 *
 * Vertex attributes: position, normal (crown-shaped for foliage, for soft lighting), uv,
 * aWind (branch phase, branch weight, leaf flutter, height 0..1 — the slWind contract),
 * aMat (0 bark, 1 leaf-cluster card, 2 needle-spray card, 3 birch bark), aAO.
 */
import * as THREE from 'three'

export interface Species {
  geometry: THREE.BufferGeometry
  height: number
  radius: number
  leaf: THREE.Color
  bark: THREE.Color
  /** impostor box: width, height */
  box: [number, number]
}

function rng(seed: number) {
  let s = seed >>> 0 || 1
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296 }
}

class Builder {
  pos: number[] = []
  nrm: number[] = []
  uv: number[] = []
  wind: number[] = []
  mat: number[] = []
  ao: number[] = []
  idx: number[] = []
  constructor(readonly H: number) {}

  private vert(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, w: [number, number, number], m: number, ao: number) {
    this.pos.push(p.x, p.y, p.z)
    this.nrm.push(n.x, n.y, n.z)
    this.uv.push(u, v)
    this.wind.push(w[0], w[1], w[2], Math.min(1, Math.max(0, p.y / this.H)))
    this.mat.push(m)
    this.ao.push(ao)
    return this.pos.length / 3 - 1
  }

  /** tapered tube along a polyline; uv.x around, uv.y metres along */
  tube(pts: THREE.Vector3[], radii: number[], sides: number, phase: number, w0: number, w1: number, mat: number, ao0 = 0.6, ao1 = 1) {
    const base = this.pos.length / 3
    let along = 0
    const t = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0)
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]
      if (i > 0) along += p.distanceTo(pts[i - 1])
      if (i < pts.length - 1) t.subVectors(pts[i + 1], p).normalize()
      else t.subVectors(p, pts[i - 1]).normalize()
      const ref = Math.abs(t.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : up
      a.crossVectors(t, ref).normalize()
      b.crossVectors(t, a).normalize()
      const f = i / (pts.length - 1)
      for (let s = 0; s <= sides; s++) {
        const ang = (s / sides) * Math.PI * 2
        const n = a.clone().multiplyScalar(Math.cos(ang)).addScaledVector(b, Math.sin(ang))
        const q = p.clone().addScaledVector(n, radii[i])
        this.vert(q, n, s / sides, along, [phase, w0 + (w1 - w0) * f, 0], mat, ao0 + (ao1 - ao0) * f)
      }
    }
    const ring = sides + 1
    for (let i = 0; i < pts.length - 1; i++) for (let s = 0; s < sides; s++) {
      const a0 = base + i * ring + s, a1 = a0 + 1, b0 = a0 + ring, b1 = b0 + 1
      this.idx.push(a0, b0, a1, a1, b0, b1)
    }
  }

  /** a quad card: origin at the middle of its base edge, extends along `along` by len and
   *  ±width/2 along `side`. uv.x along, uv.y across (0..1) */
  card(o: THREE.Vector3, along: THREE.Vector3, side: THREE.Vector3, len: number, width: number, nrmFn: (p: THREE.Vector3) => THREE.Vector3, w: [number, number, number], mat: number, aoFn: (p: THREE.Vector3) => number, bend = 0) {
    const segs = bend > 0 ? 3 : 1
    const base = this.pos.length / 3
    const cn = new THREE.Vector3().crossVectors(along, side).normalize()
    for (let i = 0; i <= segs; i++) {
      const f = i / segs
      for (let j = 0; j <= 1; j++) {
        const p = o.clone().addScaledVector(along, len * f).addScaledVector(side, (j - 0.5) * width)
        p.addScaledVector(cn, -bend * f * f * len)
        p.y -= bend * f * f * len * 0.5
        const ww: [number, number, number] = [w[0], w[1] * (0.4 + 0.6 * f), w[2] * f]
        this.vert(p, nrmFn(p), f, j, ww, mat, aoFn(p))
      }
    }
    for (let i = 0; i < segs; i++) {
      const a0 = base + i * 2, a1 = a0 + 1, b0 = a0 + 2, b1 = a0 + 3
      this.idx.push(a0, a1, b0, b0, a1, b1)
    }
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    g.setAttribute('aWind', new THREE.Float32BufferAttribute(this.wind, 4))
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.mat, 1))
    g.setAttribute('aAO', new THREE.Float32BufferAttribute(this.ao, 1))
    g.setIndex(this.idx)
    g.computeBoundingSphere()
    return g
  }
}

function trunkLine(H: number, lean: number, wobble: number, r: () => number, segs: number): THREE.Vector3[] {
  const pts: THREE.Vector3[] = []
  const la = r() * Math.PI * 2
  for (let i = 0; i <= segs; i++) {
    const f = i / segs
    const x = Math.cos(la) * lean * f * f * H + Math.sin(f * 7 + r()) * wobble * f
    const z = Math.sin(la) * lean * f * f * H + Math.cos(f * 5 + r()) * wobble * f
    pts.push(new THREE.Vector3(x, f * H, z))
  }
  return pts
}

function conifer(kind: 0 | 1 | 2, seed: number): Species {
  const r = rng(seed)
  const H = kind === 2 ? 22 : kind === 1 ? 19 : 18
  const R = kind === 2 ? 3.6 : kind === 1 ? 2.8 : 3.2
  const b = new Builder(H)
  const trunk = trunkLine(H, 0.01, 0.08, r, 10)
  const rb = kind === 2 ? 0.38 : 0.32
  b.tube(trunk, trunk.map((p) => rb * Math.pow(1 - p.y / H, 0.9) + 0.025), 8, r(), 0, 0.05, 0, 0.35, 1)
  const y0 = kind === 2 ? H * 0.55 : H * 0.1
  const step = kind === 2 ? 0.7 : kind === 1 ? 0.36 : 0.42
  let az = r() * 6.28
  const up = new THREE.Vector3(0, 1, 0)
  const crownN = (p: THREE.Vector3) => {
    const c = new THREE.Vector3(0, p.y - R * 0.4, 0)
    return new THREE.Vector3().subVectors(p, c).normalize().lerp(up, 0.25).normalize()
  }
  for (let y = y0; y < H * 0.985; y += step * (0.85 + r() * 0.3)) {
    const t = (y - y0) / (H - y0)
    let env: number
    if (kind === 2) env = Math.sin(Math.min(1, t * 1.1) * Math.PI) * 0.85 + 0.15 * (1 - t)
    else env = Math.pow(1 - t, kind === 1 ? 1.1 : 0.95) * (0.3 + 0.7 * Math.min(1, t * 9))
    const L = Math.max(0.35, R * env * (0.85 + r() * 0.3))
    const nb = kind === 2 ? 4 + Math.floor(r() * 3) : 5 + Math.floor(r() * 3)
    for (let k = 0; k < nb; k++) {
      az += 2.39996 + (r() - 0.5) * 0.5
      const droop = kind === 2 ? 0.05 - 0.25 * (1 - t) : -0.12 - 0.42 * (1 - t) * (1 - t)
      const dir = new THREE.Vector3(Math.cos(az), droop + (r() - 0.5) * 0.1, Math.sin(az)).normalize()
      const side = new THREE.Vector3().crossVectors(dir, up).normalize()
      const o = trunk[Math.min(10, Math.round((y / H) * 10))].clone().setY(y).addScaledVector(dir, 0.08)
      const phase = r()
      const ao = (p: THREE.Vector3) => {
        const rr = Math.hypot(p.x, p.z) / Math.max(0.5, R * env)
        return Math.min(1, (0.25 + 0.75 * Math.min(1, rr)) * (0.55 + 0.45 * t + 0.1))
      }
      const W = Math.min(1.9, 0.45 + L * (kind === 1 ? 0.62 : 0.5))
      const tilt = (kind === 1 ? 0.15 : 0.35) + r() * 0.2
      const s1 = side.clone().applyAxisAngle(dir, tilt)
      const s2 = side.clone().applyAxisAngle(dir, Math.PI / 2 + (r() - 0.5) * 0.4)
      const bend = kind === 2 ? 0.02 : -0.06 * (1 - t)
      b.card(o, dir, s1, L * 1.05, W, crownN, [phase, 1, 0.5], 2, ao, Math.abs(bend))
      b.card(o, dir, s2, L * 1.0, W * 0.75, crownN, [phase, 1, 0.5], 2, ao, Math.abs(bend))
      if (L > 1.6 && kind !== 2) {
        for (const f of [0.38, 0.68]) {
          const sd = side.clone().multiplyScalar(r() < 0.5 ? 1 : -1)
          const sub = dir.clone().addScaledVector(sd, 0.9).normalize()
          sub.y -= 0.08
          const so = o.clone().addScaledVector(dir, L * f)
          b.card(so, sub, new THREE.Vector3().crossVectors(sub, up).normalize().applyAxisAngle(sub, tilt), L * 0.45, W * 0.6, crownN, [phase, 1, 0.6], 2, ao)
        }
      }
      if (kind === 2) {
        // pine tufts: a crossed pair at the tip pointing upward
        const tip = o.clone().addScaledVector(dir, L * 0.9)
        const tu = new THREE.Vector3(dir.x * 0.3, 1, dir.z * 0.3).normalize()
        b.card(tip.clone().addScaledVector(tu, -0.5), tu, side, 1.4, 1.3, crownN, [phase, 1, 0.7], 2, ao)
        b.card(tip.clone().addScaledVector(tu, -0.5), tu, new THREE.Vector3().crossVectors(tu, side).normalize(), 1.4, 1.3, crownN, [phase, 1, 0.7], 2, ao)
        b.tube([o, o.clone().addScaledVector(dir, L * 0.9)], [0.07, 0.03], 3, phase, 0.2, 1, 0, 0.5, 0.8)
      }
    }
  }
  // leader
  const top = trunk[trunk.length - 1]
  b.card(top.clone().setY(H * 0.93), up, new THREE.Vector3(1, 0, 0), H * 0.09, 0.5, crownN, [0.5, 0.6, 0.5], 2, () => 1)
  b.card(top.clone().setY(H * 0.93), up, new THREE.Vector3(0, 0, 1), H * 0.09, 0.5, crownN, [0.5, 0.6, 0.5], 2, () => 1)
  const leaf = kind === 0 ? new THREE.Color(0.045, 0.085, 0.05) : kind === 1 ? new THREE.Color(0.035, 0.075, 0.055) : new THREE.Color(0.07, 0.1, 0.045)
  return { geometry: b.build(), height: H, radius: R, leaf, bark: new THREE.Color(0.11, 0.075, 0.055), box: [R * 2.3, H * 1.04] }
}

function broadleaf(kind: 3 | 4 | 5 | 6, seed: number): Species {
  const r = rng(seed)
  const birch = kind >= 5
  const H = kind === 3 ? 15 : kind === 4 ? 12 : kind === 5 ? 16 : 15
  const R = kind === 3 ? 5.2 : kind === 4 ? 6.2 : kind === 5 ? 3.2 : 2.6
  const b = new Builder(H)
  const barkMat = birch ? 3 : 0
  const crownC = new THREE.Vector3(0, H * (birch ? 0.66 : 0.62), 0)
  const crownS = new THREE.Vector3(R, H * (birch ? 0.36 : 0.4), R)
  const up = new THREE.Vector3(0, 1, 0)
  const crownN = (p: THREE.Vector3) => {
    const d = new THREE.Vector3().subVectors(p, crownC).divide(crownS)
    return d.normalize().lerp(up, 0.2).normalize()
  }
  const aoOf = (p: THREE.Vector3) => {
    const d = new THREE.Vector3().subVectors(p, crownC).divide(crownS).length()
    return Math.min(1, 0.3 + 0.7 * d * d) * (0.75 + 0.25 * Math.min(1, p.y / H + 0.2))
  }
  const leafCluster = (at: THREE.Vector3, size: number, phase: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const dir = new THREE.Vector3(r() - 0.5, r() - 0.3, r() - 0.5).normalize()
      const side = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).cross(dir).normalize()
      const o = at.clone().addScaledVector(dir, -size * 0.45).add(new THREE.Vector3((r() - 0.5) * size * 0.6, (r() - 0.5) * size * 0.4, (r() - 0.5) * size * 0.6))
      if (birch) dir.y -= 0.6
      b.card(o, dir.normalize(), side, size * (0.85 + r() * 0.3), size * (0.85 + r() * 0.3), crownN, [phase, 1, 1], 1, aoOf, birch ? 0.25 : 0)
    }
  }
  const limb = (start: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, depth: number, maxDepth: number, phase: number) => {
    const segs = Math.max(2, 5 - depth)
    const pts: THREE.Vector3[] = [start.clone()]
    const radii: number[] = [rad]
    const d = dir.clone()
    const p = start.clone()
    for (let i = 1; i <= segs; i++) {
      // tropism: up toward light, outward toward the crown shell; birch tips weep
      const toShell = new THREE.Vector3().subVectors(p, crownC).setY(0).normalize()
      d.addScaledVector(up, birch ? (depth >= 2 ? -0.25 : 0.12) : 0.08)
      d.addScaledVector(toShell, 0.06)
      d.add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(kind === 4 ? 0.55 : 0.3)).normalize()
      p.addScaledVector(d, len / segs)
      pts.push(p.clone())
      radii.push(rad * (1 - (i / segs) * 0.55))
    }
    const sides = depth === 0 ? 9 : depth === 1 ? 6 : depth === 2 ? 4 : 3
    b.tube(pts, radii, sides, phase, depth === 0 ? 0 : 0.15 * depth, depth === 0 ? 0.1 : 0.3 * depth + 0.2, barkMat, depth === 0 ? 0.4 : 0.6, 1)
    if (depth >= maxDepth) {
      leafCluster(p, birch ? 1.0 : 1.5, phase, birch ? 6 : 8)
      if (len > 2) leafCluster(pts[Math.floor(pts.length / 2)], birch ? 0.9 : 1.3, phase, birch ? 3 : 4)
      return
    }
    const kids = depth === 0 ? (kind === 4 ? 4 : 3) + Math.floor(r() * 2) : 2 + Math.floor(r() * 2)
    for (let k = 0; k < kids; k++) {
      const f = depth === 0 ? 0.55 + (k / kids) * 0.45 : 0.45 + r() * 0.55
      const at = pts[Math.min(pts.length - 1, Math.round(f * (pts.length - 1)))]
      const spread = (birch ? 0.55 : kind === 4 ? 0.95 : 0.75) + r() * 0.3
      const azim = r() * Math.PI * 2
      const nd = dir.clone().applyAxisAngle(new THREE.Vector3(Math.cos(azim), 0, Math.sin(azim)), spread).normalize()
      limb(at, nd, len * (0.62 + r() * 0.12), rad * 0.58, depth + 1, maxDepth, depth === 0 ? r() : phase)
    }
  }
  if (birch) {
    // the stem runs to the top; limbs leave it all the way up
    const stem = trunkLine(H, 0.025, 0.12, r, 12)
    b.tube(stem, stem.map((p) => 0.2 * Math.pow(1 - p.y / H, 0.8) + 0.02), 9, r(), 0, 0.1, barkMat, 0.45, 1)
    let az = r() * 6.28
    for (let y = H * 0.32; y < H * 0.95; y += 0.55 + r() * 0.4) {
      az += 2.4
      const t = (y - H * 0.32) / (H * 0.63)
      const at = stem[Math.round((y / H) * 12)].clone().setY(y)
      const dir = new THREE.Vector3(Math.cos(az), 0.55 + t * 0.5, Math.sin(az)).normalize()
      limb(at, dir, R * (1.05 - t * 0.6) * (0.8 + r() * 0.3), 0.05, 2, 3, r())
    }
    leafCluster(new THREE.Vector3(stem[12].x, H * 0.97, stem[12].z), 1.1, r(), 6)
  } else {
    const fork = H * (kind === 4 ? 0.3 : 0.38)
    const trunk = trunkLine(fork, 0.04, 0.15, r, 5)
    b.tube(trunk, trunk.map((p) => (kind === 4 ? 0.48 : 0.36) * (1 - (p.y / fork) * 0.3)), 10, r(), 0, 0.05, barkMat, 0.4, 0.8)
    const top = trunk[trunk.length - 1]
    const nLimbs = kind === 4 ? 4 : 3
    for (let k = 0; k < nLimbs; k++) {
      const a = (k / nLimbs) * Math.PI * 2 + r()
      const dir = new THREE.Vector3(Math.cos(a) * 0.6, 1, Math.sin(a) * 0.6).normalize()
      limb(top, dir, H * (kind === 4 ? 0.36 : 0.4), kind === 4 ? 0.3 : 0.24, 1, 3, r())
    }
  }
  const leaf = kind === 3 ? new THREE.Color(0.075, 0.12, 0.035) : kind === 4 ? new THREE.Color(0.06, 0.1, 0.03) : kind === 5 ? new THREE.Color(0.11, 0.15, 0.035) : new THREE.Color(0.1, 0.14, 0.04)
  const bark = birch ? new THREE.Color(0.62, 0.6, 0.56) : new THREE.Color(0.1, 0.08, 0.06)
  return { geometry: b.build(), height: H, radius: R, leaf, bark, box: [R * 2.5, H * 1.08] }
}

function snag(seed: number): Species {
  const r = rng(seed)
  const H = 12
  const b = new Builder(H)
  const trunk = trunkLine(H, 0.03, 0.1, r, 8)
  b.tube(trunk, trunk.map((p) => 0.3 * Math.pow(1 - p.y / H, 0.6) + 0.04), 7, r(), 0, 0.02, 0, 0.5, 1)
  for (let i = 0; i < 7; i++) {
    const y = H * (0.3 + r() * 0.6)
    const a = r() * 6.28
    const o = trunk[Math.round((y / H) * 8)].clone().setY(y)
    const d = new THREE.Vector3(Math.cos(a), -0.1 + r() * 0.4, Math.sin(a)).normalize()
    b.tube([o, o.clone().addScaledVector(d, 0.6 + r() * 1.6)], [0.07, 0.015], 4, r(), 0.1, 0.4, 0, 0.6, 1)
  }
  return { geometry: b.build(), height: H, radius: 1.6, leaf: new THREE.Color(0.1, 0.1, 0.1), bark: new THREE.Color(0.2, 0.18, 0.16), box: [4, H * 1.04] }
}

export function buildSpecies(seed: number): Species[] {
  const s = Math.floor(seed * 1e6)
  return [
    conifer(0, s + 11), conifer(1, s + 23), conifer(2, s + 37),
    broadleaf(3, s + 41), broadleaf(4, s + 53), broadleaf(5, s + 67), broadleaf(6, s + 79),
    snag(s + 97),
  ]
}
