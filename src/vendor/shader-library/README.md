<!-- @vendored _OS/lib/shader-library/README.md v1.2.0 sha:82e59069f173 — edit the source, then npm run sync:shaders -->
---
id: shader-library
name: ChrisOS Shader Library
domain: graphics
status: active
summary: "Composable GLSL ES 3.00 chunks (noise, Hillaire sky + aerial perspective, BRDF/foliage, terrain, water, wind, post, NPR stylization) with a dependency-aware composer and three.js helpers; vendored into standalone projects."
adoption:
  - project: TheWildLessTraveled
    variant: vendored
    dir: TheWildLessTraveled/src/vendor/shader-library
    notes: "Copied + stamped by npm run sync:shaders; landing (/) world and all art directions"
related:
  - headless-chrome
  - zenith-design-tokens
---

# ChrisOS Shader Library

Reusable, documented GLSL for real-time 3D on the web — procedural modeling, texturing,
shading, lighting and stylization. One source of truth here; projects that deploy standalone
**vendor** it (copy + stamp) instead of importing across the monorepo.

- **Version:** see `version.ts` (semver; bump minor for new chunks, major for signature changes).
- **First consumer:** The Wild Less Traveled (`TheWildLessTraveled/src/vendor/shader-library`,
  synced by `npm run sync:shaders`).
- **Language:** GLSL ES 3.00 (WebGL2). Works in three.js `ShaderMaterial` (three ≥ r163 adds
  `#version 300 es` for you) and inside `onBeforeCompile` patches.

## Using it

```ts
import { compose } from '…/shader-library/core'
import { slFbm } from '…/shader-library/noise/fbm'
import { slTonemap } from '…/shader-library/post/tonemap'

const frag = compose(slFbm, slTonemap) + /* glsl */ `
  varying vec2 vUv;
  void main() { gl_FragColor = vec4(slAgX(vec3(slFbm2(vUv * 8.0, 5)) * 2.0, 0.0), 1.0); }`
```

`compose()` walks each chunk's `requires`, emits every helper exactly once in dependency order
with a `// ── sl:<id>` marker, and throws on cycles. Compose **only what a shader calls**.

three.js helpers (`three/`): `FullscreenPass` (one triangle, composed fragment), `patchMaterial`
(onBeforeCompile with a correct `customProgramCacheKey` and anchors that throw when missing),
`AtmosphereLUTs` (bakes the sky LUTs; `sunColor()` gives JS the same transmittance as the GPU).

## Conventions

| Rule | Why |
|---|---|
| Functions `slName`, internal helpers `sl_name`, constants `SL_NAME` | no collisions with three's chunks or project code |
| No three.js identifiers inside GLSL; samplers/matrices are arguments | works in any host, several LUTs per program |
| Every module header states provenance, units, inputs/uniforms, cost, output range | reviewable, attributable, budgetable |
| Linear HDR in; tonemap (`post/tonemap`) once, at the end; grade after tonemap | consistent colour pipeline |
| Units: metres in world space, CSS px for screen-space stylization (pass `gl_FragCoord.xy / dpr`) | marks keep their size across DPR |
| Loops have constant bounds with an early `break` | GLSL ES loop rules; ANGLE friendliness |

## Catalogue

