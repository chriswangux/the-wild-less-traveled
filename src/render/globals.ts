/**
 * Shared uniforms and the world's lighting model.
 *
 * Every world material references the same uniform objects in `G`, so one write per frame
 * (sun, shadows, time, look) reaches every program. The lighting chunk `twLighting` is the one
 * place light is computed: sun (with two-cascade PCF shadows and drifting cloud shadows), sky
 * ambient from the atmosphere's ambient LUT, moon, and the campfire. Materials output HDR
 * radiance; the atmosphere composite adds sky, water, aerial perspective and fog afterwards.
 */
import * as THREE from 'three'
import { chunk } from '../vendor/shader-library/core'
import { slShadow } from '../vendor/shader-library/lighting/shadow'
import { slFoliage } from '../vendor/shader-library/lighting/foliage'
import { slBrdf } from '../vendor/shader-library/lighting/brdf'
import { slValue } from '../vendor/shader-library/noise/value'
import { slDither } from '../vendor/shader-library/noise/dither'
import { slHeightfield } from '../vendor/shader-library/terrain/heightfield'

const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1)
blank.needsUpdate = true
const blankW = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1)
blankW.needsUpdate = true
const blankF = new THREE.DataTexture(new Float32Array([0, 0, 1, 0]), 1, 1, THREE.RGBAFormat, THREE.FloatType)
blankF.needsUpdate = true

export const G = {
  uTime: { value: 0 },
  uFrame: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0.3, 0.6, 0.4).normalize() },
  /** sun illuminance × atmospheric transmittance at the valley floor */
  uSunColor: { value: new THREE.Color(1, 1, 1) },
  uMoonDir: { value: new THREE.Vector3(-0.3, 0.5, -0.4).normalize() },
  uMoonColor: { value: new THREE.Color(0, 0, 0) },
  /** starlight/airglow floor so night is never pure black */
  uNightAmbient: { value: new THREE.Color(0.0016, 0.0022, 0.0042) },
  tAmbient: { value: blank as THREE.Texture },
  tSkyView: { value: blank as THREE.Texture },
  tTrans: { value: blank as THREE.Texture },
  uViewH: { value: 6.3602 },
  uMie: { value: 1.4 },
  tShadow0: { value: null as THREE.Texture | null },
  tShadow1: { value: null as THREE.Texture | null },
  uShadowM0: { value: new THREE.Matrix4() },
  uShadowM1: { value: new THREE.Matrix4() },
  uShadowTexel: { value: new THREE.Vector2(0.15, 1.2) },
  uShadowOn: { value: 1 },
  tHeight: { value: blankF as THREE.Texture },
  tEco: { value: blank as THREE.Texture },
  /** baked horizon AO (R8) */
  tAO: { value: blankW as THREE.Texture },
  /** hiking trails (RGBA8, trails.ts): edge distance, wear, grade, centreline distance over uTrailRect (minX, minZ, sizeX, sizeZ) */
  tTrail: { value: blankW as THREE.Texture },
  uTrailRect: { value: new THREE.Vector4(0, 0, 1, 1) },
  /** the land's own shadow, marched through the heightfield toward the key light:
   *  .r = the height a point must clear to see the light, .g = distance to the occluder */
  tTerrainSh: { value: blankF as THREE.Texture },
  uTerrainShOn: { value: 0 },
  uWorld: { value: 4096 },
  uWindDir: { value: new THREE.Vector2(0.8, -0.6).normalize() },
  uWind: { value: 1 },
  /** 1 while rendering the lake's mirror: discard everything below the water plane */
  uClipWater: { value: 0 },
  uFirePos: { value: new THREE.Vector3(0, 0, 0) },
  uFireI: { value: 0 },
  uCloudCover: { value: 0.45 },
  uCloudShadow: { value: 1 },
  /** look: 0 natural lighting … 1 fully banded (cel) lighting */
  uToon: { value: 0 },
  uToonBands: { value: 3 },
  /** look: flattens albedo variation toward the mean (graphic looks) */
  uFlatten: { value: 0 },
  uDetail: { value: 1 },
  /** boot: 0 = the valley still sunk in its own haze … 1 = fully risen (twRiseCut / Composite veil) */
  uRise: { value: 1 },
  /** the main camera, so the mirror pass cuts the same veil line as the frame it reflects into */
  uRiseEye: { value: new THREE.Vector3() },
}
export type Globals = typeof G

