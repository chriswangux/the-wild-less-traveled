// @vendored _OS/lib/shader-library/noise/dither.ts v1.0.0 sha:5c394798642d — edit the source, then npm run sync:shaders
/**
 * sl: noise/dither — per-pixel dither sources for ray-march jitter, LOD cross-fades and
 * removing 8-bit banding.
 *
 * Provenance: slIGN is Jorge Jimenez, "Next Generation Post Processing in Call of Duty:
 *   Advanced Warfare" (SIGGRAPH 2014), with the per-frame offset used in Look Dev by Opus 5.5
 *   (scene/Post.tsx, 5.588238). slBayer4 is the standard ordered-dither matrix. slTriDither is
 *   the triangular-PDF dither from Look Dev's grade pass (two hashes, summed).
 * Inputs: pixel coordinate (gl_FragCoord.xy), optional frame index. Uniforms: none.
 * Cost: slIGN 3 ALU; slBayer4 a table lookup; slTriDither 2 hashes.
 * Range: slIGN, slBayer4 → [0,1); slTriDither → (-1,1), triangular.
 */
import { chunk } from '../core'
import { slHash } from './hash'

export const slDither = chunk('noise/dither', /* glsl */ `
float slIGN(vec2 pix) { return fract(52.9829189 * fract(dot(pix, vec2(0.06711056, 0.00583715)))); }
float slIGNFrame(vec2 pix, float frame) { return slIGN(pix + 5.588238 * mod(frame, 64.0)); }
float slBayer4(vec2 pix) {
  ivec2 p = ivec2(mod(pix, 4.0));
  int i = p.x + p.y * 4;
  int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
  return (float(m[i]) + 0.5) / 16.0;
}
float slTriDither(vec2 pix, float frame) {
  float f = mod(frame, 97.0);
  return slHash12(pix + f * 13.17) + slHash12(pix.yx * 1.31 + f * 7.73) - 1.0;
}
`, [slHash])
