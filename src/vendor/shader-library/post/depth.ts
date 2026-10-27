// @vendored _OS/lib/shader-library/post/depth.ts v1.2.0 sha:bb21e374a9bc — edit the source, then npm run sync:shaders
/**
 * sl: post/depth — depth buffer utilities: linearise, reconstruct view/world positions, and a
 * robust view normal from depth alone (no G-buffer needed).
 *
 * Provenance: new. Normal reconstruction picks the smaller-gradient neighbour on each axis
 *   (after atyuwen, "Accurate Normal Reconstruction from Depth Buffer", 2021), which keeps
 *   silhouettes from smearing into the background.
 * Inputs: hardware depth d in 0..1 (WebGL convention), inverse projection, camera world matrix.
 *   Uniforms: none.
 * Cost: slViewPos 1 mat4×vec4; slNormalFromDepth 5 depth fetches + 5 reconstructions.
 */
import { chunk } from '../core'

export const slDepth = chunk('post/depth', /* glsl */ `
float slLinearizeDepth(float d, float near, float far) {
  float z = d * 2.0 - 1.0;
  return 2.0 * near * far / (far + near - z * (far - near));
}
vec3 slViewPos(vec2 uv, float d, mat4 projInv) {
  vec4 v = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}
vec3 slWorldPos(vec2 uv, float d, mat4 projInv, mat4 camWorld) {
  return (camWorld * vec4(slViewPos(uv, d, projInv), 1.0)).xyz;
}
/** world-space view ray direction through uv */
vec3 slViewRay(vec2 uv, mat4 projInv, mat4 camWorld) {
  vec3 v = slViewPos(uv, 1.0, projInv);
  return normalize((camWorld * vec4(v, 0.0)).xyz);
}
vec3 slNormalFromDepth(sampler2D depth, vec2 uv, vec2 tx, mat4 projInv) {
  float c = texture(depth, uv).r;
  vec3 p = slViewPos(uv, c, projInv);
  vec3 pl = slViewPos(uv - vec2(tx.x, 0.0), texture(depth, uv - vec2(tx.x, 0.0)).r, projInv);
  vec3 pr = slViewPos(uv + vec2(tx.x, 0.0), texture(depth, uv + vec2(tx.x, 0.0)).r, projInv);
  vec3 pd = slViewPos(uv - vec2(0.0, tx.y), texture(depth, uv - vec2(0.0, tx.y)).r, projInv);
  vec3 pu = slViewPos(uv + vec2(0.0, tx.y), texture(depth, uv + vec2(0.0, tx.y)).r, projInv);
  vec3 dx = abs(pr.z - p.z) < abs(p.z - pl.z) ? pr - p : p - pl;
  vec3 dy = abs(pu.z - p.z) < abs(p.z - pd.z) ? pu - p : p - pd;
  return normalize(cross(dx, dy));
}
`)
