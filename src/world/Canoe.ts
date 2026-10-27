/**
 * A cedar-strip canoe pulled up on the shore below the camp, two paddles with it.
 *
 * The spot is chosen from the bake, so every seed has one (or none, if its shore has no beach): a
 * gentle sandy slope into open water, 25–90 m from the fire and close to a trail, clear of trees, rocks
 * and the tread. The forefoot touches the lapping line; the hull is pitched and rolled to the beach
 * and let down until its keel meets the sand.
 *
 * The hull is lofted from real lines: a sheer that sweeps up at the ends, a rockered keel rising into
 * recurved stems, superelliptic sections that go from full amidships to a fine V at the ends. Its strip
 * coordinate is the girth measured down from the gunwale, so the lower strips run out at the stems the
 * way they do on a real hull. Ash gunwales, walnut decks, a carved yoke, two cane seats, ribs, brass
 * stem bands. Everything is baked into world space once (it never moves): one draw, one shadow draw,
 * a contact-shadow decal on the sand. The wood is varnished (sun specular plus a sky reflection),
 * worn at the keel, and dark where the lapping water wets it. All motion is from absolute time.
 */
import * as THREE from 'three'
import { compose } from '../vendor/shader-library/core'
import { slValue } from '../vendor/shader-library/noise/value'
import { slHash } from '../vendor/shader-library/noise/hash'
import { slDither } from '../vendor/shader-library/noise/dither'
import { rng } from './rng'
import { G, twUniforms, twLighting, twClouds, TW_VERT, twClip } from '../render/globals'
import type { Trail } from './bake/terrain.worker'

const lib = compose(twUniforms, twLighting, twClouds, slValue, slHash, slDither)

/** a 16-foot tandem: length, beam at the gunwales */
const L = 4.88
const B = 0.89

/** where the canoe lies, for looks that redraw the world from depth (Two Forks): xyz centre + length,
 *  then the bow direction (x, z), the beam, and whether there is a canoe at all */
export const CANOE_U = {
  uCanoeA: { value: new THREE.Vector4(0, 0, 0, L) },
  uCanoeB: { value: new THREE.Vector4(1, 0, B, 0) },
}

const sstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)))
  return t * t * (3 - 2 * t)
}
/** the lines, by s = |2u − 1| (0 amidships, 1 at the stems) */
const gunAt = (s: number): number => 0.33 + 0.25 * s ** 3.2
const keelAt = (s: number): number => {
  const g = gunAt(s), k0 = 0.05 * s * s
  return k0 + (g - k0) * Math.pow(sstep(0.78, 1, s), 1.6)
}
const halfB = (s: number): number => (B / 2) * Math.pow(Math.max(0, 1 - s ** 2.3), 0.62)
const fullness = (s: number): number => 2.6 - 1.0 * s ** 1.5
const sOf = (u: number): number => Math.abs(2 * u - 1)

/** a point on the hull: u along (0 stern … 1 bow), th around (−π/2 port gunwale … 0 keel … π/2 starboard) */
function hullAt(u: number, th: number, out = new THREE.Vector3()): THREE.Vector3 {
  const s = sOf(u)
  const w = halfB(s), g = gunAt(s), k = keelAt(s), e = 2 / fullness(s)
  const sn = Math.sin(th), cs = Math.cos(th)
  return out.set((u - 0.5) * L, g - (g - k) * Math.pow(Math.abs(cs), e), Math.sign(sn) * w * Math.pow(Math.abs(sn), e))
}

/** the hull's half-width at height y in the section at u (inside the planking) */
function halfWidthAt(u: number, y: number): number {
  const s = sOf(u)
  const w = halfB(s), g = gunAt(s), k = keelAt(s), e = 2 / fullness(s)
  const c = Math.pow(Math.min(1, Math.max(0, (g - y) / Math.max(g - k, 1e-4))), 1 / e)
  return w * Math.pow(Math.sqrt(Math.max(0, 1 - c * c)), e)
}

/** where the canoe lies: the world transform of its hull frame (x along, bow at +x), and its axis */
export interface CanoeSite {
  center: THREE.Vector3
  /** stern → bow, horizontal */
  dir: THREE.Vector3
  /** across, horizontal: the side the leaning paddle (and the view) is on */
  side: THREE.Vector3
  stern: THREE.Vector3
  bow: THREE.Vector3
}

