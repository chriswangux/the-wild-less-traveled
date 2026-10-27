/**
 * Landscape drawing languages for the shader layer (Shader.ts composes these with its HEAD + G chunks).
 *
 * The studio styles (Cel, Pop, Off-Register, Ink & Wash) were drawn for objects on a table at one
 * distance: every tree and terrain facet got a line, and value steps were cut from per-pixel light.
 * A valley reads by different signals, and these four use them first:
 *  - distance: aerial perspective, layered planes, the far world simplified harder than the near
 *  - silhouettes: lines only where the far side is ≥ ~1.5× as far (ridges, skylines, near trees),
 *    never tree-against-tree or facet-against-facet
 *  - masses: the forest and the far slopes are read from wide, depth-aware averages, not per pixel
 *  - the sky: kept clean, laid as its own plate
 *
 * Shared buffers (all built in Shader.ts):
 *  - uGeo   (G-buffer res, nearest): world y, view distance (m), x and z relative to the camera
 *  - uLayer (G-buffer res, linear):  r ridge — css px to the top edge of this layer (land), to the
 *           skyline below (sky) or to the far shore (lake), /256; g key light averaged over a
 *           depth-aware disc (mass shading); b selective silhouette on the near side; a shoreline
 *  - uAir   (16×2): the sky colour at the horizon (row 0) and overhead (row 1) per screen column;
 *           with no sky in view, the colour of the farthest land
 *  - uPal   (9×2): the frame's inks — five depth planes lit and shade, sky, snow, cloud, lake — plus the plane cuts and stats
 */

