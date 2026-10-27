// @vendored _OS/lib/shader-library/water/spectrum.ts v1.2.0 sha:80eef5d7c9fd — edit the source, then npm run sync:shaders
/**
 * sl: water/spectrum — a fetch-limited wind-wave field for lakes: a CPU spectrum builder
 * (JONSWAP + capillary dispersion + directional spreading, slope variance calibrated to
 * Cox–Munk) and the GLSL that sums it with per-wave, per-pixel anti-aliasing.
 *
 * Provenance: new. JONSWAP: Hasselmann et al. 1973 (fetch-limited peak ω_p = 22 (g²/UF)^⅓,
 *   α = 0.076 (U²/Fg)^0.22, γ = 3.3). Dispersion ω² = gk + (σ/ρ)k³ (capillary term, Tessendorf
 *   2001 §3). Spreading after Mitsuyasu (narrow at the peak, wide in the tail). Mean square slope
 *   target 0.003 + 0.00512 U (Cox & Munk 1954, clean surface). Second-order Stokes crests.
 *   The anti-aliasing is LEAN-style (Olano & Baker 2010) done analytically: each wave knows its
 *   own wavelength, so a wave finer than the pixel's footprint *along its own direction* is faded
 *   out of the normal and its slope variance is returned for the caller to fold into roughness.
 *   Because the footprint is the anisotropic ellipse of a pixel on the plane, waves crossing a
 *   grazing view (the ones that alias into horizontal stripes) are filtered first.
 *   Caustics: the intensity of sunlight refracted by the surface at depth d is the inverse
 *   Jacobian of the refraction map, ≈ 1 / (1 + d (1 − 1/n) ∇²η).
 *
 * Inputs (GLSL): world xz (m), absolute time t (s), two amplitude multipliers (long waves,
 *   short waves; mixed by each wave's wind response), crest sharpness, the pixel footprint.
 * Uniforms (declared here): uSlWaveA[32] = (dir.x, dir.z, k, amplitude m), uSlWaveB[32] =
 *   (ω, phase, wind response 0 long … 1 short, steepness ak), uSlWaveC[32] = the slope variance
 *   of each wave's tail. Fill all three from lakeSpectrum(); waves must stay sorted long → short.
 * Cost: slWaveSurface ≈ n sin/cos pairs (n ≤ 32); slWaveHeight the same without the slope;
 *   slWindPatches 3 value-noise taps; slShoreLap 2 sin.
 */
import { chunk } from '../core'
import { slValue } from '../noise/value'

export const SL_WAVE_MAX = 32

export interface LakeSpectrumOptions {
  /** wind speed at 10 m, m/s */
  windSpeed: number
  /** fetch, m — the open water the wind has blown over */
  fetch: number
  /** wind direction (x, z), any length */
  windDir: [number, number]
  /** number of waves (≤ 32) */
  count?: number
  /** shortest wavelength, m (capillaries) */
  minWavelength?: number
  /** longest wavelength as a multiple of the peak */
  maxWavelengthScale?: number
  seed?: number
  /** scales the Cox–Munk mean-square-slope target (ocean = 1; a lake with surface films ≈ 0.6–0.8) */
  mssScale?: number
  /** steepness (ak) of the residual long waves — the decaying sea from earlier or distant wind
   *  that every real lake carries under the local ripples. 0 none, ≈0.01 a calm evening */
  swell?: number
  /** their wavelength range, m (default 1.2–5) */
  swellWavelength?: [number, number]
}

export interface LakeSpectrum {
  /** count × (dir.x, dir.z, k, amplitude) */
  a: Float32Array
  /** count × (ω, phase, wind response, steepness) */
  b: Float32Array
  /** count × slope variance of this wave and every shorter one, split by response:
   *  (Σ ½A²k²(1−r)², Σ A²k²r(1−r), Σ ½A²k²r², 0) — so a pixel can drop the unresolved tail in one step */
  c: Float32Array
  count: number
  peakWavelength: number
  /** significant wave height, m (4σ_η) */
  hs: number
  /** mean square slope of the field */
  mss: number
  /** Σ amplitude of the longest `marchCount` waves (a bound for ray marching) */
  amplitudeSum: number
}

