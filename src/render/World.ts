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
import { Campfire } from '../world/Campfire'
import { Canoe } from '../world/Canoe'
import { Fireside } from '../world/Fireside'
import { TerrainShadow } from './TerrainShadow'
import { FarRanges } from '../world/FarRanges'
import { buildSpecies } from '../world/TreeGen'
import type { BakeRequest, BakeResult, Trail, TrailFeature } from '../world/bake/terrain.worker'
import { TIERS, type Tier } from './tiers'
import type { LodGeom } from './Lod'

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
  /** the campfire: logs and coals in the world, flames/sparks/smoke in its own FX scene (Engine) */
  readonly campfire: Campfire
  /** the canoe pulled up on the shore below the camp (its site is null on a seed with no beach) */
  readonly canoe: Canoe
  readonly fireside: Fireside
  readonly landShadow: TerrainShadow
  readonly far: FarRanges
  readonly fire: THREE.Vector3
  readonly meadow: [number, number, number]
  readonly bakeMs: BakeResult['ms']
  /** the baked trees and rocks (8 floats each), for the camera's trunk and boulder collision */
  readonly trees: Float32Array
  readonly rocks: Float32Array
  /** the hiking trails (trails.ts): named centrelines on the carved ground */
  readonly trails: Trail[]
  /** named places on the trails: junctions, ends, cairns, fords, switchbacks, braids, the clearing */
  readonly trailFeatures: TrailFeature[]
  private readonly trailTex: THREE.DataTexture

  constructor(renderer: THREE.WebGLRenderer, b: BakeResult, readonly seed: number, tier: Tier, geom: LodGeom) {
    this.bakeMs = b.ms
    this.trees = b.trees
    this.rocks = b.rocks
    this.hf = new Heightfield(b)
    G.tHeight.value = this.hf.texture
    G.tEco.value = this.hf.ecoTexture
    G.uWorld.value = this.hf.world
    G.tAO.value = this.hf.aoTexture
    this.trails = b.trails
    this.trailFeatures = b.trailFeatures
    const [tw, th] = b.trailMaskSize
    this.trailTex = new THREE.DataTexture(b.trailMask as Uint8Array<ArrayBuffer>, tw, th, THREE.RGBAFormat, THREE.UnsignedByteType)
    this.trailTex.minFilter = this.trailTex.magFilter = THREE.LinearFilter
    this.trailTex.needsUpdate = true
    G.tTrail.value = this.trailTex
    G.uTrailRect.value.set(...b.trailRect)
    this.landShadow = new TerrainShadow(renderer, this.hf, tier.shadow >= 2048 ? 1024 : 512)
    this.far = new FarRanges(seed)
    this.terrain = new Terrain(this.hf, geom.lod)
    this.forest = new Forest(renderer, buildSpecies(seed), b.trees, { nearRadius: geom.treeNear, band: 14, msaa: false })
    // grass and props are allocated at the richest tier, so a level change only redraws less of them
    this.ground = new Ground(this.hf, b.rocks, b.logs, b.ferns, { grassGrid: TIERS.ultra.grassGrid, grassCell: 0.25, msaa: false, propRadius: TIERS.ultra.propRadius })
    this.ground.setDetail(geom.grassGrid, geom.propRadius)
    this.life = new Life(this.hf, b.meadow, b.fire, seed)
    this.campfire = new Campfire(b.fire, seed)
    this.canoe = new Canoe((x, z) => this.hf.heightAt(x, z), b.fire, b.trails, b.trees, b.rocks, seed)
    this.fire = new THREE.Vector3(...b.fire)
    this.fireside = new Fireside(this.fire, (x, z) => this.hf.heightAt(x, z))
    this.meadow = b.meadow
    G.uFirePos.value.copy(this.fire)

    this.scene.add(this.terrain.mesh, this.forest.group, this.forest.reflectGroup, this.ground.group, this.ground.reflectGroup, this.life.group, this.campfire.group, this.canoe.group, this.far.mesh)
    this.scene.add(this.fireside.group)
    this.shadowScene.add(this.forest.shadowGroup, this.ground.shadowGroup, this.canoe.shadowGroup, this.fireside.shadowGroup)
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

  /** exposure: the frame's (Engine), so the fire's emission can read at every hour */
  update(camera: THREE.PerspectiveCamera, timeOfDay: number, pxHeight: number, exposure = 28): void {
    this.terrain.update(camera)
    this.forest.update(camera)
    this.ground.update(camera)
    this.life.update(timeOfDay, camera, pxHeight)
    this.campfire.update(camera, pxHeight, exposure)
    this.canoe.update(camera)
    this.fireside.update(camera)
  }

  /** a level of detail (Lod.ts): terrain reach, real-tree radius, grass patch and prop reach */
  applyLod(geom: LodGeom): void {
    this.terrain.setLodScale(geom.lod)
    this.forest.setNearRadius(geom.treeNear)
    this.ground.setDetail(geom.grassGrid, geom.propRadius)
  }

  dispose(): void {
    this.terrain.dispose()
    this.forest.dispose()
    this.ground.dispose()
    this.life.dispose()
    this.campfire.dispose()
    this.canoe.dispose()
    this.fireside.dispose()
    this.landShadow.dispose()
    this.far.dispose()
    this.hf.dispose()
    this.trailTex.dispose()
    this.scene.clear()
    this.shadowScene.clear()
  }
}
