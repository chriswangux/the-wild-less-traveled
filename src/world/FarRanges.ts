/**
 * Far ranges — three rings of distant mountains beyond the valley's own wall, so the frame recedes
 * in layers of aerial perspective instead of ending at a table edge.
 *
 * Each band is a polar strip (angle × radius) whose heights are ridged noise in world space under
 * an across-band envelope: one crest line per band, broken into peaks, cols and arêtes. The bands
 * climb with distance (≈1.5, 2.25, 3.2 km crests at 4, 8 and 13 km) so each one clears the ridge in
 * front of it; the composite's aerial perspective then lifts and cools them band by band.
 * Built once on the CPU (~70k vertices), lit by twShade, and drawn into the main and mirror passes.
 */
import * as THREE from 'three'
import { compose } from '../vendor/shader-library/core'
import { slTerrain } from '../vendor/shader-library/terrain/surface'
import { slValue } from '../vendor/shader-library/noise/value'
import { G, twUniforms, twLighting, twClouds, twClip } from '../render/globals'

interface Band { r0: number; r1: number; crest: number; scale: number; seg: number; rad: number }

const BANDS: Band[] = [
  { r0: 2900, r1: 6400, crest: 1500, scale: 2300, seg: 1024, rad: 40 },
  { r0: 6000, r1: 11000, crest: 2250, scale: 3600, seg: 768, rad: 30 },
  { r0: 10500, r1: 17000, crest: 3200, scale: 5600, seg: 640, rad: 26 },
]

function hash(x: number, z: number, s: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(s, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
function vnoise(x: number, z: number, s: number): number {
  const ix = Math.floor(x), iz = Math.floor(z)
  const fx = x - ix, fz = z - iz
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz)
  const a = hash(ix, iz, s), b = hash(ix + 1, iz, s), c = hash(ix, iz + 1, s), d = hash(ix + 1, iz + 1, s)
  return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz
}
/** ridged multifractal: sharp crests where the noise crosses its midline, detail weighted by the crest */
function ridged(x: number, z: number, s: number, oct: number): number {
  let sum = 0, amp = 0.55, w = 1, norm = 0
  for (let i = 0; i < oct; i++) {
    let r = 1 - Math.abs(vnoise(x, z, s + i * 17) * 2 - 1)
    r *= r
    const k = r * w
    sum += k * amp; norm += amp
    w = Math.min(1, r * 1.6)
    x = x * 2.03 + 3.1; z = z * 2.03 - 1.7; amp *= 0.5
  }
  return sum / norm
}

const VERT = /* glsl */ `
attribute float aCrest;
varying vec3 vWorld;
varying vec3 vN;
varying float vCrest;
void main() {
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vN = normal;
  vCrest = aCrest;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
`

const FRAG = /* glsl */ `
varying vec3 vWorld;
varying vec3 vN;
varying float vCrest;
void main() {
  ${twClip}
  vec3 n = normalize(vN);
  vec3 vd = cameraPosition - vWorld;
  float dist = length(vd);
  vec3 v = vd / dist;
  float slope = slSlope(n);
  float macro = slValueNoise2(vWorld.xz * 0.0011) * 0.6 + slValueNoise2(vWorld.xz * 0.004 + 3.0) * 0.4;
  vec3 rock = mix(vec3(0.19, 0.195, 0.205), vec3(0.27, 0.24, 0.20), macro);
  // timber on the lower flanks of the near band, so it reads as forested foothills, not stone
  float timber = (1.0 - smoothstep(900.0, 1500.0, vWorld.y + macro * 300.0)) * (1.0 - smoothstep(0.35, 0.7, slope));
  vec3 alb = mix(rock, vec3(0.06, 0.085, 0.05), timber * 0.85);
  // snow above a line that follows the band's own crest, holding on the gentler slopes
  float line = vCrest * (0.74 + (macro - 0.5) * 0.16) - (1.0 - slNorthness(n)) * vCrest * 0.05;
  float snowW = smoothstep(line - 40.0, line + 40.0, vWorld.y) * (1.0 - smoothstep(0.45, 0.7, slope));
  alb = mix(alb, vec3(0.72, 0.75, 0.80), snowW);
  float sunVis = twCloudShadow(vWorld);
  vec3 col = twShade(alb, n, v, vWorld, 0.85, 0.85, 0.0, snowW * 0.1, snowW * 0.2, sunVis);
  gl_FragColor = vec4(col, 1.0);
}
`

export class FarRanges {
  readonly mesh: THREE.Mesh
  private readonly material: THREE.ShaderMaterial

  constructor(seed: number) {
    const pos: number[] = [], crest: number[] = [], idx: number[] = []
    const s = (seed >>> 0) % 100000
    let base = 0
    for (const b of BANDS) {
      const A = b.seg, R = b.rad
      for (let j = 0; j <= R; j++) {
        const t = j / R
        const r = b.r0 + (b.r1 - b.r0) * t
        // the crest sits a little behind mid-band; the front flank is longer, the back drops away
        const env = Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.75)
        for (let i = 0; i <= A; i++) {
          const a = (i / A) * Math.PI * 2
          const x = Math.cos(a) * r, z = Math.sin(a) * r
          const k = 1 / b.scale
          const wx = vnoise(x * k * 0.4 + 7.1, z * k * 0.4, s + 3) - 0.5
          const wz = vnoise(x * k * 0.4, z * k * 0.4 - 4.3, s + 5) - 0.5
          const rid = ridged(x * k + wx * 1.2, z * k + wz * 1.2, s + b.crest, 5)
          const big = vnoise(x * k * 0.3 + 2.0, z * k * 0.3 - 9.0, s + 11)
          // massifs first (big), then ridged crests on them: broad shoulders, a few sharp summits
          const h = b.crest * env * (0.3 + 0.38 * big + 0.5 * rid * (0.5 + big)) - 60
          pos.push(x, h, z)
          crest.push(b.crest)
        }
      }
      for (let j = 0; j < R; j++) for (let i = 0; i < A; i++) {
        const a = base + j * (A + 1) + i, c = a + A + 1
        idx.push(a, a + 1, c, a + 1, c + 1, c)
      }
      base += (R + 1) * (A + 1)
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('aCrest', new THREE.Float32BufferAttribute(crest, 1))
    g.setIndex(idx)
    g.computeVertexNormals()
    g.computeBoundingSphere()
    this.material = new THREE.ShaderMaterial({
      name: 'tw-far-ranges',
      uniforms: Object.assign({}, G),
      vertexShader: VERT,
      fragmentShader: '#define TW_ID 20.0\n' + compose(twUniforms, twLighting, twClouds, slTerrain, slValue) + FRAG,
      side: THREE.DoubleSide,
    })
    this.mesh = new THREE.Mesh(g, this.material)
    this.mesh.name = 'far-ranges'
    this.mesh.frustumCulled = false
  }

  dispose(): void {
    this.mesh.geometry.dispose()
    this.material.dispose()
  }
}
