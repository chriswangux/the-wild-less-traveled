import * as THREE from 'three'
import waterVert from '../shaders/water.vert'
import waterFrag from '../shaders/water.frag'
import { activeQuality } from '../config'
import type { SharedUniforms } from './SceneManager'

const WATER_LEVEL = 3.0
const WATER_SIZE = 1800

export class Water {
  mesh: THREE.Mesh
  material: THREE.ShaderMaterial

  constructor(uniforms: SharedUniforms) {
    const q = activeQuality
    const geometry = new THREE.PlaneGeometry(WATER_SIZE, WATER_SIZE, q.waterSeg, q.waterSeg)
    geometry.rotateX(-Math.PI / 2)

    this.material = new THREE.ShaderMaterial({
      vertexShader: waterVert,
      fragmentShader: waterFrag,
      uniforms: {
        uTime: uniforms.uTime,
        uSunDirection: uniforms.uSunDirection,
        uSunColor: uniforms.uSunColor,
        uSunIntensity: uniforms.uSunIntensity,
        uAmbientColor: uniforms.uAmbientColor,
        uFogColor: uniforms.uFogColor,
        uFogDensity: uniforms.uFogDensity,
        uTimeOfDay: uniforms.uTimeOfDay,
        uMoonIntensity: uniforms.uMoonIntensity,
      },
      transparent: true,
      depthWrite: true,
    })

    this.mesh = new THREE.Mesh(geometry, this.material)
    this.mesh.position.y = WATER_LEVEL
    this.mesh.frustumCulled = false
  }

  addTo(scene: THREE.Scene) {
    scene.add(this.mesh)
  }

  removeFrom(scene: THREE.Scene) {
    scene.remove(this.mesh)
    this.mesh.geometry.dispose()
    this.material.dispose()
  }
}

export { WATER_LEVEL }
