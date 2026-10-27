/**
 * Ground cover — the life between the trees.
 *
 *   grass  a GPU field of individual blades on a camera-following jittered grid (no CPU work per
 *          frame): density from the ecology map, clumped, height-faded at the field's edge, bent
 *          by the same gusts as the trees, lit as thin translucent cards with rounded normals
 *   ferns  procedural fronds (arching bent strips with pinnae alpha), scattered by the bake
 *   rocks  displaced icospheres (4 variants), lichen, moss, wet at the shore
 *   logs   fallen trunks with bark, moss on top, sawn ring ends
 */
import * as THREE from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { rng } from './rng'
import { compose } from '../vendor/shader-library/core'
import { slWind } from '../vendor/shader-library/vegetation/wind'
import { slValue } from '../vendor/shader-library/noise/value'
import { slHash } from '../vendor/shader-library/noise/hash'
import { G, twUniforms, twLighting, twClouds, twField, twClip, TW_VERT } from '../render/globals'
import type { Heightfield } from './Heightfield'

const GRASS_VERT = /* glsl */ `
attribute float iSeed;
uniform vec2 uCenter; uniform float uCell; uniform float uGrid; uniform float uRadius;
varying vec3 vWorld; varying vec3 vN; varying float vY; varying vec3 vTint;
void main() {
  float G = uGrid;
  float id = float(gl_InstanceID);
  vec2 g = vec2(mod(id, G), floor(id / G));
  vec2 cell = floor(uCenter / uCell) + g - G * 0.5;
  vec2 h = slHash22(cell);
  vec2 xz = (cell + h) * uCell;
  vec4 f = twField(xz);
  vec4 eco = twEco(xz);
  vec3 tn = normalize(f.gba);
  float slope = 1.0 - tn.y;
  float y0 = f.r;
  float clump = slValueNoise2(xz * 0.13 + 3.0);
  float meadow = (1.0 - smoothstep(0.25, 0.75, eco.a) * 0.85) * smoothstep(0.7, 1.6, y0) * (1.0 - smoothstep(0.3, 0.55, slope)) * (1.0 - smoothstep(220.0, 360.0, y0));
  float keep = step(slHash12(cell + 7.7), meadow * (0.45 + 0.75 * clump));
  // trails: the sward thins over a broken, noisy edge onto bare tread; a crown of grass survives
  // down the middle of a faint path and tufts colonise its quiet stretches (twTreadGreen)
  vec4 tt = twTread(xz, 1.0);
  float trD = tt.x + 0.6;
  float onTread = 1.0 - smoothstep(-0.1, 0.2, tt.x);
  float trKeep = mix(smoothstep(-0.05, 1.0, tt.x), twTreadGreen(xz, tt) * 0.9, onTread);
  keep *= step(slHash12(cell + 3.1), trKeep);
  float dist = distance(cameraPosition.xz, xz);
  float edge = 1.0 - smoothstep(uRadius * 0.55, uRadius, dist);
  float hgt = (0.22 + 0.5 * h.y) * (0.55 + 0.9 * clump) * (0.7 + 0.6 * eco.b) * keep * edge * mix(0.45, 1.0, smoothstep(0.6, 2.8, trD)) * mix(1.0, 0.6, onTread);
  // blades
  float ang = h.x * 6.2831853 + clump * 3.0;
  vec3 facing = vec3(cos(ang), 0.0, sin(ang));
  vec3 side = vec3(-facing.z, 0.0, facing.x);
  float w = mix(0.03, 0.06, h.y) * (1.0 + dist * 0.03);
  float t = position.y;
  float lean = (0.25 + 0.4 * h.x) * t * t * hgt;
  vec3 root = vec3(xz.x, y0, xz.y);
  vec3 wp = root + side * position.x * w * (1.0 - t * 0.85) + vec3(0.0, t * hgt, 0.0) + facing * lean;
  float gust = slGust(xz, uWindDir, uTime) * uWind;
  float sway = sin(uTime * 2.1 + dot(xz, vec2(0.37, 0.21)) + iSeed * 6.0) * 0.35;
  wp += vec3(uWindDir.x, 0.0, uWindDir.y) * (gust * 0.55 + sway * gust) * t * t * hgt * 0.8;
  wp.y -= (gust * 0.25) * t * t * hgt * 0.4;
  vec3 bn = normalize(cross(side, vec3(0.0, 1.0, 0.0) + facing * 2.0 * t * (lean / max(hgt, 0.01))));
  bn = normalize(bn + side * position.x * 1.2);
  vN = normalize(mix(bn, tn, 0.45));
  vY = t;
  vTint = vec3(clump, eco.b, h.y);
  vWorld = wp;
  gl_Position = hgt < 0.02 ? vec4(0.0, 0.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`
