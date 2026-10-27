// @vendored _OS/lib/shader-library/lighting/foliage.ts v1.0.0 sha:894e170b1aa8 — edit the source, then npm run sync:shaders
/**
 * sl: lighting/foliage — thin-leaf lighting: wrapped diffuse, back-lit translucency and a
 * soft sheen, the three things that make a canopy glow instead of reading as green plastic.
 *
 * Provenance: new. Wrap lighting per Green, "Real-Time Approximations to Subsurface
 *   Scattering" (GPU Gems 1, ch. 16); translucency per Barré-Brisebois & Bouchard,
 *   "Approximating Translucency for a Fast, Cheap and Convincing Subsurface Scattering Look"
 *   (GDC 2011), with the view-dependent distortion term.
 * Inputs: n (two-sided: flip to the eye's side first), v, l, thickness 0..1 (1 = opaque).
 *   Uniforms: none.
 * Cost: ≈ 15 ALU per light.
 */
import { chunk } from '../core'

export const slFoliage = chunk('lighting/foliage', /* glsl */ `
/** diffuse that wraps past the terminator by w (0 = Lambert, 0.5 = soft leaf) */
float slWrapDiffuse(float nl, float w) { return max((nl + w) / ((1.0 + w) * (1.0 + w)), 0.0); }
/** light transmitted through a leaf toward the eye: strongest looking into the sun */
float slTranslucency(vec3 n, vec3 v, vec3 l, float distortion, float power, float thickness) {
  vec3 lt = normalize(l + n * distortion);
  float back = pow(clamp(dot(v, -lt), 0.0, 1.0), power);
  return back * (1.0 - thickness);
}
/** a cloth-like rim for fuzzy needles and leaf hairs */
float slSheen(vec3 n, vec3 v, float power) { return pow(1.0 - abs(dot(n, v)), power); }
/** turn a two-sided normal toward the viewer */
vec3 slFaceForward(vec3 n, vec3 v) { return dot(n, v) < 0.0 ? -n : n; }
`)
