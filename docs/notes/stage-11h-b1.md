# Stage 11h (B1): the Truthsinger, Ember and War Lodges

Agent B1 built three buildings from the kit, each sized from its door (one Kin, 0.6) and tuned against Elliott's v6 painting from the default camera. The guide is `docs/notes/stage-11h-foundation.md`.

## New kit builders (end of `kit.ts`, marked `11h(B1)`)

| Builder | Purpose |
| --- | --- |
| `orientedSurface` | A surface whose front side faces a given direction (the solid material is front-side only). |
| `CROWN_GEM`, `gemKnob` | A small turquoise ball: the crown_band's gem mapped onto a squashed sphere. There is no plain turquoise slot, so caps and studs reuse it. |
| `medallion` | A raised drum whose domed top carries the crown_band's carved disc and gem. |
| `wallArc` | An upright cylinder wall (part of a circle), tiled in steps. |
| `meridianStrap` | A band running up a dome along one meridian (the Truthsinger's cross straps). |
| `hipRoof` | A thatch roof over a rectangle: hip, gable (upright end faces left out) or flat-topped; ragged eaves, fringe, underside. |
| `gableEnd` | The upright triangle closing a gable. |

## Truthsinger Lodge (`truth_lodge`, 3×3)

Measured: eaves 2.04 wide, top 1.52 (the feather tips), door 0.6 tall × 0.46 wide (a double door), at the sim node (0, 2).

- The Lodge kit at 1.15× its radius: wall radius 0.86 (woven between 12 log posts, on a log sill, a blue band low down), stones at 0.89.
- A low dome of 4 thatch skirts from the eave (0.74, radius 0.97) to 1.32, two blue rings (on skirts 1 and 2), 4 blue straps (a cross) up to a raised medallion (r 0.19) in a ring of 16 lying feathers.
- A double door (two `banner_door` cloths) between two carved totem posts (0.98 tall, a `totem_face` on each, pointed caps with a turquoise bead), a lintel and a carved pediment with a `diamond_glyph`.
- 4 windows between the posts at the sides, `spirit_eye` on the back wall (no posts behind it), 2 small `banner_tall` cloths on the side posts.

Decisions:
- **Eave overhang:** the default camera is steep. With the Lodge's overhang (0.25) the walls vanished under the roof, so I cut it to 0.11. The windows now show at the sides and glow at night.
- **Door frame:** it stands 0.09 forward of the wall (a porch, as painted), so the totem posts show in front of the fringe.
- **Medallion and gems:** these reuse the crown_band decal's carved disc and gem (`CROWN_GEM`), because no turquoise slot exists.
- **Rings:** each sits on its own skirt and tucks under the next skirt's fringe. The skirts overlap a lot, so only about 0.07 of each shows.
- **Lights and effects:** no lantern, smoke or fire. The painting has none (`lanterns: []`); the windows glow.

Weak:
- From the default camera the dome dominates, and the walls show only as a thin strip.
- The totem faces are small (0.15 wide, the decal shrunk), so they read as carved texture, not faces.
- The rings are narrower than painted.
- The feathers stand a little off the dome at their tips, and their shadows read as a dark ring.

## Ember Lodge (`ember_lodge`, 3×3)

Measured: eaves 1.44 square, top 1.28 (the fire-pit stones), walls 1.2 square and 0.8 tall, door 0.6 tall × 0.36 wide, at the sim node (0, 2).

- **Base:** a stone plinth (`stones`, 1.6 square, 0.1 high, notched at the door so the doorway is at ground level), with a kerb of lumpy stones round it.
- **Posts and walls:** log corner posts (0.08 radius, 1.04 tall) with rope wraps and turquoise caps (`gemKnob`). The front wall is `clay`; the sides and back are `clay_hot` (the cracks glow at night). A blue band runs low on the sides and back, and the room inside is dark.
- **Roof:**
  - a square thatch hip roof (eave ±0.72 at 0.8), flat-topped at ±0.22 at 1.18, built face by face (4 parts plus the top) with a ragged fringe;
  - blue bands round the eave and down each hip;
  - `banner_tall` cloths on the corner posts: on the front of the front posts, on the outer side of the back posts.
- **Fire pit:** a ring of 9 stones on the flat top round a `clay_hot` ember mound with a glowing core. `anchors.smoke` sits there.
- **Vents:** 4 `clay_hot` vent tubes toward the corners, each with a lip and a glowing mouth.
- **Door:** a porch frame 0.12 forward of the wall (posts, side boards, a lintel, a small plank gable with a `diamond_glyph`) and a `banner_door` cloth.
- **Braziers:** 2 `clay_hot` pots on the plinth beside the door, with a blue band, a dark mouth and glowing coals. `anchors.fire` is at their tops.

Decisions:
- **Glow:** strong warm glow (embers, vent mouths, coals) uses the lantern decal's glowing core mapped onto a disc, because no plain ember texture exists.
- **Vents and pots:** both use `clay_hot`, not `clay`. Plain `clay` reads as bark on a tube, and the painting's tubes and pots are orange terracotta.
- **Back banners:** they hang on the posts' outer sides, because on the front face they would cut into the roof. They show only from the side or back.
- **Roof rise:** steeper than the draft (0.38 over 0.5) to match the painting's silhouette.

Weak:
- **Night glow:** the glowing discs read pale cream at night rather than deep orange.
- **Vents:** still long and log-like next to the painting's stubby tubes.
- **Walls:** they show only as a band from the default camera (the porch and posts take most of the front).
- **Kerb:** it is busy at the close zoom.

## War Lodge (`spear_lodge`, 4×2)

Measured: 3.9 wide at the eaves (±1.95) × 1.9 deep, top 1.64 (the feather crest). The back wing is 0.72 to its eave and 1.1 to its ridge; the side wings are 0.58 and 0.93; the raised gable reaches 1.3. The door is 0.6 tall × 0.36 wide at x = -0.5, matching the sim node (-0.5, 1.5).

- **Yard:** a `sand` floor (2.6 × 0.85) between the wings.
- **Fence:** a log fence along the front (z 0.86) with rails and rope wraps. Its gate at x = -0.5 has two log leaves standing open inward.
- **Torches:** 2 torch posts flank the gate, each with a rope bowl and glowing coals. They are the fire anchors and the lanterns.
- **Wings:** three log wings in a U (walls in `logs`, bark corner posts with rope wraps, blue bands low on the outer walls, 9 glowing windows). The back wing is taller, with a hip roof. The side wings have lower hip roofs whose back ends run under the back roof. Blue bands run along the yard-side slopes.
- **Gable:** a raised gable over the back door (ridge along z, hipped into the main roof at the back, a plank gable end at the front), carried on two door posts and a plank gable wall over the lintel.
- **Over the door:** `crossed_spears` on the gable end and `banner_tall` hanging on the gable wall. A fixed crest of 11 feathers sits on a rope knot with a turquoise bead on the gable ridge.
- **Props in the yard:** a `target` (the decal with its stand, a double-sided card), a practice dummy (a woven body and head on a post, cross feet, arms, rope wraps) and a spear rack (A-frames, a crossbar, 4 spears with stone tips).

Decisions:
- **The door node:** the node is at (-0.5, 1.5), one step in front of the fence and half a step left of centre. The door the sim uses is the back wing's door, so the door, the gate, the gable, the crest and the banner all sit on the node's line at x = -0.5. The wings stay symmetric about the footprint centre so the U fills the 4-wide footprint. The off-centre gable reads as a feature from the default camera.
- **Back wing front:** it sits at z = +0.04, so the door is on the node's side of the centre (the door check). That leaves the yard 0.82 deep, about the painting's yard-to-wing ratio.
- **The gate:** its leaves stand open so the way from the node to the door is clear. The props are kept clear of that path (tested).
- **Torches:** the warm glow is the shared `glowDisc` (moved to the kit). The flames are the existing fire effect at `anchors.fire`.
- **No smoke:** the painting shows none (`smoke: []`).

Weak:
- **Roofs:** the painting's wings are one continuous rounded thatch U. Here they are three hip roofs that intersect at the corners, so they read square. From the back, the back roof is a big plain slope.
- **Depth:** the 2-deep footprint makes the whole lodge shallower than the painting, which looks deeper.
- **Target:** it is a flat card (fine from the front, thin from the side).
- **Torches by day:** the coals read as pale balls until the fire effect is drawn on them.
