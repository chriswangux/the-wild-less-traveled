// @vendored _OS/lib/shader-library/terrain/heightfield.ts v1.2.0 sha:8b4581c805b3 — edit the source, then npm run sync:shaders
/**
 * sl: terrain/heightfield — sampling a baked heightfield exactly as the CPU does, with
 * central-difference normals, so instanced scatter (trees, rocks) sits on the GPU surface.
 *
 * Provenance: new.
 * Inputs: a float texture with height in .r (texelFetch: no filtering is assumed, so 32F
 *   textures work without OES_texture_float_linear), world xz, the map's world size and origin.
 *   Uniforms: none (pass samplers and sizes as arguments).
 * Cost: slHeightBilinear 4 texelFetch; slHeightNormal 4 bilinear samples = 16 fetches —
 *   do it in the vertex shader or bake normals into the texture's spare channels.
 * CPU twin: bilinear(x, z) must use the same texel-centre convention: texel i covers
 *   [i, i+1)·cell and its centre is (i + 0.5)·cell − size/2.
 */
import { chunk } from '../core'

export const slHeightfield = chunk('terrain/heightfield', /* glsl */ `
vec4 slFieldBilinear(sampler2D map, vec2 xz, float worldSize) {
  ivec2 res = textureSize(map, 0);
  vec2 g = (xz / worldSize + 0.5) * vec2(res) - 0.5;
  vec2 i = floor(g), f = g - i;
  ivec2 i0 = clamp(ivec2(i), ivec2(0), res - 1);
  ivec2 i1 = clamp(ivec2(i) + 1, ivec2(0), res - 1);
  vec4 a = texelFetch(map, i0, 0), b = texelFetch(map, ivec2(i1.x, i0.y), 0);
  vec4 c = texelFetch(map, ivec2(i0.x, i1.y), 0), d = texelFetch(map, i1, 0);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float slHeightBilinear(sampler2D map, vec2 xz, float worldSize) { return slFieldBilinear(map, xz, worldSize).r; }
vec3 slHeightNormal(sampler2D map, vec2 xz, float worldSize, float eps) {
  float hl = slHeightBilinear(map, xz - vec2(eps, 0.0), worldSize);
  float hr = slHeightBilinear(map, xz + vec2(eps, 0.0), worldSize);
  float hd = slHeightBilinear(map, xz - vec2(0.0, eps), worldSize);
  float hu = slHeightBilinear(map, xz + vec2(0.0, eps), worldSize);
  return normalize(vec3(hl - hr, 2.0 * eps, hd - hu));
}
`)
