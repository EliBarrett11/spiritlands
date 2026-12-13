# Stage 11h (F): the foundation for the modelled buildings

This is the guide for the building agents. It covers the textures, the atlas, the generic model API, the registry, the shared checks, the debug page and the screenshot script. Client only: nothing in `src/sim/` changed (it is read only).

Earlier notes still hold: `docs/notes/stage-11g-model.md` (the kit, atlas scheme, pixel look) and `docs/notes/stage-11g-textures.md` (the texture pipeline).

## Files

| File | What |
| --- | --- |
| `src/client/model/building.ts` | `BuildingModel`, `BuildingPart`, `BuildingAnchors`, `DOOR_H`, `DRAFT_SCALE`, `doorNodeOf`, `anchorNodeOf`, `footprintOf`, `SPIRIT_CIRCLE`, `partsOf`, `topOf` |
| `src/client/model/registry.ts` | `BUILDING_MODELS` (one block per type), `MODEL_IDS`, `modelEntry(id)`, `modelFootprint(id)` |
| `src/client/model/buildings/<id>.ts` | One file per building (yours). `placeholder.ts` is the TODO 11h box. |
| `src/client/model/lodge.ts` | The 11g Lodge, unchanged in look. `LodgeModel` now extends `BuildingModel`. |
| `tests/client/modelChecks.ts` | The shared CPU checks (`checkBuilding` and the single checks). |
| `tests/client/model11h-registry.test.ts` | Every sim type (and the Spirit Circle) has an entry that builds non-empty geometry inside its footprint. |
| `tests/tools/art11h.test.ts` | Batch 2 textures. |
| `scripts/model11h.cjs` | Screenshots of one building. |

## The registry (`registry.ts`)

```ts
interface RegistryEntry {
  build(seed: number): BuildingModel;
  door: boolean;        // has a door one Kin tall (the door test applies)
  paintingId: string;   // art/raw/v6/<paintingId>_4v.png, public/assets/sprites/<paintingId>_v6.png
  placeholder?: boolean; // TODO 11h: still the box
}
```

- Keys are the sim's `BUILDING_TYPES` names, plus `spirit_circle` (sim `KIND_CIRCLE`, not a building type).
- Painting ids equal the keys.
- Today only `lodge` is real. Every other type points to `buildPlaceholder` (a stone box 0.6 × the footprint, 0.9 tall), so no type is ever invisible.
- `modelEntry(id)` returns a placeholder even for an unknown id.

## How to add a building

1. Write `src/client/model/buildings/<id>.ts` exporting `build<Name>(seed: number): BuildingModel`, for example `buildEmberLodge`. Use `rng(seed * 7919 + <your number>)` and the kit, as `lodge.ts` does.
2. In `registry.ts`, add one import line for your builder (the imports are one per line, so they merge easily), then change only your type's block, replacing the placeholder, for example:
   ```ts
   // --- ember_lodge (3×3): Ember Lodge
   BUILDING_MODELS.ember_lodge = { build: buildEmberLodge, door: true, paintingId: 'ember_lodge' };
   ```
   Drop `placeholder: true` and the TODO line.
3. Write `tests/client/model11h-<id>.test.ts`:
   ```ts
   import { checkBuilding } from './modelChecks';
   import { doorNodeOf } from '../../src/client/model/building';
   import { buildEmberLodge } from '../../src/client/model/buildings/ember_lodge';
   checkBuilding('ember_lodge', buildEmberLodge, { doorNode: doorNodeOf('ember_lodge') });
   // plus your building's own rules (Tower stand, Dock orientation, ...)
   ```
   Leave `doorNode` out for a building without a door. Keep each test file under about 1 s (`npm test` must stay under 90 s).
4. Look at it: `?debug=model&building=<id>`, and take the screenshots with `scripts/model11h.cjs`.

## BuildingModel (`building.ts`)

