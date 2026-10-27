// @vendored _OS/lib/shader-library/lighting/atmosphere.ts v1.0.0 sha:8d783a218884 — edit the source, then npm run sync:shaders
/**
 * sl: lighting/atmosphere — a physically based sky: Hillaire's LUT pipeline (transmittance,
 * multiple scattering, sky-view) plus an analytic aerial perspective. One source of truth for
 * the sun, the sky and the haze between the camera and every surface.
 *
 * Provenance: new implementation of Sébastien Hillaire, "A Scalable and Production Ready Sky
 *   and Atmosphere Rendering Technique" (EGSR 2020). Coefficients are the paper's Earth
 *   (Bruneton 2017 values). The LUT parameterisations follow the paper's public reference; the
 *   sky-view horizon mapping here is centred on the true (dipped) horizon.
 * Units: distances in megametres (Mm) inside these functions; positions are planet-centred,
 *   +Y up, the observer at (0, SL_GROUND_R + altitude, 0). Radiance is per unit sun
 *   illuminance (multiply by your sun's HDR intensity).
 * Inputs: `mie` scales the aerosol (haze) density, 1 = clear day, 4 = hazy. Uniforms: none —
 *   samplers are passed as arguments so one program can bind several LUTs.
 * Cost (fragment, per texel):
 *   transmittance LUT 256×64, 40 steps — render once per `mie` change;
 *   multi-scatter LUT 32×32, 64 dirs × 20 steps — once per `mie` change;
 *   sky-view LUT 192×108, 32 steps — once per frame the light moves (≈0.05 ms on M-series);
 *   sampling: slSampleSkyView ≈ 2 acos + 1 atan + 1 texture.
 */
import { chunk } from '../core'

