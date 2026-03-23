import * as THREE from 'three'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import type { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js'
import { createFirewatchFogPass } from './FirewatchFogPass'
import { createToneMapPass } from './ToneMapPass'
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
  private toneMapPass: ShaderPass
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

    // HDR EffectComposer — HalfFloat targets preserve values > 1.0 through the chain
    // so bloom and fog operate on full HDR range before tone mapping compresses it
    const hdrTarget = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    })
    this.composer = new EffectComposer(renderer, hdrTarget)

    // Pass 1: Render scene in linear HDR (renderer.toneMapping = NoToneMapping)
    const renderPass = new RenderPass(scene, camera)
    this.composer.addPass(renderPass)

    // Pass 2: Firewatch depth-based color gradient fog (operates in linear HDR)
    this.fogPass = createFirewatchFogPass(this.sceneTarget.depthTexture)
    this.fogPass.uniforms.cameraNear.value = camera.near
    this.fogPass.uniforms.cameraFar.value = camera.far
    this.composer.addPass(this.fogPass)

    // Pass 3: Bloom — extracts real HDR highlights (values > threshold in linear space)
    this.bloomPass = new UnrealBloomPass(
      new THREE.Vector2(w, h),
      0.35,  // strength — slightly higher since we're in linear HDR
      0.5,   // radius
      0.8,   // threshold — catches HDR peaks above 0.8 in linear space
    )
    this.composer.addPass(this.bloomPass)

    // Pass 4: ACES Filmic Tone Mapping — compresses HDR to display range
    // Smooth shoulder roll-off, natural highlight desaturation, warm highlight shift
    this.toneMapPass = createToneMapPass()
    this.composer.addPass(this.toneMapPass)

    // Pass 5: Color grading + vignette + grain (operates on tone-mapped LDR)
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

    // Bloom — slightly stronger during day (catches HDR sun/specular peaks)
    const dayFactor = THREE.MathUtils.smoothstep(sunHeight, -0.1, 0.3)
    this.bloomPass.strength = 0.25 + dayFactor * 0.15

    // Tone mapping — highlight warmth tracks time of day
    // Golden hour: strong warm shift. Day: moderate. Night: cool highlights.
    const sunsetFactor = THREE.MathUtils.smoothstep(sunHeight, -0.05, 0.08)
      * (1 - THREE.MathUtils.smoothstep(sunHeight, 0.08, 0.35))
    const highlightWarmth = dayFactor * 0.4 + sunsetFactor * 0.8 - (1 - dayFactor) * 0.15
    this.toneMapPass.uniforms.highlightWarmth.value = highlightWarmth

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

  get exposure(): number {
    return this.toneMapPass.uniforms.exposure.value
  }

  set exposure(v: number) {
    this.toneMapPass.uniforms.exposure.value = v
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
