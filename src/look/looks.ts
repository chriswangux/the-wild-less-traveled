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
  /** 'paper': the look stays on its paper at night, so shader styles keep the light stock */
  stock?: 'paper'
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

// Two Forks: the Wyoming lookout key-art grammar, laid over the real depth buffer. The valley is cut
// into a few flat bands by log depth, each one value and hue (aubergine → plum → coral → peach haze);
// light is one hard split per band; the sky is the look's own graphic gradient with a pale flat sun.
// Works in display space and returns linear (squared), so it never meets AgX at all.
const twoforks: Look = {
  id: 'twoforks',
  name: 'Two Forks',
  blurb: 'Lookout key art: ridges stacked in flat bands of plum and coral, under a gold haze.',
  accent: '#F08A4B',
  cost: 'light',
  chunks: [],
  grain: 0,
  world: { toon: 1, toonBands: 2, flatten: 1, detail: 0, cloudCover: 0.2, mie: 1.4 },
  air: { ap: 0.6, fog: 0.2, stars: 1, sunDisc: 0, skyTint: ONE, fogTint: ONE, waterTint: ONE },
  post: { bloom: 0.05, rays: 0, threshold: 1.6, exposure: 1 },
  grade: { temp: 0, tint: 0, contrast: 0.1, sat: 1, punch: 0, splitSh: NEUTRAL, splitHi: NEUTRAL, split: 0, vignette: 0.1 },
  params: [
    { key: 'bands', label: 'Depth bands', uniform: 'uTfBands', value: 8, min: 3, max: 10, step: 1 },
    { key: 'near', label: 'First band (m)', uniform: 'uTfNear', value: 70, min: 10, max: 400, step: 5 },
    { key: 'far', label: 'Last band (m)', uniform: 'uTfFar', value: 9000, min: 2000, max: 18000, step: 250 },
    { key: 'light', label: 'Light split', uniform: 'uTfLit', value: 0.3, min: 0.05, max: 0.7, step: 0.01 },
  ],
  glsl: /* glsl */ `
float tfK = 1.0;   // 0 under a shader style (lookWorld): bands and split run continuous
vec3 tfMix(vec3 g, vec3 d, vec3 n, vec3 w) { return g * w.x + d * w.y + n * w.z; }
vec3 tfRamp(float t, vec3 a, vec3 b, vec3 c, vec3 d) {
  return t < 0.4 ? mix(a, b, t / 0.4) : t < 0.78 ? mix(b, c, (t - 0.4) / 0.38) : mix(c, d, (t - 0.78) / 0.22);
}
vec3 lookShade(vec2 uv) {
  // golden · day · night weights from the sun's height
  float nt = smoothstep(0.03, -0.12, uSunDir.y);
  float dy = smoothstep(0.1, 0.4, uSunDir.y);
  vec3 W = vec3((1.0 - nt) * (1.0 - dy), dy, nt);
  vec3 L = normalize(mix(uSunDir, uMoonDir, nt));
  vec3 wp = worldAt(uv);
  vec3 rd = normalize(wp - uCamPos);
  float az = max(dot(normalize(rd.xz + 1e-5), normalize(L.xz + 1e-5)), 0.0);
  vec3 glowC = tfMix(vec3(1.0, 0.86, 0.52), vec3(0.97, 0.95, 0.80), vec3(0.62, 0.78, 0.76), W);
  vec3 hzC = tfMix(vec3(0.98, 0.70, 0.42), vec3(0.80, 0.88, 0.78), vec3(0.27, 0.45, 0.48), W);
  vec3 c;
  if (isSky(uv)) {
    float el = max(rd.y, 0.0);
    vec3 top = tfMix(vec3(0.82, 0.36, 0.46), vec3(0.33, 0.60, 0.64), vec3(0.05, 0.08, 0.18), W);
    vec3 mid = tfMix(vec3(0.96, 0.54, 0.33), vec3(0.58, 0.78, 0.74), vec3(0.10, 0.18, 0.28), W);
    c = mix(glowC, hzC, smoothstep(0.0, 0.05, el));
    c = mix(c, mid, smoothstep(0.04, 0.2, el));
    c = mix(c, top, smoothstep(0.16, 0.55, el));
    float g = pow(az, 4.0) * exp(-el * 7.0);
    c = mix(c, glowC, clamp(g, 0.0, 1.0) * 0.85);
    vec3 s = display(sceneAt(uv));
    // the stars, lifted out of the scene's own sky
    float pt = luma(s) - 0.25 * (luma(display(sceneAt(uv + vec2(TX.x * 3.0, 0.0)))) + luma(display(sceneAt(uv - vec2(TX.x * 3.0, 0.0))))
      + luma(display(sceneAt(uv + vec2(0.0, TX.y * 3.0)))) + luma(display(sceneAt(uv - vec2(0.0, TX.y * 3.0)))));
    // pale flat sun with a soft corona; a pale moon in its own haze
    vec2 a = vec2(uOut.x / uOut.y, 1.0);
    float mr = length((uv - uMoonUv.xy) * a) / max(uMoonUv.w, 1e-4);
    c += vec3(0.85, 0.92, 0.95) * smoothstep(0.04, 0.16, pt) * nt * smoothstep(1.6, 2.2, mr);
    if (uSunUv.z > 0.5) {
      float r = length((uv - uSunUv.xy) * a);
      c = mix(c, glowC, exp(-r * 9.0) * 0.6 * (1.0 - nt));
      c = mix(c, vec3(1.0, 0.97, 0.86), (1.0 - smoothstep(0.036, 0.04, r)) * (1.0 - nt));
    }
    float mz = uMoonUv.z * nt;
    if (mz > 0.01) {
      c = mix(c, vec3(0.68, 0.82, 0.80), exp(-max(mr - 1.0, 0.0) * 0.7) * 0.35 * mz);
      c = mix(c, vec3(0.90, 0.95, 0.90), (1.0 - smoothstep(0.96, 1.0, mr)) * mz);
    }
  } else {
    float d = linDepth(uv);
    float x = clamp(log(d / uTfNear) / log(uTfFar / uTfNear), 0.0, 1.0) * uTfBands;
    float fw = min(fwidth(x), 0.25);
    float t = tfK > 0.5 ? (floor(x) + smoothstep(1.0 - fw, 1.0, fract(x))) / uTfBands : x / uTfBands;
    vec3 band = tfRamp(t,
      tfMix(vec3(0.17, 0.06, 0.15), vec3(0.08, 0.19, 0.17), vec3(0.03, 0.07, 0.12), W),
      tfMix(vec3(0.45, 0.16, 0.30), vec3(0.18, 0.36, 0.29), vec3(0.08, 0.18, 0.28), W),
      tfMix(vec3(0.78, 0.36, 0.36), vec3(0.42, 0.60, 0.50), vec3(0.16, 0.32, 0.40), W),
      hzC);
    // the far bands warm toward the sun's side of the sky
    band = mix(band, glowC, pow(az, 3.0) * t * t * 0.35);
    float l = luma(display(sceneAt(uv)));
    float lw = clamp(fwidth(l), 0.002, 0.02);
    if (tfK < 0.5) lw = 0.18;
    float lit = smoothstep(uTfLit - lw, uTfLit + lw, l);
    // at night nothing but a fire clears the split, so the lit side is firelight, not moonlight
    vec3 sun = tfMix(vec3(1.0, 0.62, 0.36), vec3(0.95, 0.90, 0.62), vec3(0.95, 0.52, 0.26), W);
    vec3 shade = band * tfMix(vec3(0.62, 0.52, 0.78), vec3(0.62, 0.70, 0.80), vec3(0.70, 0.72, 0.90), W);
    vec3 lift = mix(band, sun, 0.38 + 0.3 * nt);
    c = mix(mix(shade, lift, lit), band, smoothstep(0.55, 1.0, t));
    // ranges stand in their own mist: each far band pales toward its foot
    c = mix(c, hzC, (1.0 - smoothstep(-40.0, 520.0, wp.y)) * smoothstep(0.5, 0.95, t) * 0.3);
    // the lake holds the sky's two colours in flat shapes
    if (wp.y < 0.25) {
      // a wide horizontal smear turns glints and reflections into flat streaks
      vec2 sx = vec2(TX.x * 22.0, 0.0);
      vec2 sy = vec2(0.0, TX.y * 5.0);
      float m = (luma(display(sceneAt(uv - sx * 2.0))) + luma(display(sceneAt(uv - sx))) + l + luma(display(sceneAt(uv + sx))) + luma(display(sceneAt(uv + sx * 2.0)))
        + luma(display(sceneAt(uv - sy))) + luma(display(sceneAt(uv + sy)))) / 7.0;
      float thr = mix(mix(0.12, 0.2, dy), 0.035, nt);
      // near the shore the ripples would fuss: there the lake settles to one tone and only long streaks stay
      float sk = mix(0.12, smoothstep(thr * 0.94, thr * 1.1, m), smoothstep(90.0, 600.0, d));
      sk = max(sk, smoothstep(thr * 1.8, thr * 1.9, m));
      c = mix(band * 1.12, mix(hzC, band, 0.3) * 0.92, sk);
      c = mix(c, glowC, smoothstep(0.45, 0.47, m) * (1.0 - nt) * 0.8);
    }
    // firelight and lamps: the bloom, tinted
    c += vec3(1.0, 0.58, 0.28) * luma(texture(tBloom, uv).rgb) * uBloomK * 6.0;
  }
  return c * c * vignette(uv);
}
vec3 lookWorld(vec2 uv) { tfK = 0.0; vec3 c = lookShade(uv); tfK = 1.0; return c; }
`,
}

export const LOOKS: Look[] = [naturalist, firewatch, pyrograph, sumi, benday, fieldguide, topo, twoforks]
export const DEFAULT_LOOK = 'naturalist'
export function lookById(id: string | null | undefined): Look {
  return LOOKS.find((l) => l.id === id) ?? LOOKS[0]
}
