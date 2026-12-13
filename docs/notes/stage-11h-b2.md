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