export const LAND = /* glsl */ `
uniform sampler2D uGeo, uLayer, uMass, uAir, uPal;
uniform mat3 uViewRot;   // world → view rotation
uniform float uQual;     // 1 on high / ultra, 0 on the lighter tiers
uniform vec2 uCamXZ;     // camera x/z: uGeo stores x/z relative to it
/** finish() without its title window: under the wordmark these keep their own picture (their texture
 *  is already calmed there), because a soft window of the bare look reads as a pasted-on rectangle */
vec3 finishL(vec3 styled) {
  vec4 s4 = texture(uSrc, vUv);
  styled = mix(styled, s4.rgb, 1.0 - s4.a);
  vec3 c = mix(s4.rgb, styled, uAmount * uK[0]);
  if (uFade < 1.0) c = mix(texture(uFrom, vUv).rgb, c, uFade);
  float n = hsHash(vec3(gl_FragCoord.xy, 3.1)) - hsHash(vec3(gl_FragCoord.yx, 7.7));
  return c + n / 255.0;
}
float skyOf(vec2 uv) { return 1.0 - smoothstep(0.0, 0.2, texture(uSurf, uv).a); }
vec3 airAt(float x, float h) { return mix(texture(uAir, vec2(x, 0.25)).rgb, texture(uAir, vec2(x, 0.75)).rgb, h); }
vec3 camFwd() { return -vec3(uViewRot[0][2], uViewRot[1][2], uViewRot[2][2]); }
vec3 camRight() { return vec3(uViewRot[0][0], uViewRot[1][0], uViewRot[2][0]); }
/** the depth-aware stroke source: samples on another layer (a ridge, the sky) do not bleed in */
float sameLayer(vec3 a0, vec2 uv) { vec3 a = gA(uv); return exp(-pow((a.g - a0.g) * 16.0 / 0.45, 2.0)); }
float stepAA(float edge, float x, float e) { return smoothstep(edge - e, edge + e, x); }
/** the layer buffer, unfiltered: its alpha is the depth of this layer's skyline and must not blend across one */
vec4 layerAt(vec2 uv) { ivec2 s = textureSize(uLayer, 0); return texelFetch(uLayer, clamp(ivec2(uv * vec2(s)), ivec2(0), s - 1), 0); }
/** frame inks (Park Poster, Woodblock): see PALETTE */
vec3 ink(int i, int row) { return texelFetch(uPal, ivec2(i, row), 0).rgb; }
vec4 inkA(int i, int row) { return texelFetch(uPal, ivec2(i, row), 0); }
/** which of the five depth planes a depth falls in: the cuts sit in the gaps of the frame's depth
 *  histogram (see PALETTE), so they fall on ridgelines rather than across a slope. Continuous: the
 *  integer part is the plane, the fraction how far through it. */
float planeOf(float d) {
  vec4 c = inkA(8, 0), st = inkA(6, 0);
  float e0 = st.x, e1 = c.x, k = 0.0;
  if (d >= c.x) { e0 = c.x; e1 = c.y; k = 1.0; }
  if (d >= c.y) { e0 = c.y; e1 = c.z; k = 2.0; }
  if (d >= c.z) { e0 = c.z; e1 = c.w; k = 3.0; }
  if (d >= c.w) { e0 = c.w; e1 = st.y; k = 4.0; }
  return k + clamp((d - e0) / max(e1 - e0, 1e-3), 0.0, 0.999);
}
/** mass light over a wider reach (four more taps of the layer, kin only): one light and one shade per form */
float broadLight(vec2 uv, float d0, float r) {
  vec2 o = r * uPx / uRes;
  float s = texture(uLayer, uv).g * 2.0, w = 2.0;
  for (int k = 0; k < 4; k++) {
    vec2 q = uv + o * vec2(k == 0 ? 1.0 : k == 1 ? -1.0 : 0.0, k == 2 ? 1.0 : k == 3 ? -1.0 : 0.0);
    vec4 l = texture(uLayer, q);
    float wk = exp(-pow((l.a - d0) * 16.0 / 0.5, 2.0));
    s += l.g * wk; w += wk;
  }
  return s / w;
}
vec3 chroma(vec3 c, float k) { return max(mix(vec3(luma(c)), c, k), vec3(0.0)); }

// ── form: the geometry under the style ──────────────────────────────────────────────────────────
// Every style keeps the 3D form readable and lays its language on top: a lit, a shade and a deep
// value inside every plane from the per-pixel key light, ridge and gully lines from the world
// normals, the look's own detail (snowline, strata, trees) carried through, and textures pinned
// to the world rather than the screen. Simplification is graded by distance — full detail near
// and in the middle ground, the far planes simplified as aerial perspective does.
uniform float uPixAng;   // metres per css px, per metre of distance (2·tan(fov/2) / css height)
vec3 camUp() { return vec3(uViewRot[0][1], uViewRot[1][1], uViewRot[2][1]); }
/** world position (uGeo keeps x/z relative to the camera, in full floats) */
vec3 worldAt(vec2 uv) { vec4 g = texture(uGeo, uv); return vec3(uCamXZ.x + g.b, g.r, uCamXZ.y + g.a); }
/** the sky's direction, from the 60 km shell the G pass parks it on */
vec3 skyDir(vec2 uv) { vec4 g = texture(uGeo, uv); vec2 xz = g.ba / max(g.g, 1.0); return vec3(xz.x, sqrt(max(1.0 - dot(xz, xz), 0.0)), xz.y); }
/** how much of the geometry's own detail a pixel keeps: all of it near and in the middle ground */
float detailAt(float dist, float id) {
  float d = 1.0 - 0.8 * smoothstep(3500.0 * uK[6], 16000.0 * uK[6], dist);
  return abs(id - 20.0) < 0.5 ? min(d, 0.45) : d;
}
/** value noise pinned to the world: features ~px css px wide at this distance, the octave swapped
 *  smoothly as the distance doubles so it never swims, pops or aliases. stretch > 1 draws the cells
 *  out along world up, which on a slope is the fall line (and on flat ground does nothing). */
float worldNoise(vec3 P, float dist, float px, float stretch, float seed) {
  float f = log2(max(dist * uPixAng * px, 1e-3));
  float k = floor(f), t = f - k;
  vec3 s = vec3(1.0, 1.0 / stretch, 1.0);
  vec3 q0 = P * s / exp2(k), q1 = P * s / exp2(k + 1.0);
  return mix(hsNoise(q0 + seed), hsNoise(q1 + seed * 1.7 + 13.1), t);
}
/** the look itself, filtered by distance: nearly crisp in front, the flattened frame further out */
vec3 lookAt(vec2 uv, float dist) {
  vec3 s = textureLod(uSrc, uv, log2(max(uPx, 1.0)) + 0.5).rgb;
  return mix(s, texture(uFlat, uv).rgb, mix(0.3, 1.0, smoothstep(120.0, 2500.0, dist)));
}
/** the source's own brightness, unflattened: the snowline is drawn from this, so the snow keeps
 *  the patches the scene laid on each ridge rather than a mean of snow and rock */
float srcLum(vec2 uv) { return luma(textureLod(uSrc, uv, log2(max(uPx, 1.0)) + 0.5).rgb); }
/** the snowline's threshold on srcLum: snow turned from the sun is still far brighter than rock in
 *  the same shade, so near and mid the cut follows the key light (and the shaded snowfields stay
 *  snow); far off it falls back to one cut on the mass */
float snowCutAt(vec2 uv, vec4 snow, float detail, float farK) {
  return luma(snow.rgb) * mix(farK, min(0.55 + 0.6 * gLight(uv), 0.85), detail);
}
/** the key light (N·L × shadow) with a whisper of filtering; the forest's needles are averaged
 *  into crowns near and into a mass further out; the far planes take the mass light */
float formLight(vec2 uv, vec4 lay, float id, float dist, float detail) {
  vec2 o = mix(1.25, 3.0, smoothstep(400.0, 4000.0, dist)) * uPx / uRes;
  float l = gLight(uv) * 0.4 + 0.15 * (gLight(uv + o) + gLight(uv - o) + gLight(uv + vec2(o.x, -o.y)) + gLight(uv - vec2(o.x, -o.y)));
  if (abs(id - 30.0) < 0.5) l = mix(l, lay.g, mix(0.25, 0.85, smoothstep(150.0, 1400.0, dist)));
  return mix(l, lay.g, sat(0.85 * (1.0 - detail) * (2.0 - uK[1]) + (1.0 - uK[1]) * 0.6));
}
/** how soft a value step's edge is: crisp near, wider as the mesh's own facets start to read as noise */
float stepSoft(float fl, float dist, float detail) { return 0.015 + 0.06 * smoothstep(500.0, 5000.0, dist) + 0.05 * (1.0 - detail) + fwidth(fl) * 0.5; }
/** how much of a pixel is the look's own fog: the composite's valley haze, ground pools and
 *  inversion band (Composite.airAndFog) recomputed along the same ray, so the veil is the look's
 *  own fog rather than a guess from colour. Form is redrawn through it only as far as the look lets
 *  it show, so a fog bank stays a fog bank. The far ranges' recession is the planes' job, not this. */
uniform vec4 uFogP;   // camera y, the look's fog (× the Fog control), sun height, time
/** how far a look's colour is from grey: a meadow, the alpenglow, a lit larch. A plane ink is
 *  allowed to drown grey rock in its own colour, never a meadow: the stencil keeps what is coloured. */
float colourful(vec3 c) {
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b));
  return smoothstep(0.1, 0.32, (mx - mn) / max(mx, 1e-3));
}
/** the look's greens, read as greens: the valley haze tilts a meadow toward teal, which a plate
 *  ink or a pigment snaps to grey-blue. Where green leads, lean it toward sap green, value kept. */
vec3 verdant(vec3 c) {
  float g = smoothstep(0.0, 0.1, (c.g - max(c.r, c.b)) / max(c.g, 1e-3));
  vec3 sap = vec3(0.34, 0.5, 0.24);
  return mix(c, sap * (luma(c) / luma(sap)), g * 0.65);
}
uniform vec4 uMoonP;  // the moon's direction and its drawn angular radius (Composite.moonR)
uniform vec3 uSunD;   // the sun's direction
/** where a disc stencil may be cut: on the moon or the sun. Brightness alone cut moonlit clouds into
 *  the moon, one cream blob. By day the moon is the faint ghost it is in the sky, never a paper disc. */
float discGate(vec2 uv) {
  vec3 d = skyDir(uv);
  float m = acos(clamp(dot(d, uMoonP.xyz), -1.0, 1.0)) - uMoonP.w * 1.02;
  float s = acos(clamp(dot(d, uSunD), -1.0, 1.0)) - 0.03;
  float day = smoothstep(-0.04, 0.12, uSunD.y);
  return max((1.0 - smoothstep(0.0, 0.004, m)) * mix(1.0, 0.25, day), 1.0 - smoothstep(0.0, 0.004, s));
}
/** the moon's own light on the sky round it, the corona and the faint 22° ring the composite adds,
 *  as a factor on a cloud threshold: glow alone is never cut as a cloud, a real cloud over it still is.
 *  (A hole cut round the moon instead left a dark oval in the clouds wherever the moon itself was hidden.) */
float moonLift(vec2 uv) {
  float ang = acos(clamp(dot(skyDir(uv), uMoonP.xyz), -1.0, 1.0)), r = uMoonP.w;
  float vis = smoothstep(-0.06, 0.02, uMoonP.y) * smoothstep(0.1, -0.1, uSunD.y);
  float cor = exp(-max(ang - r, 0.0) / (r * 0.7)) * 1.4 + exp(-max(ang - r, 0.0) / (r * 3.0)) * 0.5;
  float ring = exp(-pow((ang - 0.384) / 0.035, 2.0)) * 0.7;
  return 1.0 + (cor + ring) * vis;
}
/** the moon's disc, drawn from its direction rather than cut from brightness: a round paper disc
 *  wherever the sky shows it, clipped only by the frame or a ridge, never by its own dark maria */
float moonDiscK(vec2 uv) {
  float ang = acos(clamp(dot(skyDir(uv), uMoonP.xyz), -1.0, 1.0));
  float aa = clamp(fwidth(ang), 1e-5, uMoonP.w * 0.3);
  float day = smoothstep(-0.04, 0.12, uSunD.y);
  return (1.0 - smoothstep(uMoonP.w - aa, uMoonP.w + aa, ang)) * smoothstep(-0.03, 0.03, uMoonP.y) * mix(1.0, 0.25, day);
}
/** snow lies above the terrain's snowline (Terrain.ts, ~415–720 m); below it a bright patch is a cloud
 *  or moonlit haze over the land, never a snowfield. The far ranges carry their own line, by band */
float snowGround(float id, vec3 P) {
  if (abs(id - 20.0) > 0.5) return smoothstep(430.0, 560.0, P.y);
  // the far bands (FarRanges.ts): crests of 1.5, 2.25 and 3.2 km, snow from ~0.66 of the crest
  float r = length(P.xz), crest = r < 6200.0 ? 1500.0 : r < 10750.0 ? 2250.0 : 3200.0;
  return smoothstep(crest * 0.6, crest * 0.68, P.y);
}
/** the moon's lit face inside its disc, so the phase and the darker maria print: 1 on the lit face,
 *  0 on the dark limb. Read at a soft mip so a halftoned moon's dots fill in; off the moon, 1 */
float moonFace(vec2 uv, float skyL) {
  float l = luma(textureLod(uSrc, uv, 1.5).rgb);
  return mix(1.0, mix(0.35, 1.0, smoothstep(skyL * 1.05, skyL * 1.05 + 0.3, l)), smoothstep(0.0, 0.004, uMoonP.w * 1.4 - acos(clamp(dot(skyDir(uv), uMoonP.xyz), -1.0, 1.0))));
}
/** 1 on land within a few px of the lake: the shore is a light line of sand and wet stone, so a
 *  silhouette cut there in the deep ink would ring the lake in black */
float byLake(vec2 uv) {
  vec2 o = 4.0 * uPx / uRes;
  float k = 0.0;
  for (int i = 0; i < 4; i++) {
    vec2 q = uv + o * vec2(i == 0 ? 1.0 : i == 1 ? -1.0 : 0.0, i == 2 ? 1.0 : i == 3 ? -1.0 : 0.0);
    k = max(k, 1.0 - step(0.5, abs(gId(gA(q)) - 5.0)));
  }
  return k;
}
/** where the sun's disc may be cut from brightness */
float sunGate(vec2 uv) { return 1.0 - smoothstep(0.0, 0.004, acos(clamp(dot(skyDir(uv), uSunD), -1.0, 1.0)) - 0.03); }
float hFog(float roy, vec3 rd, float dist, float density, float falloff, float baseY) {
  float a = density * exp(-falloff * (roy - baseY));
  float b = falloff * rd.y * dist;
  float od = abs(b) > 1e-4 ? a * dist * (1.0 - exp(-b)) / b : a * dist;
  return 1.0 - exp(-max(od, 0.0));
}
float slabOf(float roy, vec3 rd, float dist, float y0, float y1) {
  if (abs(rd.y) < 1e-5) return (roy > y0 && roy < y1) ? dist : 0.0;
  float ta = (y0 - roy) / rd.y, tb = (y1 - roy) / rd.y;
  return max(min(max(ta, tb), dist) - max(min(ta, tb), 0.0), 0.0);
}
/** the fog's optical share of the light along this pixel's ray */
float fogOf(vec2 uv, float dist) {
  vec3 ro = vec3(uCamXZ.x, uFogP.x, uCamXZ.y);
  vec3 rd = (worldAt(uv) - ro) / max(dist, 1.0);
  float f = hFog(ro.y, rd, dist, 0.0011 * uFogP.y, 0.012, 0.0);
  float pool = (1.0 - smoothstep(0.08, 0.5, uFogP.z) * 0.75) * uFogP.y;
  vec3 pm = ro + rd * min(dist, 2500.0) * 0.55;
  float tear = smoothstep(0.28, 0.78, hsNoise(vec3(pm.xz * 0.0011 + uFogP.w * vec2(0.0016, 0.0007), 0.0)));
  float ground = hFog(ro.y, rd, dist, 0.0042, 0.05, -4.0) * mix(0.3, 1.0, tear);
  float band = 1.0 - exp(-slabOf(ro.y, rd, dist, 60.0, 150.0) * 0.00055 * mix(0.15, 1.0, 1.0 - tear));
  return 1.0 - (1.0 - f) * (1.0 - ground * pool) * (1.0 - band * pool);
}
float veilOf(vec2 uv, vec3 c, float dist, float sky) {
  if (sky > 0.5 || dist > 50000.0) return 0.0;
  float f = fogOf(uv, dist);
  // that is the fog's share of the light. The composite's own air (aerial perspective, thickened for
  // drama in the valley) is not in that sum, and a bright fog over dark ground owns more of the picture
  // than its optical depth says; so where the ray is in the fog at all, a pixel the composite has
  // already turned to the fog's colour is taken as veiled. Read off the raw picture, not the look's
  // softened copy: a dark forest under thin haze is still a forest
  vec3 s0 = textureLod(uSrc, uv, 1.0).rgb, A = airAt(uv.x, 0.0);
  float close = 1.0 - smoothstep(0.12, 0.5, length(s0 - A) / max(luma(A), 0.05));
  return sat(max(f * 0.6, close * smoothstep(0.06, 0.25, f))) * (1.0 - sky);
}
/** srcLum with the fog taken back out, so a pale fog bank over rock is not read as a snowfield */
float snowLum(vec2 uv, float dist) {
  float f = dist > 50000.0 ? 0.0 : min(fogOf(uv, dist), 0.8);
  return max(srcLum(uv) - luma(airAt(uv.x, 0.0)) * f, 0.0) / (1.0 - f);
}
/** a three-step value ladder: 0 deep shade (cast shadow, the side turned away), 0.5 shade, 1 lit */
float valueStep(float l, float lt, float e) {
  return 0.5 * stepAA(max(lt * 0.42, 0.04), l, e) + 0.5 * stepAA(max(lt * 0.92, 0.08), l, e);
}
/** the ladder as light: deep shade, shade, and the lit side keeping a little of its own gradation */
float steppedLight(float l, float lt, float e) {
  float s1 = stepAA(max(lt * 0.42, 0.04), l, e), s2 = stepAA(max(lt * 0.92, 0.08), l, e);
  return mix(mix(0.05, lt * 0.6, s1), max(mix(lt * 1.12, l, 0.35), lt * 0.6), s2);
}
/** re-cuts the look's smooth shading onto the ladder, keeping its colour and its detail */
vec3 restep(vec3 c, float l, float q, float k) { return c * mix(1.0, clamp((0.28 + 0.72 * q) / (0.28 + 0.72 * l), 0.4, 2.2), k); }
/** the look's local detail against its mass, with the light divided out: snow, strata, a meadow, a
 *  tree against the slope — what the surface is, not how it is lit (> 1 lighter than its mass) */
float albedoRatio(vec3 look, vec4 M, float l, vec4 lay) {
  return (luma(look) / max(M.a, 1e-3)) * (0.28 + 0.72 * lay.g) / (0.28 + 0.72 * l);
}
/** whether two G samples are the same surface (same object, about the same distance) */
float kin(vec3 a0, vec3 a) { return step(abs(gId(a) - gId(a0)), 0.5) * (1.0 - smoothstep(0.08, 0.16, abs(a.g - a0.g) * 16.0)); }
/** ridge (x) and gully (y) lines from how the world normal turns across the pixel: the tangent
 *  direction along each screen axis, and whether the normal tips toward it (convex) or away
 *  (concave). The probe spans a fixed ~7 m of ground where it can, so the same ridges are found
 *  at any range; the threshold rises with slope (rock is busy) and distance, and fades out in the
 *  far planes. Only between kin, so a silhouette is never mistaken for a crease. */
vec2 formLines(vec2 uv, vec3 a0, float dist, float detail, float gain) {
  float id = gId(a0);
  if (id < 5.5 || abs(id - 30.0) < 0.5) return vec2(0.0);
  float r = clamp(7.0 / max(dist * uPixAng, 1e-4), 1.4, 4.0);
  vec2 o = r * uPx / uRes;
  vec3 n0 = gN(uv);
  vec3 R = camRight(), Up = camUp();
  vec3 tx = normalize(R - n0 * dot(R, n0) + 1e-5), ty = normalize(Up - n0 * dot(Up, n0) + 1e-5);
  vec2 ux = vec2(o.x, 0.0), uy = vec2(0.0, o.y);
  float kx = kin(a0, gA(uv + ux)) * kin(a0, gA(uv - ux));
  float ky = kin(a0, gA(uv + uy)) * kin(a0, gA(uv - uy));
  float cx = dot(gN(uv + ux) - gN(uv - ux), tx) * kx;
  float cy = dot(gN(uv + uy) - gN(uv - uy), ty) * ky;
  // when clamped, the probe spans more or less ground than 7 m: scale back to per-7 m
  float span = r * dist * uPixAng / 7.0;
  float c = (cx + cy) / clamp(span, 0.25, 8.0);
  float slope = 1.0 - n0.y;
  float thr = mix(0.16, 0.3, smoothstep(0.25, 0.7, slope)) * mix(1.0, 1.6, smoothstep(800.0, 6000.0, dist)) / (gain * max(0.5 + 0.5 * uK[2], 0.05));
  float e = thr * 0.35;
  float fade = smoothstep(0.35, 0.75, detail);
  return vec2(smoothstep(thr - e, thr + e, c), smoothstep(thr - e, thr + e, -c)) * fade * min(uK[2], 1.0);
}
`

