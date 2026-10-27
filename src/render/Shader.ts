/**
 * The shader layer: one of nine drawing languages laid over whichever look is on — Original (the
 * look itself, untouched); four landscape styles, Plein Air, Park Poster, Woodblock and Watercolour
 * (shaders/landscape.ts), which read the valley by distance, silhouette and sky; and the four studio
 * styles drawn for a still life, Cel, Pop, Off-Register and Ink & Wash.
 *
 * Two ways to apply it:
 *  - 3D (default): structure comes from the scene, not the picture. The opaque world is drawn into
 *    a second colour attachment (`twGB` in globals.ts: world normal, key light N·L × shadow, object
 *    id), packed here with the depth into surf/aux, and lines are id / occlusion / crease edges,
 *    tone steps follow the light term, and only the colour is read from the look's frame.
 *  - 2D: a post-process of the finished frame only (Kuwahara flattening, XDoG ink, halftone).
 *
 * Ported from chriswang.design's shader layer (2D v2 + the G-buffer route), rewritten for three.js
 * FullscreenPasses — nothing is imported across projects. With `original` and no fade running the
 * layer is bypassed entirely, so Original is the look's own frame, byte for byte.
 */
import * as THREE from 'three'
import { FullscreenPass } from '../vendor/shader-library/three/fullscreen'
import { slDepth } from '../vendor/shader-library/post/depth'
import { LAND, GFAKE, AIR, LAYER, PALETTE, PLEIN, POSTER, BLOCK, AQUA } from './shaders/landscape'
import { CU } from './Composite'
import { G as GL } from './globals'
import { PU } from './Post'
import { slotsOf, lookStyleOf, PARAMS_EVENT } from './shaderParams'

export type ShaderId = 'original' | 'plein' | 'poster' | 'block' | 'aqua' | 'cel' | 'pop' | 'print' | 'wash'
export type ShaderMode = '3d' | '2d'
/** `landscape` styles read the valley by distance, silhouette and sky; `studio` styles were drawn for a still life */
export type ShaderGroup = 'landscape' | 'studio'
/** `scene`: cut by distance, so it always draws from the scene; there is no honest way to guess its
 *  planes from a finished frame (a per-column skyline guess broke on every lake and fog bank) */
export const SHADERS: { id: ShaderId; label: string; blurb: string; group?: ShaderGroup; scene?: boolean }[] = [
  { id: 'original', label: 'Original', blurb: 'the look as it was painted' },
  { id: 'plein', label: 'Plein Air', blurb: 'gouache on board: big planes, brushed down the slopes, blue air', group: 'landscape' },
  { id: 'poster', label: 'Park Poster', blurb: 'a six-ink screenprint, the valley cut into flat planes', group: 'landscape', scene: true },
  { id: 'block', label: 'Woodblock', blurb: 'after Hiroshige: bokashi skies, Prussian ranges, a keyed shore', group: 'landscape', scene: true },
  { id: 'aqua', label: 'Watercolour', blurb: 'pooled edges near, wet-in-wet far, the paper left for snow', group: 'landscape' },
  { id: 'cel', label: 'Cel', blurb: 'flat tone steps, a violet terminator, a crisp ink line', group: 'studio' },
  { id: 'pop', label: 'Pop', blurb: 'Ben-Day dots, hand hatching, a boiling line on twos', group: 'studio' },
  { id: 'print', label: 'Off-Register', blurb: 'four-colour process, each plate laid a little off', group: 'studio' },
  { id: 'wash', label: 'Ink & Wash', blurb: 'transparent glazes on paper; gouache after dark', group: 'studio' },
]
export const SHADER_IDS = SHADERS.map((s) => s.id)
const SCENE_ONLY = new Set<ShaderId>(SHADERS.filter((s) => s.scene).map((s) => s.id))

// ── GLSL ────────────────────────────────────────────────────────────────────────────────────────

const HEAD = /* glsl */ `
#define sat(x) clamp(x, 0.0, 1.0)
uniform vec2 uRes;        // target size, device px
uniform float uPx;        // target px per CSS px
uniform float uTime;      // boil clock, 0 under reduced motion
uniform float uDark;      // 0 day (light stock), 1 night (dark stock): from the sun, not the page
uniform float uAmount, uLine, uScreen, uBoil, uFade;
uniform vec3 uBg;
uniform vec4 uCalm;       // the title block in CSS px, bottom-left origin: x0 y0 x1 y1
uniform float uChroma;    // the look's own saturation, 0 for the ink looks: a style's cool shadow tint must not invent colour there
uniform float uK[16];     // the style's live parameters (shaderParams.ts): 0 strength, 1 form, 2 line, 3 air, 4 grain, 5 look's style, 6 detail, 7+ its own
uniform sampler2D uSrc, uFlat, uEdge, uFrom, uWide;
uniform vec2 uWideTexel;
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec3 tintK(vec3 t) { return mix(vec3(luma(t)), t, uChroma); }
float hsHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float hsNoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hsHash(i), hsHash(i + vec3(1, 0, 0)), f.x), mix(hsHash(i + vec3(0, 1, 0)), hsHash(i + vec3(1, 1, 0)), f.x), f.y),
             mix(mix(hsHash(i + vec3(0, 0, 1)), hsHash(i + vec3(1, 0, 1)), f.x), mix(hsHash(i + vec3(0, 1, 1)), hsHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
float hsTooth(vec2 p) { return hsNoise(vec3(p * 0.85, 1.7)) * 0.55 + hsNoise(vec3(p * 2.1, 4.3)) * 0.45; }
float hsDot(vec2 p, float a, float per, float t) {
  float c = cos(a), s = sin(a);
  vec2 q = vec2(c * p.x + s * p.y, c * p.y - s * p.x) * (6.2831853 / per);
  float spot = 0.5 - 0.25 * (cos(q.x) + cos(q.y));
  float aa = fwidth(spot) * 0.7 + 1e-4;
  t = sat(t);
  return max((1.0 - smoothstep(t - aa, t + aa, spot)) * sat(t * 24.0), sat((t - 0.97) * 33.0));
}
float hsRule(float u, float per, float t) {
  float spot = 0.5 - 0.5 * cos(u * 6.2831853 / per);
  float aa = fwidth(spot) * 0.7 + 1e-4;
  t = sat(t);
  return (1.0 - smoothstep(t - aa, t + aa, spot)) * sat(t * 24.0);
}
vec4 hsCMYK(vec3 c) {
  float k = 1.0 - max(c.r, max(c.g, c.b));
  return vec4((1.0 - c - k) / max(1.0 - k, 1e-3), k);
}
float calm(vec2 sp) {
  vec2 d = max(max(uCalm.xy - sp, sp - uCalm.zw), 0.0);
  return (uCalm.z > uCalm.x) ? 1.0 - smoothstep(0.0, 56.0, length(d)) : 0.0;
}
vec4 wideAt(vec2 uv) { return texture(uWide, uv); }
vec4 wideJ(vec2 uv, float L) {
  vec4 acc = vec4(0.0);
  float ws = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec4 w = texture(uWide, uv + vec2(float(i), float(j)) * uWideTexel);
      float d = log((w.a + 0.04) / (L + 0.04)) * 1.5;
      float k = exp(-d * d) * ((i == 0 && j == 0) ? 1.0 : 0.55) + 1e-4;
      acc += w * k; ws += k;
    }
  }
  return acc / ws;
}
float shadeRatio(float L, float m) { return (L + 0.08) / (m + 0.08); }
// how alike a pixel and its wide neighbourhood are: the shadow-flattening mix is only for kin, so a bright
// moon or lamp never smears its blur into the dark sky around it as a banded plate
float kin(float L, float m) { float d = log((m + 0.03) / (L + 0.03)) * 2.2; return exp(-d * d); }
vec2 bands(float L, float stops) {
  stops *= uK[15];
  float v = (log2(max(L, 1e-4)) + 0.184) / stops;
  float e = min(0.45, fwidth(v) * 0.6 + 0.03);
  float q = floor(v) + smoothstep(0.5 - e, 0.5 + e, fract(v));
  return vec2(mix(0.88 * exp2(q * stops), L, 0.2 + 0.6 * smoothstep(0.45, 0.8, L)), fract(v + 0.5));
}
vec3 localHue(vec3 c, float L, float k) {
  float ch = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  return max(mix(vec3(1.0), c / L, 1.0 + (k - 1.0) * smoothstep(0.04, 0.16, ch / max(L, 0.1))), vec3(0.0));
}
vec4 flatKeep(vec2 uv) {
  vec4 F = texture(uFlat, uv);
  vec3 S = texture(uSrc, uv).rgb;
  float k = uDark * smoothstep(0.05, 0.12, luma(S) - F.a) * (1.0 - smoothstep(0.2, 0.4, F.a));
  return mix(F, vec4(S, luma(S)), k);
}
float ground(vec3 c, float L) {
  float Lb = max(luma(uBg), 0.01);
  float hueOff = length(c / max(c.r + c.g + c.b, 0.02) - uBg / max(uBg.r + uBg.g + uBg.b, 0.02));
  float glow = uDark * (1.0 - smoothstep(0.04, 0.09, hueOff)) * (1.0 - smoothstep(0.8, 1.3, abs(log2(max(L, 1e-3) / Lb))));
  return max(max(1.0 - smoothstep(0.025, 0.07, L), 1.0 - smoothstep(0.02, 0.05, length(c - uBg))), glow);
}
vec3 fitTone(vec3 hue, float lv) {
  vec3 t = hue * lv;
  float m = max(t.r, max(t.g, t.b));
  return m > 1.0 ? mix(vec3(lv), t, (1.0 - lv) / max(m - lv, 1e-4)) : t;
}
float inkAt(vec2 uv) {
  vec2 o = 1.25 * uPx / uRes;
  vec4 e = texture(uEdge, uv);
  float n = max(max(texture(uEdge, uv + o).r, texture(uEdge, uv - o).r),
                max(texture(uEdge, uv + vec2(o.x, -o.y)).r, texture(uEdge, uv - vec2(o.x, -o.y)).r));
  float dk = max(e.r, e.g * smoothstep(0.3, 0.8, n));
  float lt = e.b * (1.0 - smoothstep(0.03, 0.1, e.a));
  return max(dk, lt * 0.9);
}
float silAt(vec2 uv) {
  vec2 o = 3.0 * uPx / uRes;
  float x = wideAt(uv + vec2(o.x, 0.0)).a - wideAt(uv - vec2(o.x, 0.0)).a;
  float y = wideAt(uv + vec2(0.0, o.y)).a - wideAt(uv - vec2(0.0, o.y)).a;
  float m = wideAt(uv).a;
  return smoothstep(0.06, 0.2, length(vec2(x, y)) / (m + 0.12));
}
float inkLine(vec2 uv, float interior) { return inkAt(uv) * mix(interior, 1.0, silAt(uv)) * min(uLine, 1.0); }
vec3 finish(vec3 styled) {
  // the title block stays calm: no screen, hatching or grain under the words, just the look softened
  float cq = calm(gl_FragCoord.xy / uPx);
  styled = mix(styled, textureLod(uSrc, vUv, 3.0).rgb, cq * 0.85);
  // the look's own marks (Survey's contours) are printed over the style: they are its map, not its drawing
  vec4 s4 = texture(uSrc, vUv);
  styled = mix(styled, s4.rgb, 1.0 - s4.a);
  vec3 c = mix(s4.rgb, styled, uAmount * uK[0]);
  if (uFade < 1.0) c = mix(texture(uFrom, vUv).rgb, c, uFade);
  float n = hsHash(vec3(gl_FragCoord.xy, 3.1)) - hsHash(vec3(gl_FragCoord.yx, 7.7));
  return c + n / 255.0;
}
`

