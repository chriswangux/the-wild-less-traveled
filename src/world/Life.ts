/**
 * Life — what moves: a flock wheeling over the lake, deer grazing the meadow, fireflies at dusk,
 * and the campfire (flame sheets, embers, a smoke column, a bed of coals) whose light reaches
 * every material through G.uFireI. All animation runs in the vertex shaders from uTime.
 */
import * as THREE from 'three'
import { compose } from '../vendor/shader-library/core'
import { slValue } from '../vendor/shader-library/noise/value'
import { slHash } from '../vendor/shader-library/noise/hash'
import { rng, smooth } from './rng'
import { G, twUniforms, twLighting, twClouds, TW_VERT, twClip } from '../render/globals'
import type { Heightfield } from './Heightfield'

const lib = compose(twUniforms, twLighting, twClouds, slValue, slHash)

const BIRD_VERT = /* glsl */ `
attribute vec4 iBird; // orbit radius, phase, height, speed
attribute float aWing;
uniform vec3 uFlock;
varying vec3 vWorld; varying vec3 vN;
void main() {
  float t = uTime * iBird.w + iBird.y * 6.2831;
  vec3 c = uFlock + vec3(sin(uTime * 0.05) * 80.0, 0.0, cos(uTime * 0.04) * 60.0);
  float r = iBird.x * (1.0 + 0.15 * sin(t * 0.7));
  vec3 pos = c + vec3(cos(t) * r, iBird.z + sin(t * 1.3) * 6.0, sin(t) * r);
  vec3 fwd = normalize(vec3(-sin(t), 0.12 * cos(t * 1.3), cos(t)));
  vec3 right = normalize(cross(fwd, vec3(0.0, 1.0, 0.0)));
  vec3 up = cross(right, fwd);
  float flap = sin(uTime * 9.0 * (0.8 + iBird.w * 2.0) + iBird.y * 40.0);
  float glide = smoothstep(-0.2, 0.6, sin(uTime * 0.6 + iBird.y * 9.0));
  vec3 p = position;
  p.y += aWing * abs(p.x) * mix(flap * 0.9, 0.12, glide);
  vec3 wp = pos + (right * p.x + up * p.y + fwd * p.z) * 1.2;
  vWorld = wp; vN = up;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`
const BIRD_FRAG = /* glsl */ `
varying vec3 vWorld; varying vec3 vN;
void main() {
  ${twClip}
  vec3 v = normalize(cameraPosition - vWorld);
  vec3 col = twShade(vec3(0.03, 0.028, 0.026), normalize(vN), v, vWorld, 0.8, 1.0, 0.0, 0.3, 0.0, 1.0);
  gl_FragColor = vec4(col, 1.0);
}
`

const DEER_VERT = /* glsl */ `
attribute vec4 iDeer; // x, y, z, rotY
attribute float iPhase;
attribute float aPart;
attribute vec3 aPivot;
varying vec3 vWorld; varying vec3 vN; varying float vPart; varying vec3 vLocal;
void main() {
  vec3 p = position; vec3 n = normal;
  if (aPart > 0.5 && aPart < 1.5) {
    // head and neck: graze, look up, graze again
    float cyc = sin(uTime * 0.21 + iPhase * 17.0);
    float pitch = mix(0.95, -0.15, smoothstep(0.55, 0.8, cyc)) + sin(uTime * 3.0 + iPhase) * 0.04 * step(cyc, 0.5);
    float yaw = sin(uTime * 0.37 + iPhase * 5.0) * 0.3 * smoothstep(0.55, 0.8, cyc);
    vec3 q = p - aPivot;
    float cp = cos(pitch), sp = sin(pitch);
    q = vec3(q.x, q.y * cp - q.z * sp, q.y * sp + q.z * cp);
    n = vec3(n.x, n.y * cp - n.z * sp, n.y * sp + n.z * cp);
    float cy = cos(yaw), sy = sin(yaw);
    q.xz = mat2(cy, sy, -sy, cy) * q.xz; n.xz = mat2(cy, sy, -sy, cy) * n.xz;
    p = aPivot + q;
  }
  if (aPart > 2.5) {
    // tail flick
    p.x += sin(uTime * 7.0 + iPhase * 3.0) * 0.04 * step(0.85, sin(uTime * 0.9 + iPhase));
  }
  float c = cos(iDeer.w), s = sin(iDeer.w);
  p.xz = mat2(c, s, -s, c) * p.xz; n.xz = mat2(c, s, -s, c) * n.xz;
  vec3 wp = iDeer.xyz + p;
  vWorld = wp; vN = n; vPart = aPart; vLocal = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`