/** 2D route: no scene buffers, so a stand-in G-buffer from the frame (distance guessed from screen height) */
export const GFAKE = /* glsl */ `
layout(location = 1) out highp vec4 gAux;
layout(location = 2) out highp vec4 gGeo;
void main() {
  vec3 c = textureLod(uSrc, vUv, 2.0).rgb;
  float light = sat(luma(c) * 1.8);
  float dist = mix(60.0, 9000.0, pow(smoothstep(0.05, 0.8, vUv.y), 2.0));
  float logd = clamp(log2(dist) / 16.0, 0.0, 0.999);
  gl_FragColor = vec4(0.5, 1.0, light, 1.0);
  gAux = vec4(light, logd, 10.0 / 255.0, 1.0);
  // a stand-in ground under the frame, so world-pinned textures still have somewhere to sit
  gGeo = vec4(100.0, dist, (vUv.x - 0.5) * dist * 1.2, dist);
}`

/** 16×2: the air above each column, horizon and zenith */
export const AIR = /* glsl */ `
void main() {
  float xc = vUv.x;
  bool top = vUv.y > 0.5;
  float ylo = 1.0, yhi = 0.0;
  for (int j = 0; j < 24; j++) {
    for (int i = 0; i < 12; i++) {
      vec2 uv = vec2((float(i) + 0.5) / 12.0, (float(j) + 0.5) / 24.0);
      if (abs(uv.x - xc) > 0.22) continue;
      if (gId(gA(uv)) < 0.5) { ylo = min(ylo, uv.y); yhi = max(yhi, uv.y); }
    }
  }
  vec4 acc = vec4(0.0);
  float seen = 0.0;
  for (int j = 0; j < 24; j++) {
    for (int i = 0; i < 12; i++) {
      vec2 uv = vec2((float(i) + 0.5) / 12.0, (float(j) + 0.5) / 24.0);
      vec3 a = gA(uv);
      float sky = step(gId(a), 0.5);
      float wx = exp(-pow((uv.x - xc) / 0.18, 2.0)) + 0.03;
      float wy = top ? exp(-pow((yhi - uv.y) / 0.14, 2.0)) : exp(-pow((uv.y - ylo) / 0.08, 2.0));
      float w = wx * (sky * wy + (1.0 - sky) * 0.002 * pow(a.g, 8.0));
      acc += vec4(min(textureLod(uSrc, uv, 5.0).rgb, vec3(1.2)) * w, w);
      seen += sky * wx;
    }
  }
  gl_FragColor = vec4(acc.rgb / max(acc.a, 1e-6), sat(seen / 20.0));
}`

/**
 * G-buffer res, two targets.
 *  0: r ridge — css px/256 up to where this layer ends (land), down to the skyline (sky) or up to
 *     the far shore (lake); 4 when nothing ends it within reach. g key light averaged over a
 *     depth-aware disc (mass shading). b selective silhouette on the near side, and the shore.
 *     a the depth of this layer's own skyline: constant over a whole ridge, so planes posterise by it.
 *  1: rgb the look's colour averaged over the same depth-aware disc (mass colour), a its luma.
 * A step counts as a layer edge only where the depth jumps ≥ ~1.4× within a pixel or two: a valley
 * floor seen at a glance recedes fast, but smoothly, and is one plane.
 */
export const LAYER = /* glsl */ `
layout(location = 1) out highp vec4 gMass;
uniform vec2 uLayerTexel;
uniform float uLayerPx;   // layer texels per css px
void main() {
  vec3 a0 = gA(vUv);
  float id0 = gId(a0), d0 = a0.g;
  bool sky0 = id0 < 0.5, lake0 = abs(id0 - 5.0) < 0.5;
  vec2 up = vec2(0.0, uLayerPx * uLayerTexel.y) * (sky0 ? -1.0 : 1.0);
  int n = uQual > 0.5 ? 16 : 11;
  float base = uQual > 0.5 ? 1.48 : 1.8;
  float r = 4.0, prev = d0, po = 0.0, off = 1.0, top = sky0 ? 1.0 : d0;
  for (int k = 0; k < 16; k++) {
    if (k >= n) break;
    off *= base;
    vec2 uv = vUv + up * off;
    if (uv.y > 1.0 || uv.y < 0.0) break;
    vec3 a = gA(uv);
    float id = gId(a);
    if (sky0 || lake0) {
      if (sky0 ? id > 0.5 : abs(id - 5.0) > 0.5) { r = mix(po, off, 0.5) / 256.0; if (lake0) top = a.g; break; }
      po = off;
      continue;
    }
    bool sky = id < 0.5;
    if (sky || (a.g - prev) * 16.0 > 0.5) {
      // a candidate: halve the gap until it is a pixel or two wide and see if the jump is still there
      float lo = po, hi = off, gl = prev, gh = sky ? 2.0 : a.g;
      for (int b = 0; b < 7; b++) {
        if (hi - lo < 1.5) break;
        float m = 0.5 * (lo + hi);
        vec3 am = gA(vUv + up * m);
        float gm = gId(am) < 0.5 ? 2.0 : am.g;
        if (gm - gl > gh - gm) { hi = m; gh = gm; } else { lo = m; gl = gm; }
      }
      if ((gh - gl) * 16.0 > 0.45) { r = mix(lo, hi, 0.5) / 256.0; top = gl; break; }
    }
    prev = a.g; po = off; top = a.g;
  }
  // mass light and colour over a depth-aware disc, so a forest or a scree slope reads as one body
  vec3 c0 = texture(uFlat, vUv).rgb;
  float ls = a0.r, ws = 1.0, ds = d0;
  vec3 cs = c0;
  for (int k = 0; k < 12; k++) {
    float an = float(k) * 2.39996;
    float rr = (k < 6 ? 3.5 : 8.0) * uLayerPx;
    vec2 uv = vUv + vec2(cos(an), sin(an)) * rr * uLayerTexel;
    vec3 a = gA(uv);
    float w = exp(-pow((a.g - d0) * 16.0 / 0.4, 2.0)) * (sky0 ? step(gId(a), 0.5) : step(0.5, gId(a)));
    ls += a.r * w; cs += texture(uFlat, uv).rgb * w; ds += a.g * w; ws += w;
  }
  // the near side of a real depth step, and the land side of the shore. Trees stand against trees
  // and the slope behind them everywhere in a forest, so further out a tree needs a far bigger step
  // to count; near the camera each tree keeps its own silhouette.
  float sil = 0.0, shore = 0.0;
  float thr = abs(id0 - 30.0) < 0.5 ? mix(0.3, 1.6, smoothstep(120.0, 900.0, exp2(d0 * 16.0))) : 0.55;
  for (int k = 0; k < 8; k++) {
    float an = float(k) * 0.7853982;
    vec2 uv = vUv + vec2(cos(an), sin(an)) * 1.1 * uLayerPx * uLayerTexel;
    vec3 a = gA(uv);
    float id = gId(a);
    float j = id < 0.5 ? 4.0 : (a.g - d0) * 16.0;
    if (!sky0 && !lake0) sil = max(sil, smoothstep(thr, thr * 1.7, j));
    if (id0 > 5.5 && abs(id - 5.0) < 0.5) shore = 1.0;
  }
  // a: the depth the planes are cut by — the land's own, smoothed among its kin so a forest is not
  // cut tree by tree; the lake takes its far shore's, the sky 1
  gl_FragColor = vec4(r, ls / ws, max(sil, shore), sky0 ? 1.0 : lake0 ? top : ds / ws);
  vec3 mc = cs / ws;
  gMass = vec4(mc, luma(mc));
}`

/**
 * 9×2 frame inks (ping-ponged so they settle rather than flicker), all read from the look itself:
 *  cols 0–4: the five depth planes, near → far; row 0 the lit side, row 1 the shade (a = samples)
 *  col 5: row 0 the sky at the skyline, row 1 the sky overhead
 *  col 6: row 0 stats — x, y the depth range the planes span, z the light/shade threshold, w land
 *         share; row 1 the snow and the brightest light on the land (a = samples)
 *  col 7: row 0 the clouds (a = samples), row 1 the lake
 *  col 8: row 0 the four plane cuts in log depth; row 1 (lowest sky y, highest sky y, land mean, sky mean)
 */
export const PALETTE = /* glsl */ `
uniform sampler2D uPrev;
uniform float uPalMix;
#define GRID for (int j = 0; j < 24; j++) for (int i = 0; i < 40; i++)
#define AT vec2((float(i) + 0.5) / 40.0, (float(j) + 0.5) / 24.0)
#define NB 32
void main() {
  int col = int(floor(vUv.x * 9.0));
  int row = vUv.y > 0.5 ? 1 : 0;
  float lo = 1.0, hi = 0.0, nL = 0.0, lsum = 0.0, nS = 0.0, skyL = 0.0, landL = 0.0, ylo = 1.0, yhi = 0.0;
  vec3 landC = vec3(0.0), skyC = vec3(0.0);
  GRID {
    vec2 uv = AT;
    float id = gId(gA(uv));
    vec4 lay = texture(uLayer, uv);
    vec4 m = texture(uMass, uv);
    if (id < 0.5) { nS += 1.0; skyL += log2(m.a + 0.004); skyC += m.rgb; ylo = min(ylo, uv.y); yhi = max(yhi, uv.y); continue; }
    if (id < 5.5) continue;
    nL += 1.0; lo = min(lo, lay.a); hi = max(hi, lay.a);
    lsum += lay.g; landC += m.rgb; landL += log2(m.a + 0.004);
  }
  if (hi - lo < 0.04) { float c = 0.5 * (lo + hi); lo = c - 0.02; hi = c + 0.02; }
  // the depth histogram of the land; the four cuts go in its emptiest bins near the quintiles, so a
  // plane ends where the frame has a gap in depth — a ridge against the range behind it
  float h[NB];
  for (int b = 0; b < NB; b++) h[b] = 0.0;
  GRID {
    vec2 uv = AT;
    if (gId(gA(uv)) < 5.5) continue;
    h[int(clamp((texture(uLayer, uv).a - lo) / (hi - lo), 0.0, 0.999) * float(NB))] += 1.0;
  }
  float cuts[4];
  float cum = 0.0, prevCut = -1.0;
  int k = 0;
  float bestD = 1e9, bestB = 0.0;
  for (int b = 0; b < NB; b++) {
    float sm = h[b] * 2.0 + (b > 0 ? h[b - 1] : 0.0) + (b < NB - 1 ? h[b + 1] : 0.0);
    float f0 = cum / max(nL, 1.0);
    cum += h[b];
    float f1 = cum / max(nL, 1.0);
    if (k > 3) continue;
    float q = float(k + 1) / 5.0;
    float fm = 0.5 * (f0 + f1);
    // cost: how full the bin is, plus a pull toward the quintile
    float cost = sm / max(nL, 1.0) * 4.0 + abs(fm - q) * 1.2;
    if (fm > q - 0.11 && float(b) > prevCut) { if (cost < bestD) { bestD = cost; bestB = float(b) + 0.5; } }
    if (f1 >= q + 0.11 || b == NB - 1) {
      if (bestD > 1e8) bestB = float(b) + 0.5;
      cuts[k] = lo + (hi - lo) * bestB / float(NB);
      prevCut = bestB; k++; bestD = 1e9;
    }
  }
  for (int b = 0; b < 4; b++) if (b >= k) cuts[b] = hi + 0.001 * float(b + 1);
  float lt = lsum / max(nL, 1.0);
  float skyMean = exp2(skyL / max(nS, 1.0)), landMean = exp2(landL / max(nL, 1.0));
  vec3 landAvg = landC / max(nL, 1.0), skyAvg = nS > 0.5 ? skyC / nS : landAvg * 1.4;
  vec4 res = vec4(0.0);
  if (col == 6 && row == 0) res = vec4(lo, hi, lt, nL / 960.0);
  else if (col == 8) res = row == 0 ? vec4(cuts[0], cuts[1], cuts[2], cuts[3]) : vec4(nS > 0.5 ? ylo : 1.0, nS > 0.5 ? yhi : 1.0, landMean, skyMean);
  else {
    vec3 acc = vec3(0.0);
    float c = 0.0;
    // snow (and the brightest rock) stands well above the land's mean — but in a frame that is mostly
    // snowfield the mean rises with it, so the step above it is capped or a hero peak loses its snow
    float snowCut = max(min(landMean * 2.6, landMean + 0.3), 0.35);
    GRID {
      vec2 uv = AT;
      float id = gId(gA(uv));
      vec4 lay = texture(uLayer, uv);
      vec4 m = texture(uMass, uv);
      bool take = false;
      if (col < 5) {
        float d = lay.a;
        int pb = d < cuts[0] ? 0 : d < cuts[1] ? 1 : d < cuts[2] ? 2 : d < cuts[3] ? 3 : 4;
        take = id > 5.5 && pb == col && (lay.g > lt) == (row == 0) && m.a < snowCut;
      }
      else if (col == 5) take = id < 0.5 && (row == 0 ? uv.y < ylo + (yhi - ylo) * 0.3 : uv.y > ylo + (yhi - ylo) * 0.6) && m.a < skyMean * 1.25;
      else if (col == 6) take = id > 5.5 && m.a > snowCut;
      else take = row == 0 ? id < 0.5 && m.a > skyMean * 1.25 : abs(id - 5.0) < 0.5;
      if (take) { acc += m.rgb; c += 1.0; }
    }
    vec3 fb;
    if (col < 5) fb = mix(landAvg, skyAvg, 0.15 * float(col)) * (row == 1 ? 0.55 : 1.0);
    else if (col == 5) fb = skyAvg;
    else if (col == 6) fb = vec3(0.95, 0.94, 0.92) * max(landMean * 3.0, 0.2);
    else fb = row == 0 ? skyAvg * 1.3 : mix(skyAvg, landAvg, 0.4) * 0.7;
    res = vec4(c > 0.5 ? acc / c : fb, c);
  }
  gl_FragColor = mix(texture(uPrev, vUv), res, uPalMix);
}`

