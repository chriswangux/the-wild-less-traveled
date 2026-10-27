// @vendored _OS/lib/shader-library/index.ts v1.2.0 sha:a4c81de7356f — edit the source, then npm run sync:shaders
/**
 * ChrisOS shader library — barrel. Import chunks from here or from their modules directly
 * (direct imports keep three.js out of bundles that only need GLSL).
 * Source of truth: /Users/chriswang/ChrisOS/_OS/lib/shader-library (see README.md).
 */
export { chunk, compose, closure, glslFloat, type ShaderChunk } from './core'
export { SHADER_LIBRARY_VERSION } from './version'

export { slHash } from './noise/hash'
export { slValue } from './noise/value'
export { slSimplex } from './noise/simplex'
export { slFbm } from './noise/fbm'
export { slWorley } from './noise/worley'
export { slDither } from './noise/dither'

export { slAtmosphere } from './lighting/atmosphere'
export { slBrdf } from './lighting/brdf'
export { slFoliage } from './lighting/foliage'
export { slFog } from './lighting/fog'
export { slShadow } from './lighting/shadow'

export { slTerrain } from './terrain/surface'
export { slHeightfield } from './terrain/heightfield'
export { slWater } from './water/surface'
export { slSSR } from './water/ssr'
export { slWaveSpectrum, lakeSpectrum, SL_WAVE_MAX } from './water/spectrum'
export type { LakeSpectrum, LakeSpectrumOptions } from './water/spectrum'
export { slWind } from './vegetation/wind'
export { slLod } from './vegetation/lod'

export { slTonemap } from './post/tonemap'
export { slBloom } from './post/bloom'
export { slGrade } from './post/grade'
export { slDepth } from './post/depth'
export { slLens } from './post/lens'
export { slBlur } from './post/blur'

export { slHand } from './stylize/hand'
export { slScreen } from './stylize/screen'
export { slEdges } from './stylize/edges'
export { slPaint } from './stylize/paint'

export { FullscreenPass, type FullscreenPassOptions } from './three/fullscreen'
export { patchMaterial, type MaterialPatch, type StagePatch } from './three/patch'
export { AtmosphereLUTs, transmittanceCPU, type AtmosphereUpdate } from './three/atmosphere'
