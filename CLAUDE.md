# The Wild Less Traveled

Fully procedural 3D nature scene — terrain, forest, water, sky with continuous day/night cycle. Chris's brand website.

## Stack

- **Three.js** (r170) + TypeScript + Vite
- **GLSL shaders** via `vite-plugin-glsl`
- No React, no Tailwind — pure Three.js + DOM overlays

## Architecture

- `src/main.ts` — entry point, scene bootstrap
- `src/terrain/` — procedural terrain generation
- `src/sky/` — sky dome, day/night cycle
- `src/water/` — water plane with reflections
- `src/vegetation/` — trees, grass, procedural flora
- `src/postprocessing/` — EffectComposer pipeline (film grain, depth of field, etc.)
- `src/ui/` — DOM-based UI controls (clock, settings panel)
- `src/shaders/` — GLSL vertex/fragment shaders

## Deployment

Standalone project — NOT routed through the `chrisos` Vercel project. Has a `deploy.manifest.json` for documentation but is not managed by the unified deploy system.

- **Domain**: `thewildlesstraveled.com`
- **Vercel project**: `the-wild-less-traveled` (standalone)
- **Deploy**: `cd TheWildLessTraveled && npx vercel --prod --yes`
- Build command: `tsc && vite build` (runs on Vercel's servers)
- **Deploy system docs**: `_OS/deploy/README.md` (for reference on how other projects deploy)

## Dev Server

- **Vite port**: 5242 (per `vite.config.ts`)
- **Launch**: `npm run dev`

## Notes

- DepthTexture constructor requires `(width, height)` args in Three.js r170+
- Touch event listeners need explicit `as TouchEvent` cast for `getTimeFromEvent`
