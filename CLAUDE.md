# The Wild Less Traveled

Chris's pyrography art showcase — "Reverence for Wood." Brand website at thewildlesstraveled.com.

> Two surfaces in one Vite MPA: a fully procedural 3D nature scene (`/`) and a pyrography gallery (`/wood/`). Plus an iOS-app marketing page (`/app/`) and privacy policy (`/app/privacy/`).

## Stack

- **Three.js** (r170) + TypeScript + Vite (3D landing page)
- **GLSL shaders** via `vite-plugin-glsl`
- No React, no Tailwind — pure Three.js + DOM overlays
- `/wood/` — pyrography gallery, "The Burning Room" (pure TS + CSS + one raw-WebGL1 wall shader, no Three.js); the pre-2026-10-28 gallery is frozen at `/wood/v1/`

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
| `wood/index.html` | `/wood/` | `src/wood/main.ts` | Pyrography gallery (DOM + canvas + WebGL1 wall) |
| `wood/v1/index.html` | `/wood/v1/` | `src/wood-v1/main.ts` | Frozen archive of the old gallery, for comparison. Never develop it. |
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
re-interpreted by one of eight **looks** that swap live with a dissolve.

- `src/world/` — the land, generated from a seed: `Heightfield` (4096 m, lake at the origin, hero
  peak ≈ (180, −1300); hydraulic erosion + eco maps baked off-thread in `bake/terrain.worker.ts`),
  `Terrain` (layered rock strata / scree / meadow / forest litter / snow / shore, `setPass` for
  depth & shadow passes), `Ground` (grass), `Forest` + `TreeGen` (generated conifers and birches,
  impostors beyond `treeNear`), `Life` (a flock, deer, fireflies), `Campfire` and `Canoe` (see
  **Campfire and canoe** below), `rng.ts`.
  `FarRanges` — three receding polar silhouette bands (2.9–17 km) so the horizon is aerial
  perspective, not a table edge.
- **Terrain quality (2026-10-27, old version archived in `_iterations/2026-10-27-terrain-v1/`).**
  The bake carves a ridged horn peak (`horn()`), hardness-aware thermal erosion, couloirs, and an
  R8 horizon AO (`Heightfield.aoTexture`). Terrain is CDLOD (`LOD_BASE` 480 m × tier `lod`,
  `MAX_NODES` 4096; the lake mirror uses `MIRROR_LOD` 0.35). Its shader is triplanar (`triN`),
  with warped, anti-aliased strata that fade to tone past ~1 km, surface-gradient micro-normals
  faded with distance, lee/flat snow with wind-stretched edges, cavity darkening, cool sky bounce,
  and a low-sun alpenglow rim. **Terrain does not draw into the shadow map.** Land self-shadow is
  `render/TerrainShadow.ts`: a GPU horizon march over the float heightfield, re-run only when the
  light moves, read by `twTerrainShadow()`/`twShadowAt()` in `globals.ts`. Shadow-map acne on
  coarse terrain was the "horizontal banding" — never put terrain back into `shadowScene`.
  `Composite` compresses aerial perspective past 3.5 km, veils far land toward the horizon sky,
  and pools layered valley fog (ground layer + 60–150 m slab, torn by noise) at dawn, dusk and
  night. The final pass dithers with a triangular IGN before 8-bit output.
- `src/render/` — `Engine` (frame orchestrator: internal-res HDR target → `Composite` (Hillaire sky LUT,
  stars and moon, cloud deck, the lake as an analytic plane with a planar mirror, aerial perspective,
  valley fog) → `Post` (the look) → canvas; dissolve between looks via `prevFinal`
  → `prevRT`), `sky.ts` (sun/moon, physically based sky, `exposureFor` auto-exposure with partial
  night adaptation), `Shadows`, `CameraRig` + `views.ts` (Free / Director camera and the nine
  views, see Camera below), `Lod.ts` (the detail ladder), `tiers.ts` (Low/Medium/High/Ultra + `Governor`, which only
  ever steps down), `World`, `globals.ts`.
- `src/look/` — `looks.ts` (the 8 looks: GLSL post body, per-look params, air/fog multipliers, pass
  flags, cost), `Picker.ts` (right-edge look picker with posters + theme), `design.ts` (Cmd+Shift+D
  controller: base sections + per-look params).
- `src/vendor/shader-library/` — **vendored** copy of `_OS/lib/shader-library/` (noise, lighting,
  terrain, water, vegetation, post, stylize). Never edit it here: edit the library, then
  `npm run sync:shaders` (`-- --check` exits 1 on drift). Each file is stamped with origin, version
  and hash; see `VENDORED.md`.
- `src/scene/DayNightCycle.ts` (time of day, 0 = midnight, 0.25 sunrise, 0.5 noon, 0.75 sunset),
  `src/scene2d/Scene2D.ts` (the 2D view, `V`), `src/ui/` (`Overlay`, `Controls` panel), `src/utils/`.
- Fallbacks: WebGL context loss, no WebGL2 and a rejected `engine.build()` show `.twlt-fallback`
  (`fallback()` in `main.ts`) — the only boot overlay left. `prefers-reduced-motion` freezes the
  Director drift, makes the boot rise instant and skips the LOD ladder.

**The eight looks** (keys `1`–`8`, `[`/`]` to step, `?look=<id>`):

