/**
 * Two-cascade directional shadows into hardware-compared depth textures (sampler2DShadow), so
 * each PCF tap is itself a bilinear 2×2 comparison. Cascade 0 hugs the camera's foreground
 * (sharp tree and fern shadows), cascade 1 covers the valley so ridges throw long evening
 * shadows across it. Both are texel-snapped in light space so they don't shimmer as the
 * camera drifts.
 */
import * as THREE from 'three'
import { G } from './globals'

function target(size: number): THREE.WebGLRenderTarget {
  const depth = new THREE.DepthTexture(size, size, THREE.UnsignedIntType)
  depth.compareFunction = THREE.LessEqualCompare
  depth.minFilter = depth.magFilter = THREE.LinearFilter
  const rt = new THREE.WebGLRenderTarget(size, size, {
    format: THREE.RedFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    depthTexture: depth,
  })
  return rt
}

const BIAS = new THREE.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1)

export class Shadows {
  readonly targets: THREE.WebGLRenderTarget[]
  readonly cams = [new THREE.OrthographicCamera(), new THREE.OrthographicCamera()]
  private readonly radii: [number, number]
  private frame = 0
  private readonly tmp = new THREE.Vector3()
  private readonly fwd = new THREE.Vector3()

  constructor(public size: number, nearRadius = 120, farRadius = 1500) {
    this.targets = [target(size), target(size)]
    this.radii = [nearRadius, farRadius]
    G.tShadow0.value = this.targets[0].depthTexture
    G.tShadow1.value = this.targets[1].depthTexture
  }

  /** clear both maps once, so their depth textures exist on the GPU before anything has cast into
   *  them: an unallocated depth texture bound to a sampler2DShadow is an invalid draw, and the sky
   *  is drawn (with the lighting chunk) before the first world lands */
  prime(r: THREE.WebGLRenderer): void {
    const prev = r.getRenderTarget()
    for (const t of this.targets) { r.setRenderTarget(t); r.clear(true, true, false) }
    r.setRenderTarget(prev)
  }

  private fit(i: number, centre: THREE.Vector3, light: THREE.Vector3): void {
    const cam = this.cams[i]
    const r = this.radii[i]
    cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r
    cam.near = 1; cam.far = 6000
    cam.updateProjectionMatrix()
    const up = Math.abs(light.y) > 0.99 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0)
    cam.up.copy(up)
    cam.position.copy(centre).addScaledVector(light, 3000)
    cam.lookAt(centre)
    cam.updateMatrixWorld()
    // snap the centre to whole texels in light space
    const texel = (2 * r) / this.size
    const inv = cam.matrixWorldInverse
    this.tmp.copy(centre).applyMatrix4(inv)
    const dx = Math.round(this.tmp.x / texel) * texel - this.tmp.x
    const dy = Math.round(this.tmp.y / texel) * texel - this.tmp.y
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 0)
    const camUp = new THREE.Vector3().setFromMatrixColumn(cam.matrixWorld, 1)
    cam.position.addScaledVector(right, dx).addScaledVector(camUp, dy)
    cam.updateMatrixWorld()
    const m = i === 0 ? G.uShadowM0.value : G.uShadowM1.value
    m.multiplyMatrices(BIAS, cam.projectionMatrix).multiply(cam.matrixWorldInverse)
  }

  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, light: THREE.Vector3, farEvery = 3): void {
    camera.getWorldDirection(this.fwd)
    this.fwd.y = 0
    this.fwd.normalize()
    const c0 = this.tmp.copy(camera.position).addScaledVector(this.fwd, this.radii[0] * 0.75)
    c0.y = Math.max(0, camera.position.y - 10)
    const prevTarget = renderer.getRenderTarget()
    const prevAuto = renderer.autoClear
    renderer.autoClear = true
    this.fit(0, c0.clone(), light)
    renderer.setRenderTarget(this.targets[0])
    renderer.render(scene, this.cams[0])
    if (this.frame % farEvery === 0) {
      const c1 = this.tmp.copy(camera.position).addScaledVector(this.fwd, this.radii[1] * 0.6)
      c1.y = 120
      this.fit(1, c1.clone(), light)
      renderer.setRenderTarget(this.targets[1])
      renderer.render(scene, this.cams[1])
    }
    this.frame++
    G.uShadowTexel.value.set((2 * this.radii[0]) / this.size, (2 * this.radii[1]) / this.size)
    renderer.setRenderTarget(prevTarget)
    renderer.autoClear = prevAuto
  }

  dispose(): void {
    for (const t of this.targets) { t.depthTexture?.dispose(); t.dispose() }
  }
}