// 4-sector Kuwahara over a 5×5 footprint, variance-weighted so sectors blend instead of snapping
const FLATTEN = HEAD + /* glsl */ `
uniform float uLod, uStep;
uniform vec2 uSrcTexel;
void main() {
  vec3 m0 = vec3(0), m1 = vec3(0), m2 = vec3(0), m3 = vec3(0);
  vec4 v = vec4(0);
  vec2 st = uSrcTexel * uStep;
  for (int j = -2; j <= 2; j++) {
    for (int i = -2; i <= 2; i++) {
      vec3 c = textureLod(uSrc, vUv + vec2(float(i), float(j)) * st, uLod).rgb;
      float l = luma(c), l2 = l * l;
      if (i <= 0 && j <= 0) { m0 += c; v.x += l2; }
      if (i >= 0 && j <= 0) { m1 += c; v.y += l2; }
      if (i <= 0 && j >= 0) { m2 += c; v.z += l2; }
      if (i >= 0 && j >= 0) { m3 += c; v.w += l2; }
    }
  }
  m0 /= 9.0; m1 /= 9.0; m2 /= 9.0; m3 /= 9.0; v /= 9.0;
  vec4 lm = vec4(luma(m0), luma(m1), luma(m2), luma(m3));
  v -= lm * lm;
  vec4 w = 1.0 / (1e-5 + max(v, 0.0) * 600.0);
  w *= w;
  vec3 c = (m0 * w.x + m1 * w.y + m2 * w.z + m3 * w.w) / (w.x + w.y + w.z + w.w);
  gl_FragColor = vec4(c, luma(c));
}`

// XDoG on luma, gated by Weber contrast: r strong line, g weak, b bright side, a local darkest level
const EDGES = HEAD + /* glsl */ `
uniform sampler2D uIn;
uniform float uInLod;
uniform vec2 uTexel;
void main() {
  vec2 st = uTexel * uPx * 0.8 * max(0.7, uLine);
  float g1 = 0.0, g2 = 0.0, w1 = 0.0, w2 = 0.0, m2 = 0.0, mn = 1.0;
  for (int j = -3; j <= 3; j++) {
    for (int i = -3; i <= 3; i++) {
      float r2 = float(i * i + j * j);
      float l = luma(textureLod(uIn, vUv + vec2(float(i), float(j)) * st, uInLod).rgb);
      float a = exp(-r2 / (2.0 * 0.85 * 0.85)), b = exp(-r2 / (2.0 * 1.36 * 1.36));
      g1 += l * a; w1 += a; g2 += l * b; w2 += b; m2 += l * l * b;
      if (r2 <= 5.0) mn = min(mn, l);
    }
  }
  g1 /= w1; g2 /= w2;
  float sd = sqrt(max(m2 / w2 - g2 * g2, 0.0));
  float d = g1 - g2;
  float pale = smoothstep(0.5, 0.88, g2);
  float den = mix(g2 + 0.1, 0.12, pale);
  float sk = mix(0.12, 0.06, pale);
  float dark = (-d - sk * sd) / den;
  float lite = (d - sk * sd) / den;
  float tq = mix(1.0, 0.4, pale);
  gl_FragColor = vec4(smoothstep(0.03 * tq, 0.06 * tq, dark), smoothstep(0.016 * tq, 0.03 * tq, dark), smoothstep(0.03, 0.07, lite), mn);
}`

const COPY = HEAD + /* glsl */ `
void main() { gl_FragColor = vec4(finish(texture(uSrc, vUv).rgb), 1.0); }`

const BLIT = /* glsl */ `
uniform sampler2D uSrc;
void main() { gl_FragColor = texture(uSrc, vUv); }`

// ── 2D: the finished frame ──────────────────────────────────────────────────────────────────────

const CEL = HEAD + /* glsl */ `
void main() {
  vec4 F = flatKeep(vUv);
  vec3 f = F.rgb;
  float L = max(F.a, 1e-4);
  float mid = max(wideJ(vUv, L).a, 1e-4);
  float gnd = ground(f, L);
  vec3 hue = localHue(f, L, 1.16);
  float lv0 = mix(L, mid, 0.6 * (1.0 - smoothstep(0.5, 0.82, L)) * kin(L, mid));
  vec2 B = bands(lv0, 0.85);
  float lv = mix(B.x, L, gnd);
  float r = shadeRatio(lv, mid);
  float w = 0.02 + fwidth(r) * 0.5;
  float lit = smoothstep(0.84 - w, 0.84 + w, r);
  vec3 tone = fitTone(hue, lv);
  vec3 violet = tintK(mix(vec3(0.8, 0.7, 0.86), vec3(0.7, 0.66, 0.9), uDark));
  float cool = max(1.0 - lit, 0.5 * (1.0 - smoothstep(0.08, 0.3, lv))) * (1.0 - gnd);
  vec3 col = tone * mix(vec3(1.0), violet, cool);
  float top = smoothstep(1.16 - w, 1.16 + w, shadeRatio(L, mid)) * smoothstep(0.35, 0.6, L) * (1.0 - smoothstep(0.68, 0.82, L)) * (1.0 - gnd);
  col += tone * top * 0.14;
  float rim = texture(uEdge, vUv).b * silAt(vUv) * smoothstep(0.2, 0.45, L) * uDark;
  col = mix(col, max(col, vec3(0.8, 0.87, 1.0) * 0.82), rim * 0.4);
  float line = inkLine(vUv, 0.6);
  vec3 ink = mix(vec3(0.09, 0.07, 0.12), tone * 0.16 + vec3(0.01, 0.01, 0.025), uDark);
  col = mix(col, ink, line * 0.92);
  gl_FragColor = vec4(finish(col), 1.0);
}`