/** uniform declarations matching G (prepend to every world shader) */
export const twUniforms = chunk('tw/uniforms', /* glsl */ `
uniform float uTime; uniform float uFrame;
uniform vec3 uSunDir; uniform vec3 uSunColor; uniform vec3 uMoonDir; uniform vec3 uMoonColor; uniform vec3 uNightAmbient;
uniform sampler2D tAmbient; uniform sampler2D tSkyView; uniform sampler2D tTrans; uniform float uViewH; uniform float uMie;
uniform sampler2DShadow tShadow0; uniform sampler2DShadow tShadow1;
uniform mat4 uShadowM0; uniform mat4 uShadowM1; uniform vec2 uShadowTexel; uniform float uShadowOn;
uniform sampler2D tHeight; uniform sampler2D tEco; uniform float uWorld;
uniform sampler2D tAO; uniform sampler2D tTerrainSh; uniform float uTerrainShOn;
uniform sampler2D tTrail; uniform vec4 uTrailRect;
uniform vec2 uWindDir; uniform float uWind; uniform float uClipWater;
uniform vec3 uFirePos; uniform float uFireI;
uniform float uCloudCover; uniform float uCloudShadow;
uniform float uToon; uniform float uToonBands; uniform float uFlatten; uniform float uDetail;
uniform float uRise; uniform vec3 uRiseEye;
// the boot veil: a point's height plus a quarter of its distance (so the far ranges and the summits
// clear first and the valley floor last), torn by slow noise, with the lake and its bed held back
float twVeilKey(vec3 p) {
  float d = length(p.xz - uRiseEye.xz);
  float n = sin(p.x * 0.0041 + p.z * 0.0029) * sin(p.z * 0.0052 - p.x * 0.0021 + uTime * 0.12) * 70.0
          + sin(p.x * 0.013 + p.z * 0.011 + uTime * 0.2) * 22.0;
  return p.y + d * 0.25 + n - 420.0 * step(p.y, 0.05);
}
// the veil line sweeps down fast past the far ranges and slows over the valley floor
float twRiseLine() { float r = 1.0 - uRise; return -800.0 + 6200.0 * r * r; }
`)

/** the cloud deck: coverage on a plane ~1.8 km up, shared by the sky and the cloud shadows */
export const twClouds = chunk('tw/clouds', /* glsl */ `
float twCloudDensity(vec2 p, float t, int oct) {
  p += uWindDir * t * 6.0;
  vec2 q = p * 0.00042;
  float w = slValueNoise2(q * 0.7 + vec2(3.1, 7.7));
  q += (w - 0.5) * 0.9;
  float n = 0.0, a = 0.5, s = 0.0;
  for (int i = 0; i < 6; i++) {
    if (i >= oct) break;
    n += a * slValueNoise2(q); s += a;
    q = mat2(1.6, 1.2, -1.2, 1.6) * q + 11.3; a *= 0.5;
  }
  n /= s;
  float cov = mix(0.72, 0.28, uCloudCover);
  return smoothstep(cov, cov + 0.22, n);
}
float twCloudShadow(vec3 wp) {
  if (uCloudShadow < 0.01 || uSunDir.y < 0.02) return 1.0;
  vec2 p = wp.xz + uSunDir.xz / max(uSunDir.y, 0.08) * (1800.0 - wp.y);
  return 1.0 - twCloudDensity(p, uTime, 3) * 0.72 * uCloudShadow;
}
`, [twUniforms, slValue])

