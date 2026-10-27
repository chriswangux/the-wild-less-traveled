/**
 * The lake's uniforms — written by Water.ts, read by the atmosphere composite (Composite.ts).
 * Kept in their own module so the composite and the water code never import each other.
 */
import * as THREE from 'three'
import { SL_WAVE_MAX } from '../../vendor/shader-library/water/spectrum'

const blankLake = new THREE.DataTexture(new Uint16Array([0x6400, 0x6400, 0, 0]), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType)
blankLake.needsUpdate = true

export const WU = {
  uSlWaveA: { value: new Float32Array(SL_WAVE_MAX * 4) },
  uSlWaveB: { value: new Float32Array(SL_WAVE_MAX * 4) },
  uSlWaveC: { value: new Float32Array(SL_WAVE_MAX * 4) },
  /** the lake map (lakeMap.ts) and its world rect (minX, minZ, sizeX, sizeZ) */
  tLake: { value: blankLake as THREE.Texture },
  uLakeRect: { value: new THREE.Vector4(-1, -1, 2, 2) },
  /** (height ×, chop, ripple ×, calm) */
  uWaterA: { value: new THREE.Vector4(1, 1, 1, 0.5) },
  /** (gust, blur ×, clarity ×, foam ×) */
  uWaterB: { value: new THREE.Vector4(0.6, 1, 1, 1) },
  /** (glitter ×, lapping ×, wind m/s, reference fetch m) */
  uWaterC: { value: new THREE.Vector4(1, 1, 2, 600) },
  /** (waves, march waves, march distance m, reflection taps) */
  uWaterQ: { value: new THREE.Vector4(28, 12, 110, 5) },
  /** (crest bound m — the band the surface can occupy, caustic waves, lap height m, 0) */
  uWaterD: { value: new THREE.Vector4(0.1, 8, 0.05, 0) },
  /** the mirror with its far leg of air already applied (premultiplied, mip-mapped) */
  tMirrorLit: { value: null as THREE.Texture | null },
  /** mirror target size, px */
  uMirRes: { value: new THREE.Vector2(2, 2) },
  /** the main camera's view-projection, to find where a refracted ray meets the lakebed on screen */
  uCamVP: { value: new THREE.Matrix4() },
}
