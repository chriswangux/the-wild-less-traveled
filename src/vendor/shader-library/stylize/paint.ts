// @vendored _OS/lib/shader-library/stylize/paint.ts v1.0.0 sha:9b311c54a2d4 — edit the source, then npm run sync:shaders
/**
 * sl: stylize/paint — paint and print media: watercolour (granulation, edge darkening, pooling,
 * wet bleed), gouache-style toon ramps, posterisation and palette mapping.
 *
 * Provenance: new. Watercolour terms follow Bousseau et al., "Interactive watercolor rendering
 *   with temporal coherence and abstraction" (NPAR 2006) — pigment density modulation
 *   C' = C(1 − (1 − C)(d − 1)) — and Montesdeoca et al. (MNPR, 2017–18) for edge darkening.
 * Inputs: colour in display space (after tonemap) unless noted; p in CSS px.
 * Uniforms: none. Cost: slGranulation 2 noise lookups; rest ≈ ALU only.
 */
import { chunk } from '../core'
import { slValue } from '../noise/value'

export const slPaint = chunk('stylize/paint', /* glsl */ `
/** pigment density: d > 1 deepens, d < 1 thins toward paper (Bousseau 2006) */
vec3 slPigmentDensity(vec3 c, float d) { return clamp(c * (1.0 - (1.0 - c) * (d - 1.0)), 0.0, 1.0); }
/** pigment settling into paper's grain: returns a density multiplier around 1 */
float slGranulation(vec2 p, float amount) {
  float g = slValueNoise2(p * 0.35) * 0.6 + slValueNoise2(p * 1.3 + 17.0) * 0.4;
  return 1.0 + (g - 0.5) * 2.0 * amount;
}
/** pooled pigment at a wash's edge from the edge mask e (0..1) */
vec3 slEdgeDarken(vec3 c, float e, float amount) { return slPigmentDensity(c, 1.0 + e * amount); }
/** a stepped light ramp with soft risers: n bands of light from lambert term l */
float slToonRamp(float l, float bands, float softness) {
  float x = l * bands;
  float f = fract(x), i = floor(x);
  return (i + smoothstep(0.5 - softness, 0.5 + softness, f)) / bands;
}
vec3 slPosterize(vec3 c, float levels) { return floor(c * levels + 0.5) / levels; }
/** map luminance onto a 4-stop palette (shadow, mid, light, highlight) */
vec3 slPalette4(float l, vec3 a, vec3 b, vec3 c, vec3 d) {
  l = clamp(l, 0.0, 1.0);
  return l < 0.333 ? mix(a, b, l * 3.0) : l < 0.666 ? mix(b, c, (l - 0.333) * 3.0) : mix(c, d, (l - 0.666) * 3.0);
}
/** paper colour with fibre and a faint mottle, at CSS px p */
vec3 slPaper(vec2 p, vec3 base, float mottle) {
  float f = slValueNoise2(p * vec2(0.08, 0.02)) * 0.5 + slValueNoise2(p * 0.6) * 0.5;
  return base * (1.0 - mottle * 0.5 + mottle * f);
}
`, [slValue])
