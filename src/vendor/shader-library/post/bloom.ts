// @vendored _OS/lib/shader-library/post/bloom.ts v1.0.0 sha:2bf95f912440 — edit the source, then npm run sync:shaders
/**
 * sl: post/bloom — the physically based bloom mip chain: a 13-tap downsample with a Karis
 * average on the first level (no fireflies), and a 9-tap tent upsample.
 *
 * Provenance: new, per Jorge Jimenez, "Next Generation Post Processing in Call of Duty:
 *   Advanced Warfare" (SIGGRAPH 2014). Look Dev by Opus 5.5 keeps bloom tight (threshold
 *   ≈ 1.4 in scene-referred units); a soft knee replaces the hard cut here.
 * Inputs: the previous level, uv, its texel size. Uniforms: none.
 * Cost: 13 fetches down, 9 up, per level; 6 levels from half res ≈ 0.25 ms at 1440×900.
 */
import { chunk } from '../core'

export const slBloom = chunk('post/bloom', /* glsl */ `
vec3 sl_karis(vec3 a, vec3 b, vec3 c, vec3 d) {
  float wa = 1.0 / (1.0 + dot(a, vec3(0.2126, 0.7152, 0.0722)));
  float wb = 1.0 / (1.0 + dot(b, vec3(0.2126, 0.7152, 0.0722)));
  float wc = 1.0 / (1.0 + dot(c, vec3(0.2126, 0.7152, 0.0722)));
  float wd = 1.0 / (1.0 + dot(d, vec3(0.2126, 0.7152, 0.0722)));
  return (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
}
vec3 slBloomDown13(sampler2D t, vec2 uv, vec2 tx, bool karis) {
  vec3 a = texture(t, uv + tx * vec2(-2.0, 2.0)).rgb, b = texture(t, uv + tx * vec2(0.0, 2.0)).rgb, c = texture(t, uv + tx * vec2(2.0, 2.0)).rgb;
  vec3 d = texture(t, uv + tx * vec2(-2.0, 0.0)).rgb, e = texture(t, uv).rgb, f = texture(t, uv + tx * vec2(2.0, 0.0)).rgb;
  vec3 g = texture(t, uv + tx * vec2(-2.0, -2.0)).rgb, h = texture(t, uv + tx * vec2(0.0, -2.0)).rgb, i = texture(t, uv + tx * vec2(2.0, -2.0)).rgb;
  vec3 j = texture(t, uv + tx * vec2(-1.0, 1.0)).rgb, k = texture(t, uv + tx * vec2(1.0, 1.0)).rgb;
  vec3 l = texture(t, uv + tx * vec2(-1.0, -1.0)).rgb, m = texture(t, uv + tx * vec2(1.0, -1.0)).rgb;
  if (karis) {
    return sl_karis(j, k, l, m) * 0.5 + sl_karis(a, b, d, e) * 0.125 + sl_karis(b, c, e, f) * 0.125
         + sl_karis(d, e, g, h) * 0.125 + sl_karis(e, f, h, i) * 0.125;
  }
  return e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
}
vec3 slBloomUpTent(sampler2D t, vec2 uv, vec2 tx, float radius) {
  vec2 d = tx * radius;
  vec3 s = texture(t, uv + vec2(-d.x, d.y)).rgb + texture(t, uv + vec2(d.x, d.y)).rgb
         + texture(t, uv + vec2(-d.x, -d.y)).rgb + texture(t, uv + vec2(d.x, -d.y)).rgb;
  s += 2.0 * (texture(t, uv + vec2(0.0, d.y)).rgb + texture(t, uv + vec2(0.0, -d.y)).rgb
            + texture(t, uv + vec2(d.x, 0.0)).rgb + texture(t, uv + vec2(-d.x, 0.0)).rgb);
  s += 4.0 * texture(t, uv).rgb;
  return s / 16.0;
}
/** soft-knee prefilter: what part of a pixel blooms, threshold/knee in scene-referred units */
vec3 slBloomPrefilter(vec3 c, float threshold, float knee) {
  float br = max(c.r, max(c.g, c.b));
  float rq = clamp(br - threshold + knee, 0.0, 2.0 * knee);
  rq = rq * rq / (4.0 * knee + 1e-5);
  return c * max(rq, br - threshold) / max(br, 1e-5);
}
`)
