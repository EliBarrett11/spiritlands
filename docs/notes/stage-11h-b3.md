# Stage 11h (B3): the Balloon Lodge, the Spirit Circle and the Campfire

Three buildings from the 11g/11h kit (`docs/notes/stage-11h-foundation.md`). None has a door, so each is sized against a Kin (0.6 steps tall), then tuned against Elliott's v6 painting from the default camera. Client only.

Shared additions, all marked `11h(B3)`:

- `kit.ts` (at the end): `SWAY_BREATH`, `offsetBuild` (runs the origin-centred builders, such as `ringOfLogs`, `thatchSkirt` and `band`, then moves what they made), `torus` (rope coils, rims) and `hexa` (a six-sided solid from 8 corners: ramps, steps, bales, bevelled stones).
- `pixelLook.ts`: a breathing mode on the cloth mesh. A cloth vertex whose sway weight is `SWAY_BREATH + b` (b 0 at the tie to 1 at the crown) swells and sinks along its normal with a slow pulse, whatever the wind, and leans downwind, more towards the crown. Weights 0..1 sway as before, so nothing else changes.
- Screenshots: `docs/screenshots/stage-11h/model/<id>/`.

Working note: on this machine vite's file watcher missed edits (many agents share the inotify budget), so shots could show stale models. Restart the dev server before each round of shots.

## Balloon Lodge (4×2)

`src/client/model/buildings/balloon_lodge.ts`, `buildBalloonLodge(seed)`, test `tests/client/model11h-balloon_lodge.test.ts`.

Built bottom up: footing stones, then the railing posts (from the ground), the plank deck, the ramp and its hand rails, the storage hut (logs, band, window, two thatch skirts, roof band, knob), the top rails, the banners, the bales and rope coil, the mast, the basket, the burner, the balloon's ropes, the balloon, the mast rope, the lanterns, and last the feather crown (order 1).

### Measured sizes (steps)

