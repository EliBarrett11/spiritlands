# Stage 14a, Part 4: the canoe and the balloon as 3D models

Prompt: docs/prompts/stage-14a-settlements-training-and-3d-vehicles.md (Part 4).
Contract: docs/notes/stage-14a-contract.md (the vehicles agent owns
`src/client/model/vehicles/`; nothing in `src/sim/`, `src/ai/` or the build tool
changed).

## Decision: the models replace the pictures

Elliott, mid-stage: the 3D canoe and balloon fully replace the 11b pictures. There
is no "Boats and balloons: Models / Pictures" setting and no `?vehicles=sprite`.

- Removed: the picture path in `vehicleView.ts` (the canoe's picture pose, the
  balloon's own `air` sprite batch and its `finish()` pass, the picture seats and
  anchors), the helpers only it used in `vehicleLook.ts` (`canoeScreenPose`,
  `canoeSeat`, `balloonSeat`, `CANOE_AXIS_RAD`, `CANOE_MAX_TURN`, `CANOE_FLIP_HOLD`,
  `CANOE_ANCHOR`, `CANOE_DECK`, `CANOE_BOB`, `BALLOON_HEIGHT_KIN`, `BALLOON_POINTS`)
  and their tests.
- `boat` and `balloon` are gone from the game atlas: `art/manifest.json`,
  `public/assets/atlas.json`, `public/assets/sprites/{boat,balloon}.png` and
  `packAtlas` in `game.ts`. The source art (`art/raw/v5/boat.png`, `balloon.png`)
  is untouched.
- Elliott's paintings stay as references only: `public/assets/v6insets/canoe.png`
  and `balloon.png` sit beside the models on `?debug=model&building=canoe|balloon`.
- The passenger panel's picture is now a portrait of the model, rendered once at
  load like the buildings' portraits (`setVehiclePortraits`).

## Files

- `src/client/model/vehicles/canoe.ts`: `CANOE`, `PADDLE`, `canoeSeatPoint`,
  `canoeInto` (the parts, into any builder), `buildCanoe`, `buildPaddle`.
- `src/client/model/vehicles/balloon.ts`: `BALLOON`, `envelopeRadius`, `balloonInto`,
  `buildBalloon`, `BALLOON_PART_NAMES`.
- `src/client/model/vehicles/registry.ts`: `VEHICLE_MODELS` (canoe, balloon, paddle),
  looked up by the shared `ModelBuildingView` after the buildings.
- One shared model each: the Dock builds its canoe with `canoeInto` (out on the
  water past the jetty, where a built canoe waits) and the Balloon Lodge its
  balloon with `balloonInto` (upright on the deck, top now about 2.79 steps). The
  moving vehicles are the same parts.
- `src/client/vehicleView.ts`: draws both through the game's one `ModelBuildingView`,
  so the outline, the pixel look, the lighting, the sun shadow and the tribe colour
  come for free. The sitters stay as Kin pictures.
- Tests: `tests/client/vehicles14a.test.ts`; the 11b look tests in `vehicles.test.ts`.
- Shots: `scripts/vehicles14a.cjs` (in game, on `?debug=anims`, the 11b fake vehicles:
  close, mid and far, several headings, day, dusk and night, sinking and falling frames),
  `scripts/model11h.cjs` (the debug model page: canoe, balloon, dock, balloon_lodge),
  `scripts/perf14a.cjs` (the cost). All in docs/screenshots/stage-14a/work-vehicles/.

## Sizes (grid steps; a Kin is 0.6)

| | |
|---|---|
| Canoe seats | `CANOE_SEATS` (6) in a row, 0.42 apart (0.7 Kin each), seat 0 at the bow |
| Canoe length | 6 × 0.42 + 2 × 0.36 decked ends = 3.24 |
| Canoe beam | 0.44 Kin + 0.18 = 0.444 at the gunwale |
| Gunwale | 0.13 above the water, keel 0.1 below; the thwarts 0.015 above the water, so a sitter's hips are 0.115 under the gunwale and the hull's near side hides the legs through the depth buffer |
| Posts | prow and sternpost to 0.38, feathers at the prow |
| Paddle | 0.62 Kin + 0.12 = 0.49 long, leaf blade 0.1 × 0.2 |
| Basket | 0.5 square, rim at 0.33 (0.55 Kin), 4 standing places |
| Envelope | 1.8 tall (3 Kin), widest radius 0.8, its mouth 0.5 over the rim; top 2.63 |

## Parts

Canoe (1752 triangles; kind `canoe`): Hull (bark over the water line, wet_wood
below), Inside (wet_wood), Rim (bark), DeckBow and DeckStern (planks under the
canoe_top tips), Thwart0..5 (planks), Lash0/2/4 (rope), Stripe (band_blue: the
tribe colour), Prow and Sternpost (bark, rope wrap, turquoise knob), Feathers and
SternFeather (feathers mesh). Paddle (64 triangles): shaft and T grip, blade,
band_blue band.

Balloon (5344 triangles; kind `balloon`): basket (woven walls, plank floor), basketRim
(poles, posts, rope corners), basketBanner (banner_tall, cloth), balloonRope0..3
(basket to the burner frame and the mouth; feathers mesh so they sway), burnerFrame,
burner (clay_hot and rope), burnerFlame (flame_cyan cards), pennant0/1 (pennant
streamers), balloon (cloth mesh: 12 gores of patchwork and cloth_blue, band_blue
bands at the mouth, the waist and the crown, an 8-rope net, the mouth ring, four
spirit eyes; it breathes with the burner).

