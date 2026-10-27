/**
 * The looks. Each is one recipe over the same world: how the world shades itself (toon bands,
 * albedo flattening, detail), how much air there is, how bloom and rays are mixed, the grade, and
 * a compact `lookShade(uv)` that turns the scene-referred frame into the final picture.
 *
 * Helpers available to `glsl` (see render/Post.ts): sceneAt(uv) · display(c) · vignette(uv) ·
 * linDepth/rawDepth/worldAt/isSky(uv) · depthEdge(uv, w, sens) · lumaEdge(uv, w) · luma(c) ·
 * cssPx() · TX (one internal texel) · uSunUv · uDpr · uFrame · uTime, plus every library chunk
 * the look lists. Keep each one small: ANGLE/Metal miscompiles oversized programs into grey.
 */
import type { IUniform } from 'three'
import type { ShaderChunk } from '../vendor/shader-library/core'
import { slEdges } from '../vendor/shader-library/stylize/edges'
import { slPaint } from '../vendor/shader-library/stylize/paint'
import { slHand } from '../vendor/shader-library/stylize/hand'
import { slScreen } from '../vendor/shader-library/stylize/screen'
import { slHeightfield } from '../vendor/shader-library/terrain/heightfield'
import { twField } from '../render/globals'
import { CU } from '../render/Composite'
import { CANOE_U } from '../world/Canoe'
import type { WaterParams } from '../render/water/params'

export interface LookParam {
  key: string
  label: string
  uniform: string
  value: number
  min: number
  max: number
  step: number
}

export interface Look {
  id: string
  name: string
  /** one line for the picker and the review page */
  blurb: string
  /** the chrome accent while this look is active */
  accent: string
  cost: 'light' | 'medium' | 'heavy'
  chunks: ShaderChunk[]
  glsl: string
  grain: number
  world: { toon: number; toonBands: number; flatten: number; detail: number; cloudCover: number; mie: number }
  air: { ap: number; fog: number; stars: number; sunDisc: number; skyTint: [number, number, number]; fogTint: [number, number, number]; waterTint: [number, number, number] }
  post: { bloom: number; rays: number; threshold: number; exposure: number }
  grade: { temp: number; tint: number; contrast: number; sat: number; punch: number; splitSh: [number, number, number]; splitHi: [number, number, number]; split: number; vignette: number }
  params: LookParam[]
  /** 'paper': the look stays on its paper at night, so shader styles keep the light stock */
  stock?: 'paper'
  /** drawn from depth, so its own picture (no shader style) renders at internal resolution and is FXAA-resolved before the upscale */
  aa?: boolean
  /** extra uniforms the look's GLSL reads (shared objects, e.g. the lake mirror) */
  uniforms?: Record<string, IUniform>
  /** the lake under this look (render/water/params.ts), cross-faded with the look; the user's own
   *  ⌘⇧D / __twlt.water settings still win. e.g. a glassy graphic mirror: { calm: 1, height: 0.15, blur: 0.3 } */
  water?: Partial<WaterParams>
}

const NEUTRAL: [number, number, number] = [0.5, 0.5, 0.5]
const ONE: [number, number, number] = [1, 1, 1]

const naturalist: Look = {
  id: 'naturalist',
  name: 'Naturalist',
  blurb: 'Physically lit: a real sky, aerial perspective, a mirror lake and filmic AgX.',
  accent: '#C8A064',
  cost: 'medium',
  chunks: [],
  grain: 1,
  world: { toon: 0, toonBands: 3, flatten: 0, detail: 1, cloudCover: 0.42, mie: 1.4 },
  air: { ap: 2.0, fog: 0.6, stars: 1, sunDisc: 1, skyTint: ONE, fogTint: ONE, waterTint: ONE },
  post: { bloom: 0.055, rays: 0.55, threshold: 1.3, exposure: 1 },
  grade: { temp: 0.05, tint: 0.02, contrast: 0.18, sat: 1.06, punch: 0.25, splitSh: [0.46, 0.5, 0.56], splitHi: [0.56, 0.5, 0.44], split: 0.16, vignette: 0.22 },
  params: [],
  glsl: /* glsl */ `
vec3 lookShade(vec2 uv) { return display(sceneAt(uv)) * vignette(uv); }
`,
}

const firewatch: Look = {
  id: 'firewatch',
  name: 'Lookout',
  blurb: 'Poster flats: banded light, painted-out detail, ridges stepping back into colour.',
  accent: '#E8743B',
  cost: 'medium',
  chunks: [slEdges, slPaint],
  grain: 0.4,
  world: { toon: 1, toonBands: 4, flatten: 0.7, detail: 0.25, cloudCover: 0.3, mie: 2.4 },
  air: { ap: 3.0, fog: 0.8, stars: 0.6, sunDisc: 0.7, skyTint: [1.05, 0.95, 0.9], fogTint: [1.15, 0.85, 0.75], waterTint: ONE },
  post: { bloom: 0.08, rays: 0.4, threshold: 1.1, exposure: 1.05 },
  grade: { temp: 0.35, tint: 0.12, contrast: 0.35, sat: 1.25, punch: 0.1, splitSh: [0.42, 0.42, 0.6], splitHi: [0.62, 0.5, 0.4], split: 0.42, vignette: 0.12 },
  params: [
    { key: 'levels', label: 'Colour steps', uniform: 'uFwLevels', value: 7, min: 3, max: 14, step: 1 },
    { key: 'paint', label: 'Paint-out', uniform: 'uFwPaint', value: 1, min: 0, max: 1, step: 0.05 },
    { key: 'palette', label: 'Print palette', uniform: 'uFwPalette', value: 1, min: 0, max: 1, step: 0.05 },
  ],
  glsl: /* glsl */ `
vec3 lookShade(vec2 uv) {
  vec3 raw = (slKuwahara(tHDR, uv, TX * 1.5, 2) + texture(tBloom, uv).rgb * uBloomK + texture(tRays, uv).rgb * uRaysK) * uExposure;
  vec3 c = display(mix(sceneAt(uv), raw, uFwPaint));
  // step the value, keep the hue: per-channel posterize breaks soft gradients into stray greens and pinks
  float l = luma(c);
  float lq = (floor(l * uFwLevels) + smoothstep(0.42, 0.58, fract(l * uFwLevels))) / uFwLevels;
  vec3 q = c * (lq / max(l, 1e-3));
  // and lean every band toward a screen-print palette: plum shadow, rust, ember, cream
  vec3 pal = slPalette4(lq, vec3(0.20, 0.12, 0.22), vec3(0.52, 0.22, 0.20), vec3(0.93, 0.48, 0.24), vec3(0.99, 0.86, 0.62));
  q = mix(q, pal * (0.55 + 0.45 * smoothstep(0.0, 0.3, l)), uFwPalette * 0.55);
  c = mix(c, q, 0.85);
  return c * vignette(uv);
}
// under a shader style: the grade and the palette lean, no paint-out and no steps
vec3 lookWorld(vec2 uv) {
  vec3 c = display(sceneAt(uv));
  float l = luma(c);
  vec3 pal = slPalette4(l, vec3(0.20, 0.12, 0.22), vec3(0.52, 0.22, 0.20), vec3(0.93, 0.48, 0.24), vec3(0.99, 0.86, 0.62));
  return mix(c, pal * (0.55 + 0.45 * smoothstep(0.0, 0.3, l)), uFwPalette * 0.4) * vignette(uv);
}
`,
}

