#!/usr/bin/env node
/**
 * Vendor the ChrisOS shader library into this project.
 *
 * TWLT deploys standalone (Vercel builds only this folder), so it can't import from
 * ../_OS at build time. The source of truth is /Users/chriswang/ChrisOS/_OS/lib/shader-library;
 * this script copies it to src/vendor/shader-library and stamps every file with its origin,
 * the library version and a content hash.
 *
 *   npm run sync:shaders            copy (refuses to overwrite local edits unless --force)
 *   npm run sync:shaders -- --check exit 1 if the vendored copy has drifted from _OS
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const project = resolve(here, '..')
const src = resolve(process.env.SHADER_LIBRARY_SRC ?? join(project, '..', '_OS', 'lib', 'shader-library'))
const dest = join(project, 'src', 'vendor', 'shader-library')
const check = process.argv.includes('--check')
const force = process.argv.includes('--force')
const SKIP = new Set(['test', 'node_modules', '.DS_Store'])

if (!existsSync(src)) {
  if (check) { console.log('sync:shaders — _OS source not present (standalone checkout); vendored copy is authoritative'); process.exit(0) }
  console.error(`sync:shaders — source not found: ${src}`)
  process.exit(1)
}

const version = /SHADER_LIBRARY_VERSION = '([^']+)'/.exec(readFileSync(join(src, 'version.ts'), 'utf8'))?.[1] ?? '0.0.0'

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir).sort()) {
    if (SKIP.has(name)) continue
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p))
    else if (/\.(ts|md)$/.test(name)) out.push(p)
  }
  return out
}

const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 12)
const STAMP = /^\/\/ @vendored .*\n/

function stamped(rel, body) {
  if (rel.endsWith('.md')) return `<!-- @vendored _OS/lib/shader-library/${rel} v${version} sha:${hash(body)} — edit the source, then npm run sync:shaders -->\n${body}`
  return `// @vendored _OS/lib/shader-library/${rel} v${version} sha:${hash(body)} — edit the source, then npm run sync:shaders\n${body}`
}

function unstamp(text) {
  return text.replace(STAMP, '').replace(/^<!-- @vendored .*-->\n/, '')
}

const files = walk(src)
const wanted = new Map(files.map((f) => [relative(src, f), readFileSync(f, 'utf8')]))
const drift = []
const local = []

if (existsSync(dest)) {
  for (const f of walk(dest)) {
    const rel = relative(dest, f)
    if (rel === 'VENDORED.md') continue
    const text = readFileSync(f, 'utf8')
    const body = unstamp(text)
    const stampHash = /sha:([0-9a-f]{12})/.exec(text)?.[1]
    if (stampHash && stampHash !== hash(body)) local.push(rel)
    if (!wanted.has(rel)) drift.push(`extra   ${rel}`)
    else if (wanted.get(rel) !== body) drift.push(`changed ${rel}`)
  }
}
for (const rel of wanted.keys()) if (!existsSync(join(dest, rel))) drift.push(`missing ${rel}`)

if (check) {
  if (drift.length) {
    console.error(`sync:shaders --check — vendored copy differs from _OS (v${version}):\n  ${drift.join('\n  ')}`)
    process.exit(1)
  }
  console.log(`sync:shaders --check — in sync (v${version}, ${wanted.size} files)`)
  process.exit(0)
}

if (local.length && !force) {
  console.error(`sync:shaders — these vendored files were edited in place (hash ≠ stamp):\n  ${local.join('\n  ')}\nPort the edits to _OS/lib/shader-library first, or re-run with --force.`)
  process.exit(1)
}

rmSync(dest, { recursive: true, force: true })
for (const [rel, body] of wanted) {
  const out = join(dest, rel)
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, stamped(rel, body))
}
writeFileSync(join(dest, 'VENDORED.md'), `# Vendored: ChrisOS shader library v${version}

Do not edit files here. The source of truth is \`/Users/chriswang/ChrisOS/_OS/lib/shader-library\`
(see its README for the catalogue and conventions). TWLT deploys standalone, so the library is
copied in rather than imported across the monorepo.

- Update: edit the source, then \`npm run sync:shaders\` in TheWildLessTraveled.
- Drift check: \`npm run sync:shaders -- --check\`.
- Each file's first line records its source path, the library version and a content hash; the
  script refuses to overwrite files whose content no longer matches their stamp.

Files: ${wanted.size}. Synced ${new Date().toISOString().slice(0, 10)}.
`)
console.log(`sync:shaders — vendored v${version}: ${wanted.size} files → ${relative(project, dest)}${drift.length ? ` (${drift.length} changed)` : ''}`)
