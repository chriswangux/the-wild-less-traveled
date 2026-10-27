/**
 * Post: bloom (karis-weighted 13-tap down chain + tent up chain), crepuscular rays toward the
 * sun (quarter-res sky mask, radial blur), and the per-look final pass that tone-maps, grades,
 * stylises, adds grain and dissolves from the previous look.
 */
import * as THREE from 'three'
import { FullscreenPass } from '../vendor/shader-library/three/fullscreen'
import { slBloom } from '../vendor/shader-library/post/bloom'
import { slLens } from '../vendor/shader-library/post/lens'
import { slDepth } from '../vendor/shader-library/post/depth'
import { slTonemap } from '../vendor/shader-library/post/tonemap'
import { slGrade } from '../vendor/shader-library/post/grade'
import { slDither } from '../vendor/shader-library/noise/dither'
import { slHash } from '../vendor/shader-library/noise/hash'
import { slValue } from '../vendor/shader-library/noise/value'
import { G, twUniforms } from './globals'
import type { Look } from '../look/looks'

function rt(w: number, h: number, type: THREE.TextureDataType = THREE.HalfFloatType): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(Math.max(1, w), Math.max(1, h), {
    type, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
    depthBuffer: false, generateMipmaps: false, wrapS: THREE.ClampToEdgeWrapping, wrapT: THREE.ClampToEdgeWrapping,
  })
}

/** shared by every look's final pass */
export const PU = {
  tHDR: { value: null as THREE.Texture | null },
  tBloom: { value: null as THREE.Texture | null },
  tRays: { value: null as THREE.Texture | null },
  tDepth: { value: null as THREE.Texture | null },
  tPrev: { value: null as THREE.Texture | null },
  uProjInv: { value: new THREE.Matrix4() },
  uCamWorld: { value: new THREE.Matrix4() },
  uCamPos: { value: new THREE.Vector3() },
  uNear: { value: 0.3 },
  uFar: { value: 20000 },
  uExposure: { value: 1 },
  uFade: { value: 1 },
  uOut: { value: new THREE.Vector2(1, 1) },
  uIn: { value: new THREE.Vector2(1, 1) },
  uBloomK: { value: 0.06 },
  uRaysK: { value: 1 },
  uGrainK: { value: 1 },
  uDpr: { value: 1 },
  /** sun in screen uv; z = 1 when it is above the horizon and in front of the camera */
  uSunUv: { value: new THREE.Vector3() },
  /** moon in screen uv; z = how much a look should draw it (night, above the horizon, in front), w = disc radius in uv-height units */
  uMoonUv: { value: new THREE.Vector4() },
  /** how much of the look's own drawing reaches the frame: 1 always, unless a shader style takes over the drawing (ShaderLayer) */
  uLookStyle: { value: 1 },
}