const pyrograph: Look = {
  id: 'pyrograph',
  stock: 'paper',
  name: 'Pyrograph',
  blurb: 'Burned into birch: shade becomes scorch, edges are the hot tip, the grain runs through.',
  accent: '#B7773E',
  cost: 'light',
  chunks: [],
  grain: 0,
  world: { toon: 0.35, toonBands: 5, flatten: 0.4, detail: 0.7, cloudCover: 0.4, mie: 1.6 },
  air: { ap: 2.8, fog: 0.84, stars: 0, sunDisc: 0.3, skyTint: ONE, fogTint: ONE, waterTint: ONE },
  post: { bloom: 0.02, rays: 0, threshold: 2, exposure: 1 },
  grade: { temp: 0, tint: 0, contrast: 0.3, sat: 0, punch: 0.2, splitSh: NEUTRAL, splitHi: NEUTRAL, split: 0, vignette: 0.35 },
  params: [
    { key: 'burn', label: 'Burn depth', uniform: 'uPyBurn', value: 1.25, min: 0.5, max: 2.5, step: 0.05 },
    { key: 'grain', label: 'Wood grain', uniform: 'uPyGrain', value: 1, min: 0, max: 2, step: 0.05 },
  ],
  glsl: /* glsl */ `
vec3 lookShade(vec2 uv) {
  vec2 p = cssPx();
  // birch: pale, with long rays of grain bent by slow knots
  float warp = slValueNoise2(p * vec2(0.004, 0.012)) * 28.0;
  float ring = 0.5 + 0.5 * sin((p.y + warp + slValueNoise2(p * vec2(0.02, 0.2)) * 3.0) * 0.21);
  float fib = slValueNoise2(p * vec2(0.03, 0.9));
  vec3 wood = vec3(0.86, 0.74, 0.56) * (1.0 - uPyGrain * (0.07 * ring + 0.06 * fib));
  // lift the shadows first: a burn has few tones, and the dark half of a valley must still read
  float l = pow(luma(display(sceneAt(uv))), 0.55);
  float burn = pow(clamp((0.92 - l) / 0.8, 0.0, 1.0), 1.0 / uPyBurn);
  if (isSky(uv)) burn *= 0.35;
  // the tip lingers on edges and lays dots in mid tones
  float e = max(depthEdge(uv, 1.2, 0.06), clamp(lumaEdge(uv, 1.0) * 0.5 - 0.15, 0.0, 1.0));
  float dots = step(slHash12(floor(p * 0.34)), smoothstep(0.25, 0.55, burn) * (1.0 - smoothstep(0.75, 0.92, burn)) * 0.3);
  burn = clamp(max(burn * 0.85 + dots * 0.12, e * 0.95), 0.0, 1.0);
  vec3 scorch = mix(vec3(0.74, 0.52, 0.30), vec3(0.16, 0.075, 0.035), smoothstep(0.38, 0.95, burn));
  vec3 c = mix(wood, scorch, smoothstep(0.1, 0.45, burn));
  return c * vignette(uv);
}
// under a shader style: the burn's tones on plain birch — no tip, no dots, no grain
vec3 lookWorld(vec2 uv) {
  float l = pow(luma(display(sceneAt(uv))), 0.55);
  float burn = pow(clamp((0.92 - l) / 0.8, 0.0, 1.0), 1.0 / uPyBurn);
  if (isSky(uv)) burn *= 0.35;
  vec3 scorch = mix(vec3(0.74, 0.52, 0.30), vec3(0.16, 0.075, 0.035), smoothstep(0.38, 0.95, burn));
  return mix(vec3(0.86, 0.74, 0.56), scorch, smoothstep(0.05, 0.6, burn)) * vignette(uv);
}
`,
}

const sumi: Look = {
  id: 'sumi',
  stock: 'paper',
  name: 'Sumi',
  blurb: 'Ink and wash on rice paper: ridges in diluted ink, the near world in a wet black line.',
  accent: '#C23B22',
  cost: 'medium',
  chunks: [slPaint, slHand],
  grain: 0,
  world: { toon: 0.6, toonBands: 3, flatten: 0.9, detail: 0.3, cloudCover: 0.25, mie: 2.8 },
  air: { ap: 3.0, fog: 1.0, stars: 0, sunDisc: 0, skyTint: ONE, fogTint: ONE, waterTint: ONE },
  post: { bloom: 0, rays: 0, threshold: 4, exposure: 1 },
  grade: { temp: 0, tint: 0, contrast: 0.25, sat: 0, punch: 0.15, splitSh: NEUTRAL, splitHi: NEUTRAL, split: 0, vignette: 0.15 },
  params: [
    { key: 'ink', label: 'Ink weight', uniform: 'uSuInk', value: 1, min: 0, max: 2, step: 0.05 },
    { key: 'wash', label: 'Wash steps', uniform: 'uSuWash', value: 4, min: 2, max: 8, step: 1 },
    { key: 'seal', label: 'Red sun', uniform: 'uSuSeal', value: 1, min: 0, max: 1, step: 1 },
  ],
  glsl: /* glsl */ `
vec3 lookShade(vec2 uv) {
  vec2 p = cssPx();
  vec3 paper = slPaper(p, vec3(0.94, 0.91, 0.84), 0.12);
  float tooth = slPaperTooth(p);
  float l = luma(display(sceneAt(uv)));
  float d0 = linDepth(uv);
  // the eye reads ink against paper: stretch the hazed scene so the light half is bare paper
  float tone = smoothstep(0.3, 0.92, 1.0 - l);
  tone *= mix(1.0, 0.5, smoothstep(400.0, 3200.0, d0));
  if (isSky(uv)) tone *= 0.25;
  // wash: a few dilutions with soft, bleeding risers and granulation pooled in the paper
  float w = slToonRamp(tone, uSuWash, 0.18) * slGranulation(p * 0.18, 0.08);
  w *= 0.96 + 0.08 * tooth;
  vec3 c = mix(paper, vec3(0.10, 0.10, 0.11), clamp(w, 0.0, 1.0) * 0.86);
  // line: depth silhouettes, heavier near, broken where the brush runs dry
  float d = linDepth(uv);
  float near = 1.0 - smoothstep(60.0, 1600.0, d);
  float edge = depthEdge(uv, mix(1.0, 2.2, near), 0.05);
  float dry = smoothstep(0.25, 0.55, slValueNoise2(p * 0.07) * 0.6 + tooth * 0.4);
  c = mix(c, vec3(0.05, 0.05, 0.06), edge * dry * uSuInk * mix(0.45, 1.0, near));
  // the moon left as bare paper inside a pale wash, ringed by one dry stroke
  if (uMoonUv.z > 0.01 && isSky(uv)) {
    vec2 mq = (uv - uMoonUv.xy) * vec2(uOut.x / uOut.y, 1.0);
    float mr = length(mq) / max(uMoonUv.w, 1e-4);
    float wash = smoothstep(0.98, 1.06, mr) * exp(-max(mr - 1.0, 0.0) * 1.4) * slGranulation(p * 0.18, 0.08);
    c = mix(c, vec3(0.10, 0.10, 0.11), wash * 0.3 * uMoonUv.z);
    c = mix(c, paper, (1.0 - smoothstep(0.95, 1.0, mr)) * uMoonUv.z);
    float stroke = 1.0 - smoothstep(0.0, 1.6 / (uOut.y * max(uMoonUv.w, 1e-4)), abs(mr - 1.0));
    c = mix(c, vec3(0.05, 0.05, 0.06), stroke * dry * 0.75 * uMoonUv.z);
  }
  // the sun as a vermilion seal
  if (uSuSeal > 0.5 && uSunUv.z > 0.5) {
    vec2 q = (uv - uSunUv.xy) * vec2(uOut.x / uOut.y, 1.0);
    float r = length(q);
    float seal = 1.0 - smoothstep(0.042, 0.046, r);
    c = mix(c, vec3(0.78, 0.16, 0.10) * (0.9 + 0.1 * tooth), seal * 0.9 * (1.0 - edge));
  }
  return c * vignette(uv);
}
`,
}

