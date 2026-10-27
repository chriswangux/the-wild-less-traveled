# Iterations archive

Every landing, look or pipeline that gets superseded lands here instead of being deleted, so it
can be restored. Tracked in git; not served by Vite (outside `src/` and `public/`).

Rule: before replacing anything that renders meaningfully differently, copy it to
`_iterations/YYYY-MM-DD-<what>/` and add a row below.

| Folder | What it is | Why it was set aside | Restore |
|---|---|---|---|
| `2026-10-26-legacy-landing/` | The original 3D landing: `SceneManager` (heightmap terrain, cone forest, Firewatch fog, sky/stars/clouds/water shaders), `EffectComposer` post (fog → bloom → tonemap → grade), `config.ts` quality presets, and the `Overlay`/`Controls` UI as they were. `before/` holds its screenshots (midday, sunset, dusk, night, dawn, morning, 2D). | Replaced on 2026-10-27 by the procedural world (`src/world/`), the shared shader library (`src/vendor/shader-library/`) and the live look system (`src/look/`). | Copy `src/*` back over `src/` (main.ts, config.ts, scene/, shaders/, postprocessing/, ui/, style.css) and `index.html`. `src/scene2d/` was not changed. |
