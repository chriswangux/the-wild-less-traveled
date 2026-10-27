import * as THREE from 'three'
import terrainVert from '../shaders/terrain.vert'
import terrainFrag from '../shaders/terrain.frag'
import { activeQuality } from '../config'
import type { SharedUniforms } from './SceneManager'

const INNER_SIZE = 350
const OUTER_SIZE = 900

export class Terrain {
  inner: THREE.Mesh
  outer: THREE.Mesh

  constructor(uniforms: SharedUniforms) {
    const q = activeQuality

    const makeTerrainMaterial = () => new THREE.ShaderMaterial({
      vertexShader: terrainVert,
      fragmentShader: terrainFrag,
      uniforms: {
        uTime: uniforms.uTime,
        uSunDirection: uniforms.uSunDirection,
        uSunColor: uniforms.uSunColor,
        uSunIntensity: uniforms.uSunIntensity,
        uAmbientColor: uniforms.uAmbientColor,
        uFogColor: uniforms.uFogColor,
        uFogDensity: uniforms.uFogDensity,
        uSeed: uniforms.uSeed,
        uMoonIntensity: uniforms.uMoonIntensity,
      },
    })

    const innerGeo = new THREE.PlaneGeometry(INNER_SIZE, INNER_SIZE, q.terrainInnerSeg, q.terrainInnerSeg)
    innerGeo.rotateX(-Math.PI / 2)
    this.inner = new THREE.Mesh(innerGeo, makeTerrainMaterial())
    this.inner.frustumCulled = false

    const outerGeo = new THREE.PlaneGeometry(OUTER_SIZE, OUTER_SIZE, q.terrainOuterSeg, q.terrainOuterSeg)
    outerGeo.rotateX(-Math.PI / 2)
    this.outer = new THREE.Mesh(outerGeo, makeTerrainMaterial())
    this.outer.frustumCulled = false
    this.outer.renderOrder = -1
  }

  addTo(scene: THREE.Scene) {
    scene.add(this.inner)
    scene.add(this.outer)
  }

  removeFrom(scene: THREE.Scene) {
    scene.remove(this.inner)
    scene.remove(this.outer)
    this.inner.geometry.dispose()
    this.outer.geometry.dispose()
    ;(this.inner.material as THREE.Material).dispose()
    ;(this.outer.material as THREE.Material).dispose()
  }
}
