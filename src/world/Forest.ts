/**
 * Forest — every tree in the valley, in two representations that dissolve into each other:
 *
 *  near   full procedural geometry per species, instanced, wind-animated (sl:vegetation/wind),
 *         alpha-to-coverage foliage cards with procedural needle and leaf alpha, crown-shaped
 *         normals, translucency, bark shaders;
 *  far    8-view impostors baked at startup from the same geometry (albedo+coverage and
 *         normal atlases), billboarded, lit with the baked normals, one draw call for all trees.
 *
 * The hand-off uses complementary ordered dither (slLodKeep) across a distance band, so a tree
 * is never drawn twice at full coverage and never missing.
 */
import * as THREE from 'three'
import { compose } from '../vendor/shader-library/core'
import { slWind } from '../vendor/shader-library/vegetation/wind'
import { slLod } from '../vendor/shader-library/vegetation/lod'
import { slValue } from '../vendor/shader-library/noise/value'
import { slHash } from '../vendor/shader-library/noise/hash'
import { G, twUniforms, twLighting, twClouds, twClip, TW_VERT } from '../render/globals'
import type { Species } from './TreeGen'

const VIEWS = 8
const TILE_W = 128, TILE_H = 256

const TREE_COMMON = /* glsl */ `
uniform vec3 uLeaf; uniform vec3 uBark; uniform float uTreeH; uniform vec3 uLodCam; uniform float uNearR; uniform float uBand; uniform float uAlphaCut;
vec3 twHue(vec3 c, float hue) {
  // per-tree variation: some greener, some yellower/drier
  return c * mix(vec3(1.15, 0.92, 0.8), vec3(0.85, 1.08, 1.12), hue) * (0.85 + 0.3 * fract(hue * 7.13));
}
float needleAlpha(vec2 uv) {
  float x = uv.x, y = abs(uv.y - 0.5) * 2.0;
  float env = smoothstep(0.0, 0.06, x) * pow(max(1.0 - x, 0.0), 0.45) * (0.7 + 0.3 * sin(min(x * 1.3, 1.0) * 3.14159));
  float edge = env * (0.88 + 0.24 * slValueNoise2(vec2(x * 26.0, uv.y * 3.0)));
  float stripes = abs(fract(x * 38.0 - y * 3.2) - 0.5);
  float needles = smoothstep(0.34, 0.18, stripes) * step(0.07, y);
  float twig = (1.0 - smoothstep(0.035, 0.07, y)) * step(x, 0.97);
  float tuft = step(y, edge) * mix(1.0, needles, smoothstep(edge * 0.55, edge, y));
  return max(twig, tuft);
}
float leafAlpha(vec2 uv, float seed) {
  vec2 p = uv * 3.2;
  vec2 ip = floor(p);
  float a = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 c = ip + vec2(float(i), float(j));
    vec2 h = slHash22(c + seed * 17.0);
    vec2 d = p - (c + 0.5 + (h - 0.5) * 0.7);
    float an = h.x * 6.2831;
    d = mat2(cos(an), sin(an), -sin(an), cos(an)) * d;
    // a pointed leaf: ellipse pinched toward its tip
    d.y *= 1.0 + 0.9 * smoothstep(-0.2, 0.45, d.x);
    float e = length(d / vec2(0.5, 0.25));
    a = max(a, 1.0 - smoothstep(0.82, 1.0, e));
  }
  return a * (1.0 - smoothstep(0.36, 0.5, length(uv - 0.5)));
}
vec3 barkAlbedo(vec2 uv, float mat, vec3 base) {
  if (mat > 2.5) {
    // birch: chalky white, dark horizontal lenticels, black fissured base
    float n = slValueNoise2(vec2(uv.x * 9.0, uv.y * 2.6));
    float len = smoothstep(0.72, 0.8, slValueNoise2(vec2(uv.x * 4.0, uv.y * 14.0))) * 0.8;
    vec3 c = base * (0.88 + 0.16 * n) * (1.0 - len);
    float foot = 1.0 - smoothstep(0.4, 1.6 + n, uv.y);
    return mix(c, vec3(0.05, 0.045, 0.04), foot * 0.85);
  }
  float f = slValueNoise2(vec2(uv.x * 14.0, uv.y * 1.3));
  float g = slValueNoise2(vec2(uv.x * 40.0, uv.y * 6.0));
  float groove = smoothstep(0.35, 0.65, f);
  return base * (0.55 + 0.6 * groove) * (0.85 + 0.3 * g);
}
`

