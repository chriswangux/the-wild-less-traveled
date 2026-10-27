/**
 * The atmosphere composite: everything that is not a surface. Reads the opaque world (HDR colour
 * + depth) and writes the scene-referred frame:
 *   sky     — Hillaire sky-view LUT, sun disc, a rotating star field, the Milky Way, the moon
 *   clouds  — a 2.5D deck ~1.8 km up, lit toward the sun with a silver lining (same field that
 *             casts the cloud shadows on the land, so they agree)
 *   lake    — a fetch-limited wave spectrum, ray-marched near the camera and anti-aliased into
 *             roughness with distance; rough Fresnel between the lit planar mirror (displaced and
 *             blurred by the waves) and the refracted lakebed under Beer–Lambert absorption with
 *             caustics; GGX sun and moon with glints; lapping, swash and foam at the shore.
 *             Parameters and the spectrum live in water/ (Water.ts, uniforms WU)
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
import { slWaveSpectrum } from '../vendor/shader-library/water/spectrum'
import { G, twClouds, twField, twLighting, twUniforms } from './globals'
import { WU } from './water/uniforms'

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

/** the sky, clouds and air (everything before the composite's main), shared with the lit mirror */
export const AIR_GLSL = /* glsl */ `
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

`

/**
 * The lake. A fetch-limited wind-wave spectrum (sl:water/spectrum, built by water/Water.ts) is
 * summed per pixel with every wave anti-aliased against the pixel's footprint; what the pixel
 * cannot resolve becomes roughness (LEAN-style), so distant water converges to a soft mirror
 * instead of aliasing into stripes. Near the camera the displaced surface is ray-marched, so crests
 * occlude and the swash climbs the beach; further out it is the plane. What varies across the lake
 * — fetch (calm in the lee of the upwind shore), gusts and glassy slicks, shoaling, lapping — are
 * per-pixel multipliers from the lake map (water/lakeMap.ts) and slWindPatches.
 */
const LAKE_GLSL = /* glsl */ `
uniform sampler2D tLake, tMirrorLit;
uniform vec4 uLakeRect, uWaterA, uWaterB, uWaterC, uWaterQ, uWaterD;
uniform vec2 uMirRes;
uniform mat4 uCamVP;

/** metres offshore (negative on land), the bed height and the offshore direction at xz: the baked
 *  distance field out on the lake, the bed's own slope at the waterline (the field's 4 m texels are
 *  too coarse to place a beach's edge) */
float lakeS(vec2 xz, out float hb, out vec2 off, out float fetch) {
  vec4 lm = texture(tLake, (xz - uLakeRect.xy) / uLakeRect.zw);
  vec4 f = twField(xz);
  hb = f.r;
  vec2 nxz = f.ga;
  float slope = length(nxz) / max(f.b, 0.2);
  float local = clamp(-hb / max(slope, 0.03), -40.0, 40.0);
  float k = smoothstep(8.0, 24.0, abs(lm.g));
  vec2 dn = length(nxz) > 1e-4 ? normalize(nxz) : lm.ba;
  off = normalize(mix(dn, lm.ba, k) + 1e-5);
  fetch = lm.r;
  return mix(local, lm.g, k);
}

/** the local sea state at xz: (long, short) wave multipliers, and the slick (0..1) */
vec3 lakeState(vec2 xz, float depth, float fetch) {
  vec2 pat = slWindPatches(xz, uTime, uWindDir, max(uWaterC.z, 0.5), 55.0);
  float gp = uWaterB.x;
  float gust = pat.x * gp;
  // the wind the water feels here, gusts above the mean and lulls below; wind waves need about
  // 1 m/s to start, so in a lull light air leaves the lake glassy and only the cat's paws ruffle it
  // the shore upwind and its trees shelter the water for some ten tree-heights, so a band of glassy
  // lee water lies under every upwind shore and holds its reflection
  float ul = uWaterC.z * mix(1.0, mix(0.55, 1.6, pat.x), gp) * mix(0.3, 1.0, smoothstep(10.0, 200.0, fetch));
  float onset = smoothstep(0.7, 2.6, ul);
  float slick = clamp(pat.y * uWaterA.w * 2.0, 0.0, 1.0) * (1.0 - 0.8 * gust);
  float longM = uWaterA.x * clamp(sqrt(fetch / max(uWaterC.w, 1.0)), 0.15, 1.4)
              * mix(1.0, 0.5, slick) * mix(1.0, mix(0.75, 1.3, pat.x), gp)
              * mix(0.3, 1.0, smoothstep(0.0, 0.9, depth));
  float shortM = uWaterA.z * mix(0.15, 1.0, smoothstep(1.5, 35.0, fetch)) * (1.0 - 0.93 * slick)
               * mix(0.06, 1.0, onset) * mix(1.0, mix(0.6, 1.3, pat.x), gp) * mix(0.6, 1.0, smoothstep(0.0, 0.3, depth));
  return vec3(longM, shortM, slick);
}

/** sunlight (or moonlight) off the surface: GGX with the pixel's own roughness */
float lakeSpec(vec3 n, vec3 v, vec3 l, float a) {
  vec3 h = normalize(v + l);
  float nl = max(dot(n, l), 0.0), nv = max(dot(n, v), 1e-3), nh = max(dot(n, h), 0.0);
  float F = 0.02 + 0.98 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  return slD_GGX(nh, a) * slV_SmithGGXCorrelated(nv, nl, a) * nl * F;
}

/** the lit mirror, blurred by roughness: lod for the narrow (horizontal) width of the lobe, taps
 *  along its long (vertical) axis — the streaks real water draws under a far shore */
vec4 lakeMirror(vec2 muv, float lod, float dv) {
  int taps = int(uWaterQ.w);
  if (taps <= 1) return textureLod(tMirrorLit, muv, lod);
  vec4 acc = vec4(0.0);
  float ws = 0.0;
  for (int i = 0; i < 9; i++) {
    if (i >= taps) break;
    float o = float(i) / float(taps - 1) * 2.0 - 1.0;
    float w = exp(-2.2 * o * o);
    acc += textureLod(tMirrorLit, clamp(muv + vec2(0.0, o * dv), vec2(0.001), vec2(0.999)), lod) * w;
    ws += w;
  }
  return acc / ws;
}
`