const FINAL_HEAD = /* glsl */ `
uniform sampler2D tHDR, tBloom, tRays, tDepth, tPrev;
uniform mat4 uProjInv, uCamWorld;
uniform vec3 uCamPos;
uniform float uNear, uFar, uExposure, uFade, uBloomK, uRaysK, uGrainK, uDpr, uLookStyle;
uniform vec2 uOut, uIn;
uniform vec3 uSunUv, uSplitSh, uSplitHi;
uniform vec4 uMoonUv;
uniform float uTemp, uTintG, uContrast, uSat, uPunch, uSplitAmt, uVig;
vec2 TX;   // one internal texel
/** the shared grade: white balance → AgX → contrast → saturation → split tone (display-referred) */
vec3 display(vec3 c) {
  c = slWhiteBalance(max(c, 0.0), uTemp, uTintG);
  c = slAgX(c, uPunch);
  c = clamp(slContrastS(c, uContrast), 0.0, 1.0);
  c = slSaturation(c, uSat);
  return clamp(slSplitTone(c, uSplitSh, uSplitHi, uSplitAmt, 0.0), 0.0, 1.0);
}
float vignette(vec2 uv) { return slVignette(uv, uOut.x / uOut.y, uVig); }
/** CSS-px position of this fragment (stable under render-scale changes) */
vec2 cssPx() { return gl_FragCoord.xy / uDpr; }
/** exposed scene-referred radiance at uv (bloom + rays included) */
vec3 sceneAt(vec2 uv) {
  return (texture(tHDR, uv).rgb + texture(tBloom, uv).rgb * uBloomK + texture(tRays, uv).rgb * uRaysK) * uExposure;
}
// boot: geometry still sunk in the veil is not yet 'there' for a look; while twSky is set every depth
// read answers sky, so main() can shade the veiled share as the look's own air (no wash, no lines)
bool twSky = false;
float lookMark = 0.0; // map data a look wants printed over any shader's drawing (Survey contours) → alpha
float rawDepth(vec2 uv) { return twSky ? 1.0 : texture(tDepth, uv).r; }
float linDepth(vec2 uv) { return slLinearizeDepth(rawDepth(uv), uNear, uFar); }
vec3 worldAt(vec2 uv) { return slWorldPos(uv, rawDepth(uv), uProjInv, uCamWorld); }
bool isSky(vec2 uv) { return rawDepth(uv) >= 0.999999; }
/** how much of this pixel the boot veil still holds (the Composite pass's own falloff) */
float veilAt(vec2 uv) {
  if (uRise >= 1.0) return 0.0;
  float d = texture(tDepth, uv).r;
  if (d >= 0.999999) return 0.0;
  vec3 p = slWorldPos(uv, d, uProjInv, uCamWorld);
  float T = twRiseLine();
  return 1.0 - smoothstep(T, T + 260.0 + length(p - uCamPos) * 0.04, twVeilKey(p));
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
/** log-depth discontinuity in a 3×3 ring, scaled by 'w' texels */
float depthEdge(vec2 uv, float w, float sens) {
  float c = log2(max(linDepth(uv), 0.3));
  float g = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    if (i == 0 && j == 0) continue;
    float s = log2(max(linDepth(uv + vec2(float(i), float(j)) * TX * w), 0.3));
    g = max(g, s - c);
  }
  return smoothstep(sens, sens * 2.5, g);
}
/** luminance edge (Sobel) in the exposed scene */
float lumaEdge(vec2 uv, float w) {
  vec2 d = TX * w;
  float tl = luma(sceneAt(uv + vec2(-d.x, d.y))), t = luma(sceneAt(uv + vec2(0.0, d.y))), tr = luma(sceneAt(uv + d));
  float l = luma(sceneAt(uv - vec2(d.x, 0.0))), r = luma(sceneAt(uv + vec2(d.x, 0.0)));
  float bl = luma(sceneAt(uv - d)), b = luma(sceneAt(uv - vec2(0.0, d.y))), br = luma(sceneAt(uv + vec2(d.x, -d.y)));
  float gx = -tl - 2.0 * l - bl + tr + 2.0 * r + br;
  float gy = -tl - 2.0 * t - tr + bl + 2.0 * b + br;
  return length(vec2(gx, gy)) / (0.25 + luma(sceneAt(uv)));
}
`

const FINAL_MAIN = /* glsl */ `
// a look owns the world, a shader owns the drawing: under a shader style the look hands over its
// graded world (lookWorld, or the plain grade) and its own drawing only as far as uLookStyle asks
vec3 lookFrame(vec2 uv) {
  if (uLookStyle >= 1.0) return lookShade(uv);
#ifdef LOOK_WORLD
  vec3 w = lookWorld(uv);
#else
  vec3 w = display(sceneAt(uv)) * vignette(uv);
#endif
  return uLookStyle <= 0.0 ? w : mix(w, lookShade(uv), uLookStyle);
}
void main() {
  TX = 1.0 / uIn;
  vec3 c = lookFrame(vUv);
  float veil = veilAt(vUv);
  if (veil > 0.002) { twSky = true; c = mix(c, lookFrame(vUv), veil); twSky = false; }
  c = slGrain(c, gl_FragCoord.xy, uFrame, 0.018 * uGrainK * LOOK_GRAIN);
  vec3 o = slLinearToSRGB(clamp(c, 0.0, 1.0)) + (slIGNFrame(gl_FragCoord.xy, uFrame) + slIGNFrame(gl_FragCoord.yx + 61.0, uFrame + 32.0) - 1.0) / 255.0; // triangular IGN: low-discrepancy, so no hash clumping in sky and haze gradients
  if (uFade < 1.0) o = mix(texture(tPrev, vUv).rgb, o, uFade);
  gl_FragColor = vec4(o, uLookStyle >= 1.0 ? 1.0 : 1.0 - clamp(lookMark, 0.0, 1.0));
}
`

