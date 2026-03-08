import * as THREE from 'three'
import { DayNightCycle } from './DayNightCycle'
import { Sky } from './Sky'
import { Terrain } from './Terrain'
import { Water } from './Water'
import { Forest } from './Forest'
import { Mountains } from './Mountains'
import { Atmosphere } from './Atmosphere'
import { CameraController } from './Camera'
import { Wildlife } from './Wildlife'
import { setQuality } from '../config'

export interface SharedUniforms {
  uTime: { value: number }
  uTimeOfDay: { value: number }
  uSunDirection: { value: THREE.Vector3 }
  uSunColor: { value: THREE.Color }
  uSunIntensity: { value: number }
  uAmbientColor: { value: THREE.Color }
  uFogColor: { value: THREE.Color }
  uFogDensity: { value: number }
  uSeed: { value: number }
  uMoonIntensity: { value: number }
}

export class SceneManager {
  scene: THREE.Scene
  cameraController: CameraController
  dayNight: DayNightCycle
  sky!: Sky
  terrain!: Terrain
  water!: Water
  forest!: Forest
  mountains!: Mountains
  atmosphere!: Atmosphere
  wildlife!: Wildlife

  uniforms: SharedUniforms

  private elapsedTime = 0
  private canvas: HTMLCanvasElement

  exposure = 1.0
  fogDensityMultiplier = 1.0
  moonIntensityMultiplier = 1.0
  moonScale = 1.0
  seed = 0

  constructor(aspect: number, canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.scene = new THREE.Scene()

    this.uniforms = {
      uTime: { value: 0 },
      uTimeOfDay: { value: 0.5 },
      uSunDirection: { value: new THREE.Vector3(0.5, 0.3, 0.2).normalize() },
      uSunColor: { value: new THREE.Color(1, 0.9, 0.7) },
      uSunIntensity: { value: 0.5 },
      uAmbientColor: { value: new THREE.Color(0.2, 0.2, 0.3) },
      uFogColor: { value: new THREE.Color(0.25, 0.12, 0.1) },
      uFogDensity: { value: 0.005 },
      uSeed: { value: 0 },
      uMoonIntensity: { value: 1.0 },
    }

    this.dayNight = new DayNightCycle()
    this.cameraController = new CameraController(aspect, canvas)

    // Build scene systems at current quality
    this.buildSystems()

    // Sun light
    const sunLight = new THREE.DirectionalLight(0xffffff, 0.5)
    sunLight.position.set(50, 100, 30)
    this.scene.add(sunLight)
    this.scene.add(sunLight.target)
  }

  private buildSystems() {
    this.sky = new Sky(this.uniforms)
    this.terrain = new Terrain(this.uniforms)
    this.water = new Water(this.uniforms)
    this.forest = new Forest(this.uniforms)
    this.mountains = new Mountains(this.uniforms)
    this.atmosphere = new Atmosphere(this.uniforms)
    this.wildlife = new Wildlife(this.uniforms)

    this.sky.addTo(this.scene)
    this.terrain.addTo(this.scene)
    this.water.addTo(this.scene)
    this.forest.addTo(this.scene)
    this.mountains.addTo(this.scene)
    this.atmosphere.addTo(this.scene)
    this.wildlife.addTo(this.scene)
  }

  private removeSystems() {
    this.sky.removeFrom(this.scene)
    this.terrain.removeFrom(this.scene)
    this.water.removeFrom(this.scene)
    this.forest.removeFrom(this.scene)
    this.mountains.removeFrom(this.scene)
    this.atmosphere.removeFrom(this.scene)
    this.wildlife.removeFrom(this.scene)
  }

  /** Rebuild all geometry at a new quality level */
  setQualityAndRebuild(key: string) {
    setQuality(key)
    this.removeSystems()
    this.buildSystems()
  }

  /** Regenerate landscape with a new random seed */
  regenerate() {
    this.seed = Math.random() * 1000
    this.uniforms.uSeed.value = this.seed
    this.removeSystems()
    this.buildSystems()
  }

  update(dt: number) {
    this.elapsedTime += dt
    this.dayNight.update(dt)

    const colors = this.dayNight.colors
    this.uniforms.uTime.value = this.elapsedTime
    this.uniforms.uTimeOfDay.value = this.dayNight.timeOfDay
    this.uniforms.uSunDirection.value.copy(this.dayNight.sunDirection)
    this.uniforms.uSunColor.value.copy(colors.sunColor)
    this.uniforms.uSunIntensity.value = colors.sunIntensity
    this.uniforms.uAmbientColor.value.copy(colors.ambientColor)
    this.uniforms.uFogColor.value.copy(colors.fogColor)
    this.uniforms.uFogDensity.value = colors.fogDensity * this.fogDensityMultiplier
    this.uniforms.uMoonIntensity.value = this.moonIntensityMultiplier

    this.sky.update(this.dayNight.sunDirection, this.cameraController.camera, this.moonScale)
    this.atmosphere.update(dt, this.elapsedTime, this.dayNight.timeOfDay, colors.sunIntensity)
    this.cameraController.update(dt)
    this.wildlife.update(dt, this.dayNight.timeOfDay)
  }

  resize(aspect: number) {
    this.cameraController.resize(aspect)
  }

  dispose() {
    this.cameraController.dispose()
    this.removeSystems()
  }
}
