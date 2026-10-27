# The Wild Less Traveled

Chris's pyrography art showcase — "Reverence for Wood." Brand website at thewildlesstraveled.com.

> Two surfaces in one Vite MPA: a fully procedural 3D nature scene (`/`) and a pyrography gallery (`/wood/`). Plus an iOS-app marketing page (`/app/`) and privacy policy (`/app/privacy/`).

## Stack

- **Three.js** (r170) + TypeScript + Vite (3D landing page)
- **GLSL shaders** via `vite-plugin-glsl`
- No React, no Tailwind — pure Three.js + DOM overlays
- `/wood/` — pyrography gallery (pure TS + CSS, no Three.js)

**Dependencies** (`package.json`):

| Package | Version | Type |
|---|---|---|
| `three` | `^0.170.0` | runtime |
| `@types/three` | `^0.170.0` | dev |
| `typescript` | `^5.7.0` | dev |
| `vite` | `^6.0.0` | dev |
| `vite-plugin-glsl` | `^1.3.0` | dev |

## Architecture

Vite MPA with four HTML entry points (`vite.config.ts:24-31`):

| Entry | URL | Script | Role |
|---|---|---|---|
| `index.html` | `/` | `src/main.ts` | 3D procedural landscape (Three.js) |
| `wood/index.html` | `/wood/` | `src/wood/main.ts` | Pyrography gallery (DOM + canvas) |
| `app/index.html` | `/app/` | inline | iOS app marketing page |
| `app/privacy/index.html` | `/app/privacy/` | inline | Privacy policy |

Top-level dirs:

- `src/` — TypeScript sources (3D + wood gallery)
- `public/` — static assets (favicon, screenshots, gallery images served as `/wood/images/*`)
- `wood/` — gallery HTML entry + image folder (referenced via `vite.config.ts` rollup input)
- `app/` — iOS marketing HTML (self-contained, inline CSS/JS)
- `_docs/` — internal product docs (`architecture.js`, `changelog.js`, `design.js`, `product.js`, `project.js`, `prompts.js`, `index.html`)
- `dist/` — Vite build output (deployed to Vercel)
- `deploy.manifest.json` — standalone-deploy marker
- `.chrisos.json` — port config (`{"ports":{"vite":5242}}`)

### 3D Landing (`src/main.ts`) — procedural world + live looks

Rebuilt 2026-10-27 (the old `SceneManager`/`EffectComposer` landing is archived in
`_iterations/2026-10-26-legacy-landing/`). One generated world is drawn by one engine, then
re-interpreted by one of seven **looks** that swap live with a dissolve.

- `src/world/` — the land, generated from a seed: `Heightfield` (4096 m, lake at the origin, hero
  peak ≈ (180, −1300); hydraulic erosion + eco maps baked off-thread in `bake/terrain.worker.ts`),
  `Terrain` (layered rock strata / scree / meadow / forest litter / snow / shore, `setPass` for
  depth & shadow passes), `Ground` (grass), `Forest` + `TreeGen` (generated conifers and birches,
  impostors beyond `treeNear`), `Life` (a flock, deer, fireflies, the campfire whose light reaches every material), `rng.ts`.
- `src/render/` — `Engine` (frame orchestrator: internal-res HDR target → `Composite` (Hillaire sky LUT,
  stars and moon, cloud deck, the lake as an analytic plane with a planar mirror, aerial perspective,
  valley fog) → `Post` (the look) → canvas; dissolve between looks via `prevFinal`
  → `prevRT`), `sky.ts` (sun/moon, physically based sky, `exposureFor` auto-exposure with partial
  night adaptation), `Shadows`, `CinematicCamera` (authored drift over the south slope + pointer
  parallax; `free` mode = OrbitControls), `tiers.ts` (Low/Medium/High/Ultra + `Governor`, which only
  ever steps down), `World`, `globals.ts`.
- `src/look/` — `looks.ts` (the 7 looks: GLSL post body, per-look params, air/fog multipliers, pass
  flags, cost), `Picker.ts` (right-edge look picker with posters + theme), `design.ts` (Cmd+Shift+D
  controller: base sections + per-look params).
- `src/vendor/shader-library/` — **vendored** copy of `_OS/lib/shader-library/` (noise, lighting,
  terrain, water, vegetation, post, stylize). Never edit it here: edit the library, then
  `npm run sync:shaders` (`-- --check` exits 1 on drift). Each file is stamped with origin, version
  and hash; see `VENDORED.md`.
- `src/scene/DayNightCycle.ts` (time of day, 0 = midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset),
  `src/scene2d/Scene2D.ts` (the 2D view, `V`), `src/ui/` (`Overlay`, `Controls` panel), `src/utils/`.