| # | id | Name | Idea |
|---|---|---|---|
| 1 | `naturalist` | Naturalist | Physically lit sky, aerial perspective, mirror lake, AgX |
| 2 | `firewatch` | Lookout | Poster flats: posterised luma, plum→ember print palette |
| 3 | `pyrograph` | Pyrograph | Burned into birch: scorch shading, hot-tip edges, wood grain |
| 4 | `sumi` | Sumi | Ink and wash on rice paper, diluted with distance |
| 5 | `benday` | Ben-Day | Four-plate halftone, slipped register, keyline |
| 6 | `fieldguide` | Field Guide | Watercolour plate, pooled pigment, graphite underdrawing |
| 7 | `topo` | Survey | Moonlit contour sheet, 10 m isolines, lake soundings |
| 8 | `twoforks` | Two Forks | Firewatch grammar (Olly Moss key art, Jane Ng's stylised fog): colour by log distance from ink to horizon, valley mist so ranges stack as layers, two tones of light (lit/shade + cast shadow, warm rim on crests), a few big snow shapes, a hot gradient sky with a big soft sun and shafts, and a mirror lake with level glints. Five 13-colour palettes (night/twilight/morning/evening/day) are blended by sun height. It is drawn entirely in its own `lookShade`/`lookWorld` (`TF_SKY`/`TF_LAND`), FXAA'd (`aa: true`), with every cut `fwidth`-smoothed. It redraws the campfire as cut-paper tongues (`tfFire`) and the canoe as flat red cedar (`tfCanoe`). Review: `_design-reviews/2026-10-27-twlt-two-forks-v2.html` (v1: `…-firewatch-look.html`) |

Add a look by adding an entry to `LOOKS` in `looks.ts` (Post auto-declares its param uniforms and
the design controller picks them up), then `npm run posters`.

Two optional look fields: **`aa: true`** renders the final pass at internal resolution into
`aaA`, FXAA-resolves it into `aaB` and blits it up (`buildAAPasses` in `Post.ts`, `Engine.ts` render
end). This happens only when no shader style is active, so a flat graphic look gets clean edges. The other
looks keep the single `final.render` path unchanged. **`uniforms`** lists extra uniforms merged into the
final pass (Two Forks passes the mirror RT and its depth/matrices from `CU` to re-shade its
reflection). Two Forks re-shades the lake itself in `tfShade`. To keep its surface a flat, calm mirror under the shared water work, use the per-look `water?` override rather than editing the water shader.

**Lake water** (`src/render/water/*` + the lake block of `Composite.ts`; review
`_design-reviews/2026-10-27-twlt-water.html`). The lake is the plane y = 0 drawn in the deferred
composite. There is no water mesh, so depth, fog, aerial perspective and the stylising shaders' G-buffer stay as they were.
- **Sim:** `Water.ts` builds a fetch-limited JONSWAP spectrum (`sl:water/spectrum`, 32 Gerstner
  waves, deep-water ω² = gk, cos^2s spreading floored for short-crested lake waves, plus a few long
  low swell waves and capillaries).
  - The wind is `params.wind × uWind`, and the fetch is the lake's median. The spectrum is rebuilt
    only when these change.
  - Everything regional is a per-pixel multiplier, so nothing is rebuilt per region:
    - the **lake map** (`lakeMap.ts`, an RGBA16F map baked per valley and wind direction holding the
      upwind fetch → a calm lee shore, the signed shore distance and the offshore direction);
    - gust cat's paws and glassy slicks (`slWindPatches`);
    - depth damping in the shallows;
    - lapping/swash.
- **Geometry:** within `QUALITY[level].dist` (45/110/200 m) the displaced surface is ray-marched
  against the first `march` waves, so crests occlude, silhouettes read in Walk and the swash climbs
  the beach. Beyond that distance it is the plane plus normals.
- **Normal AA:** the per-wave screen-space footprint Jacobian (`slWaveFootprint*`) fades each wave
  and moves its slope variance into roughness (LEAN-style). This is what removed the old
  stripe/moiré, and it makes far water converge to a soft mirror.
- **Reflection:** `MirrorLit.ts` applies the air between the water and each reflected object once,
  into a premultiplied, mip-mapped RGBA16F target. The composite then adds only the camera → water
  leg; fogging both legs was the old milky reflection.
  - The mirror is displaced by the wave normal and blurred by roughness: a mip level for the width,
    and `taps` vertical samples for the streaks.
  - Fresnel is rough Schlick with F0 = 0.02 (n = 1.33). Sky fills wherever the mirror has no geometry.
  - The sun and moon use GGX plus a glint/glitter path. The moon is occluded by ridges through the
    mirror's coverage alpha (`moonVis`), because the moon has no shadow map.
- **Refraction:** Beer–Lambert with σa = (0.40, 0.068, 0.045) m⁻¹ × the look's `waterTint` ÷ clarity,
  plus single scattering. The lakebed is offset by the refracted normal and lit by cheap sum-of-waves
  caustics in the shallows. Terrain's underwater silt ramps over y ∈ [−6, −1.4], so the shallows
  stay pebbly.
- **Shore:** a depth-based shallow tint and a foam lace line that rides the lapping swash, blended
  into Terrain's wet band, so there is no hard seam.
- **Params** (`params.ts`: `wind height swell chop ripple calm gust blur clarity foam glitter
  lapping quality`) resolve as defaults ⊕ the look's `water` (cross-faded with the look) ⊕ the user's.
  - Two Forks sets `water: { calm: 1, height: 0.15, swell: 0.3, blur: 0.3, glitter: 0.3 }`, a glassy
    mirror that suits its flat grammar.
  - The user's values persist in `localStorage` `twlt-water`.
  - ⌘⇧D has a **Water** section. The agent path is `__twlt.water.get()`, `.set({...})`,
    `.reset(keys?)`, `.overrides()`, `.defs()` and `.info()` (Hs, peak wavelength, mss, fetch,
    bake ms).
  - A `twlt:water` window event fires on change.
- **Tiers:** `tiers.ts water`: low 0 (plane + filtered normals, 16 waves), medium 1, high 2, ultra 3
  (more waves, march distance, reflection taps and caustic waves).
- **Source:** the spectrum/footprint GLSL lives in `_OS/lib/shader-library/water/spectrum.ts` and
  is vendored with `npm run sync:shaders`.
- **QA:** `node tools/water-shots.mjs --out <dir> [--only ids] [--seq N] [--uncapped --noshots]`
  shoots 12 lake poses (sunset ± Plein Air, midday, night, moon path, Walk at the shore, Fly
  overhead, grazing, lookout, Field Guide, poster, Two Forks) and prints fps plus the GPU ms for the
  composite and mirror.

**Moon: Natural | Cinematic** (segmented control in the top chrome row, `M`, `?moon=natural|cinematic`
for one load, persisted in `localStorage` `twlt-moon`; **Cinematic is the default**). Natural is the
physically scaled 0.5° disc. Cinematic (`moonCine` / `moonGlow` in `src/render/Composite.ts`, the
raised arc in `sky.ts moonDirection`) is a ~6.5× long-lens moon: procedural maria and craters,
Lommel–Seeliger limb darkening, an AA'd terminator at tonight's real calendar phase (`engine.moonAge`, days since new moon; lit limb faces the scene's sun, `uMoonLight`), earthshine, horizon squash and airmass
reddening, a soft corona plus a faint 22° halo on clear nights, cloud silver lining, cool moonlight
and a lake glitter path. It is drawn only on true sky pixels, so peaks and far ranges occlude it;
it fades with `smooth01((sun.y+0.08)/0.4)` into daylight. Sumi draws it as bare paper in a pale
wash ringed by one dry stroke (`uMoonUv`, set in `Engine.ts`, available to every look's `lookShade`).

**Site versions** (`src/ui/VersionMenu.ts` + `version-menu.css`, ported from chriswang.design's
`js/core/version-menu.js`, not imported): the fanned-cards icon at the left of the top chrome row
(`.chrome-top`, `Overlay.ts`) opens "Site versions" — `v2 · Opus 5.5` (this page) and `v1 · Opus 4.6`
at `/v1/`. Arrows/Home/End move, Esc closes and refocuses the icon, page shortcuts are swallowed
while it is open. **`v1/`** is a served *copy* of `_iterations/2026-10-26-legacy-landing/` (its
`src/` plus the `scene2d/` and `utils/` it imported, unchanged) with `v1/version-menu.ts` parking
the mirror menu 8px left of v1's own 3D/2D toggle. It is a fourth Vite input (`vite.config.ts`), so
`npm run build` emits `dist/v1/index.html`; Vercel serves it at `/v1/` with no `vercel.json`. Never
edit the archive; edit `v1/` only if v1 itself must change. QA: `node tools/version-shots.mjs`
(`BASE=http://localhost:<preview>/` to run it against `vite preview`) → `.scratch/version/`.

**Shader layer** (`src/render/Shader.ts`, picker `src/ui/ShaderPicker.ts` + `shader-menu.css` — it lives
in the Looks panel, under the tiles (`Picker.addShader`), its menu opening to the panel's left; a
self-contained port of chriswang.design's `js/core/shader.js` / `gbuffer.js` and its 2D v2 layer —
read, never imported). Five shaders over every look: `original` (default) · `cel` · `pop` ·
`print` (Off-Register) · `wash` (Ink & Wash). **Mode `3d` is the default**: the world draws a second
MRT attachment (view normal, key light, object id) in the same pass, and edges and tone bands come
from depth/normals/ids. **`2d`** reads the finished frame only. Without WebGL2 float MRT, 3D falls
back to 2D and `info().shaderRoute` says `2d-fallback` (otherwise `bypass` | `3d` | `2d`).
- `?shader=<id>` / `?shaderMode=3d|2d` for one load; persisted in `twlt-shader` / `twlt-shader-mode`.
- `original` takes **no pass at all** (`active()` false → `final.render(r, null)`), so it is
  byte-identical to before; switching crossfades over 250 ms (`fadeMs`).
- Pop and Off-Register hold frames at 12/30 fps (`STYLES[*].fps`, `hold()`); work passes drop to
  0.6× resolution on medium/low or when the governor scales below 0.85 (`Engine.resize`).
- Looks feed it `shader.chroma` (= `grade.sat`, so tints go through `tintK()` and mono looks stay
  neutral) and `shader.paper` (looks marked `stock: 'paper'` in `looks.ts` — Sumi, Pyrograph — keep
  light paper after dark). `kin(L, m)` gates the dark-region flattening so bright neighbours (the
  cinematic moon) do not bleed into a banded plate. While `freeze()`d, the grain/dither seed is
  pinned too, so frozen captures are deterministic.
- **Picker gotcha:** the root `.shader-menu` carries `data-shader`/`data-mode`, so delegated click
  handlers must match only `.sm-item[data-shader]` / `.sm-modes [data-mode]` inside the menu — an
  unscoped `closest('[data-shader],[data-mode]')` matches the root and closes the menu on open. The
  theme toggle also uses `[data-mode]`; always scope.
- Menus (version and shader) share `version-menu.css`; the open panel is near-opaque `--vm-panel`
  because it drops over the look picker's posters.
- QA: `.scratch/shaders/run-matrix.sh` (7 looks × 9 = Original + 4 shaders × 2 modes, day/night).
  Review page: `_design-reviews/2026-10-27-twlt-shaders.html`.

**Boot: the valley rises in the scene, no overlay** (the old dimmed boot veil is archived in
`_iterations/2026-10-27-boot-veil-v1/`). `engine.start()` runs before the bake, so the first frame is
already the look's own sky and haze. When the world lands, `G.uRise` (0→1 over `riseMs`, `Engine.updateRise`)
lowers a cloud-sea line (`twRiseLine`/`twVeilKey` in `globals.ts`): geometry under it is discarded in
the material (`twClip`), `Composite` mixes the look's air (`veilColor`) into it, and `Post`'s final pass
treats veiled pixels as sky (`twSky`, `veilAt`) so ink/contour looks never draw lines on the fog. Peaks
emerge first, then ranges, forest and lake. The wordmark starts centred on the scene and glides home
at 72 % (`startBootCue` in `main.ts`, `html.is-booting`), over a hairline progress cue. Before the
engine's first frame, `index.html` paints the page in the look's boot-sky colour (`--twlt-first`, a
per-look table in the inline head script — update it if a look's sky at t = 0.705 changes) and holds
the canvas at `opacity: 0` (`html.is-first-paint`), so there is no black flash. Reduced motion: instant rise.
QA: `node tools/loading-shots.mjs [--looks a,b] [--modes dark,light] [--reduced] [--time 0.705] --tag x`
→ filmstrips in `.scratch/loading/`; `node tools/boot-probe.mjs` (fresh load + hard reload, no errors);
`node tools/first-paint.mjs` (saved look + theme, no `?look=`; CDP screencast of the document's first
50 ms, fails unless every frame is the look's sky). Nothing in `<head>` may block that paint: the fonts
load as a non-blocking preload and `design-controller.js` is `defer` (it still runs before `main.ts`).

**Campfire and canoe** (2026-10-27, review `_design-reviews/2026-10-27-twlt-campfire-canoe.html`).
- **Campfire** (`src/world/Campfire.ts`, built by `World`). The old fire in `Life.ts` faded in only from
  17:17 (`uFireOn = max(1 − smooth(.24,.29,t), smooth(.72,.77,t))`). At sunset it was 0, which left a brown
  ash disc, and at night the bloom blew its crossed sheets out into a white blob. **The fire now always
  burns.**
  - Its light `G.uFireI` (on · flicker · 0.5) is a constant physical source that the exposure reveals, and
    it reaches every material through the shared firelight path.
  - The emission is partly compensated for exposure, so the flame reads at every hour: `uFxK = 1/√(28e)`,
    `uDark = smooth(5, 26, e)`, plus a soft highlight shoulder.
  - `on = smooth(0.82, 1, uRise)` keeps it out during the boot haze.
  - All motion comes from absolute time, so `__twlt.freeze(t)` freezes the flame too. Use `freeze(null)`
    for clips.
  - **World scene:** a charred teepee of logs on a domed bed of coals, opaque and lit like everything
    else.
  - **FX scene (`campfire.fx`):** a raymarched flame volume (blackbody ramp), rising sparks, a wisp of
    smoke and a halo in the lit air. `Engine` renders it after the composite into `fxRT`, with a hand-made
    soft depth test against `main.depthTexture`, then blends it premultiplied over `comp` before bloom.
    `Post` exposes it as `tFx`, so a look that redraws the world can draw its own fire.
  - **Two Forks** redraws the fire as flat cut-paper tongues (`tfFire` in `looks.ts`), which reads
    `tFx.a` as smoke. **Never write alpha into `fxRT` for anything else.**
  - **Cost:** march steps fall from 24 to 8 between 4 m and 80 m. `visible()` skips the whole pass when
    the fire is out of the frustum or beyond 2.5 km.
  - **Agent path:** `__twlt.campfire()` returns `{ at, lit, light }`.
- **Canoe** (`src/world/Canoe.ts`). A 16-ft cedar-strip tandem, lofted from real lines: a sheer, a
  rockered keel, recurved stems and superelliptic sections. It has ash gunwales, walnut decks, a carved
  yoke, two cane seats, ribs and brass stem bands, plus two beavertail paddles: one stowed over the yoke and
  one propped against the hull.
  - **Shading:** strips that run out at the stems, grain, a varnish (sun specular plus sky reflection),
    wear at the keel, and a wet band where the lapping line reaches it. A contact-shadow decal sits on the
    sand.
  - **Geometry:** everything is baked into world space once, giving one draw and one shadow draw.
  - **Site:** chosen deterministically from the bake. It is a gentle sandy slope into open water, 25–90 m
    from the fire, near a trail and clear of trees, rocks and the tread. The forefoot touches the lapping
    line, and the hull is pitched and rolled to the beach. A seed with no such beach has no canoe
    (`site` null).
  - **Collision:** `circles` feed `CameraRig.setObstacles` for Walk and the camera.
  - **Two Forks:** `CANOE_U` (`uCanoeA` = centre + length, `uCanoeB` = dir.xz, beam, on) lets the look
    find the hull from depth and paint it in its grammar (`tfCanoe`): flat red cedar with a honey
    interior. The propped paddle falls outside that footprint and reads as land.
  - **Agent path:** `__twlt.canoe()` returns `{ center, dir, side, stern, bow, circles }`, or null.

**Fireside Stories** (2026-12-01).
- `src/world/Fireside.ts` places the five published `/wood/` pieces in an open arc behind the fire,
  on timber supports following the terrain. The existing **Campfire** map destination and Guided
  Tour bring visitors here; there is no extra map pin and no invented narration.
- Images, titles, materials and dimensions come unchanged from `src/wood/data.ts`. Shared
  `src/wood/panelGeometry.ts` cuts the same silhouette for the gallery, scene and inspector.
  Scene textures load at 512 px only when approaching; the inspector requests 1024 px.
- Boards receive the scene's sun, moon, firelight, shadows and boot veil. `FIRESIDE_U` gives `Post`
  their bounds and support geometry, so depth-redrawing looks retain the real artwork rather
  than painting it as terrain. Board circles join the canoe's camera/Walk obstacles.
- `src/ui/Fireside.ts` provides projected 44 px tap targets and the nearby **Fireside Stories**
  invitation. It shares the navigation-hint lane: the invitation replaces the hint, never overlaps
  the map. A native modal holds camera navigation without changing the visitor's pose.
- `FiresideBoard.ts` lazy-loads the inspection renderer: drag to turn, pinch/wheel or +/- to zoom,
  drag to pan when enlarged, Fit/0 to reset. Arrow keys turn or pan; Tab stays inside; Escape or
  the close button puts the work back. The studio-photo toggle and `/wood/#<slug>` link preserve
  access to the original photograph. Failed textures or a lost inspector context fall back to
  the photograph with a retry. Closing disposes its context and assets; stale loads cannot win.
- **Pickup and return (2026-12-02):** a full-viewport canvas starts at the real board's world-camera
  projection, then carries it into your hands on a banked arc. Inverse-depth interpolation
  keeps its apparent size continuous. The already-loaded scene textures are borrowed while detail
  textures arrive; the inspector never disposes borrowed textures. `world.fireside.lift(slug)`
  hides the original board and shadow until they can be returned without a duplicate.
  The gallery's retargetable `Tween` makes pickup/return reversible and immediately interruptible.
  Zoom and pan fit back into the inspection viewport before the return flight is unclipped. Projection changes
  invalidate the render cache, so phone rotation cannot stretch a resting board.
- **Still beside the fire:** the live 3D valley remains visible throughout inspection, without a
  full-screen material backdrop, blur or captured background. A light edge vignette keeps the
  board prominent; basswood/char tones and grain belong only to the compact details placard and
  sign. Their near-opaque surfaces keep text legible over bright and dark scenery. The artwork
  leads, then its title and controls arrive; changing pieces crossfades the board and placard.
  Inactive world controls recede until the piece is put back. The smallest phones use a denser
  placard to leave more room for the artwork. Reduced motion uses a short crossfade without the flight.
- Portrait, short landscape, both themes and reduced motion are supported. The design controller's
  **Fireside Stories** section tunes pickup (780 ms), return (520 ms), lift arc, hand-turned bank,
  fireside glow, scene shade (`shade`, 0–0.5; default 0.18), burn relief and raking light through `firesideParams.ts`, persisted with
  `twlt-design-params`.
- Agent path: `__twlt.fireside.{pieces(), open(slug), close(), next(), prev(), zoom(1..4),
  turn(yaw, pitch?), fit(), setMode('board'|'photo'), state(), params(), setParams({...}),
  resetParams(), defs()}`. Piece state includes its position, ready/failed status and gallery link.
  Inspector state includes `phase`, `progress` and projected `frame` corners for motion QA.
- QA: `node tools/fireside-check.mjs --built [--only world,immersive,inspector,motion,mobile,fallback,lifecycle,gallery]`
  captures real artifacts in `.scratch/fireside/`; includes touch pinch handoff, keyboard isolation,
  focus restoration, source-matched pickup, delayed assets, reversible/zoomed return, phone-rotation
  proportions, rapid switching, context-loss recovery, regeneration and the shared gallery.
  `immersive` compares rendered day/night scenery through the open inspector on desktop and phone,
  and checks placard contrast against both bright and dark surroundings.

**Camera** (`src/render/CameraRig.ts`, `views.ts`; rail `src/ui/CameraRail.ts`; ported from
chriswang.design's `motion.js`/`camera-ui.js`, not imported; the old drift camera is archived in
`_iterations/2026-10-27-camera-v1/`).
- **Free is the default**: drag orbits, Shift/right-drag pans, ⌘-scroll or pinch zooms, touch works,
  with fling inertia. Double-click or `⇧R` glide home; `R` / `Esc` glide back to the shot you moved off
  (home when you are on it). The eye is clamped above the heightfield
  (plus a margin, never below the water) and inside the world bounds. **Director** (`F`) is the
  authored south-slope drift with pointer parallax. Mode persists in `twlt-camera-mode`;
  `?cam=free|director|walk|fly` overrides it for one load.
- **Nine views** (`views.ts`), each resolved against the live heightfield so it stands on the ground
  of any seed: `valley` (home) · `lakeshore` · `peak` · `ridgeline` · `fog` · `forest` · `campfire` ·
  `canoe` · `overview` (`⌥1`–`⌥9` and the Camera panel's numbered pins, in that order, so overview is `⌥9`). `canoe` frames the canoe in the lower
  third with the lake and the far range beyond. It resolves from `World.canoe.site`, and on a seed with no
  beach it falls back to looking out over the lake from below the fire. Choosing one flies there on an eased arc above the terrain; `C`/`Shift+C` cycles, `T` tours,
  a hand on the camera stops the tour.
- **Rail**: left edge (the look Picker owns the right), 40 px collapsed, 176 px with labels on hover or
  focus. It no longer lists the views (the Camera panel's map and `⌥1`–`⌥9` do; the header shot bar was retired 2026-10-29); its Camera button (`K`) docks the Camera panel. It sleeps only where it would cover text (`wireSleep` measures the title, footer and Picker).
  The status pill ("Generating · Draft") sits top centre.
- **Mobile** (`MobileControls.ts`, `mobile.css`): at <=720px, or <=1100px with a coarse pointer,
  Map / Explore / Looks / Controls share one safe-area-aware bottom dock. Map opens the field map;
  the other entries share one scrollable panel, with Camera available inside Explore.
  Moon lives in Controls; desktop keeps its existing layout. Pinch can continue as a one-finger drag,
  and hiding the movement pad releases held movement. `__twlt.mobile.state()` returns `{compact, panel, hint}`;
  `.open('map'|'explore'|'looks'|'camera'|'settings'|null)` uses the same panel state as touch.
  Touch never needs hover: markers reveal their name and a "Tap again to visit" action before moving
  (`__twlt.camera.previewMarker(id|null)`, current preview in `.markers().preview`). The Camera panel
  also lists numbered, named viewpoints. Save, Pan and focus picking keep a visible instruction and
  Cancel action above the dock; focusing closes the compact panel before arming the scene tap.
- **Field map** (`FieldMap.ts`, `FieldMapTerrain.ts`, `field-map.css`; `U`, the Map dock entry,
  or desktop's **Open your map**): a paper chart of the actual generated heightfield, forest,
  lake, contours and footpaths, with a live position/heading arrow. Places are named, finger-sized
  buttons, never hover-only markers. The compact sheet has one travel selector and a destination
  row with a single action, not a descriptive sidebar. The map and controls fit together on phones;
  short landscape screens place them side by side. Tiny charts use label-only pins with room reserved
  for the position arrow. The close button remains reachable. The desktop map shortcut and walk/fly
  hint share a bottom stack; touch keeps the map in its dock and the hint clear of the movement pad.
  - Destinations come from the baked world: Campfire, North Shore, Ridge Lookout, Horn Approach
    (the col, not the summit), Old Forest, Deer Meadow, and Cedar Canoe when that seed has one.
  - **Guided Tour** joins the nearest footpath, then follows the mapped route. The join distance
    is shown before departure. `TrailNetwork.ts` routes through trail junctions and validates short,
    dry, gentle endpoint connectors; an unmapped final gap over 12 m disables guided walking.
    Looking around keeps the guide; movement takes over. The compass card offers pause/resume
    and end-journey actions.
  - **Find my way** leaves movement to the visitor, with a compass and distance. **Scenic glide**
    flies to the mapped destination, overriding the global Cut choice but respecting reduced motion.
  - `FieldNavigation.ts` owns selection, route previews and journey state. Reading the map holds
    the camera's navigation clock, not the world's clock; held movement is released. Closing resumes
    the journey. Regeneration invalidates the old route. Only the travel-style preference persists
    (`twlt-map-travel`); reload never starts an unsolicited journey.
  - The map is modal: focus stays inside, scene shortcuts are isolated, `U`/Esc put it away,
    and other panels close on entry. It is unavailable in the illustrated 2D view.
  - `fieldMapParams.ts` supplies bounded unfold time, paper grain, relief and contour controls in
    Cmd+Shift+D's **Field map** section, persisted with `twlt-design-params`. The same controls and
    every navigation action are exposed through `__twlt.map` below.
- **Detail (LOD)** (`Lod.ts`): prefs `auto` · `high` · `medium` · `low`; levels High/Medium/Low/Draft
  (Auto follows the tier/Governor). On boot and on Regenerate the ladder runs Draft (coarse CDLOD,
  impostor-only forest) → … → target, every rung crossfaded. `L`/`Shift+L` cycles, `?lod=`, persisted in
  `twlt-lod`. **Regenerate** (`N`) re-bakes off-thread with a new seed and crossfades; `Engine.build()`
  chains bakes, so a regenerate requested mid-boot or mid-bake runs next instead of being dropped.
- **Camera v2: one system on the left.** The Look Dev–style controller (Look · Pan · Save · Zoom ± with % ·
  Reset) is the rail's top block, not a second toolbar, because the right edge belongs to the Picker. It
  wakes on pointer movement, sleeps after ~2.6 s (not while dragging, focused or on touch), has delayed
  tooltips with shortcut hints, and no `backdrop-filter`. `?` opens `ShortcutSheet.ts`, a modal that
  swallows page keys while open.
- **Axe & Kiln's camera, ported (2026-10-28)** — design source: the Opus 5.5 Look Dev "Maker's Bench"
  (`kw-loop/films/knowledge-work-loop/standalone-video-GPT6Astra/Look Dev by Opus 5.5/from-scratch/`:
  `scene/Director.tsx`, `track.ts`, `ui/CameraPanel.tsx`, `DofSection.tsx`, `scrollFade.ts`, `scene/dof-pass.ts`).
  Re-implemented in vanilla three.js at landscape scale, **not imported**. Review page
  `_design-reviews/2026-10-28-twlt-camera-axe-kiln.html`.
  - **Shot bar — retired 2026-10-29** (Chris: "we don't need this UI"). The header tabs are gone; the
    nine views are the Camera panel's numbered map pins, `⌥1`–`⌥9` (handled in `main.ts`) and `C`/`⇧C`;
    saved views are the map's diamonds and the rail's "Your views" card. `CameraRig.offShot` / `shot`
    still drive the panel's ↺ back and `R`. `CameraRig.shot` remembers the last view, saved view or pose
    flown to; the opening frame becomes the shot (exact pose) the first time a hand takes it.
  - **Glide / Cut + speed** (`⇧G`, the panel; `twlt-camera-moves`, `twlt-camera-speed` 0.5–2×; `?moves=`).
    `CameraRig.planRoute` is Axe & Kiln's planner: a cubic Bézier that leaves back along the old sight
    line and arrives along the new one, tried with lifts, handle lengths and swings; samples are checked
    against the land (clearance growing away from the ends), the canopy and the trunks; the shortest clean
    one wins and is travelled at constant speed by arc length with an eased profile (duration from length
    and turn, ÷ speed). No clean route → an explicit cut ("Obstructed route — cut"). `__twlt.camera.route()`
    reports the last plan. Every glide stays interruptible (a hand stops it where it is).
  - **Lenses** Native · 18 · 24 · 35 · 50 · 85 mm, full-frame equivalent on a 16:9 sensor (`SENSOR_H`
    20.25 mm; `lensFov` / `fovLens`). Native is each view's authored fov (42°). `,` / `.` step, the
    panel picks; the fov eases. `twlt-camera-lens`, `?lens=`.
  - **Camera panel** (`src/ui/CameraPanel.ts`, `camera-panel.css`): a docked card on the right (304 px,
    slides in; the look Picker and Controls toggle fade out underneath; the Controls sheet and the panel
    close each other). Instead of Axe & Kiln's FLIP canvas resize, the picture's projection centre glides
    left by half the covered width (`CameraRig.setPictureShift`, a view offset), so the canvas never
    resizes and every raycast, marker and post pass follows. On a phone (≤720 px) it is a bottom sheet
    and the rail, footer and time label step out until it closes. Contents: the **plan** (a top-down
    relief baked from the heightfield once per world — lake, forest, rock, 50/250 m contours, lit live by
    the day's sun with its bearing marked; trails, the camp and the canoe; the nine views and your saved
    views as clickable pins; the camera's frustum wedge, live), the shot status with *Back to the shot*,
    lenses, Glide/Cut, speed, obstacles, operator breath, depth of field, and Camera defaults / Home.
    `K` toggles, `Esc` or ✕ closes.
  - **Depth of field** (`src/render/Dof.ts`, off by default; `I`, the panel; `twlt-camera-dof`,
    `?dof=1&fstop=&focus=&format=`): Axe & Kiln's thin-lens DofPass — CoC → tile max → golden-spiral
    gather → combine — in the HDR chain after the composite and campfire, **before bloom and the grade**.
    The CoC uses the real focal length and f-stop (1.4–16), so outdoors it behaves hyperfocally: a 24 mm
    focused past ~60 m is sharp to the horizon, an 85 mm at f/1.4 melts the far range. Focus: *auto* (the
    centre of the picture), *point* (`⇧I` or the panel's target arms one click on the picture — the
    click focuses and never saves or flies) or *manual* distance. Format 35 mm / Medium ×1.9 / Large 4×5
    ×3.5 multiplies the blur for the landscape photographer's shallow look. The lake is not in the depth
    buffer, so the CoC takes the nearer of depth and the water plane. Not drawn on the Low tier; fewer
    taps when the Governor has scaled down. Focus peaking is a QA aid. Off by default because a landscape
    reads best sharp; it is a choice, not the picture.
  - **Operator breath** (panel switch, `twlt-camera-breath`, `?breath=0`): on a resting Free shot two slow
    incommensurate sways (eye a hair, aim ≈0.1°) ease in over about a second and out the moment a hand,
    glide or tour takes it. Never under reduced motion, a frozen frame, Walk/Fly or Director; the offsets
    are subtracted from every pose, link, save and `state()`, so captures stay exact.
- **Pan and pivot.** Pan slides in the picture plane, so it moves up and down as well as across (Space-drag,
  Shift/right-drag, Shift+arrows). `Q`/`E` (or PgDn/PgUp) move straight down/up. The pivot sits
  `pivotClear(dist)` (5% of dist, 0.6–50 m) above the land, plus the canopy when orbiting out. Every
  frame the pivot→eye ray is marched (`clearReach`), and the eye is pushed in or lifted on springs, never
  snapped.
- **Viewpoint markers** (`src/ui/ViewMarkers.ts`): the nine views as 3D-anchored beacons. Each is
  projected per frame and hidden behind land, fades with distance, is labelled on hover and flies there
  on click. It takes the look's accent and the theme. Markers hide in Director, on tour and in flight. `V`
  toggles them (`twlt-poi`).
- **Saved views** (`src/ui/SavedViews.ts`): `B` (or the rail pin) arms Save, with a crosshair and a
  reticle on the land, water or treetops. A click saves, a sky click is refused with a shake, and a drag
  never saves. `⌥`-click saves with no tool armed; on touch, arm and long-press (520 ms). The camera glides
  to a framed pose on the point (`CameraRig.composeAt`: keeps distance, 12–32° down, collision-safe), then
  keeps it under the nearest landmark's name. Views appear in the rail's Your views card (rename, delete)
  and as hollow `.poi--mine` beacons. They persist in `twlt-saved-views` (exact pose), and
  `?view=@x,y,z,yaw,pitch,dist` (or `?view=<view id>`) shares one.
- **Obstacles: soft, strict or off** (`O`, the rail, `twlt-camera-avoid`, `?avoid=`). In **soft** (the
  default) glides, named views, saved-view framing and tours keep clear of land and canopy (`autoK`). A
  deliberate hand (drag, pan, Q/E, arrows, zoom, dolly; `handTook()`) springs the canopy rule off, so the
  camera can go among the trunks to eye height. The floor over land and water always holds, and trees and
  rocks (and the canoe's circles) push the eye aside (`setObstacles(world.trees, world.rocks, world.canoe.circles)`). Moves slow near the ground
  (`groundK`, down to 15%). A dolly spends a long orbit distance before moving the pivot. **Strict** is the
  old wall (switching while inside lifts out on a spring); **off** drops the canopy cushion.
- **Trails** (`src/world/bake/trails.ts`, run inside the terrain bake worker, deterministic from the seed):
  five named footpaths (Meadow Trail, Shore Path, Ridge Trail, Horn Approach, Forest Walk). Each is an A*
  least-cost path whose cost climbs steeply past a hiker's grade, so it switchbacks, keeps to contours, and
  crosses water at its narrowest, ending at a destination. **They read as worn footpaths, not painted
  ribbons** (2026-10-27, review `_design-reviews/2026-10-27-twlt-natural-trails.html`):
  - **Shape (bake).** The A* line meanders inside its corridor. The width varies along each lane: narrower
    on grades and in the forest, wider at bends, junctions and ends. Shortcuts braid the switchbacks.
    `trailFeatures` lists `switchback | braid | junction | end | clearing | ford | cairn`
    (`__twlt.trailFeatures()`; `__twlt.bakeStages()` times the bake, trails ≈ 200 ms of ~1.3 s).
  - **Mask.** `tTrail` is RGBA8 at 1 m/texel: R = broken edge distance, G = wear, B = grade, A = position across
    the tread. In GLSL (`globals.ts`), `twTread(xz, fine)` returns (edge < 0 on the tread, wear, grade, across 0–1),
    `twTreadGreen(xz, tt)` returns the surviving grass crown, `twTrailX` the raw decode, and `twTrail` the edge distance.
  - **`Terrain.ts`.**
    - Packed dirt is tinted from the local soil: darker in lows and paler on crests.
    - Fine gravel, warped pebbles, flat stones set on steep stretches and at fords, and needles or
      litter under trees fade out with distance.
    - The scree soil is clamped to 0.72× the surrounding ground.
    - `trFar` keeps the network legible from Fly.
    - The tread sinks, with soft shoulders and a rut on steep grades, through `trProfile()`. Its normal is
      **finite differences at 0.22 m, never `dFdx`/bump of the 8-bit mask**, which draws contour rings
      near the camera.
  - **`Ground.ts`.**
    - Grass thins over the noisy edge, survives as a crown on little-used stretches, and is cleared at the
      campfire clearing.
    - It draws the trail stones: variants 4–7 are low-poly, rounded and drawn near only.
    - It also draws roots, contour water bars and cairns.
    - Rocks with scale > 0.9 are walk obstacles.
  - **Graphic looks** (`uFlatten` > 0.5) keep a trodden edge line and a pale tread, but on the broken
    `twTread` edge. Two Forks' band widens with distance, and the grass crown cuts holes in it near the camera.
  - `__twlt.trails()` returns `{name, to, length, points:[[x,y,z]…]}` (every 2 m).
  - QA: `node tools/trail-natural-shots.mjs --tag <t> [--looks a,b] [--quick]` shoots Walk on meadow,
    forest, switchback, shore and ford, plus Fly, at noon/sunset/night in both themes. It also writes the
    bake time and Walk fps to `.scratch/trails-natural/<t>/`. The poses are pinned in `poses.json`.
- **Walk and Fly** (`CameraRig.ts` nav modes; `X` toggles, the rail's walker/glider buttons,
  `?cam=walk|fly`). **Walk**: the eye is 1.7 m up on a height spring, with a ~2.5 cm head bob (off under
  reduced motion). It can't step onto faces steeper than 1:1, trunks and rocks push it aside at body height
  whatever the Obstacles setting, and it stops at wading depth (−0.5 m). `J` follows the nearest trail and
  `⇧J` the next one. **Fly**: momentum with a soft 6 m cushion over land and canopy. Fly → walk is a landing
  (it descends to the ground under the view and eases the pitch level), and walk → fly lifts up and back.
  Both are continuous blends that any input interrupts. Keys in nav: `WASD`/arrows move (`←/→` turn in walk,
  so `S` means back here, not shader), `⇧` run/boost, `Q/E` (PgDn/PgUp) sink/climb in fly, drag to look,
  `R` back to Free. Touch gets `NavPad.ts`, a four-way pad. Saved views and `?view=` carry a 7th token,
  `w|f`, so walk and fly poses restore as such.
- **Land and lift-off hints** (`NavHints.ts`, state in `CameraRig.hintFrame`). Flying, an "X Land" chip eases in
  from the clearance ~0.6 s ahead (height over the land plus the climb/descent rate): from 45 m, full by
  22 m, gone again climbing away; clicking it lands. Walking, "Hold Space · Fly" shows once a landing settles,
  fades after ~4 s of walking and returns after 6 s idle. **Hold Space in Walk launches**: the keycap fills
  and at 420 ms (`LAUNCH_MS`) it lifts off on the walk → fly spring; a tap under 220 ms (`WALK_TAP_MS`)
  still pauses, and 220–420 ms cancels with nothing. Touch: the pad's Lift off button (long press, ring).
  Gestures the visitor makes count in `localStorage twlt-hints`; after 3 a hint waits for 25 s idle.
  Opacity only under reduced motion. Agent path: `__twlt.camera.hints()` / `resetHints()`.
- QA: `node tools/camera-check.mjs [--only dark,light,mobile,reduced,saved,forest,nav,hints]` (`BASE=` to point at a
  preview build): drag, pan up/down, low-pivot tilt, collisions, marker click, shortcuts, touch, themes,
  reduced motion, save/reload/goSaved/rename/delete, drag-never-saves, and the forest dolly in soft vs
  strict, with fps under the canopy, and nav (walk/fly transitions, slope limit, trunk collision, wading,
  trail follow, trail determinism). Output goes to `.scratch/camera-v2/`; `node tools/trail-shots.mjs
  [--looks a,b,c]` shoots trail walks, a fly overview and a mid-landing frame into `.scratch/trails/`;
  `node tools/hint-shots.mjs [--looks a,b]` shoots both hints and a mid-hold chip into `.scratch/hints/`.
- QA: `node tools/rail-check.mjs` (layout and overlap in dark/light/mobile, every button, keys,
  regenerate) and `node tools/camera-shots.mjs [--regens 5] [--skip-views]` (every view by day and night
  → `.scratch/camera/view-<id>-<day|night>.webp`; regenerate stress: seeds applied, GPU resources and
  JS heap flat, worst frame).

**Keyboard** (all listed in the `?` sheet): `1`–`8` look · `[` `]` prev/next look · `Shift+1`–`6` time presets ·
`P` controls panel · `Space` tap: pause time, hold + drag: pan, hold in walk: lift off · `Shift+V` 2D/3D · `V` view markers ·
`M` moon Natural/Cinematic · `S`/`Shift+S` next/prev shader · `G` shader 3D/2D · `F` Free/Director ·
`⌥1`–`⌥9` fly to a view · `C`/`Shift+C` next/prev view · `T` tour · arrows orbit/tilt (Shift pans) ·
`Q`/`E` or PgDn/PgUp down/up · `R`/`Esc` back to the shot (home when on it) · `Shift+R`/double-click home ·
`K` Camera panel · `U` field map · `,`/`.` lens wider/longer · `Shift+G` Glide⇄Cut · `I` depth of field · `Shift+I` click to focus · `=`/`-` zoom · `B` save a view (click a
point) · `⌥`-click save without arming · `O` obstacles soft/strict/off · `X` walk⇄fly · `J`/`Shift+J` follow a trail ·
`WASD` move in walk/fly · `N` regenerate ·
`L`/`Shift+L` detail level · `?` shortcut sheet · `Cmd+Shift+D` design controller.

**URL params** (one load, never persisted by themselves): `?look=<id>` · `?moon=natural|cinematic` ·
`?shader=<id>` · `?shaderMode=3d|2d` · `?cam=free|director|walk|fly` · `?lod=auto|high|medium|low` ·
`?view=<view id>|@x,y,z,yaw,pitch,dist[,w|f]` · `?avoid=soft|strict|off` · `?wordmark=<id>|classic` (persisted) ·
`?moves=glide|cut` · `?lens=native|18|24|35|50|85` · `?breath=0` · `?dof=1&fstop=2&focus=auto|point|manual&format=35|medium|large`.
Persisted choices: `twlt-theme`, `twlt-look`, `twlt-moon`, `twlt-shader`, `twlt-shader-mode`,
`twlt-camera-mode`, `twlt-lod`, `twlt-poi`, `twlt-saved-views`, `twlt-camera-avoid`, `twlt-wordmark`,
`twlt-camera-moves`, `twlt-camera-speed`, `twlt-camera-lens`, `twlt-camera-breath`, `twlt-camera-dof`,
`twlt-map-travel`.

**Agent API — `window.__twlt`:** `looks()`, `look`, `setLook(id, instant?)`, `time`, `setTime(t)`,
`setPaused(b)`, `moon()`, `setMoon('natural'|'cinematic')`, `shader()`, `setShader(id)`, `shaderMode()`, `setShaderMode('3d'|'2d')`, `quality`, `setQuality(tier|'auto')`, `freeze(filmTime|null)`, `info()` (tier, scale,
fps, p50, calls, triangles, geometries/textures/programs, bakeMs, seed, lod, generating…), `setView()`,
`ready()`, `engine`, `lod()`, `setLod('auto'|'high'|'medium'|'low')`, `regenerate(seed?)` (a promise), and
`trails()`, `camera.{mode(), setMode('free'|'director'|'walk'|'fly'), walkTo(x, z), followTrail(name),
navPose(), views(), view(), goToView(id, instant?), cycleView(step?),
tour(), zoomBy(f), dollyBy(m), resetView(), state(), markers(), avoid(), setAvoid('soft'|'strict'|'off'),
saveViewAt(x, y, z, {name?, instant?}), saveView(name?), saveViewAtScreen(px, py), savedViews(),
goSaved(id, instant?), renameSaved(id, name), removeSaved(id), link(), pick(px, py), project(x, y, z),
resetCamera(), cameraMoves(mode?, speed?), cameraPose(), shot(), route(), freeLook(), offShot(), returnToShot(),
lens(), lenses(), setLens(mm|null), stepLens(±1), breath(), setBreath(b), dof(), setDof({on, fstop, focus,
distance, format, peaking}), focusAt(x, y, z), pickFocus(on?), panel(open?), panelState(), shotBar()}`,
`wordmark()`, `wordmarks()` (id, name, status, why), `setWordmark(id)`, `replayWordmark()`. Invalid ids throw an error naming the valid values.

**Field-map API — `__twlt.map`:** `open(on?)`, `close()`, `state()`, `places()`,
`select(id|null)`, `modes()`, `setMode('guided'|'wayfinding'|'glide')`, `travel(id?, mode?)`,
`pause()`, `resume()`, `cancel()`, `route(id?)`, `params()`, `setParams({...})`,
`resetParams()`, `defs()`. `state()` includes `open`, `ready`, `generation`, `selected`, `mode`
and `journey` (destination, status, remaining route metres and straight-line distance).
`route()` returns `{points:[[x,y,z]...], length, joinDistance, gap, trails}`, or null.
Invalid destinations, modes and parameters throw rather than silently falling back.

**QA tools** (`tools/`, all via one headless Chrome from `_OS/lib/headless-chrome/`, dev server on 5242):

| Command | What it does |
|---|---|
| `npm run verify` | every look × dark (dawn, noon, sunset, night) + light sunset → `_design-reviews/after/`; non-blank luma check, 90-frame perf, 20-swap leak check → `verify.json`; prints `VERIFY PASS`/`FAIL` |
| `npm run posters` | per-look poster at its best hour → `public/looks/<id>.webp` (picker + no-WebGL veil) |
| `node tools/closeups.mjs` | terrain / trees / water / sky close-ups per look → `_design-reviews/closeups/` |
| `node tools/shot.mjs --eval '<js>' --tag x` | one screenshot after arbitrary `__twlt` calls |
| `node tools/water-shots.mjs --out <dir>` | 12 lake poses (+ `--seq N` motion frames, `--uncapped --noshots` perf) with composite/mirror GPU ms |
| `node tools/mobile-check.mjs` | Small phones, landscape and touch tablets; field-map travel/focus/compass, panel exclusivity, hover-free actions, real touch gestures, contrast, gallery rotation, reduced motion and desktop. `--built` serves `dist/` on a temporary port and closes it afterward; `BASE=` targets another server. `--only map,map-hints,landing,touch,affordances,gallery,desktop` selects groups; `map-hints` checks the map/launch/land layout in both themes and touch orientations. Output: `.scratch/mobile-check/`. |
| `node tools/map-network.test.mjs` | Trail routing across junctions, dry endpoint connectors, rejected water/cliff approaches and disconnected/empty networks. |

Review pages: `_design-reviews/2026-10-27-twlt-looks.html`, `2026-10-27-twlt-shaders.html`,
`2026-10-27-twlt-camera-v2.html`, `2026-10-27-twlt-wordmark.html`, `2026-10-27-twlt-water.html`,
`2026-10-28-twlt-camera-axe-kiln.html` (Axe & Kiln's camera port: shot bar (since retired), panel, lenses, DOF, key map).

### Sound (`src/audio/`) — procedural nature soundscape (2026-10-28)

Every sound is synthesised live with Web Audio. There are no recordings and no audio files. The sound is
**off until the visitor turns it on**: use the **Sound** button in the top chrome or the **H** key
(it is in the shortcut sheet). The choice is stored in `twlt-sound`. On the next visit it resumes on the
first gesture, and the button shows a quiet *pending* state until then.

- **Files:**
  - `SoundToggle.ts` is the chrome button and lifecycle. It is always loaded, but stays tiny until first
    enable.
  - `runtime.ts` lazy-imports the synthesis chunk on first enable.
  - `Soundscape.ts` is the Web Audio graph, the schedulers and the one-shot voices.
  - `voices.ts` holds the synths: FM/additive birds, loon, owl, frogs, crickets, pops and laps.
  - `noise.ts` holds the decorrelated stereo noise buffers.
  - `mix.ts` is a pure `drivers → target gains/filters/rates` function. **This is the tuning surface.**
  - `drivers.ts` holds `SceneProbe`. It samples the camera, time of day and view, the baked distance to
    water, tree density and the distance to the campfire, and gives each placed voice its position and
    stereo pan.
  - `levels.ts` holds the user levels, persisted in `twlt-sound-levels`.
- **Layers:** each one is a continuous, eased function of the drivers.
  - **Wind:** always on. It gets whistly up high and is soft in the forest.
  - **Canopy:** rustle near trees, following the gusts.
  - **Lake:** laps at the shore, hull knocks in the canoe view, and a faint far wash that breathes.
  - **Campfire:** spatialised to the fire's position, and louder at night.
  - **Birds:** ten individuals drawn from eight voices (chickadee, sparrow, thrush, junco, robin,
    woodpecker, raven, twitter) perch on land 34–190 m away. There is a dawn chorus peak,
    sparse song at midday and none at night.
  - **Night:** crickets from dusk, frogs near the lake, a rare owl, and a rare loon (wail or tremolo) at
    dusk and at night.
  - **Fog:** the fog view applies a lowpass muffle and thins the birds.
- **Runtime:** the mix updates at about 12 Hz (every 80 ms) with `setTargetAtTime`, with no per-frame work. Voices are capped
  at 6 birds and 24 voices in all. A soft limiter has a ceiling of about −1.8 dBFS. Sound fades in over
  1.8 s and out over 0.9 s. The context suspends when the tab is hidden.
  - An automated browser (`navigator.webdriver`) never auto-resumes a remembered *on*, so captures stay
    silent.
  - `/wood/` never loads it.
- **Tune:** the ⌘⇧D **Sound** section has master volume, the per-layer levels (0–2), wildlife density
  and spatial width. Mix curves live in `mix.ts`.
- **Agent API:** `__twlt.sound`
  - `state()` returns on, status, the live gains per layer and the drivers.
  - `enable()`, `disable()` and `toggle()`.
  - `setLevel(key, v)`, `levels()`, `resetLevels()` and `defs()`.
  - `trigger(id)` plays a one-shot. The ids are `'loon' | 'loon-tremolo' | 'owl' | 'bird' | 'bird:<species>' | 'flock' | 'frog' | 'pop' | 'hiss' | 'lap' | 'knock' | 'drip'`;
    `triggers()` lists them.
  - `render(seconds, events?, seed?)` renders the same graph offline.
- **Record and analyse clips:**
  - Run `node tools/sound-clips.mjs [--only dawn,peak] [--solo] [--noshots] [--seconds 18] [--wav]`.
  - It renders the 8 review scenes offline to `.m4a` with stills. It reports LUFS, true peak, DC,
    sample-jump clicks, movement and spectral centroid, per layer with `--solo`, and writes
    `clips.json`.
  - Crackle, pops and frog onsets count as "clicks" by design.
  - Review page: `_design-reviews/2026-10-28-nature-sound.html`.

### Wordmark (`src/brand/`)

The logo is **custom-drawn SVG**, not type: original letterforms built as polygons in code. It uses no
font files and no outlined font. The default is **Summit**, carved wood-type capitals. "THE WILD" sits
over "LESS TRAVELED", the W climbs out of the cap line as a peak, and a snowline is cut into the peak.

- **Motion:** on load the letters rise out of the haze from behind a baseline, peak first, then outward,
  and the second line settles in. The idle is a slow alpenglow on the peak. Reduced motion shows the
  final frame with no animations.
- **Files:**

  | File | Role |
  |---|---|
  | `geom.ts` | noise, the pen outliner, roughening, clipping |
  | `glyphs.ts` | the skeleton alphabet + kerning |
  | `lockup.ts` | set lines into a lockup |
  | `kit.ts` | the `MarkDef`/`MarkBuild` contract + the WAAPI motion vocabulary |
  | `marks-carved.ts` | summit, woodcut, badge, blaze, `summitMonogram` |
  | `marks-drawn.ts` | contour, drybrush, trail, ember |
  | `index.ts` | registry, `VERDICT`, `resolveWordmark`, `mountWordmark`, `applyFavicon` |

- **Contract:** a mark's `build(uid)` returns `{ w, h, svg, intro(svg, delay), idle?(svg), introMs }`.
  Intros fill backwards, so their first frame is already the "before" state.
- **Switch:** the order is `?wordmark=<id>`, then localStorage `twlt-wordmark`, then `summit`.
  `classic` is the old Playfair italic line and the fallback; it is archived in
  `_iterations/2026-10-27-wordmark-playfair-v1/`. The agent API is `__twlt.wordmark()` /
  `wordmarks()` / `setWordmark(id)` / `replayWordmark()`. Killed directions stay reachable.
- **Verdicts** (`VERDICT`):
  - winner: summit;
  - alternates: woodcut, badge, contour, drybrush;
  - killed: trail, ember, blaze.

  The review page is `_design-reviews/2026-10-27-twlt-wordmark.html`, generated by
  `node tools/wordmark-review.mjs`. That generator reuses cached stills in
  `.scratch/wordmark/png/<look>-<t>-1440.png`. Those stills had a UI artifact at viewport (0,0), and the top-left
  12×30 px was patched.
- **Integration:**
  - `Overlay.mountMark()` puts the SVG inside the kept `.brand-title` (`role="img"` + `aria-label`).
    It adds `.brand-title--mark` and dispatches `twlt:wordmark`. `main.ts` re-runs `calmTitle()`
    on that event, so the shader calm rect is the SVG's real box.
  - **Tone:** `Overlay.setLook()` sets `data-tone="dark"` on the paper-stock looks (sumi,
    pyrograph): dark ink with a paper halo. Every other look gets `light`: warm cream `#EDD3A0`
    under a three-layer dark `--wm-halo`, with `--wm-accent` = `--look-accent`.
  - **Size:** `--wm-h` is 62 px on desktop and 46 px under 720 px. Badge is ×1.35
    (`HEIGHT_SCALE`).
  - The mark also writes a peak monogram favicon. `classic` restores `/favicon.svg`.
- **Boot choreography:**
  - The mark mounts 350 ms in. Its ~2.2 s reveal plays while `startBootCue()` holds it centred at
    `--wm-boot-s` (2.1 desktop, 1.6 mobile; text keeps 1.4 / 1.15).
  - Centring is instant (`html.is-booting .brand-title--mark { transition: none }`). Removing
    `is-booting` hands the mark to `glideHome()` in **`src/brand/choreo.ts`** (2026-10-29): an
    anticipation dip, an arcing, banking flight home with per-letter stagger and motion blur, then
    sparks, mist and a sheen on landing (`.is-gliding` in `style.css`). Every number is in
    `LOGO_MOTION` (glide ms, arc, anticipate, bank, lag, stagger, blur, fx), tunable in ⌘⇧D → Logo
    motion and via `__twlt.logoMotion()` / `setLogoMotion()` / `resetLogoMotion()`;
    `__twlt.replayEntrance()` replays the whole arrival. Reduced motion lands without the flight.
  - **`place()` measures `offset*`, never `getBoundingClientRect`.** The rect includes the boot
    transform, so a second `place()` (on `fonts.ready`) measured dx = 0 and stranded the mark in
    the corner at 1.4×.
- **Known weak spots:** edge contrast dips (p5 ≈2.7–3.4) where white topo contour lines and Ben-Day
  dots cross the letters in day light. Medians are ≥4.4 everywhere.

### Pyrography Gallery (`src/wood/`) — "The Burning Room" (Opus 5.5, 2026-10-28)

A candlelit museum of burned wood. Each piece hangs in its own pool of picture light under a brass
picture lamp, on a living wall of basswood (light) or charred walnut (dark). Each piece burns in from
its blurred placeholder behind an ember front, the way a pyrography pen draws it. The review, with
before/after stills, video and a critique log, is in `_design-reviews/2026-10-28-wood-opus.html`.

| File | Role |
|---|---|
| `main.ts` | Orchestrator: renders the page from `data.ts`, runs the entrance, exposes `window.__wood` |
| `data.ts` | All copy, **verbatim**, and slugs (= deep links). Never reword. |
| `images.generated.json` | Manifest written by `tools/wood-images.mjs` (sizes, LQIP data URIs, original) |
| `atmosphere.ts` | The wall: one raw-WebGL1 fragment shader (grain, lamp pool leaning to the pointer, hero smoke, dark-only embers). Below CSS resolution, DPR-capped, paused when hidden, a single still under reduced motion; `.no-webgl` CSS poster fallback |
| `gallery.ts` | The hang: mounted pieces sized from the manifest (no CLS), LQIP → burn-in on first sight (permanent), staggered ↔ grid FLIP |
| `burn.ts` | Burn-in canvas: a low-res noise threshold front, a scorch ahead of it and an ember line on it; hands off to the `<img>` invisibly |
| `textburn.ts` | Words burned in by a travelling ember front (CSS masks, `--x` per word); reversible |
| `viewer.ts` | The viewing room (lightbox): FLIP lift from the wall, one retargetable progress value, ←/→, Z detail, L loupe, +/−/0 zoom, wheel/pinch/double-tap/drag, swipe, layered Esc (loupe → fit → close), deep links `/wood/#<slug>`, browser Back closes |
| `scroll.ts` | One smoothed scroll value (hero handoff, nav glass, parallax, lamp travel, rings) + IntersectionObserver reveals that rewind below the fold |
| `rings.ts` | The Craft illustration: a log cross-section whose rings are drawn as you scroll (seeded SVG) |
| `cursor.ts` | The pen tip (fine pointers only): brass nib, cooling scorch trail, resting smoke; verbs come from `[data-cursor]` (View, Zoom, Fit, Close) |
| `config.ts` | ⌘⇧D params and sections (Hang, Light & atmosphere, Motion, Pen tip, Loupe) |
| `theme.ts` | Light/Dark/System on `twlt-theme`, light by default; `is-theming` for 700ms during the swap |
| `ease.ts`, `loop.ts` | Named cubic-bezier eases, retargetable tweens, a critically damped follower; one rAF for the page that stops while hidden |
| `vendor/design-controller.js` | Vendored `_OS/lib/design-controller` vanilla build (the standalone Vercel build cannot reach `../_OS`) |
| `style.css` | All styling and tokens, with light and dark tuned independently |

- `wood/index.html` is the entry, with a pre-paint theme script. `wood/images/` holds the originals; never modify them.
- **Web images:** run `node tools/wood-images.mjs` after adding or changing a photo. It writes `public/wood/images/web/<slug>-<w>.webp` (capped at native width) and the manifest. A new piece also needs an entry in `data.ts`.
- `Guardian.jpeg` and `wildlife-trio.png` are in `wood/images/` but unpublished: they have no title or details. Never invent them.
- **Archive:** `/wood/v1/` = `wood/v1/index.html` + `src/wood-v1/*` (a frozen copy of the old gallery). It still reads `twlt-design-config`'s v1 keys, which `config.ts` keeps.

#### Real 3D boards and the drawn mark (2026-10-29)

Each board is lifted out of its flat-lay photo and hung as a lit slab, and the gallery name is a drawn
mark rather than a font. The review is `_design-reviews/2026-10-29-wood-3d-logo.html`; its builder is
`.scratch/wood-3d/build-review.mjs`.

| File | Role |
|---|---|
| `slabs3d.ts` | **One shared three.js canvas** (`position: fixed`), lazy-loaded after first paint. It draws every board slot that is near the viewport as a slab with thickness: rectified albedo, a relief normal from the height map (burned lines sit below the surface), a basswood end-grain edge or live bark, sheen, the picture lamp plus a raking light that follows the pointer, and a shadow quad on the wall. It also handles hover tilt and swing about the hanger (spring), scroll parallax, the lift into the viewer, drag-to-turn and burn-in (`burn(slug, …)`). A board that has not burned yet is bare basswood with a faint graphite "pencil transfer". It renders only when dirty, caps DPR (`dprCap`, default 2), and stops while hidden or off screen. Textures load at 512 or 1024 from the on-screen size × DPR. |
| `panels.source.json` | Hand-authored corner quads (TL, TR, BR, BL in the original photo's pixels, at the bark's outer extent), `aspect`, `live` edges (`left`/`right`/`top`/`bottom`), `thickness`, `radius`. Edit this to re-cut a board. |
| `panels.generated.json` | Written by the pipeline; merged into `data.ts` as `work.panel` (`albedo`/`height` URLs by size, px, live edges) |
| `logo.ts` | The drawn mark: `LOGOS` (`burnt-summit` default, `brand-iron`, `single-line`, `plaque`), `buildLogo`, `mountLogo(host, id, { animate, delay, speed, idle })` → `{ replay, finish, destroy }`, and `woodMonogram(size)`. Glyph geometry is **imported unchanged from `src/brand/`** (the valley's carved Summit wordmark), then re-stroked as burned line work: a scorch, the ink, and an ember that runs along each stroke. Ink colours are CSS vars (`--logo-ink/-scorch/-hot/-tip`, `--logo-scorch-k`, `--logo-halo-k`) on `.nav__brand`/`.foot__title`, set per `[data-mode]`. |

- **Panel pipeline:** `node tools/wood-images.mjs` runs `tools/wood-panels.py` (Python + Pillow + numpy). That script rectifies each quad, masks the live edge into alpha, and derives the height map from the burn lines (dark, thin strokes are deep). It writes `public/wood/images/panel/<slug>-{albedo,height}-{512,1024}.webp` and the outline polygon (in uv) to the manifest. The originals are never touched. Only the five published pieces have a panel; a piece without one keeps the flat CSS hang.
- **Fallbacks:** with no WebGL, a failed three.js import, or `slabs: 'off'`, it falls back to the 2026-10-28 CSS hang (`html.has-slabs` is never set). Under reduced motion there is no tilt, swing or parallax, the viewer opens with a crossfade, and the logo is drawn already burned. In the viewer, P switches between the rectified board and the full studio photograph (`viewMode`).
- **Touch:** each placard has a visible View piece link, theme/layout icons carry text labels, and
  the viewer explains turn, zoom and pan gestures without the desktop cursor. Drag turns the board
  in the viewer. Device tilt is an opt-in button that asks for permission on iOS.
- **Mobile viewer:** short landscape places the caption beside the board. Fit follows the measured safe
  stage and caption on resize; intentional zoom remains zoomed. A remaining pinch finger continues to pan.
- **Favicon:** `node tools/wood-logo.mjs` writes `public/wood/favicon.svg` (the peak-W monogram, light and dark via `prefers-color-scheme`) and `.scratch/wood-3d/logos.json` for reviews. Re-run it after changing `logo.ts` or `src/brand/`.
- **Wall grain:** the `grain` param (default 0.5; 1 = the original contrast) scales the wall's band contrast. Light and dark are tuned separately in `atmosphere.ts`.
- ⌘⇧D gained **Boards (3D)** (real boards on/off, tilt, swing, tilt spring and damping, burn relief, raking light, sheen, thickness, lens, lift depth, pixel-ratio cap) and **Logo** (mark). **Grain** is under Light & atmosphere.
- Playfair Display is no longer loaded on `/wood/`.

#### Valley portal (2026-12-02)

The gallery ends with a small living valley on a turned-wood plinth, before the footer.
**Step into the wild** and the miniature share one native link to `/`: one tap or Enter
enters the main scene, without a hover step, drag mode or delayed navigation. Swiping on
the miniature still scrolls the page.

- `portal.ts` owns the invitation, lazy loading, pointer response and lifecycle; `portal.css`
  uses the room's existing light/dark tokens. Existing artwork and gallery copy are unchanged.
- `portalGeometry.ts` adapts the portfolio's `ChrisWangDesign/js/portal/world.js` terrain and
  plinth by value. `portalScene.ts` draws the horn, forest, lake, canoe and fire in a small,
  independent three.js scene. It never imports the landing engine or runs its terrain bake.
- The renderer loads within 480 px of the finale, caps DPR at 1.5 by default and draws at
  30 fps on fine pointers / 24 fps on touch. It stops drawing offscreen, while hidden and
  during artwork inspection. Reduced motion is a still; a lost/unavailable WebGL context
  keeps the engraved SVG fallback and the working link.
- **Valley portal** in the design controller tunes `portalMotion`, `portalParallax` and
  `portalDpr`, stored with the existing gallery config. `__wood.portal.state()` reports
  loading, visibility, frame count and render cost; `.enter()` follows the link;
  `.freeze(seconds|null)` gives deterministic stills or resumes the living scene.
- QA: `node tools/wood-portal-check.mjs --built` covers lazy loading, real rendered content,
  both themes, phone rotation, touch scroll/entry, keyboard/Back, reduced motion, paused
  rendering, design controls, no WebGL and context loss. Captures: `.scratch/wood-portal/`.

### Gallery Layout Modes
- **Staggered**: one piece per row, alternating left/right, with a placard beside it
- **Grid**: a salon hang of two columns, with placards below
- Toggle via the nav, ⌘⇧D (Hang → Layout) or `__wood.setLayout()`; the switch FLIPs, anchored on the piece at the viewport centre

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
- **`twlt-theme`** — `'dark' | 'light' | 'system'`, shared by the gallery (`src/wood/theme.ts`, plus the pre-paint script in `wood/index.html`) and the landing picker (`src/look/Picker.ts`).
- **`twlt-look`** — the landing's look id (`src/look/Picker.ts`).
- **`twlt-design-params`** — the landing's Cmd+Shift+D values (`src/look/design.ts`).
- **`twlt-design-config`** — the gallery's ⌘⇧D values (`src/wood/config.ts`, `schema: 2`). v1's flat keys are kept beside the new ones so `/wood/v1/` still reads them. Since 2026-10-29 it also holds `grain`, `logo` and the Boards keys (`slabs`, `tilt`, `swing`, `tiltSpring`, `tiltDamping`, `relief`, `rake`, `sheen`, `thickness`, `fov`, `liftDepth`, `dprCap`). Missing keys take their defaults, so there is no migration.

No sqlite, no Electron userData, no server-side state.

## API / Tool Surface

No HTTP server, MCP, IPC or WebSocket. The landing exposes `window.__twlt` (see 3D Landing) so agents and the QA tools can drive looks, time, quality and the camera.

The gallery exposes **`window.__wood`** (`src/wood/main.ts`):
- `pieces()` → `[{ n, slug, title, medium, dimensions, pixels, link }]`
- `open(slug)`, `close()`, `next()`, `prev()`, `zoom(z)`, `loupe(on?)`
- `layout()`, `setLayout('staggered' | 'grid')`
- `theme()`, `setTheme('light' | 'dark' | 'system')`
- `params()`, `defaults()`, `set(key, value)`, `panel(open?)`
- `skipEntrance()`, `burnAll()`
- `boards()` → `{ ok, enabled, ready[], fps, dpr, drawn }`, `setBoards(on)` (the 3D slabs or the CSS hang)
- `viewMode()`, `setViewMode('panel' | 'studio')` (in the viewer: the rectified board or the studio photograph), `tilt()` (device-tilt state)
- `logo()`, `logos()`, `setLogo(id)`, `replayLogo()`; `set('grain', n)` for the wall grain
- `portal.state()`, `portal.enter()`, `portal.freeze(seconds|null)`; `set('portalMotion'|'portalParallax'|'portalDpr', n)` for the gallery's miniature valley invitation
- `state()` → `{ viewer: { open, slug, zoom, loupe, progress }, layout, theme, resolvedTheme, entranceDone, webgl, reducedMotion, scrollY, burnt[] }`

## Cross-Project References

| Direction | Project/Path | Relationship | Notes |
|---|---|---|---|
| synced-with | `chriswangux/the-wild-less-traveled` (GitHub) | Standalone repo mirror via `git subtree push --prefix=TheWildLessTraveled twlt main` | Vercel deploys from this standalone repo |
| deployed-through | Vercel project `the-wild-less-traveled` | Standalone Vercel project — NOT routed through `_deploy/chrisos` | Domain `thewildlesstraveled.com` |
| depends-on | `_OS/lib/shader-library/` | Shared GLSL library, **vendored** | Copied into `src/vendor/shader-library/` by `npm run sync:shaders` (standalone Vercel builds cannot reach `../_OS`). TWLT is its first consumer. |
| depends-on | `_OS/lib/headless-chrome/` | QA screenshots | `tools/lib.mjs` launches the one browser `verify`/`posters`/`closeups`/`shot` use. |
| depends-on | `kw-loop/films/knowledge-work-loop/standalone-video-GPT6Astra/node_modules` | QA tooling | Existing borrowed Playwright installation; path follows the KW Loop collection restructure. |
| depends-on | `ChrisWangDesign/_iterations/briefs/2026-10-26-twlt-opus-brief.md` | The rebuild brief | Requirements for the procedural world, looks, quality tiers and QA. |
| depends-on | `Axe & Kiln/` (`_OS/lib/axe-kiln-3d/`) | Camera design & pipeline source | Shot bar, ↺ return, Glide/Cut + speed, the Bézier route planner, lenses, docked Camera panel + plan, thin-lens DOF, operator breath, `scrollFade`. **Ported, not imported** — re-implemented in vanilla three.js (`CameraPanel.ts`, `Dof.ts`, `CameraRig.ts`; `ShotBar.ts` retired 2026-10-29); no live dependency. Can also be synced via `Axe & Kiln/tools/sync-pipeline.mjs`. |
| linked-from | `ChrisWangDesign/` (`#wilderness`, `js/portal/`) | Portfolio finale invites visitors here | chriswang.design ends with a 3D miniature of this world and a teleport link to `https://thewildlesstraveled.com`. Its Two Forks colours are a by-value copy of `src/look/looks.ts`. Idea, not built: a reciprocal "back to the studio" link from here. |

## Design Language

Gallery (`src/wood/style.css`): a basswood + brass light palette and a char + ember dark palette, tuned independently (tokens include `--mat`, `--brass-1/2/hi`, `--ember`, `--hot`, `--char`, `--pool`/`--pool-a`, `--shadow`, `--viewer-bg`). Type: `Cormorant Garamond` for display and body, `Instrument Sans` for labels (it replaced JetBrains Mono on 2026-10-28). The v1 palette lives on in `src/wood-v1/style.css`. The spec's "Revision · 2026-10-28" section records this change. Headings on `/app/` use `Inter` with its own dark/light token set.

Visual design spec: `_designCenter/style-specs/wood.html` — standalone HTML spec covering philosophy, colors, typography, motion, cursor, layout, effects, config. Source of truth for the gallery's visual design. Open via `file:///Users/chriswang/ChrisOS/_designCenter/style-specs/wood.html`.

## Build / Deploy

Standalone Vercel project — NOT routed through the `chrisos` Vercel project.

- **Domain**: `thewildlesstraveled.com`
- **Vercel project**: `the-wild-less-traveled` (standalone, `deploy.manifest.json`)
- **Deploy command**: `cd TheWildLessTraveled && npx vercel --prod --yes`
- **Build**: `tsc && vite build` → `dist/` (runs on Vercel)
- **Upload scope**: `.vercelignore` allows only the MPA build inputs and runtime assets;
  local scratch data, design reviews and internal docs are not uploaded.
- First deployed: 2026-03-02 · Last updated: 2026-12-01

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

- Default theme: light on `/wood/` (`src/wood/theme.ts`), dark on `/` (`src/look/Picker.ts`).
- `/wood/`: `main { overflow-x: clip }` is load-bearing. Without it the picture-light pools widen the phone layout viewport to ~433px and clip the nav.
- `/wood/`: screencasts lag theme swaps by ~1s under recording load; check computed colours before "fixing" a slow transition.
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
