// @vendored _OS/lib/shader-library/noise/fbm.ts v1.2.0 sha:5e1b37c50894 — edit the source, then npm run sync:shaders
/**
 * sl: noise/fbm — fractal sums: plain fbm, derivative-damped "eroded" fbm, ridged multifractal,
 * and a two-level domain warp.
 *
 * Provenance: new. slFbmEroded2 follows Inigo Quilez, "Terrain raymarching" / Elevated (2009):
 *   dividing each octave by 1+|Σ∇|² keeps detail on flats and smooths it on slopes, which reads
 *   as weathering. slRidged2 is Musgrave's ridged multifractal (Texturing & Modeling, 3rd ed.).
 *   slWarp2 is Quilez, "Domain warping" (2002).
 * Inputs: octave count as a runtime int (loops early-out at 12). Uniforms: none.
 * Cost: per octave one slValueNoise2 (4 hashes) or slValueNoiseD2. 6 octaves ≈ 24 hashes.
 *   slWarp2 = 3 fbm calls. Bake these into textures for per-pixel use at full screen.
 * Range: slFbm2/3 ≈ [0,1); slFbmEroded2 ≈ [-1,1]; slRidged2 ≈ [0,~1.5].
 */
import { chunk } from '../core'
import { slValue } from './value'

export const slFbm = chunk('noise/fbm', /* glsl */ `
const mat2 SL_ROT2 = mat2(0.80, 0.60, -0.60, 0.80);
const mat3 SL_ROT3 = mat3(0.00, 0.80, 0.60, -0.80, 0.36, -0.48, -0.60, -0.48, 0.64);
float slFbm2(vec2 p, int octaves) {
  float a = 0.5, s = 0.0, n = 0.0;
  for (int i = 0; i < 12; i++) {
    if (i >= octaves) break;
    s += a * slValueNoise2(p); n += a;
    p = SL_ROT2 * p * 2.03 + 17.13;
    a *= 0.5;
  }
  return s / n;
}
float slFbm3(vec3 p, int octaves) {
  float a = 0.5, s = 0.0, n = 0.0;
  for (int i = 0; i < 12; i++) {
    if (i >= octaves) break;
    s += a * slValueNoise3(p); n += a;
    p = SL_ROT3 * p * 2.02 + 11.7;
    a *= 0.5;
  }
  return s / n;
}
float slFbmEroded2(vec2 p, int octaves) {
  float a = 0.0, b = 1.0;
  vec2 d = vec2(0.0);
  for (int i = 0; i < 12; i++) {
    if (i >= octaves) break;
    vec3 n = slValueNoiseD2(p);
    d += n.yz;
    a += b * n.x / (1.0 + dot(d, d));
    b *= 0.5;
    p = SL_ROT2 * p * 2.0;
  }
  return a;
}
float slRidged2(vec2 p, int octaves, float gain) {
  float sum = 0.0, amp = 0.5, w = 1.0;
  for (int i = 0; i < 12; i++) {
    if (i >= octaves) break;
    float n = 1.0 - abs(slValueNoise2(p) * 2.0 - 1.0);
    n *= n;
    sum += n * amp * w;
    w = clamp(n * gain, 0.0, 1.0);
    p = SL_ROT2 * p * 2.07 + 3.1;
    amp *= 0.5;
  }
  return sum;
}
vec2 slWarp2(vec2 p, float amount, int octaves) {
  vec2 q = vec2(slFbm2(p, octaves), slFbm2(p + vec2(5.2, 1.3), octaves));
  vec2 r = vec2(slFbm2(p + 4.0 * q + vec2(1.7, 9.2), octaves), slFbm2(p + 4.0 * q + vec2(8.3, 2.8), octaves));
  return p + amount * (r - 0.5);
}
`, [slValue])