const benday: Look = {
  id: 'benday',
  name: 'Ben-Day',
  blurb: 'A four-plate comic print: halftone dots, a slipped register and a heavy keyline.',
  accent: '#E5398A',
  cost: 'medium',
  chunks: [slScreen, slPaint],
  grain: 0,
  world: { toon: 1, toonBands: 3, flatten: 0.55, detail: 0.5, cloudCover: 0.35, mie: 1.6 },
  air: { ap: 2.4, fog: 0.72, stars: 1.2, sunDisc: 0.8, skyTint: [0.95, 0.95, 1.1], fogTint: ONE, waterTint: ONE },
  post: { bloom: 0.04, rays: 0.3, threshold: 1.4, exposure: 1.05 },
  grade: { temp: 0.05, tint: 0.1, contrast: 0.3, sat: 1.45, punch: 0.3, splitSh: [0.4, 0.42, 0.62], splitHi: [0.6, 0.52, 0.42], split: 0.3, vignette: 0 },
  params: [
    { key: 'dot', label: 'Dot pitch', uniform: 'uBdPitch', value: 7, min: 3, max: 16, step: 0.5 },
    { key: 'slip', label: 'Misregister', uniform: 'uBdSlip', value: 2.2, min: 0, max: 8, step: 0.1 },
    { key: 'key', label: 'Keyline', uniform: 'uBdKey', value: 1, min: 0, max: 2, step: 0.05 },
  ],
  glsl: /* glsl */ `
vec3 lookShade(vec2 uv) {
  vec2 p = cssPx();
  float seed = floor(uTime * 4.0);
  vec3 c0 = display(sceneAt(uv + slMisregister(0.0, uBdSlip, uOut / uDpr, seed)));
  vec3 c1 = display(sceneAt(uv + slMisregister(1.0, uBdSlip, uOut / uDpr, seed)));
  vec3 c2 = display(sceneAt(uv + slMisregister(2.0, uBdSlip, uOut / uDpr, seed)));
  vec3 c3 = display(sceneAt(uv));
  float C = slHalftone(p, 0.2618, uBdPitch, slCMYK(c0).x);
  float M = slHalftone(p, 1.309, uBdPitch, slCMYK(c1).y);
  float Y = slHalftone(p, 0.0, uBdPitch, slCMYK(c2).z);
  float K = slHalftone(p, 0.7854, uBdPitch, smoothstep(0.35, 1.0, slCMYK(c3).w));
  vec3 paper = vec3(0.97, 0.94, 0.86);
  vec3 ink = paper * (1.0 - C * vec3(1.0, 0.32, 0.05)) * (1.0 - M * vec3(0.05, 0.9, 0.35)) * (1.0 - Y * vec3(0.0, 0.08, 0.92));
  ink *= 1.0 - K * 0.92;
  // flat fills underneath the screen keep it from reading as noise
  ink = mix(ink, slPosterize(c3, 4.0) * paper, 0.35);
  float line = max(depthEdge(uv, 1.6, 0.045), clamp(lumaEdge(uv, 1.2) * 0.35 - 0.25, 0.0, 1.0));
  return mix(ink, vec3(0.06, 0.04, 0.08), clamp(line * uBdKey, 0.0, 1.0));
}
`,
}

const fieldguide: Look = {
  id: 'fieldguide',
  name: 'Field Guide',
  blurb: 'A naturalist’s watercolour plate: pooled pigment, paper in the lights, a graphite underdrawing.',
  accent: '#5E8C6A',
  cost: 'heavy',
  chunks: [slEdges, slPaint, slHand],
  grain: 0,
  world: { toon: 0.25, toonBands: 4, flatten: 0.35, detail: 0.55, cloudCover: 0.5, mie: 1.8 },
  air: { ap: 3.2, fog: 0.96, stars: 0.5, sunDisc: 0.5, skyTint: [1.0, 1.0, 1.04], fogTint: ONE, waterTint: [0.9, 0.95, 1.0] },
  post: { bloom: 0.03, rays: 0.2, threshold: 1.6, exposure: 1.12 },
  grade: { temp: 0.08, tint: 0.0, contrast: 0.05, sat: 0.9, punch: 0.0, splitSh: [0.44, 0.5, 0.58], splitHi: [0.55, 0.52, 0.45], split: 0.25, vignette: 0 },
  params: [
    { key: 'pool', label: 'Edge pooling', uniform: 'uFgPool', value: 1, min: 0, max: 2, step: 0.05 },
    { key: 'gran', label: 'Granulation', uniform: 'uFgGran', value: 0.6, min: 0, max: 1.5, step: 0.05 },
    { key: 'pencil', label: 'Underdrawing', uniform: 'uFgPencil', value: 0.6, min: 0, max: 1, step: 0.05 },
  ],
  glsl: /* glsl */ `
vec3 lookShade(vec2 uv) {
  vec2 p = cssPx();
  // the brush wobbles the wash a little off the drawing
  vec2 wob = (vec2(slValueNoise2(p * 0.018), slValueNoise2(p * 0.018 + 9.1)) - 0.5) * 5.0 * TX * uDpr;
  vec3 raw = slKuwahara(tHDR, uv + wob, TX * 1.4, 2) * uExposure + texture(tBloom, uv).rgb * uBloomK * uExposure;
  vec3 c = display(raw);
  vec3 paper = slPaper(p, vec3(0.96, 0.94, 0.89), 0.1);
  float tooth = slPaperTooth(p);
  // pigment: transparent washes multiply onto the paper; lights stay paper
  float d = slGranulation(p, uFgGran * 0.4) * (0.94 + 0.12 * tooth);
  vec3 pig = slPigmentDensity(c, d);
  float e = depthEdge(uv + wob, 1.4, 0.05);
  float le = clamp(lumaEdge(uv + wob, 1.4) * 0.4 - 0.1, 0.0, 1.0);
  pig = slEdgeDarken(pig, max(e, le), 0.9 * uFgPool);
  c = paper * mix(vec3(1.0), pig / max(vec3(0.96, 0.94, 0.89), 1e-3), smoothstep(0.98, 0.7, luma(pig)) * 0.25 + 0.75);
  // graphite under the paint, only where the form turns
  float g = depthEdge(uv, 1.0, 0.03) * smoothstep(0.35, 0.6, tooth);
  c = mix(c, vec3(0.32, 0.31, 0.30), g * 0.55 * uFgPencil);
  return clamp(c, 0.0, 1.0);
}
`,
}