export function buildFinalPass(look: Look): FullscreenPass {
  const g = look.grade
  // each look owns its grade, so a dissolve shows both looks as themselves
  const own: Record<string, THREE.IUniform> = {
    uTemp: { value: g.temp }, uTintG: { value: g.tint }, uContrast: { value: g.contrast },
    uSat: { value: g.sat }, uPunch: { value: g.punch }, uSplitAmt: { value: g.split }, uVig: { value: g.vignette },
    uSplitSh: { value: new THREE.Color(...g.splitSh) }, uSplitHi: { value: new THREE.Color(...g.splitHi) },
  }
  for (const p of look.params) own[p.uniform] = { value: p.value }
  return new FullscreenPass({
    name: `tw-look-${look.id}`,
    chunks: [twUniforms, slDepth, slTonemap, slGrade, slLens, slDither, slHash, slValue, ...look.chunks],
    header: look.params.map((p) => `uniform float ${p.uniform};`).join('\n'),
    fragment: FINAL_HEAD + look.glsl + FINAL_MAIN,
    defines: Object.assign({ LOOK_GRAIN: look.grain.toFixed(3) } as Record<string, string | number>, look.glsl.includes('lookWorld(') ? { LOOK_WORLD: 1 } : {}),
    uniforms: Object.assign({}, G, PU, own),
  })
}