const BOIL = /* glsl */ `
vec2 boil(vec2 sp, float seed) {
  float t = floor(uTime * 12.0);
  return (vec2(hsNoise(vec3(sp * 0.035, t * 1.7 + seed)), hsNoise(vec3(sp * 0.035, t * 1.7 + seed + 9.0))) - 0.5) * 2.0 * uBoil;
}
`

const POP = HEAD + BOIL + /* glsl */ `
void main() {
  vec2 sp = gl_FragCoord.xy / uPx;
  float q = calm(sp);
  float tex = 1.0 - 0.8 * q;
  vec4 F = flatKeep(vUv);
  float L = max(F.a, 1e-4);
  float mid = max(wideJ(vUv, L).a, 1e-4);
  float gnd = ground(F.rgb, L);
  vec3 hue = localHue(F.rgb, L, 1.3);
  float lv0 = mix(L, mid, 0.55 * (1.0 - smoothstep(0.5, 0.82, L)) * kin(L, mid));
  vec2 B = bands(lv0, 1.0);
  float lv = mix(min(B.x * 1.06, 1.0), L, gnd);
  float r = shadeRatio(lv, mid);
  float w = 0.02 + fwidth(r) * 0.5;
  float lit = smoothstep(0.86 - w, 0.86 + w, r);
  vec3 tone = fitTone(hue, lv);
  vec3 shade = tone * tintK(mix(vec3(0.76, 0.58, 0.86), vec3(0.66, 0.52, 0.9), uDark));
  vec3 col = mix(tone, mix(shade, tone, lit), 1.0 - gnd);
  float dotT = sat((0.55 - B.y) / 0.5) * (1.0 - gnd) * tex * smoothstep(0.03, 0.08, lv) * (1.0 - smoothstep(0.4, 0.62, lv));
  col = mix(col, tone * tintK(vec3(0.6, 0.5, 0.86)), hsDot(sp, 0.7854, 4.4 * uScreen, 0.55 * dotT) * 0.85);
  vec2 p = sp + boil(sp, 1.0) * 0.5;
  float u = dot(p, vec2(0.7071, -0.7071)) + (hsNoise(vec3(p * 0.045, 2.0)) - 0.5) * 4.0;
  float deep = sat((1.0 - lit) * (1.0 - smoothstep(0.55, 0.78, r)) + (1.0 - smoothstep(0.05, 0.14, lv)) * 0.6) * (1.0 - gnd);
  col = mix(col, shade * 0.4, min(hsRule(u, 4.0 * uScreen, 0.1 + 0.3 * deep) * deep * 0.6 * tex * uK[8], 1.0));
  vec2 bo = boil(sp, 4.0) * 0.25 * uPx / uRes;
  float line = inkLine(vUv + bo, 0.55);
  col = mix(col, mix(vec3(0.04, 0.02, 0.07), tone * 0.12, uDark * 0.5), line * 0.95);
  gl_FragColor = vec4(finish(col), 1.0);
}`

// Off-register, both stocks: light (CMYK on cream) and dark (spot + white on dark stock), mixed by
// uDark through twilight so dusk never snaps from one press to the other
const PRINT_STOCKS = /* glsl */ `
vec3 printLight(vec2 sp, float q, float per, float soft, vec2 oc, vec2 om, vec2 oy, vec3 cc, vec3 cm, vec3 cy, vec3 ck, float tooth, vec3 bg, float line) {
  vec3 stock = mix(bg, vec3(0.97, 0.94, 0.86), 0.55) * (0.965 + 0.05 * tooth * (1.0 - 0.6 * q));
  #define SEP(c) (sat((hsCMYK(sat(mix(vec3(luma(c)), c, 1.2) / max(bg, vec3(0.5)))) - 0.07) / 0.93) * soft)
  float cC = hsDot(sp + oc, 0.2618, per, SEP(cc).x);
  float cM = hsDot(sp + om, 1.309, per, SEP(cm).y);
  float cY = hsDot(sp + oy, 0.0, per, SEP(cy).z);
  float cK = hsDot(sp, 0.7854, per, SEP(ck).w);
  #undef SEP
  vec3 col = stock;
  col *= mix(vec3(1.0), vec3(0.0, 0.68, 0.92), cC);
  col *= mix(vec3(1.0), vec3(0.93, 0.1, 0.55), cM);
  col *= mix(vec3(1.0), vec3(1.0, 0.9, 0.0), cY);
  col *= mix(vec3(1.0), vec3(0.09, 0.08, 0.1), cK);
  return col * mix(1.0, 0.18, line * 0.8);
}
vec3 printDark(vec2 sp, float q, float per, float soft, vec2 om, vec3 cm, vec3 ck, float tooth, vec3 bg, float line) {
  vec3 stock = mix(bg, vec3(0.085, 0.08, 0.075), 0.5) * (0.92 + 0.12 * tooth * (1.0 - 0.6 * q));
  #define LIFT(c) (sat((mix(vec3(luma(c)), c, 1.3) - bg) / max(1.0 - bg, vec3(0.2)) * 1.35) * soft)
  vec3 lg = LIFT(cm), lw = LIFT(ck);
  #undef LIFT
  float w0 = min(lw.r, min(lw.g, lw.b));
  vec3 lc = lg - min(lg.r, min(lg.g, lg.b));
  float ch = max(lc.r, max(lc.g, lc.b));
  vec3 hue = lc / max(ch, 1e-3);
  hue = mix(vec3(0.95, 0.92, 0.85), hue, 0.85) * mix(0.75, 1.0, max(hue.r, hue.g));
  float cH = hsDot(sp + om, 1.309, per, ch * 1.15 * smoothstep(0.06, 0.2, max(lg.r, max(lg.g, lg.b))));
  float cW = hsDot(sp, 0.7854, per, w0);
  vec3 col = stock + hue * cH * 0.95 + vec3(0.95, 0.92, 0.85) * cW * 0.8 * (1.0 - 0.35 * cH);
  col = min(col, vec3(0.98, 0.96, 0.92));
  return mix(col, stock * 0.55, line * 0.7);
}
vec3 printBoth(vec2 sp, float q, float per, float soft, vec2 oc, vec2 om, vec2 oy, vec3 cc, vec3 cm, vec3 cy, vec3 ck, vec3 bgL, vec3 bgD, float line) {
  float tooth = 0.5 + (hsTooth(sp) - 0.5) * uK[4];
  vec3 L = uDark < 0.999 ? printLight(sp, q, per, soft, oc, om, oy, cc, cm, cy, ck, tooth, bgL, line) : vec3(0.0);
  vec3 D = uDark > 0.001 ? printDark(sp, q, per, soft, om, cm, ck, tooth, bgD, line) : vec3(0.0);
  return mix(L, D, uDark);
}
`

const PRINT = HEAD + PRINT_STOCKS + /* glsl */ `
uniform float uCellLod;
uniform vec3 uBgL, uBgD;
vec3 at(vec2 o) { return textureLod(uSrc, vUv + o * uPx / uRes, uCellLod).rgb; }
void main() {
  vec2 sp = gl_FragCoord.xy / uPx;
  float q = calm(sp);
  float per = 4.0 * uScreen;
  float soft = 1.0 - 0.45 * q;
  vec2 drift = vec2(sin(uTime * 0.37), cos(uTime * 0.29)) * 0.1 * uBoil;
  vec2 oc = (vec2(0.5, -0.3) + drift) * uK[8], om = (vec2(-0.4, 0.38) - drift.yx) * uK[8], oy = vec2(0.15, 0.55) * uK[8];
  float line = inkLine(vUv, 0.45);
  vec3 col = printBoth(sp, q, per, soft, oc, om, oy, at(oc), at(om), at(oy), at(vec2(0.0)), max(uBgL, vec3(0.02)), max(uBgD, vec3(0.02)), line);
  gl_FragColor = vec4(finish(col), 1.0);
}`

