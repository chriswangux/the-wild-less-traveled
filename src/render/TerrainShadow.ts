/**
 * The land's own shadow, as a horizon map rather than a shadow map.
 *
 * For every texel of the field, march toward the key light through the heightfield and keep the
 * highest demand any ridge makes: `top = max_s(h(xz + d·s) − s·tan(elevation))`. A point is lit
 * when it stands above `top`. Because this works in the field's own space there is no light-space
 * rasterisation of coarse LOD geometry, so grazing dawn light no longer stair-steps (shadow acne)
 * across smooth snow, and the penumbra can widen with the distance to the occluder (`.g`).
 *
 * One fullscreen pass at half the field's resolution, re-run when the light has moved; the march
 * reads a linear-filtered R32F twin of the height (one fetch per step).
 */
import * as THREE from 'three'
import { FullscreenPass } from '../vendor/shader-library/three/fullscreen'
import { G } from './globals'
import type { Heightfield } from '../world/Heightfield'

const FRAG = /* glsl */ `
uniform sampler2D tH;
uniform vec3 uL;
uniform float uWorldS;
void main() {
  vec2 xz = (vUv - 0.5) * uWorldS;
  float h0 = texture(tH, vUv).r;
  float hl = length(uL.xz);
  vec2 d = hl > 1e-4 ? uL.xz / hl : vec2(0.0, 1.0);
  float tanE = uL.y / max(hl, 1e-4);
  if (uL.y < -0.02) { gl_FragColor = vec4(1e5, 0.0, 0.0, 1.0); return; }
  float top = -1e5, at = 0.0;
  float s = 7.0;
  for (int i = 0; i < STEPS; i++) {
    vec2 p = xz + d * s;
    vec2 uv = p / uWorldS + 0.5;
    if (any(lessThan(uv, vec2(0.0))) || any(greaterThan(uv, vec2(1.0)))) break;
    float need = texture(tH, uv).r - s * tanE;
    if (need > top) { top = need; at = s; }
    s *= RATIO;
  }
  // a texel never shadows itself: keep the demand at or below its own ground when nothing rises
  gl_FragColor = vec4(top, at, h0, 1.0);
}
`

export class TerrainShadow {
  readonly target: THREE.WebGLRenderTarget
  private readonly pass: FullscreenPass
  private readonly last = new THREE.Vector3(0, -2, 0)

  constructor(renderer: THREE.WebGLRenderer, hf: Heightfield, size = 512) {
    const floatLinear = !!renderer.extensions.get('OES_texture_float_linear')
    if (!floatLinear) hf.heightLinear.minFilter = hf.heightLinear.magFilter = THREE.NearestFilter
    hf.heightLinear.needsUpdate = true
    this.target = new THREE.WebGLRenderTarget(size, size, {
      type: floatLinear ? THREE.FloatType : THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      depthBuffer: false, stencilBuffer: false, generateMipmaps: false,
    })
    // ~6 % growth per step reaches 4 km in 96 steps: 7 m near the receiver, ~60 m a kilometre out
    this.pass = new FullscreenPass({
      name: 'tw-terrain-shadow',
      defines: { STEPS: 96, RATIO: '1.0687' },
      fragment: FRAG,
      uniforms: { tH: { value: hf.heightLinear }, uL: { value: new THREE.Vector3(0, 1, 0) }, uWorldS: { value: hf.world } },
    })
    G.tTerrainSh.value = this.target.texture
    G.uTerrainShOn.value = 1
  }

  /** re-march when the light has moved more than ~0.03° (the sun crosses that in a frame or two) */
  update(renderer: THREE.WebGLRenderer, light: THREE.Vector3): void {
    if (this.last.dot(light) > 0.9999998 && this.last.y > -1) return
    this.last.copy(light)
    ;(this.pass.material.uniforms.uL.value as THREE.Vector3).copy(light)
    const prev = renderer.getRenderTarget()
    this.pass.render(renderer, this.target)
    renderer.setRenderTarget(prev)
  }

  dispose(): void {
    G.uTerrainShOn.value = 0
    this.target.dispose()
    this.pass.dispose()
  }
}
