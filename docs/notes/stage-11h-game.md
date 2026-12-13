# Stage 11h (H): every building is its model, in the game

Agent H, client only (no change in `src/sim/`). Branch from main at 4226ed9.
For the coordinator: everything BUILD_LOG and DESIGN need is here.

## What changed

- **Models are the only buildings.** Every sim building type, the Spirit Circle
  and the Campfire are drawn by `ModelBuildingView` (`src/client/model/lodgeView.ts`):
  one model per type (seed 1), one `InstancedMesh` per type per mesh kind
  (solid, feathers, cloth), sharing one instance matrix and the `iTint`, `iFx`,
  `iFx2` attributes. `EntityView.drawBuilding(view, id, dir, type, face, facing, camera, time, o)`
  always draws a model; there is no picture path left.
- **Tower:** the unit inside stands on the model's `extra.stand`
  (`towerStandPoint`, `model/buildingRules.ts`).
- **Balloon Lodge:** while a built balloon waits at its yard (idle, on the
  ground, within 0.9 cells of where it was launched) the lodge is drawn from
  the draw key `balloon_lodge|hide`, its geometry built with `withoutParts`
  minus `BALLOON_PARTS`. The balloon waits at `extra.balloonWait`.
- **Dock:** the slipway and pier face the sim facing (the shore side,
  SPOT_SHORE); a new canoe waits at `extra.pier`, bow out, and while it waits
  the model's own canoe (parts of kind `canoe`) is hidden the same way
  (`dock|hide`).
- **Spirit Circle:** drawn as its model with the worn prayer path decal;
  praying units are pushed out to the stones' outer radius plus 0.12 cells
  (`circleStoneRadius`, `clearOfStones`) on the sim's prayer ring. A fallen
  circle is greyed and scorched.
- **Campfire:** the fire stays the existing flame effect, now at
  `anchors.fire[0]`; its smoke at `anchors.smoke[0]`.
- **Anchors drive the effects** (`model/buildingLife.ts`, `buildingFx.ts`):
  smoke from `anchors.smoke`, small fires from `anchors.fire`, dusk light pools
  at the door, `anchors.lanterns` and `anchors.windows`; the Ember pit flames at
  `extra.pit`, the Truth medallion glow at the model's top. Contact shadows are
  fitted to each model's footing (`modelContactSize`).
- **Fog:** remembered (not seen) buildings are greyed in the shader (`iFx2.x`).
- **Sites** assemble bottom up from the sim's own build state
  (`modelBuildProgress`: stones while the wood comes, then the parts by
  `aOrder` with the build work); the newest parts settle in from a little above
  (`SETTLE_BAND`). The scaffold, stakes and plot pictures are gone; a plain plot
  mark stays (stronger while levelling, fading once built).
- **Fire:** burning darkens toward charcoal with glowing edges, cracks and a
  flickering rim (pixelLook FRAG). Charcoal sinks the roof clearly: everything
  above 40% of the model's height sinks by 60% of its height above that
  (`CHAR_SINK_MODEL`, was a fixed small sink). Collapse drops the parts in
  `aOrder`, top first, falling and spreading out (`FALL_BAND`), with dust where
  they land, within the sim's existing 4 s.
- **Build menu, building panel:** portraits rendered from the models once at
  load (`model/portraits.ts`): each model at the start camera's pitch (71°
  below the horizon at distance 55), turned 25°, at noon, into one atlas
  canvas, cut into data URLs. The minimap draws squares, not pictures, so it
  needed nothing.
- **Placement ghost:** the model itself, see-through, rim-lit, tinted green
  where it fits and red where it does not (`ModelGhost`), over the ghost plot
  and the door arrow. It is its own group: no outline, no shadow.
- **Far version:** beyond 55 cells from the camera (`LOW_DETAIL_CELLS`; at the
  default zoom nothing in the village is that far, so it shows when zoomed out) each type is drawn from a simpler model: the
  trimmings (carvings, decals, charms, props, pennants) and every other
  footing stone and feather dropped, parts under 0.14 steps dropped, lights,
  doors and crowns always kept, and all merged into one mesh (one draw call a
  type instead of three). Deterministic: it is worked out from the model
  alone. `&lowdetail=0` turns it off.