export const slAtmosphere = chunk('lighting/atmosphere', /* glsl */ `
const float SL_PI = 3.14159265359;
const float SL_GROUND_R = 6.360;
const float SL_ATMO_R = 6.460;
const vec3 SL_RAYLEIGH_S = vec3(5.802, 13.558, 33.1);
const float SL_MIE_S = 3.996;
const float SL_MIE_A = 4.40;
const vec3 SL_OZONE_A = vec3(0.650, 1.881, 0.085);
const vec3 SL_GROUND_ALBEDO = vec3(0.3);

float slSafeAcos(float x) { return acos(clamp(x, -1.0, 1.0)); }

/** nearest positive hit of a ray with a planet-centred sphere, or -1 */
float slRaySphere(vec3 ro, vec3 rd, float r) {
  float b = dot(ro, rd);
  float c = dot(ro, ro) - r * r;
  if (c > 0.0 && b > 0.0) return -1.0;
  float disc = b * b - c;
  if (disc < 0.0) return -1.0;
  if (disc > b * b) return -b + sqrt(disc);
  return -b - sqrt(disc);
}

void slAtmoMedium(vec3 pos, float mie, out vec3 rayleighS, out float mieS, out vec3 extinction) {
  float alt = (length(pos) - SL_GROUND_R) * 1000.0;
  float rd = exp(-alt / 8.0);
  float md = exp(-alt / 1.2) * mie;
  rayleighS = SL_RAYLEIGH_S * rd;
  mieS = SL_MIE_S * md;
  vec3 ozone = SL_OZONE_A * max(0.0, 1.0 - abs(alt - 25.0) / 15.0);
  extinction = rayleighS + vec3(mieS + SL_MIE_A * md) + ozone;
}

float slRayleighPhase(float cosT) { return 3.0 * (1.0 + cosT * cosT) / (16.0 * SL_PI); }
/** Cornette-Shanks: Henyey-Greenstein with a better back lobe, g ≈ 0.8 for aerosols */
float slMiePhase(float cosT, float g) {
  float g2 = g * g;
  float k = 3.0 / (8.0 * SL_PI) * (1.0 - g2) / (2.0 + g2);
  return k * (1.0 + cosT * cosT) / pow(max(1.0 + g2 - 2.0 * g * cosT, 1e-4), 1.5);
}

/** optical transmittance from pos to the top of the atmosphere along dir (0 if the ground blocks) */
vec3 slTransmittanceTo(vec3 pos, vec3 dir, float mie) {
  if (slRaySphere(pos, dir, SL_GROUND_R) > 0.0) return vec3(0.0);
  float tMax = slRaySphere(pos, dir, SL_ATMO_R);
  vec3 od = vec3(0.0);
  float t = 0.0;
  for (int i = 0; i < 40; i++) {
    float nt = (float(i) + 0.3) / 40.0 * tMax;
    float dt = nt - t; t = nt;
    vec3 rs; float ms; vec3 ext;
    slAtmoMedium(pos + t * dir, mie, rs, ms, ext);
    od += ext * dt;
  }
  return exp(-od);
}

/** uv → transmittance LUT texel (x: sun cos-zenith, y: height) */
vec3 slTransmittanceLutPixel(vec2 uv, float mie) {
  float cz = 2.0 * uv.x - 1.0;
  float h = mix(SL_GROUND_R, SL_ATMO_R, uv.y);
  vec3 dir = normalize(vec3(0.0, cz, -sqrt(max(0.0, 1.0 - cz * cz))));
  return slTransmittanceTo(vec3(0.0, h, 0.0), dir, mie);
}

vec2 slLutUv(vec3 pos, vec3 dir) {
  float h = length(pos);
  float cz = dot(pos / h, dir);
  return vec2(clamp(0.5 + 0.5 * cz, 0.0, 1.0), clamp((h - SL_GROUND_R) / (SL_ATMO_R - SL_GROUND_R), 0.0, 1.0));
}
vec3 slSampleTransmittance(sampler2D lut, vec3 pos, vec3 dir) { return texture(lut, slLutUv(pos, dir)).rgb; }
vec3 slSampleMultiScatter(sampler2D lut, vec3 pos, vec3 dir) { return texture(lut, slLutUv(pos, dir)).rgb; }

/** Hillaire §5.5: second-order luminance and transfer, isotropic phase, 8×8 directions */
vec3 slMultiScatterLutPixel(vec2 uv, sampler2D transLut, float mie) {
  float cz = 2.0 * uv.x - 1.0;
  float h = mix(SL_GROUND_R, SL_ATMO_R, uv.y);
  vec3 pos = vec3(0.0, h, 0.0);
  vec3 sunDir = normalize(vec3(0.0, cz, -sqrt(max(0.0, 1.0 - cz * cz))));
  vec3 lumTotal = vec3(0.0), fms = vec3(0.0);
  const float ISO = 1.0 / (4.0 * SL_PI);
  for (int i = 0; i < 8; i++) {
    for (int j = 0; j < 8; j++) {
      float theta = SL_PI * (float(i) + 0.5) / 8.0;
      float phi = slSafeAcos(1.0 - 2.0 * (float(j) + 0.5) / 8.0);
      vec3 rd = vec3(sin(phi) * cos(theta * 2.0), cos(phi), sin(phi) * sin(theta * 2.0));
      float ta = slRaySphere(pos, rd, SL_ATMO_R);
      float tg = slRaySphere(pos, rd, SL_GROUND_R);
      float tMax = tg > 0.0 ? tg : ta;
      vec3 lum = vec3(0.0), lumF = vec3(0.0), tr = vec3(1.0);
      float t = 0.0;
      for (int k = 0; k < 20; k++) {
        float nt = (float(k) + 0.3) / 20.0 * tMax;
        float dt = nt - t; t = nt;
        vec3 p = pos + t * rd;
        vec3 rs; float ms; vec3 ext;
        slAtmoMedium(p, mie, rs, ms, ext);
        vec3 st = exp(-dt * ext);
        vec3 scat = rs + ms;
        vec3 sF = (scat - scat * st) / ext;
        lumF += tr * sF;
        vec3 inS = scat * ISO * slSampleTransmittance(transLut, p, sunDir);
        lum += tr * (inS - inS * st) / ext;
        tr *= st;
      }
      if (tg > 0.0) {
        vec3 hp = normalize(pos + tg * rd) * SL_GROUND_R;
        lum += tr * SL_GROUND_ALBEDO * max(dot(normalize(hp), sunDir), 0.0) / SL_PI * slSampleTransmittance(transLut, hp, sunDir);
      }
      fms += lumF / 64.0;
      lumTotal += lum / 64.0;
    }
  }
  return lumTotal / (1.0 - fms);
}

/** single + multiple scattered luminance along a ray, per unit sun illuminance */
vec3 slSkyRaymarch(vec3 pos, vec3 rd, vec3 sunDir, float tMax, int steps, sampler2D transLut, sampler2D msLut, float mie, out vec3 transmittance) {
  float cosT = dot(rd, sunDir);
  float mp = slMiePhase(cosT, 0.8), rp = slRayleighPhase(cosT);
  vec3 lum = vec3(0.0), tr = vec3(1.0);
  float t = 0.0;
  for (int i = 0; i < 64; i++) {
    if (i >= steps) break;
    float nt = (float(i) + 0.3) / float(steps) * tMax;
    float dt = nt - t; t = nt;
    vec3 p = pos + t * rd;
    vec3 rs; float ms; vec3 ext;
    slAtmoMedium(p, mie, rs, ms, ext);
    vec3 st = exp(-dt * ext);
    vec3 sunT = slSampleTransmittance(transLut, p, sunDir);
    vec3 psi = slSampleMultiScatter(msLut, p, sunDir);
    vec3 inS = rs * (rp * sunT + psi) + ms * (mp * sunT + psi);
    lum += tr * (inS - inS * st) / ext;
    tr *= st;
  }
  transmittance = tr;
  return lum;
}

/** angular size below horizontal of the geometric horizon at height h */
float slHorizonDip(float h) { return slSafeAcos(SL_GROUND_R / h); }

/** uv → sky-view LUT texel. Azimuth is relative to the light; the latitude is squeezed toward
 *  the horizon (where the colour changes fastest) and centred on the dipped horizon. */
vec3 slSkyViewLutPixel(vec2 uv, vec3 sunDir, float viewH, sampler2D transLut, sampler2D msLut, float mie) {
  float az = (uv.x - 0.5) * 2.0 * SL_PI;
  float v = uv.y < 0.5 ? -(1.0 - 2.0 * uv.y) * (1.0 - 2.0 * uv.y) : (2.0 * uv.y - 1.0) * (2.0 * uv.y - 1.0);
  float el = v * 0.5 * SL_PI - slHorizonDip(viewH);
  float ce = cos(el);
  vec3 rd = vec3(ce * sin(az), sin(el), -ce * cos(az));
  float sunEl = 0.5 * SL_PI - slSafeAcos(sunDir.y);
  vec3 sunL = vec3(0.0, sin(sunEl), -cos(sunEl));
  vec3 pos = vec3(0.0, viewH, 0.0);
  float ta = slRaySphere(pos, rd, SL_ATMO_R);
  float tg = slRaySphere(pos, rd, SL_GROUND_R);
  float tMax = tg > 0.0 ? tg : ta;
  vec3 tr;
  return slSkyRaymarch(pos, rd, sunL, tMax, 32, transLut, msLut, mie, tr);
}

/** world view direction → sky luminance (per unit sun illuminance) */
vec3 slSampleSkyView(sampler2D lut, vec3 rd, vec3 sunDir, float viewH) {
  float el = 0.5 * SL_PI - slSafeAcos(rd.y) + slHorizonDip(viewH);
  float az = 0.0;
  vec2 hz = rd.xz;
  vec2 sz = sunDir.xz;
  if (dot(hz, hz) > 1e-8 && dot(sz, sz) > 1e-10) {
    hz = normalize(hz); sz = normalize(sz);
    // right = cross(sun, up) projected → (−sz.y, sz.x) in xz; forward = sun's horizontal heading
    az = atan(dot(hz, vec2(-sz.y, sz.x)), dot(hz, sz));
  }
  float v = 0.5 + 0.5 * sign(el) * sqrt(min(abs(el) * 2.0 / SL_PI, 1.0));
  return texture(lut, vec2(az / (2.0 * SL_PI) + 0.5, v)).rgb;
}

/** analytic aerial perspective: transmittance and in-scattered luminance for a surface d metres
 *  away along rd, using the ground-level medium and the sky-view LUT's horizon-ward colour.
 *  scale exaggerates the air (1 = physical; landscapes read best at 3–8). */
void slAerialPerspective(sampler2D skyLut, vec3 rd, vec3 sunDir, float viewH, float camAltM, float d, float mie, float scale, out vec3 trans, out vec3 inscatter) {
  vec3 rs; float ms; vec3 ext;
  slAtmoMedium(vec3(0.0, SL_GROUND_R + camAltM * 1e-6, 0.0), mie, rs, ms, ext);
  // the path climbs or falls: integrate the Rayleigh/Mie scale heights along it (closed form)
  float dy = rd.y * d;
  float hR = dy / 8000.0, hM = dy / 1200.0;
  float fR = abs(hR) > 1e-4 ? (1.0 - exp(-hR)) / hR : 1.0;
  float fM = abs(hM) > 1e-4 ? (1.0 - exp(-hM)) / hM : 1.0;
  vec3 od = (rs * fR + vec3(ms + SL_MIE_A * mie * exp(-camAltM / 1200.0)) * fM) * d * 1e-6 * scale;
  trans = exp(-od);
  vec3 hd = normalize(vec3(rd.x, max(rd.y, 0.02), rd.z));
  inscatter = slSampleSkyView(skyLut, hd, sunDir, viewH) * (1.0 - trans);
}
`)