| Module | Exports (GLSL) | Notes |
|---|---|---|
| `noise/hash` | slHash11/12/13/22/32/33, slPcg3d, slHashPcg3 | Hoskins hash-without-sine; PCG3D (Jarzynski & Olano 2020) |
| `noise/value` | slValueNoise2/3, slValueNoiseD2 (analytic gradient), slValueNoise3x3 | quintic; D2 feeds eroded FBM |
| `noise/simplex` | slSimplex3, slCurl3 | Gustavson/McEwan (MIT) |
| `noise/fbm` | slFbm2/3, slFbmEroded2, slRidged2, slWarp2 | rotated octaves; IQ derivative damping |
| `noise/worley` | slWorley2 (F1, F2, id), slWorley3 | cells, stones, rings |
| `noise/dither` | slIGN, slIGNFrame, slBayer4, slTriDither | Jimenez IGN; triangular-PDF dither |
| `lighting/atmosphere` | slTransmittanceLutPixel, slMultiScatterLutPixel, slSkyViewLutPixel, slSampleSkyView, slAerialPerspective, slMiePhase, slRayleighPhase … | Hillaire EGSR 2020 |
| `lighting/brdf` | slD_GGX, slV_SmithGGXCorrelated, slF_Schlick, slSpecGGX, slDiffuseBurley, slEnvBRDFApprox | Filament conventions |
| `lighting/foliage` | slWrapDiffuse, slTranslucency, slSheen, slFaceForward | thin-leaf transmission (Barré-Brisebois) |
| `lighting/fog` | slHeightFog (analytic exponential), slHG, slHazePhase | Quílez closed form |
| `lighting/shadow` | slShadowPCF (Vogel disc, sampler2DShadow), slVogel, slShadowBias | |
| `terrain/heightfield` | slHeightBilinear, slHeightNormal, slFieldBilinear | texel-centre convention shared with CPU |
| `terrain/surface` | slTriplanarWeights, slStrata, slHeightBlend, slSlope, slBand, slNorthness | layered materials |
| `water/surface` | slWaterNormal, slWaterTransmittance, slFresnelWater, slSunGlitter, slShoreFoam, slFishRings | |
| `water/spectrum` | slWaveSurface, slWaveHeight, slWaveAA, slWaveFootprintMin, slWaveCaustic, slWindPatches, slShoreLap; CPU `lakeSpectrum()` | fetch-limited JONSWAP + capillary dispersion + residual swell, Mitsuyasu spreading floored for short-crested lake waves, Cox–Munk slope; per-wave LEAN-style AA against the pixel's exact footprint Jacobian (v1.2.0) |
| `water/ssr` | slSSR, slProjectUv (host defines `SL_SSR_VIEWZ(uv)`) | view-space march + binary refine |
| `vegetation/wind` | slWind, slGust | trunk sway / branch / leaf flutter (Sousa, Crysis) |
| `vegetation/lod` | slLodKeep, slImpostorRing | dithered cross-fade, octahedral-ish impostor views |
| `post/tonemap` | slAcesFitted, slAgX, slNeutral, slLinearToSRGB, slSRGBToLinear, slLuma | |
| `post/bloom` | slBloomDown13 (Karis), slBloomUpTent, slBloomPrefilter | Jimenez 2014 |
| `post/grade` | slContrastS, slLiftGain, slSaturation, slWhiteBalance, slSplitTone, slVignette, slGrain | grade ported from Look Dev by Opus 5.5 |
| `post/depth` | slLinearizeDepth, slViewPos, slWorldPos, slViewRay, slNormalFromDepth | |
| `post/lens` | slGodRays, slChromatic, slSanitizeHDR | NaN guard from Look Dev |
| `post/blur` | slGauss9, slKawaseDown/Up | |
| `stylize/hand` | slHatchCluster, slPenHand, slContourInk, slInkLevel, slPaperTooth | ported from Look Dev HumanStyler |
| `stylize/screen` | slHalftone, slRule, slCMYK, slBenDay, slMisregister | halftone/rule/CMYK from Look Dev |
| `stylize/edges` | slDepthEdge (log depth), slNormalEdge, slKuwahara | |
| `stylize/paint` | slPigmentDensity, slGranulation, slEdgeDarken, slToonRamp, slPosterize, slPalette4, slPaper | Bousseau 2006, MNPR |

## Provenance

| Source | Used in | Licence / note |
|---|---|---|
| Look Dev by Opus 5.5 (`copilot-chief-of-staff/product-film/.../Look Dev by Opus 5.5`) | post/grade, post/lens (HDR guard), stylize/hand, stylize/screen | ChrisOS-internal; ported with attribution |
| Hillaire, EGSR 2020 | lighting/atmosphere, three/atmosphere | paper; new implementation |
| Stephen Hill ACES fit; Wrensch AgX; Khronos PBR Neutral | post/tonemap | MIT / spec |
| Gustavson & McEwan simplex | noise/simplex | MIT |
| Dave Hoskins hash-without-sine | noise/hash | MIT |
| Inigo Quílez (eroded FBM, analytic fog, value-noise derivatives) | noise/fbm, noise/value, lighting/fog | techniques, re-derived |
| Jimenez (IGN, bloom) | noise/dither, post/bloom | techniques |
| Hasselmann et al. 1973 (JONSWAP); Cox & Munk 1954; Olano & Baker 2010 (LEAN); Tessendorf 2001 | water/spectrum | papers; new implementation |
| Filament (Google) BRDF conventions | lighting/brdf | Apache-2.0 docs, re-derived |

## Gotchas

- **ANGLE/Metal silent miscompile.** Programs with many noise families × octaves can compile
  "successfully" on macOS Chrome and render a flat grey wash. Compose only the helpers a
  shader calls; share one `slPenHand` across ink families; keep FBM octaves ≤ 6 in fragment
  shaders that also do lighting.
- **onBeforeCompile cache collisions.** Every patch must change `customProgramCacheKey`;
  `patchMaterial` does it. `Material.clone()` drops the patch.
- **Texel centres.** `terrain/heightfield` samples at `(xz/worldSize + 0.5) * res − 0.5`; CPU
  height lookups must use the same convention or objects float/sink by half a texel.
- **Half-float LUTs.** Atmosphere LUTs need `HalfFloatType` + linear filtering (WebGL2 core).
- **Night.** The sky model returns black when the sun is below the horizon; add moon/stars on top.
- **Backticks.** Chunks are TS template literals: a backtick inside a GLSL comment ends the string.

## Adding a chunk

1. `chunk('<domain>/<name>', glsl, [requires…])` in a new module, with the header block.
2. Export it from `index.ts`; add a catalogue row and provenance.
3. Run the compile check: `node test/compile-check.mjs` (compiles every chunk in headless
   Chrome WebGL2 via `_OS/lib/headless-chrome`).
4. Bump `version.ts`; consumers run their sync script.
