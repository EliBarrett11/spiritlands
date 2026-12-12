# Stage 11e, part A: the art pipeline for the v6 four-view sheets

## Progress

- **Step 1 (the split) is committed** (the first commit on this branch, "Stage 11e (A): split the v6 four-view sheets by outline"): `splitFourViews` in `tools/art3d.mjs`, the `fourViews` manifest items, and `public/assets/buildings6/<id>.json` with every view's `crop`, `atlasRect`, `groundRow` and `anchorGuess`. The crops are final; the colour atlas is close to final; glow, cloth and lights were first passes in that commit.
- **Everything else is in the second commit** ("Stage 11e (A): glow, cloth, depth and the flat look for the v6 buildings"): hand-placed glow boxes and cloth rects for all ten buildings, one light per doorway, fire and brazier, the v5 ground size kept, the test and these notes.

Code: the "Stage 11e, part A" section at the end of `tools/art3d.mjs` (`buildings6` and its helpers), and `processFourViews` and `keepGroundSize` in `tools/process-art.mjs` (manifest kind `fourViews`). The manifest items are `<id>_v6` at the end of `art/manifest.json`.

## Splitting the sheets

Each sheet is keyed (magenta out, with the usual fringe and drop-shadow passes), then split by outline, not by quarters:

1. Connected pieces (8-neighbour) of opaque pixels are found.
2. A piece is a **main piece** if it is at least 2% of the opaque pixels and 600 px (`V6_MAIN_SHARE`, `V6_MAIN_MIN_PX`). Each main piece goes to the quarter that holds the largest part of it, so a building that crosses the middle lines stays whole. Every sheet has exactly four main pieces, one per quarter; the split throws if a view gets none.
3. Every other piece (smoke wisps, loose feathers, a rope end) goes to the **nearest main piece**: a breadth-first walk out from all main pieces at once, so each loose pixel goes to the view whose outline is nearest.
4. The crop is the view's bounding box after specks under 40 px are removed.

Ember Lodge, Shade Lodge, Tower, Dock and Spirit Circle have pieces over a middle line; Truth Lodge has one loose piece. The Ember Lodge smoke stays with its own view: `docs/screenshots/stage-11e/art/split_ember_lodge.png` (and `split_shade_lodge.png`) show each view's pixels in its own colour.

**Smoke.** The painted smoke over the Ember Lodge pit (all four views) and the Shade Lodge vent (back and left) is cleared where it lies over the background: inside each manifest `smoke` box, pixels that are grey or pink/lavender and pale are cleared. Smoke painted over the roof itself stays (it is part of the drawing), so a little wisp remains just above the pit; the client's own smoke goes over it. The cleared boxes are listed in the JSON (`smoke`, sheet and atlas px).

## Cleaning, the pixel grid and the tribe key

- **No pixel grid.** The v5 grid finder (`estimateBlockSize`) gives a prominence of only 1.14 to 1.19 on these sheets (block guesses 8.8, 8.75, 8.3, 4.8, 1 between buildings): the v6 art is painted smooth, with no real grid to snap to. The views are kept at 1:1 sheet pixels in the atlas, as the contract asks, and not snapped. The flat picture is scaled smoothly to 320 px wide, as the v5 finished pictures were.
- **Tribe key (blue).** As in v5: deep royal-blue cloth is marked (stored as `(v, 0, 0)`, `v` = blue × 1.4) and turquoise/teal is never marked. New for 11e: `tribeEdgeBlend: 2` in the manifest (`markTribeColour` option `edgeBlend`) passes a pale-bluish pixel with at least two marked neighbours at their brightness, which removes the blue fringe left between cloth and cream trim at 1:1. The Campfire's violet bedroll bags needed `tribeGrow` widened (hue 203 to 295).
- **Check:** `docs/screenshots/stage-11e/art/tribe_a.jpg` (Lodge, Truth Lodge, Ember Lodge, War Lodge, Shade Lodge) and `tribe_b.jpg` (Tower, Dock, Balloon Lodge, Spirit Circle, Campfire) show every view recoloured red (left four) and blue (right four). Banners, roof bands, tent cloth and the balloon's blue panels follow the tribe; turquoise stones, eyes, beads and teal feathers stay. The royal-blue feathers in each crest are marked too (they are the same blue as the cloth). I kept that: they read as the tribe's colours. A small part of one Campfire bag stays violet in the right view.

## The atlas

One atlas per building, power of two: 2048 × 2048 for Lodge, Truth Lodge, Ember Lodge, War Lodge, Balloon Lodge and Spirit Circle; 2048 × 1024 for Shade Lodge, Tower, Dock and Campfire. Views at 1:1, 12 px padding (`V6_PAD`), shelf-packed; each texture's colour is bled into the padding and the empty parts of its view rectangles (nearest opaque pixel), so filtering never pulls in black. All textures share the layout:

| texture | file | contents |
|---|---|---|
| colour | `buildings6/<id>.png` | RGBA, tribe-keyed |
| relief | `<id>_relief.png` | grey, 128 = 0: depth blurred 3 px minus depth blurred 24 px, scaled to −1..1 by one scale per building (the 98th percentile, `reliefScale` in the JSON) |
| bump | `<id>_bump.png` | grey: depth blurred 1.5 px plus 15% of the picture's brightness |
| glow | `<id>_glow.png` | RGB: warm or spirit-cyan glow colour, black elsewhere |
| cloth | `<id>_cloth.png` | grey: 0 at a cloth's hanging edge to 255 at its hem, 0 off cloth |
| depth | `<id>_depth.png` | grey, white near (aligned), an extra: the client may not need it |

## Depth

The same crops are cut from each depth sheet. Before cutting, `alignDepth` compares the depth outline (pixels above 12) with the view's opaque pixels by their column and row counts, tries shifts up to 8 px, and keeps a shift only if it improves the overlap (IoU). Results (IoU after shift; shifts in sheet px):

| building | front | right | back | left |
|---|---|---|---|---|
| Lodge | 0.989 | 0.987 | 0.990 | 0.985 |
| Truth Lodge | 0.976 | 0.984 | 0.979 | 0.986 (0, −2) |
| Ember Lodge | 0.982 (−1, −2) | 0.983 | 0.975 | 0.976 (−1, −3) |
| War Lodge | 0.984 | 0.984 (0, −2) | 0.971 (0, −3) | 0.980 (1, −2) |
| Shade Lodge | 0.971 | 0.977 | 0.976 (0, −2) | 0.975 |
| Tower | 0.949 | 0.952 | 0.959 | 0.948 (1, 0) |
| Dock | 0.984 | 0.979 | 0.981 | 0.980 |
| Balloon Lodge | 0.985 | 0.975 | 0.980 (−1, 0) | 0.975 (4, −1) |
| Spirit Circle | 0.980 (−1, −2) | 0.982 (−2, −1) | 0.981 (0, −2) | 0.981 (−1, −2) |

`docs/screenshots/stage-11e/art/depth_fit.png` shows each view (rows: Lodge to Spirit Circle; columns: front, right, back, left) after the shift: green where both agree, red where the picture has pixels the depth map lacks, blue the other way. The outlines agree everywhere except thin edges.

**Which depth maps are good:**

- **Good:** Lodge, Truth Lodge, Ember Lodge, Shade Lodge, Dock, Balloon Lodge, Spirit Circle. Smooth, near-to-far in the right order (crests and front posts brightest, roofs rounding off, walls darker).
- **War Lodge: mostly good, with holes.** The yard floor is correctly far, but there are small black holes in the yard by the training dummy (red spots in `depth_fit.png`), and the back view's fence posts are a little loose. The relief there is flat; fine for lighting.
- **Tower: weak.** The depth is nearly flat white over the whole tower (legs, ladder and platform almost the same value), and the open frame (between legs, between ladder rungs) does not match the picture: the map fills gaps the picture leaves open and misses some rungs (IoU 0.95, the lowest). Relief and bump still show the logs' rounding, but the depth gives the shapes part little to work with.
- **Ember Lodge:** the depth map includes the smoke wisp above the pit (it was painted from the smoky picture); the colour keeps it only where it lies over the roof, so nothing shows outside the picture.
- **Campfire (no depth map): computed** with the 11c method (`depthMap`: distance from the outline, shaded by brightness). It is a soft dome, good enough for relief and bump. In the back view the dark blue bedroll on the left comes out as a dark dip (dark pixels read as far).

Contact sheets of every map, per view: `docs/screenshots/stage-11e/art/maps_<id>.jpg` (columns: colour recoloured red, depth, relief, bump, glow with lights circled, cloth with rects).

## Glow and lights