// ─── the wood ───
const VERT = /* glsl */ `
attribute vec4 aC; // kind, along (m), across / girth (m), girth fraction (0 gunwale … 1 keel)
varying vec3 vWorld; varying vec3 vN; varying vec4 vC;
void main() {
  vWorld = position; vN = normal; vC = aC;
  // the planking has no thickness and its bottom rests a few mm into the sand, so seen from inside
  // the hull the beach would show through the floor: the whole boat is drawn 4.5 cm nearer along the
  // line of sight (same picture position, its own parts keep their order)
  vec4 mv = viewMatrix * vec4(position, 1.0);
  mv.xyz *= 1.0 - 0.045 / max(length(mv.xyz), 0.5);
  gl_Position = projectionMatrix * mv;
}
`
const FRAG = /* glsl */ `
varying vec3 vWorld; varying vec3 vN; varying vec4 vC;
// fine grain running along a board: wavy late-wood lines, a slow figure
float grain(vec2 p, float seed) {
  float w = slValueNoise2(vec2(p.x * 0.9 + seed * 17.0, p.y * 7.0)) * 2.0 + slValueNoise2(vec2(p.x * 3.1, p.y * 19.0 + seed)) * 0.5;
  return 0.5 + 0.5 * sin((p.y * 60.0 + w * 2.6 + seed * 9.0) * 6.2831853);
}
void main() {
  ${twClip}
  float kind = floor(vC.x + 0.5);
  vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
  vec3 v = normalize(cameraPosition - vWorld);
  float dist = length(cameraPosition - vWorld);
  float fine = 1.0 - smoothstep(18.0, 90.0, dist);
  bool inside = kind < 0.5 && !gl_FrontFacing;
  vec3 alb; float rough = 0.24, spec = 0.9, ao = 1.0, gloss = 1.0, wetK = 1.0;
  if (kind < 0.5) {
    // cedar strips: each its own tone, from blond heartwood to red-brown, a maple/walnut accent pair
    float s = vC.z / 0.0195;
    float id = floor(s), f = fract(s);
    float h = slHash11(id * 7.31 + 3.0);
    vec3 c = mix(vec3(0.54, 0.29, 0.12), vec3(0.30, 0.11, 0.045), smoothstep(0.08, 0.92, h));
    c = mix(c, vec3(0.19, 0.07, 0.03), step(0.88, h) * 0.6);
    if (id == 4.0) c = vec3(0.62, 0.45, 0.25);
    if (id == 5.0) c = vec3(0.09, 0.045, 0.022);
    float gr = grain(vec2(vC.y + h * 7.0, f * 0.0195 + id * 0.37), h);
    c *= mix(1.0, 0.8 + 0.32 * gr, 0.55 * fine);
    c *= 0.88 + 0.24 * slValueNoise2(vec2(vC.y * 2.3, id * 3.1));
    // the glue line between strips
    float aa = fwidth(s) * 1.2 + 0.04;
    float seam = 1.0 - smoothstep(0.0, aa, min(f, 1.0 - f));
    c *= 1.0 - 0.32 * seam * fine;
    alb = c;
    if (inside) {
      alb *= 0.9;
      ao = mix(1.0, 0.62, smoothstep(0.2, 1.0, vC.w));
      wetK = 0.0;
    } else {
      // the keel line and stems are scuffed to bare, pale, matte wood from being dragged up beaches
      float keel = smoothstep(0.9, 0.985, vC.w + (slValueNoise2(vec2(vC.y * 6.0, 1.7)) - 0.5) * 0.05);
      float scr = smoothstep(0.55, 0.9, slValueNoise2(vec2(vC.y * 3.0, vC.z * 90.0))) * smoothstep(0.75, 0.95, vC.w);
      float wear = max(keel, scr * 0.8);
      alb = mix(alb, vec3(0.44, 0.33, 0.22) * (0.85 + 0.2 * gr), wear * 0.8);
      gloss = 1.0 - wear * 0.85;
      rough = mix(rough, 0.75, wear);
    }
  } else if (kind < 1.5 || (kind > 2.5 && kind < 3.5)) {
    // ash: gunwales, yoke, thwart, seat frames — honey under old varnish, tight dark latewood
    float gr = grain(vec2(vC.y, vC.z * 3.0), kind);
    alb = vec3(0.36, 0.22, 0.1) * mix(1.0, 0.8 + 0.28 * gr, 0.7 * fine);
    rough = 0.3;
  } else if (kind < 2.5) {
    // the walnut deck plates
    float gr = grain(vec2(vC.y * 2.0, vC.z * 2.0), 3.0);
    alb = vec3(0.11, 0.055, 0.028) * mix(1.0, 0.75 + 0.45 * gr, 0.8 * fine);
    rough = 0.22;
  } else if (kind < 4.5) {
    // cane: the six-way weave, open between strands
    vec2 p = vC.yz / 0.011;
    float sw = 0.2;
    float a = 1.0 - smoothstep(sw, sw + 0.12, abs(fract(p.x) - 0.5));
    float b = 1.0 - smoothstep(sw, sw + 0.12, abs(fract(p.y) - 0.5));
    float d1 = 1.0 - smoothstep(sw * 0.8, sw * 0.8 + 0.12, abs(fract((p.x + p.y) * 0.7071) - 0.5));
    float d2 = 1.0 - smoothstep(sw * 0.8, sw * 0.8 + 0.12, abs(fract((p.x - p.y) * 0.7071) - 0.5));
    float strand = max(max(a, b), max(d1, d2));
    float pxSize = fwidth(p.x);
    float open = (1.0 - strand) * (1.0 - smoothstep(0.25, 0.6, pxSize));
    if (open > 0.5) discard;
    alb = vec3(0.46, 0.32, 0.15) * (0.82 + 0.18 * max(a, b));
    rough = 0.38; spec = 0.6;
    ao = 0.85;
  } else if (kind < 5.5) {
    // ribs: steamed ash, darker with age where feet go
    float gr = grain(vec2(vC.z, vC.y * 3.0), 5.0);
    alb = vec3(0.33, 0.18, 0.08) * mix(1.0, 0.8 + 0.28 * gr, 0.7 * fine);
    ao = mix(1.0, 0.7, smoothstep(0.3, 1.0, vC.w));
    rough = 0.3;
  } else if (kind < 6.5) {
    // a laminated paddle: ash with a cherry centre stave and two thin cherry pinstripes, oiled
    float st = floor(vC.z / 0.03 + 0.5);
    float h = step(abs(st), 0.5) + step(2.5, abs(st)) * step(abs(st), 3.5);
    vec3 c = mix(vec3(0.34, 0.22, 0.11), vec3(0.24, 0.1, 0.045), h);
    float gr = grain(vec2(vC.y, vC.z * 3.0), st);
    alb = c * mix(1.0, 0.8 + 0.3 * gr, 0.7 * fine);
    rough = 0.34;
  } else {
    // brass stem bands, gone brown with patina
    alb = vec3(0.34, 0.21, 0.08) * (0.8 + 0.3 * slValueNoise2(vC.yz * 40.0));
    rough = 0.4; spec = 2.0;
  }
  // wet: the lapping line climbs and falls on the hull, the sand-side planking stays darker below it
  float t = uTime;
  float wl = 0.03 + 0.025 * sin(t * 0.83 + vWorld.x * 0.6 + vWorld.z * 0.4) + 0.012 * sin(t * 1.9 + vWorld.x * 1.7);
  float wet = smoothstep(wl + 0.11, wl - 0.01, vWorld.y) * wetK;
  alb *= mix(1.0, 0.58, wet);
  rough = mix(rough, 0.07, wet);
  // the sand beneath shades the bottom and the outside of the hull near it
  float gnd = slHeightBilinear(tHeight, vWorld.xz, uWorld);
  if (!inside) ao *= mix(0.5, 1.0, smoothstep(0.0, 0.32, vWorld.y - gnd));
  float sunVis = twShadowAt(vWorld, n) * twCloudShadow(vWorld);
  vec3 col = twShade(alb, n, v, vWorld, rough, ao, 0.0, 0.0, spec * gloss, sunVis);
  // varnish: the sky in the finish, strongest at grazing
  float nv = max(dot(n, v), 0.0);
  float F = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
  col += twAmbient(reflect(-v, n)) * F * (0.55 * gloss + 0.4 * wet) * ao;
  gl_FragColor = vec4(col, 1.0);
}
`