export class Post {
  private down: THREE.WebGLRenderTarget[] = []
  private up: THREE.WebGLRenderTarget[] = []
  readonly rayMask: THREE.WebGLRenderTarget
  readonly rays: THREE.WebGLRenderTarget
  private readonly downPass: FullscreenPass
  private readonly upPass: FullscreenPass
  private readonly maskPass: FullscreenPass
  private readonly raysPass: FullscreenPass
  private readonly blackTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1)
  levels = 6
  bloomOn = true
  raysOn = true
  bloomThreshold = 1.4

  constructor() {
    this.blackTex.needsUpdate = true
    this.rayMask = rt(2, 2)
    this.rays = rt(2, 2)
    this.downPass = new FullscreenPass({
      name: 'tw-bloom-down', chunks: [slBloom],
      fragment: /* glsl */ `uniform sampler2D tSrc; uniform vec2 uTx; uniform float uKaris, uThr, uExp;
        void main() {
          vec3 c = slBloomDown13(tSrc, vUv, uTx, uKaris > 0.5);
          if (uKaris > 0.5) c = slBloomPrefilter(min(c * uExp, vec3(4e3)), uThr, uThr * 0.5) / uExp;
          gl_FragColor = vec4(c, 1.0);
        }`,
      uniforms: { tSrc: { value: null }, uTx: { value: new THREE.Vector2() }, uKaris: { value: 0 }, uThr: { value: 1 }, uExp: { value: 1 } },
    })
    this.upPass = new FullscreenPass({
      name: 'tw-bloom-up', chunks: [slBloom],
      fragment: /* glsl */ `uniform sampler2D tSrc, tBase; uniform vec2 uTx; uniform float uR;
        void main() { gl_FragColor = vec4(texture(tBase, vUv).rgb + slBloomUpTent(tSrc, vUv, uTx, uR), 1.0); }`,
      uniforms: { tSrc: { value: null }, tBase: { value: null }, uTx: { value: new THREE.Vector2() }, uR: { value: 1 } },
    })
    this.maskPass = new FullscreenPass({
      name: 'tw-ray-mask', chunks: [twUniforms, slDepth],
      fragment: /* glsl */ `uniform sampler2D tDepth, tHDR; uniform mat4 uProjInv, uCamWorld; uniform float uExp;
        void main() {
          float d = texture(tDepth, vUv).r;
          if (d < 0.999999) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }
          vec3 rd = slViewRay(vUv, uProjInv, uCamWorld);
          float cs = max(dot(rd, uSunDir), 0.0);
          // what the sky lets through toward the sun (clouds already in the HDR frame)
          vec3 c = min(texture(tHDR, vUv).rgb * uExp, vec3(6.0));
          gl_FragColor = vec4(c * (pow(cs, 24.0) * 1.2 + pow(cs, 4.0) * 0.12), 1.0);
        }`,
      uniforms: Object.assign({}, G, { tDepth: { value: null }, tHDR: { value: null }, uProjInv: PU.uProjInv, uCamWorld: PU.uCamWorld, uExp: { value: 1 } }),
    })
    this.raysPass = new FullscreenPass({
      name: 'tw-rays', chunks: [slLens, slDither],
      fragment: /* glsl */ `uniform sampler2D tMask; uniform vec2 uSun; uniform float uK, uFrameN;
        void main() {
          float j = slIGNFrame(gl_FragCoord.xy, uFrameN);
          vec3 r = slGodRays(tMask, vUv, uSun, 48, 0.92, 0.965, j);
          gl_FragColor = vec4(r * uK, 1.0);
        }`,
      uniforms: { tMask: { value: null }, uSun: { value: new THREE.Vector2() }, uK: { value: 0 }, uFrameN: { value: 0 } },
    })
  }

  resize(w: number, h: number, levels: number): void {
    this.levels = levels
    this.down.forEach((t) => t.dispose()); this.up.forEach((t) => t.dispose())
    this.down = []; this.up = []
    let cw = w, ch = h
    for (let i = 0; i < levels; i++) {
      cw = Math.max(1, cw >> 1); ch = Math.max(1, ch >> 1)
      this.down.push(rt(cw, ch))
      this.up.push(rt(cw, ch))
    }
    this.rayMask.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2))
    this.rays.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2))
  }

  /** returns the bloom texture (half res) */
  bloom(renderer: THREE.WebGLRenderer, src: THREE.Texture, srcW: number, srcH: number, exposure: number): THREE.Texture {
    if (!this.bloomOn || !this.down.length) return this.blackTex
    const d = this.downPass.uniforms
    let tex: THREE.Texture = src
    let tw = srcW, th = srcH
    for (let i = 0; i < this.down.length; i++) {
      d.tSrc.value = tex
      d.uTx.value.set(1 / tw, 1 / th)
      d.uKaris.value = i === 0 ? 1 : 0
      d.uThr.value = this.bloomThreshold
      d.uExp.value = exposure
      this.downPass.render(renderer, this.down[i])
      tex = this.down[i].texture
      tw = this.down[i].width; th = this.down[i].height
    }
    const u = this.upPass.uniforms
    let acc: THREE.Texture = this.down[this.down.length - 1].texture
    for (let i = this.down.length - 2; i >= 0; i--) {
      u.tSrc.value = acc
      u.tBase.value = this.down[i].texture
      u.uTx.value.set(1 / this.down[i + 1].width, 1 / this.down[i + 1].height)
      u.uR.value = 1
      this.upPass.render(renderer, this.up[i])
      acc = this.up[i].texture
    }
    return acc
  }

  /** crepuscular rays; returns a black texture when the sun is off-screen or down */
  godRays(renderer: THREE.WebGLRenderer, hdr: THREE.Texture, depth: THREE.Texture, camera: THREE.PerspectiveCamera, sunDir: THREE.Vector3, exposure: number, k: number, frame: number): THREE.Texture {
    if (!this.raysOn || k <= 0 || sunDir.y < -0.03) return this.blackTex
    const p = new THREE.Vector3().copy(camera.position).addScaledVector(sunDir, 1000).project(camera)
    const fwd = camera.getWorldDirection(new THREE.Vector3())
    const facing = fwd.dot(sunDir)
    if (facing < 0.05) return this.blackTex
    // rays fade as the sun leaves the frame, and with the sun's height
    const off = Math.max(Math.abs(p.x), Math.abs(p.y))
    const vis = THREE.MathUtils.smoothstep(1.9, 1.0, off) * THREE.MathUtils.smoothstep(0.75, 0.05, sunDir.y)
    if (vis <= 0) return this.blackTex
    const m = this.maskPass.uniforms
    m.tDepth.value = depth; m.tHDR.value = hdr; m.uExp.value = exposure
    this.maskPass.render(renderer, this.rayMask)
    const r = this.raysPass.uniforms
    r.tMask.value = this.rayMask.texture
    r.uSun.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5)
    r.uK.value = k * vis / exposure
    r.uFrameN.value = frame
    this.raysPass.render(renderer, this.rays)
    return this.rays.texture
  }

  dispose(): void {
    this.down.forEach((t) => t.dispose()); this.up.forEach((t) => t.dispose())
    this.rayMask.dispose(); this.rays.dispose()
    this.downPass.dispose(); this.upPass.dispose(); this.maskPass.dispose(); this.raysPass.dispose()
    this.blackTex.dispose()
  }
}