The tribe colour: band_blue, cloth_blue, patchwork, banner_tall and pennant are
masked slots, so the stripe, the paddle bands, the envelope, its bands, the
banners and the pennants take the tribe's colour; the hull and basket keep theirs.

## Motion (vehicleView.ts, vehicleLook.ts)

- Canoe: turned to its heading (no mirroring). Waves: a bob of 0.018 steps, pitch
  0.03 and roll 0.035 rad, out of step (`CANOE_WAVES`); an empty one at a pier rocks
  more (`CANOE_ROCK`); loaded it sits 0.03 lower (`CANOE_DRAFT`); under way the bow
  lifts a little. Paddles stroke fore and aft on alternate sides (`PADDLE_STROKE`),
  the blades dip in and splash, and the wake and bow spray of 11b follow the model's
  bow and stern.
- Canoe sinking (`canoeSink`, over the sim's `CANOE_SINK_TICKS`, 3 s): the bow tips down 0.5 rad, it rolls
  0.28, slides forward 0.6 and goes 0.75 under, fading in the last 15%. The
  passengers are thrown out as before.
- Balloon: turned to its heading; it sways (0.035 rad), tilts into its speed (0.09),
  the burner flares while it climbs, the ropes and pennants sway, the envelope breathes.
- Balloon falling (`balloonFall`, over the sim's `BALLOON_FALL_TICKS`): it spins faster and faster
  (`BALLOON_FALL_TURNS`), the envelope sags to 0.72 of its height (the instance
  matrix's up axis is scaled) and it tips over to one side, fading in the last 10%.
- Lowering, landing and unloading keep their 11b timings.

## Fixed on the way

- Model outlines under the sea: the outline pass drew a sinking hull's (and a keel's)
  edges over the water. The model shader's normal pass now drops fragments below the
  sea's radius (`MODEL_UNIFORMS.uSeaR`, set to `PLANET_RADIUS` by the game; 0 on the
  debug pages), so nothing under the water gets a line (a Dock's stilts neither).
- A zero normal at the canoe's pinched tips (a whole edge of the hull patch meets at
  one point) lit to NaN; at close zoom the bloom spread that NaN over the whole
  screen (black). `GeoBuilder.surface` now steps inwards in u at a pinched end, and
  never emits a zero normal. A test checks every vehicle normal is a unit vector.

## Perf

`scripts/perf14a.cjs 5291 40 10`: seed 1, no rival, no fog, High quality, 1280×800,
camera 34 units out over open water by the village, 8 canoes (6 aboard each, so 48
paddles) circling and 8 balloons (4 aboard each) circling above them, all fake (never
in the sim). Four runs one after another: vehicles on, off, on, off. Medians of 40
frames. SwiftShader (software WebGL) on a shared, loaded machine, so the frame time
is the software renderer's and noisy; the draw calls and triangles are exact.

| Build | Run | Frame (ms) | JS (ms) | Draw calls | Triangles |
|---|---|---|---|---|---|
| Before (pictures, b4a9822) | on | 2583 | 23.1 | 183 | 883k |
| | off | 2550 | 17.5 | 180 | 889k |
| | on | 2650 | 16.1 | 181 | 892k |
| | off | 2950 | 17.6 | 180 | 899k |
| After (models) | on | 2700 | 11.5 | 216 | 1,102k |
| | off | 2483 | 8.4 | 180 | 889k |
| | on | 2767 | 8.9 | 214 | 1,111k |
| | off | 2483 | 7.5 | 180 | 899k |

What the 16 vehicles cost (on minus off):

| | Pictures (before) | Models (after) |
|---|---|---|
| Draw calls | +1 to +3 | +34 to +36 |
| Triangles | about 0 | +212k |
| JS per frame | lost in the noise (-1.5 to +5.6) | +1.4 to +3.1 ms |
| Frame (SwiftShader) | lost in the noise | +220 to +280 ms (about 10%) |

Where it goes: the models are instanced (one draw per type and mesh: canoe, paddle,
balloon, each solid / feathers / cloth), drawn three times (colour, the outline's
normal pass, the sun's shadow map). With only vehicles in view the model outline pass
also switches on (it is off while no model is on screen; in a real village it is
already on for the buildings, so that part is not extra there). Triangles: canoe 1816,
paddle 64, balloon 5344 (its envelope 3364); 8 + 48 + 8 of them is about 70k, times
the three passes. The JS is the per-vehicle placement, sitters and paddles (48
paddle instances). Kept cheap: one shared instanced model per type (no per-vehicle
meshes or materials), the sitters stay sprites, the far version past 55 cells, and
no extra passes. On a real GPU 36 instanced draws and 0.2M triangles are small; the
frame time above is SwiftShader's.

Shots: docs/screenshots/stage-14a/work-vehicles/perf-before-pictures.jpg and
perf-after-models.jpg (the same scene).

## Optional next step: hide-panel texture

The hull is wet_wood and bark from the atlas. A painted hide-panel texture
(stretched hide between ribs, as in Elliott's boat picture) would make the canoe
read more like his painting; it would be one new atlas slot used by the hull's
upper band. Not done here.