// ─── the contact shadow on the sand: multiplies what is under it, leaves the G-buffer alone ───
const DECAL_VERT = /* glsl */ `
attribute vec2 aL; // hull frame: along, across (m)
varying vec2 vL;
void main() {
  vL = aL;
  gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
}
`
const DECAL_FRAG = /* glsl */ `
varying vec2 vL;
uniform float uLen, uBeam;
void main() {
  float u = clamp(vL.x / uLen + 0.5, 0.0, 1.0);
  float s = abs(2.0 * u - 1.0);
  float hw = uBeam * 0.5 * pow(max(0.0, 1.0 - pow(s, 2.3)), 0.62) * 0.8;
  float dz = max(abs(vL.y) - hw, 0.0);
  float dx = max(abs(vL.x) - uLen * 0.43, 0.0);
  float d = length(vec2(dz, dx));
  float occ = 0.42 * exp(-d * d / 0.03) + 0.2 * exp(-d * d / 0.35);
  gl_FragColor = vec4(vec3(1.0 - occ), 1.0);
  twGB = vec4(1.0);
}
`

const SHADOW_VERT = /* glsl */ `void main() { gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`
const SHADOW_FRAG = /* glsl */ `void main() { gl_FragColor = vec4(1.0); }`

/** an indexed part in the hull's frame */
interface Part { pos: number[]; c: number[]; idx: number[] }
const part = (): Part => ({ pos: [], c: [], idx: [] })

/** a grid of (ni+1)·(nj+1) points into a part (quads i×j) */
function grid(p: Part, ni: number, nj: number, at: (i: number, j: number) => [number, number, number, number, number, number, number]): void {
  const base = p.pos.length / 3
  for (let i = 0; i <= ni; i++) for (let j = 0; j <= nj; j++) {
    const [x, y, z, k, a, b, w] = at(i, j)
    p.pos.push(x, y, z); p.c.push(k, a, b, w)
  }
  for (let i = 0; i < ni; i++) for (let j = 0; j < nj; j++) {
    const a = base + i * (nj + 1) + j, b = a + nj + 1
    p.idx.push(a, b, a + 1, a + 1, b, b + 1)
  }
}

