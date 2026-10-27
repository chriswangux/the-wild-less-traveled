# Vendored: ChrisOS shader library v1.0.0

Do not edit files here. The source of truth is `/Users/chriswang/ChrisOS/_OS/lib/shader-library`
(see its README for the catalogue and conventions). TWLT deploys standalone, so the library is
copied in rather than imported across the monorepo.

- Update: edit the source, then `npm run sync:shaders` in TheWildLessTraveled.
- Drift check: `npm run sync:shaders -- --check`.
- Each file's first line records its source path, the library version and a content hash; the
  script refuses to overwrite files whose content no longer matches their stamp.

Files: 34. Synced 2026-10-27.
