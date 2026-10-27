// @vendored _OS/lib/shader-library/lighting/brdf.ts v1.0.0 sha:3ddf123611f7 — edit the source, then npm run sync:shaders
/**
 * sl: lighting/brdf — the microfacet specular and diffuse terms for opaque dielectrics.
 *
 * Provenance: new. GGX/Trowbridge-Reitz NDF (Walter et al. 2007), height-correlated Smith
 *   visibility (Heitz 2014, the Filament form), Schlick Fresnel, Burley 2012 diffuse.
 * Inputs: unit vectors n, v, l (world or view, but the same space); roughness is perceptual
 *   (squared internally). Uniforms: none.
 * Cost: slSpecGGX ≈ 20 ALU; slDiffuseBurley ≈ 12 ALU (Lambert 1/π if you need it cheaper).
 * Output: BRDF × N·L — multiply by light radiance.
 */
import { chunk } from '../core'

export const slBrdf = chunk('lighting/brdf', /* glsl */ `
float slD_GGX(float nh, float a) {
  float a2 = a * a;
  float d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265 * d * d + 1e-7);
}
float slV_SmithGGXCorrelated(float nv, float nl, float a) {
  float a2 = a * a;
  float gv = nl * sqrt(nv * nv * (1.0 - a2) + a2);
  float gl = nv * sqrt(nl * nl * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-5);
}
vec3 slF_Schlick(vec3 f0, float vh) { return f0 + (1.0 - f0) * pow(1.0 - vh, 5.0); }
float slF_Schlick1(float f0, float vh) { return f0 + (1.0 - f0) * pow(1.0 - vh, 5.0); }
/** specular lobe × N·L */
vec3 slSpecGGX(vec3 n, vec3 v, vec3 l, float roughness, vec3 f0) {
  vec3 h = normalize(v + l);
  float nl = max(dot(n, l), 0.0), nv = max(dot(n, v), 1e-4), nh = max(dot(n, h), 0.0), vh = max(dot(v, h), 0.0);
  float a = max(roughness * roughness, 0.002);
  return slD_GGX(nh, a) * slV_SmithGGXCorrelated(nv, nl, a) * slF_Schlick(f0, vh) * nl;
}
/** Burley diffuse × N·L (albedo not included) */
float slDiffuseBurley(vec3 n, vec3 v, vec3 l, float roughness) {
  vec3 h = normalize(v + l);
  float nl = max(dot(n, l), 0.0), nv = max(dot(n, v), 1e-4), lh = max(dot(l, h), 0.0);
  float f90 = 0.5 + 2.0 * roughness * lh * lh;
  float fl = 1.0 + (f90 - 1.0) * pow(1.0 - nl, 5.0);
  float fv = 1.0 + (f90 - 1.0) * pow(1.0 - nv, 5.0);
  return fl * fv * nl / 3.14159265;
}
/** split-sum-free environment specular approximation (Karis mobile, 2014) */
vec3 slEnvBRDFApprox(vec3 f0, float roughness, float nv) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r = roughness * c0 + c1;
  float a004 = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  vec2 ab = vec2(-1.04, 1.04) * a004 + r.zw;
  return f0 * ab.x + ab.y;
}
`)
