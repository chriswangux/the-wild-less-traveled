# The Wild Less Traveled

Chris's pyrography art showcase — "Reverence for Wood." Brand website at thewildlesstraveled.com.

## Stack

- **Three.js** (r170) + TypeScript + Vite (3D landing page)
- **GLSL shaders** via `vite-plugin-glsl`
- No React, no Tailwind — pure Three.js + DOM overlays
- `/wood/` — pyrography gallery (pure TS + CSS, no Three.js)

## Architecture

### 3D Landing (`src/main.ts`)
- `src/terrain/` — procedural terrain generation
- `src/sky/` — sky dome, day/night cycle
- `src/water/` — water plane with reflections
- `src/vegetation/` — trees, grass, procedural flora
- `src/postprocessing/` — EffectComposer pipeline
- `src/ui/` — DOM-based UI controls
- `src/shaders/` — GLSL vertex/fragment shaders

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

## Git & Repos

**Dual-repo setup** — files live in ChrisOS monorepo and are mirrored to a standalone repo.

| Remote | Repo | What it contains |
|--------|------|-----------------|
| `origin` | `chriswangux/chrisOS` | Full monorepo (this dir at `TheWildLessTraveled/`) |
| `twlt` | `chriswangux/the-wild-less-traveled` | Just this project's files at root |

**Save/push sequence:**
```bash
# 1. Push to ChrisOS monorepo
git push origin main

# 2. Mirror this subdirectory to standalone repo
git subtree push --prefix=TheWildLessTraveled twlt main
```

Both pushes should happen whenever saving or shipping TWLT work.

## Deployment

Standalone Vercel project — NOT routed through the `chrisos` Vercel project.

- **Domain**: `thewildlesstraveled.com`
- **Vercel project**: `the-wild-less-traveled` (standalone)
- **Deploy**: `cd TheWildLessTraveled && npx vercel --prod --yes`
- Build command: `tsc && vite build` (runs on Vercel's servers)

## Dev Server

- **Vite port**: 5242 (per `vite.config.ts`)
- **Launch**: `npm run dev`
- **Gallery**: `http://localhost:5242/wood/`

## Visual Design Spec

Location: `_designCenter/style-specs/wood.html` — standalone HTML spec document covering philosophy, colors, typography, motion, cursor, layout, effects, and config. This is the source of truth for the gallery's visual design. Open via `file:///Users/chriswang/ChrisOS/_designCenter/style-specs/wood.html`.

## Notes

- Default theme: light
- DepthTexture constructor requires `(width, height)` args in Three.js r170+
- Touch event listeners need explicit `as TouchEvent` cast for `getTimeFromEvent`
