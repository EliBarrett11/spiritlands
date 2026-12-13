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