// ── Plein Air: gouache on board ─────────────────────────────────────────────────────────────────
// Kazuo Oga's Ghibli backgrounds and the national-park gouache tradition: opaque paint laid in a
// few values per form — a warm lit side, a cool shade, a deep accent — strokes laid down the fall
// line of each slope, gullies cut in with a dark stroke and ridges caught with a light one, the air
// cooling and lifting everything with distance, and no outlines round forms. The brush is held to the
// ground: its strokes are pinned to the world, so they stay on the slope as the camera moves.
export const PLEIN = /* glsl */ `
vec2 strokeDir(vec2 uv, float id) {
  vec2 o = 5.0 * uPx / uRes;
  vec3 n = normalize(gN(uv) * 2.0 + gN(uv + vec2(o.x, 0.0)) + gN(uv - vec2(o.x, 0.0)) + gN(uv + vec2(0.0, o.y)) + gN(uv - vec2(0.0, o.y)));
  vec3 fall = vec3(0.0, -1.0, 0.0) + n * n.y;
  vec2 fs = (uViewRot * fall).xy;
  fs = length(fs) > 1e-4 ? normalize(fs) : vec2(0.0, -1.0);
  fs *= fs.x < 0.0 ? -1.0 : 1.0;
  vec2 d = normalize(mix(vec2(1.0, 0.0), fs, smoothstep(0.12, 0.42, 1.0 - n.y)));
  if (abs(id - 30.0) < 0.5) d = normalize(vec2(0.22, 1.0));
  if (id < 5.5) d = vec2(1.0, 0.0);
  return d;
}
void main() {
  vec2 sp = gl_FragCoord.xy / uPx;
  float tex = 1.0 - 0.75 * calm(sp);
  vec3 a0 = gA(vUv);
  float id = gId(a0);
  float dist = texture(uGeo, vUv).g;
  float far = smoothstep(250.0, 7000.0, dist);
  float detail = detailAt(dist, id);
  float sky = skyOf(vUv);
  float land = (1.0 - sky) * step(5.5, id);
  vec4 lay = texture(uLayer, vUv);
  vec4 M = texture(uMass, vUv);
  vec2 dir = strokeDir(vUv, id);
  // the stroke: the look pulled a little along the brush — short near so the form survives,
  // longer as the distance simplifies, longest in the sky
  float len = mix(mix(2.5, 6.0, far), 18.0, sky) * uK[7];
  vec2 st = dir * len * uPx / uRes / 3.0;
  vec3 c = lookAt(vUv, dist);
  float ws = 1.0;
  for (int k = 1; k <= 3; k++) {
    float w = 1.0 - float(k) * 0.22;
    vec2 u1 = vUv + st * float(k), u2 = vUv - st * float(k);
    float w1 = w * sameLayer(a0, u1), w2 = w * sameLayer(a0, u2);
    c += texture(uFlat, u1).rgb * w1 + texture(uFlat, u2).rgb * w2;
    ws += w1 + w2;
  }
  c /= ws;
  // only the far planes are averaged into one plane of colour
  c = mix(c, M.rgb, 0.8 * (1.0 - detail) * (1.0 - sky));
  // the bristle, pinned to the world: down the fall line on a slope, dabbed on the flat, level
  // strokes across the sky (by direction) and the water
  vec3 P = worldAt(vUv);
  float bristle;
  if (sky > 0.5) {
    vec3 d = skyDir(vUv);
    bristle = hsNoise(vec3(d.x * 60.0, d.y * 420.0, d.z * 60.0)) * 0.6 + hsNoise(vec3(d.x * 15.0, d.y * 110.0, d.z * 15.0)) * 0.4;
  } else {
    float str = abs(id - 5.0) < 0.5 ? 1.0 : 5.0;
    bristle = worldNoise(P, dist, 2.5 * uK[7], str, 1.0) * 0.6 + worldNoise(P, dist, 9.0 * uK[7], str * 0.6, 2.0) * 0.4;
  }
  float L = max(luma(c), 1e-4);
  // where the look has its own fog or haze, the paint stays as soft as the air it describes
  float veil = veilOf(vUv, lookAt(vUv, dist), dist, sky);
  float form = land * (1.0 - veil);
  // the form: three values from the key light — lit, shade, deep — their edges broken by the brush
  float lt = inkA(6, 0).z;
  float fl = formLight(vUv, lay, id, dist, detail) + (bristle - 0.5) * 0.06 * tex;
  float e = stepSoft(fl, dist, detail) * uK[9];
  float v = valueStep(fl, lt, e);
  vec3 col = restep(c, sat(fl), steppedLight(fl, lt, e), 0.7 * form * mix(0.4, 1.0, detail) * uK[1]);
  // gouache is opaque and flat: the look's own values grouped a little, more so far away
  float L2 = max(luma(col), 1e-4);
  vec2 B = bands(L2 * (1.0 + 0.16 * (bristle - 0.5) * tex), mix(0.5, 1.0, far));
  float lv = mix(L2, B.x, mix(0.3, 0.75, 1.0 - detail) * (1.0 - sky));
  col = fitTone(localHue(col, L2, mix(1.12, 1.0, far)), lv);
  // warm light, a cool shade, a deeper, warmer-grey accent (a mixed grey, not a blue); the
  // temperature shift is a hue nudge at constant value, so it never piles up into one colour
  vec3 warm = max(mix(vec3(1.0), tintK(mix(vec3(1.05, 1.01, 0.93), vec3(1.0), uDark)), uK[11]), vec3(0.0));
  vec3 cool = max(mix(vec3(1.0), tintK(mix(vec3(0.97, 0.985, 1.025), vec3(0.98, 0.99, 1.01), uDark)), uK[11]), vec3(0.0));
  vec3 deep = max(mix(vec3(1.0), tintK(vec3(0.99, 0.97, 1.0)), uK[11]), vec3(0.0));
  vec3 tint = v < 0.5 ? mix(deep, cool, v * 2.0) : mix(cool, warm, v * 2.0 - 1.0);
  col = mix(col, fitTone(col / max(luma(col), 1e-4) * tint / max(luma(tint), 1e-4), luma(col)), form * (1.0 - 0.6 * far));
  col = chroma(col, uK[10]);
  // the drawing in the paint: a gully cut in with a dark stroke, a ridge caught with a light one
  // where the sun reaches it
  vec2 fm = formLines(vUv, a0, dist, detail, 1.0) * form;
  float brk = smoothstep(0.25, 0.6, bristle);
  col = mix(col, col * deep * 0.66, fm.y * 0.75 * brk);
  col = mix(col, col * warm * 1.16 + 0.015, fm.x * mix(0.3, 0.8, v) * brk);
  // aerial perspective: distance lifts toward the air and loses saturation
  vec3 air = airAt(vUv.x, 0.0);
  float haze = smoothstep(600.0, 12000.0, dist) * (1.0 - sky);
  col = mix(col, mix(vec3(luma(col)), col, 0.8) * 0.6 + air * 0.4, min(haze * 0.45 * uK[3], 1.0));
  // the sky: one soft brushed gradient, no steps
  col = mix(col, c * (1.0 + 0.05 * uK[12] * (bristle - 0.5) * tex), sky);
  // the paint itself: bristle streaks and a little body catching the light
  float body = (1.0 - far) * tex * (1.0 - sky * 0.6);
  col *= 1.0 + (bristle - 0.5) * 0.1 * body * mix(1.0, uK[8], 1.0 - sky);
  col *= 1.0 + clamp((dFdy(bristle) - dFdx(bristle)) * 6.0 * uK[8], -1.0, 1.0) * 0.03 * body;
  // a found edge where a near form stands against the far (each near tree too): a touch darker
  col *= 1.0 - min(0.18 * uK[2], 0.5) * lay.b * (1.0 - far) * land;
  col *= 1.0 + (mix(0.975, 1.015, hsTooth(sp * 0.7) * tex) - 1.0) * uK[4];
  gl_FragColor = vec4(finishL(col), 1.0);
}`

