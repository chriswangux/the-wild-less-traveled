/**
 * Depth of field — a thin-lens blur in the HDR chain, after the composite (sky, air, lake) and the
 * campfire, before bloom and the grade, so an out-of-focus highlight blooms as a disc the way a lens
 * renders it. Ported from Axe & Kiln's DofPass (Look Dev by Opus 5.5 / from-scratch / scene/dof-pass.ts)
 * — re-implemented here on the vendored FullscreenPass, not imported:
 *
 *   1. coc     half res   colour + signed circle of confusion (− in front of focus, + behind)
 *   2. tiles   1/8 res    the largest blur in each tile (how far a gather must reach)
 *   3. gather  half res   scatter-as-gather over a golden spiral: a sample spreads onto this pixel when
 *                         its own disc reaches it, and nothing behind the pixel may blur over it
 *   4. combine in res     the sharp picture where it is in focus, the gather where it is not
 *
 * The blur is physical: the lens's focal length (from the fov actually drawn, on a 20.25 mm-high
 * sensor — full frame at 16:9), the f-stop and the focus distance. A valley is a long way off, so a
 * 35 mm camera focused past ~60 m is near its hyperfocal distance and everything stays sharp — as it
 * would on a real hillside. The format setting is the landscape photographer's answer: a larger sheet
 * of film at the same framing multiplies the blur by its size (medium ×1.9, large 4×5 ×3.5).
 *
 * The lake is not in the depth buffer (the composite draws it), so the CoC takes the nearer of the depth
 * sample and the ray's meeting with the water plane. Off on the Low tier; fewer taps once the governor
 * has scaled the picture down.
 */
import * as THREE from 'three'
import { FullscreenPass } from '../vendor/shader-library/three/fullscreen'
import { SENSOR_H } from './CameraRig'

export type DofFocus = 'auto' | 'point' | 'manual'
export const DOF_FOCUS: DofFocus[] = ['auto', 'point', 'manual']
export const FSTOPS = [1.4, 2, 2.8, 4, 5.6, 8, 11, 16] as const
/** film formats, as a multiple of a 35 mm frame at the same framing (the blur scales with it) */
export const FORMATS = { '35': 1, medium: 1.9, large: 3.5 } as const
export type DofFormat = keyof typeof FORMATS
export const FORMAT_LABEL: Record<DofFormat, string> = { '35': '35 mm', medium: 'Medium', large: 'Large 4×5' }

export interface DofSettings {
  on: boolean
  fstop: number
  focus: DofFocus
  /** the manual (or last picked) focus distance, metres */
  distance: number
  format: DofFormat
  peaking: boolean
}
const KEY = 'twlt-camera-dof'
const DEFAULTS: DofSettings = { on: false, fstop: 2, focus: 'auto', distance: 120, format: 'large', peaking: false }

function initial(params = new URLSearchParams(location.search)): DofSettings {
  let s: DofSettings = { ...DEFAULTS }
  try { const j = JSON.parse(localStorage.getItem(KEY) ?? 'null'); if (j && typeof j === 'object') s = { ...s, ...j } } catch { /* private mode */ }
  if (params.has('dof')) s.on = params.get('dof') !== '0'
  const f = parseFloat(params.get('fstop') ?? '')
  if (Number.isFinite(f)) s.fstop = f
  const fo = params.get('focus')
  if (fo !== null) {
    const m = parseFloat(fo)
    if (Number.isFinite(m)) { s.focus = 'manual'; s.distance = m } else if (DOF_FOCUS.includes(fo as DofFocus)) s.focus = fo as DofFocus
  }
  const fm = params.get('format')
  if (fm && fm in FORMATS) s.format = fm as DofFormat
  s.fstop = Math.min(22, Math.max(1, s.fstop))
  s.distance = Math.min(5000, Math.max(0.5, s.distance))
  if (!(s.format in FORMATS)) s.format = DEFAULTS.format
  if (!DOF_FOCUS.includes(s.focus)) s.focus = 'auto'
  return s
}

const COC = /* glsl */ `
uniform sampler2D tDepth;
uniform mat4 uProjInv, uCamWorld;
uniform vec3 uCamPos;
uniform float uFocus, uCocScale, uMaxR;
float viewDepth(vec2 uv) {
  float d = texture(tDepth, uv).x;
  vec4 p = uProjInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  vec3 v = p.xyz / p.w;
  float z = -v.z;
  // the lake is drawn by the composite, not into depth: meet the ray with the water plane
  vec3 rd = normalize((uCamWorld * vec4(normalize(v), 0.0)).xyz);
  if (uCamPos.y > 0.0 && rd.y < -1e-4) {
    float t = -uCamPos.y / rd.y;
    z = min(z, t * (-normalize(v).z));
  }
  return z;
}
float cocAt(vec2 uv) {
  float z = max(viewDepth(uv), 1e-3);
  return clamp(uCocScale * (z - uFocus) / z, -uMaxR, uMaxR);
}
`