const DEER_FRAG = /* glsl */ `
varying vec3 vWorld; varying vec3 vN; varying float vPart; varying vec3 vLocal;
void main() {
  ${twClip}
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vWorld);
  vec3 coat = vec3(0.20, 0.11, 0.055);
  float belly = smoothstep(0.0, -0.6, n.y) * step(vPart, 0.5);
  coat = mix(coat, vec3(0.42, 0.36, 0.30), belly * 0.7);
  if (vPart > 1.5 && vPart < 2.5) coat *= 0.7 - 0.3 * smoothstep(0.35, 0.05, vLocal.y);
  if (vPart > 2.5) coat = vec3(0.5, 0.46, 0.42);
  float sunVis = twShadowAt(vWorld, n) * twCloudShadow(vWorld);
  vec3 col = twShade(coat, n, v, vWorld, 0.7, 1.0, 0.0, 0.25, 0.15, sunVis);
  gl_FragColor = vec4(col, 1.0);
}
`

const FLY_VERT = /* glsl */ `
attribute vec4 iFly;
uniform vec3 uFlyCenter; uniform float uFlyOn; uniform float uPx;
varying float vGlow;
void main() {
  float t = uTime * (0.2 + iFly.w * 0.3);
  vec3 p = uFlyCenter + vec3(iFly.x, 0.0, iFly.z) + vec3(sin(t * 1.3 + iFly.y * 9.0) * 3.0, 0.6 + iFly.y * 2.4 + sin(t * 2.1 + iFly.x) * 0.6, cos(t * 1.1 + iFly.z) * 3.0);
  vec4 f = slFieldBilinear(tHeight, p.xz, uWorld);
  p.y += f.r;
  float blink = pow(max(0.0, sin(uTime * (1.2 + iFly.w) + iFly.x * 3.0)), 6.0);
  vGlow = blink * uFlyOn;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_PointSize = clamp(uPx * 0.18 / -mv.z, 1.5, 9.0) * step(0.01, vGlow);
  gl_Position = projectionMatrix * mv;
}
`
const FLY_FRAG = /* glsl */ `
layout(location = 1) out highp vec4 twGB;
varying float vGlow;
void main() {
  vec2 d = gl_PointCoord - 0.5;
  float a = exp(-dot(d, d) * 18.0);
  gl_FragColor = vec4(vec3(1.0, 0.85, 0.3) * a * vGlow * 3.0, 1.0);
  twGB = vec4(0.0); // zero alpha: blended, so the G-buffer under it is left as it was
}
`

const FIRE_VERT = /* glsl */ `
attribute vec2 iFlame; // angle, seed
uniform vec3 uFirePos3; uniform float uFireOn;
varying vec2 vUv; varying float vSeed;
void main() {
  float a = iFlame.x;
  vec3 dir = vec3(cos(a), 0.0, sin(a));
  vec3 p = uFirePos3 + dir * position.x * 0.9 * uFireOn + vec3(0.0, position.y * 1.5 * uFireOn, 0.0);
  vUv = vec2(position.x + 0.5, position.y);
  vSeed = iFlame.y;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}
`
const FIRE_FRAG = /* glsl */ `
uniform float uFireOn;
varying vec2 vUv; varying float vSeed;
void main() {
  vec2 uv = vUv;
  float n = slValueNoise2(vec2(uv.x * 4.0 + vSeed * 9.0, uv.y * 3.0 - uTime * 3.2)) * 0.6 + slValueNoise2(vec2(uv.x * 9.0 - vSeed, uv.y * 7.0 - uTime * 5.0)) * 0.4;
  float shape = (1.0 - abs(uv.x - 0.5) * 2.0 / max(0.2, 1.0 - uv.y * 0.9)) * (1.0 - uv.y);
  float f = smoothstep(0.15, 0.8, shape * 1.4 + n * 0.8 - 0.6 - uv.y * 0.6);
  vec3 c = mix(vec3(1.0, 0.18, 0.02), vec3(1.0, 0.75, 0.3), smoothstep(0.3, 0.9, f));
  gl_FragColor = vec4(c * f * 9.0 * uFireOn, 1.0);
  twGB = vec4(0.0);
}
`

