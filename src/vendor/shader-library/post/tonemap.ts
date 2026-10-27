// @vendored _OS/lib/shader-library/post/tonemap.ts v1.2.0 sha:0e2f81060c9a — edit the source, then npm run sync:shaders
/**
 * sl: post/tonemap — scene-referred HDR to display: ACES (fitted), AgX, Khronos PBR Neutral,
 * and the sRGB transfer function for writing to a canvas yourself.
 *
 * Provenance: new transcriptions. ACES fit by Stephen Hill (BakingLab, MIT); AgX polynomial
 *   approximation by Benjamin Wrensch (2023, MIT) of Troy Sobotka's AgX; PBR Neutral per the
 *   Khronos specification (2024). Look Dev by Opus 5.5 uses ACES before its grade.
 * Colour space: input linear Rec.709 HDR (exposure already applied); output linear display
 *   values 0..1 — call slLinearToSRGB last when writing to the default framebuffer.
 * Uniforms: none. Cost: ≈ 15–30 ALU each.
 */
import { chunk } from '../core'

export const slTonemap = chunk('post/tonemap', /* glsl */ `
vec3 slAcesFitted(vec3 c) {
  const mat3 inM = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 outM = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = inM * c;
  vec3 a = c * (c + 0.0245786) - 0.000090537;
  vec3 b = c * (0.983729 * c + 0.4329510) + 0.238081;
  return clamp(outM * (a / b), 0.0, 1.0);
}
vec3 sl_agxContrast(vec3 x) {
  vec3 x2 = x * x, x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
/** AgX base; 'punch' 0..1 adds the "golden"/"punchy" look's saturation */
vec3 slAgX(vec3 c, float punch) {
  const mat3 inM = mat3(0.842479062253094, 0.0423282422610123, 0.0423756549057051,
                        0.0784335999999992, 0.878468636469772, 0.0784336,
                        0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  const mat3 outM = mat3(1.19687900512017, -0.0528968517574562, -0.0529716355144438,
                         -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
                         -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  const float lo = -12.47393, hi = 4.026069;
  c = inM * max(c, vec3(1e-10));
  c = clamp(log2(c), lo, hi);
  c = sl_agxContrast((c - lo) / (hi - lo));
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = l + (1.0 + 0.35 * punch) * (c - l);
  c = pow(max(c, 0.0), vec3(1.0 + 0.1 * punch));
  return clamp(pow(max(outM * c, 0.0), vec3(2.2)), 0.0, 1.0);
}
vec3 slNeutral(vec3 c) {
  const float start = 0.76, desat = 0.15;
  float x = min(c.r, min(c.g, c.b));
  float off = x < 0.08 ? x - 6.25 * x * x : 0.04;
  c -= off;
  float peak = max(c.r, max(c.g, c.b));
  if (peak < start) return c;
  const float d = 1.0 - start;
  float np = 1.0 - d * d / (peak + d - start);
  c *= np / peak;
  float g = 1.0 - 1.0 / (desat * (peak - np) + 1.0);
  return mix(c, vec3(np), g);
}
vec3 slLinearToSRGB(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, 12.92 * c, step(c, vec3(0.0031308)));
}
vec3 slSRGBToLinear(vec3 c) {
  return mix(pow((c + 0.055) / 1.055, vec3(2.4)), c / 12.92, step(c, vec3(0.04045)));
}
float slLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`)