const NEAR_VERT = /* glsl */ `
attribute vec4 aWind; attribute float aMat; attribute float aAO;
#ifndef BAKE
attribute vec4 iA; attribute vec4 iB;
#endif
varying vec3 vWorld; varying vec3 vN; varying vec2 vUv; varying float vMat; varying float vAO; varying float vHue; varying float vFade;
void main() {
#ifdef BAKE
  vec3 wp = position; vec3 n = normal; vHue = 0.5; vFade = 0.0;
#else
  float sc = iA.w; float c = cos(iB.x), s = sin(iB.x);
  mat2 R = mat2(c, s, -s, c);
  vec3 p = position * sc; p.xz = R * p.xz;
  vec3 root = iA.xyz;
  vec3 wp = root + p;
  wp += slWind(wp, root, aWind.w, aWind.xyz, uWindDir, uWind, uTime, uTreeH * sc);
  vec3 n = normal; n.xz = R * n.xz;
  vHue = iB.y;
  vFade = smoothstep(uNearR, uNearR + uBand, distance(uLodCam.xz, root.xz));
#endif
  vWorld = wp; vN = n; vUv = uv; vMat = aMat; vAO = aAO;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`

const NEAR_FRAG = /* glsl */ `
varying vec3 vWorld; varying vec3 vN; varying vec2 vUv; varying float vMat; varying float vAO; varying float vHue; varying float vFade;
void main() {
#ifndef BAKE
  ${twClip}
  if (!slLodKeep(vFade, gl_FragCoord.xy, false)) discard;
#endif
  float a = 1.0;
  bool foliage = vMat > 0.5 && vMat < 2.5;
  if (vMat > 1.5 && vMat < 2.5) a = needleAlpha(vUv);
  else if (vMat > 0.5 && vMat < 1.5) a = leafAlpha(vUv, 0.0);
  if (a < uAlphaCut) discard;
#ifdef DEPTH
  gl_FragColor = vec4(1.0);
#else
  vec3 alb = foliage ? uLeaf * (vMat > 1.5 ? 0.9 + 0.2 * slValueNoise2(vUv * vec2(30.0, 3.0)) : 0.85 + 0.3 * slValueNoise2(vUv * 6.0 + vAO * 9.0)) : barkAlbedo(vUv, vMat, uBark);
  alb = mix(alb, foliage ? uLeaf : uBark, uFlatten);
  float ao = vAO;
#ifdef BAKE
#ifdef BAKE_NORMAL
  vec3 nn = normalize(vN);
  gl_FragColor = vec4(nn * 0.5 + 0.5, ao);
#else
  gl_FragColor = vec4(alb * mix(1.0, ao, 0.85), 1.0);
#endif
#else
  alb = twHue(alb, foliage ? vHue : 0.5);
  vec3 n = normalize(vN);
  if (!foliage && !gl_FrontFacing) n = -n;
  vec3 v = normalize(cameraPosition - vWorld);
  float sunVis = twShadowAt(vWorld, n) * twCloudShadow(vWorld);
  vec3 col = twShade(alb, n, v, vWorld, foliage ? 0.55 : 0.8, ao, foliage ? (vMat > 1.5 ? 0.45 : 0.7) : 0.0, foliage ? 0.6 : 0.0, foliage ? 0.35 : 0.1, sunVis);
  gl_FragColor = vec4(col, a);
#endif
#endif
}
`

