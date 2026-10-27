/**
 * The lit mirror: the planar mirror (Engine's mirror pass) with the air between the water and each
 * reflected object applied once, here — the composite then only adds the camera → water leg.
 * (Fogging the whole mirrored path in the composite and then the camera leg again was what
 * turned the mountains' reflection milky.) Output is premultiplied (rgb × coverage, coverage) in a
 * mip-mapped RGBA16F target, so the composite can blur it by roughness with one textureLod.
 */
import * as THREE from 'three'
import { FullscreenPass } from '../../vendor/shader-library/three/fullscreen'
import { slAtmosphere } from '../../vendor/shader-library/lighting/atmosphere'
import { slFog } from '../../vendor/shader-library/lighting/fog'
import { slDepth } from '../../vendor/shader-library/post/depth'
import { slHash } from '../../vendor/shader-library/noise/hash'
import { slValue } from '../../vendor/shader-library/noise/value'
import { G, twClouds, twLighting, twUniforms } from '../globals'
import { AIR_GLSL, CU, SA } from '../Composite'

const FRAG = /* glsl */ `
uniform sampler2D tMirSrc, tMirDepthSrc;
uniform mat4 uMirVPInv;
uniform vec3 uEye;
void main() {
  ivec2 px = ivec2(gl_FragCoord.xy);
  vec4 m = texelFetch(tMirSrc, px, 0);
  float md = texelFetch(tMirDepthSrc, px, 0).r;
  if (m.a < 0.5 || md >= 0.999999) { gl_FragColor = vec4(0.0); return; }
  vec4 X = uMirVPInv * vec4(vUv * 2.0 - 1.0, md * 2.0 - 1.0, 1.0);
  X /= X.w;
  vec3 C = vec3(uEye.x, -uEye.y, uEye.z);
  vec3 d = X.xyz - C;
  float len = length(d);
  vec3 rr = d / max(len, 1e-4);
  float tw = rr.y > 1e-5 ? -C.y / rr.y : 0.0;
  vec3 Pw = C + rr * tw;
  vec3 c = m.rgb;
  airAndFog(c, vec3(Pw.x, 0.05, Pw.z), rr, max(len - tw, 0.0));
  gl_FragColor = vec4(max(c, vec3(0.0)), 1.0);
}
`

export class MirrorLit {
  readonly target: THREE.WebGLRenderTarget
  private readonly pass: FullscreenPass
  private readonly inv = new THREE.Matrix4()
  constructor() {
    this.target = new THREE.WebGLRenderTarget(2, 2, {
      type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      depthBuffer: false, stencilBuffer: false, generateMipmaps: true,
    })
    this.pass = new FullscreenPass({
      name: 'tw-mirror-lit',
      chunks: [twUniforms, twClouds, twLighting, slAtmosphere, slFog, slDepth, slHash, slValue],
      header: 'uniform float uStarAngle;',
      fragment: AIR_GLSL + FRAG,
      uniforms: Object.assign({}, G, CU, {
        uStarAngle: SA,
        tMirSrc: { value: null }, tMirDepthSrc: { value: null },
        uMirVPInv: { value: this.inv }, uEye: { value: new THREE.Vector3() },
      }),
    })
  }
  setSize(w: number, h: number): void { this.target.setSize(w, h) }
  render(r: THREE.WebGLRenderer, mirror: THREE.WebGLRenderTarget, eye: THREE.Vector3): THREE.Texture {
    const u = this.pass.uniforms
    u.tMirSrc.value = mirror.texture
    u.tMirDepthSrc.value = mirror.depthTexture
    this.inv.copy(CU.uMirVP.value).invert()
    ;(u.uEye.value as THREE.Vector3).copy(eye)
    this.pass.render(r, this.target)
    return this.target.texture
  }
  dispose(): void { this.pass.dispose(); this.target.dispose() }
}
