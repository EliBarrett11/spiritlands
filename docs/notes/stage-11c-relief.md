# Stage 11c, part C: Relief mode and polish

Part C of stage 11c (see `stage-11c-contract.md`): depth relief for trees and
(in the Relief look) buildings, contact shadows, chimney smoke and doorway
light pools, and the `?debug=perf3d` performance page. All of it is in
`src/client/relief/`, client-only, with nothing in `src/sim/`.

## Files

| File | What |
| --- | --- |
| `src/client/relief/reliefDepth.ts` | The relief depth texture (one R8 texture the size of the packed atlas, sharing its UVs): pipeline `maps.depth` loaded over each region, the fallback depth for anything without one. |
| `src/client/relief/reliefBatch.ts` | The instanced relief grid and its shader (a port of the sprite shader's look), plus `reliefVertex`, the vertex shader's placement on the CPU for tests. |
| `src/client/relief/reliefView.ts` | Which trees and buildings become relief, their placement, the tree LOD and the Follow turn. The Relief look's building drawer (`registerBuildingDrawer('relief', ...)`). |
| `src/client/relief/contactShadow.ts` | Upgrade 5: contact shadows. |
| `src/client/relief/buildingLife.ts` | Upgrade 4 (part C's share): chimney smoke and doorway pools; also places the contact shadows. |
| `src/client/relief/perfScene.ts` | The `?debug=perf3d` village. |
| `scripts/perf3d.cjs` | The frame-time measurement. |
| `tests/client/relief.test.ts` | Tests (about 1 s). |

## Relief method

Each relief picture is a grid in the plane the flat sprite would stand in: 32 x 32 cells for trees, stumps and woodpiles (`TREE_RELIEF_GRID`) and 40 x 40 for buildings (`BUILDING_RELIEF_GRID`). The vertex shader looks the depth up at the vertex's own atlas UV and pushes the vertex toward the painted viewer by `depth x amp`. The UV is worked out from the grid corner alone, before the push, so the push never changes which texel a vertex shows. A smoothstep over the bottom `RELIEF_PLANT` (12 %) of the picture fades the push to zero at the base line, which keeps the foot planted. The shading normal is mixed toward the relief's own normal (from the depth's slope across the grid) by `RELIEF_NORMAL_MIX` = 0.22, enough to light the bulges without losing the painted light.

The fragment shader is a port of the sprite shader: tribe key recolour, the same lighting, moon rim, night look, effect lights, highlight, flash and grey, haze, dithered fades, holes, char and embers. The relief is opaque and writes depth, so units are hidden by it properly. Building pixels take their depth from the stage 11 two-layer building depth (looked up on the unpushed plane), exactly as the flat building does, so units walk in front of and behind buildings the same way in both looks. Trees take a depth pulled a little toward the camera (more with height), so a slope behind cannot cut into a crown.

**Turning (Follow rule).** A relief faces its painted view and turns about its up axis only as far as it must to stay within `FOLLOW_MAX_DEG` = 35° of the camera. A building's painted view is its door side. A tree's painted view is where the camera stands at its first, unturned heading, so from the default camera every relief tree matches its sprite exactly and turning the camera shows the depth. A tree's tall axis leans toward the screen exactly as the flat sprite does, and the push runs along the line of sight turned with the tree.

**Depth source.** For trees, stumps and woodpiles, `atlas.sprites.<id>.maps.depth`. For buildings, `atlas.views.<id>.maps.depth`, keyed `<id>.front`. Part A's pipeline writes these, and a hand-made `art/raw/depth/<id>.png` wins inside the pipeline. Anything without a map gets a fallback built here from the picture itself (`fallbackDepth`): a round bulge from each opaque pixel's chamfer distance to the edge, a little brightness detail, and a blur. The fallback runs once at start-up, before `EntityView` drops the atlas pixels. Push amounts are a share of the picture's width: trees 0.42, props 0.3, buildings 0.26.

**Which looks.** Trees, stumps and woodpiles are relief in the Relief and Shapes looks. Buildings are relief only in the Relief look: finished and burning lodges, ruins with a charred picture that has depth, and the Spirit Circle. Sites, frames and ghosts stay flat (B's `drawBuilding` hook decides what is offered). `ReliefView` is the Relief look's drawer in buildings3d's registry.

## Tree LOD

`TREE_RELIEF_FAR` = 95 world units from the camera (at `START_DIST` 55 that covers the view). Past it, a tree is the flat sprite. Over the last `TREE_RELIEF_FADE` = 12 units the two cross-fade with the existing bayer dither. The relief discards where `threshold <= flatShare`, and the sprite draws the complementary pixels, so no pixel is drawn twice and none is missed. The Follow turn shrinks to zero across the fade, so both meet at the same picture. Over the perf village at distance 62, about 500 props are relief and about 200 are past the switch.

## Contact shadows (upgrade 5)

This is a soft dark band hugging each finished building's footprint: a blurred rounded rectangle, or a ring for round buildings (the Truth Lodge, Campfire and Spirit Circle). It is an instanced quad with a signed-distance shader and alpha blending, at render order 1.55. That is just before the ground decals (1.6), so it lies under the stage 11 foundation, which covers the middle. The band shows as a soft dark edge round the foundation and on the grass just outside. It is lined up with the building as drawn (its relief placement, or the facing plus the Follow rule) and with the ground normal.

- Constants: `CONTACT_SHADOW` (on). `CONTACT` = strength 0.75, blur 0.42 cells, inner darkness 0.55, fit 0.92 of the footprint, corner 0.35 of the shorter half side.
- Live toggle: `UPGRADES.contact`.
- Looks: Relief and Shapes.

## Smoke and doorway pools (upgrade 4, part C's share)

Both are on in the Relief and Shapes looks, with `UPGRADES.living`. The points are read from `atlas.views.<id>.living` (part A copies the manifest's `living` there). These are proxy-local raw pixels: x right, y up, z toward the painted viewer, with the origin at the footprint centre on the ground. They are turned into world space two ways:
- **Relief:** through the picture. The contract's projection gives the frame point, `screenUp = y cosθ − z sinθ`, row = `anchorRow − screenUp`. That point is then placed on the relief plane.
- **Shapes:** directly. The building's centre (lowest ground) is used with the ground normal as y, the drawn facing (after the Follow turn) as z, and the side axis as x. The scale is the picture's raw pixels per cell.

A test checks that every living point with a `raw` pixel lands on that pixel.

- **Smoke:** `SMOKE` = 1.1 puffs a second at rate 1. Puffs live 5.5 s, grow from 0.2 to 0.85 cells and rise at 0.32 cells/s. They drift with a slowly veering wind (0.22 cells/s) and turbulence, and are made through the stage 11 effects engine (`emitAlpha`, lit). At night they are darker (by up to 0.55). A point whose `what` says "dark" (the Shade Lodge's wisp) puffs smaller, dark grey smoke. A lodge smokes when it is lived in, or always if it is not a hut.
- **Doorway pools:** `DOOR_POOL` is a warm light at each `glowLights` point, lifted 0.25 cells, reaching 3 cells, with intensity 2.2 at full night and a 12 % flicker. They rise at dusk, between sun heights 0.22 and −0.06. They go through the stage 11 dynamic light pool (8 real lights on High, 4 on Low, the rest faked as ground glows). Only the nearest 10 within 70 units of the camera are sent, because a crowd of far doorway lights merged into one oversized faked glow (a bright arc on the ground in the first night shots).
- **Fallback:** if the atlas has no `living`, the old stage 9b smoke points and a door at the front wall's foot are used.
- **buildingFx:** while the living layers are on, `buildingFx.ts` skips its own hut smoke-hole puffs, hut doorway torch light, Ember roof-pit and vent smoke, Shade wisp and Campfire smoke (`buildingFx.living`), so nothing doubles up. The Flat look keeps the old effects.

## Performance

`?debug=perf3d&look=flat|relief|shapes` builds a village of 61 buildings (every type, about 7 each, plus the start lodge) and 400 trees around home. It sets the look, pauses the world, puts the camera at distance 62, and shows a caption with the relief counts. Quality is switched with the in-game setting (`spirit.setQuality`).

`node scripts/perf3d.cjs [port] [frames] [warmup] [--gpu]` runs each look at High and Low. After the warm-up it records:
- rAF intervals;
- the JS time inside the frame callback;
- draw calls and triangles a frame (`renderer.info`, reset each frame and summed over every pass);
- GPU time where `EXT_disjoint_timer_query_webgl2` exists.

**Measured** on 2026-12-12 in this container: headless Chromium with ANGLE on SwiftShader (a CPU rasteriser, no GPU), 1280 x 800, the world paused, 40 frames after 8 warm-up frames per run (SwiftShader manages under one frame a second here, so "a few hundred frames" would have taken hours; the counts are steady from frame to frame). The GPU timer query is not offered by SwiftShader, so there is no GPU time. The Flat and Relief rows were measured before part B was merged. The "Shapes (stub)" rows had relief trees, contact shadows and living layers but none of B's proxies. The "Shapes (B)" rows were measured after the merge, with B's proxies and sun shadows.

| Look | Quality | Frame (ms, mean / p95) | JS in frame (ms, mean) | Draw calls | Triangles | Relief props / buildings |
| --- | --- | --- | --- | --- | --- | --- |
| Flat | High | 2504 / 2600 | 9.7 | 193 | 0.80 M | 0 / 0 |
| Flat | Low | 1348 / 1450 | 7.2 | 176 | 0.74 M | 0 / 0 |
| Relief | High | 3306 / 3483 | 10.6 | 196 | 1.61 M | 300 / 62 |
| Relief | Low | 2116 / 2217 | 9.1 | 179 | 1.55 M | 300 / 62 |
| Shapes (stub) | High | 3147 / 3300 | 12.9 | 195 | 1.41 M | 300 / 0 |
| Shapes (stub) | Low | 1814 / 2066 | 13.8 | 180 | 1.36 M | 300 / 0 |
| Shapes (B) | High | 4370 / 4467 | 9.4 | 213 | 3.64 M | 300 / 0 |
| Shapes (B) | Low | 3094 / 3217 | 8.9 | 196 | 3.59 M | 300 / 0 |

What the measurement says, hardware-independently: Relief costs **+3 draw calls** (two instanced relief batches and the contact shadows) and **+0.8 M triangles** (300 trees x 2048 + 62 buildings x 3200); the JS side is about +1 ms (placement of ~360 reliefs and 62 contact shadows, smoke and pool bookkeeping). On SwiftShader the frame grows by a third (High) to a half (Low), but SwiftShader runs the vertex shader on the CPU, so it overstates vertex cost against fill.

**Estimated** (not measured) for a mid-range laptop (Intel Iris Xe class integrated GPU, or a GTX 1650 class laptop GPU): 0.8 M extra vertices, each with 5 depth-texture reads (1 for the push, 4 for the relief normal), is about 4 M texture reads and 0.8 M vertex shader runs a frame; the fragments drawn are about the same as the flat sprites (opaque, depth tested, so if anything less blending). That is roughly 1 to 2 ms a frame on Iris Xe, well under 1 ms on a GTX 1650. So Relief and Shapes should hold 60 fps wherever Flat has 2 ms to spare; on an integrated GPU already near 16 ms in Flat at High they could drop below 60.

Shapes with B's proxies is the heaviest look. It draws 3.6 M triangles, of which about 2.2 M are B's proxies and their sun-shadow pass, on top of C's 0.6 M relief trees. On SwiftShader it runs 1.75x (High) and 2.3x (Low) the Flat frame. **Estimated** for Iris Xe: 3 to 5 ms more than Flat, which is the look most at risk of dropping below 60 fps on an integrated GPU. Two cuts for B to consider: a lower-detail proxy (or the flat picture) past some distance, and the shadow pass drawn with a coarser proxy.

Proposed cuts on C's side, in order, if Relief or Shapes drop below 60 fps:
1. Tree grid 32 to 20 (`TREE_RELIEF_GRID`): triangles for trees down by 60 %, hardly visible on a 1.6-unit tree.
2. `TREE_RELIEF_FAR` 95 to 70: in the perf view about 300 relief props become about 180.
3. Move the relief normal to the fragment shader (screen-space derivatives of the pushed position), dropping 4 of the 5 vertex texture reads.
4. On Low: building grid 40 to 28, and trees relief only inside 50 units.

## Tests

`tests/client/relief.test.ts`, about 1 s:
- the relief grid never changes a vertex's uv (CPU mirror and the shader's uv line);
- the base stays planted and the push runs along `toward`;
- every tree, stump and woodpile has a depth map or the fallback;
- the pipeline map wins over the fallback;
- the fallback bulges inside and is near zero outside (real PNGs via sharp);
- the LOD switch distance and fade;
- the Follow rule stays within 35°;
- contact shadow sizes for every family (ring for round ones) and the falloff;
- the living points land on their measured raw pixels.

## Screenshots

These are in `docs/screenshots/stage-11c/relief/`:
- `forest_flat.png` and `forest_relief.png`: the same pine grove at a camera turn of 0.6 rad, in the Flat and Relief looks.
- `village_relief_0.png`, `village_relief_0.785.png` and `village_relief_1.571.png`: the perf village in Relief at 0°, 45° and 90° camera turns.
- `contact_on_noon.png` and `contact_off_noon.png`: the same view at noon with contact shadows on and off. The scene is rebuilt per shot, so trees differ slightly.
- `living_dusk.png` and `living_night.png`: Ember Lodge smoke and doorway pools. The warm glow at the top right of both is Campfire smoke lit by its own fire light.
- `village_shapes_0.785.png`: the perf village in Shapes after the merge with B, with relief trees, contact bands and smoke on the proxies.

## Merge notes (touching other parts' files)

Parts A and B are merged in (main at 1af5a7b). C's stub of `buildings3d.ts` is gone and B's file is used unchanged.

- **`src/client/buildings3d.ts` (B's).** C uses:
  - `getLook`, `getTurning`, `UPGRADES.living` and `UPGRADES.contact`;
  - `lookFromUrl`: the perf page sets its `&look=` for the visit only, like `?buildings3d=`, so the player's saved look is not changed;
  - `registerBuildingDrawer('relief', { claims, draw })`. `ReliefView` claims any building whose `art` has a front picture with relief depth. Its `draw(BuildingDraw)` draws the relief and returns a `PicturePoint` on it, so building effects land on the relief.
- **`src/client/proxy/shapesView.ts` (B's).** Read only. In Shapes, `BuildingLife` calls `shapes.placement(...)` and `shapes.lib.get(art)` and honours `SHAPES_FLAT_IN_GAME`. That puts the smoke and doorway pools on the proxy as B places it (origin shift, Follow, round buildings square on). `game.ts` sets `life.shapes = shapes`.
- **`src/client/entityView.ts`** (B also edits `drawBuilding`). The merge keeps B's drawer hook as it is, and C has no code left in `drawBuilding`. C's hooks, marked "stage 11c (relief)", are:
  - the `relief` field;
  - `relief.begin(camera)` at the start of `update` and `relief.end()` in `finish`;
  - the tree and woodpile `prop()` calls, with the flat share passed as the sprite's dithered `fade`.
- **`src/client/game.ts`** (B also edits it; the conflict there was only neighbouring lines, both kept):
  - imports;
  - `ReliefView` and `BuildingLife` built before `EntityView`, while the packed atlas still has its pixels;
  - `relief.setStage11Depth`, and the relief meshes and contact mesh added to the scene;
  - `life.shapes = shapes`;
  - the perf3d block and `paused = !!perf3d`;
  - `buildingFx.living` and `life.update` in the frame loop and in `advance`;
  - `window.spirit` gains `relief, life, looks3d, perf3d`.
- **`src/client/buildingFx.ts`:** the `living` flag (see above).
- **Part A's data:** read only. This is `maps.depth` (sprites and views), `views.<id>.raw` (crop, anchorX/anchorRow, angleDeg) and `views.<id>.living` (smoke `what`/`rate`, glowLights).
- **`scripts/perf3d.cjs`:** a new top-level folder, kept out of A's `tools/`.
- **Contact shadows** are C's alone; Shapes ignores `UPGRADES.contact`. The older stage 11 `DECAL_CONTACT` blob under every building (`CONTACT_SHADOWS` in entityView) is still drawn in all looks. The new band lies round it.