/** a tube along a path (closed round section, half sizes a across × b up) */
function tube(p: Part, path: THREE.Vector3[], a: number, b: number, kind: number, segs = 10, squareness = 1): void {
  const up = new THREE.Vector3(0, 1, 0)
  const T = new THREE.Vector3(), X = new THREE.Vector3(), Y = new THREE.Vector3()
  let along = 0
  grid(p, path.length - 1, segs, (i, j) => {
    const i0 = Math.max(0, i - 1), i1 = Math.min(path.length - 1, i + 1)
    T.subVectors(path[i1], path[i0]).normalize()
    X.crossVectors(T, up)
    if (X.lengthSq() < 1e-6) X.set(0, 0, 1)
    X.normalize()
    Y.crossVectors(X, T).normalize()
    if (j === 0 && i > 0) along += path[i].distanceTo(path[i - 1])
    const f = (j / segs) * Math.PI * 2
    const c = Math.cos(f), s = Math.sin(f)
    const cx = Math.sign(c) * Math.pow(Math.abs(c), squareness), cy = Math.sign(s) * Math.pow(Math.abs(s), squareness)
    const q = path[i]
    return [q.x + X.x * cx * a + Y.x * cy * b, q.y + X.y * cx * a + Y.y * cy * b, q.z + X.z * cx * a + Y.z * cy * b, kind, along, f * 0.01, 0]
  })
}

/** an axis-aligned box in the hull frame, its top optionally dipped (the yoke's carved neck) */
function box(p: Part, cx: number, cy: number, cz: number, sx: number, sy: number, sz: number, kind: number, dip = 0): void {
  const g = new THREE.BoxGeometry(sx, sy, sz, 1, 1, dip > 0 ? 16 : 1)
  const P = g.getAttribute('position')
  const base = p.pos.length / 3
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i)
    const d = dip * Math.exp(-((z / 0.11) ** 2))
    p.pos.push(cx + x, cy + y - d, cz + z)
    // grain runs along the long side
    if (sz > sx) p.c.push(kind, cz + z, cx + x + y, 0)
    else p.c.push(kind, cx + x, cz + z + y, 0)
  }
  const I = g.index!
  for (let i = 0; i < I.count; i++) p.idx.push(base + I.getX(i))
  g.dispose()
}

/** a beavertail paddle, built along +y from its blade tip (0) to its grip (1.45 m), then placed */
function paddle(p: Part, tip: THREE.Vector3, dir: THREE.Vector3): void {
  const D = dir.clone().normalize()
  const X = new THREE.Vector3().crossVectors(D, new THREE.Vector3(0, 1, 0))
  if (X.lengthSq() < 1e-6) X.set(1, 0, 0)
  X.normalize()
  const Z = new THREE.Vector3().crossVectors(X, D).normalize()
  const at = (x: number, y: number, z: number): [number, number, number] =>
    [tip.x + X.x * x + D.x * y + Z.x * z, tip.y + X.y * x + D.y * y + Z.y * z, tip.z + X.z * x + D.z * y + Z.z * z]
  const BL = 0.66
  // the blade: a lens, widest a third of the way up, thin at its rim
  const bw = (t: number): number => 0.095 * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(t, 0.78))), 0.55) + 0.004
  const th = (t: number, v: number): number => (0.003 + 0.011 * t) * Math.pow(Math.max(0, 1 - v * v), 0.5) + 0.0006
  for (const face of [1, -1]) {
    grid(p, 24, 10, (i, j) => {
      const t = i / 24, v = (j / 10) * 2 - 1
      const x = v * bw(t) * face
      const [px, py, pz] = at(x, t * BL, face * th(t, v))
      return [px, py, pz, 6, t * BL, x, 0]
    })
  }
  // throat, shaft and pear grip: a lathe
  const prof: [number, number][] = [[0.6, 0.006], [0.66, 0.014], [0.74, 0.0165], [1.3, 0.0165], [1.36, 0.016], [1.39, 0.026], [1.42, 0.03], [1.44, 0.024], [1.452, 0.01], [1.455, 0.001]]
  const n = 10
  grid(p, prof.length - 1, n, (i, j) => {
    const [y, r] = prof[i]
    const f = (j / n) * Math.PI * 2
    // the grip is wider across than through
    const [px, py, pz] = at(Math.cos(f) * r, y, Math.sin(f) * r * (y > 1.37 ? 0.62 : 1.0))
    return [px, py, pz, 6, y, Math.cos(f) * 0.01, 0]
  })
}

/**
 * The beach: a shoreline point 25–90 m from the fire with a gentle slope into open water, the
 * hull's footprint clear of trees, rocks and trails, and near one (the walk down to it).
 */
