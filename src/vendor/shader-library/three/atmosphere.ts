// @vendored _OS/lib/shader-library/three/atmosphere.ts v1.0.0 sha:3492f9ec9b48 — edit the source, then npm run sync:shaders
/**
 * sl: three/atmosphere — bakes the lighting/atmosphere LUTs on the GPU for three.js, and gives
 * JS the same sun colour the shaders see (no readback, no stall).
 *
 *   const atmo = new AtmosphereLUTs(renderer)
 *   atmo.update(sunDir, { mie: 1.4, altitudeM: 400 })   // per frame; cheap when nothing moved
 *   material.uniforms.tSkyView.value = atmo.skyView.texture
 *   sunLight.color.copy(atmo.sunColor(sunDir))            // CPU transmittance, matches the LUT
 *   atmo.ambient.texture                                  // 4×1: up irradiance/π, horizon toward
 *                                                         // sun, away from sun, side irradiance/π
 *
 * Provenance: new; the LUT pipeline of Hillaire (EGSR 2020). Peer dependency: three ≥ r163.
 * Cost (M3 Max, 1440×900 canvas irrelevant — fixed sizes): transmittance + multi-scatter ≈ 0.6 ms
 *   once per `mie` change; sky-view ≈ 0.05 ms and ambient ≈ 0.01 ms per update that moves the sun.
 */
import * as THREE from 'three'
import { slAtmosphere } from '../lighting/atmosphere'
import { FullscreenPass } from './fullscreen'

export interface AtmosphereUpdate {
  /** aerosol density scale: 1 clear, 2–4 hazy */
  mie?: number
  /** observer altitude in metres */
  altitudeM?: number
}

const GROUND_R = 6.36
const ATMO_R = 6.46
const RAY = [5.802, 13.558, 33.1]
const MIE_S = 3.996
const MIE_A = 4.4
const OZONE = [0.65, 1.881, 0.085]

function target(w: number, h: number): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(w, h, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    wrapS: THREE.ClampToEdgeWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
    depthBuffer: false,
    generateMipmaps: false,
  })
}

export class AtmosphereLUTs {
  readonly transmittance = target(256, 64)
  readonly multiScatter = target(32, 32)
  readonly skyView = target(192, 108)
  readonly ambient = target(4, 1)
  private readonly transPass: FullscreenPass
  private readonly msPass: FullscreenPass
  private readonly skyPass: FullscreenPass
  private readonly ambPass: FullscreenPass
  private lastMie = -1
  private readonly lastSun = new THREE.Vector3(0, -2, 0)
  private lastAlt = -1

  constructor(private readonly renderer: THREE.WebGLRenderer) {
    this.skyView.texture.wrapS = THREE.RepeatWrapping
    const chunks = [slAtmosphere]
    this.transPass = new FullscreenPass({
      name: 'sl-atmo-transmittance', chunks,
      uniforms: { uMie: { value: 1 } },
      fragment: `uniform float uMie; void main(){ gl_FragColor = vec4(slTransmittanceLutPixel(vUv, uMie), 1.0); }`,
    })
    this.msPass = new FullscreenPass({
      name: 'sl-atmo-multiscatter', chunks,
      uniforms: { uMie: { value: 1 }, tTrans: { value: this.transmittance.texture } },
      fragment: `uniform float uMie; uniform sampler2D tTrans;
        void main(){ gl_FragColor = vec4(slMultiScatterLutPixel(vUv, tTrans, uMie), 1.0); }`,
    })
    this.skyPass = new FullscreenPass({
      name: 'sl-atmo-skyview', chunks,
      uniforms: {
        uMie: { value: 1 }, uSun: { value: new THREE.Vector3(0, 1, 0) }, uViewH: { value: GROUND_R + 0.0002 },
        tTrans: { value: this.transmittance.texture }, tMs: { value: this.multiScatter.texture },
      },
      fragment: `uniform float uMie; uniform vec3 uSun; uniform float uViewH; uniform sampler2D tTrans; uniform sampler2D tMs;
        void main(){ gl_FragColor = vec4(slSkyViewLutPixel(vUv, uSun, uViewH, tTrans, tMs, uMie), 1.0); }`,
    })
    this.ambPass = new FullscreenPass({
      name: 'sl-atmo-ambient', chunks,
      uniforms: { uSun: { value: new THREE.Vector3(0, 1, 0) }, uViewH: { value: GROUND_R }, tSky: { value: this.skyView.texture } },
      fragment: `uniform vec3 uSun; uniform float uViewH; uniform sampler2D tSky;
        void main(){
          int px = int(gl_FragCoord.x);
          vec2 sh = normalize(abs(uSun.x) + abs(uSun.z) > 1e-4 ? uSun.xz : vec2(0.0, -1.0));
          if (px == 1 || px == 2) {
            float s = px == 1 ? 1.0 : -1.0;
            vec3 acc = vec3(0.0);
            for (int i = 0; i < 8; i++) {
              float a = (float(i) - 3.5) * 0.18;
              vec2 h = mat2(cos(a), sin(a), -sin(a), cos(a)) * sh * s;
              acc += slSampleSkyView(tSky, normalize(vec3(h.x, 0.04, h.y)), uSun, uViewH);
            }
            gl_FragColor = vec4(acc / 8.0, 1.0); return;
          }
          vec3 nrm = px == 0 ? vec3(0.0, 1.0, 0.0) : vec3(-sh.y, 0.0, sh.x);
          vec3 acc = vec3(0.0); float wsum = 0.0;
          for (int j = 0; j < 8; j++) for (int i = 0; i < 16; i++) {
            float el = (float(j) + 0.5) / 8.0 * 1.5707963;
            float az = (float(i) + 0.5) / 16.0 * 6.2831853;
            vec3 d = vec3(cos(el) * cos(az), sin(el), cos(el) * sin(az));
            float w = max(dot(d, nrm), 0.0) * cos(el);
            acc += slSampleSkyView(tSky, d, uSun, uViewH) * w; wsum += w;
          }
          gl_FragColor = vec4(acc / max(wsum, 1e-4), 1.0);
        }`,
    })
  }

