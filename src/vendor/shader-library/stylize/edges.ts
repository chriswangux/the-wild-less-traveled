// @vendored _OS/lib/shader-library/stylize/edges.ts v1.2.0 sha:ecaf3022af1c — edit the source, then npm run sync:shaders
/**
 * sl: stylize/edges — screen-space line extraction from depth and normals, and a generalized
 * Kuwahara painterly filter.
 *
 * Provenance: new. Depth edges compare log depth so far ridgelines still draw (Sobel on linear
 *   depth only catches the foreground); normal edges use Roberts cross on normals. Kuwahara is
 *   the 4-sector anisotropy-free variant (Kyprianidis et al., "Image and Video Abstraction by
 *   Anisotropic Kuwahara Filtering", 2009, simplified to quadrants).
 * Inputs: linear view depth sampler (r = metres) or hardware depth plus near/far; normal sampler
 *   (rgb = n*0.5+0.5). Uniforms: none.
 * Cost: slDepthEdge 9 fetches; slNormalEdge 4; slKuwahara (2r+1)² fetches — keep r ≤ 3.
 */
import { chunk } from '../core'

export const slEdges = chunk('stylize/edges', /* glsl */ `
/** depth discontinuity, 0..1: sensitivity in log-depth units (≈ 0.05–0.2) */
float slDepthEdge(sampler2D linDepth, vec2 uv, vec2 tx, float sensitivity) {
  float c = log2(max(texture(linDepth, uv).r, 1e-3));
  float g = 0.0;
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    if (i == 0 && j == 0) continue;
    float s = log2(max(texture(linDepth, uv + vec2(float(i), float(j)) * tx).r, 1e-3));
    g = max(g, s - c);
  }
  return smoothstep(sensitivity, sensitivity * 2.5, g);
}
float slNormalEdge(sampler2D nrm, vec2 uv, vec2 tx, float sensitivity) {
  vec3 a = texture(nrm, uv + vec2(-tx.x, tx.y)).rgb, b = texture(nrm, uv + vec2(tx.x, -tx.y)).rgb;
  vec3 c = texture(nrm, uv + tx).rgb, d = texture(nrm, uv - tx).rgb;
  float e = length(a - b) + length(c - d);
  return smoothstep(sensitivity, sensitivity * 2.0, e);
}
/** 4-quadrant Kuwahara: the mean of the least-varied quadrant; flattens texture into brushwork */
vec3 slKuwahara(sampler2D t, vec2 uv, vec2 tx, int r) {
  vec3 m[4]; vec3 s[4];
  for (int k = 0; k < 4; k++) { m[k] = vec3(0.0); s[k] = vec3(0.0); }
  float n = float((r + 1) * (r + 1));
  for (int j = -3; j <= 3; j++) {
    if (abs(j) > r) continue;
    for (int i = -3; i <= 3; i++) {
      if (abs(i) > r) continue;
      vec3 c = texture(t, uv + vec2(float(i), float(j)) * tx).rgb;
      vec3 c2 = c * c;
      if (i <= 0 && j <= 0) { m[0] += c; s[0] += c2; }
      if (i >= 0 && j <= 0) { m[1] += c; s[1] += c2; }
      if (i <= 0 && j >= 0) { m[2] += c; s[2] += c2; }
      if (i >= 0 && j >= 0) { m[3] += c; s[3] += c2; }
    }
  }
  float best = 1e9; vec3 outc = vec3(0.0);
  for (int k = 0; k < 4; k++) {
    vec3 mu = m[k] / n;
    vec3 v = abs(s[k] / n - mu * mu);
    float sv = v.r + v.g + v.b;
    if (sv < best) { best = sv; outc = mu; }
  }
  return outc;
}
`)