- **Debug:** `?debug=model` still shows each model beside its v6 painting
  inset (now `public/assets/v6insets/<id>.png`); the painted 11f shape beside
  it is gone, and `&painted=` is ignored. `window.spirit.models` = `{ view,
  outline, look }` replaces `looks3d` and `lodgeStyle`.

## Removed

431 files deleted, 11 moved (`git diff main --stat`).

- **Settings and switches:** the Buildings Flat / Relief / Shapes setting and
  its debug buttons and upgrades, Shift+B, `?buildings3d=`, the Lodge style
  setting (Painted / Modelled) and `?lodge=`, the foundations (and the
  `FOUNDATIONS` constant), `buildingLook` and `lodgeStyle` in the stored
  settings (old saved values are ignored).
- **Code:** `src/client/buildings3d.ts`, `buildingScale.ts`, `lodgeStyle.ts`,
  `rules6.ts`, `stagesDebug.ts` (`?debug=stages` page; the URL still unlocks
  the coming-soon Dock and Balloon Lodge), `proxyDebug.ts` (`?debug=proxies`),
  `src/client/proxy/` (bake6, library, material, projection, proxyFile,
  shapesView, turntable6 = `?debug=shapes6`, v6), `src/client/relief/buildingLife.ts`
  (replaced by `model/buildingLife.ts`), the building parts of
  `relief/reliefView.ts`, `reliefDepth.ts`, `reliefBatch.ts`, `perfScene.ts`
  (trees, stumps, wood piles and units keep their relief), and in
  `entityView.ts` the building families, picture drawing, scaffold, code
  stages, ground splits, foundations and picture picking.
- **Tools:** `tools/proxy6.mjs` (+ `.d.mts`), `tools/bake11f.mjs`,
  `tools/outlines6.mjs` (+ `.d.mts`), `tools/ts-hook.mjs`; the buildings3d and
  v6 parts of `tools/art3d.mjs`; the building views, four-view and stage
  processing in `tools/process-art.mjs` (building items in the manifest are
  skipped with a warning). `npm run art` is now `process-art` then `art7`.
- **Assets:** `public/assets/buildings6/` (70), `public/assets/baked6/` (90),
  `public/assets/proxies/` (50), `art/proxies/` (10), building depth maps in
  `public/assets/depth/` (46) and `art/depth/` (46), and 80 building sprites in
  `public/assets/sprites/` (`*_front`, `*_back3d`, `*_cloth*`, `*_holed`,
  `*_site/_frame/_charred_front`, the v4 stage pictures and their pad
  comparisons). The 10 `*_v6.png` paintings moved to `public/assets/v6insets/`
  for `?debug=model`. `atlas.json` lost its building `views`; `art/manifest.json`
  lost its 27 building items. Elliott's `art/raw/**` is untouched.
- **Scripts:** `shots11e.cjs`, `shots11e-rules.cjs`, `turn11e.cjs`,
  `shots11f.cjs` (its staging helpers live on in the new `scripts/stage.cjs`),
  `shots11f-renderer.cjs`, `shots11f-rules.cjs`, `shots11f-scale.cjs`,
  `stable11f.cjs`.
- **Tests:** `tests/client/proxyMatch`, `rules11e`, `rules11f`, `scale11f`,
  `shapes`, `shapes6`; `tests/tools/art11e`, `bake11f`, `proxy6`, `touch11f`;
  the building parts of `anims`, `relief`, `stage11`, `lodge11g` (style
  setting), `art`, `art9b`, `art11c`, `atlas`.

## Replaced by