const GRASS_FRAG = /* glsl */ `
varying vec3 vWorld; varying vec3 vN; varying float vY; varying vec3 vTint;
void main() {
  ${twClip}
  vec3 base = vec3(0.025, 0.04, 0.012);
  vec3 lush = vec3(0.10, 0.17, 0.035), dry = vec3(0.24, 0.21, 0.09);
  vec3 tip = mix(lush, dry, smoothstep(0.35, 0.8, vTint.x * 0.6 + (1.0 - vTint.y) * 0.6) * 0.75);
  tip *= 0.8 + 0.4 * vTint.z;
  vec3 alb = mix(base, tip, smoothstep(0.0, 0.7, vY));
  alb = mix(alb, mix(lush, dry, 0.3), uFlatten);
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vWorld);
  if (dot(n, v) < 0.0) n = -n * vec3(1.0, -1.0, 1.0);
  float sunVis = twShadowAt(vWorld, normalize(vec3(0.0, 1.0, 0.0))) * twCloudShadow(vWorld);
  float ao = mix(0.3, 1.0, vY);
  vec3 col = twShade(alb, n, v, vWorld, 0.5, ao, 0.65, 0.5, 0.25, sunVis);
  gl_FragColor = vec4(col, 1.0);
}
`

const PROP_VERT = /* glsl */ `
attribute vec4 iA; attribute vec4 iB;
uniform float uFadeR; uniform float uKind; uniform float uSmall;
varying vec3 vWorld; varying vec3 vN; varying vec2 vUv; varying vec3 vLocal; varying float vHue; varying float vFade;
void main() {
  float c = cos(iB.x), s = sin(iB.x);
  vec3 p = position;
  vec3 n = normal;
  if (uKind > 1.5) {
    // logs: x-aligned cylinder, length in iB.y, radius in iB.z
    p.x *= iB.y; p.yz *= iB.z / 0.5;
    if (iB.w > 1.5) {
      // a tree root across a trail: tapers to its tips, snakes, and dives back into the soil
      float ax = position.x, ph = iB.w * 17.0;
      p.yz *= 1.0 - 0.82 * smoothstep(0.08, 0.5, abs(ax + 0.12 * sin(ph)));
      p.z += sin(ax * 7.0 + ph) * iB.y * 0.045;
      p.y += sin(ax * 4.3 + ph * 0.7) * iB.z * 0.5 - smoothstep(0.3, 0.5, abs(ax)) * iB.z * 1.6;
    }
  } else {
    p *= iA.w; 
    // rocks lean by tiltX/Z
    if (uKind < 0.5) {
      mat3 tx = mat3(1.0, 0.0, 0.0, 0.0, cos(iB.y), sin(iB.y), 0.0, -sin(iB.y), cos(iB.y));
      mat3 tz = mat3(cos(iB.z), sin(iB.z), 0.0, -sin(iB.z), cos(iB.z), 0.0, 0.0, 0.0, 1.0);
      p = tz * tx * p; n = tz * tx * n;
    }
  }
  mat2 R = mat2(c, s, -s, c);
  p.xz = R * p.xz; n.xz = R * n.xz;
  vec3 root = iA.xyz;
  vec3 wp = root + p;
  if (uKind > 0.5 && uKind < 1.5) {
    wp += slWind(wp, root, clamp(position.y / 1.2, 0.0, 1.0), vec3(iB.y, 0.6, 0.8), uWindDir, uWind * 0.6, uTime, 1.2 * iA.w);
    vHue = iB.y;
  } else vHue = iB.w;
  vLocal = position;
  // trailside stones: the smallest leave first, before they shrink to a shimmering pixel
  vFade = distance(cameraPosition.xz, root.xz) / (uFadeR * mix(1.0, clamp(iA.w * 2.6 + 0.1, 0.3, 1.0), uSmall));
  vWorld = wp; vN = n; vUv = uv;
  gl_Position = vFade > 1.0 ? vec4(0.0, 0.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`
