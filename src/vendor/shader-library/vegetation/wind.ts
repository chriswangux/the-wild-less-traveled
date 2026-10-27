// @vendored _OS/lib/shader-library/vegetation/wind.ts v1.2.0 sha:f56798d01f7f — edit the source, then npm run sync:shaders
/**
 * sl: vegetation/wind — hierarchical wind for instanced plants: trunk sway, branch bob and
 * leaf flutter, all from absolute time and position so frames are deterministic.
 *
 * Provenance: new, after Sousa, "Vegetation Procedural Animation and Shading in Crysis"
 *   (GPU Gems 3, ch. 16): main bending by height², a detail layer driven by per-vertex weights.
 * Inputs: world position of the vertex, the instance root (world), the vertex height above the
 *   root normalised to the plant (0 root .. 1 crown), per-vertex weights w = (branch phase 0..1,
 *   branch weight 0..1, leaf weight 0..1), wind direction (xz unit) and strength (≈ 0..2),
 *   absolute time in seconds, plant height in metres. Uniforms: none.
 * Cost: ≈ 6 sin + 30 ALU. The same function must run in the shadow-depth pass, or shadows
 *   detach from swaying crowns.
 * Returns: a world-space offset to add to the vertex.
 */
import { chunk } from '../core'

export const slWind = chunk('vegetation/wind', /* glsl */ `
float slGust(vec2 xz, vec2 dir, float t) {
  float along = dot(xz, dir);
  return 0.55 + 0.3 * sin(t * 0.43 - along * 0.018) + 0.15 * sin(t * 1.17 - along * 0.041 + xz.y * 0.013);
}
vec3 slWind(vec3 wp, vec3 root, float hN, vec3 w, vec2 dir, float strength, float t, float plantH) {
  float gust = slGust(root.xz, dir, t) * strength;
  float ph = dot(root.xz, vec2(0.071, 0.113));
  // trunk: a cantilever bends with height², leans downwind and sways around the lean
  float sway = sin(t * 0.9 + ph) * 0.35 + sin(t * 1.63 + ph * 1.7) * 0.15;
  float bend = (gust * 0.6 + sway * gust * 0.5) * hN * hN * plantH * 0.035;
  vec3 off = vec3(dir.x, 0.0, dir.y) * bend;
  off.y -= bend * bend / max(plantH, 1.0) * 0.5;
  // branches: each bobs on its own phase, perpendicular-ish to the wind
  float bph = w.x * 6.2831853 + ph;
  float bob = sin(t * 2.3 + bph) * 0.6 + sin(t * 3.7 + bph * 1.3) * 0.4;
  off += vec3(-dir.y * 0.3, 1.0, dir.x * 0.3) * bob * w.y * gust * 0.12;
  // leaves: fast, small, decorrelated by world position
  float fl = sin(t * 11.0 + dot(wp, vec3(2.3, 1.9, 2.9))) * sin(t * 7.3 + dot(wp, vec3(1.1, 2.7, 0.9)));
  off += vec3(0.6, 1.0, 0.6) * fl * w.z * gust * 0.05;
  return off;
}
`)
