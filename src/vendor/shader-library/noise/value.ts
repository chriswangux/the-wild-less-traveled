// @vendored _OS/lib/shader-library/noise/value.ts v1.2.0 sha:7481562d0646 — edit the source, then npm run sync:shaders
/**
 * sl: noise/value — lattice value noise in 2D and 3D, with analytic derivatives in 2D.
 *
 * Provenance: new. The derivative form follows Inigo Quilez, "Value noise derivatives" (article,
 *   2008); slValueNoise3x3 is HumanStyler.tsx's hsNoise3 (Look Dev by Opus 5.5): three
 *   independent channels from one lattice walk, a third of the cost of three calls.
 * Inputs: none. Uniforms: none.
 * Cost: 2D 4 hashes, 3D 8 hashes (+ quintic fade). The derivative variant is the same price.
 * Range: slValueNoise2/3 → [0,1]; slValueNoiseD2 → x in [-1,1], yz = d/dp.
 */
import { chunk } from '../core'
import { slHash } from './hash'

export const slValue = chunk('noise/value', /* glsl */ `
float slValueNoise2(vec2 x) {
  vec2 i = floor(x), f = fract(x);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = slHash12(i), b = slHash12(i + vec2(1.0, 0.0));
  float c = slHash12(i + vec2(0.0, 1.0)), d = slHash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
/** value in x ([-1,1]), analytic gradient in yz. Quintic fade so the gradient is C1. */
vec3 slValueNoiseD2(vec2 x) {
  vec2 i = floor(x), f = fract(x);
  vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  vec2 du = 30.0 * f * f * (f * (f - 2.0) + 1.0);
  float a = slHash12(i), b = slHash12(i + vec2(1.0, 0.0));
  float c = slHash12(i + vec2(0.0, 1.0)), d = slHash12(i + vec2(1.0, 1.0));
  float k1 = b - a, k2 = c - a, k4 = a - b - c + d;
  return vec3(-1.0 + 2.0 * (a + k1 * u.x + k2 * u.y + k4 * u.x * u.y),
              2.0 * du * vec2(k1 + k4 * u.y, k2 + k4 * u.x));
}
float slValueNoise3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(slHash13(i), slHash13(i + vec3(1, 0, 0)), f.x),
                 mix(slHash13(i + vec3(0, 1, 0)), slHash13(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(slHash13(i + vec3(0, 0, 1)), slHash13(i + vec3(1, 0, 1)), f.x),
                 mix(slHash13(i + vec3(0, 1, 1)), slHash13(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
vec3 slValueNoise3x3(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(slHash33(i), slHash33(i + vec3(1, 0, 0)), f.x),
                 mix(slHash33(i + vec3(0, 1, 0)), slHash33(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(slHash33(i + vec3(0, 0, 1)), slHash33(i + vec3(1, 0, 1)), f.x),
                 mix(slHash33(i + vec3(0, 1, 1)), slHash33(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
`, [slHash])