const MAIN_GLSL = /* glsl */ `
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
  float bound = uWaterD.x;                                   // the band the surface can reach, m
  float tPl = rd.y < -1e-4 ? -ro.y / rd.y : -1.0;
  float tTop = rd.y < -1e-4 ? max((bound - ro.y) / rd.y, 0.0) : 1e9;
  // (while the valley is rising the lake stays under the bank until the very end)
  bool lakeOn = tPl > 0.0 && tTop < dist && (uRise >= 1.0 || twVeilKey(ro + rd * min(tPl, dist)) >= twRiseLine());
  // the pixel's footprint on the water (metres per pixel along screen x and y), from the view ray's hit
  // on the plane — taken here, in uniform flow, and scaled by distance for points off the plane
  float pxAng = 2.0 * uProjInv[1][1] / uRes.y;
  float tPd = min(-ro.y / min(rd.y, -1e-4), 2e4);
  vec2 Pd = ro.xz + rd.xz * tPd;
  vec4 fpPl = vec4(dFdx(Pd), dFdy(Pd));
  float tHit = -1.0;
  vec3 st = vec3(1.0, 1.0, 0.0);
  float sAt = 99.0, hbAt = -10.0, fetchAt = 1000.0;
  vec2 offAt = vec2(1.0, 0.0);
  if (lakeOn) {
    vec3 Pm = ro + rd * min(tPl, dist);
    sAt = lakeS(Pm.xz, hbAt, offAt, fetchAt);
    st = lakeState(Pm.xz, max(-hbAt, 0.0), fetchAt);
    float ph = 6.2832 * slValueNoise2(Pm.xz * 0.025);
    int nm = int(uWaterQ.y);
    if (nm > 0 && min(tPl, dist) < uWaterQ.z) {
      // march the displaced surface through its band, then refine the crossing by secant
      float t0 = tTop, t1 = min(dist, (-bound - ro.y) / rd.y);
      float tp = t0, fp = 1.0;
      for (int i = 1; i <= 8; i++) {
        float tc = mix(t0, t1, float(i) / 8.0);
        vec3 p = ro + rd * tc;
        vec4 fpc = fpPl * (tc / tPd);
        float hb2, f2; vec2 o2;
        float s2 = lakeS(p.xz, hb2, o2, f2);
        float fc = p.y - slWaveHeight(p.xz, uTime, nm, st.xy, uWaterA.y, fpc, slWaveFootprintMin(fpc)) - slShoreLap(s2, uTime, ph, uWaterD.z).x;
        if (fc <= 0.0) {
          float ta = tp, fa = fp, tb = tc, fb = fc;
          for (int j = 0; j < 2; j++) {
            float tm = ta + (tb - ta) * fa / max(fa - fb, 1e-6);
            vec3 q = ro + rd * tm;
            vec4 fq = fpPl * (tm / tPd);
            float hb3, f3; vec2 o3;
            float s3 = lakeS(q.xz, hb3, o3, f3);
            float fm = q.y - slWaveHeight(q.xz, uTime, nm, st.xy, uWaterA.y, fq, slWaveFootprintMin(fq)) - slShoreLap(s3, uTime, ph, uWaterD.z).x;
            if (fm > 0.0) { ta = tm; fa = fm; } else { tb = tm; fb = fm; }
          }
          tHit = ta + (tb - ta) * fa / max(fa - fb, 1e-6);
          break;
        }
        tp = tc; fp = fc;
      }
      if (tHit < 0.0 && dist > t1) tHit = tPl;
    } else if (tPl < dist) tHit = tPl;

    if (tHit > 0.0) {
      vec3 P = ro + rd * tHit;
      float side = tHit * pxAng;
      vec4 fpH = fpPl * (tHit / tPd);
      float hbP, fetchP; vec2 offP;
      float sP = lakeS(P.xz, hbP, offP, fetchP);
      float dvB = sky ? 60.0 : max(P.y - hbP, 0.0);           // water over the bed, m
      int nw = int(uWaterQ.x);
      vec4 S = slWaveSurface(P.xz, uTime, nw, st.xy, uWaterA.y, fpH, slWaveFootprintMin(fpH));
      vec2 grad = S.yz;
      vec3 lap = slShoreLap(sP, uTime, ph, uWaterD.z);
      grad += lap.y * offP;
      // rise rings, most visible on glassy water
      float near = 1.0 - smoothstep(30.0, 150.0, tHit);
      grad += slFishRings(P.xz, uTime, 18.0, 6.0) * 0.3 * near * mix(0.4, 1.0, st.z);
      vec3 n = normalize(vec3(-grad.x, 1.0, -grad.y));
      vec3 v = -rd;
      float nv = max(dot(n, v), 1e-3);
      // roughness: capillary micro-slope (none on a slick) plus every wave the pixel could not resolve
      float a0 = mix(0.03, 0.006, st.z) * sqrt(clamp(st.y, 0.02, 2.0));
      float alpha = clamp(sqrt(a0 * a0 + S.w), 0.006, 0.6);
      float Fr = 0.02 + (max(1.0 - alpha, 0.02) - 0.02) * pow(1.0 - nv, 5.0);

      // reflection: the sky, and the world's mirror image displaced by the wave and blurred by roughness
      vec3 r = reflect(rd, n); r.y = max(abs(r.y), 1e-3);
      vec3 skyR = skyRadiance(r, false);
      vec4 cl = cloudLayer(P, r);
      skyR = skyR * (1.0 - cl.a) + cl.rgb;
      vec3 refl = skyR;
      if (uMirrorOn > 0.5) {
        vec4 c0 = uMirVP * vec4(P.x, 0.0, P.z, 1.0);
        vec2 m0 = clamp(c0.xy / c0.w * 0.5 + 0.5, vec2(0.001), vec2(0.999));
        float md = texture(tMirrorDepth, m0).r;
        float L = md < 0.999999 ? max(length(slViewPos(m0, md, uMirProjInv)) - tHit, 0.5) : 4000.0;
        vec4 c = uMirVP * vec4(P + r * L, 1.0);
        if (c.w > 0.0) {
          vec2 muv = c.xy / c.w * 0.5 + 0.5;
          // past the mirror's sides the image only continues (the clamped column is the best guess);
          // past its top and bottom it runs out into sky
          float edge = smoothstep(-0.01, 0.02, min(muv.y, 1.0 - muv.y));
          float tanH = uProjInv[1][1];
          float k = L / (tHit + L);
          float spread = alpha * uWaterB.y * k;
          float lod = log2(max(2.0 * spread * max(nv, 0.08) / (2.0 * tanH / uMirRes.y), 1.0));
          vec4 m = lakeMirror(clamp(muv, vec2(0.001), vec2(0.999)), lod, spread * 1.2 / (2.0 * tanH));
          refl = m.rgb * edge + (1.0 - m.a * edge) * skyR;
        }
      }
      // refraction: the lakebed seen through the surface, absorbed and scattered by the water
      float sh = twShadowAt(P, vec3(0.0, 1.0, 0.0)) * twCloudShadow(P);
      vec3 rt = refract(rd, n, 0.7519);
      float path = dvB / max(-rt.y, 0.08);
      vec3 bed = sky ? vec3(0.0) : col;
      if (!sky) {
        vec4 cb = uCamVP * vec4(P + rt * path, 1.0);
        vec2 buv = cb.xy / cb.w * 0.5 + 0.5;
        if (cb.w > 0.0 && all(greaterThan(buv, vec2(0.001))) && all(lessThan(buv, vec2(0.999)))) {
          float bd = texture(tDepth, buv).r;
          if (bd < 0.999999 && slWorldPos(buv, bd, uProjInv, uCamWorld).y < P.y + 0.02) bed = texture(tScene, buv).rgb;
        }
        // caustics: the waves focus the sun on a shallow bed
        if (uWaterD.y > 0.5 && uSunDir.y > 0.0 && dvB < 8.0 && tHit < uWaterQ.z * 1.6) {
          vec3 ts = refract(-uSunDir, vec3(0.0, 1.0, 0.0), 0.7519);
          vec3 Pb = P + rt * path;
          vec2 Ps = Pb.xz - ts.xz * (dvB / max(-ts.y, 0.1));
          float cs = slWaveCaustic(Ps, uTime, int(uWaterD.y), st.xy, dvB, max(side * 2.0, dvB * 0.0094));
          float sunFrac = sh * smoothstep(0.0, 0.2, uSunDir.y) * 0.7 * exp(-dvB * 0.12) * smoothstep(0.0, 0.1, dvB);
          bed *= 1.0 + (cs - 1.0) * sunFrac * (1.0 - smoothstep(0.6, 1.0, tHit / (uWaterQ.z * 1.6)));
        }
      }
      // Beer–Lambert down to the bed (and the light's own way down to it), plus the water body's glow:
      // a clear mountain lake absorbs red within metres and scatters a little blue-green back up
      vec3 sa = vec3(0.40, 0.068, 0.045) * uWaterTint / max(uWaterB.z, 0.05);
      float ss = 0.05 / max(uWaterB.z, 0.05);
      vec3 se = sa + ss;
      vec3 T = exp(-se * (path + dvB * 1.1));
      vec3 amb = texelFetch(tAmbient, ivec2(0, 0), 0).rgb * 3.14159;
      vec3 Ew = amb + uSunColor * max(uSunDir.y, 0.0) * sh + uMoonColor * 0.25 * max(uMoonDir.y, 0.0) + uNightAmbient * 2.0;
      vec3 body = Ew * 0.075 * (ss / se);
      vec3 refr = bed * T + body * (1.0 - T);
      vec3 w = mix(refr, refl, Fr);
      // the sun and moon: GGX on the resolved waves, with glints where the unresolved ones sparkle
      vec2 gc = floor(P.xz / max(side * 1.6, 0.04));
      float gh = slHash12(gc + floor(uTime * 9.0) * 17.31);
      float glint = mix(1.0, pow(gh, 8.0) * 9.0, 0.7 * smoothstep(0.02, 0.12, alpha) * (1.0 - smoothstep(250.0, 900.0, tHit)));
      w += uSunColor * lakeSpec(n, v, uSunDir, max(alpha, 0.006)) * sh * uWaterC.x * glint;
      // the moon has no shadow map: whether a ridge hides it from this point of the lake is read from
      // the mirror itself — the reflected world covers the moon's own direction there or it does not
      float moonVis = smoothstep(-0.02, 0.05, uMoonDir.y);
      if (uMirrorOn > 0.5 && moonVis > 0.0) {
        vec4 cm = uMirVP * vec4(P + uMoonDir * 3000.0, 1.0);
        vec2 mm = cm.xy / cm.w * 0.5 + 0.5;
        if (cm.w > 0.0 && all(greaterThan(mm, vec2(0.0))) && all(lessThan(mm, vec2(1.0)))) moonVis *= 1.0 - textureLod(tMirrorLit, mm, 2.0).a;
      }
      w += uMoonColor * lakeSpec(n, v, uMoonDir, max(alpha, 0.02)) * 0.6 * uWaterC.x * glint * moonVis;
      // the cinematic moon lays a broad glitter path across the lake whenever it is up
      if (uMoonCine > 0.5) w += vec3(0.8, 0.86, 1.0) * uMoonLum * slSunGlitter(n, v, uMoonDir, max(0.16, sqrt(alpha))) * 0.05 * sh * uWaterC.x * moonVis;
      // the waterline: thin water is clear, then foam where the laps break and on the shallows' edge
      w = mix(bed, w, smoothstep(0.0, 0.035, dvB));
      // a lake's swash is mostly clear: a broken line of bubbles where the film runs out, a little
      // lace where a lap tips over, and a few streaks left on the shallows — never a solid band
      float lapK = clamp(uWaterD.z / 0.05, 0.0, 1.5);
      vec2 fq = P.xz + uWindDir * uTime * 0.12;
      float bub = slValueNoise2(fq * 6.0) * 0.55 + slValueNoise2(fq * 17.0 + 3.1) * 0.45;
      bub = mix(0.42, bub, 1.0 - smoothstep(0.03, 0.12, side));
      float edgeLine = smoothstep(0.0, 0.012, dvB) * (1.0 - smoothstep(0.012, 0.06, dvB));
      float crest = lap.z * (1.0 - smoothstep(0.02, 0.3, dvB));
      float foam = (edgeLine * 0.8 + crest * 0.4 + slShoreFoam(dvB, P.xz, uTime, 0.15) * 0.2) * lapK
                 * smoothstep(0.4, 0.75, bub) * uWaterB.w * (1.0 - smoothstep(60.0, 220.0, tHit));
      vec3 foamC = vec3(0.8) * (uSunColor * max(uSunDir.y, 0.0) * sh * 0.318 + amb + uMoonColor * 0.1);
      w = mix(w, foamC, clamp(foam, 0.0, 0.85));
      col = w;
      dist = tHit;
      sky = false;
    }
  }
  // the beach the swash just left is still wet: darker, and glossy with the sky
  if (!sky && tHit < 0.0 && lakeOn && dist < uWaterQ.z + 40.0 && uWaterD.z > 0.0) {
    vec3 wp = ro + rd * dist;
    float hb4, f4; vec2 o4;
    float s4 = lakeS(wp.xz, hb4, o4, f4);
    float film = uWaterD.z * 1.75 * smoothstep(-6.0, 0.0, s4);
    float wet = smoothstep(film + 0.02, film - 0.01, wp.y) * step(0.001, film);
    if (wet > 0.0) {
      vec3 r = reflect(rd, vec3(0.0, 1.0, 0.0));
      float Fw = 0.02 + 0.98 * pow(1.0 - max(-rd.y, 0.0), 5.0);
      col = mix(col, col * 0.62 + skyRadiance(r, false) * Fw * 0.6, wet);
    }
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
      chunks: [twUniforms, twClouds, twLighting, twField, slAtmosphere, slFog, slWater, slWaveSpectrum, slDepth, slHash, slValue],
      header: 'uniform float uStarAngle;',
      fragment: AIR_GLSL + LAKE_GLSL + MAIN_GLSL,
      uniforms: Object.assign({}, G, CU, WU, { uStarAngle: SA }),
    })
  }
  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget): void {
    this.pass.render(renderer, target)
  }
  dispose(): void {
    this.pass.dispose()
  }
}