const MAX_TAPS = 56

export class Dof {
  settings: DofSettings = initial()
  /** the focus distance as drawn (racks toward the target), metres */
  shownFocus = 0
  /** the last picked world point (focus 'point') */
  readonly point = new THREE.Vector3()
  hasPoint = false
  private readonly coc: FullscreenPass
  private readonly tiles: FullscreenPass
  private readonly gather: FullscreenPass
  private readonly combine: FullscreenPass
  private readonly half = this.rt(THREE.LinearFilter)
  private readonly tile = this.rt(THREE.NearestFilter)
  private readonly blur = this.rt(THREE.LinearFilter)
  readonly out = this.rt(THREE.LinearFilter)
  private readonly projInv = new THREE.Matrix4()
  private readonly camWorld = new THREE.Matrix4()
  private readonly camPos = new THREE.Vector3()
  private w = 2
  private h = 2
  /** what the last frame used, for the API and the panel */
  last = { active: false, reason: 'off', mm: 0, fstop: 0, focus: 0, scale: 0, maxR: 0, infinityPx: 0, hyperfocal: 0, taps: 0 }
  onChange: (() => void) | null = null

  constructor() {
    const shared = {
      tDepth: { value: null as THREE.Texture | null },
      uProjInv: { value: this.projInv }, uCamWorld: { value: this.camWorld }, uCamPos: { value: this.camPos },
      uFocus: { value: 100 }, uCocScale: { value: 0 }, uMaxR: { value: 12 },
    }
    this.coc = new FullscreenPass({
      name: 'twlt-dof-coc',
      uniforms: { ...shared, tSrc: { value: null }, uTexel: { value: new THREE.Vector2() } },
      fragment: /* glsl */ `
        uniform sampler2D tSrc;
        uniform vec2 uTexel;
        ${COC}
        void main() {
          // the four in-res pixels under this half-res one: the nearest CoC wins (edges stay with the
          // thing in front), the colour is their average, and a firefly is clamped before it spreads
          vec2 o = uTexel * 0.5;
          vec2 a = vUv + vec2(-o.x, -o.y), b = vUv + vec2(o.x, -o.y), c = vUv + vec2(-o.x, o.y), d = vUv + vec2(o.x, o.y);
          float coc = min(min(cocAt(a), cocAt(b)), min(cocAt(c), cocAt(d)));
          vec3 col = (texture(tSrc, a).rgb + texture(tSrc, b).rgb + texture(tSrc, c).rgb + texture(tSrc, d).rgb) * 0.25;
          gl_FragColor = vec4(min(col, vec3(24.0)), coc * 0.5);
        }`,
    })
    this.tiles = new FullscreenPass({
      name: 'twlt-dof-tiles',
      uniforms: { tCoc: { value: this.half.texture }, uTexel: { value: new THREE.Vector2() } },
      fragment: /* glsl */ `
        uniform sampler2D tCoc;
        uniform vec2 uTexel;
        void main() {
          float m = 0.0, near = 0.0;
          for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) {
            float c = texture(tCoc, vUv + (vec2(float(x), float(y)) - 1.5) * uTexel).a;
            m = max(m, abs(c));
            near = max(near, -c);
          }
          gl_FragColor = vec4(m, near, 0.0, 1.0);
        }`,
    })
    this.gather = new FullscreenPass({
      name: 'twlt-dof-gather',
      uniforms: {
        tCoc: { value: this.half.texture }, tTiles: { value: this.tile.texture },
        uTexel: { value: new THREE.Vector2() }, uTileTexel: { value: new THREE.Vector2() }, uFrame: { value: 0 }, uTaps: { value: MAX_TAPS },
      },
      fragment: /* glsl */ `
        uniform sampler2D tCoc, tTiles;
        uniform vec2 uTexel, uTileTexel;
        uniform float uFrame;
        uniform int uTaps;
        const float GOLDEN = 2.39996323;
        const float PI = 3.14159265;
        void main() {
          vec4 center = texture(tCoc, vUv);
          float cc = center.a;
          float R = 0.0;
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++)
            R = max(R, texture(tTiles, vUv + vec2(float(x), float(y)) * uTileTexel).r);
          if (R < 0.6) { gl_FragColor = vec4(center.rgb, 0.0); return; }
          // interleaved gradient noise turns the spiral per pixel and per frame: grain, never rings
          float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy + 5.588238 * mod(uFrame, 64.0), vec2(0.06711056, 0.00583715))));
          float spin = ign * 2.0 * PI;
          float cs = abs(cc), n = float(uTaps);
          vec3 acc = center.rgb;
          float tot = 1.0, nearHits = 0.0;
          for (int i = 0; i < ${MAX_TAPS}; i++) {
            if (i >= uTaps) break;
            float fi = float(i);
            float r = sqrt((fi + 0.5) / n) * R;
            float th = fi * GOLDEN + spin;
            vec4 s = texture(tCoc, vUv + vec2(cos(th), sin(th)) * r * uTexel);
            float sz = abs(s.a);
            // a sample behind this pixel may blur only as far as this pixel itself does
            if (s.a > cc) sz = min(sz, cs * 2.0);
            float m = smoothstep(r - 0.5, r + 0.5, sz);
            acc += mix(acc / tot, s.rgb, m);
            tot += 1.0;
            nearHits += m * step(s.a, -0.5) * step(s.a, cc - 0.5);
          }
          gl_FragColor = vec4(acc / tot, clamp(nearHits / n * 3.0, 0.0, 1.0));
        }`,
    })
    this.combine = new FullscreenPass({
      name: 'twlt-dof-combine',
      uniforms: { ...shared, tSrc: { value: null }, tGather: { value: this.blur.texture }, uTexel: { value: new THREE.Vector2() }, uHalfTexel: { value: new THREE.Vector2() }, uPeaking: { value: 0 } },
      fragment: /* glsl */ `
        uniform sampler2D tSrc, tGather;
        uniform vec2 uTexel, uHalfTexel;
        uniform float uPeaking;
        ${COC}
        float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
        void main() {
          vec3 sharp = texture(tSrc, vUv).rgb;
          float cc = cocAt(vUv);
          vec2 h = uHalfTexel * 0.5;
          vec4 g = (texture(tGather, vUv + vec2(-h.x, -h.y)) + texture(tGather, vUv + vec2(h.x, -h.y))
                  + texture(tGather, vUv + vec2(-h.x, h.y)) + texture(tGather, vUv + vec2(h.x, h.y))) * 0.25;
          float w = max(smoothstep(0.5, 2.0, abs(cc)), g.a);
          vec3 c = mix(sharp, g.rgb, w);
          if (uPeaking > 0.5) {
            // focus peaking: crisp edges inside the depth of field, painted as a camera monitor does
            float l = luma(sharp);
            float e = abs(luma(texture(tSrc, vUv + vec2(uTexel.x, 0.0)).rgb) - l) + abs(luma(texture(tSrc, vUv - vec2(uTexel.x, 0.0)).rgb) - l)
                    + abs(luma(texture(tSrc, vUv + vec2(0.0, uTexel.y)).rgb) - l) + abs(luma(texture(tSrc, vUv - vec2(0.0, uTexel.y)).rgb) - l);
            e /= max(l, 0.08);
            float edge = smoothstep(0.35, 0.9, e) * (1.0 - smoothstep(0.5, 1.25, abs(cc)));
            c = mix(c, vec3(2.4, 0.1, 0.06) * max(1.0, l * 2.0), edge);
          }
          gl_FragColor = vec4(c, 1.0);
        }`,
    })
  }

