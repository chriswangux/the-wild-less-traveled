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

### 3D Landing (`src/main.ts`)
Single canvas + secondary 2D canvas overlay. Pipeline: `SceneManager` → `PostProcessing` (HDR-aware tone-mapping pass after bloom) → `Scene2D` (DOM-canvas, day/night-aware), `Overlay`, `Controls`.

- `src/scene/` — `SceneManager`, `Camera`, `Atmosphere`, `DayNightCycle`, `Sky`, `Mountains`, `Terrain`, `Forest`, `Water`, `Wildlife`
- `src/scene2d/Scene2D.ts` — 2D overlay
- `src/postprocessing/` — `PostProcessing.ts` (EffectComposer), `ColorGradePass`, `FirewatchFogPass`, `ToneMapPass`
- `src/shaders/` — GLSL pairs: `clouds`, `mountain`, `sky`, `stars`, `terrain`, `tree`, `water`, plus `colorgrade.frag`, `fog.frag`, `tonemap.frag`, `glsl.d.ts`, `lib/`
- `src/ui/` — `Overlay.ts`, `Controls.ts` (DOM-based UI)
- `src/utils/` — `math.ts`, `noise.ts`
- `src/config.ts`, `src/style.css`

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

## Ports

- **Vite**: `5242` (`.chrisos.json` → `vite.config.ts:18`, `strictPort: true`)
- Override via `VITE_PORT` env var.

## Environment Variables

`process.env.VITE_PORT` — optional, overrides Vite dev port (`vite.config.ts:18`). No other env vars read by application code (`src/`).

## Data Schemas

No `data/` directory, no localStorage persistence beyond a single theme key:
- **`localStorage['twlt-theme']`** — `'dark' | 'light' | 'system'` (`src/wood/main.ts:18-26`).

No sqlite, no Electron userData, no server-side state.

## API / Tool Surface

No external interface — UI only. No HTTP server, no MCP, no Electron IPC, no WebSocket.

## Cross-Project References

| Direction | Project/Path | Relationship | Notes |
|---|---|---|---|
| synced-with | `chriswangux/the-wild-less-traveled` (GitHub) | Standalone repo mirror via `git subtree push --prefix=TheWildLessTraveled twlt main` | Vercel deploys from this standalone repo |
| deployed-through | Vercel project `the-wild-less-traveled` | Standalone Vercel project — NOT routed through `_deploy/chrisos` | Domain `thewildlesstraveled.com` |

No imports from `_OS/lib/*`. No other ChrisOS project depends on this one.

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

- Default theme: light (`src/wood/main.ts:18`).
- DepthTexture constructor requires `(width, height)` args in Three.js r170+.
- Touch event listeners need explicit `as TouchEvent` cast for `getTimeFromEvent`.
- Vite uses `appType: 'mpa'` with `strictPort: true` — port 5242 must be free or dev server fails.
- Deploy is standalone; `/ship` against the monorepo will NOT push this site live. Use `npx vercel --prod --yes` from `TheWildLessTraveled/` after the subtree push.

---

*Project index entry: `id="wild"`, `tier="projects"`, `category="Outdoor & Land"`, `type="app"`*