export const twLighting = chunk('tw/lighting', /* glsl */ `
#ifndef TW_TAPS
#define TW_TAPS 10
#endif
#ifndef TW_ID
#define TW_ID 10.0
#endif
#ifndef TW_VERTEX
// the shader layer's G-buffer (Shader.ts): written by twShade into a second colour attachment.
// Only the 3D shader mode binds one; otherwise the write has no buffer and is dropped.
// rg: world normal, octahedral · b: key light (N·L × shadow, sun by day, moon by night) · a: object id
layout(location = 1) out highp vec4 twGB;
// a surface may set its macro normal here before twShade: the layer cuts tone steps from it, so
// bump detail (rock micro-normals) does not shatter a shadow shape into speckle
vec3 twGeoN = vec3(0.0);
vec2 twOct(vec3 n) {
  n /= abs(n.x) + abs(n.y) + abs(n.z);
  vec2 o = n.z >= 0.0 ? n.xy : (1.0 - abs(n.yx)) * vec2(n.x >= 0.0 ? 1.0 : -1.0, n.y >= 0.0 ? 1.0 : -1.0);
  return o * 0.5 + 0.5;
}
#endif
vec3 twAmbient(vec3 n) {
  vec3 up = texelFetch(tAmbient, ivec2(0, 0), 0).rgb;
  vec3 hzTo = texelFetch(tAmbient, ivec2(1, 0), 0).rgb;
  vec3 hzAway = texelFetch(tAmbient, ivec2(2, 0), 0).rgb;
  vec3 side = texelFetch(tAmbient, ivec2(3, 0), 0).rgb;
  vec2 sh = length(uSunDir.xz) > 1e-4 ? normalize(uSunDir.xz) : vec2(0.0, 1.0);
  float hl = length(n.xz);
  float toward = hl > 1e-4 ? dot(n.xz / hl, sh) * 0.5 + 0.5 : 0.5;
  vec3 horiz = side * mix(0.75, 1.25, toward) + (hzTo - hzAway) * (toward - 0.5) * 0.35;
  // the valley floor bounces some sun back up into the shade
  vec3 ground = (uSunColor * max(uSunDir.y, 0.0) * 0.318 + up) * 0.16;
  vec3 a = n.y >= 0.0 ? mix(horiz, up, n.y) : mix(horiz, ground, -n.y);
  vec3 moonAmb = uMoonColor * (0.09 + 0.06 * n.y);
  return max(a, vec3(0.0)) + uNightAmbient * (0.6 + 0.4 * n.y) + moonAmb;
}
/** the land shadowing itself and everything on it: no shadow-map texels, so no acne or stair
 *  steps on grazing slopes; the penumbra widens with distance to the occluding ridge */
float twTerrainShadow(vec3 wp) {
  if (uTerrainShOn < 0.5) return 1.0;
  vec2 uv = wp.xz / uWorld + 0.5;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 1.0;
  vec2 t = texture(tTerrainSh, uv).rg;
  float pen = 0.6 + t.y * 0.0075;
  return smoothstep(-pen, pen, wp.y - t.x + 0.6);
}
float twShadowAt(vec3 wp, vec3 n) {
  float land = twTerrainShadow(wp);
  if (uShadowOn < 0.5 || land <= 0.0) return land;
  float nl = dot(n, uSunDir);
  vec3 c0p = wp + n * (0.05 + 0.25 * (1.0 - abs(nl)));
  vec4 c0 = uShadowM0 * vec4(c0p, 1.0);
  vec3 s0 = c0.xyz;
#ifdef TW_VERTEX
  float rot = 0.0;
#else
  float rot = slIGN(gl_FragCoord.xy) * 6.2831853;
#endif
  float edge0 = max(abs(s0.x - 0.5), abs(s0.y - 0.5));
  float sh1 = 1.0;
  float w0 = 1.0 - smoothstep(0.42, 0.49, edge0);
  if (w0 < 1.0) {
    vec3 c1p = wp + n * (0.6 + 2.0 * (1.0 - abs(nl)));
    vec3 s1 = (uShadowM1 * vec4(c1p, 1.0)).xyz;
    sh1 = slShadowPCF(tShadow1, vec3(s1.xy, s1.z - 0.0006), 1.6, TW_TAPS / 2 + 1, rot);
  }
  float sh0 = 1.0;
  if (w0 > 0.0) sh0 = slShadowPCF(tShadow0, vec3(s0.xy, s0.z - 0.0004), 1.8, TW_TAPS, rot);
  return mix(sh1, sh0, w0) * land;
}
float twToon(float x) {
  if (uToon <= 0.0) return x;
  float b = uToonBands;
  float q = (floor(x * b) + smoothstep(0.42, 0.58, fract(x * b))) / b;
  return mix(x, q, uToon);
}
/** the one lighting function: HDR radiance leaving a surface toward v */
vec3 twShade(vec3 albedo, vec3 n, vec3 v, vec3 wp, float rough, float ao, float trans, float wrap, float specK, float sunVis) {
  vec3 l = uSunDir;
  float nlRaw = dot(n, l);
  float nl = wrap > 0.0 ? slWrapDiffuse(nlRaw, wrap) : max(nlRaw, 0.0);
  nl = twToon(nl * sunVis) ;
  vec3 col = albedo * 0.318 * uSunColor * nl;
  if (trans > 0.0) col += albedo * uSunColor * slTranslucency(n, v, l, 0.35, 5.0, 1.0 - trans) * trans * sunVis * 0.9;
  if (specK > 0.0 && sunVis > 0.0) col += uSunColor * slSpecGGX(n, v, l, rough, vec3(0.04)) * max(nlRaw, 0.0) * sunVis * specK;
  vec3 amb = twAmbient(n);
  col += albedo * amb * ao;
  // moon: a cool directional key
  float ml = max(dot(n, uMoonDir), 0.0);
  col += albedo * 0.318 * uMoonColor * twToon(ml) * (0.5 + 0.5 * sunVis);
  // campfire
  if (uFireI > 0.0) {
    vec3 fd = uFirePos + vec3(0.0, 0.7, 0.0) - wp;
    float d2 = dot(fd, fd);
    float fl = max(dot(n, fd * inversesqrt(d2)), 0.0) * 0.8 + 0.2 * trans;
    col += albedo * vec3(1.0, 0.42, 0.13) * uFireI * fl / (d2 + 1.0);
  }
#ifndef TW_VERTEX
  vec3 gn = dot(twGeoN, twGeoN) > 0.25 ? twGeoN : n;
  float keyMoon = max(dot(gn, uMoonDir), 0.0) * (0.5 + 0.5 * sunVis) * smoothstep(-0.03, 0.06, uMoonDir.y);
  twGB = vec4(twOct(gn), mix(keyMoon, max(dot(gn, l), 0.0) * sunVis, smoothstep(-0.06, 0.04, uSunDir.y)), TW_ID / 255.0);
#endif
  return col;
}
`, [twUniforms, slDither, slShadow, slFoliage, slBrdf, slHeightfield])

