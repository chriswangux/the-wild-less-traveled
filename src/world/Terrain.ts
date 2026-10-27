/**
 * Terrain — CDLOD (Strugar 2010) over the baked heightfield.
 *
 * One 32×32 patch mesh is instanced across a distance-selected quadtree (64 m leaves → 4 km root);
 * vertices geomorph toward the next-coarser grid as they near their level's range, so there are
 * no cracks and no popping. Heights and normals come from the Float32 field texture; the surface
 * is layered in the fragment shader (strata cliffs, scree, alpine and meadow grass, needle litter,
 * moss, wet shore, silt, snow by altitude and aspect) and lit by twShade.
 */
import * as THREE from 'three'
import { compose } from '../vendor/shader-library/core'
import { slTerrain } from '../vendor/shader-library/terrain/surface'
import { slValue } from '../vendor/shader-library/noise/value'
import { slWorley } from '../vendor/shader-library/noise/worley'
import { G, twUniforms, twField, twLighting, twClouds, twClip } from '../render/globals'
import type { Heightfield } from './Heightfield'

const GRID = 32
const MAX_NODES = 2048

const VERT = /* glsl */ `
attribute vec4 iPatch;
attribute vec2 iMorph;
uniform vec3 uLodCam;
varying vec3 vWorld;
void main() {
  vec2 g = position.xz * ${GRID}.0;
  vec2 xz = iPatch.xy + position.xz * iPatch.z;
  float h = twField(xz).r;
  float d = distance(uLodCam, vec3(xz.x, h, xz.y));
  float k = clamp((d - iMorph.x) / (iMorph.y - iMorph.x), 0.0, 1.0);
  g -= fract(g * 0.5) * 2.0 * k;
  xz = iPatch.xy + g / ${GRID}.0 * iPatch.z;
  vWorld = vec3(xz.x, twField(xz).r, xz.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}
`

