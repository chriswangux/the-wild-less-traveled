/**
 * The atmosphere composite: everything that is not a surface. Reads the opaque world (HDR colour
 * + depth) and writes the scene-referred frame:
 *   sky     — Hillaire sky-view LUT, sun disc, a rotating star field, the Milky Way, the moon
 *   clouds  — a 2.5D deck ~1.8 km up, lit toward the sun with a silver lining (same field that
 *             casts the cloud shadows on the land, so they agree)
 *   lake    — an analytic plane at y = 0: wind waves + fish rings, Fresnel between a planar
 *             mirror of the world and the refracted lakebed under Beer absorption, sun glitter
 *             that respects the shadow maps, foam where the water is thin
 *   air     — aerial perspective from the LUT, then valley height fog lit by the sky and the sun
 * One fullscreen pass; costs scale with the tier through cloud octaves and the mirror.
 */
import * as THREE from 'three'
import { FullscreenPass } from '../vendor/shader-library/three/fullscreen'
import { slAtmosphere } from '../vendor/shader-library/lighting/atmosphere'
import { slFog } from '../vendor/shader-library/lighting/fog'
import { slWater } from '../vendor/shader-library/water/surface'
import { slDepth } from '../vendor/shader-library/post/depth'
import { slHash } from '../vendor/shader-library/noise/hash'
import { slValue } from '../vendor/shader-library/noise/value'
import { G, twClouds, twLighting, twUniforms } from './globals'

export const CU = {
  tScene: { value: null as THREE.Texture | null },
  tDepth: { value: null as THREE.Texture | null },
  tMirror: { value: null as THREE.Texture | null },
  tMirrorDepth: { value: null as THREE.Texture | null },
  uMirrorOn: { value: 0 },
  uProjInv: { value: new THREE.Matrix4() },
  uCamWorld: { value: new THREE.Matrix4() },
  uCamPos: { value: new THREE.Vector3() },
  uMirVP: { value: new THREE.Matrix4() },
  uMirProjInv: { value: new THREE.Matrix4() },
  uRes: { value: new THREE.Vector2(1, 1) },
  /** aerial perspective strength (1 = physical air) */
  uAP: { value: 5 },
  uFog: { value: 1 },
  uFogTint: { value: new THREE.Color(1, 1, 1) },
  uStars: { value: 1 },
  uMoonScale: { value: 1 },
  /** 1 = the cinematic long-lens moon (see moonCine), 0 = the natural disc */
  uMoonCine: { value: 0 },
  /** cinematic disc radiance, graded against the frame's exposure by Engine */
  uMoonLum: { value: 0.02 },
  /** cinematic moon: direction its sunlight arrives from, built from tonight's real phase (Engine.moonAge) */
  uMoonLight: { value: new THREE.Vector3(0, 0, 1) },
  uSkyTint: { value: new THREE.Color(1, 1, 1) },
  uCloudOct: { value: 5 },
  uWaterTint: { value: new THREE.Color(1, 1, 1) },
  uSunDisc: { value: 1 },
}