function findSite(
  heightAt: (x: number, z: number) => number, fire: [number, number, number], trails: Trail[],
  trees: Float32Array, rocks: Float32Array, rand: () => number,
): { x: number; z: number; water: THREE.Vector2 } | null {
  const [fx, , fz] = fire
  const R = 160
  const near = (arr: Float32Array, min: number): number[] => {
    const out: number[] = []
    for (let o = 0; o + 7 < arr.length; o += 8) {
      if (arr[o + 3] < min) continue
      if (Math.abs(arr[o] - fx) < R && Math.abs(arr[o + 2] - fz) < R) out.push(arr[o], arr[o + 2], arr[o + 3])
    }
    return out
  }
  const T = near(trees, 0), K = near(rocks, 0.25)
  const tp: number[] = [], shore: number[] = []
  for (const t of trails) {
    const isShore = /shore/i.test(t.name) || /shore|lake/i.test(t.to)
    for (let o = 0; o + 2 < t.points.length; o += 3) {
      const x = t.points[o], z = t.points[o + 2]
      if (Math.abs(x - fx) > R || Math.abs(z - fz) > R) continue
      tp.push(x, z)
      if (isShore) shore.push(x, z)
    }
  }
  const segDist = (px: number, pz: number, ax: number, az: number, bx: number, bz: number): number => {
    const vx = bx - ax, vz = bz - az
    const t = Math.min(1, Math.max(0, ((px - ax) * vx + (pz - az) * vz) / (vx * vx + vz * vz)))
    return Math.hypot(px - ax - vx * t, pz - az - vz * t)
  }
  let best: { x: number; z: number; water: THREE.Vector2 } | null = null, bestScore = Infinity
  for (const strict of [true, false]) {
    for (let k = 0; k < 360; k++) {
      const a = (k / 360) * Math.PI * 2
      const dx = Math.cos(a), dz = Math.sin(a)
      if (heightAt(fx + dx * 20, fz + dz * 20) < 0.3) continue
      let r = 20, hit = false
      for (; r <= (strict ? 95 : 260); r += 0.5) if (heightAt(fx + dx * r, fz + dz * r) < 0.05) { hit = true; break }
      if (!hit) continue
      const sx = fx + dx * r, sz = fz + dz * r
      const e = 1.5
      const gx = (heightAt(sx + e, sz) - heightAt(sx - e, sz)) / (2 * e)
      const gz = (heightAt(sx, sz + e) - heightAt(sx, sz - e)) / (2 * e)
      const slope = Math.hypot(gx, gz)
      if (slope < 0.015 || slope > (strict ? 0.2 : 0.35)) continue
      const wx = -gx / slope, wz = -gz / slope
      // a beach behind, open water ahead
      const hb = heightAt(sx - wx * 3.5, sz - wz * 3.5), hb2 = heightAt(sx - wx * 6, sz - wz * 6)
      if (hb < 0.08 || hb > 0.9 || hb2 > 1.6) continue
      if (heightAt(sx + wx * 8, sz + wz * 8) > -0.15 || heightAt(sx + wx * 20, sz + wz * 20) > -0.4) continue
      // the footprint: the hull lies up the beach from here (any heading within 35° of the fall line)
      const ax = sx - wx * 5, az = sz - wz * 5
      let clear = true
      for (let i = 0; i < T.length && clear; i += 3) if (segDist(T[i], T[i + 1], sx, sz, ax, az) < 3.2 + 0.55 * T[i + 2]) clear = false
      for (let i = 0; i < K.length && clear; i += 3) if (segDist(K[i], K[i + 1], sx, sz, ax, az) < 1.3 + 0.8 * K[i + 2]) clear = false
      let dTrail = Infinity
      for (let i = 0; i < tp.length; i += 2) dTrail = Math.min(dTrail, segDist(tp[i], tp[i + 1], sx, sz, ax, az))
      if (strict && (!clear || dTrail < 2.8)) continue
      let dShore = Infinity
      for (let i = 0; i < shore.length; i += 2) dShore = Math.min(dShore, Math.hypot(shore[i] - (sx + ax) / 2, shore[i + 1] - (sz + az) / 2))
      const score =
        Math.abs(r - 46) / 18 + Math.abs(slope - 0.07) * 9 + (clear ? 0 : 6) + (dTrail < 2.8 ? 4 : 0) +
        (Number.isFinite(dShore) ? Math.max(0, dShore - 10) / 8 + Math.max(0, 4 - dShore) : 1.5) + Math.abs(hb - 0.3) * 1.5 + rand() * 0.35
      if (score < bestScore) { bestScore = score; best = { x: sx, z: sz, water: new THREE.Vector2(wx, wz) } }
    }
    if (best) break
  }
  return best
}

export class Canoe {
  readonly group = new THREE.Group()
  readonly shadowGroup = new THREE.Group()
  /** where it lies (null when this seed's shore has no beach for it) */
  readonly site: CanoeSite | null = null
  /** collision circles for the camera: x, z, r, top (4 floats each) */
  readonly circles: Float32Array = new Float32Array(0)
  private readonly disposables: { dispose(): void }[] = []