// ── Park Poster: WPA screenprint ────────────────────────────────────────────────────────────────
// The 1930s national-park posters (the WPA silkscreens, Dorothy Waugh, the Ranger Doug revival): the
// view cut into five flat planes by how far each ridge stands, one ink for its sunlit side and one
// for its shade, the far planes lighter and nearer the sky's colour, the sky laid in three bands with
// its clouds as one cream stencil, snow as bare paper, and every stencil cut by hand, a hair out of
// register. No outlines round the planes: they meet edge to edge. Inside them, the form is kept:
// a lit and a shaded step from N·L × shadow, and the ridges and gullies cut as a second, darker
// (or paper-light) stencil from the world normals, full near and mid, gone in the far planes.
export const POSTER = /* glsl */ `
/** one plane's ink: the look's own average, cleaned and stepped onto an even ladder of values */
vec3 plateInk(int b, int row, vec3 hz) {
  float t = float(b) / 4.0;
  vec3 c = ink(b, row);
  // value ladder: from the nearest lit plane's value to the farthest's, evenly in log, at least
  // ~1.6 stops apart so the planes separate even in a flat, hazy frame, never down to black
  float l0 = log2(clamp(luma(ink(0, 0)), 0.05, 1.0)), l4 = log2(clamp(luma(ink(4, 0)), 0.05, 1.0));
  float mid = 0.5 * (l0 + l4), span = clamp(abs(l4 - l0), 1.6, 3.0) * (l4 >= l0 - 0.3 ? 1.0 : -1.0) * uK[10];
  float lv = exp2(mid + (t - 0.5) * span);
  vec3 hue = c / max(luma(c), 1e-4);
  // the far planes take the sky's hue, the near ones keep their own
  // (at night all the way: a moonlit far range is the night's blue, not a warm average of the dusk)
  hue = mix(hue, hz / max(luma(hz), 1e-4), min((0.45 + 0.55 * uDark) * t * t * uK[3], 1.0));
  vec3 lit = fitTone(chroma(hue, (1.0 + 0.4 * uChroma) * uK[11]), lv);
  if (row == 0) return lit;
  // the shade: its own measured hue, a fixed step down, the step closing up into the distance
  vec3 sh = c / max(luma(c), 1e-4);
  sh = mix(sh, hue, 0.35 + 0.4 * t);
  return fitTone(chroma(sh, (1.0 + 0.35 * uChroma) * uK[11]), lv * mix(0.55, 0.82, t));
}
void main() {
  vec2 sp = gl_FragCoord.xy / uPx;
  float tex = 1.0 - 0.7 * calm(sp);
  float H = uRes.y / uPx;
  vec3 a = gA(vUv);
  float id = gId(a);
  bool lake = abs(id - 5.0) < 0.5;
  float dist = texture(uGeo, vUv).g;
  float detail = detailAt(dist, id);
  float sky0 = skyOf(vUv);
  vec3 P = worldAt(vUv);
  // hand-cut: every stencil edge wanders a little. On the land the knife's wander is pinned to the
  // ground, so a cut stays where it was made as the camera moves; the sky's is the paper's.
  float wobW = (worldNoise(P, dist, 40.0, 1.0, 4.0) - 0.5) * 0.7 + (worldNoise(P, dist, 9.0, 1.0, 5.0) - 0.5) * 0.3;
  float wobS = (hsNoise(vec3(sp * 0.025, 4.0)) - 0.5) * 0.7 + (hsNoise(vec3(sp * 0.11, 5.0)) - 0.5) * 0.3;
  float wob = mix(wobW, wobS, sky0) * uK[9];
  wobS *= uK[9];
  vec2 cut = vec2(hsNoise(vec3(sp * 0.04, 2.0)), hsNoise(vec3(sp * 0.04, 9.0))) - 0.5;
  vec2 uvL = vUv + cut * 1.4 * uK[8] * uPx / uRes * tex;
  vec4 lay = layerAt(uvL);
  vec4 M = texture(uMass, uvL);
  vec3 hz = ink(5, 0), zen = ink(5, 1);
  vec3 look = lookAt(vUv, dist);
  float veil = veilOf(vUv, look, dist, sky0);
  // ── the land plate: five planes cut at the frame's depth gaps, each printed in three inks — its
  // sunlit side, its shade and a deep shade — from the per-pixel key light, so every ridge and
  // gully inside a plane still turns
  float pl = planeOf(lay.a + wob * 0.004);
  int b = int(pl);
  float lt = inkA(6, 0).z;
  float fl = formLight(vUv, lay, id, dist, detail) + wob * 0.05;
  float e = stepSoft(fl, dist, detail) * 0.6;
  float v = valueStep(fl, lt, e);
  // far away the plane takes one light and one shade from its mass, as the old posters cut them
  float vMass = stepAA(lt * (1.0 + 0.25 * wob), broadLight(uvL, lay.a, 14.0), 0.02);
  v = mix(v, vMass, sat(1.0 - detail + (1.0 - uK[1])));
  vec3 litI = plateInk(b, 0, hz), shI = plateInk(b, 1, hz);
  vec3 deepI = fitTone(chroma(shI / max(luma(shI), 1e-4), 1.1) * tintK(vec3(0.94, 0.97, 1.06)), luma(shI) * 0.6);
  // value inks: 2 = lit and shade, 3 adds the deep shade, 4 a highlight on the lit side
  deepI = mix(shI, deepI, step(2.5, uK[7]));
  vec3 land = v < 0.5 ? mix(deepI, shI, stepAA(0.25, v, 0.01)) : mix(shI, litI, stepAA(0.75, v, 0.01));
  land = mix(land, fitTone(litI / max(luma(litI), 1e-4), min(luma(litI) * 1.25 + 0.03, 0.95)), step(3.5, uK[7]) * step(0.5, v) * stepAA(min(lt * 1.35, 0.95), fl, e) * detail);
  // the near planes keep a second stencil in their own colour: the forest's green, a meadow, the alpenglow
  vec3 ownC = mix(look, M.rgb, 1.0 - detail);
  vec3 own = verdant(ownC) / max(luma(ownC), 1e-4);
  bool forest = abs(id - 30.0) < 0.5;
  // by plane, and by distance too: from a high viewpoint the whole valley floor is one far plane, and
  // its timber and meadows must still read as timber and meadows
  // (as far as the valley floor reaches: the look's own air already greys it with distance, so a
  // meadow two miles off is still a meadow, a paler one, not a flat of the plane's blue ink)
  float nearK = max(1.0 - smoothstep(1.0, 3.5, pl), (1.0 - smoothstep(forest ? 5000.0 : 4500.0, forest ? 12000.0 : 10000.0, dist)) * (abs(id - 20.0) < 0.5 ? 0.0 : 1.0));
  float keep = (forest ? 0.8 : mix(0.5, 0.8, colourful(look))) * nearK * (1.0 - veil * 0.7) * uChroma;
  // and its own value: timber is dark whatever plane it stands in
  float tl = mix(luma(land) * (forest ? 0.82 : 1.0), clamp(luma(look) * 1.15, 0.04, 0.9), keep * (forest ? 0.7 : 0.4));
  land = fitTone(mix(land / max(luma(land), 1e-4), chroma(own, 1.2), keep), tl);
  // what the surface is, cut as stencils: darker rock, scree and timber one step down, a pale
  // meadow or a strata band one step up — the look's own detail, light divided out, quantised
  float ar = albedoRatio(look, M, sat(fl), lay) + wob * 0.12;
  float dk = 1.0 - stepAA(0.74, ar, 0.03), lk = stepAA(1.32, ar, 0.03);
  // (near only: at mid range a lone tree in a meadow is a pixel, and cut as a stencil it flecks the field)
  float stencilK = detail * (1.0 - smoothstep(forest ? 1500.0 : 700.0, forest ? 4000.0 : 2200.0, dist));
  land *= mix(1.0, 0.8, dk * stencilK) * mix(1.0, 1.16, lk * stencilK * (1.0 - float(forest)));
  // snow and the brightest rock: bare paper, cut where the look itself is bright (per pixel near,
  // by mass far) — the snowline is the look's
  vec4 snow = inkA(6, 1);
  float sL = snowLum(vUv, dist);
  float bright = mix(sL, M.a, 1.0 - detail);
  float snowK = snow.a > 2.0 ? stepAA(snowCutAt(vUv, snow, detail, 0.8), bright * (1.0 + 0.12 * wob), 0.02) * (1.0 - veil) * snowGround(id, P) : 0.0;
  vec3 paper = mix(vec3(0.95, 0.92, 0.85), vec3(0.8, 0.78, 0.74), uDark * (1.0 - 0.5 * step(0.5, uChroma)));
  vec3 snowInk = mix(paper * clamp(luma(snow.rgb) / 0.68, 0.25, 1.0), paper * max(luma(snow.rgb), 0.12), uDark);
  // by night snow is only as bright as the look lets it be here: a snowfield under the night's
  // cloud and air is dim, not a lit sheet of paper over the range
  snowInk = fitTone(snowInk, min(luma(snowInk), mix(1.0, luma(look) * 1.6 + 0.06, uDark)));
  // snow keeps its own form: paper in the sun, a blue-grey ink on the side turned away
  vec3 snowSh = snowInk * tintK(vec3(0.74, 0.8, 0.92));
  // lit snow is the snow the key light finds; the rest is the shade side of the same snowfield
  float sLit = stepAA(0.5, v, 0.01);
  land = mix(land, mix(v > 0.25 ? snowSh : snowSh * 0.78, snowInk, sLit), snowK);
  // the knife's lines: a gully cut in the deep ink, a ridge caught in the lit ink (or the paper,
  // on snow), only between kin and fading out in the far planes
  vec2 fm = formLines(vUv, a, dist, detail, 1.0) * (1.0 - veil) * step(5.5, id);
  land = mix(land, deepI * mix(1.0, 0.85, snowK), fm.y * 0.85);
  land = mix(land, mix(litI * 1.08, snowInk, snowK), fm.x * mix(0.25, 0.85, step(0.4, v)));
  // near trees: each crown cut out against the slope behind it in the deep ink
  land = mix(land, deepI * 0.9, smoothstep(0.35, 0.8, lay.b) * (1.0 - smoothstep(forest ? 400.0 : 600.0, forest ? 1500.0 : 3000.0, dist)) * min(0.7 * uK[2], 1.0) * step(5.5, id) * (1.0 - byLake(vUv)));
  // the look's own fog: the air's ink, laid over the plates as a flat tint plate
  vec3 airI = fitTone(chroma(hz / max(luma(hz), 1e-4), 1.0 + 0.2 * uChroma), mix(luma(look), luma(hz), 0.5));
  land = mix(land, mix(airI, land, 0.25), min(veil * 0.85 * uK[3], 1.0));
  // ── the lake: the sky's ink darkened, the far shore's reflection as a band below it, and a few
  // drawn ripples
  if (lake) {
    vec4 lk = inkA(7, 1);
    vec3 w = fitTone(chroma(lk.rgb / max(luma(lk.rgb), 1e-4), 1.0 + 0.4 * uChroma), luma(lk.rgb));
    float rpx = lay.r * 256.0;
    int fb = int(planeOf(lay.a));
    float band = 1.0 - stepAA(0.035 * H * (1.0 + 0.6 * wob), rpx, 1.0);
    // the far shore's reflection: its shade ink thinned by the water, a band, not a black rule
    w = mix(w, mix(w, plateInk(fb, 1, hz), 0.6), band * 0.8);
    vec4 geo = texture(uGeo, vUv);
    // ripples: short level dashes on the water itself, closer together into the distance, thinning
    // out before they alias
    vec2 wxz = geo.ba + uCamXZ;
    float along = dot(wxz, normalize(camFwd().xz + 1e-4));
    float f = along * 0.1;
    float dl = min(fract(f), 1.0 - fract(f));
    float rip = 1.0 - smoothstep(0.05, 0.05 + fwidth(f) * 1.2, dl);
    rip *= step(0.6, hsNoise(vec3(dot(wxz, normalize(camRight().xz + 1e-4)) * 0.05, floor(f) * 1.7, 3.0)));
    rip *= 1.0 - smoothstep(0.12, 0.3, fwidth(f));
    land = mix(w, mix(w * 1.3 + 0.03, paper, 0.25), rip * 0.7);
  }
  // ── the sky plate: three bands from the skyline up, the clouds one cream stencil over them
  vec2 reg = vec2(0.8, -0.8) * uK[8] * uPx / uRes;
  vec2 uvS = vUv + reg;
  vec4 sy = inkA(8, 1);
  float by = (vUv.y - sy.x) / max(1.0 - sy.x, 0.05) + wobS * 0.03;
  vec3 s0 = fitTone(chroma(hz / max(luma(hz), 1e-4), 1.0 + 0.3 * uChroma), luma(hz) * 1.05);
  vec3 s2 = fitTone(chroma(zen / max(luma(zen), 1e-4), 1.0 + 0.5 * uChroma), luma(zen) * 0.92);
  vec3 s1 = mix(s0, s2, 0.5);
  float es = mix(0.3, 0.004, uK[12]);
  vec3 skyc = mix(mix(s0, s1, stepAA(0.22, by, es)), s2, stepAA(0.55, by, es));
  vec4 cl = inkA(7, 0);
  float Ls = texture(uMass, uvS).a;
  // (cut near the cloud's own value, not well under it: lower, every veil of cirrus became a slab of paper)
  float cT = mix(exp2(log2(max(luma(cl.rgb), 1e-3)) - 0.15), luma(s1), 0.2) * (2.0 - uK[13]) * moonLift(uvS);
  float cloudK = cl.a > 3.0 ? stepAA(cT, Ls * (1.0 + 0.08 * wobS), 0.015) : 0.0;
  // and a cloud has a lit crown and a shade underside: a second, smaller stencil one step up
  float cloudTop = stepAA(cT * 1.1, Ls * (1.0 + 0.08 * wobS), 0.015);
  cloudK *= min(uK[13] * 2.0, 1.0);
  // the bright haze just over the skyline is air, not cloud: cut there it reads as a paper cut-out between the peaks
  cloudK *= smoothstep(0.0, 0.12, by);
  vec3 cream = mix(paper, cl.rgb / max(luma(cl.rgb), 1e-3) * luma(paper), 0.35);
  // by moonlight a cloud is the sky's own blue-grey lifted, not the day's cream
  cream = mix(cream, s1 / max(luma(s1), 1e-3) * luma(cream), uDark * 0.75);
  cream = mix(cream * mix(0.86, 1.0, cloudTop), cream, uDark);
  skyc = mix(skyc, mix(cream * max(luma(cl.rgb) * 1.1, 0.12), cream, 1.0 - uDark), cloudK);
  // the moon (or the sun's disc), one paper stencil: its lit face (so it keeps its phase) inside the
  // disc Composite draws. The maria and craters are filled from a wider mip, the rim read at a small mip: a halftoned (Benday) moon is dots, and dots cut a ragged stencil
  float discK = max(moonDiscK(uvS), stepAA(max(luma(hz), luma(zen)) * 1.1 + 0.05, max(luma(textureLod(uSrc, uvS, 2.0).rgb), luma(textureLod(uSrc, uvS, 4.5).rgb)), 0.03) * sunGate(uvS));
  skyc = mix(skyc, mix(skyc * 1.2, paper * mix(1.0, 0.92, uDark), moonFace(uvS, max(luma(hz), luma(zen)))), discK);
  // two plates, a hair out of register: paper shows in the gap or the sky overprints the land
  float pS = skyOf(uvS), pL = 1.0 - skyOf(uvL);
  vec3 col = mix(paper * mix(1.0, 0.35, uDark), land, pL);
  col = mix(col, mix(skyc, skyc * land * 1.6, pL * 0.6), pS);
  // ink lay: a faint mottle in the solids (held to the ground on the land), the paper's tooth through all of it
  float mott = mix(worldNoise(P, dist, 60.0, 1.0, 6.0) * 0.6 + worldNoise(P, dist, 16.0, 1.0, 7.0) * 0.4,
                   hsNoise(vec3(sp * 0.012, 6.0)) * 0.6 + hsNoise(vec3(sp * 0.05, 7.0)) * 0.4, sky0);
  col *= 1.0 + (mott - 0.5) * 0.07 * tex * uK[4];
  col *= 1.0 + (mix(0.96, 1.02, hsTooth(sp * 1.1) * tex) - 1.0) * uK[4];
  gl_FragColor = vec4(finishL(col), 1.0);
}`

