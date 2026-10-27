/**
 * The campfire: a teepee of charred logs on a domed bed of coals (opaque, in the world scene, lit
 * like everything else), and the fire itself — a raymarched flame volume, rising sparks, a thin
 * wisp of smoke and the lit air around it — drawn in a separate FX scene after the composite
 * (Engine), so nothing the sky or the lake writes can erase it. The FX test the world's depth by
 * hand (soft against the ground, logs and stones), and the frame keeps them in their own target
 * (tFx) so a look that redraws the world (Two Forks) can draw the fire in its own grammar.
 *
 * The fire always burns. Its light is a constant physical source (G.uFireI) that the exposure
 * reveals: a warm touch on the stones at noon, a lively glow at sunset, the whole camp at night.
 * Its emission is partly exposure-compensated (uFxK) so the flames read at every hour. All motion
 * is evaluated from absolute time.
 */
import * as THREE from 'three'
import { compose } from '../vendor/shader-library/core'
import { slValue } from '../vendor/shader-library/noise/value'
import { slHash } from '../vendor/shader-library/noise/hash'
import { slWorley } from '../vendor/shader-library/noise/worley'
import { slDither } from '../vendor/shader-library/noise/dither'
import { rng, smooth } from './rng'
import { G, twUniforms, twLighting, twClouds, TW_VERT, twClip } from '../render/globals'

const lib = compose(twUniforms, twLighting, twClouds, slValue, slHash, slWorley, slDither)

/** the fire's own uniforms, shared by every campfire material */
const FX_HEAD = /* glsl */ `
uniform vec3 uFirePos3; uniform float uFireOn, uFxK, uFxExp, uDark;
uniform sampler2D tFxDepth; uniform vec2 uFxRes; uniform float uFxNear, uFxFar, uFxPx, uFxSteps;
// blackbody-ish: deep red embers → orange → yellow → a pale core
vec3 fxBody(float T) {
  vec3 c = mix(vec3(0.42, 0.03, 0.004), vec3(1.0, 0.24, 0.025), smoothstep(0.0, 0.35, T));
  c = mix(c, vec3(1.0, 0.56, 0.14), smoothstep(0.3, 0.62, T));
  return mix(c, vec3(1.0, 0.86, 0.58), smoothstep(0.62, 1.0, T));
}
`
/** helpers only the FX scene needs: the scene's distance at this pixel, the graphic looks' flame */
const FX_FRAG_HEAD = /* glsl */ `
float fxSceneZ() {
  float d = texture(tFxDepth, gl_FragCoord.xy / uFxRes).r;
  if (d >= 0.999999) return 1e6;
  return uFxNear * uFxFar / (uFxFar - d * (uFxFar - uFxNear));
}
vec3 fxFwd() { return -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]); }
// graphic looks (flat, toon) cut the flame into a few flat warm shapes with soft edges
vec3 fxStyle(vec3 hdr) {
  float k = smoothstep(0.45, 0.75, uFlatten) * step(0.5, uToon + uFlatten);
  if (k <= 0.0) return hdr;
  float L = dot(hdr, vec3(0.2126, 0.7152, 0.0722)) * uFxExp;
  float w = max(fwidth(L), 0.02);
  vec3 c = vec3(0.0);
  c = mix(c, vec3(0.85, 0.22, 0.05) * 0.9, smoothstep(0.18 - w, 0.18 + w, L));
  c = mix(c, vec3(1.0, 0.52, 0.12) * 2.0, smoothstep(0.9 - w, 0.9 + w, L));
  c = mix(c, vec3(1.0, 0.86, 0.55) * 3.6, smoothstep(2.6 - w, 2.6 + w, L));
  return mix(hdr, c / max(uFxExp, 1e-3), k);
}
`

