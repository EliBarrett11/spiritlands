# Stage 11g (M): the building kit, the Modelled Lodge and the pixel look

Client only; nothing in `src/sim/` changed (the Lodge reads `KIN_HEIGHT_MILLI`, the Lodge footprint and `doorPoint` from the sim, read only).

Files:
- `src/client/model/kit.ts`: the kit (seeded part builders, `GeoBuilder`).
- `src/client/model/lodge.ts`: `buildLodge(seed)` (the contract's API).
- `src/client/model/atlas.ts`: the model atlas from Part T's `public/assets/buildings7/`.
- `src/client/model/pixelLook.ts`: constants, toggles, the material factory, the outline pass, half resolution.
- `src/client/model/modelDebug.ts`: `?debug=model`.
- `tests/client/model11g.test.ts`: the model tests (about 1 s).
- `scripts/model11g.cjs`: the screenshots (`PORT=5202 node scripts/model11g.cjs docs/screenshots/stage-11g/model`).

## The kit (`kit.ts`)

Everything is in grid steps: x right, y up, +z the front (the door), with the origin at the footprint centre on the ground. Randomness comes from mulberry32 seeded by the Lodge's seed, so the same seed gives byte-identical buffers.

| Builder | What it makes |
| --- | --- |
| `ringOfLogs` | Upright tubes round a circle, with seeded lean, height and radius jitter. A gap test leaves out the door; each log is its own part. |
| `stoneRing` / `stone` | Flattened, jittered icosahedra (detail 1), flat shaded with box-mapped UVs and sunk a little. They can run over an arc (here they leave the doorway free). |
| `post`, `beam`, `ropeWrap` | Tubes with caps. Posts take rope wraps a share of the way up; beams take rope wraps near each end. |
| `bentArm` | A tapered tube through points, with a rope knot at each bend. |
| `band` | A frustum strip round the y axis, optionally over an arc, with a `radiusAt(y)` floor so it drapes over a curved roof. Strip UVs. |
| `thatchSkirt` | A dome band from `profile(y)` pushed out by `out`. The lower edge is ragged and stepped (shallower at the front). An underside closes it back in to its support, and the `thatch_fringe` strip lies on its lowest 0.1 steps and hangs `fringe` below the edge. It can also cap the top. |
| `decalQuad` | A flat or slightly bent decal, lifted off a surface. |
| `clothQuad` | A double-sided hanging cloth with a small belly. Its sway weight is 0 at the top edge and 1 at the hem. |
| `featherFan` | Curved, troughed, double-sided strips round a point, cycling the three feather decals. The back ones stand taller; sway weight rises root to tip. |
| `lathe` | A solid of revolution. With `planar`, a front-painted decal is mapped flat from the front (the lantern); its clear texels draw dark bronze (mode 3) instead of holes. |

Per-vertex attributes are `position`, `normal`, `uv`, `aMat` (slot, mode, sway weight, outline group), `aShellN` (the normal the outline compares), `aPart` and `aOrder`. Each part records its name, kind, assembly order, mesh (`solid`, `feathers` or `cloth`), its bounding box, and `on`: the parts it rests on, which the touch test uses.

## The Lodge (`lodge.ts`, `LODGE`)

| Part | Size (steps) |
| --- | --- |
| Footing | 14 stones (about 0.15) on r 0.8, leaving the doorway free |
| Walls | 24 log positions at r 0.75, log radius 0.095, 0.68 tall (±0.015). The four in the door gap are left out, so 20 logs plus the 2 posts. A dark liner inside shows through the door. |
| Wall band | Tribe coloured, at y 0.2, 0.085 wide, open at the door |
| Door | Posts r 0.05 at x ±0.23, with rope ties at a third of their height. Lintel r 0.042 with rope ends. **Opening 0.60 tall × 0.36 wide.** |
| Door node | The opening is centred on x = 0 and faces +z, the line to the sim's door node (0, 0, 2) (`doorPoint` for facing 0: one step past the front row). |
| Banner | Cloth 0.30 × 0.42, hung on the lintel's front |
| Windows | 0.24 square, at y 0.4, on the left, right and back |
| Roof | Three skirts on a dome profile, eaves r 1.0 at y 0.66 up to the peak (r 0.15) at y 1.4. Each skirt is 0.055 further out than the one below it. The lowest skirt's rag is 0.012 deep at the front and 0.03 elsewhere, with a 0.04 fringe; its lowest point over the door is above 0.6 (tested). |
| Roof band | Round the middle skirt, 0.14 tall along the slope, tribe coloured |
| Crown | A rope ring r 0.2 from y 1.33 to 1.45, capped. The crown_band (gem and tusks) drapes over the front 130° and down the roof. Ten feathers fan out from inside the ring, with four standing up from the middle. |
| Lantern | A 3-segment bent arm from the roof at 40° right of the front. The lantern body is a lathe 0.27 tall, r 0.075, hanging on a cord at r ≈ 1.25. |

**Measured:** eaves 2.07 wide (including the fringe's flare), 1.70 tall to the highest feather tip, and inside the 3×3 footprint. The geometry is 8213 + 756 + 70 vertices and 7768 + 896 + 96 triangles (solid, feathers, cloth), built in about 40 ms in the browser.

**Anchors:**
- `door`: (0, 0, 0.764).
- `doorTop`: 0.6.
- `lantern`: (0.81, 0.79, 0.96), the light pool's source; G wires the pool in game.
- Extras: `doorNode`, `doorWidth`, `featherTop`, `windows`.

**Assembly order (`aOrder`):** stones 0–0.1, logs 0.12–0.42 one by one round the ring, liner 0.43, wall band 0.45, posts 0.47/0.48, lintel 0.5, banner 0.52, windows 0.53–0.55, skirts 0.6/0.7/0.8, roof band 0.75, crown ring 0.86, crown band 0.88, feathers 0.9–0.965, arm 0.97, lantern 1. The shader discards a fragment whose `aOrder` is above the build progress (`uFx.x` or `iFx.x`).

## Atlas scheme (`atlas.ts`)

- **Two atlases, one layout:** a colour atlas (sRGB, with alpha) and a maps atlas (R glow, G tribe mask). Each mesh has one material, which reads both.
- **Packing:** the 16 slots in `SLOTS` order (Part T's 15 textures and a flat `dark`) are shelf-packed into a 1024-wide atlas, 1024×256 today. Each slot sits in a cell with an 8-texel gutter, and cells are on 8-texel boundaries. The gutter repeats the tile (tiles), repeats only across (the fringe strip), or is left clear (decals).
- **UVs and modes (`aMat.y`):**
  - mode 0, tile: uv is surface distance in steps, and the shader repeats the tile every (tile size / `TEXELS_PER_STEP`) steps. So the slider needs no rebuild.
  - mode 1, strip (bands, fringe): u is in strip widths along the strip and v runs 0..1 across it. One repeat is (tile w / tile h) strip widths.
  - mode 2, decal: 0..1, with v = 0 at the image's top.
  - mode 3: a wrapped decal (see the lathe).
- **Tile repetition:** the vertex shader looks up the slot's rect (`uRects[slot]`, in texels). The fragment shader takes `fract()` of the tile coordinate inside that rect, clamped half a texel from its edge. It chooses the mip level from the derivatives of the **unwrapped** texel coordinate (`textureLod`), so the wrap never makes a seam. The level is clamped to `ATLAS_MAX_LOD` = 3, where the 8-texel gutter is still one texel wide.
- **Tribe colour:** Part T bakes masked texels to grey v. The tint is the tribe colour × linear(v) / linear(214) (`tribeKeyLevel`), the same as the sprites. An untribed Lodge shows the painted royal blue.
- **Decal density:** Part T's decals were shrunk at 80 texels per step. I set `DECAL_TEXELS_PER_STEP` in `tools/art7.mjs` to 213 (matching `TEXELS_PER_STEP`) and re-ran `node tools/art7.mjs`. Feathers are now 21×85, the banner 98×121, the window 53×49, the crown band 117×71, the lantern 33×77 and the fringe 376×60. The art test still passes.
  - Part T's notes and table still say 80.
  - `node tools/art7.mjs --sheet ...` now fails: the contact sheet's cells are smaller than the bigger decals. That is Part T's to fix; the textures themselves are written before the sheet step.

## Pixel-look constants (`pixelLook.ts`)

| Constant | Value | Meaning |
| --- | --- | --- |
| `TEXELS_PER_STEP` | 128 / 0.6 = 213.3 | `kin_idle` is 128 sprite pixels over 0.6 steps (entityView `kinPxScale`), so a Lodge texel is exactly a Kin sprite pixel on screen at every zoom, the default included. A 128-texel tile covers 0.6 steps. The slider runs 32–320. |
| `MIP_START_LOD` | 1.0 | Below 2 texels per pixel the atlas is read at level 0 with nearest filtering. Further out it uses nearest-mipmap-linear levels. |
| `LIGHT_STEPS` | 4 | Sun, moon, the moon rim and the hemisphere ambient each fall in 4 levels. |
| `LIGHT_STEP_EDGE` | 0.1 | The smoothed edge, as a share of a step. |
| Sun shadow | — | Folded in before the sun's steps, so shadow edges are steps too. |
| `BUILDING_LIGHT_MIX` | 0.5 | Kept from 11c/11f, mixing ground-normal light and face light. |
| `OUTLINE_DARKEN` | 0.35 | The outline is the colour under it × this. |
| `OUTLINE_DEPTH_REL` / `OUTLINE_DEPTH_STEPS` | 0.012 / 0.05 | A depth jump bigger than either is an edge. |
| `OUTLINE_CREASE_DEG` / `OUTLINE_GROUP_CREASE_DEG` | 70 / 28 | A shell-normal crease this sharp is an edge, within a part group or between groups. |
| `HALF_RES_DEFAULT` | false | Half resolution is off by default. |
| `MODEL_GLOW` | 1.2 | Glow brightness for the windows and lantern from dusk. |
| `FEATHER_SWAY` / `CLOTH_SWAY` | 0.035 / 0.03 | Sway in steps at wind strength 2.6. |
| `MODEL_LAYER` | 11 | The layer the outline pass renders. |

Also kept: the night grade, cloud shadow, the effects' point lights (light pools), haze, the spell flash, highlight, burn towards charcoal, and charred (the roof sinks above 0.7 steps).

**Toggles:** `PIXEL_LOOK` holds `crisp`, `stepped`, `outline`, `halfRes`, `shadows` and `texelsPerStep`, and `applyPixelLook(atlas)` applies them. With crisp off, the atlas switches to linear filtering.

**Materials:**
- `createModelMaterial(kind, pass)` works for kind `solid`, `feathers` or `cloth` and pass `colour`, `depth` (sun shadow) or `normal` (outline).
- On a plain Mesh it reads the uniforms `uTint` and `uFx`. On an InstancedMesh it reads the attributes `iTint` (tribe colour, on) and `iFx` (progress, burn, charred, highlight).
- `modelMesh(geo, kind)` keeps the three materials on `userData.modelMaterials`.
- `useModelPass(root, 'depth')` swaps them for the shadow render.

**Wind:** `MODEL_WIND` and `setModelWind(strength, speed)` follow buildingFx's `setWind` values. The direction matches `relief/buildingLife.ts` `WIND_DIR`. G should call `setModelWind` from the same callback as `sprites.setWind`.

**Outline (`ModelOutlinePass`, an EffectComposer pass):**
- Each frame it renders everything on `MODEL_LAYER` with its normal material into its own half-float target: octahedral view-space shell normal, view depth and outline group.
- It then darkens 1-pixel edges of the colour it reads.
- An edge is the outer silhouette, a depth jump (on the nearer pixel only), or a shell-normal crease (one side only).
- The shell normal of a log is the wall's radial normal, and of a skirt its smooth cone normal. So logs side by side, thatch rows and the ragged edge's teeth aren't outlined; the skirt edges, fringes, stones, posts, the arm and the feathers are.
- Units and terrain are not in the target, so they are never outlined.
- A unit in front of a Lodge would still get the Lodge's line drawn across it, unless it is put on `MODEL_LAYER` with `createOccluderNormalMaterial(alphaMap)` as its normal material. The debug page does this for its Kin. G: either do the same for the unit sprites, or accept it.
- **For G:** `composer.insertPass(new ModelOutlinePass(scene, camera, cell), 1)`, after the RenderPass and before bloom; set `.enabled` from `PIXEL_LOOK.outline`.

**Half resolution:** `setHalfRes(renderer, basePixelRatio, on, composer)` halves the pixel ratio and sets the canvas to `image-rendering: pixelated`.

## Cost (SwiftShader, 2560×1600, ?debug=model close view, both Lodges, shadows on)

| Setting | ms per frame |
| --- | --- |
| Full resolution | 906 |
| No outline | 747 |
| Half resolution | 330 |

So on the software renderer the outline costs about 18% of the frame, and half resolution is 2.7× faster. On real GPUs these are tiny; the numbers only show relative cost.

**Look of half resolution:** every pixel is doubled. The outline and texels get chunkier and the edges blockier (`halfres_on.jpg`). It reads more "retro" but the Kin sprite gets blocky too. I'd keep it off.

## Screenshots (`docs/screenshots/stage-11g/model/`)

- `side_by_side_{default,mid,close}`: the Modelled Lodge (left) and the painted 11f Lodge (right), with the v6 front painting inset at the bottom right. The default view is the game's start distance (55, pitch 71°).
- `turn_000` … `turn_330`: the turntable.
- `door_front_low*`, `back_low`: front and back views at pitch 22°, with and without the Kin in the doorway.
- `day`, `dusk`, `night`, `night_front_low`.
- `tribe_red`, `tribe_blue`.
- `crisp_*`, `stepped_*`, `outline_{on,off,lines}`, `halfres_*`, `shadows_off`, `tps_80` / `tps_213`.
- `assembly_000` … `assembly_100`.

## What looks weak (honest)

- **Size against the painted Lodge:** by the door rule the Modelled Lodge is clearly smaller than the 11f one. From the game's steep default camera (71°) it is mostly roof: the walls, door and windows hardly show, where the painting (drawn from about 40°) shows a band of wall.
  - That is the camera, not the model; at 22° the proportions read like the painting.
  - Raising the eave would hide less wall, but the spec fixes it at 0.66.
- **The lintel** sits just under the eave fringe and is mostly hidden. So is the top half of the banner.
- **Thatch at 213 texels per step:** the 128-texel thatch tile gives fine rows that read as contour lines from above. That is pretty up close, but busier than the painting's broad layered skirts. At 80 (`tps_80.jpg`) it is chunkier and closer to the painting's rhythm, but then the Lodge's texels are 2.7× a Kin sprite pixel.
- **Wall band:** strip mapping makes it about 3× denser in texels than the walls (its 64-texel height maps to 0.085 steps).
- **Fringe:** strip mapping makes it about 2× denser.
- **Feathers** are 21 texels wide at 213: thin. The cream ones are pale. The crown reads as a ring of separate feathers rather than the painting's dense burst; four central feathers help, but not fully.
- **Night:** the thatch goes a mauve-pink under moonlight (the warm albedo × blue moon), lighter than the painted Lodge's night. The windows only show from the sides and back. The lantern's glow is strong.
- **Lantern:** the planar-wrapped lantern looks right from the front and side, but its back shows the picture mirrored.
- **Wall band at the door:** it ends in the gap beside the posts and stands slightly off the logs between them.
- **Debug page:** the painted 11f Lodge shows its crossed-quad feather cards as big triangles at some turns. That is how 11f looks; it is not a fault of this page.
