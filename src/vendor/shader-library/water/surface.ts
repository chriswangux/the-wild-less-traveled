// @vendored _OS/lib/shader-library/water/surface.ts v1.0.0 sha:42111d533039 — edit the source, then npm run sync:shaders
/**
 * sl: water/surface — lake and river optics: an analytic sum-of-waves normal, Beer-Lambert
 * absorption, Fresnel, sun glitter, shoreline foam and rising-fish rings.
 *
 * Provenance: new. Wave dispersion ω = √(g k) per Tessendorf, "Simulating Ocean Water" (2001);
 *   normals from the analytic gradient of a sum of sines (Gerstner without horizontal
 *   displacement — right for lakes, where steepness is small). Glitter is a tight GGX lobe.
 * Inputs: world xz (metres), absolute time t (seconds), wind direction, roughness.
 *   Uniforms: none.
 * Cost: slWaterNormal(8 waves) ≈ 8 sin/cos pairs; slFishRings ≈ 2×4 hashes.
 */
import { chunk } from '../core'
import { slHash } from '../noise/hash'
import { slValue } from '../noise/value'

export const slWater = chunk('water/surface', /* glsl */ `
/** world-space normal of a calm-to-breezy water surface */
vec3 slWaterNormal(vec2 xz, float t, vec2 windDir, float strength) {
  vec2 g = vec2(0.0);
  float wl = 6.0;
  float amp = 0.035 * strength;
  float ang = atan(windDir.y, windDir.x);
  for (int i = 0; i < 8; i++) {
    float fi = float(i);
    float a = ang + (fract(sin(fi * 12.9898) * 43758.5453) - 0.5) * 1.6;
    vec2 d = vec2(cos(a), sin(a));
    float k = 6.2831853 / wl;
    float w = sqrt(9.81 * k);
    float ph = k * dot(d, xz) - w * t + fi * 1.7;
    g += amp * k * d * cos(ph);
    wl *= 0.68; amp *= 0.72;
  }
  // capillary ripples: a little value-noise gradient, finer than any wave above
  vec2 q = xz * 1.9 + windDir * t * 0.6;
  float e = 0.05;
  float n0 = slValueNoise2(q), nx = slValueNoise2(q + vec2(e, 0.0)), nz = slValueNoise2(q + vec2(0.0, e));
  g += vec2(nx - n0, nz - n0) / e * 0.012 * strength;
  return normalize(vec3(-g.x, 1.0, -g.y));
}
/** Beer-Lambert: what survives len metres of water with per-metre absorption sigma */
vec3 slWaterTransmittance(float len, vec3 sigma) { return exp(-sigma * max(len, 0.0)); }
/** Schlick for water/air, F0 = 0.02 */
float slFresnelWater(float nv) { return 0.02 + 0.98 * pow(1.0 - clamp(nv, 0.0, 1.0), 5.0); }
/** sparkles on wave facets turned toward the light: GGX at a tiny roughness, HDR */
float slSunGlitter(vec3 n, vec3 v, vec3 l, float roughness) {
  vec3 h = normalize(v + l);
  float nh = max(dot(n, h), 0.0);
  float a2 = roughness * roughness * roughness * roughness;
  float d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265 * d * d + 1e-7) * max(dot(n, l), 0.0) * 0.25;
}
/** shoreline foam where the water is thin; returns coverage 0..1 */
float slShoreFoam(float thickness, vec2 xz, float t, float width) {
  float band = 1.0 - smoothstep(0.0, width, thickness);
  float lap = 0.5 + 0.5 * sin(thickness / width * 9.0 - t * 1.3);
  float n = slValueNoise2(xz * 0.9 + vec2(t * 0.05, 0.0)) * 0.6 + slValueNoise2(xz * 3.1 - t * 0.08) * 0.4;
  return clamp(band * smoothstep(0.35, 0.75, n * (0.6 + 0.6 * lap)), 0.0, 1.0);
}
/** expanding rings where fish rise: height-gradient perturbation to add to a water normal.
 *  cells of 'cell' metres, each ring lives 'life' seconds; deterministic in (xz, t) */
vec2 slFishRings(vec2 xz, float t, float cell, float life) {
  vec2 id = floor(xz / cell);
  vec2 g = vec2(0.0);
  for (int j = 0; j <= 1; j++) for (int i = 0; i <= 1; i++) {
    vec2 c = id + vec2(float(i), float(j)) - 0.5;
    float h = slHash12(c);
    float epoch = floor(t / life + h * 7.0);
    float on = step(0.72, slHash12(c + epoch * 1.37));
    float age = fract(t / life + h * 7.0) * life;
    vec2 ctr = (c + slHash22(c + epoch)) * cell;
    vec2 d = xz - ctr;
    float r = length(d);
    float front = age * 0.9;
    float ring = exp(-pow((r - front) * 4.0, 2.0)) * exp(-age * 0.55) * on;
    g += ring * sin((r - front) * 22.0) * d / max(r, 1e-3) * 0.6;
  }
  return g;
}
`, [slHash, slValue])