const SMOKE_VERT = /* glsl */ `
attribute vec2 iPuff; // seed, offset
uniform vec3 uFirePos3; uniform float uFireOn;
varying vec2 vUv; varying float vAge; varying vec3 vWorld;
void main() {
  float life = 9.0;
  float age = fract(uTime / life + iPuff.x);
  vec3 drift = vec3(uWindDir.x, 0.0, uWindDir.y) * age * age * 9.0 * uWind;
  vec3 c = uFirePos3 + vec3(sin(iPuff.y * 20.0 + age * 4.0) * 0.4, 1.4 + age * 11.0, cos(iPuff.y * 13.0 + age * 3.0) * 0.4) + drift;
  float size = 0.6 + age * 4.5;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 p = c + (right * position.x + up * position.y) * size;
  vUv = position.xy + 0.5;
  vAge = age;
  vWorld = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0) * step(0.01, uFireOn);
}
`
const SMOKE_FRAG = /* glsl */ `
uniform float uFireOn;
varying vec2 vUv; varying float vAge; varying vec3 vWorld;
void main() {
  vec2 d = vUv - 0.5;
  float n = slValueNoise2(vUv * 3.0 + vAge * 4.0);
  float a = smoothstep(0.5, 0.1, length(d) + (n - 0.5) * 0.3) * smoothstep(0.0, 0.1, vAge) * (1.0 - vAge) * 0.22 * uFireOn;
  vec3 lit = twAmbient(vec3(0.0, 1.0, 0.0)) * 0.55 + uSunColor * 0.06 * max(uSunDir.y, 0.0);
  lit += vec3(1.0, 0.4, 0.12) * uFireI * 0.012 * (1.0 - vAge) * (1.0 - vAge);
  gl_FragColor = vec4(lit * 0.7, a);
  twGB = vec4(0.0);
}
`

export class Life {
  readonly group = new THREE.Group()
  private readonly disposables: { dispose(): void }[] = []
  private readonly flyU = { uFlyCenter: { value: new THREE.Vector3() }, uFlyOn: { value: 0 }, uPx: { value: 900 } }
  private readonly fireU = { uFirePos3: { value: new THREE.Vector3() }, uFireOn: { value: 0 } }
  readonly firePos: THREE.Vector3
  private rand: () => number

  constructor(hf: Heightfield, meadow: [number, number, number], fire: [number, number, number], seed = 1) {
    this.rand = rng(seed + 0.731)
    this.firePos = new THREE.Vector3(...fire)
    this.fireU.uFirePos3.value.copy(this.firePos)
    G.uFirePos.value.copy(this.firePos)
    this.birds()
    this.deer(hf, meadow)
    this.fireflies(meadow)
    this.campfire()
  }