- Fallbacks: WebGL context loss is handled in `main.ts`; without WebGL2 the poster veil
  (`public/looks/<id>.webp`) stays up. `prefers-reduced-motion` freezes the camera drift.

**The seven looks** (keys `1`–`7`, `[`/`]` to step, `?look=<id>`):

| # | id | Name | Idea |
|---|---|---|---|
| 1 | `naturalist` | Naturalist | Physically lit sky, aerial perspective, mirror lake, AgX |
| 2 | `firewatch` | Lookout | Poster flats: posterised luma, plum→ember print palette |
| 3 | `pyrograph` | Pyrograph | Burned into birch: scorch shading, hot-tip edges, wood grain |
| 4 | `sumi` | Sumi | Ink and wash on rice paper, diluted with distance |
| 5 | `benday` | Ben-Day | Four-plate halftone, slipped register, keyline |
| 6 | `fieldguide` | Field Guide | Watercolour plate, pooled pigment, graphite underdrawing |
| 7 | `topo` | Survey | Moonlit contour sheet, 10 m isolines, lake soundings |

Add a look by adding an entry to `LOOKS` in `looks.ts` (Post auto-declares its param uniforms and
the design controller picks them up), then `npm run posters`.

**Keyboard:** `1`–`7` look · `[` `]` prev/next look · `Shift+1`–`6` time presets · `C` controls ·
`Space` pause time · `R` regenerate · `V` 2D/3D · `Cmd+Shift+D` design controller.

**Agent API — `window.__twlt`:** `looks()`, `look`, `setLook(id, instant?)`, `time`, `setTime(t)`,
`setPaused(b)`, `quality`, `setQuality(tier|'auto')`, `freeze(filmTime|null)`, `info()` (tier, scale,
fps, p50, calls, triangles, geometries/textures/programs, bakeMs…), `regenerate()`, `setView()`,
`ready()`, `engine`.

**QA tools** (`tools/`, all via one headless Chrome from `_OS/lib/headless-chrome/`, dev server on 5242):

| Command | What it does |
|---|---|
| `npm run verify` | every look × dark (dawn, noon, sunset, night) + light sunset → `_design-reviews/after/`; non-blank luma check, 90-frame perf, 20-swap leak check → `verify.json`; prints `VERIFY PASS`/`FAIL` |
| `npm run posters` | per-look poster at its best hour → `public/looks/<id>.webp` (picker + no-WebGL veil) |
| `node tools/closeups.mjs` | terrain / trees / water / sky close-ups per look → `_design-reviews/closeups/` |
| `node tools/shot.mjs --eval '<js>' --tag x` | one screenshot after arbitrary `__twlt` calls |

Review page: `_design-reviews/2026-10-27-twlt-looks.html`.

### Pyrography Gallery (`src/wood/`)
- `main.ts` — orchestrator, renders HTML, init modules
- `gallery.ts` — scroll-driven 3D perspective reveal + hover tilt + dampened scroll
- `cursor.ts` — custom fire orb cursor with ember particles
- `design-panel.ts` — Cmd+Shift+D design controls (layout, gap, perspective, damping, etc.)
- `motion.ts` — scroll reveals, parallax, nav state
- `woodgrain.ts` — procedural canvas wood grain background
- `style.css` — full design system, two layout modes (staggered + grid)
- `wood/index.html` — gallery entry point
- `wood/images/` — pyrography photographs

### Gallery Layout Modes
- **Staggered**: one piece at a time, alternating left/right, info beside card
- **Grid**: 2-column masonry with offset right column, info below cards
- Toggle via nav button or design panel (Cmd+Shift+D)

## Run / Quick Start

```bash
cd /Users/chriswang/ChrisOS/TheWildLessTraveled
npm run dev   # vite on port 5242
```

Scripts (`package.json`):

| Script | Command |
|---|---|
| `npm run dev` | `vite` |
| `npm run build` | `tsc && vite build` |
| `npm run preview` | `vite preview` |
| `npm run sync:shaders` | vendor `_OS/lib/shader-library/` → `src/vendor/shader-library/` (`-- --check` for drift) |
| `npm run verify` | look QA: screenshots, perf, leak check (dev server must be up) |
| `npm run posters` | regenerate `public/looks/*.webp` |

## Ports

- **Vite**: `5242` (`.chrisos.json` → `vite.config.ts:18`, `strictPort: true`)
- Override via `VITE_PORT` env var.

## Environment Variables

`process.env.VITE_PORT` — optional, overrides Vite dev port (`vite.config.ts:18`). No other env vars read by application code (`src/`).

## Data Schemas

No `data/` directory. localStorage only:
- **`twlt-theme`** — `'dark' | 'light' | 'system'`, shared by the gallery (`src/wood/main.ts`) and the landing picker (`src/look/Picker.ts`).
- **`twlt-look`** — the landing's look id (`src/look/Picker.ts`).
- **`twlt-design-params`** — the landing's Cmd+Shift+D values (`src/look/design.ts`).
- **`twlt-design-config`** — the gallery's design panel (`src/wood/`).

