import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import type { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { createFirewatchFogPass } from './FirewatchFogPass'
import { createColorGradePass } from './ColorGradePass'
import type { SharedUniforms } from '../scene/SceneManager'

export class PostProcessing {
  private renderer: THREE.WebGLRenderer
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera

  // Separate render target for reliable depth capture
  private sceneTarget: THREE.WebGLRenderTarget

  private composer: EffectComposer
  private fogPass: ShaderPass
  private bloomPass: UnrealBloomPass
  private colorGradePass: ShaderPass

  constructor(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
  ) {
    this.renderer = renderer
    this.scene = scene
    this.camera = camera

    const size = renderer.getSize(new THREE.Vector2())
    const pixelRatio = renderer.getPixelRatio()
    const w = Math.floor(size.x * pixelRatio)
    const h = Math.floor(size.y * pixelRatio)

    // Scene render target with depth texture — rendered separately from EffectComposer
    // to guarantee the depth texture is populated (EffectComposer's internal buffer
    // swapping can lose the depth attachment)
    this.sceneTarget = new THREE.WebGLRenderTarget(w, h)
    this.sceneTarget.depthTexture = new THREE.DepthTexture(w, h)
    this.sceneTarget.depthTexture.type = THREE.UnsignedShortType

    // Standard EffectComposer (creates its own internal buffers)
    this.composer = new EffectComposer(renderer)

    // Pass 1: Render the scene (to composer's internal buffer for color)
    const renderPass = new RenderPass(scene, camera)
    this.composer.addPass(renderPass)

    // Pass 2: Firewatch depth-based color gradient fog
    // Reads color from composer chain (tDiffuse), depth from our separate sceneTarget
    this.fogPass = createFirewatchFogPass(this.sceneTarget.depthTexture)
    this.fogPass.uniforms.cameraNear.value = camera.near
    this.fogPass.uniforms.cameraFar.value = camera.far
    this.composer.addPass(this.fogPass)

    // Pass 3: Subtle bloom — sun glow, star shimmer, specular highlights
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(w, h),
      0.3,   // strength
      0.5,   // radius
      0.85,  // threshold
    )
    this.composer.addPass(this.bloomPass)

    // Pass 4: Color grading + vignette (always last)
    this.colorGradePass = createColorGradePass()
    this.composer.addPass(this.colorGradePass)
  }

  /** Sync pass uniforms with the current scene state */
  update(uniforms: SharedUniforms, elapsedTime: number) {
    const sunDir = uniforms.uSunDirection.value
    const sunHeight = sunDir.y

    // Fog pass
    this.fogPass.uniforms.uSunDirection.value.copy(sunDir)

    // Reduce fog slightly at night so stars are visible
    const nightReduction = Math.max(0, 1 - sunHeight * 2) * 0.15
    this.fogPass.uniforms.fogIntensity.value = 0.8 - nightReduction

    // Bloom — reduce at night (no harsh bloom in darkness)
    const dayFactor = THREE.MathUtils.smoothstep(sunHeight, -0.1, 0.3)
    this.bloomPass.strength = 0.2 + dayFactor * 0.15

    // Color grade
    this.colorGradePass.uniforms.uSunDirection.value.copy(sunDir)
    this.colorGradePass.uniforms.uTime.value = elapsedTime
  }

  render() {
    // Step 1: Render scene to our separate depth-enabled target
    // This guarantees the depth texture is properly populated
    this.renderer.setRenderTarget(this.sceneTarget)
    this.renderer.clear()
    this.renderer.render(this.scene, this.camera)
    this.renderer.setRenderTarget(null)

    // Step 2: Run the EffectComposer (RenderPass re-renders scene for color,
    // fog pass reads depth from sceneTarget)
    this.composer.render()
  }

  resize(w: number, h: number) {
    // Scene target needs physical pixel dimensions
    const pr = this.renderer.getPixelRatio()
    this.sceneTarget.setSize(Math.floor(w * pr), Math.floor(h * pr))
    // EffectComposer.setSize applies pixelRatio internally
    this.composer.setSize(w, h)
  }

  get grainAmount(): number {
    return this.colorGradePass.uniforms.grainAmount.value
  }

  set grainAmount(v: number) {
    this.colorGradePass.uniforms.grainAmount.value = v
  }

  dispose() {
    this.sceneTarget.dispose()
    this.sceneTarget.depthTexture!.dispose()
    this.composer.dispose()
  }
}