  constructor(heightAt: (x: number, z: number) => number, fire: [number, number, number], trails: Trail[], trees: Float32Array, rocks: Float32Array, seed: number) {
    this.group.name = 'canoe'
    const rand = rng(seed + 0.731)
    const spot = findSite(heightAt, fire, trails, trees, rocks, rand)
    if (!spot) return
    // the heading: off the fall line by 18–32°, toward the camp's side when there is a choice
    const sgn = rand() < 0.5 ? -1 : 1
    const turn = sgn * (0.32 + rand() * 0.24)
    const c = Math.cos(turn), s = Math.sin(turn)
    const ax = spot.water.x * c - spot.water.y * s, az = spot.water.x * s + spot.water.y * c
    // the forefoot (about 0.3 m in from the stem) on the lapping line
    let bx = spot.x, bz = spot.z
    for (let i = 0; i < 80 && heightAt(bx, bz) > -0.04; i++) { bx += ax * 0.05; bz += az * 0.05 }
    for (let i = 0; i < 80 && heightAt(bx, bz) < -0.06; i++) { bx -= ax * 0.05; bz -= az * 0.05 }
    const cx = bx - ax * (L / 2 - 0.3), cz = bz - az * (L / 2 - 0.3)
    // pitch to the beach under the bilges, a little roll onto one side
    const hS = heightAt(cx - ax * 1.4, cz - az * 1.4), hB = Math.max(heightAt(cx + ax * 1.4, cz + az * 1.4), -0.25)
    const pitch = Math.atan2(hB - hS, 2.8)
    const lat = new THREE.Vector3(-az, 0, ax)
    const roll = 0.045 * (rand() < 0.5 ? -1 : 1)
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-az, ax))
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), pitch))
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), roll))
    const M = new THREE.Matrix4().compose(new THREE.Vector3(cx, 0, cz), q, new THREE.Vector3(1, 1, 1))

    // ── the hull ──
    const hull = part()
    const NU = 112, NV = 36
    const us: number[] = []
    for (let i = 0; i <= NU; i++) {
      const t = (i / NU) * 2 - 1
      us.push(0.5 + 0.5 * Math.sign(t) * (1 - Math.pow(1 - Math.abs(t), 1.35)))
    }
    const P = new THREE.Vector3(), Q = new THREE.Vector3()
    for (let i = 0; i <= NU; i++) {
      const u = us[i]
      const pts: THREE.Vector3[] = []
      for (let j = 0; j <= NV; j++) pts.push(hullAt(u, -Math.PI / 2 + (j / NV) * Math.PI))
      const cum = [0]
      for (let j = 1; j <= NV; j++) cum.push(cum[j - 1] + pts[j].distanceTo(pts[j - 1]))
      const half = Math.max(cum[NV / 2], 1e-5), tot = cum[NV]
      for (let j = 0; j <= NV; j++) {
        const arc = j <= NV / 2 ? cum[j] : tot - cum[j]
        hull.pos.push(pts[j].x, pts[j].y, pts[j].z)
        hull.c.push(0, (u - 0.5) * L, arc, Math.min(1, arc / half))
      }
    }
    for (let i = 0; i < NU; i++) for (let j = 0; j < NV; j++) {
      const a = i * (NV + 1) + j, b = a + NV + 1
      hull.idx.push(a, b, a + 1, a + 1, b, b + 1)
    }
    // let it down onto the sand: the lowest point of the bottom 6 mm into it
    let dy = Infinity
    for (let o = 0; o < hull.pos.length; o += 3) {
      if (hull.c[(o / 3) * 4 + 3] < 0.5) continue
      P.set(hull.pos[o], hull.pos[o + 1], hull.pos[o + 2]).applyMatrix4(M)
      dy = Math.min(dy, P.y - heightAt(P.x, P.z))
    }
    M.premultiply(new THREE.Matrix4().makeTranslation(0, -dy - 0.006, 0))
    const inv = M.clone().invert()

    // ── gunwales: one rounded rail over each sheer edge (outwale and inwale as one) ──
    const trim = part()
    for (const side of [-1, 1]) {
      const path: THREE.Vector3[] = []
      for (let i = 0; i <= 90; i++) {
        const u = 0.006 + (i / 90) * 0.988
        const sv = sOf(u)
        path.push(new THREE.Vector3((u - 0.5) * L, gunAt(sv) + 0.004, side * halfB(sv)))
      }
      tube(trim, path, 0.024, 0.015, 1, 12, 0.6)
    }
    // the decks: walnut plates crowned between the sheers at each end
    for (const end of [0, 1]) {
      grid(trim, 10, 8, (i, j) => {
        const sv = 0.83 + 0.165 * (i / 10)
        const u = end ? 0.5 + 0.5 * sv : 0.5 - 0.5 * sv
        const zf = (j / 8) * 2 - 1
        const w = halfB(sv)
        const y = gunAt(sv) + 0.011 + 0.012 * (1 - zf * zf) * (1 - (sv - 0.83) / 0.33)
        return [(u - 0.5) * L, y, zf * w * 0.97, 2, (u - 0.5) * L, zf * w, 0]
      })
    }
    // brass stem bands, keel to deck at each end
    for (const end of [-1, 1]) {
      const path: THREE.Vector3[] = []
      for (let i = 0; i <= 24; i++) {
        const sv = 0.74 + (i / 24) * 0.26
        path.push(new THREE.Vector3(end * sv * L * 0.5, keelAt(sv), 0))
      }
      tube(trim, path, 0.009, 0.009, 8, 8)
    }
    // the yoke (carved) amidships and a thwart aft of it
    {
      const yy = gunAt(0) - 0.038
      const hw = halfWidthAt(0.5, yy) - 0.004
      box(trim, 0, yy, 0, 0.075, 0.024, hw * 2, 3, 0.011)
      const ut = 0.33, st = sOf(ut), yt = gunAt(st) - 0.04
      const ht = halfWidthAt(ut, yt) - 0.004
      box(trim, (ut - 0.5) * L, yt, 0, 0.05, 0.022, ht * 2, 3)
    }
    // two cane seats hung from the gunwales
    const cane = part()
    for (const [us0, depth] of [[0.17, 0.25], [0.79, 0.21]] as const) {
      const sv = sOf(us0), x = (us0 - 0.5) * L
      const ys = gunAt(sv) - 0.115
      const x0 = x - depth / 2, x1 = x + depth / 2
      const hw0 = halfWidthAt(x0 / L + 0.5, ys), hw1 = halfWidthAt(x1 / L + 0.5, ys)
      const hw = Math.min(hw0, hw1) - 0.012
      box(trim, x0 + 0.017, ys, 0, 0.034, 0.024, hw0 * 2 - 0.02, 3)
      box(trim, x1 - 0.017, ys, 0, 0.034, 0.024, hw1 * 2 - 0.02, 3)
      for (const sd of [-1, 1]) {
        box(trim, x, ys, sd * (hw - 0.017), depth - 0.02, 0.024, 0.034, 3)
        for (const xe of [x0 + 0.017, x1 - 0.017]) {
          const hz = halfWidthAt(xe / L + 0.5, ys) - 0.03
          const gy = gunAt(sOf(xe / L + 0.5))
          box(trim, xe, (ys + gy) / 2, sd * hz, 0.014, gy - ys, 0.014, 3)
        }
      }
      grid(cane, 1, 1, (i, j) => {
        const cx2 = x0 + 0.03 + i * (depth - 0.06), cz2 = -hw + 0.03 + j * (hw * 2 - 0.06)
        return [cx2, ys + 0.004, cz2, 4, cx2, cz2, 0]
      })
    }
    // ribs, every quarter metre: half-round, standing proud of the planking inside
    const ribs = part()
    for (let x = -1.875; x <= 1.88; x += 0.25) {
      const cols = [-0.022, 0, 0.022]
      grid(ribs, 2, 26, (ci, j) => {
        const u = (x + cols[ci]) / L + 0.5
        const th = -Math.PI / 2 + 0.07 + (j / 26) * (Math.PI - 0.14)
        hullAt(u, th, P)
        hullAt(u, th + 0.01, Q)
        const tz = Q.z - P.z, ty = Q.y - P.y, tl = Math.hypot(tz, ty) || 1
        let nz = -ty / tl, ny = tz / tl
        const s0 = sOf(u)
        if ((0 - P.z) * nz + (gunAt(s0) * 0.7 - P.y) * ny < 0) { nz = -nz; ny = -ny }
        const off = ci === 1 ? 0.01 : 0.003
        return [P.x, P.y + ny * off, P.z + nz * off, 5, cols[ci], th * 0.3, 1 - Math.abs(th) / (Math.PI / 2)]
      })
    }
    // the paddles: one stowed inside, blade on the floor, shaft over the yoke; one propped against the
    // gunwale on the near side, its blade on the sand
    const pads = part()
    const sideK = rand() < 0.5 ? -1 : 1
    {
      const tip = new THREE.Vector3(1.22, keelAt(sOf(1.22 / L + 0.5)) + 0.045, -0.06 * sideK)
      const rest = new THREE.Vector3(0, gunAt(0) - 0.026 + 0.017, 0.05 * sideK)
      paddle(pads, tip, rest.sub(tip))
    }
    {
      const xc = -0.95, uc = xc / L + 0.5, sc = sOf(uc)
      const contact = new THREE.Vector3(xc, gunAt(sc) + 0.004 + 0.015 + 0.017, sideK * (halfB(sc) + 0.006))
      const tw = new THREE.Vector3(xc - 0.4, 0, sideK * (halfB(sc) + 1.0)).applyMatrix4(M)
      tw.y = heightAt(tw.x, tw.z) + 0.004
      const tip = tw.applyMatrix4(inv)
      paddle(pads, tip, contact.sub(tip))
    }

    // ── into the world: bake the pose, compute normals, one mesh ──
    const parts = [hull, trim, cane, ribs, pads]
    const pos: number[] = [], nrm: number[] = [], cc: number[] = [], idx: number[] = []
    const nm = new THREE.Matrix3().getNormalMatrix(M)
    for (const p of parts) {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(p.pos, 3))
      g.setIndex(p.idx)
      g.computeVertexNormals()
      const N = g.getAttribute('normal')
      const base = pos.length / 3
      for (let i = 0; i < N.count; i++) {
        P.set(p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2]).applyMatrix4(M)
        Q.set(N.getX(i), N.getY(i), N.getZ(i))
        // the stem lines (zero-girth sections) have no normal of their own: point them forward
        if (Q.lengthSq() < 1e-8) Q.set(Math.sign(p.pos[i * 3]) || 1, 0, 0)
        Q.applyMatrix3(nm).normalize()
        pos.push(P.x, P.y, P.z); nrm.push(Q.x, Q.y, Q.z)
        cc.push(p.c[i * 4], p.c[i * 4 + 1], p.c[i * 4 + 2], p.c[i * 4 + 3])
      }
      for (const k of p.idx) idx.push(base + k)
      g.dispose()
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3))
    geo.setAttribute('aC', new THREE.Float32BufferAttribute(cc, 4))
    geo.setIndex(idx)
    geo.computeBoundingSphere()
    this.disposables.push(geo)
    const mat = new THREE.ShaderMaterial({
      name: 'tw-canoe',
      uniforms: Object.assign({}, G),
      vertexShader: TW_VERT + lib + VERT,
      fragmentShader: '#define TW_ID 60.0\n' + lib + FRAG,
      side: THREE.DoubleSide,
    })
    this.disposables.push(mat)
    const mesh = new THREE.Mesh(geo, mat)
    mesh.name = 'canoe-hull'
    mesh.frustumCulled = false
    this.group.add(mesh)
    const sm = new THREE.ShaderMaterial({ vertexShader: SHADOW_VERT, fragmentShader: SHADOW_FRAG, colorWrite: false, side: THREE.DoubleSide })
    this.disposables.push(sm)
    const shadow = new THREE.Mesh(geo, sm)
    shadow.frustumCulled = false
    this.shadowGroup.add(shadow)

    // the contact shadow, draped on the sand
    {
      const NX = 44, NZ = 16, ex = L / 2 + 0.7, ez = 1.0
      const dpos: number[] = [], dl: number[] = [], di: number[] = []
      const axis = new THREE.Vector3(ax, 0, az)
      for (let i = 0; i <= NX; i++) for (let j = 0; j <= NZ; j++) {
        const lx = -ex + (2 * ex * i) / NX, lz = -ez + (2 * ez * j) / NZ
        const wx = cx + axis.x * lx + lat.x * lz, wz = cz + axis.z * lx + lat.z * lz
        dpos.push(wx, heightAt(wx, wz) + 0.02, wz)
        // the decal's frame is the hull's (the roll and pitch are small; its across is world lateral)
        dl.push(lx, lz)
        if (i < NX && j < NZ) {
          const a = i * (NZ + 1) + j, b = a + NZ + 1
          di.push(a, a + 1, b, a + 1, b + 1, b)
        }
      }
      const dg = new THREE.BufferGeometry()
      dg.setAttribute('position', new THREE.Float32BufferAttribute(dpos, 3))
      dg.setAttribute('aL', new THREE.Float32BufferAttribute(dl, 2))
      dg.setIndex(di)
      this.disposables.push(dg)
      const dm = new THREE.ShaderMaterial({
        name: 'tw-canoe-contact',
        uniforms: Object.assign({}, G, { uLen: { value: L }, uBeam: { value: B } }),
        vertexShader: TW_VERT + lib + DECAL_VERT,
        fragmentShader: '#define TW_ID 60.0\n' + lib + DECAL_FRAG,
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
        blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
        blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      })
      this.disposables.push(dm)
      const decal = new THREE.Mesh(dg, dm)
      decal.name = 'canoe-contact'
      decal.frustumCulled = false
      decal.renderOrder = 5
      this.group.add(decal)
    }

    // ── where it is, for the view and the camera's collision ──
    const W = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z).applyMatrix4(M)
    const dir = new THREE.Vector3(ax, 0, az)
    const sideV = new THREE.Vector3(0, 0, sideK).applyMatrix3(nm).setY(0).normalize()
    this.site = { center: W(0, 0.2, 0), dir, side: sideV, stern: W(-L / 2, gunAt(1), 0), bow: W(L / 2, gunAt(1), 0) }
    CANOE_U.uCanoeA.value.set(this.site.center.x, this.site.center.y, this.site.center.z, L)
    CANOE_U.uCanoeB.value.set(dir.x, dir.z, B, 1)
    const circ: number[] = []
    for (let i = 0; i <= 8; i++) {
      const x = -2.1 + (4.2 * i) / 8
      const sv = sOf(x / L + 0.5)
      const p = W(x, gunAt(sv), 0)
      circ.push(p.x, p.z, halfB(sv) + 0.12, p.y + 0.15)
    }
    this.circles = new Float32Array(circ)
  }

  /** the canoe draws only within reach (it is a few pixels past a kilometre) */
  update(camera: THREE.Camera): void {
    if (!this.site) return
    this.group.visible = camera.position.distanceTo(this.site.center) < 1800
  }

  dispose(): void {
    CANOE_U.uCanoeB.value.w = 0
    this.disposables.forEach((d) => d.dispose())
    this.group.clear()
    this.shadowGroup.clear()
  }
}