const WASH = HEAD + /* glsl */ `
uniform vec3 uBgL, uBgD;
void main() {
  vec2 sp = gl_FragCoord.xy / uPx;
  float q = calm(sp);
  float tex = 1.0 - 0.7 * q;
  vec4 F = texture(uFlat, vUv);
  vec3 S = texture(uSrc, vUv).rgb;
  vec3 P = max(mix(F.rgb, S, 0.25 + 0.75 * smoothstep(0.03, 0.1, F.a - luma(S)) * smoothstep(0.3, 0.5, F.a)), vec3(0.0));
  float L = max(luma(P), 1e-4);
  float mid = max(wideJ(vUv, L).a, 1e-3);
  vec2 po = 1.6 * uPx / uRes;
  float poolE = sat(texture(uEdge, vUv).g * 0.5 + 0.3 * (texture(uEdge, vUv + po).g + texture(uEdge, vUv - po).g
    + texture(uEdge, vUv + vec2(po.x, -po.y)).g + texture(uEdge, vUv - vec2(po.x, -po.y)).g));
  float tooth = 0.5 + (hsTooth(sp) - 0.5) * uK[4];
  float gran = (hsNoise(vec3(sp * 0.85, 9.0)) - 0.5) * (0.6 + hsNoise(vec3(sp * 0.05, 5.0))) * tex * uK[8];
  float drag = (hsNoise(vec3(sp.x * 0.012 + sp.y * 0.004, sp.y * 0.16, 4.0)) - 0.5) * tex;
  float bloom = (hsNoise(vec3(sp * 0.012, 3.0)) * 0.6 + hsNoise(vec3(sp * 0.035, 7.0)) * 0.4 - 0.5) * tex * uK[7];
  poolE *= uK[9];
  float line = inkAt(vUv) * silAt(vUv) * min(uLine, 1.0);
  float r = shadeRatio(L, mid);
  vec3 colL = vec3(0.0), colD = vec3(0.0);
  if (uDark < 0.999) {
    vec3 bg = max(uBgL, vec3(0.02));
    vec3 paper = mix(bg, vec3(0.965, 0.945, 0.9), 0.5) * (0.975 + 0.04 * tooth * tex);
    vec3 rel = sat(P / max(bg, vec3(0.3)));
    float lr = luma(rel);
    rel = sat(mix(vec3(lr), rel, 1.15));
    float lift = smoothstep(0.84, 0.95, lr);
    vec3 d = -log(max(rel, vec3(0.02))) * 0.85;
    float gw = 0.4 * smoothstep(0.05, 0.4, luma(d)) * (1.0 - smoothstep(0.9, 2.0, luma(d)));
    float pg = (1.0 - smoothstep(0.03, 0.07, length(P / max(P.r + P.g + P.b, 0.02) - bg / (bg.r + bg.g + bg.b))))
      * (1.0 - smoothstep(0.9, 1.4, abs(log2(L / max(luma(bg), 0.02)))));
    d *= (1.0 + 0.45 * bloom * (1.0 - pg)) * (1.0 + 0.75 * poolE) * (1.0 + gw * gran * 0.6);
    float dl = luma(d) * 3.0 + bloom * 0.5;
    d *= mix(1.0, (floor(dl) + smoothstep(0.25, 0.6, fract(dl)) + 0.25) / max(dl, 0.25), 0.35 * (1.0 - q) * (1.0 - pg));
    d += vec3(0.17, 0.12, 0.03) * smoothstep(0.9, 0.72, r);
    d *= 1.0 - lift;
    colL = paper * exp(-d);
    colL = mix(colL, vec3(0.24, 0.17, 0.12), line * 0.38);
  }
  if (uDark > 0.001) {
    vec3 bg = max(uBgD, vec3(0.02));
    vec3 paper = mix(bg, vec3(0.1, 0.095, 0.09), 0.45) * (0.93 + 0.1 * tooth * tex);
    float Lbg = luma(bg);
    float v = sat((L - Lbg) / max(1.0 - Lbg, 0.3));
    float gd = ground(P, L);
    float chroma = length(P - bg) * (1.0 - gd);
    float dry = smoothstep(0.25, 0.6, tooth + 0.3 + gran * 0.6 + drag * 0.8);
    float cover = smoothstep(0.02, 0.08, v + chroma * 0.8) * mix(dry, 1.0, max(smoothstep(0.08, 0.25, v + chroma), gd));
    float stp = v * 3.0 + bloom * 0.3;
    float val = (floor(stp) + smoothstep(0.3, 0.7, fract(stp))) / 3.0;
    vec3 body = (P / L) * max(mix(L, mix(Lbg, 1.0, val), 0.6 * (1.0 - q) * (1.0 - gd)), 0.02) * (1.0 + 0.14 * bloom);
    body = max(mix(vec3(luma(body)), body, 1.1), vec3(0.0));
    body *= mix(vec3(1.0), tintK(vec3(0.76, 0.74, 0.92)), smoothstep(0.86, 0.72, r) * 0.5);
    body *= 1.0 - 0.28 * poolE;
    body *= 1.0 + (0.16 * drag + 0.06 * gran) * (1.0 - gd);
    colD = mix(paper, body, cover);
    colD = mix(colD, max(colD, vec3(0.95, 0.93, 0.88)), smoothstep(0.78, 0.9, v + gran * 0.08) * 0.6);
    colD = mix(colD, paper * 0.5, line * 0.45);
  }
  gl_FragColor = vec4(finish(mix(colL, colD, uDark)), 1.0);
}`

// ── 3D: the scene's own buffers ─────────────────────────────────────────────────────────────────

// pack the world's G attachment and depth into surf (linear: oct normal, key light, distance keep)
// and aux (nearest: key light, log depth, id). Sky is id 0; the lake (drawn in Composite, not in the
// world) is found the same way Composite finds it — the y = 0 plane in front of the depth — id 5.
const GPACK = /* glsl */ `
layout(location = 1) out highp vec4 gAux;
layout(location = 2) out highp vec4 gGeo;
uniform sampler2D tGB, tDepth;
uniform mat4 uProjInv, uCamWorld;
uniform vec3 uCamPos;
void main() {
  float depth = texture(tDepth, vUv).r;
  vec3 rd = slViewRay(vUv, uProjInv, uCamWorld);
  vec4 gb = texture(tGB, vUv);
  float dist = 1e9, id = 0.0;
  vec2 n = vec2(0.5, 1.0);
  float light = 1.0;
  if (depth < 0.999999) {
    dist = length(slWorldPos(vUv, depth, uProjInv, uCamWorld) - uCamPos);
    id = floor(gb.a * 255.0 + 0.5);
    n = gb.rg;
    light = gb.b;
  }
  float tw = rd.y < -1e-4 ? -uCamPos.y / rd.y : -1.0;
  if (tw > 0.0 && tw < dist) { dist = tw; id = 5.0; n = vec2(0.5, 1.0); light = 1.0; }
  float logd = id > 0.5 ? clamp(log2(max(dist, 1.0)) / 16.0, 0.0, 0.999) : 1.0;
  // the far land keeps more of the look's own air: drawing language fades into the distance
  float keep = id > 0.5 ? 1.0 - 0.7 * smoothstep(1500.0, 14000.0, dist) : 0.0;
  gl_FragColor = vec4(n, light, keep);
  gAux = vec4(light, logd, id / 255.0, keep);
  // the landscape styles' geometry: world height, distance, and x/z relative to the camera
  // (relative to the camera, in a float attachment, so world-pinned textures hold still)
  float dg = min(dist, 60000.0);
  vec3 wo = rd * dg;
  gGeo = vec4(uCamPos.y + wo.y, dg, wo.x, wo.z);
}`

const G = /* glsl */ `
uniform sampler2D uSurf, uAux;
vec3 gN(vec2 uv) {
  vec2 e = texture(uSurf, uv).rg * 2.0 - 1.0;
  vec3 n = vec3(e, 1.0 - abs(e.x) - abs(e.y));
  float t = max(-n.z, 0.0);
  n.xy += vec2(n.x >= 0.0 ? -t : t, n.y >= 0.0 ? -t : t);
  return normalize(n);
}
vec3 gA(vec2 uv) { return texture(uAux, uv).rgb; }
float gId(vec3 a) { return floor(a.b * 255.0 + 0.5); }
/** the key light, filtered: tone steps are cut from this, so it must not be blocky */
float gLight(vec2 uv) { return texture(uSurf, uv).b; }
/** how much of the drawing language a pixel takes: 0 sky and lake, falling off with distance */
float gObj(vec2 uv, vec3 a) { return step(5.5, gId(a)) * texture(uSurf, uv).a; }
vec3 gAlbedo(vec3 S, float light) { return S / (0.4 + 0.6 * light); }
float gStep(float light, float at) { float w = 0.015 + fwidth(light) * 0.6; return smoothstep(at - w, at + w, light); }
float gInk(vec2 uv) { return texture(uEdge, uv).r * min(uLine, 1.0); }
`