const G = 9.81
const TENSION = 7.4e-5

function mulberry(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** a fetch-limited JONSWAP field as a sum of discrete waves, longest first */
export function lakeSpectrum(o: LakeSpectrumOptions, marchCount = 12): LakeSpectrum {
  const total = Math.min(SL_WAVE_MAX, Math.max(4, o.count ?? 32))
  const nSwell = (o.swell ?? 0) > 0 ? Math.min(4, total - 4) : 0
  const n = total - nSwell
  const U = Math.max(0.3, o.windSpeed)
  const F = Math.max(10, o.fetch)
  const rnd = mulberry(o.seed ?? 7)
  const gauss = (): number => Math.sqrt(-2 * Math.log(Math.max(rnd(), 1e-6))) * Math.cos(6.2831853 * rnd())
  const wp = 22 * Math.cbrt((G * G) / (U * F))
  const alpha = 0.076 * Math.pow((U * U) / (F * G), 0.22)
  const kp = (wp * wp) / G
  const kmin = kp / (o.maxWavelengthScale ?? 2.4)
  const kmax = (2 * Math.PI) / (o.minWavelength ?? 0.025)
  const span = Math.log(kmax / kmin)
  const wang = Math.atan2(o.windDir[1], o.windDir[0])
  const waves: { dx: number; dz: number; k: number; a: number; w: number; ph: number; resp: number }[] = []
  for (let i = 0; i < n; i++) {
    // log-spaced with a jitter, so no two wavelengths are commensurate
    const u = (i + 0.5 + (rnd() - 0.5) * 0.8) / n
    const k = kmin * Math.exp(span * u)
    const dk = (k * span) / n
    const w = Math.sqrt(G * k + TENSION * k * k * k)
    const dwdk = (G + 3 * TENSION * k * k) / (2 * w)
    const r = w / wp
    const sig = w <= wp ? 0.07 : 0.09
    const peak = Math.pow(3.3, Math.exp(-((w - wp) ** 2) / (2 * sig * sig * wp * wp)))
    const S = ((alpha * G * G) / Math.pow(w, 5)) * Math.exp(-1.25 / Math.pow(r, 4)) * peak
    const a = Math.sqrt(2 * S * dwdk * dk)
    // spreading: narrow at the peak, wide for the short waves; a few short ones cross the wind
    const s = r < 1 ? 6.97 * Math.pow(r, 4.06) : 9.77 * Math.pow(r, -2.5)
    // (floored wider than open-ocean fits: a short-fetch lake's peak is short-crested, never corduroy)
    const sd = Math.min(1.25, Math.max(0.38, Math.sqrt(2 / (s + 1))))
    let th = wang + Math.max(-2.6, Math.min(2.6, gauss() * sd))
    if (r > 3 && i % 5 === 0) th = wang + (rnd() < 0.5 ? -1 : 1) * (1.1 + rnd() * 0.6)
    const resp = Math.min(1, Math.max(0, Math.log(k / kp) / Math.log(10)))
    waves.push({ dx: Math.cos(th), dz: Math.sin(th), k, a, w, ph: rnd() * 6.2831853, resp })
  }
  // the gravity-wave spectrum alone under-counts slope; lift the tail to the Cox–Munk mean square slope
  const target = (0.003 + 0.00512 * U) * (o.mssScale ?? 1)
  let core = 0
  let tail = 0
  for (const v of waves) (v.k > 2 * kp ? (tail += 0.5 * (v.a * v.k) ** 2) : (core += 0.5 * (v.a * v.k) ** 2))
  const lift = tail > 0 ? Math.min(6, Math.max(0.5, Math.sqrt(Math.max(target - core, 0) / tail))) : 1
  for (const v of waves) if (v.k > 2 * kp) v.a *= lift
  // keep every crest below breaking
  for (const v of waves) v.a = Math.min(v.a, 0.16 / v.k)
  // the residual long waves: low and gentle, close to the wind's line, incommensurate lengths.
  // They are what a far shore's reflection wobbles on when the local wind has dropped
  if (nSwell > 0) {
    const [l0, l1] = o.swellWavelength ?? [1.2, 5]
    for (let i = 0; i < nSwell; i++) {
      const lam = l1 * Math.pow(l0 / l1, (i + 0.3 + rnd() * 0.4) / nSwell)
      const k = (2 * Math.PI) / lam
      const th = wang + (rnd() - 0.5) * 1.7
      const a = (o.swell! / k) * Math.sqrt(2 / nSwell)
      waves.push({ dx: Math.cos(th), dz: Math.sin(th), k, a, w: Math.sqrt(G * k), ph: rnd() * 6.2831853, resp: 0 })
    }
  }
  waves.sort((p, q) => p.k - q.k)
  const A = new Float32Array(SL_WAVE_MAX * 4)
  const B = new Float32Array(SL_WAVE_MAX * 4)
  const C = new Float32Array(SL_WAVE_MAX * 4)
  let m2 = 0
  let mss = 0
  let sum = 0
  waves.forEach((v, i) => {
    A.set([v.dx, v.dz, v.k, v.a], i * 4)
    B.set([v.w, v.ph, v.resp, v.a * v.k], i * 4)
    m2 += 0.5 * v.a * v.a
    mss += 0.5 * (v.a * v.k) ** 2
    if (i < marchCount) sum += v.a
  })
  let cl = 0, cm = 0, cs = 0
  for (let i = waves.length - 1; i >= 0; i--) {
    const v = waves[i], s2 = (v.a * v.k) ** 2
    cl += 0.5 * s2 * (1 - v.resp) ** 2
    cm += s2 * v.resp * (1 - v.resp)
    cs += 0.5 * s2 * v.resp * v.resp
    C.set([cl, cm, cs, 0], i * 4)
  }
  return { a: A, b: B, c: C, count: n, peakWavelength: (2 * Math.PI) / kp, hs: 4 * Math.sqrt(m2), mss, amplitudeSum: sum }
}

export const slWaveSpectrum = chunk('water/spectrum', /* glsl */ `
uniform vec4 uSlWaveA[32];
uniform vec4 uSlWaveB[32];
uniform vec4 uSlWaveC[32];
/** the pixel's footprint on the water: fp = (d xz / d screen-x, d xz / d screen-y) in metres —
 *  dFdx/dFdy of the view ray's hit on the plane — and fpMin its narrowest width (the smaller
 *  singular value), below which no wave in any direction survives */
float slWaveFootprintMin(vec4 fp) {
  float a = dot(fp.xy, fp.xy), b = dot(fp.xy, fp.zw), c = dot(fp.zw, fp.zw);
  float tr = 0.5 * (a + c), q = sqrt(max(tr * tr - (a * c - b * b), 0.0));
  return sqrt(max(tr - q, 0.0));
}
/** how much of a wave survives a pixel: its wavelength against the footprint along its own
 *  direction d (unit). 1 resolved, 0 gone — exact for any view, including a screen's edges, where
 *  the footprint's axes are not along and across the view */
float slWaveAA(vec2 d, float k, vec4 fp) {
  float a = dot(d, fp.xy), b = dot(d, fp.zw);
  return smoothstep(2.0, 4.5, 6.2831853 / (k * max(sqrt(a * a + b * b), 1e-5)));
}
/** surface height of the first n waves (for marching). amp = (long, short) multipliers */
float slWaveHeight(vec2 xz, float t, int n, vec2 amp, float chop, vec4 fp, float fpMin) {
  float h = 0.0;
  for (int i = 0; i < 32; i++) {
    if (i >= n) break;
    vec4 A = uSlWaveA[i], B = uSlWaveB[i];
    if (A.z * fpMin > 3.14159) break;
    float a = A.w * mix(amp.x, amp.y, B.z) * slWaveAA(A.xy, A.z, fp);
    float c = cos(A.z * dot(A.xy, xz) - B.x * t + B.y);
    h += a * (c + chop * 0.5 * A.z * a * (2.0 * c * c - 1.0));
  }
  return h;
}
/** height, gradient and the slope variance the pixel could not resolve: vec4(h, dh/dx, dh/dz, var) */
vec4 slWaveSurface(vec2 xz, float t, int n, vec2 amp, float chop, vec4 fp, float fpMin) {
  float h = 0.0, v = 0.0;
  vec2 g = vec2(0.0);
  for (int i = 0; i < 32; i++) {
    if (i >= n) break;
    vec4 A = uSlWaveA[i], B = uSlWaveB[i];
    // waves are sorted long → short: from here on nothing resolves in any direction, so the whole
    // tail is slope variance (precomputed per response, see lakeSpectrum)
    if (A.z * fpMin > 3.14159) {
      vec4 C = uSlWaveC[i];
      v += amp.x * amp.x * C.x + amp.x * amp.y * C.y + amp.y * amp.y * C.z;
      break;
    }
    float a0 = A.w * mix(amp.x, amp.y, B.z);
    float w = slWaveAA(A.xy, A.z, fp);
    float a = a0 * w;
    float th = A.z * dot(A.xy, xz) - B.x * t + B.y;
    float s = sin(th), c = cos(th);
    h += a * (c + chop * 0.5 * A.z * a * (2.0 * c * c - 1.0));
    g += (-a * s - chop * A.z * a * a * 2.0 * s * c) * A.z * A.xy;
    float sl = a0 * A.z;
    v += (1.0 - w * w) * 0.5 * sl * sl;
  }
  return vec4(h, g, v);
}
/** sunlight focused by the surface onto a bed 'depth' metres down: 1 = unfocused */
float slWaveCaustic(vec2 xz, float t, int n, vec2 amp, float depth, float blurM) {
  float lap = 0.0;
  for (int i = 0; i < 32; i++) {
    if (i >= n) break;
    vec4 A = uSlWaveA[i], B = uSlWaveB[i];
    // the sun's disc and the footprint smear focus finer than blurM
    float keep = exp(-pow(A.z * blurM * 0.25, 2.0));
    float a = A.w * mix(amp.x, amp.y, B.z) * keep;
    lap -= a * A.z * A.z * cos(A.z * dot(A.xy, xz) - B.x * t + B.y);
  }
  float j = 1.0 + depth * 0.248 * lap;
  return clamp(1.0 / max(abs(j), 0.25), 0.0, 4.0);
}
/** wind on a lake is patchy: gusts (cat's paws) running downwind and glassy slicks lying along it.
 *  Returns (gust 0..1, slick 0..1). scale ≈ patch size in metres, U = wind speed m/s */
vec2 slWindPatches(vec2 xz, float t, vec2 windDir, float U, float scale) {
  vec2 wd = normalize(windDir), wp = vec2(-wd.y, wd.x);
  float u = dot(xz, wd), v = dot(xz, wp);
  vec2 q = vec2(u - t * U * 0.9, v) / (scale * vec2(1.4, 1.0));
  float g = slValueNoise2(q) * 0.65 + slValueNoise2(q * 2.3 + 7.1 + t * 0.03) * 0.35;
  vec2 s2 = vec2((u - t * U * 0.06) / (scale * 3.5), v / (scale * 0.32));
  float sl = slValueNoise2(s2 + 3.7);
  return vec2(smoothstep(0.32, 0.78, g), smoothstep(0.58, 0.74, sl));
}
/** waves reaching a shore: s = metres offshore (negative on land), ph = a phase that varies along
 *  the shore, amp = lap height (m). Returns (height, d height / d s, foam at the breaking crest) */
vec3 slShoreLap(float s, float t, float ph, float amp) {
  float env = exp(-max(s, 0.0) * 0.22) * smoothstep(-6.0, 0.0, s);
  // short lapping waves running in (period ~1.2 s) on a slow set-up that floods and drains the beach
  float k = 2.6, w = 5.05;
  float th = k * s + w * t + ph;
  float lap = sin(th) * smoothstep(-0.5, 1.5, s);
  float setup = 0.5 + 0.5 * sin(t * 1.14 + ph * 0.37);
  float h = amp * env * (lap * 0.45 + setup * 1.2);
  float dh = amp * env * (cos(th) * k * 0.45 * smoothstep(-0.5, 1.5, s) - 0.22 * (lap * 0.45 + setup * 1.2) * step(0.0, s));
  float foam = smoothstep(0.55, 0.95, sin(th)) * (1.0 - smoothstep(0.5, 3.5, s)) * smoothstep(-0.3, 0.3, s);
  return vec3(h, dh, foam);
}
`, [slValue])
