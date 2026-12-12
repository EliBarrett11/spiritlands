# Stage 11c, part A: the art pipeline

What `npm run art` now writes for the 3D buildings, how it was measured, and what Shapes (B) and Relief (C) need to know. The code is in `tools/art3d.mjs`, called from `processStages` (tools/anim-sheets.mjs) for the v5 buildings and the Campfire, and from `processViews` (tools/process-art.mjs) for the Spirit Circle. Trees, stumps and woodpiles get depth maps from the sprite branch of process-art.mjs.

## Changes to the contract (all backward compatible)

These are additions only; nothing in `stage-11c-contract.md` has changed meaning.

1. **`back.raw.scale` direction.** `scale` is **front raw px per back raw px** (front silhouette width ÷ back silhouette width). It is written only when the two differ by more than 2%; otherwise it is `1`. To project a proxy point onto the back picture, divide by it:
   - `rawX_b = anchorX_b + x'/scale`
   - `rawRow_b = anchorRow_b − screenUp'/scale`

   Here x' is the proxy x seen from behind (mirrored, so x' = −x) and screenUp' uses the back's own `angleDeg`. `projectToRaw` / `rawToLocal` in `tools/art3d.mjs` show the maths. Only the Dock has a scale (1.044).
2. **Extra fields in `raw`**, for checking only:
   - `baseRow` and `baseWidth`: the 4c base line and the width of the bottom eighth.
   - `halfDepth`: the footprint half-depth in raw px.
   - `anchorMeasured`: false when the anchor was given by hand.
   - `gameAnchorRow`: where the flat game puts the footprint centre (see Anchors).
   - `reliefScale`: the brightness difference that maps to ±127 in the relief map.
3. **Extra fields in `back.raw`:** `widthRatio` (the same number as scale, but always written), `baseRow`, `baseWidth`, `anchorMeasured` and `reliefScale`.
4. **Copies in the atlas.** `viewAngleDeg` and `living` are copied into each atlas `views.<id>` entry as well as kept in the manifest, so the client needs only the atlas.
   - `living.smoke[]` and `living.glowLights[]` carry `raw: [x, y]`, the raw pixel the point was picked at (or projects to).
   - Smoke points also carry `what`, a label.
5. **Spirit Circle and Campfire** have `raw` and `maps` (depth, relief, glow) but no `back` (no back pictures exist) and no `holed`/`cloth`.
6. **Copies of the maps** also go to `art/depth/` (the same files as `public/assets/depth/`), as the prompt asks.
7. **Manifest fields** on building items, used by the pipeline and not read by the client:
   - `measure3d`: `backAngleDeg`, `planRatio`, hand `anchor`/`backAnchor`, hand `widths`, and `game` {cells, frontCells, leanDeg}.
   - `glow`: `doors` seeds, plus `spirit` and `backSpirit` boxes in raw px.
   - `living.smoke[]`: entries picked as `{ raw:[x,y], z, rate, what }`.
8. **Extra sprites:** `sprites/<id>_back3d.png` (the back frame), `sprites/<id>_holed.png` and `sprites/<id>_cloth<k>.png`.

## The raw block and the angle

The crop is the raw rectangle that maps exactly onto the processed frame. Its aspect equals the frame's, which the tests check. A v5 frame is the keyed content box scaled smoothly to the building width, so the crop is the content box grown by the frame padding divided by the scale.

`viewAngleDeg` is the elevation of the painted camera: a ground circle of radius R paints as an ellipse with semi-axes R and R·sin θ. Method, per building, measured on gridded crops of the raw picture (scratch tools, not kept):