  private add(geo: THREE.BufferGeometry, mat: THREE.Material, name: string): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat)
    m.frustumCulled = false
    m.name = name
    this.group.add(m)
    this.disposables.push(geo, mat)
    return m
  }

  private birds(): void {
    const g = new THREE.InstancedBufferGeometry()
    // body + two wings, pointing +z
    const P = [0, 0, 0.5, -0.06, 0, -0.3, 0.06, 0, -0.3, 0, 0, 0.1, -0.85, 0.05, -0.1, 0, 0, -0.15, 0, 0, 0.1, 0.85, 0.05, -0.1, 0, 0, -0.15]
    const W = [0, 0, 0, 0, 1, 0, 0, 1, 0]
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3))
    g.setAttribute('aWing', new THREE.Float32BufferAttribute(W, 1))
    const n = 16
    const a = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) a.set([40 + this.rand() * 90, this.rand(), 50 + this.rand() * 60, 0.06 + this.rand() * 0.05], i * 4)
    g.setAttribute('iBird', new THREE.InstancedBufferAttribute(a, 4))
    g.instanceCount = n
    const mat = new THREE.ShaderMaterial({
      name: 'tw-birds',
      uniforms: Object.assign({}, G, { uFlock: { value: new THREE.Vector3(-60, 30, -420) } }),
      vertexShader: TW_VERT + lib + BIRD_VERT, fragmentShader: '#define TW_ID 80.0\n' + lib + BIRD_FRAG, side: THREE.DoubleSide,
    })
    this.add(g, mat, 'birds')
  }

  private deer(hf: Heightfield, meadow: [number, number, number]): void {
    const parts: { geo: THREE.BufferGeometry; part: number; pivot: THREE.Vector3 }[] = []
    const ell = (sx: number, sy: number, sz: number, x: number, y: number, z: number, part: number, pivot = new THREE.Vector3(), rx = 0) => {
      const s = new THREE.SphereGeometry(1, 12, 8)
      s.scale(sx, sy, sz)
      if (rx) s.rotateX(rx)
      s.translate(x, y, z)
      parts.push({ geo: s, part, pivot })
    }
    const neckPivot = new THREE.Vector3(0, 1.15, 0.55)
    ell(0.28, 0.32, 0.72, 0, 1.0, 0, 0)
    ell(0.12, 0.34, 0.12, 0, 1.38, 0.68, 1, neckPivot, 0.5)
    ell(0.11, 0.12, 0.24, 0, 1.66, 0.88, 1, neckPivot, 0.2)
    ell(0.03, 0.09, 0.05, 0.08, 1.8, 0.8, 1, neckPivot, -0.3)
    ell(0.03, 0.09, 0.05, -0.08, 1.8, 0.8, 1, neckPivot, -0.3)
    for (const [x, z] of [[0.15, 0.5], [-0.15, 0.5], [0.15, -0.5], [-0.15, -0.5]]) ell(0.05, 0.42, 0.06, x, 0.42, z, 2)
    ell(0.06, 0.1, 0.05, 0, 1.12, -0.72, 3)
    const pos: number[] = [], nrm: number[] = [], partA: number[] = [], piv: number[] = [], idx: number[] = []
    for (const p of parts) {
      const base = pos.length / 3
      const P = p.geo.getAttribute('position'), N = p.geo.getAttribute('normal')
      for (let i = 0; i < P.count; i++) {
        pos.push(P.getX(i), P.getY(i), P.getZ(i)); nrm.push(N.getX(i), N.getY(i), N.getZ(i))
        partA.push(p.part); piv.push(p.pivot.x, p.pivot.y, p.pivot.z)
      }
      const I = p.geo.index!
      for (let i = 0; i < I.count; i++) idx.push(base + I.getX(i))
      p.geo.dispose()
    }
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3))
    g.setAttribute('aPart', new THREE.Float32BufferAttribute(partA, 1))
    g.setAttribute('aPivot', new THREE.Float32BufferAttribute(piv, 3))
    g.setIndex(idx)
    const herd = 4
    const D = new Float32Array(herd * 4), ph = new Float32Array(herd)
    for (let i = 0; i < herd; i++) {
      const a = i * 2.1 + 0.4, r = 4 + i * 5
      const x = meadow[0] + Math.cos(a) * r, z = meadow[1] + Math.sin(a) * r
      D.set([x, hf.heightAt(x, z) - 0.05, z, this.rand() * 6.28], i * 4)
      ph[i] = this.rand()
    }
    g.setAttribute('iDeer', new THREE.InstancedBufferAttribute(D, 4))
    g.setAttribute('iPhase', new THREE.InstancedBufferAttribute(ph, 1))
    g.instanceCount = herd
    const mat = new THREE.ShaderMaterial({ name: 'tw-deer', uniforms: Object.assign({}, G), vertexShader: TW_VERT + lib + DEER_VERT, fragmentShader: '#define TW_ID 80.0\n' + lib + DEER_FRAG })
    this.add(g, mat, 'deer')
  }

  private fireflies(meadow: [number, number, number]): void {
    const n = 260
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0], 3))
    const a = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) {
      const r = Math.sqrt(this.rand()) * 140, t = this.rand() * 6.28
      a.set([Math.cos(t) * r, this.rand(), Math.sin(t) * r, this.rand()], i * 4)
    }
    g.setAttribute('iFly', new THREE.InstancedBufferAttribute(a, 4))
    g.instanceCount = n
    this.flyU.uFlyCenter.value.set((meadow[0] + this.firePos.x) / 2, 0, (meadow[1] + this.firePos.z) / 2)
    const mat = new THREE.ShaderMaterial({
      name: 'tw-fireflies', uniforms: Object.assign({}, G, this.flyU),
      vertexShader: TW_VERT + lib + FLY_VERT, fragmentShader: FLY_FRAG,
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
    })
    const pts = new THREE.Points(g, mat)
    pts.frustumCulled = false
    pts.renderOrder = 10
    this.group.add(pts)
    this.disposables.push(g, mat)
  }

  private campfire(): void {
    const fg = new THREE.InstancedBufferGeometry()
    fg.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0], 3))
    fg.setIndex([0, 1, 2, 2, 1, 3])
    const fl = new Float32Array(4 * 2)
    for (let i = 0; i < 4; i++) fl.set([(i / 4) * Math.PI, this.rand()], i * 2)
    fg.setAttribute('iFlame', new THREE.InstancedBufferAttribute(fl, 2))
    fg.instanceCount = 4
    const fm = new THREE.ShaderMaterial({
      name: 'tw-fire', uniforms: Object.assign({}, G, this.fireU),
      vertexShader: TW_VERT + lib + FIRE_VERT, fragmentShader: lib + FIRE_FRAG,
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, side: THREE.DoubleSide,
    })
    this.add(fg, fm, 'fire').renderOrder = 11

    const sg = new THREE.InstancedBufferGeometry()
    sg.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0], 3))
    sg.setIndex([0, 1, 2, 2, 1, 3])
    const sp = new Float32Array(14 * 2)
    for (let i = 0; i < 14; i++) sp.set([i / 14, this.rand()], i * 2)
    sg.setAttribute('iPuff', new THREE.InstancedBufferAttribute(sp, 2))
    sg.instanceCount = 14
    const sm = new THREE.ShaderMaterial({
      name: 'tw-smoke', uniforms: Object.assign({}, G, this.fireU),
      vertexShader: TW_VERT + lib + SMOKE_VERT, fragmentShader: lib + SMOKE_FRAG,
      depthWrite: false, transparent: true,
    })
    this.add(sg, sm, 'smoke').renderOrder = 12

    const coals = new THREE.CircleGeometry(0.75, 24)
    coals.rotateX(-Math.PI / 2)
    const cm = new THREE.ShaderMaterial({
      name: 'tw-coals', uniforms: Object.assign({}, G, this.fireU),
      vertexShader: /* glsl */ `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * viewMatrix * vec4(position + uFirePos3 + vec3(0.0, 0.06, 0.0), 1.0); }`.replace('void main', 'uniform vec3 uFirePos3; void main'),
      fragmentShader: lib + /* glsl */ `uniform float uFireOn; varying vec3 vP;
        void main(){
          float r = length(vP.xz) / 0.75;
          float n = slValueNoise2(vP.xz * 9.0 + uTime * 0.3);
          vec3 ash = vec3(0.05, 0.045, 0.04) * (0.6 + 0.6 * n);
          float glow = smoothstep(0.5, 0.9, n) * (1.0 - r) * (0.6 + 0.4 * sin(uTime * 3.0 + n * 12.0));
          vec3 lit = ash * (twAmbient(vec3(0.0, 1.0, 0.0)) + uSunColor * max(uSunDir.y, 0.0) * 0.3);
          gl_FragColor = vec4(lit + vec3(1.0, 0.3, 0.05) * glow * 4.0 * uFireOn, 1.0);
          twGB = vec4(0.5, 1.0, 0.0, 60.0 / 255.0);
        }`,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    })
    this.add(coals, cm, 'coals')
  }

  /** fire and fireflies follow the light: lit from dusk until morning */
  update(timeOfDay: number, camera: THREE.PerspectiveCamera, pxHeight: number): void {
    // absolute in time of day: lit from dusk until morning, no accumulated easing
    // and held out while the valley is still rising out of its haze at boot (the camp clears last)
    const risen = smooth(0.82, 1, G.uRise.value)
    this.fireU.uFireOn.value = Math.max(1 - smooth(0.24, 0.29, timeOfDay), smooth(0.72, 0.77, timeOfDay)) * risen
    const t = G.uTime.value
    const flicker = 0.75 + 0.15 * Math.sin(t * 13.1) + 0.1 * Math.sin(t * 23.7 + 1.3) + 0.08 * Math.sin(t * 7.3)
    G.uFireI.value = this.fireU.uFireOn.value * flicker * 9
    this.flyU.uFlyOn.value = Math.max(1 - smooth(0.19, 0.24, timeOfDay), smooth(0.75, 0.8, timeOfDay)) * risen
    this.flyU.uPx.value = pxHeight / Math.tan((camera.fov * Math.PI) / 360)
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose())
  }
}
