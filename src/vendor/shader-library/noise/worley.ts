// @vendored _OS/lib/shader-library/noise/worley.ts v1.2.0 sha:7712cd3923bc — edit the source, then npm run sync:shaders
/**
 * sl: noise/worley — cellular (Worley) noise, F1 and F2 distances in 2D, F1 in 3D.
 *
 * Provenance: new (Worley 1996, "A Cellular Texture Basis Function"; 3×3 / 3×3×3 search).
 * Inputs: jitter 0..1 (0 = square grid, 1 = fully random). Uniforms: none.
 * Cost: 2D 9 hashes, 3D 27 hashes. Use 3D sparingly (clouds bake, not per pixel at 4K).
 * Range: distances in cell units; F1 ≈ [0, 1.1], F2 ≈ [0, 1.4]. slWorley2 also returns the
 *   winning cell's hash in .z (a free per-cell random: stones, cracks, leaf ids).
 */
import { chunk } from '../core'
import { slHash } from './hash'

export const slWorley = chunk('noise/worley', /* glsl */ `
vec3 slWorley2(vec2 p, float jitter) {
  vec2 i = floor(p), f = fract(p);
  float f1 = 8.0, f2 = 8.0, id = 0.0;
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec2 o = slHash22(i + g) * jitter + 0.5 * (1.0 - jitter);
    float d = length(g + o - f);
    if (d < f1) { f2 = f1; f1 = d; id = slHash12(i + g + 0.37); }
    else if (d < f2) { f2 = d; }
  }
  return vec3(f1, f2, id);
}
float slWorley3(vec3 p, float jitter) {
  vec3 i = floor(p), f = fract(p);
  float f1 = 8.0;
  for (int z = -1; z <= 1; z++)
  for (int y = -1; y <= 1; y++)
  for (int x = -1; x <= 1; x++) {
    vec3 g = vec3(float(x), float(y), float(z));
    vec3 o = slHash33(i + g) * jitter + 0.5 * (1.0 - jitter);
    f1 = min(f1, length(g + o - f));
  }
  return f1;
}
`, [slHash])