  /** re-bakes what changed; returns true when the sky-view LUT was redrawn */
  update(sunDir: THREE.Vector3, o: AtmosphereUpdate = {}): boolean {
    const mie = o.mie ?? 1
    const alt = o.altitudeM ?? 200
    const r = this.renderer
    if (Math.abs(mie - this.lastMie) > 1e-3) {
      this.transPass.uniforms.uMie.value = mie
      this.msPass.uniforms.uMie.value = mie
      this.transPass.render(r, this.transmittance)
      this.msPass.render(r, this.multiScatter)
      this.lastMie = mie
      this.lastSun.set(0, -2, 0)
    }
    if (this.lastSun.distanceToSquared(sunDir) < 1e-8 && Math.abs(alt - this.lastAlt) < 0.5) return false
    this.lastSun.copy(sunDir)
    this.lastAlt = alt
    const viewH = GROUND_R + alt * 1e-6
    this.skyPass.uniforms.uMie.value = mie
    ;(this.skyPass.uniforms.uSun.value as THREE.Vector3).copy(sunDir)
    this.skyPass.uniforms.uViewH.value = viewH
    this.skyPass.render(r, this.skyView)
    ;(this.ambPass.uniforms.uSun.value as THREE.Vector3).copy(sunDir)
    this.ambPass.uniforms.uViewH.value = viewH
    this.ambPass.render(r, this.ambient)
    return true
  }

  get viewH(): number {
    return GROUND_R + Math.max(this.lastAlt, 0) * 1e-6
  }

  /** transmittance from the observer toward the sun (linear RGB, per unit illuminance) — the
   *  same integral the transmittance LUT stores, evaluated on the CPU (40 steps, ≈ 4 µs) */
  sunColor(sunDir: THREE.Vector3, out = new THREE.Color(), mie = this.lastMie < 0 ? 1 : this.lastMie, altitudeM = 200): THREE.Color {
    const t = transmittanceCPU(sunDir.y / Math.max(sunDir.length(), 1e-6), altitudeM, mie)
    return out.setRGB(t[0], t[1], t[2], THREE.LinearSRGBColorSpace)
  }

  dispose(): void {
    for (const p of [this.transPass, this.msPass, this.skyPass, this.ambPass]) p.dispose()
    for (const t of [this.transmittance, this.multiScatter, this.skyView, this.ambient]) t.dispose()
  }
}

function raySphere(oy: number, dy: number, dz: number, r: number): number {
  // origin (0, oy, 0), unit direction (0, dy, dz)
  void dz
  const b = oy * dy
  const c = oy * oy - r * r
  if (c > 0 && b > 0) return -1
  const disc = b * b - c
  if (disc < 0) return -1
  return disc > b * b ? -b + Math.sqrt(disc) : -b - Math.sqrt(disc)
}

/** CPU twin of slTransmittanceTo for a ground observer; cosZenith of the sun */
export function transmittanceCPU(cosZenith: number, altitudeM: number, mie: number): [number, number, number] {
  const cz = Math.max(-1, Math.min(1, cosZenith))
  const sz = Math.sqrt(Math.max(0, 1 - cz * cz))
  const h = GROUND_R + altitudeM * 1e-6
  if (raySphere(h, cz, sz, GROUND_R) > 0) return [0, 0, 0]
  const tMax = raySphere(h, cz, sz, ATMO_R)
  const od = [0, 0, 0]
  let t = 0
  for (let i = 0; i < 40; i++) {
    const nt = ((i + 0.3) / 40) * tMax
    const dt = nt - t
    t = nt
    const py = h + t * cz, pz = t * sz
    const alt = (Math.hypot(py, pz) - GROUND_R) * 1000
    const rd = Math.exp(-alt / 8)
    const md = Math.exp(-alt / 1.2) * mie
    const oz = Math.max(0, 1 - Math.abs(alt - 25) / 15)
    for (let k = 0; k < 3; k++) od[k] += (RAY[k] * rd + MIE_S * md + MIE_A * md + OZONE[k] * oz) * dt
  }
  return [Math.exp(-od[0]), Math.exp(-od[1]), Math.exp(-od[2])]
}
