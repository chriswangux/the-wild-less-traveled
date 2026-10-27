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
uniform float uAP, uFog, uStars, uMoonScale, uCloudOct, uSunDisc;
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
    if (night > 0.0 && rd.y > -0.01) {
      vec3 sd = rd;
      // stars turn about the pole with the day
      float a = -6.2831853 * uStarAngle;
      vec3 pole = normalize(vec3(0.0, 0.72, -0.69));
      sd = sd * cos(a) + cross(pole, sd) * sin(a) + pole * dot(pole, sd) * (1.0 - cos(a));
      float hz = smoothstep(-0.01, 0.12, rd.y);
      col += (starField(sd) * 0.012 + milkyWay(sd) * 0.0016) * night * uStars * hz;
      col += moonDisc(rd) * 0.06;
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
  vec3 c = (sun * 0.3 + amb + moon + uNightAmbient * 3.0) * mix(1.0, 0.72, d);
  // far clouds melt into the horizon haze
  float fade = smoothstep(42000.0, 9000.0, t);
  float a = clamp(d * 1.35, 0.0, 1.0) * fade;
  return vec4(c * a, a);
}

void airAndFog(inout vec3 col, vec3 ro, vec3 rd, float dist) {
  vec3 trans, insc;
  slAerialPerspective(tSkyView, rd, uSunDir, uViewH, CAM_ALT + ro.y, dist, uMie, uAP, trans, insc);
  col = col * trans + insc * uSkyTint;
  // at night the LUT is black: let distance sink into the night sky instead
  float tg = dot(trans, vec3(0.333));
  col = mix(col, (uNightAmbient * 2.6 + uMoonColor * 0.06 * vec3(0.55, 0.68, 1.0)), (1.0 - tg) * smoothstep(0.05, -0.12, uSunDir.y));
  // valley haze: thick near the lake, thinning with height
  float f = slHeightFog(ro, rd, dist, 0.0011 * uFog, 0.012, 0.0);
  float cosT = dot(rd, uSunDir);
  vec3 amb = texelFetch(tAmbient, ivec2(0, 0), 0).rgb * 3.14159;
  vec3 fogC = amb * 0.9 + uSunColor * slHazePhase(cosT, 0.62) * 0.07 * max(uSunDir.y + 0.05, 0.0)
            + uMoonColor * 0.08 + uNightAmbient * 3.0;
  col = mix(col, fogC * uFogTint, f);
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
  if (tw > 0.0 && tw < dist) {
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