// ─── the flame: a buoyant, tongued volume marched inside a bounding cylinder ───
const FLAME_R = 0.62
const FLAME_H = 1.9
const FLAME_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec3 wp = uFirePos3 + position;
  vWorld = wp;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`
const FLAME_FRAG = /* glsl */ `
varying vec3 vWorld;
const float R = ${FLAME_R.toFixed(3)}, H = ${FLAME_H.toFixed(3)};
// density and temperature at p (fire-local, metres above the coals)
float flame(vec3 p, out float temp) {
  float t = uTime;
  float hN = 1.75 + 0.16 * sin(t * 2.3) + 0.1 * sin(t * 5.1 + 1.0); // the flame breathes
  float h = p.y / hN;
  // the whole flame leans with the wind and wanders, more toward the tips
  vec2 sway = (vec2(slValueNoise2(vec2(t * 1.3, 3.0)), slValueNoise2(vec2(t * 1.1, 7.0))) - 0.5) * 0.3 * h * h
            + uWindDir * uWind * 0.22 * h * h;
  vec3 q = p; q.xz -= sway;
  // buoyant advection: the noise streams upward and stretches as it rises
  float rise = t * 2.6;
  vec3 nq = vec3(q.x * 3.0, q.y * 1.7 - rise, q.z * 3.0);
  float n = slValueNoise3(nq) * 0.55
          + slValueNoise3(nq * 2.03 + vec3(11.0, -t * 1.9, 5.0)) * 0.3
          + slValueNoise3(nq * 4.1 + vec3(23.0, -t * 3.1, 17.0)) * 0.15;
  float r = length(q.xz);
  float ang = atan(q.z, q.x);
  // tongues: lobes that part from the body as they climb and twist slowly
  float tongues = 0.5 + 0.5 * cos(ang * 3.0 + n * 6.0 + t * 0.6 + q.y * 2.2);
  float R0 = 0.4 * pow(max(1.0 - h, 0.0), 0.7) * mix(1.0, 0.35 + 0.75 * tongues, smoothstep(0.08, 0.55, h));
  float edge = (R0 - r) / 0.11 + (n - 0.5) * (1.3 + 2.8 * h);
  float den = clamp(edge, 0.0, 1.0) * smoothstep(0.02, 0.1, p.y);
  // torn tips: the licks break off into detached wisps near the top
  den *= smoothstep(0.0, 0.3, n + 0.55 - h * 0.9);
  temp = den * (1.0 - 0.5 * h) * (0.72 + 0.28 * smoothstep(0.24, 0.0, r)) * (0.85 + 0.3 * n);
  return den;
}
void main() {
  if (uFireOn <= 0.0) discard;
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vWorld - ro);
  vec3 o = ro - uFirePos3;
  // entry into the cylinder; its back face (this fragment) is the exit
  float tExit = length(vWorld - ro);
  float a = dot(rd.xz, rd.xz), b = dot(o.xz, rd.xz), c = dot(o.xz, o.xz) - R * R;
  float tIn = 0.0;
  float disc = b * b - a * c;
  if (disc > 0.0 && a > 1e-6) tIn = max(tIn, (-b - sqrt(disc)) / a);
  if (abs(rd.y) > 1e-5) tIn = max(tIn, min(-o.y / rd.y, (H - o.y) / rd.y));
  float tScene = fxSceneZ() / max(dot(rd, fxFwd()), 1e-3);
  float tOut = min(tExit, tScene);
  if (tOut <= tIn) discard;
  int steps = int(uFxSteps);
  float ds = (tOut - tIn) / float(steps);
  float j = slIGNFrame(gl_FragCoord.xy, uFrame);
  vec3 acc = vec3(0.0);
  float tr = 1.0;
  for (int i = 0; i < 28; i++) {
    if (i >= steps) break;
    vec3 p = o + rd * (tIn + (float(i) + j) * ds);
    float T;
    float d = flame(p, T);
    if (d > 0.002) {
      vec3 e = fxBody(T) * (0.55 + T * T * 1.8);
      // a thin blue root where the gas first meets the air above the coals
      e += vec3(0.12, 0.28, 1.0) * 0.35 * smoothstep(0.16, 0.05, p.y) * d * (1.0 - T);
      acc += e * d * ds * tr;
      tr *= exp(-d * ds * 2.2);
    }
  }
  // flames are seen through: no absorption of what lies behind, only light added (fades with the fire)
  vec3 col = acc * 16.0 * uFxK * uFireOn;
  // a soft shoulder on what reaches the screen, so the hot core stays a yellow body with an orange
  // skin up close instead of clipping to a white cone (the tonemapper desaturates anything far past 1)
  float m = max(col.r, max(col.g, col.b)) * uFxExp;
  col *= 1.0 / (1.0 + 0.3 * m);
  gl_FragColor = vec4(fxStyle(col), 0.0);
}
`

// ─── sparks: short streaks carried up the plume, cooling as they climb ───
const SPARKS = 56
const SPARK_VERT = /* glsl */ `
attribute vec4 iSpark; // seed, life (s), speed (m/s), phase
varying vec2 vC; varying float vHeat; varying float vZ; varying float vGain;
vec3 sparkAt(float a, float s, float speed) {
  float h = speed * a * (1.0 - 0.16 * a);
  vec2 base = (vec2(slHash11(s * 91.7), slHash11(s * 37.3)) - 0.5) * 0.55;
  vec2 wob = vec2(sin(a * 3.1 + s * 40.0), cos(a * 2.6 + s * 23.0)) * 0.22 * a
           + vec2(sin(a * 9.0 + s * 13.0), cos(a * 8.0 + s * 7.0)) * 0.05 * a;
  vec2 drift = uWindDir * uWind * 0.7 * a * a;
  return uFirePos3 + vec3(base.x + wob.x + drift.x, 0.3 + h, base.y + wob.y + drift.y);
}
void main() {
  float cyc = uTime / iSpark.y + iSpark.w;
  float a = fract(cyc) * iSpark.y;
  float s = iSpark.x + floor(cyc) * 0.1377;
  // most cycles carry a spark; some are skipped so the stream pops irregularly
  float live = step(0.35, slHash11(s * 17.0 + 3.0)) * uFireOn;
  vec3 p = sparkAt(a, s, iSpark.z);
  vec3 p0 = sparkAt(max(a - 0.06, 0.0), s, iSpark.z);
  vec4 v1 = viewMatrix * vec4(p, 1.0), v0 = viewMatrix * vec4(p0, 1.0);
  float z = -v1.z;
  // a minimum of ~1.3 px wide, energy kept as it thins out with distance
  float w = max(0.011, 1.3 * z / max(uFxPx, 1.0));
  vec2 dir = v1.xy - v0.xy;
  float L = length(dir);
  vec2 ax = L > 1e-5 ? dir / L : vec2(0.0, 1.0);
  vec2 sd = vec2(-ax.y, ax.x);
  vec2 mid = (v1.xy + v0.xy) * 0.5;
  vec2 q = mid + ax * position.x * (L * 0.5 + w) + sd * position.y * w;
  vC = position.xy;
  vHeat = 1.0 - a / iSpark.y;
  vZ = z;
  vGain = live * (0.011 / w) * (1.0 - smoothstep(60.0, 150.0, z));
  gl_Position = projectionMatrix * vec4(q, v1.z, 1.0) * step(0.001, vGain);
}
`
const SPARK_FRAG = /* glsl */ `
varying vec2 vC; varying float vHeat; varying float vZ; varying float vGain;
void main() {
  if (vZ > fxSceneZ() + 0.05) discard;
  float f = exp(-vC.y * vC.y * 3.0) * smoothstep(1.0, 0.4, abs(vC.x));
  float heat = vHeat * vHeat;
  float tw = 0.75 + 0.25 * sin(uTime * 37.0 + vZ * 13.0);
  vec3 col = fxBody(0.25 + 0.75 * heat) * (0.3 + 3.2 * heat) * f * tw * vGain * 14.0 * uFxK;
  gl_FragColor = vec4(fxStyle(col), 0.0);
}
`

// ─── smoke: a thin wisp, lit by the sky, warm underneath from the flames ───
const PUFFS = 12
const SMOKE_VERT = /* glsl */ `
attribute vec2 iPuff; // seed, phase
varying vec2 vUv; varying float vAge; varying vec3 vWorld; varying float vZ; varying float vSeed;
void main() {
  float life = 8.0;
  float cyc = uTime / life + iPuff.y;
  float age = fract(cyc);
  float s = iPuff.x + floor(cyc) * 0.311;
  vec2 wander = vec2(sin(age * 3.0 + s * 20.0), cos(age * 2.4 + s * 13.0)) * (0.1 + age * 0.6);
  vec2 drift = uWindDir * uWind * age * age * 7.0;
  vec3 c = uFirePos3 + vec3(wander.x + drift.x, 1.25 + age * 5.2, wander.y + drift.y);
  float size = 0.35 + age * 2.4;
  float rot = s * 6.2831 + age * (slHash11(s * 3.0) - 0.5) * 1.6;
  vec2 cr = mat2(cos(rot), sin(rot), -sin(rot), cos(rot)) * position.xy;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 p = c + (right * cr.x + up * cr.y) * size;
  vUv = position.xy + 0.5;
  vAge = age; vWorld = p; vSeed = s;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vZ = -mv.z;
  gl_Position = projectionMatrix * mv * step(0.001, uFireOn);
}
`
const SMOKE_FRAG = /* glsl */ `
varying vec2 vUv; varying float vAge; varying vec3 vWorld; varying float vZ; varying float vSeed;
void main() {
  vec2 d = vUv - 0.5;
  vec2 nq = vUv * 2.6 + vSeed * 7.0 + vec2(0.0, -vAge * 1.4);
  float n = slValueNoise2(nq) * 0.65 + slValueNoise2(nq * 2.3 + 5.0) * 0.35;
  float shape = smoothstep(0.5, 0.06, length(d) + (n - 0.5) * 0.55);
  float a = shape * smoothstep(0.0, 0.12, vAge) * pow(1.0 - vAge, 1.4) * 0.13 * uFireOn;
  // soft against whatever it passes behind, and gone before it touches the lens
  a *= clamp((fxSceneZ() - vZ) / 0.8, 0.0, 1.0) * smoothstep(0.5, 1.8, vZ);
  if (a < 0.002) discard;
  vec3 amb = twAmbient(vec3(0.0, 1.0, 0.0)) * 0.8 + uSunColor * 0.12 * max(uSunDir.y, 0.0) * (0.4 + 0.6 * twCloudShadow(vWorld));
  vec3 fd = vWorld - (uFirePos3 + vec3(0.0, 0.7, 0.0));
  amb += vec3(1.0, 0.42, 0.13) * uFireI * 0.9 / (dot(fd, fd) + 0.6);
  vec3 col = amb * 0.42;
  gl_FragColor = vec4(col * a, a);
}
`

// ─── the lit air: light scattered toward the eye along the ray, analytic, up to the scene ───
const HALO_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec3 c = uFirePos3 + vec3(0.0, 0.7, 0.0);
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 p = c + (right * position.x + up * position.y) * 7.0;
  vWorld = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0) * step(0.001, uFireOn);
}
`
const HALO_FRAG = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec3 c = uFirePos3 + vec3(0.0, 0.7, 0.0);
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vWorld - ro);
  vec3 oc = c - ro;
  float tc = dot(oc, rd);
  float dp2 = max(dot(oc, oc) - tc * tc, 0.0);
  float b = sqrt(dp2 + 0.3);
  float t0 = max(0.0, tc - 7.0);
  float t1 = min(fxSceneZ() / max(dot(rd, fxFwd()), 1e-3), tc + 7.0);
  if (t1 <= t0) discard;
  float I = (atan((t1 - tc) / b) - atan((t0 - tc) / b)) / b;
  I *= 1.0 - smoothstep(1.2, 6.0, sqrt(dp2));
  float sigma = 0.006 * (0.25 + 0.75 * uDark);
  vec3 col = vec3(1.0, 0.45, 0.16) * uFireI * sigma * I;
  // graphic looks keep the lit air as a faint, unbanded wash: cut into flats it reads as a solid ball
  col *= 1.0 - 0.85 * smoothstep(0.45, 0.75, uFlatten) * step(0.5, uToon + uFlatten);
  gl_FragColor = vec4(col, 0.0);
}
`

// ─── the opaque fire: charred logs with glowing checks, a domed bed of coals ───
const WOOD_VERT = /* glsl */ `
attribute vec3 aWood; // along (0 base … 1 tip), around (rad), kind (0 log, 1 coals)
varying vec3 vWorld; varying vec3 vN; varying vec3 vWood; varying vec3 vLocal;
void main() {
  vec3 wp = uFirePos3 + position;
  vWorld = wp; vN = normal; vWood = aWood; vLocal = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
`
const WOOD_FRAG = /* glsl */ `
varying vec3 vWorld; varying vec3 vN; varying vec3 vWood; varying vec3 vLocal;
void main() {
  ${twClip}
  vec3 n = normalize(vN);
  vec3 v = normalize(cameraPosition - vWorld);
  float t = uTime;
  vec3 alb; vec3 emit = vec3(0.0);
  float rough = 0.9, spec = 0.05;
  // heat: strongest low in the middle of the fire
  float hd = length((vLocal - vec3(0.0, 0.12, 0.0)) * vec3(1.0, 1.5, 1.0));
  float heat = smoothstep(0.62, 0.08, hd);
  float breath = 0.75 + 0.25 * slValueNoise2(vec2(t * 0.7, vWood.z * 3.0 + hd * 4.0));
  if (vWood.z < 0.5) {
    // a log: bark at the cool end, alligatored char toward the flame, its checks glowing
    vec2 bp = vec2(vWood.y * 3.2, vWood.x * 14.0);
    float grain = slValueNoise2(vec2(vWood.y * 9.0, vWood.x * 60.0));
    vec3 bark = vec3(0.13, 0.085, 0.05) * (0.6 + 0.6 * grain);
    float charK = smoothstep(0.05, 0.45, heat + (slValueNoise2(bp * 1.7) - 0.5) * 0.3);
    vec3 w = slWorley2(bp * vec2(1.0, 0.6), 0.9);
    float crack = 1.0 - smoothstep(0.0, 0.09, w.y - w.x);
    vec3 charC = vec3(0.022, 0.019, 0.017) * (0.8 + 0.5 * w.x);
    // pale ash skins over the hottest scales
    float ash = smoothstep(0.55, 0.85, heat) * smoothstep(0.35, 0.6, slValueNoise2(bp * 3.0 + 4.0)) * (1.0 - crack);
    charC = mix(charC, vec3(0.3, 0.29, 0.28), ash * 0.6);
    alb = mix(bark, charC, charK);
    float glow = crack * smoothstep(0.25, 0.75, heat) * (0.55 + 0.45 * sin(t * 1.7 + w.z * 40.0)) + smoothstep(0.7, 1.0, heat) * 0.25;
    emit = fxBody(0.25 + 0.55 * heat * glow) * glow * heat * 1.8 * breath;
  } else {
    // the coal bed: lumps of charcoal glowing from within, crusted with ash toward the rim
    float r = length(vLocal.xz) / 0.62;
    vec3 w = slWorley2(vLocal.xz * 15.0, 0.95);
    float gap = smoothstep(0.0, 0.14, w.y - w.x);
    float pulse = 0.55 + 0.45 * sin(t * (0.9 + w.z * 1.4) + w.z * 50.0);
    float hot = (1.0 - smoothstep(0.25, 0.95, r)) * (0.5 + 0.5 * slValueNoise2(vLocal.xz * 4.0 + t * 0.15));
    float ash = smoothstep(0.45, 0.95, r + (slValueNoise2(vLocal.xz * 9.0) - 0.5) * 0.4);
    alb = mix(vec3(0.025, 0.022, 0.02) * (0.7 + 0.6 * w.z), vec3(0.34, 0.33, 0.31) * (0.8 + 0.3 * w.z), ash * gap);
    float glow = hot * (gap * 0.55 + (1.0 - gap) * 1.0) * pulse * (1.0 - ash * 0.85);
    emit = fxBody(0.15 + 0.6 * glow) * glow * 2.4 * breath;
  }
  float sunVis = twShadowAt(vWorld, n) * twCloudShadow(vWorld);
  vec3 col = twShade(alb, n, v, vWorld, rough, 1.0, 0.0, 0.0, spec, sunVis);
  gl_FragColor = vec4(col + emit * uFxK * uFireOn, 1.0);
}
`

/** a few indexed geometries into one (position, normal, aWood) */
function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [], nrm: number[] = [], wood: number[] = [], idx: number[] = []
  for (const g of parts) {
    const base = pos.length / 3
    const P = g.getAttribute('position'), N = g.getAttribute('normal'), W = g.getAttribute('aWood')
    for (let i = 0; i < P.count; i++) {
      pos.push(P.getX(i), P.getY(i), P.getZ(i))
      nrm.push(N.getX(i), N.getY(i), N.getZ(i))
      wood.push(W.getX(i), W.getY(i), W.getZ(i))
    }
    const I = g.index!
    for (let i = 0; i < I.count; i++) idx.push(base + I.getX(i))
    g.dispose()
  }
  const out = new THREE.BufferGeometry()
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3))
  out.setAttribute('aWood', new THREE.Float32BufferAttribute(wood, 3))
  out.setIndex(idx)
  return out
}

export class Campfire {
  /** the logs and coals: drawn with the world (and in its mirror) */
  readonly group = new THREE.Group()
  /** flames, sparks, smoke and lit air: drawn after the composite into the FX target */
  readonly fx = new THREE.Scene()
  readonly pos: THREE.Vector3
  readonly u = {
    uFirePos3: { value: new THREE.Vector3() },
    uFireOn: { value: 0 },
    uFxK: { value: 1 / 28 },
    uFxExp: { value: 28 },
    uDark: { value: 1 },
    tFxDepth: { value: null as THREE.Texture | null },
    uFxRes: { value: new THREE.Vector2(1, 1) },
    uFxNear: { value: 0.3 },
    uFxFar: { value: 20000 },
    uFxPx: { value: 900 },
    uFxSteps: { value: 20 },
  }
  private readonly disposables: { dispose(): void }[] = []
  private readonly bounds: THREE.Sphere
  private readonly frustum = new THREE.Frustum()
  private readonly m4 = new THREE.Matrix4()

  constructor(fire: [number, number, number], seed = 1) {
    const rand = rng(seed + 0.417)
    this.pos = new THREE.Vector3(...fire)
    this.u.uFirePos3.value.copy(this.pos)
    G.uFirePos.value.copy(this.pos)
    this.bounds = new THREE.Sphere(this.pos.clone().add(new THREE.Vector3(0, 4, 0)), 9)
    this.wood(rand)
    this.flames()
    this.sparks(rand)
    this.smoke(rand)
    this.halo()
  }

  private mat(name: string, vert: string, frag: string, opts: Partial<THREE.ShaderMaterialParameters> = {}, fxScene = true): THREE.ShaderMaterial {
    const m = new THREE.ShaderMaterial({
      name,
      uniforms: Object.assign({}, G, this.u),
      vertexShader: TW_VERT + lib + FX_HEAD + vert,
      fragmentShader: '#define TW_ID 60.0\n' + lib + FX_HEAD + (fxScene ? FX_FRAG_HEAD : '') + frag,
      ...opts,
    })
    this.disposables.push(m)
    return m
  }

  private add(target: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material, name: string, order = 0): THREE.Mesh {
    const m = new THREE.Mesh(geo, mat)
    m.frustumCulled = false
    m.name = name
    m.renderOrder = order
    target.add(m)
    this.disposables.push(geo)
    return m
  }

  private wood(rand: () => number): void {
    const parts: THREE.BufferGeometry[] = []
    const up = new THREE.Vector3(0, 1, 0)
    const log = (a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, id: number) => {
      const dir = b.clone().sub(a)
      const len = dir.length()
      const g = new THREE.CylinderGeometry(r1, r0, len, 12, 8, false)
      // bark irregularity: a slight wobble of the radius along the log
      const P = g.getAttribute('position'), U = g.getAttribute('uv')
      const wood = new Float32Array(P.count * 3)
      for (let i = 0; i < P.count; i++) {
        const y = P.getY(i) / len + 0.5
        const ang = Math.atan2(P.getZ(i), P.getX(i))
        const k = 1 + 0.08 * Math.sin(ang * 3 + id * 2.1) * Math.sin(y * 9 + id) + 0.05 * Math.sin(y * 23 + id * 5)
        P.setX(i, P.getX(i) * k); P.setZ(i, P.getZ(i) * k)
        wood.set([y, U.getX(i) * Math.PI * 2, 0], i * 3)
      }
      g.computeVertexNormals()
      g.setAttribute('aWood', new THREE.BufferAttribute(wood, 3))
      g.translate(0, len / 2, 0)
      g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir.normalize()))
      g.translate(a.x, a.y, a.z)
      parts.push(g)
    }
    // a teepee of split wood leaning in over the coals
    const n = 5
    const spin = rand() * Math.PI * 2
    for (let i = 0; i < n; i++) {
      const a = spin + (i / n) * Math.PI * 2 + (rand() - 0.5) * 0.4
      const rb = 0.44 + rand() * 0.08
      const base = new THREE.Vector3(Math.cos(a) * rb, 0.02, Math.sin(a) * rb)
      const tip = new THREE.Vector3(Math.cos(a + 0.5) * 0.07, 0.62 + rand() * 0.14, Math.sin(a + 0.5) * 0.07)
      log(base, tip, 0.055 + rand() * 0.02, 0.035, i)
    }
    // two thick logs crossed under them, half burned through
    for (let i = 0; i < 2; i++) {
      const a = spin + 0.7 + i * 1.75
      const d = new THREE.Vector3(Math.cos(a), 0, Math.sin(a))
      const off = new THREE.Vector3(-d.z, 0, d.x).multiplyScalar(i === 0 ? 0.1 : -0.12)
      log(d.clone().multiplyScalar(-0.62).add(off).setY(0.05), d.clone().multiplyScalar(0.58).add(off).setY(0.09 + i * 0.05), 0.085, 0.07, 7 + i)
    }
    // the coal bed: a low lumpy dome
    const R = 0.62, rings = 10, segs = 36
    const pos: number[] = [], wood: number[] = [], idx: number[] = []
    for (let j = 0; j <= rings; j++) {
      const r = (j / rings) * R
      for (let s = 0; s < segs; s++) {
        const a = (s / segs) * Math.PI * 2
        const x = Math.cos(a) * r, z = Math.sin(a) * r
        const lump = 0.018 * Math.sin(x * 23 + Math.sin(z * 17)) * Math.sin(z * 19 + 1.3)
        const y = 0.1 * Math.pow(Math.max(0, 1 - (r / R) ** 2), 0.8) + lump * (1 - j / rings) - 0.025
        pos.push(x, y, z); wood.push(0, 0, 1)
        if (j < rings) {
          const a0 = j * segs + s, a1 = j * segs + ((s + 1) % segs), b0 = a0 + segs, b1 = a1 + segs
          idx.push(a0, b0, a1, a1, b0, b1)
        }
      }
    }
    const coal = new THREE.BufferGeometry()
    coal.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    coal.setAttribute('aWood', new THREE.Float32BufferAttribute(wood, 3))
    coal.setIndex(idx)
    coal.computeVertexNormals()
    parts.push(coal)
    const m = this.mat('tw-fire-wood', WOOD_VERT, WOOD_FRAG, {}, false)
    this.add(this.group, merge(parts), m, 'fire-wood')
  }

  private flames(): void {
    const g = new THREE.CylinderGeometry(FLAME_R, FLAME_R, FLAME_H, 20, 1, false)
    g.translate(0, FLAME_H / 2, 0)
    const m = this.mat('tw-fire-flame', FLAME_VERT, FLAME_FRAG, {
      side: THREE.BackSide, depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    })
    this.add(this.fx, g, m, 'fire-flame', 1)
  }

  private sparks(rand: () => number): void {
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3))
    g.setIndex([0, 1, 2, 2, 1, 3])
    const a = new Float32Array(SPARKS * 4)
    for (let i = 0; i < SPARKS; i++) a.set([rand() * 10, 0.9 + rand() * 1.4, 1.1 + rand() * 1.3, rand()], i * 4)
    g.setAttribute('iSpark', new THREE.InstancedBufferAttribute(a, 4))
    g.instanceCount = SPARKS
    const m = this.mat('tw-fire-sparks', SPARK_VERT, SPARK_FRAG, {
      depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    })
    this.add(this.fx, g, m, 'fire-sparks', 2)
  }

  private smoke(rand: () => number): void {
    const g = new THREE.InstancedBufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0], 3))
    g.setIndex([0, 1, 2, 2, 1, 3])
    const a = new Float32Array(PUFFS * 2)
    for (let i = 0; i < PUFFS; i++) a.set([rand() * 10, i / PUFFS], i * 2)
    g.setAttribute('iPuff', new THREE.InstancedBufferAttribute(a, 2))
    g.instanceCount = PUFFS
    const m = this.mat('tw-fire-smoke', SMOKE_VERT, SMOKE_FRAG, {
      depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
    })
    this.add(this.fx, g, m, 'fire-smoke', 3)
  }

  private halo(): void {
    const g = new THREE.PlaneGeometry(2, 2)
    const m = this.mat('tw-fire-halo', HALO_VERT, HALO_FRAG, {
      depthTest: false, depthWrite: false, transparent: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    })
    this.add(this.fx, g, m, 'fire-halo', 0)
  }

  /**
   * The fire's state for this frame, from absolute time: always lit (once the valley has risen out
   * of its boot haze), its light a constant physical source with a flicker.
   */
  update(camera: THREE.PerspectiveCamera, pxHeight: number, exposure: number): void {
    const on = smooth(0.82, 1, G.uRise.value)
    const t = G.uTime.value
    const flicker = 0.86 + 0.07 * Math.sin(t * 13.1) + 0.05 * Math.sin(t * 23.7 + 1.3) + 0.06 * Math.sin(t * 7.3) + 0.03 * Math.sin(t * 31.9 + 0.4)
    this.u.uFireOn.value = on
    G.uFireI.value = on * flicker * 0.5
    const e = Math.max(exposure, 0.05)
    this.u.uFxExp.value = e
    this.u.uFxK.value = 1 / Math.sqrt(28 * e)
    this.u.uDark.value = smooth(5, 26, e)
    this.u.uFxNear.value = camera.near
    this.u.uFxFar.value = camera.far
    this.u.uFxPx.value = pxHeight / (2 * Math.tan((camera.fov * Math.PI) / 360))
    const d = camera.position.distanceTo(this.pos)
    // a close fire is marched finely; a far one is a few pixels and needs few steps
    this.u.uFxSteps.value = Math.round(8 + 16 * (1 - smooth(4, 80, d)))
  }

  /** for agents and QA: where it burns, how lit it is (0–1), and its light this frame */
  info(): { at: number[]; lit: number; light: number } {
    return { at: this.pos.toArray().map((n) => +n.toFixed(2)), lit: +this.u.uFireOn.value.toFixed(3), light: +G.uFireI.value.toFixed(3) }
  }

  /** whether the FX are worth drawing this frame: lit, near enough to resolve, and in view */
  visible(camera: THREE.PerspectiveCamera): boolean {
    if (this.u.uFireOn.value <= 0) return false
    if (camera.position.distanceTo(this.pos) > 2500) return false
    this.m4.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    this.frustum.setFromProjectionMatrix(this.m4)
    return this.frustum.intersectsSphere(this.bounds)
  }

  /** bind the frame's depth and size for the FX scene's hand-made depth test */
  setDepth(depth: THREE.Texture, w: number, h: number): void {
    this.u.tFxDepth.value = depth
    this.u.uFxRes.value.set(w, h)
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose())
    this.fx.clear()
  }
}