const FRAG = /* glsl */ `
varying vec3 vWorld;
uniform float uLodFar;

vec3 rockColor(vec3 p, vec3 n, float k, out float ledge) {
  // k fades the bedding with distance: a 7 m band is sub-pixel past a kilometre and would alias
  vec3 st = slStrata(p, 7.0, 40.0);
  ledge = st.z * k;
  vec3 warm = vec3(0.30, 0.25, 0.20), cool = vec3(0.20, 0.205, 0.21), dark = vec3(0.12, 0.112, 0.105), pale = vec3(0.40, 0.37, 0.33);
  float y = mix(0.5, st.y, k);
  vec3 c = mix(cool, warm, smoothstep(0.2, 0.8, y));
  c = mix(c, dark, smoothstep(0.78, 0.88, y) * 0.7);
  c = mix(c, pale, smoothstep(0.16, 0.08, y) * 0.5);
  c *= 0.82 + 0.36 * mix(0.5, st.x, k);
  return c;
}

void main() {
  ${twClip}
  vec4 f = twField(vWorld.xz);
  vec3 n = normalize(f.gba);
  vec4 eco = twEco(vWorld.xz);
  vec3 vd = cameraPosition - vWorld;
  float dist = length(vd);
  vec3 v = vd / dist;
  float near = (1.0 - smoothstep(60.0, 420.0, dist)) * uDetail;
  float flat_ = 1.0 - uFlatten;

  // micro relief: analytic-derivative value noise, faded with distance
  vec3 dn = slValueNoiseD2(vWorld.xz * 0.35) * 0.65 + slValueNoiseD2(vWorld.xz * 1.3 + 7.0) * 0.35;
  vec3 dn2 = slValueNoiseD2(vWorld.xz * 0.045 + 3.0);
  vec3 np = normalize(n + vec3(-dn.y, 0.0, -dn.z) * 0.22 * near * flat_ + vec3(-dn2.y, 0.0, -dn2.z) * 0.12 * flat_);

  float slope = slSlope(n);
  float y = vWorld.y;
  float macro = slValueNoise2(vWorld.xz * 0.012) * 0.6 + slValueNoise2(vWorld.xz * 0.05) * 0.4;
  // fine noise only where a pixel can resolve it; a mid-scale field takes over in the distance
  float fineK = 1.0 - smoothstep(70.0, 520.0, dist);
  float midN = slValueNoise2(vWorld.xz * 0.07 + 11.0);
  float mic = mix(0.5, mix(mix(0.5, midN, 0.8), dn.x, fineK), flat_);

  // layers
  float ledge;
  vec3 rock = rockColor(vWorld, n, 0.35 + 0.65 * (1.0 - smoothstep(250.0, 1400.0, dist)), ledge);
  float cliff = smoothstep(0.30, 0.52, slope + (macro - 0.5) * 0.18);
  vec3 scree = vec3(0.27, 0.26, 0.245) * (0.75 + 0.5 * mic);
  float screeW = smoothstep(0.25, 0.7, eco.g) * smoothstep(40.0, 160.0, y) * (1.0 - cliff);
  float moist = eco.b;
  vec3 meadow = mix(vec3(0.20, 0.19, 0.075), vec3(0.075, 0.13, 0.035), smoothstep(0.2, 0.75, moist + (macro - 0.5) * 0.4));
  meadow = mix(meadow, vec3(0.24, 0.20, 0.10), smoothstep(0.5, 0.9, macro) * 0.35);
  vec3 alpine = mix(vec3(0.17, 0.165, 0.09), vec3(0.22, 0.19, 0.12), macro);
  vec3 grass = mix(meadow, alpine, smoothstep(120.0, 320.0, y));
  grass *= 0.8 + 0.4 * mic;
  vec3 litter = mix(vec3(0.085, 0.06, 0.035), vec3(0.05, 0.085, 0.03), smoothstep(0.35, 0.8, moist) * 0.7);
  litter *= 0.75 + 0.5 * mic;
  float forestW = smoothstep(0.15, 0.6, eco.a);

  vec3 alb = mix(grass, litter, forestW);
  alb = mix(alb, scree, slHeightBlend(screeW, mic, 0.5, 0.25));
  // moss creeps onto shaded, wet rock
  vec3 mossy = mix(rock, vec3(0.07, 0.10, 0.035), smoothstep(0.4, 0.9, moist) * (1.0 - slNorthness(n)) * 0.6 * (1.0 - smoothstep(150.0, 300.0, y)));
  float cliffW = slHeightBlend(cliff, mic, 0.5, 0.2);
  alb = mix(alb, mossy, cliffW);
  // ledges on cliffs catch grass and snow
  alb = mix(alb, grass * 0.9, ledge * cliffW * 0.5 * (1.0 - smoothstep(300.0, 420.0, y)));

  // snow: altitude, aspect, slope, wind
  float north = slNorthness(n);
  float line = 640.0 + (macro - 0.5) * 140.0 - (1.0 - north) * 90.0;
  float snowW = smoothstep(line - 25.0, line + 25.0, y) * (1.0 - smoothstep(0.42 + ledge * 0.25, 0.62 + ledge * 0.25, slope));
  // its own breakup: two rotated octaves, so thresholding never exposes the noise lattice as squares
  vec2 sp = mat2(0.8, -0.6, 0.6, 0.8) * vWorld.xz;
  float snowN = slValueNoise2(sp * 0.09) * 0.55 + slValueNoise2(mat2(0.8, 0.6, -0.6, 0.8) * sp * 0.31 + 5.0) * 0.3 * fineK + midN * (0.15 + 0.3 * (1.0 - fineK));
  snowW = slHeightBlend(snowW, mix(0.5, snowN, flat_), 0.5, 0.3);
  alb = mix(alb, vec3(0.80, 0.83, 0.88), snowW);

  // shore: wet band, pebbles, then silt under the water
  float wet = 1.0 - smoothstep(0.2, 1.6 + mic * 0.8, y);
  vec3 pebble = mix(vec3(0.22, 0.20, 0.17), vec3(0.30, 0.28, 0.24), mic);
  float beach = (1.0 - smoothstep(0.6, 2.2, y)) * (1.0 - cliff);
  alb = mix(alb, pebble, beach);
  alb = mix(alb, vec3(0.085, 0.08, 0.06), 1.0 - smoothstep(-2.5, -0.2, y));
  alb *= 1.0 - wet * 0.45;

  // flow channels hold darker, richer soil; deposits are paler
  alb *= 1.0 - smoothstep(0.55, 0.95, eco.r) * 0.25 * (1.0 - snowW);
  alb = mix(alb, vec3(dot(alb, vec3(0.333))), uFlatten * 0.0);

  float ao = mix(1.0, 0.55, forestW * (1.0 - snowW)) * (1.0 - smoothstep(0.6, 1.0, eco.r) * 0.2);
  float rough = mix(0.9, 0.35, wet * (1.0 - snowW));
  float spec = wet * 0.6 + snowW * 0.25;

  float sunVis = twShadowAt(vWorld, n) * twCloudShadow(vWorld);
  vec3 col = twShade(alb, np, v, vWorld, rough, ao, 0.0, snowW * 0.15, spec, sunVis);

  // caustics on the shallow lake bed
  if (y < 0.0 && uSunDir.y > 0.0) {
    vec2 cp = vWorld.xz * 0.35 + uTime * vec2(0.06, 0.04);
    vec3 w1 = slWorley2(cp, 1.0), w2 = slWorley2(cp * 1.3 + 4.0 - uTime * 0.05, 1.0);
    float c = pow(1.0 - min(w1.y - w1.x, 1.0), 6.0) + pow(1.0 - min(w2.y - w2.x, 1.0), 6.0);
    col += uSunColor * alb * c * 0.35 * exp(y * 0.35) * sunVis;
  }
  gl_FragColor = vec4(col, 1.0);
}
`

const DEPTH_FRAG = /* glsl */ `void main() { gl_FragColor = vec4(1.0); }`

