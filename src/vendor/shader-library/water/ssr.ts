// @vendored _OS/lib/shader-library/water/ssr.ts v1.2.0 sha:56550a49cb8a — edit the source, then npm run sync:shaders
/**
 * sl: water/ssr — screen-space reflections against a linear depth buffer, with a binary
 * refinement and edge/length fades so a missed ray falls back to the sky gracefully.
 *
 * Provenance: new. View-space march with quadratic step distribution and 5-step bisection,
 *   per McGuire & Mara, "Efficient GPU Screen-Space Ray Tracing" (JCGT 2014) — simplified to
 *   view space (no DDA) for planar water, where rays are short and well behaved.
 * Host hook (required): before composing, `#define SL_SSR_VIEWZ(uv)` to return the positive
 *   linear view depth (metres) of the opaque scene at uv.
 * Inputs: origin and direction in view space, the projection matrix, max distance (metres),
 *   step count, thickness (metres), jitter 0..1 (IGN). Uniforms: none.
 * Cost: steps × (1 projection + 1 depth fetch) + 5 refine fetches. 24 steps at half res is ample
 *   for a lake.
 * Returns: vec4(uv, hit 0/1, confidence 0..1).
 */
import { chunk } from '../core'

export const slSSR = chunk('water/ssr', /* glsl */ `
vec2 slProjectUv(mat4 proj, vec3 p) { vec4 c = proj * vec4(p, 1.0); return c.xy / c.w * 0.5 + 0.5; }
vec4 slSSR(vec3 o, vec3 d, mat4 proj, float maxDist, int steps, float thickness, float jitter) {
  float tPrev = 0.0;
  for (int i = 1; i <= 64; i++) {
    if (i > steps) break;
    float s = (float(i) - 1.0 + jitter) / float(steps);
    float t = maxDist * s * s + 0.5;
    vec3 p = o + d * t;
    if (p.z > -0.05) break;
    vec2 uv = slProjectUv(proj, p);
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
    float sceneZ = SL_SSR_VIEWZ(uv);
    float rayZ = -p.z;
    float th = thickness * (1.0 + t * 0.02);
    if (rayZ > sceneZ && rayZ - sceneZ < th) {
      float a = tPrev, b = t;
      for (int k = 0; k < 5; k++) {
        float m = 0.5 * (a + b);
        vec3 pm = o + d * m;
        vec2 um = slProjectUv(proj, pm);
        if (-pm.z > SL_SSR_VIEWZ(um)) b = m; else a = m;
      }
      vec2 hit = slProjectUv(proj, o + d * b);
      vec2 e = smoothstep(vec2(0.0), vec2(0.08), hit) * (1.0 - smoothstep(vec2(0.92), vec2(1.0), hit));
      float conf = e.x * e.y * (1.0 - smoothstep(0.6, 1.0, b / maxDist));
      return vec4(hit, 1.0, conf);
    }
    tPrev = t;
  }
  return vec4(0.0);
}
`)
