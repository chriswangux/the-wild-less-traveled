/**
 * The procedural world: bakes the land off the main thread, then builds terrain, forest, ground
 * cover and life on top of it. One seed in, one deterministic valley out.
 *
 * Three scenes share the same objects through visibility, never copies:
 *   - main: terrain + forest + ground + life
 *   - mirror (the lake's planar reflection): terrain + the cheap reflect groups
 *   - shadow: forest + ground depth-only meshes (the land shadows itself through `TerrainShadow`,
 *     a horizon map marched in the field, so grazing light never stair-steps across the slopes)
 */
import * as THREE from 'three'
import { G } from './globals'
import { Heightfield } from '../world/Heightfield'
import { Terrain } from '../world/Terrain'
import { Forest } from '../world/Forest'
import { Ground } from '../world/Ground'
import { Life } from '../world/Life'
import { TerrainShadow } from './TerrainShadow'
import { FarRanges } from '../world/FarRanges'
import { buildSpecies } from '../world/TreeGen'
import type { BakeRequest, BakeResult } from '../world/bake/terrain.worker'
import type { Tier } from './tiers'

export interface BakeSpec { res: number; eRes: number; droplets: number; treeSpacing: number }

export function bake(seed: number, spec: BakeSpec): Promise<BakeResult> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('../world/bake/terrain.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<BakeResult>) => { w.terminate(); resolve(e.data) }
    w.onerror = (e) => { w.terminate(); reject(e) }
    const req: BakeRequest = { seed, world: 4096, ...spec }
    w.postMessage(req)
  })
}

export class World {
  readonly scene = new THREE.Scene()
  readonly shadowScene = new THREE.Scene()
  readonly hf: Heightfield
  readonly terrain: Terrain
  readonly forest: Forest
  readonly ground: Ground
  readonly life: Life
  readonly landShadow: TerrainShadow
  readonly far: FarRanges
  readonly fire: THREE.Vector3
  readonly meadow: [number, number, number]
  readonly bakeMs: BakeResult['ms']

  constructor(renderer: THREE.WebGLRenderer, b: BakeResult, readonly seed: number, tier: Tier) {
    this.bakeMs = b.ms
    this.hf = new Heightfield(b)
    G.tHeight.value = this.hf.texture
    G.tEco.value = this.hf.ecoTexture
    G.uWorld.value = this.hf.world
    G.tAO.value = this.hf.aoTexture
    this.landShadow = new TerrainShadow(renderer, this.hf, tier.shadow >= 2048 ? 1024 : 512)
    this.far = new FarRanges(seed)
    this.terrain = new Terrain(this.hf, tier.lod)
    this.forest = new Forest(renderer, buildSpecies(seed), b.trees, { nearRadius: tier.treeNear, band: 14, msaa: false })
    this.ground = new Ground(this.hf, b.rocks, b.logs, b.ferns, { grassGrid: tier.grassGrid, grassCell: 0.25, msaa: false, propRadius: tier.propRadius })
    this.life = new Life(this.hf, b.meadow, b.fire, seed)
    this.fire = new THREE.Vector3(...b.fire)
    this.meadow = b.meadow
    G.uFirePos.value.copy(this.fire)

    this.scene.add(this.terrain.mesh, this.forest.group, this.forest.reflectGroup, this.ground.group, this.ground.reflectGroup, this.life.group, this.far.mesh)
    this.shadowScene.add(this.forest.shadowGroup, this.ground.shadowGroup)
    this.scene.matrixWorldAutoUpdate = true
    this.setPass('main')
  }

  heightAt(x: number, z: number): number {
    return this.hf.heightAt(x, z)
  }

  /** which objects draw: the full world, or the lake's cheaper reflection */
  setPass(pass: 'main' | 'mirror'): void {
    const main = pass === 'main'
    this.forest.group.visible = main
    this.ground.group.visible = main
    this.life.group.visible = main
    this.forest.reflectGroup.visible = !main
    this.ground.reflectGroup.visible = !main
    this.terrain.setPass(main)
  }

  /** march the land's own shadow toward whichever light is up (cheap no-op while it holds still) */
  updateLight(renderer: THREE.WebGLRenderer, light: THREE.Vector3): void {
    this.landShadow.update(renderer, light)
  }

  update(camera: THREE.PerspectiveCamera, timeOfDay: number, pxHeight: number): void {
    this.terrain.update(camera)
    this.forest.update(camera)
    this.ground.update(camera)
    this.life.update(timeOfDay, camera, pxHeight)
  }

  setTier(tier: Tier): void {
    this.forest.setNearRadius(tier.treeNear)
  }

  dispose(): void {
    this.terrain.dispose()
    this.forest.dispose()
    this.ground.dispose()
    this.life.dispose()
    this.landShadow.dispose()
    this.far.dispose()
    this.hf.dispose()
    this.scene.clear()
    this.shadowScene.clear()
  }
}
