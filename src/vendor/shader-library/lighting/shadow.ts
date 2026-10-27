// @vendored _OS/lib/shader-library/lighting/shadow.ts v1.2.0 sha:344e82176c88 — edit the source, then npm run sync:shaders
/**
 * sl: lighting/shadow — soft shadow-map filtering: hardware-compared PCF over a rotated Vogel
 * disk, with a receiver-plane-free slope bias helper.
 *
 * Provenance: new. Vogel (golden-angle) disk sampling as popularised by Jimenez/Activision;
 *   per-pixel rotation from interleaved gradient noise (noise/dither) turns banding into fine
 *   grain that the grade's grain hides.
 * Inputs: a sampler2DShadow (DepthTexture with compareFunction set), the light-space coord
 *   (xy in 0..1, z the receiver depth), radius in texels, tap count (≤ 16), rotation (radians).
 * Cost: one hardware 2×2 compare per tap. 8 taps is the sweet spot; 12 for hero shots.
 */
import { chunk } from '../core'

export const slShadow = chunk('lighting/shadow', /* glsl */ `
vec2 slVogel(int i, int n, float phi) {
  float r = sqrt((float(i) + 0.5) / float(n));
  float th = float(i) * 2.39996323 + phi;
  return r * vec2(cos(th), sin(th));
}
float slShadowPCF(sampler2DShadow sm, vec3 coord, float radiusTexels, int taps, float rot) {
  if (coord.x <= 0.0 || coord.x >= 1.0 || coord.y <= 0.0 || coord.y >= 1.0 || coord.z >= 1.0) return 1.0;
  vec2 texel = 1.0 / vec2(textureSize(sm, 0));
  float s = 0.0;
  for (int i = 0; i < 16; i++) {
    if (i >= taps) break;
    vec2 o = slVogel(i, taps, rot) * radiusTexels * texel;
    s += texture(sm, vec3(coord.xy + o, coord.z));
  }
  return s / float(taps);
}
/** normal-offset + slope-scaled bias in world units for a light with direction l */
float slShadowBias(vec3 n, vec3 l, float base, float slope) {
  float nl = clamp(dot(n, l), 0.0, 1.0);
  return base + slope * sqrt(1.0 - nl * nl) / max(nl, 0.05);
}
`)