const PROP_FRAG = /* glsl */ `
uniform float uKind; uniform float uAlphaCut; uniform float uSmall;
varying vec3 vWorld; varying vec3 vN; varying vec2 vUv; varying vec3 vLocal; varying float vHue; varying float vFade;
float fernAlpha(vec2 uv) {
  float x = uv.x, y = abs(uv.y - 0.5) * 2.0;
  float env = sin(min(x, 1.0) * 3.14159) * (1.0 - x * 0.35);
  float pin = abs(fract(x * 22.0 + y * 1.6) - 0.5);
  float pinnae = smoothstep(0.42, 0.2, pin) * step(y, env * (0.9 + 0.1 * sin(x * 140.0)));
  float rachis = 1.0 - smoothstep(0.03, 0.06, y);
  return max(pinnae, rachis * step(x, 0.98));
}
void main() {
  ${twClip}
  if (vFade > 0.75 && slBayer4(gl_FragCoord.xy) < (vFade - 0.75) * 4.0) discard;
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vWorld);
  vec3 alb; float rough = 0.85, spec = 0.1, trans = 0.0, wrap = 0.0, ao = 1.0;
  if (uKind < 0.5) {
    // rock: speckled granite, lichen rosettes up top, moss on the north, wet at the shore
    vec3 dn = slValueNoiseD2(vLocal.xz * 3.0 + vLocal.y * 2.0);
    float sp = slValueNoise2(vWorld.xz * 9.0 + vWorld.y * 7.0);
    alb = mix(vec3(0.16, 0.155, 0.15), vec3(0.34, 0.32, 0.30), sp * 0.6 + dn.x * 0.4) * (0.8 + 0.4 * vHue);
    float up = smoothstep(0.35, 0.85, n.y);
    // (a trailside stone takes its rosettes in its own frame, so one never wears a single blotch)
    float lichen = smoothstep(0.62, 0.7, slValueNoise2(mix(vWorld.xz * 2.3 + 9.0, vLocal.xz * 3.4 + vHue * 17.0, uSmall))) * up * (1.0 - 0.75 * uSmall);
    alb = mix(alb, mix(vec3(0.36, 0.34, 0.18), vec3(0.42, 0.22, 0.06), step(0.5, fract(vHue * 13.0)) * (1.0 - uSmall)), lichen * 0.7);
    // a trailside stone is a cobble of the same soil: darker, browner, dusted where boots pass
    alb = mix(alb, alb * vec3(0.78, 0.72, 0.64), uSmall);
    float moss = smoothstep(0.45, 0.75, slValueNoise2(vWorld.xz * 0.7)) * smoothstep(0.2, 0.7, n.y) * step(0.0, -n.z + 0.3);
    alb = mix(alb, vec3(0.05, 0.09, 0.025), moss * 0.7);
    float wet = 1.0 - smoothstep(0.1, 0.9, vWorld.y);
    alb *= 1.0 - wet * 0.5;
    rough = mix(0.8, 0.3, wet); spec = 0.2 + wet * 0.6;
    n = normalize(n + vec3(-dn.y, 0.0, -dn.z) * 0.25);
    ao = 0.55 + 0.45 * smoothstep(-0.6, 0.4, vLocal.y);
  } else if (uKind < 1.5) {
    float a = fernAlpha(vUv);
    if (a < uAlphaCut) discard;
    alb = mix(vec3(0.05, 0.10, 0.02), vec3(0.12, 0.16, 0.035), vHue) * (0.8 + 0.3 * vUv.x);
    trans = 0.7; wrap = 0.6; spec = 0.25; rough = 0.5;
    ao = mix(0.35, 1.0, vUv.x);
    if (!gl_FrontFacing) n = -n;
  } else {
    // log: bark, moss along the top, pale sawn ends
    float r = length(vLocal.yz);
    bool cap = abs(vLocal.x) > 0.499 && vHue < 1.5;
    if (vHue > 1.5) {
      // root: smoother grey-brown bark, polished pale on top where boots scuff it
      float f = slValueNoise2(vec2(atan(vLocal.z, vLocal.y) * 2.0, vLocal.x * 18.0));
      alb = vec3(0.15, 0.115, 0.08) * (0.75 + 0.45 * f);
      alb = mix(alb, vec3(0.30, 0.25, 0.19), smoothstep(0.55, 0.95, n.y) * 0.55);
      rough = 0.6; spec = 0.18;
    } else if (cap) {
      float ring = sin(r * 60.0 + slValueNoise2(vLocal.yz * 8.0) * 3.0) * 0.5 + 0.5;
      alb = mix(vec3(0.30, 0.22, 0.13), vec3(0.42, 0.32, 0.19), ring) * (1.0 - smoothstep(0.42, 0.5, r) * 0.6);
    } else {
      float f = slValueNoise2(vec2(atan(vLocal.z, vLocal.y) * 3.0, vLocal.x * 30.0));
      alb = vec3(0.10, 0.075, 0.05) * (0.6 + 0.7 * smoothstep(0.3, 0.7, f));
      alb = mix(alb, vec3(0.06, 0.10, 0.025), smoothstep(0.2, 0.6, n.y) * smoothstep(0.35, 0.6, slValueNoise2(vWorld.xz * 1.5)));
    }
  }
  alb = mix(alb, vec3(dot(alb, vec3(0.333))), 0.0);
  float sunVis = twShadowAt(vWorld, n) * twCloudShadow(vWorld);
  vec3 col = twShade(alb, n, v, vWorld, rough, ao, trans, wrap, spec, sunVis);
  gl_FragColor = vec4(col, 1.0);
}
`
const PROP_DEPTH_FRAG = /* glsl */ `
uniform float uKind; uniform float uAlphaCut;
varying vec3 vWorld; varying vec3 vN; varying vec2 vUv; varying vec3 vLocal; varying float vHue; varying float vFade;
void main() { gl_FragColor = vec4(1.0); }
`