// geometric edges: id change or occlusion on the far side of a boundary, creases within an object.
// Terrain normals carry micro detail, so creases there need a much sharper fold to draw.
const GEDGES = HEAD + G + /* glsl */ `
uniform vec2 uTexel;
void main() {
  vec3 a0 = gA(vUv), n0 = gN(vUv);
  float id0 = gId(a0);
  float r = uPx * 0.8 * max(0.5, uLine);
  float sil = 0.0, nr = 0.0, crease = 0.0;
  float creaseAt = id0 < 25.0 ? 0.62 : 0.3;
  for (int ring = 1; ring <= 2; ring++) {
    float rr = r * float(ring) * 0.5;
    for (int k = 0; k < 8; k++) {
      float an = float(k) * 0.7853982 + float(ring) * 0.3927;
      vec2 o = vec2(cos(an), sin(an)) * rr * uTexel;
      vec3 a = gA(vUv + o);
      float id = gId(a);
      bool other = abs(id - id0) > 0.5;
      float fs = (a.g < a0.g - 0.0015 || (abs(a.g - a0.g) <= 0.0015 && id > id0)) ? 1.0 : 0.0;
      if (other) { sil += fs; nr += 1.0 - fs; }
      else if (id0 > 5.5) {
        vec3 b = gA(vUv - o);
        float d2 = a.g + b.g - 2.0 * a0.g;
        sil += smoothstep(0.004, 0.012, -d2);
        crease += smoothstep(creaseAt, creaseAt + 0.25, 1.0 - dot(n0, gN(vUv + o)));
      }
    }
  }
  // lines thin out with distance, like a pen lifting toward the horizon
  float fade = 1.0 - 0.85 * smoothstep(0.52, 0.74, a0.g);
  // dense canopy: tree-against-tree outlines turn into speckle past a few hundred metres
  float canopy = (abs(id0 - 30.0) < 0.5) ? 1.0 - smoothstep(0.54, 0.64, a0.g) : 1.0;
  float s = smoothstep(0.0, 0.25, sil / 16.0) * mix(canopy, 1.0, step(0.5, nr));
  float line = max(s, 0.85 * smoothstep(0.1, 0.4, crease / 16.0) * canopy) * fade;
  gl_FragColor = vec4(line, s * fade, smoothstep(0.0, 0.25, nr / 16.0), a0.g);
}`

// values come from the look's own (flattened) frame, so every look keeps its palette and air; the
// geometry decides where the shadow side starts, so the terminator is a clean shape, not a luma guess
const CEL3 = HEAD + G + /* glsl */ `
void main() {
  vec3 S = texture(uSrc, vUv).rgb;
  vec4 F = flatKeep(vUv);
  vec3 a = gA(vUv);
  float obj = gObj(vUv, a);
  float light = gLight(vUv);
  float lit = gStep(light, 0.08), top = gStep(light, 0.75);
  float L = max(F.a, 1e-4);
  vec2 B = bands(L, 0.85);
  vec3 tone = fitTone(localHue(F.rgb, L, 1.14), B.x);
  vec3 cool = max(mix(vec3(1.0), tintK(mix(vec3(0.86, 0.84, 0.96), vec3(0.8, 0.8, 0.98), uDark)), uK[8]), vec3(0.0));
  vec3 col = tone * mix(cool * 0.86, vec3(1.0), lit) * (1.0 + 0.08 * uK[9] * top * (1.0 - smoothstep(0.7, 0.9, L)));
  col = mix(col, max(col, vec3(0.8, 0.87, 1.0) * 0.82), texture(uEdge, vUv).b * lit * uDark * 0.4);
  col = mix(S, col, obj);
  vec3 ink = mix(vec3(0.09, 0.07, 0.12), tone * 0.16 + vec3(0.01, 0.01, 0.025), uDark);
  col = mix(col, ink, gInk(vUv) * 0.88);
  gl_FragColor = vec4(finish(col), 1.0);
}`

const POP3 = HEAD + G + BOIL + /* glsl */ `
void main() {
  vec2 sp = gl_FragCoord.xy / uPx;
  float tex = 1.0 - 0.8 * calm(sp);
  vec3 S = texture(uSrc, vUv).rgb;
  vec4 F = flatKeep(vUv);
  vec3 a = gA(vUv);
  float obj = gObj(vUv, a);
  float light = gLight(vUv);
  float lit = gStep(light, 0.08), top = gStep(light, 0.6);
  float L = max(F.a, 1e-4);
  vec3 tone = fitTone(localHue(F.rgb, L, 1.32), bands(L, 1.0).x);
  vec3 shade = tone * tintK(mix(vec3(0.74, 0.66, 0.9), vec3(0.72, 0.68, 0.94), uDark));
  vec3 col = mix(shade, tone, lit) * mix(1.0, 1.07, top);
  // a Ben-Day screen in the half-lit middle, a ruled hatch in the deep shadow
  col = mix(col, tone * tintK(vec3(0.7, 0.6, 0.88)), hsDot(sp, 0.7854, 5.0 * uScreen, 0.42 * lit * (1.0 - top) * tex) * 0.85);
  vec2 p = sp + boil(sp, 1.0) * 0.5;
  float u = dot(p, vec2(0.7071, -0.7071)) + (hsNoise(vec3(p * 0.045, 2.0)) - 0.5) * 4.0;
  float deep = (1.0 - lit) * (0.3 + 0.7 * (1.0 - smoothstep(0.04, 0.3, L)));
  col = mix(col, shade * 0.4, min(hsRule(u, 4.2 * uScreen, 0.1 + 0.3 * deep) * deep * 0.7 * tex * uK[8], 1.0));
  // the terminator is inked, with breaks, like a brush that lifts
  float td = abs(light - 0.08) / (fwidth(light) + 1e-4);
  float brk = smoothstep(0.42, 0.58, hsNoise(vec3(p * 0.06, 5.0)));
  col = mix(col, shade * 0.18, (1.0 - smoothstep(0.6, 1.5, td / uPx)) * brk * 0.8 * step(0.02, fwidth(light) * 40.0) * smoothstep(0.6, 0.5, a.g));
  col = mix(S, col, obj);
  float line = gInk(vUv + boil(sp, 4.0) * 0.25 * uPx / uRes);
  col = mix(col, mix(vec3(0.04, 0.02, 0.07), tone * 0.14 + vec3(0.01), uDark), line * 0.95);
  gl_FragColor = vec4(finish(col), 1.0);
}`

const PRINT3 = HEAD + G + PRINT_STOCKS + /* glsl */ `
uniform vec3 uBgL, uBgD;
void main() {
  vec2 sp = gl_FragCoord.xy / uPx;
  float q = calm(sp);
  float per = 4.4 * uScreen;
  float soft = 1.0 - 0.45 * q;
  vec2 drift = vec2(sin(uTime * 0.37), cos(uTime * 0.29)) * 0.1 * uBoil;
  vec2 oc = (vec2(0.6, -0.35) + drift) * uK[8], om = (vec2(-0.45, 0.42) - drift.yx) * uK[8], oy = vec2(0.18, 0.6) * uK[8];
  vec3 S = texture(uSrc, vUv).rgb;
  vec3 a = gA(vUv);
  float obj = gObj(vUv, a);
  float light = gLight(vUv);
  // each plate sees the light from its own misregistered offset: the colour splits along form, not along luma
  vec2 g = vec2(dFdx(light), dFdy(light)) * uPx;
  float w = 0.04 + fwidth(light) * 0.6;
  #define LIT(o) mix(1.0, mix(0.84, 1.06, smoothstep(0.02 - w, 0.4 + w, light + dot(g, o))), obj)
  vec3 cc = S * LIT(oc), cm = S * LIT(om), cy = S * LIT(oy), ck = S * LIT(vec2(0.0));
  #undef LIT
  float line = gInk(vUv) * 0.8;
  vec3 col = printBoth(sp, q, per, soft, oc, om, oy, cc, cm, cy, ck, max(uBgL, vec3(0.02)), max(uBgD, vec3(0.02)), line);
  gl_FragColor = vec4(finish(col), 1.0);
}`

