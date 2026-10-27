// @vendored _OS/lib/shader-library/noise/hash.ts v1.2.0 sha:d79073b64dc5 — edit the source, then npm run sync:shaders
/**
 * sl: noise/hash — sine-free hashes for lattice noise, scatter and dither seeds.
 *
 * Provenance: new implementation of Dave Hoskins' "Hash without Sine" (MIT, shadertoy 4djSRW);
 *   slPcg3d is Jarzynski & Olano 2020, "Hash Functions for GPU Rendering" (JCGT), pcg3d.
 *   HumanStyler.tsx (Look Dev by Opus 5.5) uses the same 0.1031 family for hsHash3.
 * Inputs: none. Uniforms: none.
 * Cost: slHash* ≈ 6–10 ALU. slPcg3d ≈ 14 integer ops; use it when coordinates exceed ~1e4
 *   (the float hashes lose precision there and start to show lattice streaks).
 * Range: all float hashes return [0,1).
 */
import { chunk } from '../core'

export const slHash = chunk('noise/hash', /* glsl */ `
float slHash11(float p) { p = fract(p * 0.1031); p *= p + 33.33; p *= p + p; return fract(p); }
float slHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float slHash13(vec3 p3) {
  p3 = fract(p3 * 0.1031);
  p3 += dot(p3, p3.zyx + 31.32);
  return fract((p3.x + p3.y) * p3.z);
}
vec2 slHash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}
vec3 slHash32(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yzz) * p3.zyx);
}
vec3 slHash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yxz + 33.33);
  return fract((p3.xxy + p3.yxx) * p3.zyx);
}
uvec3 slPcg3d(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 slHashPcg3(vec3 p) { return vec3(slPcg3d(uvec3(ivec3(floor(p)) + 32768))) * (1.0 / 4294967295.0); }
`)