// ── Woodblock: ukiyo-e after Hiroshige ──────────────────────────────────────────────────────────
// The Fifty-three Stations and One Hundred Famous Views: each ridge one flat block of colour wiped
// darker at its top (bokashi), Prussian blue in the far ranges and the water, a deep band of ink
// across the top of the sky (ichimonji) over a pale glow at the horizon, a sumi keyline only on the
// ridges and the shore, ripples cut into the lake, and the grain of the cherry block in the flats.
export const BLOCK = /* glsl */ `
// a small cabinet of Edo pigments: Prussian blue, indigo, sap green, yellow ochre, safflower pink, vermilion, sumi grey
vec3 pigment(vec3 c) {
  vec3 P[7];
  P[0] = vec3(0.12, 0.27, 0.52); P[1] = vec3(0.17, 0.2, 0.33); P[2] = vec3(0.32, 0.45, 0.26);
  P[3] = vec3(0.72, 0.6, 0.36); P[4] = vec3(0.86, 0.6, 0.55); P[5] = vec3(0.8, 0.36, 0.22); P[6] = vec3(0.45, 0.44, 0.42);
  vec3 cn = c / max(c.r + c.g + c.b, 1e-3);
  vec3 bp = P[6];
  float best = 1e9;
  for (int i = 0; i < 7; i++) {
    float d = distance(cn, P[i] / dot(P[i], vec3(1.0)));
    if (d < best) { best = d; bp = P[i]; }
  }
  float L = max(luma(c), 1e-4);
  float ch = (max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b))) / max(max(c.r, max(c.g, c.b)), 1e-3);
  return mix(c, fitTone(bp / luma(bp), L), sat(mix(0.35, 0.75, smoothstep(0.03, 0.18, ch)) * uChroma * uK[10]));
}
/** a plane's flat block colour: its lit ink, pushed into the pigments, on an even value ladder */
vec3 blockInk(int b, vec3 prussian) {
  float t = float(b) / 4.0;
  vec3 c = mix(ink(b, 0), ink(b, 1), 0.3);
  // the ends of the ladder are clamped: a dark near slope must stay a coloured block, never a
  // black one (a near-black plane-0 ink once pulled the whole ladder down with it)
  float l0 = log2(clamp(luma(mix(ink(0, 0), ink(0, 1), 0.3)), 0.06, 1.0)), l4 = log2(clamp(luma(mix(ink(4, 0), ink(4, 1), 0.3)), 0.06, 1.0));
  float mid = 0.5 * (l0 + l4), span = clamp(abs(l4 - l0), 1.4, 2.6) * (l4 >= l0 - 0.3 ? 1.0 : -1.0);
  float lv = exp2(mid + (t - 0.5) * span);
  vec3 hue = pigment(c) / max(luma(pigment(c)), 1e-4);
  hue = mix(hue, prussian / luma(prussian), min((0.55 + 0.45 * uDark) * t, 1.0) * uChroma);
  // the near ground in the earth pigments: sap green and ochre, as Hiroshige lays his foregrounds
  vec3 earth = mix(vec3(0.32, 0.45, 0.26), vec3(0.72, 0.6, 0.36), 0.35);
  hue = mix(hue, earth / luma(earth), (1.0 - smoothstep(0.0, 0.6, t)) * 0.55 * uChroma);
  // a pale far block is a grey-blue impression, never an electric azure: the ink thins as it lightens
  // (and by moonlight an indigo: a dark far block at full chroma printed as a neon band under the ranges)
  return fitTone(chroma(hue, (1.0 + 0.25 * uChroma) * mix(1.0, 0.45, smoothstep(0.3, 0.6, lv)) * mix(1.0, 0.5, uDark * t)), lv);
}
void main() {
  vec2 sp = gl_FragCoord.xy / uPx;
  float tex = 1.0 - 0.7 * calm(sp);
  float H = uRes.y / uPx;
  vec3 a = gA(vUv);
  float id = gId(a);
  vec4 geo = texture(uGeo, vUv);
  float dist = geo.g;
  float far = smoothstep(400.0, 6000.0, dist);
  float detail = detailAt(dist, id);
  float sky = skyOf(vUv);
  bool lake = abs(id - 5.0) < 0.5;
  bool forest = abs(id - 30.0) < 0.5;
  vec4 lay = layerAt(vUv);
  vec4 M = texture(uMass, vUv);
  float rpx = lay.r * 256.0;
  vec3 P = worldAt(vUv);
  float wob = mix(worldNoise(P, dist, 30.0, 1.0, 4.0), hsNoise(vec3(sp * 0.03, 4.0)), sky) - 0.5;
  vec3 prussian = tintK(vec3(0.12, 0.27, 0.52)), indigo = tintK(vec3(0.1, 0.12, 0.24));
  vec3 paperL = vec3(0.94, 0.9, 0.8);
  float land = (1.0 - sky) * step(5.5, id);
  vec3 look = lookAt(vUv, dist);
  float veil = veilOf(vUv, look, dist, sky);
  float form = land * (1.0 - veil);
  // ── the land: one block per plane, its colour pushed into the Edo pigments; near and in the
  // middle ground the block takes the look's own colour (a meadow, the rock, the timber) so the
  // surface still says what it is
  float pl = planeOf(lay.a);
  int b = int(pl);
  float t = float(b) / 4.0;
  vec3 col = blockInk(b, prussian);
  vec3 own = mix(pigment(look), chroma(verdant(look), 1.25), colourful(look) * 0.8);
  bool fo = abs(id - 30.0) < 0.5;
  // the valley floor keeps its meadows and timber as far as it reaches; the look's air greys it
  float ownK = max(detail, 0.6) * max(1.0 - smoothstep(1.5, 3.5, pl), (1.0 - smoothstep(fo ? 5000.0 : 4500.0, fo ? 12000.0 : 10000.0, dist)) * (abs(id - 20.0) < 0.5 ? 0.0 : 1.0)) * (fo ? 0.8 : mix(0.65, 0.85, colourful(look))) * (1.0 - veil * 0.7);
  col = fitTone(mix(col / max(luma(col), 1e-4), own / max(luma(own), 1e-4), ownK), mix(luma(col), clamp(luma(own), 0.05, 0.9), ownK * (fo ? 0.85 : 0.6)));
  // three impressions from the same block: the sunlit side, a shade and a deep shade, cut from the
  // per-pixel key light so each ridge and gully turns; far off, one light and one shade per plane
  float lt = inkA(6, 0).z;
  float fl = formLight(vUv, lay, id, dist, detail) + wob * 0.05;
  float e = stepSoft(fl, dist, detail) * 0.6;
  float v = mix(valueStep(fl, lt, e), stepAA(lt, broadLight(vUv, lay.a, 14.0), 0.02), sat(1.0 - detail + (1.0 - uK[1])));
  float shadeK = mix(mix(0.7, 0.86, t), 1.0, stepAA(0.75, v, 0.01));
  float deepK = 1.0 - stepAA(0.25, v, 0.01);
  col *= shadeK;
  col = mix(col, fitTone(mix(col / max(luma(col), 1e-4), prussian / luma(prussian), 0.35 * uChroma), luma(col) * 0.62), deepK * (1.0 - veil) * land);
  // snow: the bare washi, its shade a pale blue impression — the snowline is the look's own
  vec4 snow = inkA(6, 1);
  float sL = snowLum(vUv, dist);
  float bright = mix(sL, M.a, 1.0 - detail);
  float snowK = snow.a > 2.0 ? stepAA(snowCutAt(vUv, snow, detail, 0.8), bright * (1.0 + 0.1 * wob), 0.02) * (1.0 - veil) * snowGround(id, P) : 0.0;
  // snow is the brightest thing on the sheet: the bare washi, a shade lighter than the paper tone
  vec3 washi = mix(vec3(0.97, 0.955, 0.92), paperL * max(luma(snow.rgb) * 1.25, 0.18), uDark);
  washi = fitTone(washi, min(luma(washi), mix(1.0, luma(look) * 1.6 + 0.06, uDark)));
  vec3 snowSh = washi * mix(vec3(0.8, 0.87, 0.97), vec3(0.89), 1.0 - uChroma);
  float sLit = stepAA(0.5, v, 0.01);
  col = mix(col, mix(v > 0.25 ? snowSh : snowSh * 0.8, washi, sLit), snowK * land);
  // bokashi: every ridge wiped darker along its top, Prussian blue in the far planes, its own
  // deeper colour near — lighter than before, so the form under it still shows
  float len = mix(0.05, 0.11, t) * H;
  float through = fract(pl);
  float bok = max(smoothstep(0.45, 1.0, through) * 0.85, exp(-rpx / len) * step(rpx, 900.0) * smoothstep(0.3, 0.7, through));
  bok *= land * (1.0 - snowK * 0.9);
  // (by moonlight the wipe is indigo, not a lit Prussian: at full chroma it printed a neon band under the ranges)
  vec3 deep = mix(col * 0.55, fitTone(chroma(prussian / luma(prussian), mix(1.0, 0.4, uDark)), luma(col) * 0.6), mix(0.2, 0.85, t) * uChroma);
  col = mix(col, deep, min(bok * mix(0.4, 0.75, 1.0 - detail) * uK[8], 1.0));
  // the look's fog: a pale impression of the air's own colour printed over the blocks
  vec3 hz = ink(5, 0), zen = ink(5, 1);
  col = mix(col, mix(pigment(hz) * 1.05, col, 0.2), min(veil * 0.85 * uK[3], 1.0));
  // ── the sky: its own colour, a pale glow down to the skyline, the ichimonji band of deep ink across the top
  vec4 sy = inkA(8, 1);
  // clamped: below the skyline exp(-upF / 0.06) overflows to inf, and mix(col, inf, 0) is NaN — black land
  float upF = max((vUv.y - sy.x) / max(1.0 - sy.x, 0.05) * 0.5, -0.5);
  vec3 skyc = mix(pigment(hz) * 1.05, pigment(zen), smoothstep(0.02, 0.4, upF));
  skyc = mix(skyc, mix(paperL, hz * 1.4, 0.5) * mix(1.0, 0.35, uDark), exp(-max(upF, 0.0) / 0.06) * 0.55);
  vec4 cl = inkA(7, 0);
  float swob = hsNoise(vec3(sp * 0.03, 4.0)) - 0.5;
  // the cloud mass from the look's own sky, a soft mip blur: the flattened frame's sectors cut it into squares
  // eight taps on a ring at a fine mip: four on a cross at a coarse one printed the clouds as plus signs
  float cm = luma(textureLod(uSrc, vUv, 3.5).rgb) * 2.0;
  for (int i = 0; i < 8; i++) {
    float t = float(i) * 0.785398 + 0.39;
    cm += luma(textureLod(uSrc, vUv + vec2(cos(t), sin(t) * uRes.x / uRes.y) * 0.011, 3.5).rgb);
  }
  cm /= 10.0;
  cm *= 1.0 + 0.12 * swob;
  float ct = luma(cl.rgb) * 0.9;
  float ctK = ct * (2.0 - uK[12]) * moonLift(vUv);
  float cloudK = cl.a > 3.0 ? smoothstep(ctK - fwidth(cm) * 0.8, ctK + fwidth(cm) * 0.8, cm) * min(uK[12] * 2.0, 1.0) : 0.0;
  cloudK *= smoothstep(0.0, 0.06, upF);
  // a cloud is a flat cut block, its underside wiped grey
  float under = cl.a > 3.0 ? 1.0 - smoothstep(ct, ct * 1.25, cm) : 0.0;
  vec3 cloudInk = mix(paperL, mix(paperL, pigment(zen) / max(luma(pigment(zen)), 1e-3) * luma(paperL), 0.75) * max(luma(cl.rgb) * 1.3, 0.15), uDark);
  skyc = mix(skyc, mix(cloudInk, cloudInk * mix(vec3(0.8, 0.8, 0.84), vec3(1.0), uDark), under * 0.6), cloudK * 0.9);
  // the band is wiped across the block by hand: its edge wanders along x only, never in 2D blotches
  float bwob = hsNoise(vec3(sp.x * 0.004, 0.5, 9.0)) - 0.5;
  float band = smoothstep(0.7, 0.97, vUv.y + bwob * 0.04) * uK[11];
  skyc = mix(skyc, mix(prussian, indigo, uDark) * mix(1.0, 0.6, uDark), min(band * mix(0.9, 0.8, uDark), 1.0));
  // the moon (or the sun's disc), left as bare washi through the band
  // read at a small mip: a halftoned (Benday) moon is dots, and dots cut a ragged stencil
  float discK = max(moonDiscK(vUv), stepAA(max(luma(hz), luma(zen)) * 1.1 + 0.05, max(luma(textureLod(uSrc, vUv, 2.0).rgb), luma(textureLod(uSrc, vUv, 4.5).rgb)), 0.03) * sunGate(vUv));
  skyc = mix(skyc, mix(skyc * 1.2, paperL * mix(1.0, 0.9, uDark), moonFace(vUv, max(luma(hz), luma(zen)))), discK);
  col = mix(col, skyc, sky);
  // ── the lake: Prussian blue wiped down from the far shore, ripple lines cut in perspective
  if (lake) {
    vec4 lk = inkA(7, 1);
    // bokashi water, as in the Hundred Famous Views: Prussian wiped deep along the far shore and
    // graded out to a pale grey-blue toward us, quiet in chroma, its value from the look's own lake
    float lw = luma(pigment(lk.rgb));
    vec3 pr = prussian / luma(prussian);
    vec3 paleW = fitTone(chroma(mix(pr, hz / max(luma(hz), 1e-4), 0.5), 0.5), min(lw * 1.3 + 0.06 * (1.0 - uDark), 0.82));
    vec3 deepW = fitTone(chroma(pr, mix(0.85, 0.4, uDark) * uChroma + 0.3 * (1.0 - uChroma)), lw * 0.62);
    // (graded by the water's own distance, plus a wider wipe under the far shore: the shore search is
    // stepped, and a tight wipe off it prints the steps as bands)
    float bk = smoothstep(100.0, 3000.0, dist) * 0.55 + exp(-rpx / (0.35 * H)) * 0.3;
    vec3 wc = mix(paleW, deepW, sat(bk * uK[8]));
    vec2 fw2 = normalize(camFwd().xz + 1e-4), rt2 = normalize(camRight().xz + 1e-4);
    vec2 wxz = geo.ba + uCamXZ;
    float along = dot(wxz, fw2), across = dot(wxz, rt2);
    float f = along * 0.22 + sin(across * 0.07 + along * 0.03) * 0.9;
    float fw = fwidth(f);
    float dl = min(fract(f), 1.0 - fract(f));
    float rip = (1.0 - smoothstep(0.035, 0.035 + fw * 1.2, dl)) * (1.0 - smoothstep(0.12, 0.3, fw));
    rip *= step(0.58, hsNoise(vec3(across * 0.04, floor(f) * 3.1, 2.0)));
    wc = mix(wc, mix(mix(wc, paperL, 0.55), wc * 1.6 + 0.04, uDark), min(rip * 0.8 * uK[13], 1.0));
    // a lake seen across the ranges sits in their air, not in front of it
    wc = mix(wc, fitTone(hz / max(luma(hz), 1e-4), luma(wc)), smoothstep(3000.0, 12000.0, dist) * 0.7);
    col = wc;
  }
  // the key block: sumi on real silhouettes and the shoreline, thinning into the distance; and on
  // the ridges inside a form a finer sumi line, a gully a finer one still, near and middle only
  vec3 sumi = mix(vec3(0.1, 0.09, 0.085), col * 0.35, mix(0.15, 0.6, uDark));
  // (a tree's own keyline only near: past ~1.5 km every crown cut in sumi flecks the field)
  float key = smoothstep(0.35, 0.8, lay.b) * mix(1.0, 0.35, far) * (1.0 - sky) * uK[7] * (fo ? 1.0 - smoothstep(500.0, 1600.0, dist) : 1.0 - byLake(vUv) * 0.7);
  vec2 fm = formLines(vUv, a, dist, detail, 0.9) * form * uK[7];
  float inner = max(fm.x * 0.7, fm.y * 0.5) * mix(0.75, 1.0, smoothstep(0.3, 0.7, worldNoise(P, dist, 6.0, 3.0, 8.0)));
  col = mix(col, sumi, min(max(key * 0.9, inner), 1.0));
  // the cherry block's grain, cut in the wood and so pinned to what it prints: level contours on the
  // land (world height, swapped an octave as the distance doubles) and on the water, rings by
  // elevation in the sky
  float gsp = exp2(floor(log2(max(dist * uPixAng * 7.0, 0.05))));
  float gk = fract(log2(max(dist * uPixAng * 7.0, 0.05)));
  float gy = P.y + worldNoise(P, dist, 40.0, 1.0, 9.0) * gsp * 2.5;
  float r0 = sin(gy / gsp * 3.14159) * 0.5 + 0.5, r1 = sin(gy / (gsp * 2.0) * 3.14159) * 0.5 + 0.5;
  float ringsL = smoothstep(0.6, 0.95, mix(r0, r1, gk));
  vec3 sd = skyDir(vUv);
  float gs = asin(clamp(sd.y, 0.0, 1.0)) * 180.0 + hsNoise(vec3(sd.x * 8.0, sd.z * 8.0, 7.0)) * 3.0;
  float ringsS = smoothstep(0.6, 0.95, sin(gs) * 0.5 + 0.5);
  float rings = mix(ringsL, ringsS, sky);
  float flats = max(sky * 0.7, float(lake) * 0.25) + 0.3 * (1.0 - snowK * 0.5) * (1.0 - float(lake));
  col = mix(col, col * 0.9 + paperL * 0.06 * (1.0 - uDark), min(rings * 0.35 * flats * tex * uK[9], 1.0));
  col *= 1.0 + (mix(0.97, 1.02, hsTooth(sp * 0.9) * tex) - 1.0) * uK[4];
  gl_FragColor = vec4(finishL(col), 1.0);
}`

