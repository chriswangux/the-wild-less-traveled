// @vendored _OS/lib/shader-library/post/grade.ts v1.0.0 sha:58d5ec613568 — edit the source, then npm run sync:shaders
/**
 * sl: post/grade — the finishing grade: print-like contrast S, lift/gain toward coloured
 * blacks and whites, saturation, white balance, split toning, vignette and film grain.
 *
 * Provenance: contrast/lift/gain/saturation/vignette/grain are ported from Look Dev by Opus 5.5
 *   (scene/Post.tsx, the grade pass); white balance is new (a von Kries-style scale along the
 *   Planckian-ish blue↔amber axis); split toning is new.
 * Colour space: display-referred, after tonemapping, before sRGB encoding. Uniforms: none.
 * Cost: ≈ 30 ALU + 2 hashes for grain.
 */
import { chunk } from '../core'
import { slDither } from '../noise/dither'

export const slGrade = chunk('post/grade', /* glsl */ `
vec3 slContrastS(vec3 c, float amount) { return mix(c, c * c * (3.0 - 2.0 * c), amount); }
vec3 slLiftGain(vec3 c, vec3 lift, vec3 gain) { return lift + c * (gain - lift); }
vec3 slSaturation(vec3 c, float s) { float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); return mix(vec3(l), c, s); }
/** temperature −1 (cool) .. 1 (warm), tint −1 (green) .. 1 (magenta) */
vec3 slWhiteBalance(vec3 c, float temperature, float tint) {
  vec3 k = vec3(1.0 + 0.10 * temperature, 1.0 - 0.10 * tint, 1.0 - 0.14 * temperature);
  return c * k / dot(k, vec3(0.2126, 0.7152, 0.0722));
}
/** shadows toward one hue, highlights toward another, balance −1..1 */
vec3 slSplitTone(vec3 c, vec3 shadowTint, vec3 highTint, float amount, float balance) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float w = smoothstep(-0.2, 1.2, l + balance * 0.5);
  vec3 tint = mix(shadowTint, highTint, w);
  return mix(c, c * tint * 2.0, amount * (1.0 - abs(l * 2.0 - 1.0) * 0.5));
}
float slVignette(vec2 uv, float aspect, float amount) {
  vec2 q = uv - 0.5; q.x *= aspect;
  return 1.0 - amount * smoothstep(0.25, 1.05, length(q));
}
/** luminance-shaped triangular grain, strength in display units (≈ 0.02 is filmic) */
vec3 slGrain(vec3 c, vec2 pix, float frame, float strength) {
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  return c + slTriDither(pix, frame) * strength * (1.0 - 0.55 * l);
}
`, [slDither])