const FRAG = /* glsl */ `
uniform sampler2D tScene, tDepth, tMirror, tMirrorDepth;
uniform float uMirrorOn;
uniform mat4 uProjInv, uCamWorld, uMirVP, uMirProjInv;
uniform vec3 uCamPos;
uniform vec2 uRes;
uniform float uAP, uFog, uStars, uMoonScale, uCloudOct, uSunDisc, uMoonCine, uMoonLum;
uniform vec3 uMoonLight;
uniform vec3 uFogTint, uSkyTint, uWaterTint;

const float CAM_ALT = 1500.0;   // the valley floor's altitude above sea level, for the air model

vec3 starField(vec3 rd) {
  vec3 p = rd * 300.0;
  vec3 id = floor(p);
  vec3 f = fract(p) - 0.5;
  vec3 h = slHash33(id);
  vec3 o = (h - 0.5) * 0.6;
  float d = length(f - o);
  float w = max(length(fwidth(p)) * 0.55, 0.05);
  float mag = pow(slHash13(id + 17.3), 22.0);
  float tw = 0.75 + 0.25 * sin(uTime * (2.0 + h.y * 4.0) + h.z * 40.0);
  vec3 tint = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.82, 0.62), h.x);
  return tint * mag * tw * smoothstep(w, 0.0, d) * 3.0;
}

vec3 milkyWay(vec3 rd) {
  vec3 nb = normalize(vec3(0.62, 0.35, 0.7));
  float b = dot(rd, nb);
  vec2 q = vec2(atan(rd.z, rd.x) * 3.0, b * 9.0);
  float n = slValueNoise2(q * 1.3) * 0.6 + slValueNoise2(q * 3.7) * 0.3 + slValueNoise2(q * 9.1) * 0.1;
  float lane = smoothstep(0.35, 0.75, slValueNoise2(q * 2.1 + 4.0));
  float band = exp(-b * b / 0.035);
  return vec3(0.55, 0.62, 0.85) * band * (0.35 + 0.9 * n) * (1.0 - 0.55 * lane * band);
}

vec3 moonDisc(vec3 rd) {
  float r = 0.0115 * uMoonScale;
  float c = dot(rd, uMoonDir);
  float ang = acos(clamp(c, -1.0, 1.0));
  if (ang > r * 5.0) return vec3(0.0);
  float vis = smoothstep(-0.03, 0.03, uMoonDir.y);
  vec3 halo = vec3(0.5, 0.6, 0.85) * exp(-ang / (r * 1.6)) * 0.02;
  if (ang > r) return halo * vis;
  // a point on the disc: maria from noise, limb darkening
  vec3 up = abs(uMoonDir.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 ax = normalize(cross(up, uMoonDir));
  vec3 ay = cross(uMoonDir, ax);
  vec2 q = vec2(dot(rd, ax), dot(rd, ay)) / r;
  float z = sqrt(max(1.0 - dot(q, q), 0.0));
  float maria = smoothstep(0.45, 0.7, slValueNoise2(q * 2.3 + 3.0)) * 0.35 + slValueNoise2(q * 9.0) * 0.08;
  float limb = 0.55 + 0.45 * z;
  float edge = smoothstep(1.0, 0.94, length(q));
  return (vec3(1.0, 0.97, 0.9) * (1.0 - maria) * limb * 0.9 * edge + halo) * vis;
}

// ── the cinematic moon ────────────────────────────────────────────────────────
// A long-lens plate: ~6.5× the natural disc, real relief (maria, three octaves of craters with
// rims, a rayed crater), Lommel–Seeliger shading with gentle limb darkening, the terminator from
// the true sun–moon geometry, earthshine on the dark side, airmass reddening and refraction
// squash near the horizon, a corona and a faint 22° halo. Only sky pixels draw the disc, so every
// ridge and far range occludes it; the corona also scatters in the haze in front of them.
const float MOON_CINE_SIZE = 6.5;
const float MOON_R0 = 0.0115;

float moonR() { return MOON_R0 * uMoonScale * mix(1.0, MOON_CINE_SIZE, uMoonCine); }

void moonBasis(out vec3 ax, out vec3 ay) {
  vec3 up = abs(uMoonDir.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  ax = normalize(cross(up, uMoonDir));
  ay = cross(uMoonDir, ax);
}

float craters(vec2 p, float seed) {
  vec2 i = floor(p), f = fract(p);
  float h = 0.0;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y));
    vec3 r = slHash32(i + g + seed);
    if (r.z < 0.35) continue;
    vec2 c = g + 0.15 + 0.7 * r.xy;
    float rad = 0.16 + 0.34 * (r.z - 0.35) * (r.z - 0.35) * 2.0;
    float d = length(f - c) / rad;
    float bowl = d < 1.0 ? (d * d - 1.0) * 0.5 : 0.0;
    float rim = exp(-(d - 1.0) * (d - 1.0) * 18.0) * 0.22;
    h += (bowl + rim) * rad;
  }
  return h;
}

float moonHeight(vec2 q) {
  return craters(q * 2.6 + 11.0, 1.0) * 0.30 + craters(q * 6.5 + 3.0, 7.0) * 0.12
       + craters(q * 15.0, 13.0) * 0.045 + (slValueNoise2(q * 34.0) - 0.5) * 0.006;
}

/** albedo of the near side: dark basaltic maria, bright highlands, one rayed crater */
float moonAlbedo(vec2 q) {
  vec2 w = q + 0.18 * (vec2(slValueNoise2(q * 2.1 + 7.0), slValueNoise2(q * 2.1 + 1.3)) - 0.5);
  float m = slValueNoise2(w * 1.7 + vec2(2.3, 5.1)) * 0.62 + slValueNoise2(w * 3.9 + 1.0) * 0.38;
  float maria = smoothstep(0.47, 0.6, m) * smoothstep(1.05, 0.55, length(q - vec2(-0.15, 0.25)));
  float a = mix(0.92, 0.5, maria) * (0.93 + 0.14 * slValueNoise2(q * 11.0));
  // a young crater low on the disc, its ejecta rays crossing the maria (Tycho's place)
  vec2 tq = q - vec2(-0.12, -0.62);
  float tr = length(tq);
  float ang = atan(tq.y, tq.x);
  float rays = pow(slValueNoise2(vec2(ang * 7.0, 3.0)), 3.0) * smoothstep(1.2, 0.05, tr);
  return a + rays * 0.28 + smoothstep(0.07, 0.02, tr) * 0.2;
}

/** the corona + 22° ice halo around the moon (radiance, before the moon's own brightness) */
vec3 moonGlow(vec3 rd) {
  float ang = acos(clamp(dot(rd, uMoonDir), -1.0, 1.0));
  float r = moonR();
  float vis = smoothstep(-0.06, 0.02, uMoonDir.y);
  float night = smoothstep(0.08, -0.12, uSunDir.y);
  // corona: a tight aureole plus a broad Mie skirt, warmer as the moon nears the horizon
  float low = 1.0 - smoothstep(0.02, 0.3, uMoonDir.y);
  vec3 tint = mix(vec3(0.72, 0.8, 1.0), vec3(1.0, 0.72, 0.46), low);
  float cor = exp(-max(ang - r, 0.0) / (r * 0.3)) * 0.16 + exp(-max(ang - r, 0.0) / (r * 1.6)) * 0.05 + exp(-ang / 0.3) * 0.012;
  cor *= 0.6 + 0.3 * uMie;
  // 22° halo: a thin ring, red inside, blue-white outside, only when the deck is thin
  float d = ang - 0.3840;
  vec3 ring = vec3(exp(-pow((d + 0.004) / 0.006, 2.0)) * 0.9, exp(-pow(d / 0.007, 2.0)), exp(-pow((d - 0.004) / 0.009, 2.0)) * 1.1);
  ring += vec3(0.5, 0.55, 0.65) * exp(-max(d, 0.0) / 0.05) * step(0.0, d) * 0.12;
  float clear = (1.0 - smoothstep(0.25, 0.7, uCloudCover)) * night;
  return (tint * cor + ring * 0.06 * clear) * vis * uMoonLum * mix(0.35, 1.0, night);
}

/** the cinematic moon disc over the sky colour col; returns the composited sky */
vec3 moonCine(vec3 col, vec3 rd) {
  float r = moonR();
  vec3 ax, ay;
  moonBasis(ax, ay);
  vec2 q = vec2(dot(rd, ax), dot(rd, ay)) / r;
  // refraction squashes the low moon vertically
  float squash = 1.0 - 0.14 * (1.0 - smoothstep(0.0, 0.14, uMoonDir.y));
  q.y /= squash;
  float rr = length(q);
  float night = smoothstep(0.08, -0.12, uSunDir.y);
  // airmass along this very pixel, so the lower limb is redder than the upper
  float el = max(rd.y, 0.0);
  float am = 1.0 / (el + 0.025);
  vec3 ext = exp(-am * vec3(0.013, 0.034, 0.085));
  col += moonGlow(rd) * ext;
  if (rr > 1.02 || dot(rd, uMoonDir) < 0.0) return col;
  float z = sqrt(max(1.0 - rr * rr, 0.0));
  vec3 Ns = normalize(ax * q.x + ay * q.y - uMoonDir * z);
  // relief: gradient of the crater field, foreshortened toward the limb
  float e = 0.006;
  float h0 = moonHeight(q);
  vec2 g = vec2(moonHeight(q + vec2(e, 0.0)) - h0, moonHeight(q + vec2(0.0, e)) - h0) / e;
  vec3 N = normalize(Ns - (ax * g.x + ay * g.y) * 0.45 * z);
  float mu = max(z, 0.02);
  float mu0 = max(dot(N, uMoonLight), 0.0);
  // Lommel–Seeliger (the moon's near-flat full disc) blended with a little Lambert for relief
  float ls = 2.0 * mu0 / (mu0 + mu);
  float bright = mix(ls, mu0 * 1.6, 0.3);
  // crisp, antialiased terminator from the true phase (tonight's phase angle, lit limb toward the sun)
  float px = max(fwidth(rr), 1e-3);
  float lit = smoothstep(-px * 1.5, px * 1.5, dot(Ns, uMoonLight) + 0.01);
  float alb = moonAlbedo(q) * (0.8 + 0.2 * z);
  vec3 surf = vec3(1.0, 0.97, 0.92) * alb * (bright * lit + 0.2 * vec3(0.7, 0.82, 1.0) * (1.0 - lit) * night);
  float edge = smoothstep(1.0, 1.0 - px * 1.5, rr);
  vec3 moon = surf * uMoonLum * ext;
  // at night the disc is opaque (its dark side hides stars); by day the blue sky lies in front of it
  // the dark limb only half-hides the sky glow, so it reads as earthshine, not an eclipse
  return col * (1.0 - edge * night * mix(0.45, 0.97, lit)) + moon * edge;
}

/** sky radiance along rd (no clouds) */
vec3 skyRadiance(vec3 rd, bool disc) {
  vec3 d = vec3(rd.x, max(rd.y, 0.0), rd.z);
  vec3 col = slSampleSkyView(tSkyView, normalize(d), uSunDir, uViewH) * uSkyTint;
  float night = smoothstep(0.05, -0.15, uSunDir.y);
  // airglow + moonlit sky: the LUT is dark once the sun is down
  float mh = max(dot(rd, uMoonDir), 0.0);
  col += uNightAmbient * (2.2 - 1.2 * d.y) + uMoonColor * (0.05 + 0.25 * pow(mh, 12.0)) * vec3(0.55, 0.68, 1.0);
  if (disc) {
    float cs = dot(rd, uSunDir);
    float sunA = 0.0062;
    float s = smoothstep(cos(sunA * 1.25), cos(sunA), cs);
    col += uSunColor * s * 90.0 * uSunDisc;
    // a soft aureole that blooms naturally
    col += uSunColor * pow(max(cs, 0.0), 1600.0) * 1.2 * uSunDisc;
    if (uMoonCine > 0.5 && rd.y > -0.01) col = moonCine(col, rd);
    if (night > 0.0 && rd.y > -0.01) {
      vec3 sd = rd;
      // stars turn about the pole with the day
      float a = -6.2831853 * uStarAngle;
      vec3 pole = normalize(vec3(0.0, 0.72, -0.69));
      sd = sd * cos(a) + cross(pole, sd) * sin(a) + pole * dot(pole, sd) * (1.0 - cos(a));
      float hz = smoothstep(-0.01, 0.12, rd.y);
      col += (starField(sd) * 0.012 + milkyWay(sd) * 0.0016) * night * uStars * hz;
      if (uMoonCine < 0.5) col += moonDisc(rd) * 0.06;
    }
  }
  return col;
}

/** the cloud deck along rd; returns premultiplied radiance in .rgb and coverage in .a */
vec4 cloudLayer(vec3 ro, vec3 rd) {
  if (rd.y < 0.012 || uCloudCover < 0.01) return vec4(0.0);
  float t = (1800.0 - ro.y) / rd.y;
  vec2 p = ro.xz + rd.xz * t;
  int oct = int(uCloudOct);
  float d = twCloudDensity(p, uTime, oct);
  if (d < 0.003) return vec4(0.0);
  // light: march a few steps toward the sun through the same field
  vec2 ls = uSunDir.xz / max(uSunDir.y, 0.12);
  float occ = twCloudDensity(p + ls * 60.0, uTime, 3) + twCloudDensity(p + ls * 180.0, uTime, 2) * 0.6;
  float beer = exp(-occ * 1.6) * 0.8 + 0.2 * exp(-occ * 0.4);
  float cosT = dot(rd, uSunDir);
  float phase = mix(slHG(cosT, 0.6), slHG(cosT, -0.2), 0.35) * 12.566;
  float edge = 1.0 - smoothstep(0.15, 0.9, d);
  vec3 amb = texelFetch(tAmbient, ivec2(0, 0), 0).rgb * 3.14159 * 0.75;
  vec3 sun = uSunColor * max(uSunDir.y + 0.08, 0.0) * 0.6 * beer * phase * (1.0 + edge * 1.8);
  vec3 moon = uMoonColor * 0.35 * (0.6 + edge);
  if (uMoonCine > 0.5) {
    // clouds crossing the cinematic moon: thin edges catch a silver rim, thick cores go dark
    float ma = acos(clamp(dot(rd, uMoonDir), -1.0, 1.0));
    float near = exp(-max(ma - moonR(), 0.0) / (moonR() * 1.4));
    moon += vec3(0.85, 0.9, 1.0) * uMoonLum * near * edge * edge * 2.2 * smoothstep(-0.04, 0.03, uMoonDir.y);
  }
  vec3 c = (sun * 0.3 + amb + moon + uNightAmbient * 3.0) * mix(1.0, 0.72, d);
  // far clouds melt into the horizon haze
  float fade = smoothstep(42000.0, 9000.0, t);
  float a = clamp(d * 1.35, 0.0, 1.0) * fade;
  return vec4(c * a, a);
}

/** metres of ray inside the horizontal slab [y0, y1], with the ray cut at dist */
float slabLen(vec3 ro, vec3 rd, float dist, float y0, float y1) {
  if (abs(rd.y) < 1e-5) return (ro.y > y0 && ro.y < y1) ? dist : 0.0;
  float ta = (y0 - ro.y) / rd.y, tb = (y1 - ro.y) / rd.y;
  float t0 = max(min(ta, tb), 0.0), t1 = min(max(ta, tb), dist);
  return max(t1 - t0, 0.0);
}

void airAndFog(inout vec3 col, vec3 ro, vec3 rd, float dist) {
  vec3 trans, insc;
  // uAP thickens the valley's air for drama; past the wall that would black out the far ranges, so
  // the extra distance counts at a third
  float dAP = dist < 3500.0 ? dist : 3500.0 + (dist - 3500.0) * 0.3;
  slAerialPerspective(tSkyView, rd, uSunDir, uViewH, CAM_ALT + ro.y, dAP, uMie, uAP, trans, insc);
  col = col * trans + insc * uSkyTint;
  // at night the LUT is black: let distance sink into the night sky instead
  float tg = dot(trans, vec3(0.333));
  col = mix(col, (uNightAmbient * 2.6 + uMoonColor * 0.06 * vec3(0.55, 0.68, 1.0)), (1.0 - tg) * smoothstep(0.05, -0.12, uSunDir.y));
  // matte-painting recession: beyond the valley wall each range dissolves toward the horizon sky,
  // so the far bands step back in value and temperature instead of going dark against it
  float far = 1.0 - exp(-max(dist - 2200.0, 0.0) / 3600.0);
  if (far > 0.0) {
    vec3 hz = skyRadiance(normalize(vec3(rd.x, 0.015 + max(rd.y, 0.0) * 0.3, rd.z)), false);
    col = mix(col, hz, far * 0.88);
  }
  // valley haze: thick near the lake, thinning with height
  float f = slHeightFog(ro, rd, dist, 0.0011 * uFog, 0.012, 0.0);
  // and layered pools: a dense ground layer (~20 m scale height) and an inversion band at 60–150 m,
  // both torn by slow low-frequency noise so they lie in the hollows rather than as a flat sheet.
  // They thin out through the day, when the sun has burnt the valley clear.
  float pool = (1.0 - smoothstep(0.08, 0.5, uSunDir.y) * 0.75) * uFog;
  vec3 pm = ro + rd * min(dist, 2500.0) * 0.55;
  float tear = smoothstep(0.28, 0.78, slValueNoise2(pm.xz * 0.0011 + uTime * vec2(0.0016, 0.0007)));
  float ground = slHeightFog(ro, rd, dist, 0.0042, 0.05, -4.0) * mix(0.3, 1.0, tear);
  float band = 1.0 - exp(-slabLen(ro, rd, dist, 60.0, 150.0) * 0.00055 * mix(0.15, 1.0, 1.0 - tear));
  f = 1.0 - (1.0 - f) * (1.0 - ground * pool) * (1.0 - band * pool);
  float cosT = dot(rd, uSunDir);
  vec3 amb = texelFetch(tAmbient, ivec2(0, 0), 0).rgb * 3.14159;
  vec3 fogC = amb * 0.9 + uSunColor * slHazePhase(cosT, 0.62) * 0.07 * max(uSunDir.y + 0.05, 0.0)
            + uMoonColor * 0.08 + uNightAmbient * 3.0;
  col = mix(col, fogC * uFogTint, f);
  // the long-lens moon's corona lives in the air, so it veils the ridges it sits behind
  if (uMoonCine > 0.5) col += moonGlow(rd) * clamp(far * 0.9 + f, 0.0, 1.0);
}

/** boot: the bank the valley rises out of — the horizon sky at this azimuth, thickened with the
 *  look's own fog colour and stirred slowly, so it reads as weather rather than a fade to grey */
vec3 veilColor(vec3 rd) {
  vec3 hz = skyRadiance(normalize(vec3(rd.x, 0.02 + max(rd.y, 0.0) * 0.25, rd.z)), false);
  vec3 amb = texelFetch(tAmbient, ivec2(0, 0), 0).rgb * 3.14159;
  vec3 fogC = amb * 0.9 + uSunColor * 0.05 * max(uSunDir.y + 0.05, 0.0) + uMoonColor * 0.08 + uNightAmbient * 3.0;
  // at the horizon the bank is the sky itself (no seam); below it, the look's fog thickens in
  float below = smoothstep(0.0, -0.12, rd.y);
  vec3 c = mix(hz, fogC * uFogTint, mix(0.2, 0.5, below));
  // the top of a cloud sea: slow billows in perspective, shadowed in their troughs
  vec2 q = rd.xz / (abs(rd.y) + 0.06);
  float b = slValueNoise2(q * 1.3 + uTime * vec2(0.03, 0.011)) * 0.65 + slValueNoise2(q * 3.7 - uTime * vec2(0.017, 0.04)) * 0.35;
  c *= mix(1.0, 0.84 + 0.26 * b, below);
  return c * mix(1.0, 0.78, smoothstep(-0.02, -0.45, rd.y));
}

void main() {
  vec2 uv = vUv;
  float depth = texture(tDepth, uv).r;
  vec3 rd = slViewRay(uv, uProjInv, uCamWorld);
  vec3 ro = uCamPos;
  bool sky = depth >= 0.999999;
  float dist = 1e9;
  vec3 col;
  if (!sky) {
    vec3 wp = slWorldPos(uv, depth, uProjInv, uCamWorld);
    dist = length(wp - ro);
    col = texture(tScene, uv).rgb;
  }

  // ── the lake ───────────────────────────────────────────────────────────────
  float tw = rd.y < -1e-4 ? (0.0 - ro.y) / rd.y : -1.0;
  // (while the valley is rising the lake stays under the bank until the very end)
  if (tw > 0.0 && tw < dist && (uRise >= 1.0 || twVeilKey(ro + rd * tw) >= twRiseLine())) {
    vec3 P = ro + rd * tw;
    float flat_ = smoothstep(60.0, 1100.0, tw);
    vec3 n = slWaterNormal(P.xz, uTime, uWindDir, 0.55 + 0.6 * uWind);
    vec2 rings = slFishRings(P.xz, uTime, 18.0, 6.0);
    n = normalize(n + vec3(-rings.x, 0.0, -rings.y) * 0.35);
    n = normalize(mix(n, vec3(0.0, 1.0, 0.0), flat_ * 0.85));
    vec3 v = -rd;
    float F = slFresnelWater(max(dot(n, v), 0.0));
    vec3 r = reflect(rd, n); r.y = abs(r.y);
    // reflection: the world's mirror image, then sky where the mirror is empty
    vec3 refl = skyRadiance(r, false);
    vec4 cl = cloudLayer(P, r);
    refl = refl * (1.0 - cl.a) + cl.rgb;
    if (uMirrorOn > 0.5) {
      vec3 Pd = P + vec3(n.x, 0.0, n.z) * min(tw * 0.08, 6.0);
      vec4 c = uMirVP * vec4(Pd, 1.0);
      vec2 muv = c.xy / c.w * 0.5 + 0.5;
      if (all(greaterThan(muv, vec2(0.002))) && all(lessThan(muv, vec2(0.998)))) {
        vec4 m = texture(tMirror, muv);
        float md = texture(tMirrorDepth, muv).r;
        if (m.a > 0.5 && md < 0.999999) {
          float rd2 = length(slViewPos(muv, md, uMirProjInv));
          vec3 mc = m.rgb;
          vec3 rr = normalize(vec3(rd.x, -rd.y, rd.z));
          airAndFog(mc, vec3(ro.x, -ro.y, ro.z), rr, rd2);
          refl = mc;
        }
      }
    }
    // refraction: the lakebed, absorbed by the water above it
    float under = sky ? 60.0 : dist - tw;
    vec2 ruv = uv + n.xz * 0.02 * (1.0 - flat_);
    float rdep = texture(tDepth, ruv).r;
    vec3 bed = col;
    if (rdep < 0.999999) {
      vec3 rwp = slWorldPos(ruv, rdep, uProjInv, uCamWorld);
      if (rwp.y < 0.05) bed = texture(tScene, ruv).rgb;
    }
    vec3 sigma = vec3(0.42, 0.085, 0.062) * uWaterTint;
    vec3 T = slWaterTransmittance(under, sigma);
    float sh = twShadowAt(P, vec3(0.0, 1.0, 0.0)) * twCloudShadow(P);
    vec3 amb = texelFetch(tAmbient, ivec2(0, 0), 0).rgb * 3.14159;
    vec3 scatter = (amb + uSunColor * max(uSunDir.y, 0.0) * sh * 0.4 + uMoonColor * 0.2) * vec3(0.012, 0.05, 0.055) / uWaterTint;
    vec3 refr = (sky ? vec3(0.0) : bed) * T + scatter * (1.0 - T.g);
    vec3 w = mix(refr, refl, F);
    // glitter: tiny GGX on each facet, killed by the hill and cloud shadows
    w += uSunColor * slSunGlitter(n, v, uSunDir, 0.06 + 0.12 * flat_) * sh * 0.65;
    // moon path at night
    w += uMoonColor * slSunGlitter(n, v, uMoonDir, 0.1) * 0.6;
    // the cinematic moon lays a broad glitter path across the lake whenever it is up
    if (uMoonCine > 0.5) w += vec3(0.8, 0.86, 1.0) * uMoonLum * slSunGlitter(n, v, uMoonDir, 0.16) * 0.05 * sh * smoothstep(-0.02, 0.05, uMoonDir.y);
    // shoreline foam where the water is shallow
    float depthV = under * abs(rd.y);
    float foam = sky ? 0.0 : slShoreFoam(depthV, P.xz, uTime, 0.45) * (1.0 - flat_);
    vec3 foamC = vec3(0.85) * (uSunColor * max(uSunDir.y, 0.0) * sh * 0.318 + amb + uMoonColor * 0.1);
    w = mix(w, foamC, foam * 0.75);
    col = w;
    dist = tw;
    sky = false;
  }

  if (sky) {
    col = skyRadiance(rd, true);
    vec4 cl = cloudLayer(ro, rd);
    col = col * (1.0 - cl.a) + cl.rgb;
  } else {
    airAndFog(col, ro, rd, dist);
    // the cloud deck passes in front of the far ranges that rise through it
    float tc = rd.y > 0.012 ? (1800.0 - ro.y) / rd.y : 1e9;
    if (tc < dist) {
      // the deck is a thin sheet: ease it in over the depth behind it so a summit's flank emerges
      // from the cloud instead of being cut along a level line
      vec4 cl = cloudLayer(ro, rd) * smoothstep(0.0, 1800.0, dist - tc);
      col = col * (1.0 - cl.a) + cl.rgb;
    }
  }
  // ── boot: what has not risen yet is still the bank; what just has is still wreathed in it ──
  if (uRise < 1.0) {
    vec3 veil = veilColor(rd);
    if (!sky) {
      float k = twVeilKey(ro + rd * dist);
      float T = twRiseLine();
      col = mix(col, veil, 1.0 - smoothstep(T, T + 260.0 + dist * 0.04, k));
    } else col = mix(col, veil, smoothstep(0.05, -0.004, rd.y));
  }
  gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
}
`

/** the sky's rotation, in turns */
export const SA = { value: 0 }

export class Composite {
  readonly pass: FullscreenPass
  constructor() {
    this.pass = new FullscreenPass({
      name: 'tw-composite',
      chunks: [twUniforms, twClouds, twLighting, slAtmosphere, slFog, slWater, slDepth, slHash, slValue],
      header: 'uniform float uStarAngle;',
      fragment: FRAG,
      uniforms: Object.assign({}, G, CU, { uStarAngle: SA }),
    })
  }
  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget): void {
    this.pass.render(renderer, target)
  }
  dispose(): void {
    this.pass.dispose()
  }
}