// a transparent wash over paper: the look's own flattened colour, laid in a few value layers with
// pigment pooling at their edges, granulating in the shadow side the geometry finds
const WASH3 = HEAD + G + /* glsl */ `
void main() {
  vec2 sp = gl_FragCoord.xy / uPx;
  float tex = 1.0 - 0.7 * calm(sp);
  vec3 S = texture(uSrc, vUv).rgb;
  vec4 F = flatKeep(vUv);
  vec3 a = gA(vUv);
  float obj = gObj(vUv, a);
  float light = gLight(vUv);
  float sh = 1.0 - gStep(light, 0.08);
  float L = max(F.a, 1e-4);
  float tooth = 0.5 + (hsTooth(sp) - 0.5) * uK[4];
  float gran = ((hsNoise(vec3(sp * 0.7, 9.0)) - 0.5) * 0.7 + (hsNoise(vec3(sp * 0.18, 3.0)) - 0.5) * 0.5) * tex * uK[8];
  float bloom = (hsNoise(vec3(sp * 0.014, 2.0)) * 0.7 + hsNoise(vec3(sp * 0.04, 4.0)) * 0.3 - 0.5) * tex * uK[7];
  vec2 B = bands(L * (1.0 + 0.12 * bloom), 0.9);
  vec3 c = fitTone(localHue(F.rgb, L, 1.06), B.x);
  // pigment pools where one layer stops: a darker rim on the edge of each wash
  float rim = (1.0 - smoothstep(0.0, 0.16, min(B.y, 1.0 - B.y))) * uK[9];
  c *= 1.0 - 0.14 * rim * tex;
  vec3 paperL = vec3(0.965, 0.945, 0.9), paperD = vec3(0.1, 0.095, 0.09);
  // by day the lit side is bleached toward the paper, by night the paint sits on dark stock
  c = mix(c, paperL * luma(c) / 0.9 + c * 0.2, 0.22 * (1.0 - sh) * (1.0 - uDark) * smoothstep(0.35, 0.8, L));
  c *= mix(vec3(1.0), tintK(mix(vec3(0.86, 0.87, 0.97), vec3(0.82, 0.84, 0.98), uDark)), sh);
  c *= 1.0 + gran * mix(0.08, 0.26, sh);
  c = mix(S, c, obj);
  // the sky and the lake keep the look's colour, laid as one flat wet wash on the same paper
  c *= mix(0.95, 1.03, tooth * tex) * (1.0 + 0.04 * bloom * (1.0 - obj));
  float line = texture(uEdge, vUv).g * min(uLine, 1.0);
  c = mix(c, mix(vec3(0.24, 0.17, 0.12), c * 0.35, uDark), line * mix(0.5, 0.6, uDark));
  gl_FragColor = vec4(finish(c), 1.0);
}`

interface Style {
  flat?: number; wide?: boolean; edges?: boolean; geo?: boolean; final: string; fps?: number
  /** landscape buffers: ridge / mass light / silhouette, the air per column, the fitted inks */
  layer?: boolean; air?: boolean; pal?: boolean
  /** 2D route of a landscape style: a stand-in G-buffer guessed from the frame */
  fake?: boolean
}
const LANDSCAPE = (final: string, flat: number, pal = false): [Style, Style] => {
  const s: Style = { flat, layer: true, air: true, pal, final }
  return [{ ...s, geo: true }, { ...s, fake: true }]
}
const [plein3d, plein] = LANDSCAPE('plein', 1.2, true)
const [poster3d, poster] = LANDSCAPE('poster', 1.0, true)
const [block3d, block] = LANDSCAPE('block', 1.0, true)
const [aqua3d, aqua] = LANDSCAPE('aqua', 1.0, true)
const STYLES: Record<string, Style> = {
  original: { final: 'copy' },
  cel: { flat: 1.0, wide: true, edges: true, final: 'cel' },
  pop: { flat: 1.2, wide: true, edges: true, final: 'pop', fps: 12 },
  print: { wide: true, edges: true, final: 'print', fps: 30 },
  wash: { flat: 0.9, wide: true, edges: true, final: 'wash' },
  cel3d: { geo: true, flat: 1.0, final: 'cel3' },
  pop3d: { geo: true, flat: 1.2, final: 'pop3', fps: 12 },
  print3d: { geo: true, final: 'print3', fps: 30 },
  wash3d: { geo: true, flat: 0.9, final: 'wash3' },
  plein, plein3d, poster, poster3d, block, block3d, aqua, aqua3d,
}
const LAND_HEAD = HEAD + G + LAND
const SOURCES: Record<string, string> = {
  flatten: FLATTEN, edges: EDGES, copy: COPY, cel: CEL, pop: POP, print: PRINT, wash: WASH,
  gedges: GEDGES, cel3: CEL3, pop3: POP3, print3: PRINT3, wash3: WASH3,
  gfake: HEAD + GFAKE, air: LAND_HEAD + AIR, layer: LAND_HEAD + LAYER, palette: LAND_HEAD + PALETTE,
  plein: LAND_HEAD + PLEIN, poster: LAND_HEAD + POSTER, block: LAND_HEAD + BLOCK, aqua: LAND_HEAD + AQUA,
}

// ── the layer ───────────────────────────────────────────────────────────────────────────────────

const LIGHT_STOCK = new THREE.Color(245 / 255, 242 / 255, 238 / 255)
const DARK_STOCK = new THREE.Color(20 / 255, 18 / 255, 16 / 255)

function rt(w: number, h: number, o: { type?: THREE.TextureDataType; filter?: THREE.MagnificationTextureFilter; mips?: boolean } = {}): THREE.WebGLRenderTarget {
  const t = new THREE.WebGLRenderTarget(w, h, {
    type: o.type ?? THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, stencilBuffer: false,
    magFilter: o.filter ?? THREE.LinearFilter, minFilter: o.mips ? THREE.LinearMipmapLinearFilter : (o.filter ?? THREE.LinearFilter),
    generateMipmaps: !!o.mips,
  })
  t.texture.wrapS = t.texture.wrapT = THREE.ClampToEdgeWrapping
  return t
}

export interface ShaderFrame {
  /** the scene's G attachment and depth, when the world was drawn into the MRT target */
  gb: THREE.Texture | null
  depth: THREE.Texture | null
  camera: THREE.PerspectiveCamera
  sunY: number
  timeS: number
}

