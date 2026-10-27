// @vendored _OS/lib/shader-library/post/blur.ts v1.2.0 sha:0513501415e6 — edit the source, then npm run sync:shaders
/**
 * sl: post/blur — small separable and dual-filter blurs for soft masks, wash bleeding and
 * cheap glows.
 *
 * Provenance: new. 9-tap Gaussian with linear-sampling offsets (Rákos, "Efficient Gaussian
 *   blur with linear sampling", 2010); dual Kawase per Marius Bjørge (ARM, SIGGRAPH 2015).
 * Inputs: sampler, uv, texel size, direction. Uniforms: none.
 * Cost: slGauss9 5 fetches per direction; slKawaseDown 5, slKawaseUp 8.
 */
import { chunk } from '../core'

export const slBlur = chunk('post/blur', /* glsl */ `
vec4 slGauss9(sampler2D t, vec2 uv, vec2 dirTexel) {
  vec4 c = texture(t, uv) * 0.2270270270;
  vec2 o1 = dirTexel * 1.3846153846, o2 = dirTexel * 3.2307692308;
  c += (texture(t, uv + o1) + texture(t, uv - o1)) * 0.3162162162;
  c += (texture(t, uv + o2) + texture(t, uv - o2)) * 0.0702702703;
  return c;
}
vec4 slKawaseDown(sampler2D t, vec2 uv, vec2 hp) {
  vec4 s = texture(t, uv) * 4.0;
  s += texture(t, uv - hp) + texture(t, uv + hp);
  s += texture(t, uv + vec2(hp.x, -hp.y)) + texture(t, uv - vec2(hp.x, -hp.y));
  return s / 8.0;
}
vec4 slKawaseUp(sampler2D t, vec2 uv, vec2 hp) {
  vec4 s = texture(t, uv + vec2(-hp.x * 2.0, 0.0));
  s += texture(t, uv + vec2(-hp.x, hp.y)) * 2.0;
  s += texture(t, uv + vec2(0.0, hp.y * 2.0));
  s += texture(t, uv + vec2(hp.x, hp.y)) * 2.0;
  s += texture(t, uv + vec2(hp.x * 2.0, 0.0));
  s += texture(t, uv + vec2(hp.x, -hp.y)) * 2.0;
  s += texture(t, uv + vec2(0.0, -hp.y * 2.0));
  s += texture(t, uv + vec2(-hp.x, -hp.y)) * 2.0;
  return s / 12.0;
}
`)