```ts
interface BuildingModel {
  solid: BufferGeometry;    // one material each
  feathers: BufferGeometry;
  cloth: BufferGeometry;
  parts: { name; order; kind; min; max; on: string[]; mesh: 'solid' | 'feathers' | 'cloth' }[];
  anchors: {
    door?: V3; doorTop?: number; doorNode?: V3; doorWidth?: number;
    lanterns: V3[]; windows: V3[]; smoke: V3[]; fire: V3[];
    top: number;                    // nothing is above this (tested)
    lantern?: V3; featherTop?: number; // the Lodge's
    extra?: Record<string, V3>;     // special spots: stand, slipEnd, canoe, pier, balloonWait, balloon, ...
  };
  size: { eaves?: number; height: number; footprint: [width, depth] };
}
```

- **Units:** grid steps. x is right, y is up, +z is the front (the facing). The origin is the footprint's centre on the ground.
- **Geometry:** build with `GeoBuilder`. Start each part with `b.begin(name, kind, order, group, on, mesh)`. Then `partsOf(b.parts)`, `b.geometry('solid' | 'feathers' | 'cloth')`, and `topOf(parts)` for `anchors.top`.
- **Assembly order (`order`, 0..1):** footing, then posts and walls, then doors and windows, then roof pieces one by one, then crowns and lanterns (the highest part at 1).
- **`on`:** the parts each part rests on (or `'ground'`). The touch check uses it, so name the real support.
- **Empty geometries:** `cloth` or `feathers` may be empty (zero vertices). That is fine.
- **The Lodge:** its `anchors.smoke` is now an array (empty), as in `BuildingAnchors`; the old optional single `smoke` field is gone.

## The kit (`kit.ts`)

Everything is seeded and writes into the builder's current part.

| Builder | Signature | Purpose |
| --- | --- | --- |
| `rng` | `rng(seed): () => number` | mulberry32, the same on every machine. |
| `range` | `range(r, a, b)` | A seeded value in [a, b). |
| `GeoBuilder.begin` | `begin(name, kind, order, group, on, mesh = 'solid')` | Starts a part (group: the outline group, aMat.w). |
| `GeoBuilder.surface` | `surface(nu, nv, pos(u,v), uv(u,v), { slot, mode, sway, shell, flip, double, closedU })` | Any parametric surface; the base of everything. |
| `GeoBuilder.faceted` | `faceted(tris, slot)` | Flat-shaded triangles with box-mapped tile UVs. |
| `GeoBuilder.geometry` | `geometry(kind)` | The merged BufferGeometry of one mesh. |
| `tube` | `tube(b, from, to, r0, r1?, { slot, seg, caps, shell, twist })` | A cylinder or cone between two points. |
| `post` | `post(b, from, to, radius, { ropes?: number[], slot, caps })` | An upright pole with rope wraps a share of the way up. |
| `beam` | `beam(b, from, to, radius, { ropeEnds?, slot })` | A lying pole with rope wraps near each end. |
| `ropeWrap` | `ropeWrap(b, at, axis, radius, length)` | A short rope wrap round a pole. |
| `bentArm` | `bentArm(b, points, radius, { slot, taper })` | A tapered pole through points, a knot at each bend. |
| `ringOfLogs` | `ringOfLogs(b, r, { radius, height, count, logRadius, gap?, order0, order1, group, on, ... })` | Upright logs round a circle, one part each, with a door gap. |
| `stone` | `stone(b, r, centre, size)` | One rounded low-poly stone, sunk a little. |
| `stoneRing` | `stoneRing(b, r, { radius, count, size, order0, order1, group, a0?, a1? })` | Stones on a circle or arc, one part each. |
| `band` | `band(b, { rBottom, yBottom, rTop, yTop, slot, a0, a1, radiusAt, mode })` | A strip round the y axis (bands, draped decals). |
| `decalQuad` | `decalQuad(b, centre, normal, w, h, slot, { lift, up, double, bend })` | A flat or slightly bent decal on a surface. |
| `clothQuad` | `clothQuad(b, top, normal, w, h, slot, { belly })` | A hanging cloth that sways from its top edge (use mesh `'cloth'`). |
| `thatchSkirt` | `thatchSkirt(b, r, { profile, yEdge, yTop, out, segments, rag, innerR, innerY, fringe, ... })` | One round thatch layer with a ragged edge and fringe. |
| `lathe` | `lathe(b, centre, profile [r, y][], segments, slot, { planar, mode })` | A solid of revolution (lanterns, baskets, balloons, altars). |
| `featherFan` | `featherFan(b, r, { centre, rootRadius, count, length, width, spread, order0, order1, group, on, ... })` | A crown of feather strips (mesh `'feathers'`). |
| `box` (new) | `box(b, min, max, slot, { open? })` | An axis-aligned box, tiled UVs in steps; the bottom is left open by default. For plinths, walls, crates. |
| vector helpers | `add, sub, mul, dot, cross, len, norm, lerp3, frame` | Plain-array vector maths. |

