// @vendored _OS/lib/shader-library/stylize/hand.ts v1.2.0 sha:aa04cfe28070 — edit the source, then npm run sync:shaders
/**
 * sl: stylize/hand — marks a hand makes: hatching laid in overlapping patches, a pen's wandering,
 * cross-contour ink lines held at a constant on-screen spacing, and paper tooth.
 *
 * Provenance: ported from Look Dev by Opus 5.5 (scene/cast/HumanStyler.tsx: hsCluster, hsPenHand,
 *   hsInkLevel, hsContourInk, hsTooth). Changes: the global uDpr became a dpr argument; hashes
 *   and noises are the library's own (slHash/slValue); names carry the sl prefix.
 * Units: p, sp, wd, px are CSS px (pass gl_FragCoord.xy / dpr); dk/t tone 0 paper .. 1 ink.
 * Uniforms: none. Needs dFdx/dFdy (fragment stage only).
 * Cost: slHatchCluster visits 9 cells, ≈ 8 hashes each; slContourInk 2 levels; slPenHand 2× noise3.
 * Gotcha: compute slPenHand once and share it between ink families. Per-family, per-octave noise
 *   grew one program past what ANGLE's Metal backend builds correctly; lines vanished into grey.
 */
import { chunk } from '../core'
import { slValue } from '../noise/value'

export const slHand = chunk('stylize/hand', /* glsl */ `
float sl_hh(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
/** paper's tooth at a CSS-px position: 0 in valleys, 1 on peaks */
float slPaperTooth(vec2 p) { return slValueNoise3(vec3(p * 0.85, 1.7)) * 0.55 + slValueNoise3(vec3(p * 2.1, 4.3)) * 0.45; }
/** hatching as a hand lays it: patches with their own angle, spacing, bow, stroke lengths and
 *  pressure, switching on raggedly as tone dk passes thr. Returns ink coverage 0..1. */
float slHatchCluster(vec2 p, float a, float spread, float sp, float wd, float dk, float thr, float seed, float dpr) {
  const float C = 18.0;
  vec2 g = floor(p / C);
  float aa = 0.8 / dpr;
  float clear = 1.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 cell = g + vec2(float(i), float(j));
      vec3 h = vec3(cell, seed);
      float r0 = sl_hh(h), r1 = sl_hh(h + 11.1), r2 = sl_hh(h + 23.7), r3 = sl_hh(h + 37.3);
      float t0 = thr + (r2 - 0.5) * 0.18;
      float on = smoothstep(t0, t0 + 0.1, dk);
      if (on <= 0.0) continue;
      float grow = mix(0.6, 1.15, clamp((dk - t0) * 2.5, 0.0, 1.0));
      vec2 c = (cell + 0.5 + (vec2(r0, r1) - 0.5) * 0.95) * C;
      float an = a + (r3 - 0.5) * spread;
      vec2 d = vec2(cos(an), sin(an)), n = vec2(-d.y, d.x);
      vec2 q = p - c;
      float L = C * (0.6 + 0.5 * r1) * grow;
      float W = C * (0.55 + 0.4 * r0) * grow;
      float u = dot(q, d);
      float v = dot(q, n) + (r2 - 0.5) * 0.5 * u * u / L;
      if (abs(u) > L * 1.3 || abs(v) > W) continue;
      float s = sp * (0.85 + 0.3 * r3);
      float k = floor(v / s + 0.5);
      vec3 hk = vec3(cell * 7.13 + k * 1.37, seed + 5.0);
      float k0 = sl_hh(hk), k1 = sl_hh(hk + 3.3), k2 = sl_hh(hk + 6.6);
      float a0 = -L * (0.55 + 0.6 * k0), a1 = L * (0.55 + 0.6 * k1);
      float tt = smoothstep(a0, a0 + 0.35 * L, u) * (1.0 - smoothstep(a1 - 0.45 * L, a1, u));
      float off = (k2 - 0.5) * 0.3 * s;
      float w = wd * (0.45 + 0.55 * tt) * (0.8 + 0.4 * k2);
      float line = 1.0 - smoothstep(w - aa, w + aa, abs(v - k * s - off));
      float edge = 1.0 - smoothstep(W * 0.75, W, abs(v));
      float press = (0.6 + 0.4 * k1) * mix(0.65, 1.0, clamp(dk, 0.0, 1.0));
      clear *= 1.0 - line * sqrt(tt) * edge * press * on;
    }
  }
  return 1.0 - clear;
}
/** the hand's wandering on a body at object position o: x waver, y weight, z pen lifts */
vec3 slPenHand(vec3 o, float px, float dpr) {
  float pl = length(vec2(length(dFdx(o)), length(dFdy(o)))) * 0.7071;
  float k = log2(max(pl * px * dpr, 1e-12));
  float u = exp2(floor(k)), f = fract(k);
  vec3 n = mix(slValueNoise3x3(o / u * 0.3), slValueNoise3x3(o / (2.0 * u) * 0.3 + 5.1), f);
  return clamp(0.5 + (n - 0.5) / sqrt(f * f + (1.0 - f) * (1.0 - f)), 0.0, 1.0);
}
float slInkLevel(float c, float s, float g, float hw, vec3 n) {
  float cw = c + (n.x - 0.5) * 0.6 * s;
  float d = abs(fract(cw / s + 0.5) - 0.5) * s / g;
  float w = hw * (0.65 + 0.7 * n.y);
  return (1.0 - smoothstep(w - 0.6, w + 0.6, d)) * smoothstep(0.3, 0.44, n.z);
}
/** level sets of c drawn as a pen does, held ≈ px CSS px apart on screen, wd CSS px wide */
float slContourInk(float c, float px, float wd, vec3 n, float dpr) {
  float g = length(vec2(dFdx(c), dFdy(c))) + 1e-7;
  float k = max(log2(px * dpr * g), -14.0);
  float f = fract(k), s0 = exp2(floor(k));
  float hw = wd * dpr * 0.5;
  return max(slInkLevel(c, 2.0 * s0, g, hw, n), slInkLevel(c, s0, g, hw, n) * (1.0 - f));
}
`, [slValue])