| Old | New |
| --- | --- |
| `rules6.ts` (painted proxies) | `model/buildingRules.ts` (model anchors) |
| `relief/buildingLife.ts` (picture living points) | `model/buildingLife.ts` (model anchors) |
| `relief/contactShadow.ts` (family footprints) | `model/contactShadow.ts` (`modelContactSize`, the model's footing) |
| `proxy/material.ts` light mix, tribe colours | `model/light.ts` |
| `setBalloonHidden` (painted mask) | `balloon_lodge|hide`, `dock|hide` draw keys |
| sprite pictures in Build menu / panel | `model/portraits.ts` |
| plot-shaped ghost + picture | `ModelGhost` + plot |
| `FAMILIES` (footprint, round) | `plotOf(btype)` (sim footprint; round Truth Lodge and Campfire) |
| `scripts/shots11f.cjs` helpers | `scripts/stage.cjs` |

## Frame times

Method: `node scripts/perf3d.cjs <port> 30 10` (headless Chromium on
SwiftShader, no GPU, 1280×800, `?debug=perf3d`: 61 buildings of every type and
400 trees on a paused world, seed 1, rival and fog off), all runs back to back
in one session. 11f is main at 4226ed9 served from a temporary checkout with
`--looks=shapes "--variants=painted:&lodge=painted"` (the 11f Shapes look);
11h is this branch. Load average 4.5–5.7 during the runs (other agents on the
machine), so only the ratios mean much.

| | 11f High | 11h High | 11h High, `&lowdetail=0` | 11f Low | 11h Low |
| --- | --- | --- | --- | --- | --- |
| frame median (ms) | 3299.9 | **3216.6** | 3249.9 | **1850.0** | 2033.3 |
| frame p95 (ms) | 3333.2 | **3299.9** | 3616.5 | **1900.0** | 2066.6 |
| JS median (ms) | 8.2 | 8.0 | 11.0 | 6.8 | 7.6 |
| draw calls | 217 | 288 | 288 | 200 | 240 |
| triangles | 2.99 M | 2.98 M | 2.98 M | 1.78 M | 2.40 M |
| models in view | – | 52 | 52 | – | 52 |

- 11f's figure in BUILD_LOG was 3499.9 ms High; measured again here it is
  3299.9 ms, and 11h is 2.5% faster than that on High.
- On **Low**, 11h is 10% slower than 11f: the Shapes look had a coarser Low
  version (fewer bins); the models draw the same meshes on Low (the outline
  is off there). The far version is the only reduction, and the perf scene's
  camera is close enough that none of its buildings is past
  `LOW_DETAIL_CELLS` (`low` was 0 in every run), so the far version made no
  difference here (the `&lowdetail=0` row is the same within noise). It switches in
  only when zoomed out past the default (the village shots also report `low` 0).
- Draw calls grow by about 3 per type in view (solid, feathers, cloth) plus the
  sun-shadow and outline passes; triangles are the same as 11f on High.
- There are no real-hardware frame times.

## Tests

- `npm test` (`vitest run`): 73 files, 746 passed, 1 skipped, **67 s**
  (load average 1 at the start, 4.7 at the end; after merging main at 68cd2b6).
  The stage's deletions (the 11e/11f bake, proxy and shapes tests) took out
  more time than `game11h.test.ts` (about 2.5 s) adds.
- Before the stage, under load average about 10: 298 s, with only the
  timing limits in `tests/sim/combat.test.ts` failing (11.3 ms and 6.9 ms vs
  6 ms); they passed in the final run.
- `npx tsc --noEmit` clean, `npm run build` passes, `git diff main -- src/sim` empty.

New: `tests/client/game11h.test.ts` (14 tests, about 2.5 s): every type has a
real model and the game's lookup never falls back to the placeholder; door
heights, nothing floating and the same model from the same seed for every
type; 11g's stability test (every 5° and three zooms: bit-identical instance
matrix, sample points fixed, the same UVs, no camera term in the vertex
shader) for every type; one InstancedMesh per type and kind; the far version
(fewer triangles, one mesh, deterministic, swaps at `LOW_DETAIL_CELLS`, never
with `full`); the Tower stand; the Dock's pier out front past the footprint
and its hideable canoe; the Balloon rule and its `|hide` key; the Spirit
Circle inside the prayer ring with praying units pushed out; no removed
folder on disk and no code, atlas or manifest pointing into one; the ghost
and a portrait cell and framing for every type; the Build menu and panel
using the portraits.

## Screenshots

`docs/screenshots/stage-11h/game/` (seed 42, a paused game, never unpaused;
SwiftShader 1280×800 at 2×, JPEG 90; `PORT=5230 node scripts/game11h.cjs
docs/screenshots/stage-11h/game`):

- `village-{day,night}-{000,045}.jpg`: every type round home (the coming-soon
  Dock and Balloon Lodge via `&debug=stages`), five Lodges, the Spirit Circle,
  default zoom (55, pitch 71°), turned 0° and 45°, noon and night.