const IMP_VERT = /* glsl */ `
attribute vec4 iA; attribute vec4 iB;
uniform vec2 uImpBox[8];
uniform vec3 uFaceDir;
uniform vec3 uLodCam; uniform float uNearR; uniform float uBand;
varying vec3 vWorld; varying vec2 vUvA; varying vec2 vUvB; varying float vT; varying float vHue; varying float vFade; varying float vRot;
void main() {
  int v = int(iB.w + 0.5);
  vec2 box = uImpBox[v] * iA.w;
  vec3 root = iA.xyz;
#ifdef DEPTH
  vec3 toV = normalize(vec3(uFaceDir.x, 0.0, uFaceDir.z) + vec3(1e-4, 0.0, 0.0));
#else
  vec3 toV = cameraPosition - root; toV.y = 0.0; toV = normalize(toV + vec3(1e-4, 0.0, 0.0));
#endif
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toV));
  vec3 wp = root + right * position.x * box.x + vec3(0.0, position.y * box.y - 0.3, 0.0);
  // lean the card toward the viewer so it doesn't clip into slopes
  wp += toV * position.y * box.y * 0.08;
  float c = cos(iB.x), s = sin(iB.x);
  vec2 dl = mat2(c, -s, s, c) * toV.xz;
  vec3 fr = slImpostorRing(vec3(dl.x, 0.0, dl.y), ${VIEWS}.0);
  vec2 tuv = vec2(position.x + 0.5, position.y);
  vUvA = (vec2(fr.x, float(v)) + tuv) / vec2(${VIEWS}.0, 8.0);
  vUvB = (vec2(fr.y, float(v)) + tuv) / vec2(${VIEWS}.0, 8.0);
  vT = fr.z;
  vHue = iB.y;
  vRot = iB.x;
  vFade = smoothstep(uNearR, uNearR + uBand, distance(uLodCam.xz, root.xz));
  vWorld = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`

const IMP_FRAG = /* glsl */ `
uniform sampler2D tImpAlb; uniform sampler2D tImpNrm; uniform float uAlphaCut;
varying vec3 vWorld; varying vec2 vUvA; varying vec2 vUvB; varying float vT; varying float vHue; varying float vFade; varying float vRot;
vec3 twHue(vec3 c, float hue) { return c * mix(vec3(1.15, 0.92, 0.8), vec3(0.85, 1.08, 1.12), hue) * (0.85 + 0.3 * fract(hue * 7.13)); }
void main() {
  ${twClip}
  if (!slLodKeep(vFade, gl_FragCoord.xy, true)) discard;
  vec4 A = texture(tImpAlb, vUvA), B = texture(tImpAlb, vUvB);
  vec4 c4 = mix(A, B, vT);
  float a = c4.a;
  if (a < uAlphaCut) discard;
#ifdef DEPTH
  gl_FragColor = vec4(1.0);
#else
  vec4 nA = texture(tImpNrm, vUvA), nB = texture(tImpNrm, vUvB);
  vec4 n4 = mix(nA, nB, vT);
  vec3 nl = normalize(n4.xyz * 2.0 - 1.0);
  float c = cos(vRot), s = sin(vRot);
  vec3 n = vec3(c * nl.x - s * nl.z, nl.y, s * nl.x + c * nl.z);
  vec3 alb = twHue(c4.rgb / max(a, 1e-3), vHue);
  vec3 v = normalize(cameraPosition - vWorld);
  float sunVis = twShadowAt(vWorld, n) * twCloudShadow(vWorld);
  vec3 col = twShade(alb, n, v, vWorld, 0.6, 1.0, 0.55, 0.6, 0.2, sunVis);
  gl_FragColor = vec4(col, a);
#endif
}
`

export interface ForestOptions {
  nearRadius: number
  band: number
  msaa: boolean
}