function rockGeometry(seed: number, detail = 4): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, detail)
  const p = g.getAttribute('position') as THREE.BufferAttribute
  let s = seed * 9301 + 49297
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280)
  const offs = Array.from({ length: 6 }, () => new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).normalize())
  const v = new THREE.Vector3()
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i)
    let d = 1
    // a few big planar facets (cleaved faces), then noise
    for (const o of offs) d = Math.min(d, 0.78 / Math.max(0.2, v.dot(o)) )
    d = Math.min(1, d)
    d *= 1 + 0.08 * Math.sin(v.x * 7 + seed) * Math.sin(v.y * 5 + v.z * 6)
    v.multiplyScalar(d)
    v.y = Math.max(v.y * 0.62, -0.25)
    v.x *= 1 + seed * 0.08
    p.setXYZ(i, v.x, v.y, v.z)
  }
  if (detail >= 4) { g.computeVertexNormals(); return g }
  // trailside stones are few-faced: share the vertices so they read rounded and water-worn, not cut
  g.deleteAttribute('normal'); g.deleteAttribute('uv')
  const m = mergeVertices(g)
  m.computeVertexNormals()
  return m
}

function fernGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = []
  const fronds = 9
  for (let f = 0; f < fronds; f++) {
    const a = (f / fronds) * Math.PI * 2 + (f % 2) * 0.3
    const dir = new THREE.Vector3(Math.cos(a), 0, Math.sin(a))
    const side = new THREE.Vector3(-dir.z, 0, dir.x)
    const L = 0.9 + ((f * 37) % 10) / 25
    const segs = 6
    const base = pos.length / 3
    for (let i = 0; i <= segs; i++) {
      const t = i / segs
      const rise = Math.sin(t * Math.PI * 0.85) * 0.75 * L - t * t * 0.25 * L
      const c = dir.clone().multiplyScalar(t * L).add(new THREE.Vector3(0, rise + 0.05, 0))
      const w = 0.32 * L
      const tilt = new THREE.Vector3(0, 0.25, 0)
      for (let j = 0; j <= 1; j++) {
        const pp = c.clone().addScaledVector(side, (j - 0.5) * w).addScaledVector(tilt, -Math.abs(j - 0.5) * w)
        pos.push(pp.x, pp.y, pp.z)
        const n = new THREE.Vector3(0, 1, 0).addScaledVector(dir, -Math.cos(t * Math.PI) * 0.6).normalize()
        nrm.push(n.x, n.y, n.z)
        uv.push(t, j)
      }
    }
    for (let i = 0; i < segs; i++) {
      const a0 = base + i * 2
      idx.push(a0, a0 + 1, a0 + 2, a0 + 2, a0 + 1, a0 + 3)
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  g.setIndex(idx)
  return g
}

export interface GroundOptions {
  grassGrid: number
  grassCell: number
  msaa: boolean
  propRadius: number
}

export class Ground {
  readonly group = new THREE.Group()
  readonly shadowGroup = new THREE.Group()
  readonly reflectGroup = new THREE.Group()
  private readonly disposables: { dispose(): void }[] = []
  private readonly grassU = { uCenter: { value: new THREE.Vector2() }, uCell: { value: 0.25 }, uGrid: { value: 384 }, uRadius: { value: 48 } }
  readonly grassBlades: number
  private grass!: THREE.Mesh
  private readonly grassCell: number
  private readonly props: { fadeR: { value: number }; k: number; meshes: THREE.Mesh[] }[] = []

  constructor(hf: Heightfield, rocks: Float32Array, logs: Float32Array, ferns: Float32Array, opts: GroundOptions) {
    // ── grass ──
    const blade = new THREE.InstancedBufferGeometry()
    const bp: number[] = []
    const segs = 4
    for (let i = 0; i <= segs; i++) { const t = i / segs; bp.push(-0.5, t, 0, 0.5, t, 0) }
    const bi: number[] = []
    for (let i = 0; i < segs; i++) { const a = i * 2; bi.push(a, a + 1, a + 2, a + 2, a + 1, a + 3) }
    blade.setAttribute('position', new THREE.Float32BufferAttribute(bp, 3))
    blade.setIndex(bi)
    const n = opts.grassGrid * opts.grassGrid
    const seeds = new Float32Array(n)
    const rand = rng(1.618)
    for (let i = 0; i < n; i++) seeds[i] = rand()
    blade.setAttribute('iSeed', new THREE.InstancedBufferAttribute(seeds, 1))
    blade.instanceCount = n
    this.grassBlades = n
    this.grassU.uGrid.value = opts.grassGrid
    this.grassU.uCell.value = opts.grassCell
    this.grassU.uRadius.value = opts.grassGrid * opts.grassCell * 0.5
    const glib = compose(twUniforms, twField, twLighting, twClouds, slValue, slHash, slWind)
    const grassMat = new THREE.ShaderMaterial({
      name: 'tw-grass',
      uniforms: Object.assign({}, G, this.grassU),
      vertexShader: TW_VERT + glib + GRASS_VERT,
      fragmentShader: glib + GRASS_FRAG,
      side: THREE.DoubleSide,
      defines: { TW_TAPS: 4 },
    })
    this.grassCell = opts.grassCell
    const grass = new THREE.Mesh(blade, grassMat)
    this.grass = grass
    grass.frustumCulled = false
    grass.name = 'grass'
    this.group.add(grass)
    this.disposables.push(blade, grassMat)

    // ── props ──
    const plib = compose(twUniforms, twLighting, twClouds, slValue, slHash, slWind)
    const addProps = (geo: THREE.BufferGeometry, data: Float32Array, kind: number, filter: (o: number) => boolean, map: (o: number) => [number[], number[]], fadeR: number, castShadow: boolean, reflect: boolean, name: string) => {
      const A: number[] = [], B: number[] = []
      for (let o = 0; o < data.length; o += 8) {
        if (!filter(o)) continue
        const [a, b] = map(o)
        A.push(...a); B.push(...b)
      }
      if (A.length === 0) return
      const g = new THREE.InstancedBufferGeometry()
      g.index = geo.index
      for (const k of Object.keys(geo.attributes)) g.setAttribute(k, geo.getAttribute(k))
      g.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(A), 4))
      g.setAttribute('iB', new THREE.InstancedBufferAttribute(new Float32Array(B), 4))
      g.instanceCount = A.length / 4
      const own = { uKind: { value: kind }, uSmall: { value: name.startsWith('stones') ? 1 : 0 }, uFadeR: { value: fadeR }, uAlphaCut: { value: opts.msaa ? 0.3 : 0.5 } }
      const mat = new THREE.ShaderMaterial({
        name: `tw-${name}`,
        uniforms: Object.assign({}, G, own),
        vertexShader: TW_VERT + plib + PROP_VERT,
        fragmentShader: '#define TW_ID 60.0\n' + plib + PROP_FRAG,
        side: kind === 1 ? THREE.DoubleSide : THREE.FrontSide,
        alphaToCoverage: kind === 1 && opts.msaa,
      })
      const m = new THREE.Mesh(g, mat)
      m.frustumCulled = false
      m.name = name
      this.group.add(m)
      const rec = { fadeR: own.uFadeR, k: fadeR / opts.propRadius, meshes: [m] }
      this.props.push(rec)
      this.disposables.push(g, mat, geo)
      if (castShadow) {
        const dm = new THREE.ShaderMaterial({ uniforms: Object.assign({}, G, own), vertexShader: TW_VERT + plib + PROP_VERT, fragmentShader: PROP_DEPTH_FRAG, colorWrite: false })
        const sm = new THREE.Mesh(g, dm)
        sm.frustumCulled = false
        rec.meshes.push(sm)
        this.shadowGroup.add(sm)
        this.disposables.push(dm)
      }
      if (reflect) {
        const rm = new THREE.Mesh(g, mat)
        rm.frustumCulled = false
        rec.meshes.push(rm)
        this.reflectGroup.add(rm)
      }
    }
    for (let v = 0; v < 4; v++) {
      addProps(rockGeometry(v + 1), rocks, 0, (o) => rocks[o + 5] === v,
        (o) => [[rocks[o], rocks[o + 1], rocks[o + 2], rocks[o + 3]], [rocks[o + 4], rocks[o + 6], rocks[o + 7], (o * 0.618) % 1]],
        opts.propRadius * 2.2, true, true, `rocks-${v}`)
    }
    // trailside stones and cobbles (trails.ts, variants 4–7): low-poly, sunk in the soil, near only
    for (let v = 4; v < 8; v++) {
      addProps(rockGeometry(v + 7, 2), rocks, 0, (o) => rocks[o + 5] === v,
        (o) => [[rocks[o], rocks[o + 1], rocks[o + 2], rocks[o + 3]], [rocks[o + 4], rocks[o + 6], rocks[o + 7], (o * 0.618) % 1]],
        opts.propRadius * 0.34, false, false, `stones-${v - 4}`)
    }
    addProps(fernGeometry(), ferns, 1, () => true,
      (o) => [[ferns[o], ferns[o + 1], ferns[o + 2], ferns[o + 3]], [ferns[o + 4], ferns[o + 5], 0, 0]],
      opts.propRadius, false, false, 'ferns')
    const logGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 14, 1, false)
    logGeo.rotateZ(Math.PI / 2)
    addProps(logGeo, logs, 2, (o) => logs[o + 6] !== 1,
      (o) => [[logs[o], logs[o + 1] + logs[o + 5] * 0.5, logs[o + 2], 1], [logs[o + 4], logs[o + 3], logs[o + 5], (o * 0.618) % 1]],
      opts.propRadius * 1.5, true, false, 'logs')
    // roots across the forest trails (logs flagged 1): a tapering, snaking open tube, hue ≥ 2 marks it
    const rootGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 7, 12, true)
    rootGeo.rotateZ(Math.PI / 2)
    addProps(rootGeo, logs, 2, (o) => logs[o + 6] === 1,
      (o) => [[logs[o], logs[o + 1] + logs[o + 5] * 0.5, logs[o + 2], 1], [logs[o + 4], logs[o + 3], logs[o + 5], 2 + ((o * 0.618) % 1)]],
      opts.propRadius * 0.45, false, false, 'roots')
    void hf
  }

  /**
   * Draw a smaller grass patch and a shorter prop reach without rebuilding anything: the blades are
   * placed from gl_InstanceID on a uGrid × uGrid lattice and their seeds are a fixed prefix, so any
   * grid up to the allocated one draws the same grass a world built at that grid would.
   */
  setDetail(grassGrid: number, propRadius: number): void {
    const g = Math.min(Math.max(0, Math.round(grassGrid)), Math.round(Math.sqrt(this.grassBlades)))
    const geo = this.grass.geometry as THREE.InstancedBufferGeometry
    geo.instanceCount = g * g
    this.grass.visible = g > 0
    this.grassU.uGrid.value = Math.max(g, 1)
    this.grassU.uRadius.value = g * this.grassCell * 0.5
    for (const p of this.props) {
      p.fadeR.value = Math.max(1, p.k * propRadius)
      for (const m of p.meshes) m.visible = propRadius > 0
    }
  }

  update(camera: THREE.Camera): void {
    this.grassU.uCenter.value.set(camera.position.x, camera.position.z)
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose())
  }
}
