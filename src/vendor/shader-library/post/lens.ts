// @vendored _OS/lib/shader-library/post/lens.ts v1.2.0 sha:d605998c7185 — edit the source, then npm run sync:shaders
/**
 * sl: post/lens — what a lens adds: radial god rays from an occlusion mask, lateral chromatic
 * aberration, and the NaN/Inf guard every HDR chain needs before bloom.
 *
 * Provenance: radial light scattering per Mitchell, "Volumetric Light Scattering as a
 *   Post-Process" (GPU Gems 3, ch. 13), with IGN jitter instead of more samples. The HDR guard
 *   is ported from Look Dev by Opus 5.5 (scene/Post.tsx: borrow finite neighbours, then cap so
 *   no single texel can carry a flare). Chromatic aberration is new.
 * Inputs: samplers and uv; the light's screen position for god rays. Uniforms: none.
 * Cost: slGodRays = samples fetches (32–48 at half res); slChromatic 3 fetches; slSanitizeHDR
 *   1 fetch, 4 more only on bad pixels.
 */
import { chunk } from '../core'

export const slLens = chunk('post/lens', /* glsl */ `
vec3 slGodRays(sampler2D occl, vec2 uv, vec2 lightUv, int samples, float density, float decay, float jitter) {
  vec2 d = (uv - lightUv) * density / float(samples);
  vec2 p = uv - d * jitter;
  float w = 1.0;
  vec3 acc = vec3(0.0);
  for (int i = 0; i < 64; i++) {
    if (i >= samples) break;
    acc += texture(occl, p).rgb * w;
    w *= decay;
    p -= d;
  }
  return acc / float(samples);
}
vec3 slChromatic(sampler2D t, vec2 uv, float amount) {
  vec2 d = (uv - 0.5) * amount;
  return vec3(texture(t, uv + d).r, texture(t, uv).g, texture(t, uv - d).b);
}
vec4 slSanitizeHDR(sampler2D t, vec2 uv, float cap) {
  vec4 s = texture(t, uv);
  if (any(isnan(s.rgb)) || any(isinf(s.rgb))) {
    vec2 px = 1.0 / vec2(textureSize(t, 0));
    vec3 acc = vec3(0.0); float w = 0.0;
    for (int k = 0; k < 4; k++) {
      vec2 o = vec2(k == 0 ? px.x : k == 1 ? -px.x : 0.0, k == 2 ? px.y : k == 3 ? -px.y : 0.0);
      vec3 c = texture(t, uv + o).rgb;
      if (!any(isnan(c)) && !any(isinf(c))) { acc += c; w += 1.0; }
    }
    s.rgb = w > 0.0 ? acc / w : vec3(0.0);
  }
  s.rgb *= min(1.0, cap / max(max(s.r, max(s.g, s.b)), 1e-4));
  return s;
}
`)
