# Stage 11h (B2): the Shade Lodge, the Tower and the Dock

Three modelled buildings from the 11g/11h kit, each sized from its door (or, for the Tower, from a Kin standing on its deck), tuned against Elliott's v6 paintings (`art/raw/v6/<id>_4v.png`) on `?debug=model`. The guide is `docs/notes/stage-11h-foundation.md`.

Screenshots: `docs/screenshots/stage-11h/model/<id>/` (from `scripts/model11h.cjs`).

## Kit additions (`kit.ts`, at the end, marked `11h(B2)`)

| Builder | What |
| --- | --- |
| `patch(b, nu, nv, pos, slot, o)` | Any surface with tiled UVs in steps (arc length along u and v), so sagging cloth, slopes and hulls keep the fixed texel density. `sway`, `flip`, `double`, `swapUV`. |
| `gem(b, c, r, o)` | A small turquoise ball (pole caps, beads). There is no turquoise tile, so it maps flat from the front onto the gem in the middle of `crown_band` (u 0.45..0.55, v 0.14..0.29). |
| `card(b, top, down, n, length, width, slot)` | A hanging two-sided strip (a feather or tassel) that sways from its top. Feather decals have the tip at the image top, so v is flipped by default (tip down). |
| `strip(b, pts, across, width, slot)` | A band strip (strip mode, both sides) along a polyline. |

No slots were added.

## Shade Lodge (4×3)

**Measured sizes (steps):**