Building agents may add builders to `kit.ts`. Add them at the end of the file with a `// 11h(<letter>):` comment, so merges stay easy. Square and box roofs, gables and tents have no builder yet: use `surface` or `faceted`.

## Texture slots (`kit.ts` `SLOTS`)

Slots are stored per vertex as an index. **Only append, never reorder.** Batch 2 is appended after `dark`, so the Lodge's buffers are unchanged.

| Slot | Kind | Mask | Glow | Notes |
| --- | --- | --- | --- | --- |
| thatch, logs, bark, planks, stones | tile 128² | | | |
| rope | tile 64² | | | |
| band_blue | tile 128×64, wraps x only | tribe | | mode strip |
| dark | tile (flat) | | | inside liners |
| thatch_fringe | strip decal 376×60 | | | mode strip |
| banner_door | decal 98×121 (0.46 wide) | tribe | | |
| window | decal 53×49 (0.25) | | warm | |
| feather_blue, feather_teal, feather_cream | decal 21×85 (0.4 long) | | | |
| crown_band | decal 117×71 (0.55) | | | |
| lantern | decal 33×77 (0.36 tall) | | warm | |
| woven | tile 128² | | | |
| stone_floor | tile 128² | | | |
| standing_stone | tile 128² | | | |
| clay | tile 128² | | | toned darker and browner (mean 148, 84, 50) |
| clay_hot | tile 128² | | warm (the cracks) | the middle half of the art, so the cracks are twice as thick |
| sand | tile 128² | | | toned toward the planet's dry earth (mean 175, 94, 39) |
| cloth_blue | tile 128² | tribe | | |
| patchwork | tile 128² | tribe (the blue squares) | | 2×2 checks per tile, rolled so the wrap is mid-check |
| wet_wood | tile 128² | | | the weed line is at the tile's bottom (v at a post's foot) |
| banner_tall | decal 56×107 (0.5 tall) | tribe | | |
| canoe_top | decal 57×234 (1.1 long) | | | the bow is at the top of the image |
| crossed_spears | decal 107×114 (0.5 wide) | | | |
| diamond_glyph | decal 43×45 (0.2) | | cyan, self | |
| flame_cyan | decal 46×85 (0.4 tall) | | cyan, self (all of it) | |
| pennant | decal 85×61 (0.4 wide) | tribe | | |
| spiral | decal 64×67 (0.3) | | cyan, self | |
| spirit_eye | decal 85×60 (0.4) | | | painted blue stays blue |
| target | decal 75×84 (0.35) | | | its stand included |
| totem_face | decal 68×101 (0.32 wide) | | cyan, self (the eyes, gems) | |