const topo: Look = {
  id: 'topo',
  name: 'Survey',
  blurb: 'A moonlit survey sheet: contour lines every ten metres, soundings under the lake.',
  accent: '#7FB6C9',
  cost: 'light',
  chunks: [],
  grain: 0.3,
  world: { toon: 0, toonBands: 3, flatten: 0.6, detail: 0.6, cloudCover: 0.3, mie: 1.2 },
  air: { ap: 1.6, fog: 0.36, stars: 1.6, sunDisc: 0.6, skyTint: [0.8, 0.9, 1.15], fogTint: [0.8, 0.9, 1.1], waterTint: ONE },
  post: { bloom: 0.07, rays: 0.15, threshold: 1.2, exposure: 0.95 },
  grade: { temp: -0.6, tint: 0.05, contrast: 0.1, sat: 0.55, punch: 0.2, splitSh: [0.4, 0.46, 0.62], splitHi: [0.5, 0.55, 0.6], split: 0.5, vignette: 0.3 },
  params: [
    { key: 'interval', label: 'Interval (m)', uniform: 'uTpStep', value: 10, min: 2, max: 40, step: 1 },
    { key: 'glow', label: 'Line glow', uniform: 'uTpGlow', value: 1, min: 0, max: 2, step: 0.05 },
  ],
  glsl: /* glsl */ `
float contour(float h, float stepM, float wPx) {
  float x = h / stepM;
  float f = abs(fract(x + 0.5) - 0.5) / max(fwidth(x), 1e-5);
  return 1.0 - smoothstep(wPx - 0.6, wPx + 0.6, f);
}
vec3 lookShade(vec2 uv) {
  vec3 base = display(sceneAt(uv)) * 0.55;
  if (isSky(uv)) return base * vignette(uv);
  vec3 wp = worldAt(uv);
  float dist = linDepth(uv);
  float fade = 1.0 - smoothstep(1400.0, 5200.0, dist);
  float wPx = 0.55 * uDpr;
  float minor = contour(wp.y, uTpStep, wPx);
  float major = contour(wp.y, uTpStep * 5.0, wPx * 1.9);
  float under = step(wp.y, -0.05);
  vec3 lineCol = mix(mix(vec3(0.55, 0.85, 0.95), vec3(0.98, 0.86, 0.62), smoothstep(0.0, 260.0, wp.y)), vec3(0.35, 0.7, 1.0), under);
  float lit = max(minor * 0.45, major) * fade;
  vec3 c = base + lineCol * lit * 0.55 * uTpGlow;
  c += depthEdge(uv, 1.0, 0.06) * vec3(0.5, 0.75, 0.9) * 0.35 * fade;
  return clamp(c, 0.0, 1.0) * vignette(uv);
}
// under a shader style: the plain sheet and its contours (marked, so the shader prints them over
// its own drawing); no edge glow
vec3 lookWorld(vec2 uv) {
  vec3 base = display(sceneAt(uv)) * 0.55;
  if (isSky(uv)) return base * vignette(uv);
  vec3 wp = worldAt(uv);
  float fade = 1.0 - smoothstep(1400.0, 5200.0, linDepth(uv));
  float wPx = 0.55 * uDpr;
  // the survey is of the ground: contours stop at the canopy (every crown would ring), so the drawing reads the trees
  float lit = max(contour(wp.y, uTpStep, wPx) * 0.45, contour(wp.y, uTpStep * 5.0, wPx * 1.9)) * fade * (1.0 - depthEdge(uv, 1.2, 0.03));
  vec3 lineCol = mix(mix(vec3(0.55, 0.85, 0.95), vec3(0.98, 0.86, 0.62), smoothstep(0.0, 260.0, wp.y)), vec3(0.35, 0.7, 1.0), step(wp.y, -0.05));
  lookMark = lit;
  return clamp(base + lineCol * lit * 0.55 * uTpGlow, 0.0, 1.0) * vignette(uv);
}
`,
}