/** sampling helpers for the baked field (height in .r, normal in .gba) */
export const twField = chunk('tw/field', /* glsl */ `
vec4 twField(vec2 xz) { return slFieldBilinear(tHeight, xz, uWorld); }
/** metres past the nearest trail's tread edge plus 0.6 (so < 0.6 is the tread); 99 far from any */
float twTrail(vec2 xz) {
  vec2 uv = (xz - uTrailRect.xy) / uTrailRect.zw;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return 99.0;
  float r = texture(tTrail, uv).r;
  return r * 6.375 - 1.6 + step(0.999, r) * 92.0;
}
/** the whole trail sample: x edge distance as twTrail, y wear (0 a faint path … 1 trodden bare),
 *  z grade along the path (rise over run), w distance to the centreline (m); the tread's half-width
 *  is w − x + 0.6 */
vec4 twTrailX(vec2 xz) {
  vec2 uv = (xz - uTrailRect.xy) / uTrailRect.zw;
  if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) return vec4(99.0, 0.0, 0.0, 99.0);
  vec4 t = texture(tTrail, uv);
  float far = step(0.999, t.r) * 92.0;
  return vec4(t.r * 6.375 - 1.6 + far, t.g, t.b * 0.6, t.a * 6.375 + far);
}
/** the footpath as every ground shader draws it, so turf, grass blades and looks agree:
 *  x metres past a broken, organic tread edge (< 0 on the tread; the line wanders and frays more
 *  where the path is faint), y wear, z grade, w the place across the tread (0 centreline … 1 edge).
 *  \`fine\` (0..1) fades the small fraying for distant or filtered callers. */
vec4 twTread(vec2 xz, float fine) {
  vec4 t = twTrailX(xz);
  if (t.x > 8.0) return vec4(t.x, 0.0, 0.0, 9.0);
  float hw = max(t.w - t.x + 0.6, 0.3);
  float n = slValueNoise2(xz * 0.62 + 3.7) * 0.6 + mix(0.5, slValueNoise2(xz * 2.4 + 1.1), fine) * 0.4;
  float e = t.x - 0.6 + (n - 0.5) * (0.5 + 0.6 * (1.0 - t.y));
  return vec4(e, t.y, t.z, t.w / hw);
}
/** plant cover surviving on the tread (0 bare … 1 sward): a grass crown down the middle of a
 *  faint path, and tufts colonising its quieter stretches. Zero off the tread. */
float twTreadGreen(vec2 xz, vec4 tt) {
  if (tt.x > 0.5) return 0.0;
  float faint = 1.0 - smoothstep(0.22, 0.55, tt.y);
  float crown = (1.0 - smoothstep(0.1, 0.32, tt.w)) * faint * smoothstep(0.38, 0.62, slValueNoise2(xz * 0.18 + 11.0));
  float tuft = smoothstep(0.68, 0.86, slValueNoise2(xz * 1.25 + 5.0)) * (1.0 - smoothstep(0.35, 0.8, tt.y)) * smoothstep(0.25, 0.75, tt.w);
  return max(crown, tuft * 0.8);
}
vec4 twEco(vec2 xz) { return texture(tEco, xz / uWorld + 0.5); }
`, [twUniforms, slHeightfield, slValue])

/** discards the underwater half of the world while the lake's mirror is drawn */
/** prefix for vertex shaders that share a fragment-side chunk library */
export const TW_VERT = '#define TW_VERTEX\n'

export const twClip = /* glsl */ `if (uClipWater > 0.5 && vWorld.y < -0.05) discard;
  if (uRise < 1.0 && twVeilKey(vWorld) < twRiseLine()) discard;`

/** shares the G uniform objects (not copies) with a material's own uniforms */
export function withGlobals<T extends Record<string, THREE.IUniform>>(own: T): T & Globals {
  return Object.assign({}, G, own) as T & Globals
}
