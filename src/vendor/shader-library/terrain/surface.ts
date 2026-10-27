// @vendored _OS/lib/shader-library/terrain/surface.ts v1.0.0 sha:2b6ab825b8a0 — edit the source, then npm run sync:shaders
/**
 * sl: terrain/surface — the shading side of landscapes: triplanar weights, sedimentary rock
 * strata, height-aware layer blending and slope/altitude/aspect masks.
 *
 * Provenance: new. Triplanar blend per Golus, "Normal Mapping for a Triplanar Shader" (2017),
 *   whiteout-free variant for procedural detail. Height-lerp layer blending per Mittring's
 *   "height blend" (UE material function). Strata: new, warped banding with per-band hue
 *   and hardness so erosion-like ledges read.
 * Inputs: world position p (metres), world normal n. Uniforms: none.
 * Cost: weights ≈ 6 ALU; slStrata ≈ 1 fbm-free value noise + 3 hashes; slHeightBlend ≈ 10 ALU.
 */
import { chunk } from '../core'
import { slValue } from '../noise/value'

export const slTerrain = chunk('terrain/surface', /* glsl */ `
/** triplanar blend weights, sharpened (k ≈ 4–8) and normalised */
vec3 slTriplanarWeights(vec3 n, float k) {
  vec3 w = pow(abs(n), vec3(k));
  return w / max(w.x + w.y + w.z, 1e-5);
}
/** strata: returns (band value 0..1, band id hash 0..1, ledge mask 0..1) for a cliff at height y;
 *  thickness in metres, warp in metres displaces bands along the cliff (folded rock) */
vec3 slStrata(vec3 p, float thickness, float warp) {
  float w = (slValueNoise2(p.xz * 0.004) - 0.5) * warp + (slValueNoise2(p.xz * 0.03 + 7.1) - 0.5) * warp * 0.25;
  float y = (p.y + w) / thickness;
  float id = floor(y);
  float f = fract(y);
  float h = fract(sin(id * 127.1) * 43758.5453);
  float ledge = smoothstep(0.0, 0.12, f) * (1.0 - smoothstep(0.82, 1.0, f));
  return vec3(f, h, ledge);
}
/** blend two layers by weight and per-layer height so the higher material wins at the seam */
float slHeightBlend(float w, float hA, float hB, float depth) {
  float a = hA + (1.0 - w);
  float b = hB + w;
  float m = max(a, b) - depth;
  float ba = max(a - m, 0.0), bb = max(b - m, 0.0);
  return bb / max(ba + bb, 1e-5);
}
/** slope 0 (flat) .. 1 (vertical) from a world normal */
float slSlope(vec3 n) { return 1.0 - clamp(n.y, 0.0, 1.0); }
/** soft altitude band: 1 inside [lo, hi], fading over soft metres */
float slBand(float y, float lo, float hi, float soft) { return smoothstep(lo - soft, lo + soft, y) * (1.0 - smoothstep(hi - soft, hi + soft, y)); }
/** north-facing factor 0..1 (snow lingers, moss grows) for +Z = north */
float slNorthness(vec3 n) { return clamp(n.z / max(length(n.xz), 1e-4), -1.0, 1.0) * 0.5 + 0.5; }
`, [slValue])