- **Size at the shown steps:** a decal drawn at its "steps" size shows one texel per Kin sprite pixel. Drawn bigger or smaller, it just stretches.
- **Lists in `kit.ts`:** `TILE_SLOTS`, `DECAL_SLOTS`, `MASK_SLOTS`, `GLOW_SLOTS` and `GLOW_SELF_SLOTS`.
- **Modes:** `MODE_TILE` (uv in steps), `MODE_STRIP` (u in strip widths, v 0..1 across), `MODE_DECAL` (uv 0..1, v = 0 at the image's top) and `MODE_WRAP` (a decal wrapped round a solid; clear texels show dark bronze).
- **Tribe colour:** masked texels take the tribe colour. Put cloth parts on masked slots (`cloth_blue`, `patchwork`, `banner_tall`, `pennant`, `banner_door`, `band_blue`); the check helper tests that cloth-mesh parts do.
- **Glow:** glowing texels light up from dusk.
  - Warm glow is the firelight orange.
  - Self glow (new, the maps atlas's B channel) glows in the texel's own colour, so the Spirit Circle's spirit light is cyan, not orange. The one-line shader change is in `pixelLook.ts`, marked `11h(F)`.
- **Atlas:** shelf-packed into 1024 wide. 35 slots use 1024×696, so the atlas is 1024×1024 with about a third free for small extras (a new slot just needs its PNG in `textures.json` and its name appended to `SLOTS`). The 8-texel gutter and the mip clamp at level 3 are unchanged.

## TEXELS_PER_STEP

`TEXELS_PER_STEP` = 128 / 0.6 ≈ 213.3 (`pixelLook.ts`): a model texel is exactly a Kin sprite pixel on screen at every zoom.

- **Tiles:** a 128-texel tile covers 0.6 steps. Tile UVs are surface distance in steps (`tube`, `faceted` and `box` do this for you). Never scale tile UVs to fit a part; the density must match everywhere.
- **Decals:** these were shrunk at `DECAL_TEXELS_PER_STEP` = 213 for the sizes in the table. If you need a decal much bigger, change its `steps` in `tools/art7.mjs` and run `node tools/art7.mjs` (about 9 s), rather than stretching it.
- **Strips:** `band_blue` and the fringe are about 2 to 3× denser (known from 11g).

## The size rule

- **Doors:** every door is exactly one Kin tall: `DOOR_H` = 0.6 steps (from the sim's `KIN_HEIGHT_MILLI`). The Lodge's opening is 0.36 wide.
- **Everything else:** size it from the door. The parts-list numbers in `docs/notes/buildings-modelled-plan.md` (all but the Lodge's) are a first draft: multiply them by about `DRAFT_SCALE` = 0.8, then tune against the v6 painting from the default camera.
- **Footprints:** these don't change. Buildings fill less of them, and the model must stay strictly inside ±footprint/2 (tested).

## The sim's door node and special spots

`doorNodeOf(id)` gives the sim's door node relative to the footprint centre in model coordinates, read from `src/sim/buildings.ts` `doorPoint` (one point past the front row, at across offset 0).

- **Facing:** the facing (`FACING_DIRS[facing]`) maps to +z. The across direction (`FACING_DIRS[facing + 1]`) maps to +x: the sim's grid has u × v = the face normal, so up × front = across.
- **Even sizes:** the footprint centre is half a step off the sim's anchor node for even sizes (`entityView.footprintCentre`). So a 4-wide building's door node is at x = -0.5, not 0. Put the door there.
- **Mirror warning:** 11g's `DOOR_NODE` in `lodge.ts` uses `-dj`, which would mirror x. That doesn't matter for the 3-wide Lodge, but use `doorNodeOf` for every new building. The game placing the model must use x = up × front too (agent G: check it).
- **Sim anchor node:** `anchorNodeOf(id)` is the sim's anchor node (`l.node`) relative to the centre.

| Id | Name | Footprint (w × d) | Door node (x, z) | Door | Special spots (read only from src/sim) |
| --- | --- | --- | --- | --- | --- |
| `lodge` | Lodge | 3 × 3 | (0, 2) | yes | |
| `truth_lodge` | Truthsinger Lodge | 3 × 3 | (0, 2) | yes | |
| `ember_lodge` | Ember Lodge | 3 × 3 | (0, 2) | yes | |
| `spear_lodge` | War Lodge | 4 × 2 | (-0.5, 1.5) | yes (back door of the yard; the gate is on the front) | |
| `shade_lodge` | Shade Lodge | 4 × 3 | (-0.5, 2) | yes | |
| `tower` | Lookout Tower | 2 × 2 | (-0.5, 1.5) | no (ladder at the front, on the door node's line) | The sim puts the manning unit on the anchor node, (-0.5, -0.5) (`combat.ts towerArrived`: `placeAtNode(l.node)`). The client draws it on the model's `extra.stand`, the deck's top centre (as 11e's rules). Units go up from the door node. |
| `campfire` | Campfire | 2 × 2 | (-0.5, 1.5) | no | Up to 8 dancers on the ring of points just outside the footprint, the side middles first, then the corners (`campfire.ts campfireSpots`): x, z in {-1.5, -0.5, 0.5, 1.5} on the ring at ±1.5. Keep the model inside about ±0.9. |
| `dock` | Dock | 3 × 3 | (0, 2): the **pier**, over water | yes, inland | The sim's door point is the pier (`lodges.ts pierNode`, `SPOT_SHORE`): it must be water, so +z is the water side and the slipway runs down to +z. A new canoe waits on the pier node (`vehicles.ts launchNode`): put `extra.canoe` past the slipway's end and `extra.pier` = (0, 0, 2). Builders use the first free land point of the ring round the footprint instead (from the back row: about (-2, -2)). The shed's door faces inland (-z): give it `anchors.doorNode` = (0, 0, -2) and test the door against that. |
| `balloon_lodge` | Balloon Lodge | 4 × 2 | (-0.5, 1.5) | no (ramp at the front) | The sim launches a new balloon on the first free land point of the ring round the footprint that isn't the door (from the back row: about (-2.5, -1.5)). The client draws it waiting in front of the ramp (11e's rule), so give `extra.balloonWait` in front of the ramp and `extra.balloon` for the painted balloon to hide. |
| `spirit_circle` | Spirit Circle | round; the model fits ±2.6 (`SPIRIT_CIRCLE.footprint` 5.2 × 5.2) | none (facing 0, `CIRCLE_FACING`) | no | Solid within 1.6 (`solid.ts CIRCLE_SOLID_TENTHS`); the prayer ring runs from 2.6 to 3.6 (`PRAYER_INNER/OUTER_TENTHS`). Put the stones at about 1.6 so praying units are outside them. The tenths are of a "typical step" (4/5 of the longest step chord): close to, but not exactly, the client's cell. |

## The check helper (`tests/client/modelChecks.ts`)

`checkBuilding(name, build, { doorNode?, footprint?, seed? })` adds a describe block with these checks:

- **Geometry:** non-empty solid.
- **Footprint:** `fitsFootprint`: every part strictly inside ±footprint/2 on x and z, and nothing below -0.1.
- **Door** (only if `doorNode` is given): `doorProblems`:
  - `doorTop` is 0.6 ±2%;
  - a part named `lintel` has its underside at `doorTop` (±0.012);
  - the door's x equals the node's x (±0.02), and the door is on the node's side;
  - `anchors.doorNode` equals the node;
  - the door is at least 0.3 wide.
- **Touching:** `untouchedParts`: every part touches one of its `on` parts (gap < 0.01; the 11g algorithm: crossing edges, then point-to-triangle distances), or the ground.
- **Top:** `aboveTop`: nothing above `anchors.top`, and `top` is the highest part.
- **Order:** `orderProblems`: every aOrder is in 0..1.
- **Cloth:** `clothWithoutMask`: every cloth-mesh part uses a tribe-masked slot.
- **Determinism:** the same seed gives the same `hashModel`.

The single checks, `hashGeo`, `partMesh`, `gapBetween` and `boxGap`, are exported for your own rules. The 11g Lodge test now uses the helper, and it runs `checkBuilding('lodge', ...)` too.

## Debug and screenshots

- **Dev server:** `npx vite --port 5210` (each agent: use your own port and stop it when done).
- **Debug page:** `http://localhost:5210/spiritlands/?debug=model&building=<id>`.
  - It shows the model (left) beside its painted 11f shape (right) and the v6 front painting (inset, `public/assets/sprites/<id>_v6.png`).
  - The Lodge is the default.
  - The panel has a building selector, the turntable, zoom, build progress, sun, tribe, the pixel-look toggles, `&seed=` and `&painted=0`.
  - A Kin stands in the doorway, or on the door node's line in front of a building with no door.
- **From scripts:** `await window.model11g.set({ building: 'tower', yaw: 90, sun: 'night' })`. It is async (it loads the painted shape), so await it. `window.model11g.info` has the size, anchors and vertex counts.
- **Screenshot script:** `PORT=5210 node scripts/model11h.cjs <id> <outdir>` writes into `<outdir>`:
  - `<id>_side_by_side.jpg` at the default camera;
  - `<id>_turn_{000,090,180}_{day,night}.jpg`, close, with the Kin;
  - `<id>_assembly_{000,050,100}.jpg`.

  The close distance scales with the footprint. A run takes about 15 s on SwiftShader.
- **Textures:** `?debug=textures` shows all 34 textures, their masks and their glow maps.

## Decisions (F)

- **Tile or decal:** the classification matches the art prompt.
  - wet_wood is a full tile, not a strip: its weed line repeats every 0.6 steps up a post, fine for short stilts.
  - canoe_top keeps the art's orientation (bow up).
- **Clay and sand tones:** clay is toned to mean (148, 84, 50), darker and browner than clay_hot (about 217, 87, 14). Sand is toned 55% of the way to the terrain's earth (tex_earth × the shader's earth tint), to mean (175, 94, 39). Both are tested.
  - Clay and sand now look alike (both brown). They are on different buildings, so I left it.
- **clay_hot:** uses the middle half of its art. Its cracks are 5 px wide at 1254 px and vanished at 128, so it now repeats every 0.6 steps with twice-as-thick cracks. Its glow comes from the full-size art (the 'ember' rule), shrunk and ×2.5. A few bright straw flecks glow faintly too.
- **Tribe masks:** cloth_blue, patchwork, banner_tall and pennant have masks.
  - spirit_eye (a painted symbol), target (painted rings) and crossed_spears' small pennants keep their own blue.
- **Glow:** flame_cyan, spiral, totem_face (eyes and gems) and diamond_glyph glow in their own cyan.
- **patchwork:** cropped to whole checker repeats and rolled by half a check. Otherwise the seam measure read the checker's own edges as a seam.
- **The `--sheet` contact sheet:** fixed (bigger decals use a smaller zoom).
- **Atlas:** 1024 wide, power-of-two height (1024 now). No change to the gutter scheme. The Lodge's slot indices are unchanged.
- **Spirit Circle:** in the registry, though not a sim building type. Its model footprint is the inside of the prayer ring.
- **No door:** the Tower, Balloon Lodge, Campfire and Spirit Circle have `door: false`. The Balloon Lodge's back hut is the Lodge kit at 0.4×, whose door can't be one Kin tall.
- **Lodge anchors:** they gain `lanterns`, `smoke: []`, `fire: []` and `top` (= `featherTop`). Its geometry and look are identical, checked on `?debug=model`.

## Weak or open

- **Painted 11f shapes on the debug page:** for the 4-wide types, they are placed at the footprint centre with the Lodge's code path. They are a reference only.
- **Kin placement:** for buildings without a door, the debug page's Kin stands on the door node's line, at the footprint edge.
- **Removal:** the painted-shape comparison depends on `src/client/proxy/`. When that is removed (11h), drop the painted shape from `modelDebug.ts` and keep the v6 inset.
