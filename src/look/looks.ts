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
import type { ShaderChunk } from '../vendor/shader-library/core'
import { slEdges } from '../vendor/shader-library/stylize/edges'
import { slPaint } from '../vendor/shader-library/stylize/paint'
import { slHand } from '../vendor/shader-library/stylize/hand'
import { slScreen } from '../vendor/shader-library/stylize/screen'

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
`,
}

const pyrograph: Look = {
  id: 'pyrograph',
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
`,
}

const sumi: Look = {
  id: 'sumi',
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
`,
}

export const LOOKS: Look[] = [naturalist, firewatch, pyrograph, sumi, benday, fieldguide, topo]
export const DEFAULT_LOOK = 'naturalist'
export function lookById(id: string | null | undefined): Look {
  return LOOKS.find((l) => l.id === id) ?? LOOKS[0]
}
