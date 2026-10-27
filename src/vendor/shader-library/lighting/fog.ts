// @vendored _OS/lib/shader-library/lighting/fog.ts v1.0.0 sha:1bb6cecd5ef9 — edit the source, then npm run sync:shaders
/**
 * sl: lighting/fog — exponential height fog with a closed-form optical depth, and the phase
 * functions that colour its in-scattering toward the light.
 *
 * Provenance: new. Height-fog integral as in Wenzel, "Real-time Atmospheric Effects in Games"
 *   (SIGGRAPH 2006 course) and Unreal's ExponentialHeightFog. The HG phase and its forward
 *   lobe weighting are from Look Dev by Opus 5.5 (scene/Post.tsx, sun shafts: g 0.42, blended
 *   0.8 toward isotropic so side-on shafts keep their weight).
 * Inputs: ro/rd/dist in world units (metres), density at baseY, falloff per metre.
 *   Uniforms: none.
 * Cost: slHeightFog ≈ 2 exp; slHG ≈ 1 pow.
 */
import { chunk } from '../core'

export const slFog = chunk('lighting/fog', /* glsl */ `
/** fraction of the light between ro and ro+rd*dist that the fog replaces, 0..1 */
float slHeightFog(vec3 ro, vec3 rd, float dist, float density, float falloff, float baseY) {
  float a = density * exp(-falloff * (ro.y - baseY));
  float b = falloff * rd.y * dist;
  float od = abs(b) > 1e-4 ? a * dist * (1.0 - exp(-b)) / b : a * dist;
  return 1.0 - exp(-max(od, 0.0));
}
float slHG(float cosT, float g) {
  float g2 = g * g;
  return (1.0 - g2) / (12.566371 * pow(max(1.0 + g2 - 2.0 * g * cosT, 1e-4), 1.5));
}
/** forward-leaning but never milky: HG renormalised toward isotropic (Look Dev's shafts) */
float slHazePhase(float cosT, float g) { return mix(0.0795775, slHG(cosT, g), 0.8) * 0.8 * 12.566371; }
`)