- `site-000.jpg`, `site-050.jpg`, `site-100.jpg`: a Lodge site at 0%, 50% of its
  build work, and finished.
- `burning.jpg`: a Lodge set alight (fire on, 90 of 300 health).
- `tower-manned.jpg`: a Spearbearer up the Tower (the sim's `towerArrived`), on the stand.
- `dock-canoe.jpg`: a Dock with its new canoe waiting (the model's canoe hidden, `dock|hide`).
- `balloon-empty.jpg`, `balloon-waiting.jpg`: the Balloon Lodge with its own
  balloon, and with a launched balloon waiting in front (its own hidden).
- `build-menu.jpg`: the Build menu with the rendered portraits (and the ghost).
- `ghost-green.jpg`, `ghost-red.jpg`: the Lodge ghost on a free spot, and over the Spirit Circle.

## Decisions

- **Dock canoe:** the model's canoe is hidden while a real canoe waits (they
  would overlap at the pier), by the same draw-key mechanism as the balloon.
- **Commits:** steps 1 to 3 went in one commit (they could not compile apart:
  removing the old looks is what makes the models the only path), then the
  tests and far version, then perf, screenshots and notes.
- **Plot mark kept** under sites (stronger while levelling) and under the
  ghost; no foundations under finished buildings (the model's own stone
  footing does that job).
- **Portrait camera:** the game's start pitch (71°) with a 25° turn so the
  front shows depth; straight on at 71° most models read as a roof.
  Transparent backdrop by keying a dark colour (near the menu's), so
  antialiased edges blend with the menu.
- **Far version:** distance-based at 55 cells, so the default zoom always
  shows the full models (no pop while playing) and zoomed-out views get the cheap ones. Thins
  stones and feathers by every other one rather than by size, because nearly
  every part is above the 0.14-step size threshold; logs, walls and posts are
  kept whole (dropping them opens holes).
- **`?debug=stages`** stays only as the switch that allows the coming-soon
  Dock and Balloon Lodge (the sim and the screenshots need it); its page is
  gone.
- **Fallen Spirit Circle:** greyed 80% and scorched (burn 0.6), not collapsed:
  the sim keeps it standing.
- **Ruins** after the sim removes a wreck: the collapsed model (charred, at
  `COLLAPSED_PROGRESS`), fading out over the existing 12 s.
- **Settings:** old stored `buildingLook` / `lodgeStyle` values are dropped on
  load (the sanitiser ignores unknown keys).
- **v6 insets** moved rather than deleted: `?debug=model` must keep them and
  they are not processed art.
- **`tools/anim-sheets.mjs` `processStages`** is left (now unreachable from
  `process-art`); removing it is a larger art-pipeline change.

## What's weak

- **Low quality is 10% slower than 11f's Shapes on Low** (table). A simpler
  Low version per type (the far version used everywhere on Low, or no
  feathers/cloth meshes) would likely win it back; not done.
- **The far version barely simplifies** (5–15% fewer triangles a type): most
  parts are bigger than a pixel at that distance, and logs, walls and posts
  can't be thinned without opening holes. Its real gain is one draw call a
  type instead of three. A proper far mesh (decimated, or an impostor) would
  need per-type work.
- **Burning reads weakly by day** (`burning.jpg`): the darkening and the glowing
  edges are there but subtle at 57% burn with sunlight on it; the flames carry
  the look. Charred and caving in are clearer.
- **The Dock** (`dock-canoe.jpg`): the waiting canoe sits at the pier end of
  the slipway; when the sim places the Dock a cell back from the water the
  pier ends on the sand, not over the water. The model can't stretch to the
  shore.
- **Portraits** use the start camera's steep pitch (turned 25°): low
  buildings (Campfire, Dock, Spirit Circle) read mostly as roofs and decks.
- **One frame of lag** for the hidden balloon/canoe: VehicleView decides who
  is waiting after the buildings are drawn, so the hide applies the next frame.
- `tools/anim-sheets.mjs processStages` and the building items' skip in
  `process-art.mjs` are dead weight left in the art pipeline.
- Some debug pages that used building pictures (`?debug=sprites`'s building
  sections, `?debug=fx`, `?debug=scale`) now draw models or nothing for
  buildings; they were only checked to compile, not looked at.