| What | Size |
| --- | --- |
| Door opening | 0.6 tall (DOOR_H) × 0.5 wide, at x = -0.5 (the sim's door node (-0.5, 0, 2)) |
| Tent centre | x = -0.25 (`TENT_X`), z = 0 |
| Poles | 4 at x = ±1.0, z = ±0.78 from the tent centre, 1.08 tall, radius 0.075, on footing stones |
| Walls | 0.86 at the poles, sagging 0.06 between them; 0.05 inward at mid height, flared 0.035 at the hem |
| Roof | pyramid from the eaves (0.05 overhang) to the apex at 1.74, faces sagging 0.11 |
| Crown | rope ring at the apex, a gem at its front, 9 + 3 feathers; top (feather tips) about 2.05 |
| Overall | 2.1 wide at the eaves × 1.66 deep; fits ±2 × ±1.5 with room to spare |

**Anchors:** `door` (-0.5, 0, ≈0.78), `doorTop` 0.6, `doorNode` (-0.5, 0, 2), `doorWidth` 0.5; `smoke` = [the vent's top on the back slope]; `lanterns` = [the small lantern on the floor inside]; `extra.vent`, `extra.charm`.

**Parts, in assembly order:** 4 footing stones → 4 poles (rope wraps) → plank floor, dark liners and ceiling → the four cloth walls (cloth mesh, `cloth_blue`, the front in three pieces round the opening) → the opening's dark reveals → `band_blue` trim at the hem and under the eaves → `lintel` pole and its ropes → the two flaps, tied back (cloth) → rope ties with a hanging feather each → the lantern inside → the charm on the back wall (`crown_band`: a tusk bar with a gem) with three hanging feathers → the four roof faces one by one (cloth) → rope cords down the hips and along the eaves → the smoke vent → the crown ring and gem → the 4 turquoise pole caps → the feathers.

**Decisions:**
- **The tent is centred at x = -0.25, not at the door node's x.** For a 4-wide building the door node is at x = -0.5. Centring the tent on it would leave 1.35 steps of empty footprint on the right and only 0.35 on the left. So the door sits a quarter step left of the tent's middle, which you can barely see on a 2-wide front.
- **The size from the door:** the painting's front wall is about 1.4 doors tall, so the eaves are at 0.86. The painted tent is about as wide as it is tall to the feather tips, so the tent is 2.0 × 1.56 between the poles. It fills about half the 4×3 footprint, as the size rule intends.
- **Gold hip and eave lines:** the painting has gold trims down the hips. A `band_blue` strip vanished on the blue cloth (both take the tribe colour), so the hips and eaves have rope cords instead, which read as the gold lines. The hem and under-eave trims stay `band_blue`.
- **The smoke vent:** the brief asks for a back smoke vent, but the painting's smoke comes out of the crown ring. I put a short vent collar on the back slope, about 60% up, just below the crown. It is the smoke anchor.
- **The "tusk" charm:** this is the `crown_band` decal, a rope bar with a gem and five tusks, with three feather cards below it. There is no separate tusk texture.
- **The dim glow inside:** a small lantern (the `lantern` decal, warm glow) on the floor at the back, just right of the door's line. A Kin standing in the doorway hides some of it.
- **Cloth sways:** walls (weight up to 0.25 at the hem), flaps (0.6), roof faces (0.35 at the eave middle). The pole corners and the apex stay fixed.

**Weak:**
- The default camera looks nearly straight down, so the tent reads mostly as its roof. The painting's big front valance and diamond motif don't show. The `cloth_blue` wave pattern looks noisy at the close zoom.
- No big diamond motif on the roof faces (no suitable non-glowing decal; `diamond_glyph` glows cyan).
- The inside glow is small: at night it shows only beside a Kin in the doorway.

## Tower (2×2)

**Measured sizes (steps):**

| What | Size |
| --- | --- |
| Centre | x = -0.25 (`TOWER_X`), z = 0 |
| Legs | 4, radius 0.068, from feet at ±0.47 to tops at ±0.40 round the centre (splayed), each on a footing stone |
| Deck | `planks` box 1.0 × 1.0 × 0.06, its top at **1.30** (the brief's 1.6 × 0.8 = 1.28) |
| Rail | 4 corner posts (to 1.71), top rail at 1.63, 0.33 above the deck: a Kin's waist. Nothing between the deck and the rail. |
| Ladder | 2 rails and 8 rungs, from the ground at (-0.5, 0, 0.86) to the deck's front edge |
| Pole | back-right, from the rail top up 0.82 (to about 2.48), a gem bead, a `pennant` flying to +x, 7 crown feathers; top about 2.72 |

**Anchors:**
- `extra.stand` = (-0.25, 1.30, 0): the deck's top centre, where the manning unit is drawn.
- `extra.ladderFoot` (-0.5, 0, 0.86) and `extra.ladderTop`.
- `lanterns` = [the lantern on the front-left post].
- No door, smoke or fire.

**Parts, in assembly order:** footing stones → legs (rope wraps) → X braces on the right, back and left, and a tie beam across the front → the ladder → the deck frame → the deck → rope at the leg tops → the front banner (`banner_tall`, cloth, under the deck's front edge, right of the ladder) → the 4 rail posts → the 4 rails → the back banner (on the back rail) → the pole → the bead → the pennant (cloth) → the lantern arm and lantern → its tassel → the feather crown.

**Tests** (`tests/client/model11h-tower.test.ts`):
- The stand is on the deck's top (exactly) and inside it.
- It is more than 0.15 from every rail post's inner face (room for a Kin).
- Every rail is above a standing unit's knee (0.28 × 0.6, the 11e `KNEE_SHARE`) and below 0.75 of its height.
- The front banner hangs under the deck.
- The ladder's foot is on the door node's line (x = -0.5) at the front.

**How 11e/11f drew the manned Tower, and what the game must change:**
- Today, `entityView.ts` (about line 1840, `e.state === KIN_TOWER`) looks up the Tower's 11e shape placement with `shapePlaced(tw.id, ...)`. It takes `pl.t.proxy.anchors.stand` and moves the unit's foot there with `placedPoint(pl.p, stand)`. With no shape, it lifts the unit by `TOWER_PLATFORM_CELLS` (1.7 cells) × the draw scale. The unit's depth and shadow come from that foot point (`footAt`). `rules6.ts towerDeck` and `KNEE_SHARE` are the 11e checks.
- The modelled Tower needs the same code path, fed from the model:
  - Take `modelEntry('tower').build(seed).anchors.extra.stand`, the same seed the Tower's model was built with (or cache it per type).
  - Turn it into world space with the model's placement: the origin at the footprint centre (half a step off the anchor node for the even size), +x = across, +z = facing (x = up × front, as `doorNodeOf`), 1 step = 1 cell × the model's scale.
  - Keep using it as `footAt`.
  - Replace the `TOWER_PLATFORM_CELLS` fallback with `stand[1]` (1.30 steps) × the cell, or drop it once every Tower is modelled.
  - When `src/client/proxy/` goes, `towerDeck` can read the model's rails instead (the lowest rail's `min[1]` − `stand[1]` is the rail gap; here 0.30, more than the knee's 0.17).
- The debug page (`modelDebug.ts`, marked `11h(B2)`) now stands its Kin on `extra.stand` for any building that has one, so the turntable shots show the Tower manned.

**Decisions:**
- **The ladder and the deck's place:** the ladder is on the door node's line, x = -0.5. The tower is centred at x = -0.25, so the ladder sits left of the middle, as in the painting's three-quarter views, and the tower stays near the footprint's middle.
- **The stand:** the deck's top centre, not the sim's anchor node (-0.5, -0.5). The sim's node would put the unit at the deck's back-left corner, against the posts.
- **Banners:** the painting has a banner on the front rail. Here the front banner hangs under the deck's front edge, so nothing hides the manning unit; the back banner stays on the back rail.
- **The pennant decal brings its own staff:** its staff (about u = 0.12) sits on the pole, and the flag flies to +x. Its sway grows toward the fly end.

**Weak:**
- At night the lantern glows only faintly (as the 11g Lodge's does: the shared glow strength, 11i's night item).
- From the side (yaw 90) the pennant is edge-on and disappears.
- From the default camera the deck is a small square: the Tower reads by its ladder and pole more than by its height.

## Dock (3×3)

**Orientation:** the sim's door node (0, 0, 2) is the **pier**, over water (`SPOT_SHORE`). So +z is the water side: the slipway runs down toward +z, and the canoe lies past its end. The shed's door faces **inland (-z)**. It is one Kin tall at `anchors.doorNode` = (0, 0, -2), and the standard door check runs against that node. The test also checks this orientation.

**Measured sizes (steps):**

| What | Size |
| --- | --- |
| Door | 0.6 tall (DOOR_H) × 0.4 wide, at x = 0 in the back wall (z = -1.225). The plinth is notched so the opening reaches the ground. |
| Plinth | `stones`, 1.24 × 1.05 × 0.12 (z -1.3 .. -0.25) |
| Shed | `woven` walls 1.1 × 0.95, from the plinth to the eaves at 0.74; log corner posts; open at the water end (a boat house) with a tie beam |
| Roof | gabled `thatch`, 1.44 wide (eaves at 0.73, ridge at 1.12), z -1.36 .. -0.1, 0.05 thick, `thatch_fringe` at the eaves, `band_blue` over the ridge |
| Crown | at the ridge's door end: a gem, the `crown_band` tusk bar on the gable and 9 feathers. Top about 1.38. |
| Slipway | `planks`, 0.44 wide, from inside the shed (z -0.95, top 0.15) down to its end at z 0.62 (top 0.03), with side rails |
| Stilts | 10 `wet_wood` stilts down to y = -0.09 (the weed line just above the foot) |
| Walkway | `planks`, x 0.31 .. 0.6, z -0.32 .. 1.36, top 0.17; a rope rail on 3 posts and the lantern post |
| Canoe | a dugout hull (`bark`) 0.8 long × 0.2 wide with `canoe_top` over the gunwales, its bow to +z, at z 0.65 .. 1.45 |
| Lantern | on a bent arm from the walkway's end post (0.92 tall) |

**Anchors:**
- `door` (0, 0, -1.225), `doorTop` 0.6, `doorNode` (0, 0, -2), `doorWidth` 0.4.
- `lanterns` = [the end lantern].
- `extra.canoe` (0, 0.06, 1.05): the model's waiting canoe.
- `extra.pier` (0, 0, 2): the sim's pier node, where a new canoe waits (`vehicles.ts launchNode`).
- `extra.slipEnd` (0, 0.03, 0.62).
- No smoke or fire.

**Parts, in assembly order:** plinth (3 blocks round the door notch) and loose stones → stilts → corner posts → side and back walls → the dark inside → the slipway and its rails → the walkway → rail posts → the lantern post → the rope rail → door posts, `lintel` and wall-top → the `banner_door` cloth and two `banner_tall` banners → gables and the tie beam → the left roof slope, then the right → fringe → ridge band → canoe hull → `canoe_top` → lantern arm → lantern and tassel → the crown gem, tusk bar and feathers.

**Decisions:**
- **The canoe:** the model's canoe lies past the slipway's end, inside the footprint (z 0.65 .. 1.45), at `extra.canoe`. The sim's pier node (0, 0, 2), where a built canoe waits, is outside the footprint. It is `extra.pier`, where `rules6.ts canoeWaitPoint` / `CANOE_WAIT_OUT` used to put the waiting canoe past the 11e slip end. **The game must** either hide the model's canoe (`canoeHull` and `canoeTop`, the parts of kind `canoe`) while a real canoe waits at the pier, or keep it as decoration. I'd keep it: the two don't overlap.
- **The water line:** the model's y = 0 is the ground at the footprint centre. Stilts reach y = -0.09 and the canoe's keel -0.05, the most the footprint check allows (≥ -0.1). Where the shore stands higher above the water, the game must sink the water half or let the stilts reach further. The parts resting in water use `'ground'` (the check's base) as their support.
- **The shed is open at the water end** (the painting's pier view shows the slipway running into the shed). Only the inland end has the door.
- **The crown is at the door's end of the ridge**, as painted, so from the default camera (looking from the water side) it sits behind the roof's top.
- **The debug page's Kin** now stands just outside an opening on the -z side too (`modelDebug.ts`, `11h(B2)`), so the Dock's turntable shots show it at the shed door.

**Weak:**
- From the default camera the shed's door is hidden behind the roof, so the land side reads only from the back.
- The `canoe_top` decal is narrow at game zoom and the hull is plain bark.
- The ridge band reads pale (a tribe-blue `band_blue` on bright thatch).
- There is no water surface in the model; the stilts' weed line marks it.

## Checks run

- `tests/client/model11h-shade_lodge.test.ts`, `model11h-tower.test.ts` and `model11h-dock.test.ts`: the standard `checkBuilding` set plus each building's own rules.
- `npx tsc --noEmit`, the full `npm test` and `npm run build`, once at the end.