  private rt(filter: THREE.MagnificationTextureFilter): THREE.WebGLRenderTarget {
    return new THREE.WebGLRenderTarget(2, 2, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: filter, magFilter: filter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false })
  }

  set(p: Partial<DofSettings>, persist = true): DofSettings {
    const s = { ...this.settings, ...p }
    if (typeof s.fstop !== 'number' || !Number.isFinite(s.fstop)) throw new Error('fstop must be a number (1.4–16)')
    if (!DOF_FOCUS.includes(s.focus)) throw new Error(`unknown focus "${s.focus}" — valid: ${DOF_FOCUS.join(', ')}`)
    if (!(s.format in FORMATS)) throw new Error(`unknown format "${s.format}" — valid: ${Object.keys(FORMATS).join(', ')}`)
    s.fstop = Math.min(22, Math.max(1, s.fstop))
    s.distance = Math.min(5000, Math.max(0.5, Number(s.distance) || DEFAULTS.distance))
    s.on = !!s.on
    s.peaking = !!s.peaking
    this.settings = s
    if (persist) try { localStorage.setItem(KEY, JSON.stringify(s)) } catch { /* private mode */ }
    this.onChange?.()
    return { ...s }
  }

  /** the next stop up (+1, smaller aperture) or down (−1) */
  stepStop(dir: 1 | -1): number {
    const cur = this.settings.fstop
    const next = dir > 0 ? FSTOPS.find((n) => n > cur + 0.05) ?? FSTOPS[FSTOPS.length - 1] : [...FSTOPS].reverse().find((n) => n < cur - 0.05) ?? FSTOPS[0]
    this.set({ fstop: next })
    return next
  }

  setSize(w: number, h: number): void {
    this.w = w; this.h = h
    const hw = Math.max(1, Math.ceil(w / 2)), hh = Math.max(1, Math.ceil(h / 2))
    const tw = Math.max(1, Math.ceil(hw / 4)), th = Math.max(1, Math.ceil(hh / 4))
    this.half.setSize(hw, hh)
    this.blur.setSize(hw, hh)
    this.tile.setSize(tw, th)
    this.out.setSize(w, h)
    this.coc.uniforms.uTexel.value.set(1 / w, 1 / h)
    this.tiles.uniforms.uTexel.value.set(1 / hw, 1 / hh)
    this.gather.uniforms.uTexel.value.set(1 / hw, 1 / hh)
    this.gather.uniforms.uTileTexel.value.set(1 / tw, 1 / th)
    this.combine.uniforms.uTexel.value.set(1 / w, 1 / h)
    this.combine.uniforms.uHalfTexel.value.set(1 / hw, 1 / hh)
  }

  /**
   * the thin lens: f = focal length, S = focus distance; the blur-disc radius (in-res px) of a point at
   * depth z is scale·(z − S)/z with scale = f² / (N (S − f)) / sensor · height / 2 — times the format
   */
  lens(mm: number, fstop: number, focus: number, height: number): { scale: number; maxR: number; hyperfocal: number } {
    const f = mm / 1000, S = Math.max(focus, f * 1.05)
    const k = FORMATS[this.settings.format]
    const scale = ((f * f) / (fstop * (S - f)) / (SENSOR_H / 1000)) * height * 0.5 * k
    // where a ½-px disc at infinity begins: everything from half this distance on is sharp
    const hyperfocal = ((f * f) / (fstop * (0.5 / (height * 0.5 * k)) * (SENSOR_H / 1000))) + f
    return { scale, maxR: Math.max(2, height * 0.022), hyperfocal }
  }

  /** draw the blur over `src` into this.out; false (nothing drawn) when off or on the Low tier */
  render(r: THREE.WebGLRenderer, src: THREE.Texture, depth: THREE.Texture, camera: THREE.PerspectiveCamera, o: { focus: number; dt: number; frame: number; tier: string; scale: number }): boolean {
    const s = this.settings
    if (!s.on || o.tier === 'low') {
      this.last = { ...this.last, active: false, reason: !s.on ? 'off' : 'Low tier' }
      this.shownFocus = o.focus
      return false
    }
    // rack focus: an eased pull, never a snap (a quarter-second follow, in log distance)
    if (!(this.shownFocus > 0)) this.shownFocus = o.focus
    const k = 1 - Math.exp(-o.dt / 0.18)
    this.shownFocus = Math.exp(Math.log(this.shownFocus) + (Math.log(Math.max(0.3, o.focus)) - Math.log(this.shownFocus)) * k)
    const mm = (SENSOR_H / 2) / Math.tan((camera.fov * Math.PI) / 360)
    const L = this.lens(mm, s.fstop, this.shownFocus, this.h)
    const taps = o.tier === 'medium' || o.scale < 0.85 ? 36 : MAX_TAPS
    this.projInv.copy(camera.projectionMatrixInverse)
    this.camWorld.copy(camera.matrixWorld)
    this.camPos.copy(camera.position)
    for (const p of [this.coc, this.combine]) {
      p.uniforms.tDepth.value = depth
      p.uniforms.tSrc.value = src
      p.uniforms.uFocus.value = Math.max(this.shownFocus, (mm / 1000) * 1.05)
      p.uniforms.uCocScale.value = L.scale
      p.uniforms.uMaxR.value = L.maxR
    }
    this.gather.uniforms.uFrame.value = o.frame
    this.gather.uniforms.uTaps.value = taps
    this.combine.uniforms.uPeaking.value = s.peaking ? 1 : 0
    this.coc.render(r, this.half)
    this.tiles.render(r, this.tile)
    this.gather.render(r, this.blur)
    this.combine.render(r, this.out)
    this.last = {
      active: true, reason: 'on', mm: Math.round(mm * 10) / 10, fstop: s.fstop, focus: Math.round(this.shownFocus * 10) / 10,
      scale: Math.round(L.scale * 1000) / 1000, maxR: Math.round(L.maxR * 10) / 10, infinityPx: Math.round(Math.min(L.scale, L.maxR) * 100) / 100,
      hyperfocal: Math.round(L.hyperfocal), taps,
    }
    return true
  }

  dispose(): void {
    for (const t of [this.half, this.tile, this.blur, this.out]) t.dispose()
    for (const p of [this.coc, this.tiles, this.gather, this.combine]) p.material.dispose()
  }
}