| Part | Size |
| --- | --- |
| Deck | an ellipse 2.64 × 1.44 (rx 1.32, rz 0.72), centre z -0.06, top 0.16 |
| Railing | 20 posts, r 0.04, top 0.44; rail at 0.40 (a Kin's waist) |
| Banners (`banner_tall`, cloth) | 0.20 × 0.28, on every other rail of the straight front and back runs |
| Ramp | 0.32 wide, at x = -0.5 (the door node's line), from the deck to z 0.97 |
| Lantern posts | 2, top 0.50, lanterns 0.20 tall, at x = -0.5 ± 0.23 |
| Storage hut | the Lodge kit at 0.4×: walls r 0.30, 0.27 tall; eaves r 0.43; peak 0.56 above the deck; at (-0.70, -0.20) |
| Mast | r 0.055, to 1.24, at (-0.18, -0.42); feather crown of 9 to 1.55 |
| Basket (`woven`) | r 0.20, 0.24 tall, at (0.34, 0.08) |
| Balloon (`patchwork`, cloth) | 1.08 long, widest r 0.43, leaning about 50° to the right and a little back; mouth at 0.70 |
| Top | 1.55 |

### What the game must do (the waiting balloon)

- `anchors.extra.balloonWait` = (-0.5, 0, 1.72): the ground in front of the ramp (the ramp's foot `extra.ramp` = (-0.5, 0, 0.97) plus 0.75, the 11e rule).
- `anchors.extra.balloon`: the painted balloon's centre; `anchors.extra.burner`: the burner (a warm light at night).
- `model.hideable` (= `BALLOON_PARTS`): `basket`, `basketRim`, `basketBanner`, `burner`, `balloonRope0..3`, `balloon`, `mastRope`.
- While a built balloon waits (rules6 `balloonWaiting`, `updateBalloonMasks`), draw `withoutParts(model, model.hideable)` instead of the full model. It returns the three geometries with those parts' triangles dropped (the vertex buffers are copied unchanged, so the aPart indices and the assembly and burn effects still work). Build it once per seed and swap the meshes' geometry, or keep a second instanced mesh per lodge type. When none waits, swap back.

### Decisions

- **An ellipse, not a circle.** A round deck in a 4 × 2 footprint would be under 2 steps across, too small for the hut, mast, basket and balloon at Kin scale. The ellipse reads as the painting's round deck from the default camera, which foreshortens the depth.
- **The ramp is on the sim's door node line** (x = -0.5), so units walking to the door node walk up it. The lantern posts are the railing's gap posts.
- **The railing posts run from the ground** (on stones) up through the deck's edge to the rail, as painted, so the deck rests on them.
- **Banners only on the straight runs.** At the tight ends of the ellipse a flat banner would cut into the deck.
- **The balloon** is a lathe-like surface along a leaning axis, its lower side sagging (half filled) with soft folds between 8 gores. Its sway weight is `SWAY_BREATH + s` (s along the axis), so it breathes and leans in the wind. A rope from the mast holds the lean.
- **The burner** is a `clay_hot` bowl on a stick in the basket, so its cracks glow warm at night.
- **The patchwork's checks** keep the shared tile density (0.3-step checks), so they are smaller than the painting's big patches. I did not scale the tile UVs (the foundation's rule).

### What's weak

- The checks are small and regular next to the painting's big, sewn patches.
- The deck is wider than the painting's round deck (forced by the footprint), and its middle is fairly empty.
- At night the lanterns and burner glow only a little, as the Lodge's lantern does. The tuning is 11i's.
- The hut's window is mostly under its eaves.

## Spirit Circle (round, inside ±2.6)

`src/client/model/buildings/spirit_circle.ts`, `buildSpiritCircle(seed)`, test `tests/client/model11h-spirit_circle.test.ts` (with `footprint: SPIRIT_CIRCLE.footprint`). Extra shots from a lower camera: `spirit_circle_low_front.jpg` and `spirit_circle_low_back.jpg`.

Built bottom up: the rubble edge stones, the raised floor, the 3 steps, the standing stones (each then its band, ropes and glyphs), the totem with its face, spiral, belt and banner, the lantern posts, the altar, its band and rim, the headband, the lanterns, the flame, and last the headdress feathers (order 1).

### Measured sizes (steps)

| Part | Size |
| --- | --- |
| Floor (`stone_floor` top, `stones` side) | r 1.95, top 0.20; 26 rubble stones round it at r 2.03 (outer edge about 2.25) |
| Standing stones (`standing_stone`) | 6, centres at r 1.60, at ±48°, ±92° and ±136° from the front; about 0.62 wide, 0.36 deep, 0.70 tall (±7%), domed tops, seeded bumps and lean |
| Bands | `band_blue` from 0.18 to 0.36 up each stone, a rope at each edge |
| Glyphs | `diamond_glyph` 0.18, on the outer and inner face of each stone, at 0.50 |
| Totem (`standing_stone`) | at the back (180°, r 1.60), 0.70 × 0.46, 1.40 tall (2.0× the stones); `totem_face` 0.42 × 0.62 to the centre; `spiral` 0.30 and a `banner_tall` cloth 0.32 × 0.64 on its back, hung from a rope belt; a rope headband with the crown band; 14 feathers to 1.82 |
| Steps | 3, 1.0 wide, 0.15 treads, tops 0.15, 0.10 and 0.05; out to z 2.40 |
| Lantern posts | 2, at ±22°, r 1.80, to 0.52; lanterns 0.27 tall, r 0.095 |
| Altar (`standing_stone`) | r 0.42 (0.46 at its foot), 0.24 tall on the floor, a `band_blue` band and a stone rim |
| Flame | two crossed `flame_cyan` cards 0.30 × 0.52 on the altar |
| Top | 1.82 (the headdress) |

Every vertex is inside radius 2.6 (tested), and every standing stone vertex is between 1.3 and 1.9 from the centre (tested).

### Anchors

- `anchors.extra.flameCyan`: the altar's top centre, where the spirit flame burns. The flame is modelled (two crossed self-glowing `flame_cyan` cards on the feathers mesh, so they sway), because the old flame was part of the painting, not an effect. A cyan flame effect can sit on this anchor too.
- `anchors.lanterns`: the two cyan lanterns. Their glass is the `flame_cyan` decal wrapped round them (MODE_WRAP), so they glow cyan in their own colour. If the game adds light pools at `lanterns`, it should tint these cyan, not firelight orange.
- `anchors.extra.totemFace` (the glowing face) and `anchors.extra.steps` (the steps' front edge, on the facing line).
- `anchors.fire` and `smoke` are empty.

### Decisions

- **7 standing_stone blocks: 6 stones and the totem.** The painting has 6 stones and the totem in the horseshoe, symmetric about the steps. Seven stones plus a totem at the back can't be symmetric, so the totem (a taller `standing_stone` block) is the seventh, as painted. The test counts 7.
- **The stones stay at r 1.60** (the sim's solid radius), the fixed size, and they are wider than the plan's (0.62) so the horseshoe reads closed, as painted. The floor shrinks to 1.95, so the stones stand near its edge, as painted.
- **The lanterns glow cyan** through the flame decal wrapped round them. There is no cyan lantern texture.
- **The banner** on the totem's back is a hand-built cloth strip (it hangs straight down the back face from the belt); `clothQuad` would centre it on the belt.
- **Stone shape:** a superellipse section (a rounded block), 12% taper, a dome over the top 28%. The pole never closes to a point (a degenerate pole breaks the touch check's distances).

### What's weak

- The floor is large and empty between the stones and the altar (the stone radius is fixed, and the painting's floor has a carved ring pattern I did not add).
- The stone texture is cooler and greyer than the painting's warm sandstone.
- No braids hang from the totem's headdress, and it has no bone tusks.
- From the default camera the totem's face is seen from above, so its glow reads less than in the painting.

## Campfire (2×2)

`src/client/model/buildings/campfire.ts`, `buildCampfire(seed)`, test `tests/client/model11h-campfire.test.ts`. An extra lower shot: `campfire_low_front.jpg`.

Built bottom up: the ring stones, the trodden earth, the embers, the log seat and its wrap, the bundles and their ropes, the fire logs, the forked sticks, the spit rod, and last the roast.

### Measured sizes (steps)

| Part | Size |
| --- | --- |
| Ring | 10 `stones`, size 0.16, at r 0.68 (outer edge under 0.95, tested) |
| Earth | a `sand` disc r 0.62 |
| Embers | a low `clay_hot` mound r 0.20, 0.035 tall (its cracks glow at night) |
| Fire logs | 6 `bark` logs, r 0.03, from r 0.24 on the ground crossing at 0.17 |
| Log seat | `bark`, 0.60 long, r 0.095 (about a third of a Kin tall), at z 0.40, a 0.24-wide `band_blue` wrap |
| Bundles | 2 `cloth_blue` bundles, 0.24 × r 0.10 and 0.22 × r 0.088, two rope ties each, to the right |
| Spit | 2 forked sticks at x ±0.36, z -0.36, 0.40 tall with prongs to 0.48; a rod across at 0.44; a `clay` roast 0.16 long with bone ends |
| Top | 0.49 |

### Anchors

- `anchors.fire[0]` = (0, 0.10, 0): the logs' crossing, the existing fire effect's heart (buildingFx.ts `campfire`).
- `anchors.smoke[0]` = (0, 0.55, 0): above the flame tops (the old `campfireTop`).
- `anchors.extra.seat` (the seat's top) and `extra.spit` (the rod's middle).

### Decisions

- **The fire is not modelled.** It stays the existing live effect; the model gives it logs and a bed of glowing embers to burn on.
- **10 ring stones** as listed, a little bigger than the plan's so the ring reads closed. The painting has more and smaller stones.
- **Kept inside about ±0.95** (tested), so the dancers on the ring at ±1.5 stay clear.
- **All solid:** the bundles are tribe-masked `cloth_blue` but don't sway (they are tied bundles lying on the ground), so they are on the solid mesh.

### What's weak

- The stones lack the painting's blue painted diamonds and zigzags (no plain-paint decal in the atlas; `diamond_glyph` glows cyan, wrong for a campfire).
- No feathers hang from the forked sticks.
- The earth disc is more orange than the painting's brown.