export class ShaderLayer {
  private target: ShaderId = 'original'
  private mode: ShaderMode = '3d'
  /** what was last drawn (style key, e.g. 'cel3d'), or 'original' when bypassed */
  private shown = 'original'
  private fromKey: string | null = null
  private fadeT0 = -1e9
  private readonly fadeMs = 250
  private lastDraw = -1e9
  private readonly passes = new Map<string, FullscreenPass>()
  private readonly U: Record<string, THREE.IUniform>
  private readonly blit: FullscreenPass
  private readonly gpack: FullscreenPass
  /** the look's finished frame, out res, mipmapped (the flattening and the halftone read its levels) */
  readonly lookRT = rt(2, 2, { mips: true })
  private outs = [rt(2, 2), rt(2, 2)]
  private cur = 0
  private fromLive = false
  private flat = rt(2, 2, { type: THREE.HalfFloatType })
  private wide = rt(2, 2, { type: THREE.HalfFloatType })
  private edge = rt(2, 2)
  private gbuf: THREE.WebGLRenderTarget
  // landscape buffers (see shaders/landscape.ts)
  /** the layer pass writes two attachments: (ridge distance, mass light, silhouette, ridge depth) and the mass colour */
  private layer = new THREE.WebGLRenderTarget(2, 2, { count: 2, type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false })
  private air = rt(16, 2, { type: THREE.HalfFloatType })
  private pal = [rt(9, 2, { type: THREE.HalfFloatType, filter: THREE.NearestFilter }), rt(9, 2, { type: THREE.HalfFloatType, filter: THREE.NearestFilter })]
  private palCur = 0
  /** the palette eases toward each frame's inks; it snaps on the first frame of a style */
  private palFresh = true
  private qual = 1
  private size = { outW: 2, outH: 2, inW: 2, inH: 2, cssW: 1, cssH: 1, workW: 2, workH: 2 }
  /** false when the context cannot draw into two float attachments: 3D falls back to 2D */
  readonly mrt: boolean
  private reduced = false
  calm = new THREE.Vector4(0, 0, 0, 0)
  /** the look's grade saturation (set by the engine as looks fade) */
  chroma = 1
  /** 1 for a look that stays on paper at night (Sumi, Pyrograph): the styles keep the light stock */
  paper = 0

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    const gl = renderer.getContext() as WebGL2RenderingContext
    this.mrt = !!gl.getParameter && (gl.getParameter(gl.MAX_DRAW_BUFFERS) as number) >= 2 && !!renderer.extensions.get('EXT_color_buffer_float')
    this.U = {
      uRes: { value: new THREE.Vector2() }, uPx: { value: 1 }, uTime: { value: 0 }, uDark: { value: 0 },
      uAmount: { value: 1 }, uLine: { value: 1 }, uScreen: { value: 1 }, uBoil: { value: 1 }, uFade: { value: 1 },
      uBg: { value: new THREE.Color() }, uBgL: { value: LIGHT_STOCK.clone() }, uBgD: { value: DARK_STOCK.clone() },
      uCalm: { value: this.calm }, uChroma: { value: 1 }, uK: { value: new Float32Array(16).fill(1) },
      uSrc: { value: null }, uFlat: { value: null }, uEdge: { value: null }, uFrom: { value: null }, uWide: { value: null },
      uWideTexel: { value: new THREE.Vector2() },
      uLod: { value: 0 }, uStep: { value: 1 }, uSrcTexel: { value: new THREE.Vector2() },
      uIn: { value: null }, uInLod: { value: 0 }, uTexel: { value: new THREE.Vector2() }, uCellLod: { value: 0 },
      uSurf: { value: null }, uAux: { value: null },
      uGeo: { value: null }, uLayer: { value: null }, uMass: { value: null }, uAir: { value: null }, uPal: { value: null }, uPrev: { value: null },
      uViewRot: { value: new THREE.Matrix3() }, uCamXZ: { value: new THREE.Vector2() }, uQual: { value: 1 }, uPalMix: { value: 1 },
      uLayerTexel: { value: new THREE.Vector2() }, uLayerPx: { value: 1 }, uPixAng: { value: 0.001 },
      uFogP: { value: new THREE.Vector4(0, 1, 0.5, 0) },
      uMoonP: { value: new THREE.Vector4(0, 1, 0, 0.0115) }, uSunD: { value: new THREE.Vector3(0, 1, 0) },
    }
    this.blit = new FullscreenPass({ name: 'tw-shader-blit', fragment: BLIT, uniforms: { uSrc: { value: null } } })
    this.gpack = new FullscreenPass({
      name: 'tw-shader-gpack', chunks: [slDepth], fragment: GPACK,
      uniforms: { tGB: { value: null }, tDepth: { value: null }, uProjInv: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uCamPos: { value: new THREE.Vector3() } },
    })
    this.gbuf = new THREE.WebGLRenderTarget(2, 2, { count: 3, type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false })
    this.gbuf.textures[0].minFilter = this.gbuf.textures[0].magFilter = THREE.LinearFilter
    this.gbuf.textures[1].minFilter = this.gbuf.textures[1].magFilter = THREE.NearestFilter
    this.gbuf.textures[2].minFilter = this.gbuf.textures[2].magFilter = THREE.NearestFilter
    // the geometry attachment in full floats: world-pinned textures need centimetres at kilometres
    this.gbuf.textures[2].type = THREE.FloatType
    this.gbuf.textures.forEach((t) => { t.generateMipmaps = false })
    this.hookLook()
    window.addEventListener(PARAMS_EVENT, () => { this.kTo = this.lookTarget() })
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    this.reduced = !!mq?.matches
    mq?.addEventListener?.('change', (e) => { this.reduced = e.matches })
  }

  // ── a look owns the world, a shader owns the drawing ──
  // Under a style the look hands over its graded world and not its own drawing: its toon bands,
  // flattening and detail fade (the world materials read these uniforms) and its final pass draws
  // lookWorld rather than lookShade (Post.uLookStyle). The style's "Look's own style" parameter
  // brings the look's drawing back; 1 is the two stacked. Original is k = 1: every value as written.
  private kFrom = 1
  private kTo = 1
  private lookTarget(): number { return this.target === 'original' ? 1 : lookStyleOf(this.target) }
  /** how much of the look's own drawing is on, eased with the dissolve between styles */
  lookK(): number {
    const f = Math.min(1, Math.max(0, (performance.now() - this.fadeT0) / this.fadeMs))
    return f >= 1 ? this.kTo : this.kFrom + (this.kTo - this.kFrom) * f * f * (3 - 2 * f)
  }
  private hookLook(): void {
    const hook = (u: THREE.IUniform, out: (base: number, k: number) => number): void => {
      let base = u.value as number
      Object.defineProperty(u, 'value', {
        get: () => { const k = this.lookK(); return k >= 1 ? base : out(base, k) },
        set: (v: number) => { base = v },
        enumerable: true, configurable: true,
      })
    }
    hook(GL.uToon, (b, k) => b * k)
    hook(GL.uFlatten, (b, k) => b * k)
    hook(GL.uDetail, (b, k) => 1 - (1 - b) * k)
    hook(PU.uLookStyle, (_b, k) => k)
  }

  private pass(name: string): FullscreenPass {
    let p = this.passes.get(name)
    if (!p) {
      p = new FullscreenPass({ name: `tw-shader-${name}`, fragment: SOURCES[name], uniforms: this.U })
      this.passes.set(name, p)
    }
    return p
  }

  /** compiles every program up front, so the first switch doesn't stall a frame */
  warm(): void {
    for (const k of Object.keys(SOURCES)) this.renderer.compile(this.pass(k).mesh, new THREE.OrthographicCamera())
  }

  shader(): ShaderId { return this.target }
  shaderMode(): ShaderMode { return this.mode }
  /** the route actually drawing: 3D needs two float colour attachments */
  effectiveMode(): '3d' | '2d' | '2d-fallback' {
    if (this.mode === '2d' && !SCENE_ONLY.has(this.target)) return '2d'
    return this.mrt ? '3d' : '2d-fallback'
  }

  private key(): string {
    if (this.target === 'original') return 'original'
    return this.effectiveMode() === '3d' ? `${this.target}3d` : this.target
  }

  set(id: ShaderId): void {
    if (!SHADER_IDS.includes(id)) throw new Error(`unknown shader "${id}" — valid: ${SHADER_IDS.join(', ')}`)
    if (id === this.target) return
    this.beginFade()
    this.target = id
    this.kTo = this.lookTarget()
  }

  setMode(m: ShaderMode): void {
    if (m !== '3d' && m !== '2d') throw new Error(`unknown shader mode "${m}" — valid: 3d, 2d`)
    if (m === this.mode) return
    if (this.target !== 'original' && !SCENE_ONLY.has(this.target)) this.beginFade()
    this.mode = m
  }

  private beginFade(): void {
    this.kFrom = this.lookK()
    const now = performance.now()
    // what is on screen right now becomes the frame we dissolve from
    if (this.shown === 'original') { this.fromLive = true; this.fromKey = 'original' }
    else { this.fromLive = false; this.fromKey = this.shown; this.cur = 1 - this.cur }
    this.fadeT0 = now
  }

  private fading(now: number): boolean { return now - this.fadeT0 < this.fadeMs }

  /** true while the look's frame must be routed through the layer */
  active(): boolean { return this.target !== 'original' || this.fading(performance.now()) || this.shown !== 'original' }

  /** true when the world should be drawn into the two-attachment target this frame */
  wantsGeo(): boolean { return this.active() && this.key().endsWith('3d') }

  /** Pop and Off-Register are drawn on twos and threes: between their frames the last one holds */
  hold(now: number): boolean {
    if (!this.active() || this.fading(now) || this.shown !== this.key()) return false
    const fps = STYLES[this.key()]?.fps
    return !!fps && !this.reduced && now - this.lastDraw < 1000 / fps - 4
  }

  /** a G attachment target matched to the internal-res world target */
  resize(o: { outW: number; outH: number; inW: number; inH: number; cssW: number; cssH: number; work: number }): void {
    const workW = Math.max(2, Math.round(o.outW * o.work)), workH = Math.max(2, Math.round(o.outH * o.work))
    this.size = { outW: o.outW, outH: o.outH, inW: o.inW, inH: o.inH, cssW: o.cssW, cssH: o.cssH, workW, workH }
    this.lookRT.setSize(o.outW, o.outH)
    for (const t of this.outs) t.setSize(o.outW, o.outH)
    this.flat.setSize(workW, workH)
    this.edge.setSize(workW, workH)
    this.wide.setSize(Math.max(1, Math.round(o.cssW / 4)), Math.max(1, Math.round(o.cssH / 4)))
    this.gbuf.setSize(o.inW, o.inH)
    // the landscape layer pass reads at about one texel per css px: its lines are drawn ~1.5 px wide
    this.qual = o.work < 0.9 ? 0 : 1
    this.layer.setSize(Math.max(2, Math.min(o.inW, Math.round(o.cssW * (this.qual ? 1.25 : 1)))), Math.max(2, Math.min(o.inH, Math.round(o.cssH * (this.qual ? 1.25 : 1)))))
  }

  private uniformsFor(w: number, h: number, px: number, f: ShaderFrame): void {
    const U = this.U
    U.uRes.value.set(w, h)
    U.uPx.value = px
    U.uTime.value = this.reduced ? 0 : f.timeS
    // the studio styles' line, screen and boil are their parameters (slots 2, 7, 9; neutral at 1)
    const k = U.uK.value as Float32Array
    const screened = this.target === 'pop' || this.target === 'print'
    U.uLine.value = k[2]
    U.uScreen.value = screened ? k[7] : 1
    U.uBoil.value = this.reduced ? 0 : screened ? k[9] : 1
    const dark = Math.min(1, Math.max(0, (0.06 - f.sunY) / 0.14)) * (1 - this.paper)
    U.uDark.value = dark * dark * (3 - 2 * dark)
    ;(U.uBg.value as THREE.Color).copy(LIGHT_STOCK).lerp(DARK_STOCK, U.uDark.value)
    const c = Math.min(1, Math.max(0, (this.chroma - 0.15) / 0.45))
    U.uChroma.value = c * c * (3 - 2 * c)
    U.uFade.value = 1
  }

  /** draws the style over `lookRT` into the current output, then shows it on the canvas */
  render(f: ShaderFrame): void {
    const r = this.renderer
    const now = performance.now()
    const key = this.key()
    const s = STYLES[key]
    const { outW, outH, cssW, cssH, workW, workH } = this.size
    const U = this.U
    const fadeF = Math.min(1, (now - this.fadeT0) / this.fadeMs)
    const fading = fadeF < 1

    if (key === 'original' && !fading) {
      // nothing to draw: the next frame bypasses the layer and the look renders straight to the canvas
      this.shown = 'original'
      this.fromKey = null
      U.uSrc.value = this.lookRT.texture
      this.blit.uniforms.uSrc.value = this.lookRT.texture
      this.blit.render(r, null)
      return
    }

    U.uSrc.value = this.lookRT.texture
    slotsOf(this.target, U.uK.value as Float32Array)
    const geoNow = !!(s.geo && f.gb && f.depth)
    if (geoNow) {
      const gp = this.gpack.uniforms
      gp.tGB.value = f.gb
      gp.tDepth.value = f.depth
      gp.uProjInv.value.copy(f.camera.projectionMatrixInverse)
      gp.uCamWorld.value.copy(f.camera.matrixWorld)
      gp.uCamPos.value.copy(f.camera.position)
      this.gpack.render(r, this.gbuf)
    } else if (s.fake) {
      this.uniformsFor(this.gbuf.width, this.gbuf.height, this.gbuf.width / cssW, f)
      this.pass('gfake').render(r, this.gbuf)
    }
    if (geoNow || s.fake) {
      U.uSurf.value = this.gbuf.textures[0]
      U.uAux.value = this.gbuf.textures[1]
      U.uGeo.value = this.gbuf.textures[2]
    }
    if (geoNow && !s.layer) {
      this.uniformsFor(workW, workH, workW / cssW, f)
      U.uTexel.value.set(1 / workW, 1 / workH)
      this.pass('gedges').render(r, this.edge)
      U.uEdge.value = this.edge.texture
    }
    // the layer pass reads the flattened frame for its mass colour, so the flattening comes first
    if (s.flat) {
      this.uniformsFor(workW, workH, workW / cssW, f)
      U.uLod.value = Math.max(0, Math.log2(outW / cssW) - 0.5)
      U.uStep.value = s.flat
      U.uSrcTexel.value.set(1 / cssW, 1 / cssH)
      this.pass('flatten').render(r, this.flat)
      U.uFlat.value = this.flat.texture
    }
    if (s.layer) {
      ;(U.uViewRot.value as THREE.Matrix3).setFromMatrix4(f.camera.matrixWorldInverse)
      ;(U.uCamXZ.value as THREE.Vector2).set(f.camera.position.x, f.camera.position.z)
      U.uPixAng.value = (2 * Math.tan(THREE.MathUtils.degToRad(f.camera.fov) / 2)) / (f.camera.zoom * cssH)
      // the composite's own fog inputs, read only, so the veil is the look's fog (see veilOf)
      ;(U.uFogP.value as THREE.Vector4).set(f.camera.position.y, CU.uFog.value, GL.uSunDir.value.y, GL.uTime.value)
      // the moon's disc as Composite draws it (moonR: MOON_R0 · scale · the cinematic long lens)
      const md = GL.uMoonDir.value as THREE.Vector3
      ;(U.uMoonP.value as THREE.Vector4).set(md.x, md.y, md.z, 0.0115 * CU.uMoonScale.value * (1 + 5.5 * CU.uMoonCine.value))
      ;(U.uSunD.value as THREE.Vector3).copy(GL.uSunDir.value as THREE.Vector3)
      U.uQual.value = this.qual
      const lw = this.layer.width, lh = this.layer.height
      this.uniformsFor(lw, lh, lw / cssW, f)
      U.uLayerTexel.value.set(1 / lw, 1 / lh)
      U.uLayerPx.value = lw / cssW
      this.pass('layer').render(r, this.layer)
      U.uLayer.value = this.layer.textures[0]
      U.uMass.value = this.layer.textures[1]
    }
    if (s.air) {
      this.uniformsFor(16, 2, 1, f)
      this.pass('air').render(r, this.air)
      U.uAir.value = this.air.texture
    }
    if (s.wide) {
      const ww = this.wide.width, wh = this.wide.height
      this.uniformsFor(ww, wh, ww / cssW, f)
      U.uLod.value = Math.max(0, Math.log2(outW / ww) + 1)
      U.uStep.value = 2.6
      U.uSrcTexel.value.set(1 / ww, 1 / wh)
      this.pass('flatten').render(r, this.wide)
      U.uWide.value = this.wide.texture
      U.uWideTexel.value.set(1 / ww, 1 / wh)
    }
    if (s.pal) {
      const fresh = this.palFresh || this.shown !== key
      this.uniformsFor(9, 2, 1, f)
      U.uPrev.value = this.pal[1 - this.palCur].texture
      U.uPalMix.value = fresh ? 1 : 0.12
      this.pass('palette').render(r, this.pal[this.palCur])
      U.uPal.value = this.pal[this.palCur].texture
      this.palCur = 1 - this.palCur
      this.palFresh = false
    }
    if (s.edges) {
      this.uniformsFor(workW, workH, workW / cssW, f)
      U.uIn.value = this.lookRT.texture
      U.uInLod.value = 0
      U.uTexel.value.set(1 / workW, 1 / workH)
      this.pass('edges').render(r, this.edge)
      U.uEdge.value = this.edge.texture
    }
    this.uniformsFor(outW, outH, outW / cssW, f)
    U.uCellLod.value = Math.max(0, Math.log2((outW / cssW) * U.uScreen.value))
    if (fading) {
      U.uFrom.value = this.fromLive ? this.lookRT.texture : this.outs[1 - this.cur].texture
      U.uFade.value = fadeF * fadeF * (3 - 2 * fadeF)
    }
    const out = this.outs[this.cur]
    this.pass(s.final).render(r, out)
    this.shown = key
    this.lastDraw = now
    this.present()
  }

  /** shows the last drawn frame (a held frame of Pop or Off-Register costs one blit) */
  present(): void {
    this.blit.uniforms.uSrc.value = this.outs[this.cur].texture
    this.blit.render(this.renderer, null)
  }

  dispose(): void {
    for (const p of this.passes.values()) p.dispose()
    this.blit.dispose(); this.gpack.dispose()
    for (const t of [this.lookRT, ...this.outs, this.flat, this.wide, this.edge, this.gbuf, this.layer, this.air, ...this.pal]) t.dispose()
  }
}