// Two Forks: Firewatch's grammar (Olly Moss's key art, Jane Ng's stylised fog), drawn from the
// world itself rather than filtered out of a render. The picture ignores the scene's colour: every
// pixel is shaded from depth, the baked heightfield and the sun, in the look's own colour script.
//   depth is colour — a log-distance ramp from near ink to the horizon sky, so each ridge that
//     stands in front of another is a different value; valley mist pales every range's foot
//   form is two tones — lit / shade from a heightfield normal smoothed with distance, the land's
//     own cast shadows, a warm rim where a crest meets something farther away
//   graphic snow, flat forest, dusty trails — smooth fields, anti-aliased with fwidth, no noise
//   a hot gradient sky with a big soft sun, shafts fanned from it, a flat moon and hashed stars
//   the lake is a mirror of all of it (the world's mirror depth, re-shaded) with long flat glints
// Rendered at internal resolution and FXAA-resolved (look.aa), so silhouettes stay clean.
const TF_SKY = /* glsl */ `
// colour script, display sRGB: night · twilight · morning gold · evening gold · midday
// 0 zenith 1 mid sky 2 horizon 3 sun-side horizon 4 sun 5–8 land near → far 9 key light 10 shade 11 snow 12 trail
const vec3 TF_N[13] = vec3[13](vec3(0.02, 0.05, 0.11), vec3(0.05, 0.13, 0.20), vec3(0.11, 0.25, 0.31), vec3(0.36, 0.27, 0.26), vec3(1.0, 0.7, 0.4),
  vec3(0.012, 0.03, 0.05), vec3(0.03, 0.08, 0.12), vec3(0.06, 0.15, 0.20), vec3(0.09, 0.21, 0.26), vec3(0.62, 0.80, 0.88), vec3(0.72, 0.80, 0.98), vec3(0.42, 0.60, 0.68), vec3(0.17, 0.28, 0.32));
const vec3 TF_T[13] = vec3[13](vec3(0.12, 0.11, 0.29), vec3(0.40, 0.21, 0.42), vec3(0.85, 0.40, 0.32), vec3(0.98, 0.56, 0.32), vec3(1.0, 0.72, 0.42),
  vec3(0.06, 0.035, 0.10), vec3(0.13, 0.07, 0.20), vec3(0.27, 0.13, 0.30), vec3(0.52, 0.25, 0.36), vec3(0.98, 0.52, 0.38), vec3(0.70, 0.68, 0.96), vec3(0.66, 0.54, 0.78), vec3(0.52, 0.32, 0.42));
const vec3 TF_M[13] = vec3[13](vec3(0.38, 0.52, 0.72), vec3(0.86, 0.70, 0.64), vec3(1.0, 0.84, 0.60), vec3(1.0, 0.92, 0.66), vec3(1.0, 0.98, 0.86),
  vec3(0.10, 0.10, 0.19), vec3(0.22, 0.20, 0.35), vec3(0.47, 0.38, 0.51), vec3(0.80, 0.64, 0.60), vec3(1.0, 0.80, 0.52), vec3(0.60, 0.62, 0.88), vec3(1.0, 0.93, 0.82), vec3(0.92, 0.74, 0.58));
const vec3 TF_E[13] = vec3[13](vec3(0.55, 0.22, 0.45), vec3(0.94, 0.45, 0.42), vec3(1.0, 0.70, 0.40), vec3(1.0, 0.87, 0.54), vec3(1.0, 0.97, 0.82),
  vec3(0.17, 0.055, 0.12), vec3(0.37, 0.10, 0.20), vec3(0.67, 0.22, 0.24), vec3(0.92, 0.46, 0.32), vec3(1.0, 0.62, 0.30), vec3(0.60, 0.48, 0.82), vec3(1.0, 0.87, 0.68), vec3(0.98, 0.64, 0.42));
const vec3 TF_D[13] = vec3[13](vec3(0.24, 0.53, 0.72), vec3(0.55, 0.77, 0.82), vec3(0.90, 0.92, 0.80), vec3(1.0, 0.94, 0.72), vec3(1.0, 0.99, 0.90),
  vec3(0.06, 0.13, 0.11), vec3(0.13, 0.26, 0.21), vec3(0.28, 0.44, 0.37), vec3(0.54, 0.68, 0.66), vec3(1.0, 0.90, 0.56), vec3(0.55, 0.68, 0.88), vec3(0.99, 0.97, 0.88), vec3(0.88, 0.72, 0.50));
vec3 P[13];
float tfNight, tfSunUp, tfDay, tfAir = 1.0;
vec3 tfL;   // the key light: the sun, or the moon once it is dark
void tfPalette() {
  float y = uSunDir.y;
  float a = smoothstep(-0.16, -0.04, y), b = smoothstep(-0.05, 0.07, y), c = smoothstep(0.2, 0.55, y);
  float eve = smoothstep(0.15, -0.15, uSunDir.x);
  vec4 w = vec4(1.0 - a, a * (1.0 - b), a * b * (1.0 - c), a * b * c);
  for (int i = 0; i < 13; i++) P[i] = TF_N[i] * w.x + TF_T[i] * w.y + mix(TF_M[i], TF_E[i], eve) * w.z + TF_D[i] * w.w;
  tfNight = 1.0 - a;
  tfDay = w.w;
  tfSunUp = smoothstep(-0.04, 0.02, y);
  tfL = normalize(mix(uMoonDir, uSunDir, smoothstep(-0.1, -0.02, y)));
  // an illustrator's key: never higher than ~35°, so a midday ridge still has a lit and a shade side
  tfL = normalize(vec3(normalize(tfL.xz + vec2(1e-4, 0.0)) * 0.82, min(max(tfL.y, 0.04), 0.57)));
}
vec3 tfRamp(float t) {
  t = clamp(t, 0.0, 1.0) * 4.0;
  vec3 c = mix(P[5], P[6], smoothstep(0.0, 1.0, t));
  c = mix(c, P[7], smoothstep(1.0, 2.0, t));
  c = mix(c, P[8], smoothstep(2.0, 3.0, t));
  return mix(c, P[2], smoothstep(3.0, 4.0, t));
}
float tfFog(float d) { return clamp(log(max(d, 1.0) / uTfNear) / log(uTfFar / uTfNear), 0.0, 1.0); }
/** the horizon's colour in a direction: hot toward the sun */
vec3 tfHorizon(vec3 rd) {
  float az = dot(normalize(rd.xz + 1e-5), normalize(uSunDir.xz + 1e-5)) * 0.5 + 0.5;
  return mix(P[2], P[3], az * az * az);
}
/** shafts: a fan of soft beams around the sun's direction (0..1) */
float tfShafts(vec3 rd) {
  vec3 S = uSunDir;
  vec3 b1 = normalize(cross(S, vec3(0.0, 1.0, 0.0)) + vec3(1e-4, 0.0, 0.0));
  vec3 b2 = cross(b1, S);
  float ca = dot(rd, S);
  float ang = atan(dot(rd, b2), dot(rd, b1));
  float n = slValueNoise2(vec2(ang * 6.0, 3.1)) * 0.65 + slValueNoise2(vec2(ang * 15.0, 7.7)) * 0.35;
  return smoothstep(0.45, 0.72, n) * exp(-(1.0 - ca) * 3.2) * smoothstep(0.0004, 0.01, 1.0 - ca) * tfSunUp * (1.0 - tfNight);
}
vec3 tfSky(vec3 rd, bool marks) {
  float el = max(rd.y, 0.0);
  vec3 c = mix(tfHorizon(rd), P[1], smoothstep(0.0, 0.34, el));
  c = mix(c, P[0], smoothstep(0.16, 0.62, el));
  float ca = dot(rd, uSunDir);
  // the sun's own glow over the gradient (also the warm remnant under the horizon after dark)
  c = mix(c, P[3], exp(-(1.0 - ca) * 9.0) * mix(0.75, 0.25, tfNight) * smoothstep(-0.3, 0.0, uSunDir.y));
  c = mix(c, P[4], exp(-(1.0 - ca) * 90.0) * 0.6 * tfSunUp);
  c = mix(c, P[3], tfShafts(rd) * 0.28 * uTfRays * (1.0 - smoothstep(0.1, 0.6, el)));
  if (!marks) return c;
  // the big soft sun: a flat disc, anti-aliased
  float r = sqrt(max(2.0 * (1.0 - ca), 0.0));
  float aa = max(fwidth(r), 1e-4);
  c = mix(c, P[4], (1.0 - smoothstep(0.042 - aa, 0.042 + aa, r)) * tfSunUp);
  // the moon: flat, pale, with its own haze; the size follows the Natural / Cinematic moon
  float mz = tfNight * smoothstep(-0.02, 0.05, uMoonDir.y);
  if (mz > 0.0) {
    float rm = atan(uMoonUv.w * 2.0 * uProjInv[1][1]);
    float m = sqrt(max(2.0 * (1.0 - dot(rd, uMoonDir)), 0.0));
    float ma = max(fwidth(m), 1e-4);
    c = mix(c, vec3(0.62, 0.80, 0.82), exp(-max(m - rm, 0.0) / (rm * 2.5 + 0.03)) * 0.3 * mz);
    c = mix(c, vec3(0.94, 0.96, 0.88), (1.0 - smoothstep(rm - ma, rm + ma, m)) * mz);
    // stars: a hashed grid on the sphere, each a soft round dot
    vec2 sp = vec2(atan(rd.z, rd.x), asin(clamp(rd.y, -1.0, 1.0))) * 140.0;
    vec2 cell = floor(sp);
    vec3 h = slHash32(cell);
    vec2 q = sp - cell - (0.2 + h.xy * 0.6);
    float sd = length(q) / max(fwidth(sp.x) * 0.9, 0.02);
    c += vec3(0.85, 0.92, 0.95) * step(0.93, h.z) * (1.0 - smoothstep(0.5, 1.4, sd)) * (h.z - 0.9) * 8.0 * tfNight * smoothstep(0.02, 0.2, el) * smoothstep(rm, rm * 1.3 + 0.01, m);
  }
  return c;
}
`
const TF_LAND = /* glsl */ `
/** one point of land, as the look draws it. d = distance from the eye along the ray (a reflection
 *  passes its own); uv only for the crest taps, which marks=false skips */
vec3 tfLand(vec3 wp, vec3 rd, float d, vec2 uv, bool marks) {
  float t = tfFog(d);
  // layering: the ramp may step softly by distance band (0 = a continuous stylised fog)
  float x = t * uTfBands;
  t = mix(t, (floor(x) + smoothstep(0.3, 0.7, fract(x))) / uTfBands, uTfLayer);
  // ink is for the near trees; the ground under your feet keeps a readable mid tone (walk, fly)
  vec3 ink = tfRamp(t);
  vec3 band = tfRamp(max(t, 0.3));
  float far = smoothstep(0.45, 1.0, t);
  bool inField = all(lessThan(abs(wp.xz), vec2(uWorld * 0.5 - 8.0)));
  vec3 n = vec3(0.0, 1.0, 0.0);
  float above = 0.0;
  vec4 eco = vec4(0.0);
  if (inField) {
    float eps = clamp(d * 0.045, 8.0, 220.0);
    n = slHeightNormal(tHeight, wp.xz, uWorld, eps);
    above = wp.y - slHeightBilinear(tHeight, wp.xz, uWorld);
    eco = twEco(wp.xz);
  }
  float lightK = (1.0 - smoothstep(0.62, 0.97, t)) * uTfLight;
  // two tones: lit / shade, cut by a smooth normal and the land's own cast shadows
  float ndl = dot(n, tfL);
  float aw = clamp(fwidth(ndl) * 0.8, 0.012, 0.09);
  float lit = smoothstep(-aw, aw, ndl - 0.05);
  if (uTerrainShOn > 0.5 && inField) {
    vec2 ts = texture(tTerrainSh, wp.xz / uWorld + 0.5).rg;
    float pen = 0.6 + ts.y * 0.004 + d * 0.0015;
    lit *= smoothstep(-pen, pen, wp.y - ts.x + 4.0 + d * 0.003);
  }
  // flat forest: the canopy is one darker tone; rock on the steep faces a little warmer
  float fo = eco.a;
  float fw = max(fwidth(fo), 0.02);
  band = mix(band, band * vec3(0.74, 0.8, 0.78), smoothstep(0.45 - fw, 0.45 + fw, fo) * (1.0 - far) * 0.9);
  // the trail: a dusty worn path in the key light's colour, cut as one flat shape with a broken,
  // wandering edge (twTread); faint stretches keep a flat strip of turf, busy ones read paler, and
  // far off it holds a pixel or two so it still threads through the land
  if (inField && d < 2200.0) {
    vec4 tt = twTread(wp.xz, 1.0 - smoothstep(40.0, 260.0, d));
    float te = tt.x - min(d * 0.0016, 1.2);
    float ta = max(fwidth(te), 0.05);
    float on = 1.0 - smoothstep(-ta, ta, te);
    float tg = twTreadGreen(wp.xz, tt);
    float tga = max(fwidth(tg), 0.02);
    on *= 1.0 - smoothstep(0.5 - tga, 0.5 + tga, tg) * (1.0 - smoothstep(30.0, 140.0, d));
    band = mix(band, mix(band, P[12], 0.5 + 0.3 * tt.y), on * (1.0 - smoothstep(900.0, 2200.0, d)));
  }
  // graphic snow: a high line wavering in long, slow shapes, held only on gentle slopes
  float sl = uTfSnow + (slValueNoise2(wp.xz / 520.0) - 0.5) * 220.0 + (slValueNoise2(wp.xz / 170.0 + 9.0) - 0.5) * 50.0;
  float sv = (wp.y - sl) / 30.0 + (n.y - 0.62) * 9.0;
  float sa = clamp(fwidth(sv), 0.02, 1.2);
  // trees: whatever stands above the ground is a dark spire (the near ones read one by one)
  float tree = smoothstep(1.4, 2.6, above - d * 0.003) * (1.0 - smoothstep(1500.0, 3000.0, d));
  float snow = inField ? smoothstep(-sa, sa, sv) * (1.0 - tree) : 0.0;
  vec3 shadeC = band * mix(vec3(1.0), P[10] * 0.82, lightK * 0.75);
  vec3 litC = mix(band, P[9] * (0.45 + 0.8 * dot(band, vec3(0.3, 0.5, 0.2))), lightK * 0.5) * (1.0 + 0.12 * lightK);
  vec3 c = mix(shadeC, litC, lit);
  // steep faces take a step toward the shade tone, so a wall in full sun still shows its gullies
  float sw = clamp(fwidth(n.y) * 0.8, 0.01, 0.08);
  float steep = smoothstep(-sw, sw, 0.7 - n.y) * lightK;
  c = mix(c, mix(shadeC, litC, 0.45), steep * 0.6 * lit);
  vec3 snowC = mix(P[11] * mix(P[10], vec3(1.0), 0.15) * 0.82, P[11], lit);
  c = mix(c, mix(snowC, tfRamp(t + 0.18), far * 0.9), snow);
  vec3 treeC = mix(ink, P[5], mix(0.55, 0.3, smoothstep(300.0, 2500.0, d))) * mix(vec3(1.0), P[10] * 0.8, 0.5) * (0.75 + 0.25 * far);
  c = mix(c, mix(treeC, litC * 0.8, lit * lightK * 0.25), tree);
  // valley mist: each range stands in its own haze, so the foot of every ridge pales toward the next
  // seen from above, the eye passes through less of the layer: no glowing blob in the valley floor
  float mist = exp(-max(wp.y - 10.0, 0.0) / 230.0) * smoothstep(160.0, 2600.0, d) * uTfMist * mix(1.0, 0.55, tfDay)
             * mix(1.0, 0.35, smoothstep(-0.12, -0.45, rd.y));
  c = mix(c, tfRamp(t + 0.32), mist * 0.8);
  // air: the shafts lift the haze toward the sun
  c = mix(c, P[3], tfShafts(rd) * far * 0.22 * uTfRays * tfAir);
  // firelight: a flat warm pool round the camp, strongest after dark
  if (uFireI > 0.0) {
    vec3 fd = wp - uFirePos;
    c += vec3(1.0, 0.5, 0.22) * uFireI * 1.3 * (0.3 + 0.7 * tfNight) / (1.0 + dot(fd, fd) / 30.0);
  }
  if (marks) {
    // a rim of light where a crest meets something farther away, strongest into the sun
    float r0 = log(max(linDepth(uv + vec2(0.0, TX.y * 1.5)), 0.3)), r1 = log(max(linDepth(uv + vec2(0.0, TX.y * 3.0)), 0.3));
    float base = log(max(linDepth(uv), 0.3));
    float crest = max(smoothstep(0.06, 0.25, r0 - base), smoothstep(0.06, 0.25, r1 - base) * 0.6);
    float into = smoothstep(-0.3, 0.6, dot(normalize(rd.xz + 1e-5), normalize(tfL.xz + 1e-5)));
    float rim = crest * mix(lit, 1.0, into * 0.7) * (1.0 - far * 0.6) * uTfRim * mix(1.0, 0.45, tfNight) * (1.0 - tree) * smoothstep(150.0, 400.0, d);
    c = mix(c, mix(P[3], P[4], 0.4), rim * 0.7);
  }
  return c;
}
`
const twoforks: Look = {
  id: 'twoforks',
  name: 'Two Forks',
  blurb: 'Fire-lookout key art: ranges stepping back into a hot sky, two tones of light, a big soft sun.',
  accent: '#F08A4B',
  cost: 'light',
  chunks: [twField, slHeightfield],
  grain: 0,
  aa: true,
  uniforms: { tMirror: CU.tMirror, tMirrorDepth: CU.tMirrorDepth, uMirrorOn: CU.uMirrorOn, uMirVP: CU.uMirVP, uMirProjInv: CU.uMirProjInv, ...CANOE_U },
  world: { toon: 1, toonBands: 2, flatten: 1, detail: 0, cloudCover: 0.2, mie: 1.4 },
  air: { ap: 0.6, fog: 0.2, stars: 1, sunDisc: 0.6, skyTint: ONE, fogTint: ONE, waterTint: ONE },
  // a glassy graphic mirror: the lake held calm under the flat shapes
  water: { calm: 1, height: 0.15, swell: 0.3, blur: 0.3, glitter: 0.3 },
  post: { bloom: 0.05, rays: 0.45, threshold: 1.6, exposure: 1 },
  grade: { temp: 0, tint: 0, contrast: 0.1, sat: 1, punch: 0, splitSh: NEUTRAL, splitHi: NEUTRAL, split: 0, vignette: 0.08 },
  params: [
    { key: 'near', label: 'Near ink (m)', uniform: 'uTfNear', value: 250, min: 20, max: 800, step: 10 },
    { key: 'far', label: 'Horizon (m)', uniform: 'uTfFar', value: 12000, min: 3000, max: 20000, step: 250 },
    { key: 'layer', label: 'Layering', uniform: 'uTfLayer', value: 0, min: 0, max: 1, step: 0.05 },
    { key: 'bands', label: 'Layers', uniform: 'uTfBands', value: 6, min: 3, max: 10, step: 1 },
    { key: 'mist', label: 'Valley mist', uniform: 'uTfMist', value: 1, min: 0, max: 2, step: 0.05 },
    { key: 'light', label: 'Light & shade', uniform: 'uTfLight', value: 1, min: 0, max: 1.5, step: 0.05 },
    { key: 'rim', label: 'Rim light', uniform: 'uTfRim', value: 1, min: 0, max: 2, step: 0.05 },
    { key: 'rays', label: 'Sun shafts', uniform: 'uTfRays', value: 1, min: 0, max: 2, step: 0.05 },
    { key: 'snow', label: 'Snowline (m)', uniform: 'uTfSnow', value: 640, min: 200, max: 1600, step: 10 },
  ],
  glsl: TF_SKY + TF_LAND + /* glsl */ `
uniform sampler2D tMirror, tMirrorDepth, tFx;
uniform float uMirrorOn;
uniform mat4 uMirVP, uMirProjInv;
// the campfire in this look's grammar: smoke as one flat soft tone, the flame cut into three flat
// warm shapes (tFx is the fire's own HDR layer, drawn after the world)
vec3 tfFire(vec2 uv, vec3 c) {
  vec4 fx = texture(tFx, uv);
  if (fx.a <= 0.0 && fx.r + fx.g <= 0.0) return c;
  float sm = fx.a;
  float sa = max(fwidth(sm), 0.01);
  c = mix(c, mix(tfRamp(0.5), P[3], 0.25), smoothstep(0.05 - sa, 0.05 + sa, sm) * 0.35 + smoothstep(0.12 - sa, 0.12 + sa, sm) * 0.2);
  float L = luma(fx.rgb) * uExposure;
  float w = max(fwidth(L), 0.03);
  c = mix(c, vec3(0.86, 0.33, 0.12), smoothstep(0.2 - w, 0.2 + w, L));
  c = mix(c, vec3(0.98, 0.6, 0.22), smoothstep(0.9 - w, 0.9 + w, L));
  c = mix(c, vec3(1.0, 0.9, 0.62), smoothstep(2.6 - w, 2.6 + w, L));
  return c;
}
// the canoe in this look's grammar: two flat tones of cedar cut by the key light, the hull a deep
// red-orange and the varnished inside a paler honey, sinking into the night ramp after dark. The look
// redraws the world from depth, so the hull is found by its footprint (CANOE_U) and its height off the sand
uniform vec4 uCanoeA, uCanoeB;
vec3 tfCanoe(vec3 wp, vec3 n, vec3 rd, float d, vec3 c) {
  if (uCanoeB.w < 0.5 || d > 700.0) return c;
  vec2 q = wp.xz - uCanoeA.xz;
  float a = dot(q, uCanoeB.xy), s = dot(q, vec2(-uCanoeB.y, uCanoeB.x));
  float u = abs(a) / (uCanoeA.w * 0.5);
  if (u > 1.03) return c;
  float hw = uCanoeB.z * 0.5 * pow(max(0.0, 1.0 - pow(min(u, 1.0), 2.3)), 0.62) + 0.05;
  if (abs(s) > hw) return c;
  float above = wp.y - slHeightBilinear(tHeight, wp.xz, uWorld);
  if (above < 0.02 || above > 1.7) return c;
  if (dot(n, rd) > 0.0) n = -n;
  float lit = smoothstep(-0.05, 0.05, dot(n, tfL) - 0.04);
  float up = smoothstep(0.4, 0.6, n.y);
  vec3 litW = mix(vec3(0.84, 0.4, 0.2), vec3(0.95, 0.68, 0.4), up) * mix(vec3(1.0), P[9], 0.3);
  vec3 shW = mix(vec3(0.4, 0.16, 0.1), vec3(0.62, 0.36, 0.22), up) * mix(vec3(1.0), P[10], 0.45);
  vec3 w = mix(shW, litW, lit * (1.0 - tfNight));
  return mix(w, tfRamp(0.1) * mix(1.3, 1.9, up) + vec3(0.03, 0.015, 0.01), tfNight * 0.85);
}
vec3 tfShade(vec2 uv, bool marks) {
  tfPalette();
  vec3 ro = uCamPos;
  float raw = rawDepth(uv);
  bool sky = raw >= 0.999999;
  vec3 rd = slViewRay(uv, uProjInv, uCamWorld);
  vec3 wp = sky ? ro + rd * 1e5 : slWorldPos(uv, raw, uProjInv, uCamWorld);
  float d = sky ? 1e9 : length(wp - ro);
  float tw = rd.y < -1e-4 && ro.y > 0.0 ? -ro.y / rd.y : -1.0;
  vec3 fn = normalize(cross(dFdx(wp), dFdy(wp)) + 1e-9);
  vec3 c;
  bool water = tw > 0.0 && tw < d;
  if (water) {
    // the lake: a mirror of the look's own world, a shade darker, with a pale shallow rim
    vec3 P0 = ro + rd * tw;
    vec3 rr = vec3(rd.x, -rd.y, rd.z);
    vec3 refl = tfSky(rr, false);
    if (uMirrorOn > 0.5) {
      vec4 cl = uMirVP * vec4(P0, 1.0);
      vec2 muv = clamp(cl.xy / cl.w * 0.5 + 0.5, 0.0, 1.0);
      // a hand-filtered mirror: bilinear over the land texels' distances, weighted against the sky,
      // so the reflected silhouettes are as smooth as the real ones
      vec2 ms = vec2(textureSize(tMirrorDepth, 0));
      vec2 mp = muv * ms - 0.5;
      vec2 mf = fract(mp);
      ivec2 m0 = ivec2(floor(mp));
      float wl = 0.0, dl = 0.0;
      for (int k = 0; k < 4; k++) {
        ivec2 o = ivec2(k & 1, k >> 1);
        ivec2 tx = clamp(m0 + o, ivec2(0), ivec2(ms) - 1);
        float md = texelFetch(tMirrorDepth, tx, 0).r;
        float wk = (o.x == 1 ? mf.x : 1.0 - mf.x) * (o.y == 1 ? mf.y : 1.0 - mf.y);
        if (md < 0.999999) { wl += wk; dl += wk * length(slViewPos((vec2(tx) + 0.5) / ms, md, uMirProjInv)); }
      }
      if (wl > 0.001) {
        float rd2 = dl / wl;
        tfAir = 0.0;
        refl = mix(refl, tfLand(vec3(ro.x, -ro.y, ro.z) + rr * rd2, rr, rd2, uv, false), smoothstep(0.0, 1.0, wl));
        tfAir = 1.0;
      }
    }
    float ft = tfFog(tw);
    // looking down, the water shows its own depth; along it, the mirror
    float fr = 0.25 + 0.75 * pow(1.0 - clamp(-rd.y, 0.0, 1.0), 4.0);
    c = mix(tfRamp(ft * 0.7) * 0.85, refl * mix(vec3(0.8, 0.84, 0.9), vec3(1.0), ft), fr);
    c = mix(c, tfRamp(ft + 0.1), 0.15);
    // the shallows: a pale line where the bed rises to the shore
    float bed = slHeightBilinear(tHeight, P0.xz, uWorld);
    float sa = max(fwidth(bed), 0.02);
    float sh = smoothstep(-1.1 - sa, -1.1 + sa, bed) * 0.3 + smoothstep(-0.45 - sa, -0.45 + sa, bed) * 0.4;
    c = mix(c, mix(tfHorizon(rr), tfRamp(ft + 0.3), 0.4), sh * (1.0 - smoothstep(0.6, 0.95, ft)));
    if (marks) {
      // long flat glints, laid in log distance so they thin toward the far shore; warm toward the sun
      // rows of constant depth along the view are straight and level on screen
      vec3 rgt = normalize(vec3(uCamWorld[0].x, 0.0, uCamWorld[0].z) + vec3(1e-4, 0.0, 0.0));
      vec3 fwd = vec3(-rgt.z, 0.0, rgt.x);
      float z = abs(dot(P0 - ro, fwd)) + 1.0;
      float v = log(z) * 16.0;
      float id = floor(v);
      float f = abs(fract(v) - 0.5);
      float wv = max(fwidth(v), 1e-3);
      float line = (1.0 - smoothstep(0.06 - wv, 0.06 + wv, f)) * min(0.12 / wv, 1.0);
      float run = smoothstep(0.64, 0.7, slValueNoise2(vec2(dot(P0 - ro, rgt) / (z * (0.035 + 0.04 * slHash12(vec2(id, 9.0)))) + id * 3.7, id * 1.3)));
      float az = dot(normalize(rd.xz + 1e-5), normalize(tfL.xz + 1e-5)) * 0.5 + 0.5;
      c = mix(c, mix(tfHorizon(rr), P[4], az * az), line * run * (0.35 + 0.5 * az * az) * step(0.55, slHash12(vec2(id, 4.0))));
    }
  } else if (sky) {
    c = tfSky(rd, marks);
  } else {
    c = tfLand(wp, rd, d, uv, marks);
    c = tfCanoe(wp, fn, rd, d, c);
  }
  // lamps and the campfire's flare: the bloom, warmed
  c += vec3(1.0, 0.6, 0.3) * luma(texture(tBloom, uv).rgb) * uBloomK * 3.0 * tfNight;
  if (!water) c = mix(c, P[3], clamp(luma(texture(tRays, uv).rgb) * uRaysK * 0.5, 0.0, 0.5));
  c = tfFire(uv, c);
  return slSRGBToLinear(clamp(c, 0.0, 1.0)) * vignette(uv);
}
vec3 lookShade(vec2 uv) { return tfShade(uv, true); }
// under a shader style: the same world and light, without the look's own marks (rim, glints, discs)
vec3 lookWorld(vec2 uv) { return tfShade(uv, false); }
`,
}

export const LOOKS: Look[] = [naturalist, firewatch, pyrograph, sumi, benday, fieldguide, topo, twoforks]
export const DEFAULT_LOOK = 'naturalist'
export function lookById(id: string | null | undefined): Look {
  return LOOKS.find((l) => l.id === id) ?? LOOKS[0]
}
