// @vendored _OS/lib/shader-library/stylize/screen.ts v1.0.0 sha:69ba4564bcc6 — edit the source, then npm run sync:shaders
/**
 * sl: stylize/screen — print screens: cosine-spot halftone, engraver's rule, process (CMYK)
 * separation, Ben-Day dots and plate misregistration.
 *
 * Provenance: slHalftone, slRule and slCMYK are ported from Look Dev by Opus 5.5
 *   (scene/cast/HumanStyler.tsx: hsDot, hsRule, hsCMYK). slBenDay and slMisregister are new.
 * Units: p and per in CSS px; angles in radians; t tone 0 bare paper .. 1 solid.
 * Uniforms: none. Needs fwidth (fragment stage). Cost: ≈ 12 ALU per screen.
 */
import { chunk } from '../core'

export const slScreen = chunk('stylize/screen', /* glsl */ `
/** a cosine spot screen: dots grow until they touch, then the paper between closes in */
float slHalftone(vec2 p, float a, float per, float t) {
  float c = cos(a), s = sin(a);
  vec2 q = vec2(c * p.x + s * p.y, c * p.y - s * p.x) * (6.2831853 / per);
  float spot = 0.5 - 0.25 * (cos(q.x) + cos(q.y));
  float aa = fwidth(spot) * 0.7 + 1e-4;
  t = clamp(t, 0.0, 1.0);
  return max((1.0 - smoothstep(t - aa, t + aa, spot)) * clamp(t * 24.0, 0.0, 1.0), clamp((t - 0.97) * 33.0, 0.0, 1.0));
}
/** ruled lines: level sets of u, per CSS px apart, thickening with tone t */
float slRule(float u, float per, float t) {
  float spot = 0.5 - 0.5 * cos(u * 6.2831853 / per);
  float aa = fwidth(spot) * 0.7 + 1e-4;
  t = clamp(t, 0.0, 1.0);
  return (1.0 - smoothstep(t - aa, t + aa, spot)) * clamp(t * 24.0, 0.0, 1.0);
}
/** cyan, magenta, yellow, black for a display colour; full black replacement */
vec4 slCMYK(vec3 c) {
  float k = 1.0 - max(c.r, max(c.g, c.b));
  return vec4((1.0 - c - k) / max(1.0 - k, 1e-3), k);
}
/** Ben-Day: hard round dots of fixed size on a 45° grid, on/off by tone (comic flats) */
float slBenDay(vec2 p, float per, float t) {
  const float r = 0.7071;
  vec2 q = vec2(p.x + p.y, p.y - p.x) * r / per;
  vec2 f = fract(q) - 0.5;
  float d = length(f) * per;
  float rad = per * mix(0.0, 0.62, sqrt(clamp(t, 0.0, 1.0)));
  float aa = fwidth(d) + 1e-4;
  return 1.0 - smoothstep(rad - aa, rad + aa, d);
}
/** each plate shifted a little, as on a cheap press: returns the uv offset for plate i (0..3) */
vec2 slMisregister(float plate, float amountPx, vec2 resolution, float seed) {
  float a = fract(sin((plate + 1.0) * 12.9898 + seed * 78.233) * 43758.5453) * 6.2831853;
  return vec2(cos(a), sin(a)) * amountPx / resolution;
}
`)