// ── Watercolour: transparent pigment on cold-press paper ────────────────────────────────────────
// After the English plein-air watercolourists (Cotman, Turner's colour studies, Edward Seago) and
// Bousseau et al.'s pigment model: light washes on white paper, one shadow wash per form laid with
// a hard, pooled edge near and run wet-in-wet in the distance, granulation settling in the shade,
// the far ranges thinned toward the sky, the sky itself a soft graded wash with blooms, the paper
// left bare for the snow, the clouds and the light on the water, and a faint pencil underdrawing.
export const AQUA = /* glsl */ `
void main() {
  vec2 sp = gl_FragCoord.xy / uPx;
  float tex = 1.0 - 0.75 * calm(sp);
  float H = uRes.y / uPx;
  vec3 a = gA(vUv);
  float id = gId(a);
  float dist = texture(uGeo, vUv).g;
  float detail = detailAt(dist, id);
  float sky = skyOf(vUv);
  bool lake = abs(id - 5.0) < 0.5;
  float land = (1.0 - sky) * step(5.5, id);
  float soft = max(smoothstep(600.0, 7000.0, dist), sky);
  vec3 P = worldAt(vUv);
  // where each wash stops wanders, as a brush does — more in the wet distance; on the land the
  // wander is pinned to the ground
  vec2 wn = mix(vec2(worldNoise(P, dist, 45.0, 1.0, 1.0), worldNoise(P, dist, 45.0, 1.0, 5.0)),
                vec2(hsNoise(vec3(sp * 0.018, 1.0)), hsNoise(vec3(sp * 0.018, 5.0))), sky) - 0.5;
  vec2 uw = vUv + wn * mix(2.0, 7.0, soft) * uK[7] * uPx / uRes * tex;
  vec4 lay = texture(uLayer, uw);
  vec4 F = texture(uFlat, uw);
  vec4 M = texture(uMass, uw);
  vec3 look = lookAt(uw, dist);
  vec3 paper = vec3(0.965, 0.95, 0.915);
  // turbulence (pigment density) and granulation, both settled into the surface they describe
  float turb = mix(worldNoise(P, dist, 70.0, 1.0, 2.0) * 0.6 + worldNoise(P, dist, 20.0, 1.0, 4.0) * 0.4,
                   hsNoise(vec3(sp * 0.006, 2.0)) * 0.6 + hsNoise(vec3(sp * 0.021, 4.0)) * 0.4, sky);
  float granW = worldNoise(P, dist, 2.2, 1.0, 6.0) * 0.55 + worldNoise(P, dist, 7.0, 2.0, 8.0) * 0.45;
  float granS = hsNoise(vec3(sp * 0.45, 6.0)) * 0.55 + hsNoise(vec3(sp * 0.12, 8.0)) * 0.45;
  float paperN = mix(granW, granS, sky);
  // ── first wash: each form's own colour, let down with water so the paper glows through it;
  // near, it is the look's own colour (meadow against rock against timber), far, the mass
  // (past the near ground the look's per-pixel colour is crowns and their gaps; through the wandering
  // brush they became dark worms, so a far slope takes its colour from the mass, its form from the light)
  float midW = smoothstep(700.0, 2500.0, dist) * step(0.5, land);
  vec3 c = mix(M.rgb, look, mix(0.3, 0.85, detail) * (1.0 - soft * 0.7) * (1.0 - 0.8 * midW));
  float L = max(luma(c), 1e-4);
  float veil = veilOf(vUv, lookAt(vUv, dist), dist, sky);
  float form = land * (1.0 - veil);
  // dark passages are mixed greys (ultramarine and burnt sienna), not the pure blue of the ambient
  vec3 hue = chroma(c / L, mix(0.45, 1.1, smoothstep(0.08, 0.4, L)) * mix(1.0, uK[11], 0.7));
  // the key light's form, per pixel near (a wash per facet of the form) and by mass far
  float lt = inkA(6, 0).z;
  float fl = formLight(uw, lay, id, dist, detail);
  // on a far slope the light read per pixel is the timber's own cast shade, a speckle the washes
  // cut into blotches: past the near ground it is read over a wider brush (the form stays: a ridge
  // is wider than the brush)
  if (midW > 0.0) {
    vec2 o6 = 6.0 * uPx / uRes, o13 = vec2(13.0, 0.0) * uPx / uRes;
    float flW = (gLight(uw + o6) + gLight(uw - o6) + gLight(uw + vec2(o6.x, -o6.y)) + gLight(uw - vec2(o6.x, -o6.y))) * 0.125
              + (gLight(uw + o13) + gLight(uw - o13) + gLight(uw + o13.yx) + gLight(uw - o13.yx)) * 0.125;
    fl = mix(fl, flW, 0.75 * midW);
  }
  fl += (turb - 0.5) * 0.04 * (1.0 - midW * 0.75);
  // the first wash carries the light divided out: what the surface is, not how it is lit — the
  // shade is laid by the later washes, so it can be laid as a painter lays it
  float Lalb = L * mix(1.0, clamp((0.3 + 0.7 * lt) / (0.3 + 0.7 * sat(fl)), 0.5, 2.0), 0.6 * form);
  // a painter groups values by plane, but only in the distance: near, the surface's own value holds
  int pi = int(clamp(planeOf(lay.a), 0.0, 4.0));
  float planeL = luma(ink(pi, 0));
  float Lg = mix(Lalb, planeL, mix(0.12, 0.55, 1.0 - detail) * step(5.5, id) * (1.0 - sky));
  float lv = mix(Lg, 1.0, mix(0.24, 0.1, uDark) * (2.0 - uK[11]));
  float pale = smoothstep(0.55, 0.8, lv) * (1.0 - sky);
  lv = mix(lv, min(lv, 0.8), (1.0 - sky) * step(5.5, id));
  vec3 col = fitTone(hue, lv);
  // ── second wash: the shade side of each form, one glaze with a hard, pooled edge near and run
  // soft in the wet distance; ── third: the deep shade (cast shadow, the side fully turned away)
  float e = mix(stepSoft(fl, dist, detail) * 0.7, 0.06 * uK[10], max(soft, pale) * 0.7);
  float v = valueStep(fl, lt, e);
  float shade = (1.0 - stepAA(0.75, v, 0.02)) * form;
  float deepW = (1.0 - stepAA(0.25, v, 0.02 + 0.08 * midW)) * form * (1.0 - 0.5 * midW);
  vec3 glaze = tintK(vec3(0.86, 0.84, 0.9));
  col = mix(col, col * glaze * mix(0.7, 0.86, soft), shade);
  col = mix(col, col * tintK(vec3(0.88, 0.86, 0.88)) * 0.74, deepW * (1.0 - soft * 0.5));
  // ── accents: the darkest passages of the look (timber, crevices) laid as a last wash, near only
  // (read through a small mip past the near ground: per pixel, every crown on a far slope became a
  // dark dab and the range read as a blotched glaze)
  float accN = 1.0 - smoothstep(600.0, 2500.0, dist);
  vec2 ao = 2.5 * uPx / uRes;
  vec3 Fb = (texture(uFlat, uw + ao).rgb + texture(uFlat, uw - ao).rgb + texture(uFlat, uw + vec2(ao.x, -ao.y)).rgb + texture(uFlat, uw - vec2(ao.x, -ao.y)).rgb) * 0.25;
  vec3 Fa = accN > 0.99 ? F.rgb : mix(Fb, F.rgb, accN);
  float acc = (1.0 - smoothstep(0.45, 0.62, luma(Fa) / max(luma(M.rgb), 1e-3))) * form * (1.0 - soft) * mix(0.35, 1.0, accN);
  col = mix(col, fitTone(chroma(hue, 1.0), luma(col) * 0.7), acc * 0.55);
  // pigment collects where a wash stops: a dark rim along each value edge and each silhouette
  // (Bousseau: C' = C − (C − C²)(d − 1)), in the gullies (pooled), and grains settle in the shade
  float rimS = (1.0 - smoothstep(0.0, 1.0, min(abs(fl - lt * 0.92), abs(fl - lt * 0.42)) / max(fwidth(fl) * 1.6, 1e-3))) * form;
  float rimL = smoothstep(0.3, 0.8, lay.b) * (1.0 - sky);
  // (a pooled crease is a near-ground mark: past it the mesh's own noise creases every few metres
  // and the pools read as a blotched glaze, so they fade to a trace with the far brush)
  vec2 fm = formLines(uw, a, dist, detail, 1.1) * form * (1.0 - 0.8 * midW);
  float gran = (paperN - 0.5) * mix(0.06, 0.3, max(shade, acc)) * (1.0 - sky) * (1.0 - soft * 0.6) * uK[8];
  float d = 1.0 + ((0.45 * rimS + 0.6 * rimL) * (1.0 - soft * 0.8) * uK[9] + 0.55 * fm.y + 0.18 * (turb - 0.5) + gran) * tex;
  col = col - (col - col * col) * (d - 1.0);
  // a ridge in the sun: the wash lifted with a damp brush, back toward the paper
  col = mix(col, mix(col, paper, 0.5), fm.x * stepAA(0.6, v, 0.05) * 0.6);
  // the far ranges thin toward the sky, as a wash let down with more water; the look's own fog likewise
  vec3 air = airAt(vUv.x, 0.0);
  float thin = max(smoothstep(1500.0, 14000.0, dist), veil * 0.75) * (1.0 - sky);
  col = mix(col, mix(air, paper, 0.35), min(thin * 0.5 * uK[3], 1.0));
  // ── the sky: one graded wash laid wet, the clouds lifted out with a dry brush, a bloom or two
  if (sky > 0.01) {
    vec4 sy = inkA(8, 1);
    float upF = (vUv.y - sy.x) / max(1.0 - sy.x, 0.05);
    vec3 wash = mix(airAt(vUv.x, 0.0), airAt(vUv.x, 1.0), smoothstep(0.0, 0.9, upF + (turb - 0.5) * 0.25));
    wash = mix(wash, M.rgb, 0.35);
    wash = mix(wash, paper, mix(0.3, 0.1, uDark));
    float bloom = smoothstep(0.55, 0.8, hsNoise(vec3(sp * 0.003, 11.0)) + (turb - 0.5) * 0.3) * min(uK[13], 1.0);
    wash = mix(wash, paper, min(bloom * 0.25 * uK[13], 1.0) * (1.0 - uDark * 0.7));
    float br = (1.0 - smoothstep(0.0, 0.03, abs(bloom - 0.5))) * step(0.01, bloom);
    wash = wash - (wash - wash * wash) * 0.12 * br * tex * uK[13];
    col = mix(col, wash, sky);
  }
  // ── the lake: the sky's wash, darker, with the far shore run down into it and the light left as paper
  if (lake) {
    vec4 lk = inkA(7, 1);
    vec3 w = fitTone(chroma(lk.rgb / max(luma(lk.rgb), 1e-4), 1.1), mix(luma(lk.rgb), 1.0, 0.2));
    float rpx = lay.r * 256.0;
    w = mix(w, w * glaze * 0.75, exp(-rpx / (0.06 * H)) * 0.8);
    float glint = smoothstep(0.75, 0.95, luma(F.rgb) / max(luma(lk.rgb) * 1.6, 1e-3) + (paperN - 0.5) * 0.3);
    col = mix(w, paper, glint * (1.0 - uDark * 0.6));
  }
  // paper reserved for the brightest light: snow in the sun, and the cloud tops. Snow on the side
  // turned away keeps a pale blue-grey wash, so a snowfield still has a lit and a shade side
  vec4 sn = inkA(6, 1);
  float sL = snowLum(vUv, dist);
  float bright = mix(sL, luma(M.rgb), 1.0 - detail) + (turb - 0.5) * 0.06;
  float snowT = sn.a > 2.0 ? snowCutAt(vUv, sn, detail, 0.82) : 2.0;
  float wy = texture(uGeo, uw).r;
  float high = abs(id - 20.0) < 0.5 ? 1.0 : smoothstep(430.0, 560.0, wy);
  float snowK = smoothstep(snowT - 0.03, snowT + 0.03, bright) * land * high * (1.0 - veil);
  float sLit = stepAA(0.5, v, 0.03);
  vec3 snowWash = mix(paper, paper * tintK(vec3(0.8, 0.85, 0.94)), (1.0 - sLit) * (1.0 - veil));
  snowWash *= mix(1.0, 0.85, deepW);
  col = mix(col, snowWash, snowK * 0.96 * (1.0 - uDark * 0.6));
  vec4 cl = inkA(7, 0);
  float cloudW = cl.a > 3.0 ? smoothstep(luma(cl.rgb) * 0.8, luma(cl.rgb) * 1.0, M.a + (turb - 0.5) * 0.06) * sky * (1.0 - uDark * 0.7) : 0.0;
  col = mix(col, paper, cloudW * 0.85);
  // a pencil underdrawing on the big silhouettes and the main ridges, near and middle distance only
  float nearMid = 1.0 - smoothstep(800.0, 5000.0, dist);
  float pencil = max(smoothstep(0.35, 0.8, texture(uLayer, vUv).b), fm.x * 0.6) * nearMid * (1.0 - sky);
  col = mix(col, mix(vec3(0.34, 0.33, 0.32), col * 0.55, uDark), min(pencil * 0.28 * uK[12], 1.0) * (0.6 + 0.4 * worldNoise(P, dist, 1.5, 1.0, 2.0)));
  // cold-press paper: the physical sheet, so its tooth is the one texture held to the screen
  col *= 1.0 + (mix(0.955, 1.02, hsTooth(sp * 0.55) * tex) - 1.0) * uK[4];
  gl_FragColor = vec4(finishL(col), 1.0);
}`