Automatic colour search caught thatch, sand and wood everywhere, so the glow is driven by **hand-placed boxes** in the manifest (`glow6.boxes`, sheet px, each with a `kind` and optional `colour: "cyan"`). Inside a box, seed pixels (warm: hue 42 to 64, saturated and bright, or a pale hot core; cyan: hue 158 to 205, bright) grow up to 4 px into neighbouring flame-coloured pixels. A `door` box uses a looser seed (the lit inside of a doorway is dimmer). Each box gives its lights: lit patches merged across gaps of 8 px (a window's lattice), at least 12 px; a `door`, `fire` or `brazier` box gives one light at its lit pixels' centre.

Lights per building: Lodge 12, Truth Lodge 10, Ember Lodge 15, War Lodge 24, Shade Lodge 3 (doorways), Tower 4 (lantern), Dock 4 (lantern), Balloon Lodge 11, Spirit Circle 18 (all cyan: altar flame and lanterns), Campfire 4 (one fire per view). The Spirit Circle's glowing eyes and the back spiral are not lights (no kind fits; they glow in the painting already).

## Cloth

Hand-placed rects in the manifest (`cloth6`, sheet px, with `what`). Inside a rect, cloth pixels are found with the 11c cloth colour test, now with a `banner` mode (tribe blue, or saturated enough to be the tan banner cloth); the weight is (row − rect top) / (hem − rect top), 0 at the hanging edge, 1 at the hem. Banners, door cloths, door flaps, pennants and fence and basket banners are marked; whole tent walls, the balloon and the stone wraps are not. The Campfire has no cloth (cloth rects `[]`; its map is empty). The Tower's pennants hang from the side of a pole, but their weight still runs top to bottom.

## The flat look

The front view (unmarked) is scaled smoothly to 320 px wide, its anchor is found with `autoBase`, the cloth weights become the wind alpha (196 to 250, × `clothStrength` 0.55 as in v5), and it is tribe-keyed. It is saved as `sprites/<id>_v6.png` and replaces the v5 picture in `atlas.json` `views.<id>`: `w`, `h`, `anchor`, `base`, `rawPerPx`, `structPx`, `views.front.file`, `tribePixels`, `ground`, `v6` (the JSON path). The v5 picture's frame is kept under `views.<id>.v5` (file, size, anchor, base, structPx, ground); the v5 files stay in the repo, unused.

**Ground size: kept.** `structPx` stays 320 for every building (the picture's width is `cells` wide in the world, as in v5), and the footprint ellipse keeps the v5 tuned size in world terms (`rx`, `ry` scaled by the frame sizes), centred on the v6 front view's anchor guess. I compared the drawn base widths: v6 base ÷ v5 base is 0.83 to 1.06 for most buildings, which is not clearly different, so nothing is rescaled. Two show bigger ratios only because the pictures are framed differently, not because the buildings are bigger: the Dock (1.94: the v5 front showed the narrow pier end, the v6 front shows the whole boathouse face) and the Spirit Circle (1.35: the v6 ring is drawn wider at the base). The Balloon Lodge's v6 picture is much taller (339 against 189 px high, the balloon now stands up) but the same width. The ellipse measured from the v6 base line is kept in the JSON as `flatInfo.groundFromBase` in case the client wants it. The Spirit Circle's v5 entry had no `structPx`; its v6 entry has 320 (the client's `BUILDING_ART` table says 300 for it and may override).

## What the client should stop using (stale 11c blocks)

`views.<id>` still carries the 11c blocks `raw`, `back`, `maps`, `cloth`, `living` and `viewAngleDeg`. They were measured on the v5 picture and are **stale** for the v6 front picture: the client should stop using them for these ten buildings and read `buildings6/<id>.json` instead. (The 11c files they point to are still written, so nothing breaks.) The note in `views.<id>.v5.note` says the same.

## Differences from the contract (section 2)

All additions, nothing removed:

- `crop` and `atlasRect` are end-exclusive `[x0, y0, x1, y1)`.
- `lights[].x` / `row` are atlas px (as `cloth[].rect`); each light also has `px` (lit pixel count) and `sheet` ([x, row] in sheet px).
- `cloth[].px`, `cloth[].what`.
- Extra top-level fields: `depthSource {file, computed}`, `atlas.pad`, `reliefScale`, `smoke`, `flatInfo`, `textures.depth`, and per view `baseWidth`, `tribePixels`, `depthAlign {shift, iou, iouUnshifted, found}`.
- `atlas.json` `views.<id>` gains `v6` and `v5` (see above).

## Edits outside my files (marked `// 11e(A):`)

- `tests/tools/art11c.test.ts`: crop aspect and map sizes read `atlas.views[id].v5 ?? atlas.views[id]` (the 11c blocks belong to the v5 picture).
- `tests/client/proxyMatch.test.ts` (part B's): `ViewEntry` gains `v5?: {file}`; the alpha check reads `vs.v5?.file ?? vs.views.front!.file` for the same reason. Part B rewrites this test; the change is one line.
- `tests/tools/art9b.test.ts`: the red-key check skips items in `dir: "v6"` (they use the blue key).

## Timings

- `npm run art`: 1 min 26 s to 1 min 58 s for the whole run (126 items) under a load average of 3 to 13 from other agents; the ten v6 buildings take 1.2 to 2.7 s each (about 18 s together).
- Deterministic: two runs in a row give identical SHA-256 hashes for every file in `public/assets` (checked twice: after the first full run and again after the last change).
- `tests/tools/art11e.test.ts`: 52 tests in about 0.3 s.
- `npm test`: 57 files, 650 tests, all passing; 136 s and 160 s wall time in two runs with the machine shared (load 3 to 13), over the 90 s target. The time is the `tests/sim` files (combat, rivalry-quick-1/2/3, buildings, lodges: 30 to 63 s each); the tools and client tests together are a few seconds. `npx tsc --noEmit -p .` passes.
- `public/assets/buildings6/` is 35 MB (colour atlases 1.4 to 2.9 MB each). Each 2048² RGBA texture is 16 MB in GPU memory (up to 6 per building with depth), so the client should load a building's atlas only when it is on screen, or drop depth.

## Screenshots

`docs/screenshots/stage-11e/art/`: `split_ember_lodge.png`, `split_shade_lodge.png`, `tribe_a.jpg`, `tribe_b.jpg`, `depth_fit.png`, `maps_<id>.jpg` for all ten.