| building | θ front / back | how |
|---|---|---|
| lodge | 56 / 54 | the square roof band: the ratio of its painted depth to its width |
| spear_lodge (War Lodge) | 55 / 55 | the painting has perspective (it widens toward the viewer), so no single ratio fits; the default is kept, with the courtyard plan ratio 0.78 |
| ember_lodge | 58 / 58 | the square frame of the roof, front and back |
| truth_lodge | 50 / 44 | the round roof's rings and the eaves ellipse; the back is painted from lower |
| shade_lodge | 55 / 55 | ambiguous: the four posts give 41° for a square plan or 61° for a 4:3 plan; default kept with plan ratio 0.8 |
| tower | 41 / 41 | the octagonal platform (the game's tower uses about 40, which agrees) |
| campfire | 50 | the stone ring's centres |
| dock | 55 / 55 | a rotated three-quarter view whose geometry doesn't agree with itself; default kept, anchors given by hand from the boathouse floor corners |
| balloon_lodge | 53 / 49 | the roof ring and the pen rim ellipses (plan ratio 0.5: two round parts side by side) |
| spirit_circle | 61 | the stone ring at the base: ratio 0.88 gives about 61°, steeper than the ~50 the prompt expected. The ring is drawn nearly round |

Back angles are measured separately. They are lower for the truth lodge, the balloon lodge and the lodge, so B should use `back.raw.angleDeg` when projecting onto a back.

## Anchors

`anchorX` is the centre of the bottom eighth of the silhouette. The anchor row is:

`anchorRow = baseRow − halfDepth · sin θ`, with `halfDepth = halfWidth · planRatio`

That is the middle of a footprint whose front edge is the painted base line. The tower, dock and spirit circle have hand-given anchors (`measure3d.anchor`):
- Tower: the middle of the four legs' feet (627, 1093).
- Spirit Circle: the centre of the stone ring (626, 758).
- Dock: the boathouse floor.

**Lodge check:** (628, 809.2) against the expected (627, 806). That is within 3 px, using a half-width of 387 at 56°.

**`gameAnchorRow`** is where the flat game's footprint centre lands on the raw picture: `baseRow − frontCells · (contentW / cells) · sin(lean)`. It differs from the painted footprint because the game's `frontCells` (how far the picture overhangs the footprint) is a stage 4c tuning number, not the painted wall depth. For the Lodge it is 821.7 (the stage 11 ground ellipse centre, 822), 12.5 px below the painted centre. B can line the proxy up with either. The painted anchor is the one the maps use.
- For the War Lodge the gap is large (712 painted, 852 game) because it is a courtyard building.
- For the Spirit Circle the game anchor is at its base line (1057), while the ring centre is 758.

| id | front anchor | back anchor | back width ratio | back scale |
|---|---|---|---|---|
| lodge | 628, 809.2 | 627.5, 805.9 | 1.002 | 1 |
| spear_lodge | 627, 712.2 | 627.5, 693.2 | 1.008 | 1 |
| ember_lodge | 627.5, 750.7 | 627, 741.7 | 1.000 | 1 |
| truth_lodge | 627, 845.6 | 627.5, 875.3 | 0.997 | 1 |
| shade_lodge | 627, 753.2 | 628.5, 769.2 | 0.996 | 1 |
| tower | 627, 1093 (given) | 627, 1093 (given) | 0.998 | 1 |
| dock | 585, 838 (given) | 502, 1033 (given) | 1.044 (hand widths 635/608) | 1.044 |
| balloon_lodge | 766, 672.2 | 783.5, 669.5 | 0.991 | 1 |

**How the back is processed and lined up.** The back is processed like its front: keyed, scaled smoothly at the front's raw-px-per-px and tribe-marked. It is measured on its own and saved as `sprites/<id>_back3d.png`.
- Width is compared by silhouette (content box). The base-line widths can mislead: the Lodge's back has its walls painted about 6% wider under the same roof (base widths 774 vs 823), while the silhouettes agree (900 vs 898).
- The Dock is the exception: front and back show different sides of a rotated building, so its widths are measured by hand (`measure3d.widths`, 635 and 608 raw px across the boathouse).
- The back's footprint has the front's depth.
- Seen from behind, left and right swap, so the back anchor's place across its silhouette mirrors the front's. The test checks this to within 5% of the width, and checks that measured anchors sit the same height above their base lines to within 15%.

**The flat look is unchanged.** The packer only packs `views`, so the `back` block never reaches the flat game. A full `npm run art` changed no existing PNG; atlas.json only gained keys.

`?debug=sprites` has a new section, "3D source pictures", showing per building:
- the front and back side by side, each with its own anchor (red cross);
- the front's anchor row carried across (teal line);
- the depth, relief and glow maps.

## Maps

All maps have the processed frame's size, in the same place as the sprite pixels. They are made at raw resolution, then placed like the sprite (same crop, a lanczos resize to the frame) and masked to the sprite's alpha.

- **depth** (`depth/<id>.png`, grey, white = near, 0 outside the sprite):
  - The base is a smooth bulge from the distance to the silhouette's edge (3-4 chamfer). It is a quarter-circle shoulder that reaches full height at 55% of the deepest distance, so a building's middle is a broad dome, not a ridge.
  - On top of that, 14% brightness detail: a 1.5 px blur minus a 12 px blur (lit parts a little nearer).
  - Then a 4 px blur over the sprite.
  - A hand-made `art/raw/depth/<id>.png` at the raw picture's size replaces the computed one. There are none yet.
  - Trees, stumps and woodpiles: the same rule on the processed sprite frame, with the pixel sizes divided by the sprite's raw px per px.
- **relief** (`depth/<id>_relief.png`, `<id>_back_relief.png`, grey, 128 = 0):
  - Brightness (alpha-weighted) blurred by 2.5 raw px minus the same blurred by 16 raw px.
  - Divided by its 98th percentile absolute value (stored as `raw.reliefScale`) and mapped to 1..255. Flat or transparent areas are 128.
  - Blurs are three box passes, masked by alpha so the background doesn't bleed in.
- **glow** (`depth/<id>_glow.png`, `<id>_back_glow.png`, RGB, black = none). The rule:
  - **Doorways, warm orange (255,138,48).**
    - Start from a hand-placed seed in each lit doorway (`glow.doors`).
    - Flood through opaque dark pixels (max channel < 0.3) no more than 160 raw px from the seed.
    - The dark area is first opened by 4 px: only pixels at least 4 px inside it can carry the flood, so it cannot run along dark outlines into posts and planks. The flood is then grown back by 4 px inside the dark area.
    - Darker pixels glow more.
    - Backs have no lit doors.
  - **Spirit diamonds, gems and charms, turquoise (56,236,214).** These are 4-connected patches of bright turquoise (hue 160–200°, saturation ≥ 0.45, value ≥ 0.55) that:
    - touch a hand-placed box (`glow.spirit`, `glow.backSpirit`; one around each diamond, gem or charm);
    - have an area of 12–6000 raw px.

    The art's turquoise rope bindings on posts are the same colour, which is why the boxes exist. Bigger patches are cloth (the Shade Lodge curtain). Brighter pixels glow more.
  - Each map was checked by eye on the contact sheets. Choices made:
    - The Shade Lodge's top knot (turquoise rope with a trailing ribbon) is left dark: it lit as an untidy streak.
    - The Dock's and Balloon Lodge's front glows are a little flecky, because their diamonds are small and broken up by the paint.
    - The Dock has no lit doorway: it is an open boathouse.
    - The Tower and the Campfire have one diamond each.
- **holed** (`sprites/<id>_holed.png`): the front with each cloth piece's pixels replaced by the doorway's colour. That is the median colour of the flooded door pixels, a dark brown, so a moving banner shows a shadowed wall behind it, not a hole.
- **cloth** (`cloth[]`, `sprites/<id>_cloth<k>.png`):
  - Inside each `living.cloth` rect, the pixels of the cloth colour. `blue+pale` is the wind masks' rule (royal blue and turquoise cloth, pale hide and fringe), matched on the raw picture, where cloth is blue; the frame is then tribe-marked, so it renders in the tribe colour.
  - Keep the biggest pieces (≥ 10% of the largest), close by 2 px, and fill enclosed holes so a charm painted on a banner moves with it.
  - `rect` is in raw px; `frameRect` is in frame px.
  - Choices:
    - **Lodge:** the door banner, 543–724 × 910–1044, as asked.
    - **War Lodge:** its 5 existing wind boxes (the gate banner and the 4 hanging banners).
    - **Ember Lodge:** the door banner and the two roof-corner pennants.
    - **Truth Lodge:** the charm over the roof cap, the two wall banners and the door valance.
    - **Shade Lodge:** the two tent flaps at the entrance. The big front panel was tried and dropped: cutting it leaves too large a dark hole.
    - **Balloon Lodge:** the door curtain.
    - **Dock:** the banner over the slip.

## Living points

These are in proxy-local raw px: x right, y up, z toward the viewer, with the origin at the painted anchor.
- **Smoke** is picked on the picture with an assumed depth z (0 = the footprint's middle row) and converted with `rawToLocal`. It covers:
  - the Lodge's roof smoke hole (0, 714, 0), which matches the contract example's y 722;
  - the Ember Lodge's chimney ring (rate 1.5) and its four vents (z ±270 for the front and back vents);
  - the Shade Lodge's top knot (rate 0.5, a dark wisp, `what` says so);
  - the Campfire's flame tops.
- **glowLights**: one per lit door, computed:
  - x is the door's centre;
  - z puts the door's lowest flooded row on the ground;
  - y = 120.

  The War Lodge's light is at z −180 because its door is at the back of the courtyard. The Balloon Lodge's door is in its left (round) part, x −318.
- Each point keeps `raw`, the pixel it projects to; the tests reproject every point.

## Oddities

- **Depth on courtyards.** The depth bulge treats the War Lodge's courtyard as near as its roofs, since edge distance can't tell ground from roof. B's proxies supersede this. If C needs it, a hand depth map in `art/raw/depth/spear_lodge.png` replaces it.
- **Trees** come out nearly flat white with soft edges, because their silhouettes are thin.
- **The War Lodge holed front** shows dark rectangles behind its gate banners. That is expected: they are covered by the cloth sprites.
- **The Dock's back** shows the other long side, so its anchor and width are hand measured. The anchor-height check does not apply to it.
- **The Spirit Circle's angle** (61°) is steeper than the prompt expected; it is what the stones show.

## Checks

- `npm run art`: 116/116 items, no warnings, about 71 s.
- `tests/tools/art11c.test.ts`: 9 tests, about 0.4 s. All `tests/tools` take 1.8 s.
- `npx tsc --noEmit -p .` and `npm run build`: clean.
- `npm test`: 538 tests passed in 111 s on one run. On a second run (124 s), the sim timing test "2 x 150 Kin … under 6 ms a tick" failed. It passes when run alone.
  - The machine was shared with other agents (load average about 8.7 on 4 cores).
  - Both the time and the failure are in `tests/sim`, which this part does not touch; the new tool tests add under 2 s.
  - The suite should be re-timed on a quiet machine.

Screenshots are in `docs/screenshots/stage-11c/art/`:
- `debug-sprites-3d-sources.png`: the debug page section.
- `maps-contact-1.png`, `maps-contact-2.png`, `maps-contact-props.png`: every map, with the glow over a dimmed picture, the holed front, the cloth pieces, and the back with its maps.
