// @vendored _OS/lib/shader-library/vegetation/lod.ts v1.0.0 sha:f0125718a2ff — edit the source, then npm run sync:shaders
/**
 * sl: vegetation/lod — popping-free level-of-detail: complementary dithered cross-fades and
 * billboard impostor frame selection.
 *
 * Provenance: new. Dithered LOD fades as shipped in UE4 ("DitheredLODTransition"); impostor
 *   frame blending per Ryan Brucks' octahedral impostors talk, simplified to an azimuth ring
 *   (trees seen from ground level rarely need the poles).
 * Inputs: fade 0..1, pixel coordinate. Uniforms: none.
 * Cost: a Bayer lookup + compare.
 *
 * Use: LOD A draws where slLodKeep(f, pix, false) and LOD B where slLodKeep(f, pix, true): the
 * two masks are exact complements, so every pixel is covered once while f sweeps 0 → 1.
 */
import { chunk } from '../core'
import { slDither } from '../noise/dither'

export const slLod = chunk('vegetation/lod', /* glsl */ `
bool slLodKeep(float fade, vec2 pix, bool incoming) {
  float d = slBayer4(pix);
  return incoming ? d < fade : d >= fade;
}
/** frame A, frame B and blend for a ring of n impostor views; dirLocal points from the plant to
 *  the camera in the plant's frame (y up). Frame 0 looks from +Z, frames go counter-clockwise. */
vec3 slImpostorRing(vec3 dirLocal, float n) {
  float a = atan(dirLocal.x, dirLocal.z);
  float f = fract(a / 6.2831853 + 1.0) * n;
  float fa = floor(f);
  return vec3(mod(fa, n), mod(fa + 1.0, n), f - fa);
}
`, [slDither])
