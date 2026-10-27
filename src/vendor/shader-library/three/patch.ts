// @vendored _OS/lib/shader-library/three/patch.ts v1.0.0 sha:517914ab05bb — edit the source, then npm run sync:shaders
/**
 * sl: three/patch — inject library chunks and code into a built-in three.js material
 * (MeshStandardMaterial, MeshPhysicalMaterial, …) through onBeforeCompile, safely.
 *
 * Provenance: new. Solves three recurring onBeforeCompile bugs:
 *   1. programs collide in three's cache unless customProgramCacheKey changes with the patch;
 *   2. a `replace` whose anchor no longer exists (three upgrade) fails silently — here it throws
 *      with the anchor and the material name;
 *   3. uniforms must be shared by reference so JS can animate them after compile.
 * Note: Material.clone() drops onBeforeCompile — call patchMaterial on the clone too.
 * Peer dependency: three (anchors verified against r170 shader chunks).
 */
import type * as THREE from 'three'
import { compose, type ShaderChunk } from '../core'

export interface StagePatch {
  /** GLSL placed after `#include <common>` (uniforms, varyings, functions) */
  header?: string
  /** [anchor, replacement] — the replacement may contain `$&` to keep the anchor */
  replace?: ReadonlyArray<readonly [string, string]>
  chunks?: readonly ShaderChunk[]
}

export interface MaterialPatch {
  /** unique per distinct patch source; becomes part of the program cache key */
  key: string
  uniforms?: Record<string, THREE.IUniform>
  defines?: Record<string, string | number | boolean>
  vertex?: StagePatch
  fragment?: StagePatch
}

function applyStage(src: string, stage: StagePatch | undefined, label: string): string {
  if (!stage) return src
  const lib = stage.chunks?.length ? compose(...stage.chunks) : ''
  const header = `${lib}\n${stage.header ?? ''}`
  if (header.trim()) {
    if (!src.includes('#include <common>')) throw new Error(`patchMaterial(${label}): no #include <common> anchor`)
    src = src.replace('#include <common>', `#include <common>\n${header}`)
  }
  for (const [anchor, repl] of stage.replace ?? []) {
    if (!src.includes(anchor)) throw new Error(`patchMaterial(${label}): anchor not found: ${anchor}`)
    src = src.replace(anchor, repl.split('$&').join(anchor))
  }
  return src
}

export function patchMaterial<M extends THREE.Material>(material: M, patch: MaterialPatch): M {
  const label = `${material.name || material.type}:${patch.key}`
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, patch.uniforms ?? {})
    shader.vertexShader = applyStage(shader.vertexShader, patch.vertex, `${label}/vert`)
    shader.fragmentShader = applyStage(shader.fragmentShader, patch.fragment, `${label}/frag`)
  }
  if (patch.defines) {
    const m = material as unknown as { defines?: Record<string, unknown> }
    m.defines = { ...(m.defines ?? {}), ...patch.defines }
  }
  const defKey = JSON.stringify(patch.defines ?? {})
  material.customProgramCacheKey = () => `sl:${patch.key}:${defKey}`
  material.needsUpdate = true
  return material
}