export class Terrain {
  readonly mesh: THREE.Mesh
  readonly shadowMesh: THREE.Mesh
  readonly material: THREE.ShaderMaterial
  readonly depthMaterial: THREE.ShaderMaterial
  private readonly geo: THREE.InstancedBufferGeometry
  private readonly sgeo: THREE.InstancedBufferGeometry
  private readonly ranges: number[] = []
  private readonly frustum = new THREE.Frustum()
  private readonly box = new THREE.Box3()
  private readonly m = new THREE.Matrix4()
  private readonly lodCam = new THREE.Vector3()
  nodes = 0
  shadowNodes = 0

  constructor(private readonly hf: Heightfield, lodScale = 1) {
    const base = new THREE.PlaneGeometry(1, 1, GRID, GRID)
    base.rotateX(-Math.PI / 2)
    base.translate(0.5, 0, 0.5)
    const make = () => {
      const g = new THREE.InstancedBufferGeometry()
      g.index = base.index
      g.setAttribute('position', base.getAttribute('position'))
      g.setAttribute('iPatch', new THREE.InstancedBufferAttribute(new Float32Array(MAX_NODES * 4), 4).setUsage(THREE.DynamicDrawUsage))
      g.setAttribute('iMorph', new THREE.InstancedBufferAttribute(new Float32Array(MAX_NODES * 2), 2).setUsage(THREE.DynamicDrawUsage))
      g.instanceCount = 0
      return g
    }
    this.geo = make()
    this.sgeo = make()
    for (let i = 0; i < 8; i++) this.ranges.push(110 * lodScale * Math.pow(2, i))

    const own = { uLodCam: { value: this.lodCam }, uLodFar: { value: 0 } }
    const head = compose(twUniforms, twField, twLighting, twClouds, slTerrain, slValue, slWorley)
    this.material = new THREE.ShaderMaterial({
      name: 'tw-terrain',
      uniforms: Object.assign({}, G, own),
      vertexShader: compose(twUniforms, twField) + VERT,
      fragmentShader: head + FRAG,
    })
    this.depthMaterial = new THREE.ShaderMaterial({
      name: 'tw-terrain-depth',
      uniforms: Object.assign({}, G, own),
      vertexShader: compose(twUniforms, twField) + VERT,
      fragmentShader: DEPTH_FRAG,
      colorWrite: false,
      side: THREE.DoubleSide,
    })
    this.mesh = new THREE.Mesh(this.geo, this.material)
    this.mesh.frustumCulled = false
    this.mesh.name = 'terrain'
    this.shadowMesh = new THREE.Mesh(this.sgeo, this.depthMaterial)
    this.shadowMesh.frustumCulled = false
  }

  /** select the quadtree for this camera; shadows get an unculled selection so off-screen
   *  ridges still cast into the view */
  update(camera: THREE.PerspectiveCamera): void {
    this.lodCam.copy(camera.position)
    this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    this.frustum.setFromProjectionMatrix(this.m)
    this.nodes = this.select(this.geo, true)
    this.shadowNodes = this.select(this.sgeo, false)
  }

  private select(g: THREE.InstancedBufferGeometry, cull: boolean): number {
    const P = g.getAttribute('iPatch') as THREE.InstancedBufferAttribute
    const M = g.getAttribute('iMorph') as THREE.InstancedBufferAttribute
    const pa = P.array as Float32Array, ma = M.array as Float32Array
    let count = 0
    const W = this.hf.world
    const levels = Math.round(Math.log2(W / 64))
    const cam = this.lodCam
    const visit = (x0: number, z0: number, size: number, level: number) => {
      if (count >= MAX_NODES) return
      const [mn, mx] = this.hf.rangeOver(x0, z0, size)
      this.box.min.set(x0, mn - 1, z0)
      this.box.max.set(x0 + size, mx + 1, z0 + size)
      if (cull && !this.frustum.intersectsBox(this.box)) return
      const d = this.box.distanceToPoint(cam)
      if (level === 0 || d > this.ranges[level - 1]) {
        const r1 = this.ranges[level]
        const r0 = level === 0 ? 0 : this.ranges[level - 1]
        pa[count * 4] = x0; pa[count * 4 + 1] = z0; pa[count * 4 + 2] = size; pa[count * 4 + 3] = level
        ma[count * 2] = r0 + (r1 - r0) * 0.6
        ma[count * 2 + 1] = r1 * 0.98
        count++
        return
      }
      const h = size / 2
      visit(x0, z0, h, level - 1); visit(x0 + h, z0, h, level - 1)
      visit(x0, z0 + h, h, level - 1); visit(x0 + h, z0 + h, h, level - 1)
    }
    visit(-W / 2, -W / 2, W, levels)
    g.instanceCount = count
    P.needsUpdate = true
    M.needsUpdate = true
    P.clearUpdateRanges(); P.addUpdateRange(0, count * 4)
    M.clearUpdateRanges(); M.addUpdateRange(0, count * 2)
    return count
  }

  /** the mirror sees peaks above the main frame, so it draws the unculled selection */
  setPass(main: boolean): void {
    this.mesh.geometry = main ? this.geo : this.sgeo
  }

  dispose(): void {
    this.geo.dispose()
    this.sgeo.dispose()
    this.material.dispose()
    this.depthMaterial.dispose()
  }
}