No sqlite, no Electron userData, no server-side state.

## API / Tool Surface

No HTTP server, MCP, IPC or WebSocket. The landing exposes `window.__twlt` (see 3D Landing) so agents and the QA tools can drive looks, time, quality and the camera.

## Cross-Project References

| Direction | Project/Path | Relationship | Notes |
|---|---|---|---|
| synced-with | `chriswangux/the-wild-less-traveled` (GitHub) | Standalone repo mirror via `git subtree push --prefix=TheWildLessTraveled twlt main` | Vercel deploys from this standalone repo |
| deployed-through | Vercel project `the-wild-less-traveled` | Standalone Vercel project — NOT routed through `_deploy/chrisos` | Domain `thewildlesstraveled.com` |
| depends-on | `_OS/lib/shader-library/` | Shared GLSL library, **vendored** | Copied into `src/vendor/shader-library/` by `npm run sync:shaders` (standalone Vercel builds cannot reach `../_OS`). TWLT is its first consumer. |
| depends-on | `_OS/lib/headless-chrome/` | QA screenshots | `tools/lib.mjs` launches the one browser `verify`/`posters`/`closeups`/`shot` use. |
| depends-on | `ChrisWangDesign/_iterations/briefs/2026-10-26-twlt-opus-brief.md` | The rebuild brief | Requirements for the procedural world, looks, quality tiers and QA. |

## Design Language

Custom Zenith-aligned palette with `--bg`, `--bg-surface`, `--text-primary`, `--accent`, `--burnt`, `--glass-bg` CSS variables — dark default + `[data-mode="light"]` override (`src/wood/style.css:1-44`). Body font: `'Cormorant Garamond', Georgia, serif`. Headings on `/app/` use `Inter` with its own dark/light token set.

Visual design spec: `_designCenter/style-specs/wood.html` — standalone HTML spec covering philosophy, colors, typography, motion, cursor, layout, effects, config. Source of truth for the gallery's visual design. Open via `file:///Users/chriswang/ChrisOS/_designCenter/style-specs/wood.html`.

## Build / Deploy

Standalone Vercel project — NOT routed through the `chrisos` Vercel project.

- **Domain**: `thewildlesstraveled.com`
- **Vercel project**: `the-wild-less-traveled` (standalone, `deploy.manifest.json`)
- **Deploy command**: `cd TheWildLessTraveled && npx vercel --prod --yes`
- **Build**: `tsc && vite build` → `dist/` (runs on Vercel)
- First deployed: 2026-03-02 · Last updated: 2026-03-04

### Git & Repos

Dual-repo setup — files live in ChrisOS monorepo and are mirrored to a standalone repo.

| Remote | Repo | What it contains |
|---|---|---|
| `origin` | `chriswangux/chrisOS` | Full monorepo (this dir at `TheWildLessTraveled/`) |
| `twlt` | `chriswangux/the-wild-less-traveled` | Just this project's files at root |

**Save/push sequence:**
```bash
git push origin main
git subtree push --prefix=TheWildLessTraveled twlt main
```

Both pushes should happen whenever saving or shipping TWLT work.

## Setup Prerequisites

- **Node**: no `engines` field; Vite 6 + TS 5.7 → Node 20+ recommended.
- **Accounts/keys**: Vercel CLI auth for `chriswangux` team (no API keys consumed at runtime).

## Gotchas

- Default theme: light on `/wood/` (`src/wood/main.ts:18`), dark on `/` (`src/look/Picker.ts`).
- Never edit `src/vendor/shader-library/` — `sync:shaders -- --check` will flag it and the next sync refuses to overwrite.
- Vertex shaders that include `twLighting`/`globals` must prepend `TW_VERT` (`#define TW_VERTEX`), or fragment-only helpers fail to compile there.
- `three` counts a render target's texture only once it is first rendered to: the dissolve's hold target (`prevRT`) appears after the first animated look swap, so leak checks must warm up with one.
- Close-range snow breakup uses rotated two-octave noise: thresholding plain value noise exposes its lattice as square patches.
- DepthTexture constructor requires `(width, height)` args in Three.js r170+.
- Touch event listeners need explicit `as TouchEvent` cast for `getTimeFromEvent`.
- Vite uses `appType: 'mpa'` with `strictPort: true` — port 5242 must be free or dev server fails.
- Deploy is standalone; `/ship` against the monorepo will NOT push this site live. Use `npx vercel --prod --yes` from `TheWildLessTraveled/` after the subtree push.

---

*Project index entry: `id="wild"`, `tier="projects"`, `category="Outdoor & Land"`, `type="app"`*
