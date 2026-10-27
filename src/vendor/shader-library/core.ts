// @vendored _OS/lib/shader-library/core.ts v1.2.0 sha:eb81e56af9eb — edit the source, then npm run sync:shaders
/**
 * sl: core — the chunk type and the composer every other module is built on.
 *
 * Provenance: new (ChrisOS shader library, 2026-10).
 * Inputs/uniforms: none. Cost: build time only (string assembly).
 *
 * A chunk is a named GLSL string plus the chunks it calls. `compose()` walks the graph
 * depth-first and emits each chunk once, in dependency order, so a shader states what it
 * needs and never pastes a helper twice (GLSL has no redefinition, and duplicated helpers
 * are also how programs grow past what ANGLE/Metal compiles correctly — see README).
 *
 *   import { compose } from '…/shader-library/core'
 *   import { slFbm2 } from '…/shader-library/noise/fbm'
 *   const frag = compose(slFbm2) + `void main(){ gl_FragColor = vec4(slFbm2(vUv*8.0, 5)); }`
 */

export interface ShaderChunk {
  /** Stable id, `<domain>/<name>`. Shown as a marker comment in composed source. */
  readonly id: string
  /** Chunks whose functions this chunk calls. */
  readonly requires: readonly ShaderChunk[]
  /** The GLSL (ES 3.00) source. Functions and constants use the `sl` prefix. */
  readonly glsl: string
}

export function chunk(id: string, glsl: string, requires: readonly ShaderChunk[] = []): ShaderChunk {
  return Object.freeze({ id, requires: Object.freeze([...requires]), glsl })
}

/** Dependency-ordered, de-duplicated GLSL for the given chunks. */
export function compose(...chunks: readonly ShaderChunk[]): string {
  const seen = new Set<string>()
  const out: string[] = []
  const visit = (c: ShaderChunk, stack: string[]): void => {
    if (seen.has(c.id)) return
    if (stack.includes(c.id)) throw new Error(`shader-library: cycle ${[...stack, c.id].join(' → ')}`)
    for (const r of c.requires) visit(r, [...stack, c.id])
    seen.add(c.id)
    out.push(`// ── sl:${c.id}\n${c.glsl.trim()}\n`)
  }
  for (const c of chunks) visit(c, [])
  return out.join('\n')
}

/** Every chunk id reachable from the given chunks (for cost audits and tests). */
export function closure(...chunks: readonly ShaderChunk[]): string[] {
  const ids = new Set<string>()
  const visit = (c: ShaderChunk): void => {
    if (ids.has(c.id)) return
    ids.add(c.id)
    c.requires.forEach(visit)
  }
  chunks.forEach(visit)
  return [...ids]
}

/** Format a number as a GLSL float literal (always has a decimal point). */
export function glslFloat(v: number): string {
  if (!Number.isFinite(v)) throw new Error(`shader-library: non-finite literal ${v}`)
  const s = String(v)
  return /[.eE]/.test(s) ? s : `${s}.0`
}