export class Forest {
  readonly group = new THREE.Group()
  readonly shadowGroup = new THREE.Group()
  readonly reflectGroup = new THREE.Group()
  private readonly near: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>[] = []
  private readonly materials: THREE.Material[] = []
  private readonly geos: THREE.BufferGeometry[] = []
  private readonly atlasAlb: THREE.WebGLRenderTarget
  private readonly atlasNrm: THREE.WebGLRenderTarget
  private readonly lodCam = new THREE.Vector3(1e9, 0, 0)
  private readonly lastBuild = new THREE.Vector3(1e9, 0, 0)
  private readonly common: Record<string, THREE.IUniform>
  readonly count: number
  nearCount = 0

  constructor(renderer: THREE.WebGLRenderer, private readonly species: Species[], private readonly trees: Float32Array, private opts: ForestOptions) {
    this.count = trees.length / 8
    this.common = {
      uLodCam: { value: this.lodCam },
      uNearR: { value: opts.nearRadius },
      uBand: { value: opts.band },
      uAlphaCut: { value: opts.msaa ? 0.32 : 0.5 },
      uFaceDir: { value: G.uSunDir.value },
    }
    const lib = compose(twUniforms, twLighting, twClouds, slWind, slLod, slValue, slHash)

    // ── bake the impostor atlases from the near geometry ──
    const atlas = () => new THREE.WebGLRenderTarget(TILE_W * VIEWS, TILE_H * 8, { type: THREE.UnsignedByteType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: true })
    this.atlasAlb = atlas()
    this.atlasNrm = atlas()
    this.bake(renderer, lib)

    // ── near meshes, one per species ──
    species.forEach((sp, i) => {
      const own = { uLeaf: { value: sp.leaf }, uBark: { value: sp.bark }, uTreeH: { value: sp.height } }
      const mat = new THREE.ShaderMaterial({
        name: `tw-tree-${i}`,
        uniforms: Object.assign({}, G, this.common, own),
        vertexShader: TW_VERT + lib + TREE_COMMON + NEAR_VERT,
        fragmentShader: '#define TW_ID 30.0\n' + lib + TREE_COMMON + NEAR_FRAG,
        side: THREE.DoubleSide,
        alphaToCoverage: opts.msaa,
      })
      const dmat = new THREE.ShaderMaterial({
        name: `tw-tree-depth-${i}`,
        uniforms: Object.assign({}, G, this.common, own),
        vertexShader: TW_VERT + lib + TREE_COMMON + NEAR_VERT,
        fragmentShader: '#define TW_ID 30.0\n' + lib + TREE_COMMON + NEAR_FRAG,
        defines: { DEPTH: 1 },
        side: THREE.DoubleSide,
        colorWrite: false,
      })
      dmat.uniforms.uAlphaCut = { value: 0.5 }
      const g = new THREE.InstancedBufferGeometry()
      g.index = sp.geometry.index
      for (const k of Object.keys(sp.geometry.attributes)) g.setAttribute(k, sp.geometry.getAttribute(k))
      g.setAttribute('iA', new THREE.InstancedBufferAttribute(new Float32Array(4096 * 4), 4).setUsage(THREE.DynamicDrawUsage))
      g.setAttribute('iB', new THREE.InstancedBufferAttribute(new Float32Array(4096 * 4), 4).setUsage(THREE.DynamicDrawUsage))
      g.instanceCount = 0
      const m = new THREE.Mesh(g, mat)
      m.frustumCulled = false
      m.name = `trees-${i}`
      this.near.push(m as THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>)
      this.group.add(m)
      const sm = new THREE.Mesh(g, dmat)
      sm.frustumCulled = false
      this.shadowGroup.add(sm)
      this.materials.push(mat, dmat)
      this.geos.push(g, sp.geometry)
    })

    // ── impostors: every tree, static buffer ──
    const ig = new THREE.InstancedBufferGeometry()
    ig.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0], 3))
    ig.setIndex([0, 1, 2, 2, 1, 3])
    const iA = new Float32Array(this.count * 4), iB = new Float32Array(this.count * 4)
    for (let i = 0; i < this.count; i++) {
      const t = trees.subarray(i * 8, i * 8 + 8)
      iA.set([t[0], t[1], t[2], t[3]], i * 4)
      iB.set([t[4], t[6], t[7], t[5]], i * 4)
    }
    ig.setAttribute('iA', new THREE.InstancedBufferAttribute(iA, 4))
    ig.setAttribute('iB', new THREE.InstancedBufferAttribute(iB, 4))
    ig.instanceCount = this.count
    const boxes = species.map((s) => new THREE.Vector2(s.box[0], s.box[1]))
    const impU = { uImpBox: { value: boxes }, tImpAlb: { value: this.atlasAlb.texture }, tImpNrm: { value: this.atlasNrm.texture } }
    const impLib = compose(twUniforms, twLighting, twClouds, slLod)
    const imp = new THREE.ShaderMaterial({
      name: 'tw-impostor',
      uniforms: Object.assign({}, G, this.common, impU),
      vertexShader: TW_VERT + impLib + IMP_VERT,
      fragmentShader: '#define TW_ID 30.0\n' + impLib + IMP_FRAG,
      side: THREE.DoubleSide,
      alphaToCoverage: opts.msaa,
    })
    const impD = new THREE.ShaderMaterial({
      name: 'tw-impostor-depth',
      uniforms: Object.assign({}, G, this.common, impU, { uAlphaCut: { value: 0.5 } }),
      vertexShader: TW_VERT + impLib + IMP_VERT,
      fragmentShader: '#define TW_ID 30.0\n' + impLib + IMP_FRAG,
      defines: { DEPTH: 1 },
      side: THREE.DoubleSide,
      colorWrite: false,
    })
    const im = new THREE.Mesh(ig, imp)
    im.frustumCulled = false
    im.name = 'impostors'
    this.group.add(im)
    const ims = new THREE.Mesh(ig, impD)
    ims.frustumCulled = false
    this.shadowGroup.add(ims)
    // the mirror sees every tree as an impostor (reflections are soft and half-resolution)
    const imr = new THREE.Mesh(ig, new THREE.ShaderMaterial({
      name: 'tw-impostor-mirror',
      uniforms: Object.assign({}, G, impU, { uLodCam: { value: new THREE.Vector3(1e9, 0, 0) }, uNearR: { value: 0 }, uBand: { value: 1 }, uAlphaCut: { value: 0.4 }, uFaceDir: this.common.uFaceDir }),
      vertexShader: TW_VERT + impLib + IMP_VERT,
      fragmentShader: '#define TW_ID 30.0\n' + impLib + IMP_FRAG,
      side: THREE.DoubleSide,
    }))
    imr.frustumCulled = false
    this.reflectGroup.add(imr)
    this.materials.push(imp, impD, imr.material as THREE.Material)
    this.geos.push(ig)
  }

  private bake(renderer: THREE.WebGLRenderer, lib: string): void {
    const cam = new THREE.OrthographicCamera()
    const scene = new THREE.Scene()
    const prevTarget = renderer.getRenderTarget()
    const prevClear = renderer.getClearColor(new THREE.Color())
    const prevAlpha = renderer.getClearAlpha()
    const mats = [false, true].map((normal) => new THREE.ShaderMaterial({
      uniforms: Object.assign({}, G, this.common, { uLeaf: { value: new THREE.Color() }, uBark: { value: new THREE.Color() }, uTreeH: { value: 10 } }, { uAlphaCut: { value: 0.5 } }),
      vertexShader: TW_VERT + lib + TREE_COMMON + NEAR_VERT,
      fragmentShader: '#define TW_ID 30.0\n' + lib + TREE_COMMON + NEAR_FRAG,
      defines: normal ? { BAKE: 1, BAKE_NORMAL: 1 } : { BAKE: 1 },
      side: THREE.DoubleSide,
    }))
    const mesh = new THREE.Mesh(this.species[0].geometry, mats[0])
    mesh.frustumCulled = false
    scene.add(mesh)
    for (const [pass, rt] of [[0, this.atlasAlb], [1, this.atlasNrm]] as const) {
      mesh.material = mats[pass]
      rt.scissorTest = true
      this.species.forEach((sp, v) => {
        mesh.geometry = sp.geometry
        mats[pass].uniforms.uLeaf.value = sp.leaf
        mats[pass].uniforms.uBark.value = sp.bark
        const [W, H] = sp.box
        cam.left = -W / 2; cam.right = W / 2; cam.top = H; cam.bottom = 0
        cam.near = 0.1; cam.far = 200
        cam.updateProjectionMatrix()
        for (let k = 0; k < VIEWS; k++) {
          const a = (k / VIEWS) * Math.PI * 2
          cam.position.set(Math.sin(a) * 60, 0, Math.cos(a) * 60)
          cam.lookAt(0, 0, 0)
          cam.updateMatrixWorld()
          rt.viewport.set(k * TILE_W, v * TILE_H, TILE_W, TILE_H)
          rt.scissor.copy(rt.viewport)
          renderer.setRenderTarget(rt)
          if (pass === 0) renderer.setClearColor(sp.leaf, 0)
          else renderer.setClearColor(new THREE.Color(0.5, 1, 0.5), 0)
          renderer.clear()
          renderer.render(scene, cam)
        }
      })
      rt.scissorTest = false
      rt.viewport.set(0, 0, rt.width, rt.height)
      rt.scissor.set(0, 0, rt.width, rt.height)
    }
    renderer.setRenderTarget(prevTarget)
    renderer.setClearColor(prevClear, prevAlpha)
    mats.forEach((m) => m.dispose())
  }

  /** rebuild the near instance lists when the camera has moved enough */
  update(camera: THREE.Camera, force = false): void {
    this.lodCam.copy(camera.position)
    if (!force && this.lastBuild.distanceToSquared(camera.position) < 16) return
    this.lastBuild.copy(camera.position)
    const R = this.opts.nearRadius + this.opts.band + 6
    const R2 = R * R
    const cx = camera.position.x, cz = camera.position.z
    const counts = new Array(this.near.length).fill(0)
    const t = this.trees
    let total = 0
    for (let i = 0; i < this.count; i++) {
      const o = i * 8
      const dx = t[o] - cx, dz = t[o + 2] - cz
      if (dx * dx + dz * dz > R2) continue
      const v = t[o + 5] | 0
      const m = this.near[v]
      const n = counts[v]
      if (n >= 4096) continue
      const A = (m.geometry.getAttribute('iA') as THREE.InstancedBufferAttribute).array as Float32Array
      const B = (m.geometry.getAttribute('iB') as THREE.InstancedBufferAttribute).array as Float32Array
      A[n * 4] = t[o]; A[n * 4 + 1] = t[o + 1]; A[n * 4 + 2] = t[o + 2]; A[n * 4 + 3] = t[o + 3]
      B[n * 4] = t[o + 4]; B[n * 4 + 1] = t[o + 6]; B[n * 4 + 2] = t[o + 7]; B[n * 4 + 3] = v
      counts[v] = n + 1
      total++
    }
    this.near.forEach((m, v) => {
      m.geometry.instanceCount = counts[v]
      for (const k of ['iA', 'iB']) {
        const a = m.geometry.getAttribute(k) as THREE.InstancedBufferAttribute
        a.clearUpdateRanges()
        a.addUpdateRange(0, counts[v] * 4)
        a.needsUpdate = true
      }
    })
    this.nearCount = total
  }

  setNearRadius(r: number): void {
    this.opts.nearRadius = r
    this.common.uNearR.value = r
    this.update({ position: this.lodCam } as THREE.Camera, true)
  }

  dispose(): void {
    this.materials.forEach((m) => m.dispose())
    this.geos.forEach((g) => g.dispose())
    this.atlasAlb.dispose()
    this.atlasNrm.dispose()
  }
}
