// @vendored _OS/lib/shader-library/three/fullscreen.ts v1.0.0 sha:cd3602cca701 — edit the source, then npm run sync:shaders
/**
 * sl: three/fullscreen — a fullscreen pass for three.js: one oversized triangle, an orthographic
 * camera, and a ShaderMaterial whose fragment shader is composed from library chunks.
 *
 * Provenance: new. Requires three ≥ r163 (WebGL2-only; ShaderMaterial gets `#version 300 es`,
 *   so library GLSL3 code works unchanged). Peer dependency: three.
 * Usage:
 *   const pass = new FullscreenPass({ chunks: [slTonemap], fragment: `uniform sampler2D tSrc; …
 *     void main(){ gl_FragColor = vec4(slAcesFitted(texture(tSrc, vUv).rgb), 1.0); }`,
 *     uniforms: { tSrc: { value: null } } })
 *   pass.render(renderer, target)   // target null → canvas
 * Cost: one draw call, one triangle.
 */
import * as THREE from 'three'
import { compose, type ShaderChunk } from '../core'

export interface FullscreenPassOptions {
  fragment: string
  chunks?: readonly ShaderChunk[]
  uniforms?: Record<string, THREE.IUniform>
  defines?: Record<string, string | number | boolean>
  /** prepended to the composed chunks (e.g. `#define SL_SSR_VIEWZ(uv) …`) */
  header?: string
  blending?: THREE.Blending
  transparent?: boolean
  name?: string
}

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`

let sharedGeometry: THREE.BufferGeometry | null = null
let sharedUsers = 0

function triangle(): THREE.BufferGeometry {
  if (!sharedGeometry) {
    sharedGeometry = new THREE.BufferGeometry()
    sharedGeometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  }
  sharedUsers++
  return sharedGeometry
}

export class FullscreenPass {
  readonly material: THREE.ShaderMaterial
  readonly mesh: THREE.Mesh
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  private disposed = false

  constructor(o: FullscreenPassOptions) {
    const lib = o.chunks?.length ? compose(...o.chunks) : ''
    this.material = new THREE.ShaderMaterial({
      name: o.name ?? 'sl-fullscreen',
      vertexShader: VERT,
      fragmentShader: `${o.header ?? ''}\nvarying vec2 vUv;\n${lib}\n${o.fragment}`,
      uniforms: o.uniforms ?? {},
      defines: o.defines ?? {},
      depthTest: false,
      depthWrite: false,
      blending: o.blending ?? THREE.NoBlending,
      transparent: o.transparent ?? false,
    })
    this.mesh = new THREE.Mesh(triangle(), this.material)
    this.mesh.frustumCulled = false
  }

  get uniforms(): Record<string, THREE.IUniform> {
    return this.material.uniforms
  }

  render(renderer: THREE.WebGLRenderer, target: THREE.WebGLRenderTarget | null): void {
    const prevTarget = renderer.getRenderTarget()
    const prevAuto = renderer.autoClear
    renderer.autoClear = false
    renderer.setRenderTarget(target)
    renderer.render(this.mesh, this.camera)
    renderer.setRenderTarget(prevTarget)
    renderer.autoClear = prevAuto
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.material.dispose()
    sharedUsers--
    if (sharedUsers <= 0 && sharedGeometry) {
      sharedGeometry.dispose()
      sharedGeometry = null
      sharedUsers = 0
    }
  }
}
