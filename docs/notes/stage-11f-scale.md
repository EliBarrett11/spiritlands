# Stage 11f (part Z): buildings drawn to scale

Elliott, after 11e: "all the buildings are too large, they are not to scale
correctly with the units, and look much too large on the planet when zoomed
out." Client only: nothing in `src/sim/` changed. Sim footprints, paths, the
prayer ring, the doors and the vehicle spots are as they were; only the drawn
size of each building shrinks, inside its footprint.

## The factor: 0.75

`src/client/buildingScale.ts`: `BUILDING_DRAW_SCALE = 0.75`, with
`BUILDING_SCALE_BY_ART` for per-building factors (empty: none needed so far)
and `drawScaleOf(art)`. `?bscale=1` (or any 0 to 2) overrides it, for the
before/after shots and for trying other values.

Measured from the proxies at the in-game placement (n = 64; a Kin is
`KIN_HEIGHT_MILLI` 600 = 0.6 cell tall; `tests/client/scale11f.test.ts`):

| Lodge | 11e (1.0) | 0.7 | **0.75** | 0.8 |
|---|---|---|---|---|
| walls and roof (peak, y 350) | 1.96 cells, 3.27 Kin | 2.29 Kin | **2.46 Kin** | 2.62 Kin |
| door (box top, y 132.6) | 1.24 Kin | 0.87 Kin | **0.93 Kin** | 0.99 Kin |
| feather crown top (y 465) | 4.35 Kin | 3.05 Kin | **3.26 Kin** | 3.48 Kin |
| wall radius at the ground | 1.24 cells | 0.87 | **0.93** | 0.99 |
| gap, wall to the nearest free node (2 cells out) | 0.76 cell | 1.13 | **1.07** | 1.01 |

"Total height" here is the roof's peak, as in the brief's "roughly 2 cells
tall, about 3.3 times a person"; the feather crown stands above that.

Why 0.75 and not 0.7:
- Both put the roof in the 2.2 to 2.5 Kin band. 0.75 keeps the gap between a
  wall and a unit on the nearest free node (where the sim lets it stand) to
  about 1.07 cells, against 0.76 in 11e. At 0.7 it grows to 1.13 cells, nearly
  two Kin heights. In the shots the 0.7 and 0.75 villages read almost the
  same; close up, the 0.75 Lodge sits a little closer to the Kin round it.
- The door comes out a little under a Kin (0.93) rather than a little over.
  The art's door is 0.38 of the roof's height, so a roof in the band means a
  door of 0.84 to 0.95 Kin. A door clearly taller than a Kin (1.1) would need
  0.89, which puts the roof at 2.9 Kin. The band won; within it, 0.75 is the
  top end, which favours the door. (The painted door may read taller than the
  proxy's door box.)

## What follows the scale

All of it comes from `perPx` in `EntityView.drawBuilding`, now
`cells × cell × drawScaleOf(art) / structPx`, unless noted:
- **Flat, Relief and Shapes:** the flat picture's size (`width`, `height`),
  the Relief picture (`b.perPx`), and the Shapes proxy (`ShapesView.scaleOf`
  works from perPx).
- **Spirit Circle:** in Shapes its size comes from `rules6.spiritCircleScale`,
  not perPx, so `ShapesView.scaleOf` multiplies that by `drawScaleOf`
  (marked `11f(Z)`). It stays about 1.3 times the Lodge's wall width (the test
  checks 1.15 to 1.5). Its stones now reach 1.7 × 0.75 = 1.28 steps from the
  centre; the sim's prayer ring (2.6 to 3.6) and the worn path stay where they
  are, so the kneelers are a little further out from the stones. The Flat worn
  ring under the picture is scaled with it.
- **Shadows:** the flat shadow and contact decals in drawBuilding (× the
  factor); the Relief/Shapes contact shadow (BuildingLife: from the scaled
  placement on a shape, `contactShadowSize(fam, cell × factor)` otherwise).
- **Picking boxes, health bars, silhouettes:** from drawBuilding's returned
  height (`addScreen`).
- **Selection ring:** × the factor.
- **Smoke, fire, dust and doorway lights:** `b.pos`, `b.width` and `b.at`
  (worldAnchor on a shape); BuildingLife's own placement and `perRaw` now use
  the same scaled perPx.
- **Sites:** the scaffold poles and rails are pinned to the picture (`b.at`);
  the corner stakes, the log pile and the site plot are fitted to the drawn
  size; the Flat foundation hug too. The build ghost is drawn small, but its
  green/red plot keeps the sim footprint: it shows the land the building
  claims. The walkway-ring cap on plots stays on the sim footprint.
- **Tower:** a manned Tower's unit stands on the proxy's `stand` anchor via
  the placement, so on the scaled deck (tested, and in `after-tower-manned`).
  The flat-picture fallback (`TOWER_PLATFORM_CELLS`) is × the Tower's factor.
- **Dock canoe and Balloon waiting spots:** `canoeWaitPoint` and
  `balloonWaitPoint` work from the placement, so they move in with the slip end
  and the ramp. The canoe and the balloon themselves keep their size (units and
  vehicles are unchanged), so a waiting balloon is now larger than the painted
  one it replaces on the Balloon Lodge.

Not scaled: units, vehicles, trees, the sim, the prayer path, the build
ghost's plot.

## Inside the footprints

`scale11f.test.ts` places every building as the game does and measures its
proxy geometry in its footprint's axes against the sim footprint (width ×
depth grid points: W/2 and D/2 cells from the middle). Lodge, Ember, Truth,
Shade, Campfire and the Spirit Circle's disc fit entirely. Some art reaches
past its footprint by design, as it already did in 11e, and is allowed for
in the test:
- War Lodge (4 × 2): the yard and back wing run 1.8 cells deep against 1.0
  (11e: 2.4). Balloon Lodge (4 × 2): 2.0 against 1.0 (11e: 2.7). Both within
  the walkway ring (one cell past the footprint, where nothing may be built).
  Fitting them inside would need about 0.42, far too small.
- Dock: the pier over the water (depth unbounded); across it fits.
- Tower: the pennant flies past the deck; everything below the deck fits.
- Spirit Circle: its low front step lies past the solid disc (1.6 steps),
  short of the prayer ring (2.6 steps).

## Tests

- New `tests/client/scale11f.test.ts` (14 tests): the factor in range and
  below 1 for every building; the Lodge's roof 2.2 to 2.5 Kin and door 0.85 to
  1.2 Kin (11e above 3); the circle about 1.3 times the Lodge; every family
  inside its footprint (with the allowances above) and smaller than 11e; the
  Tower's stand point on the deck's floor, at the deck's scaled height in the
  world, more than 2 Kin up.
- `tests/client/rules11f.test.ts`: the in-game stone radius check is now 1.6
  to 1.8 steps **times the drawn-size factor**. A change from the prompt's
  1.6 to 1.8 steps, due to Elliott's new feedback; the circle shrinks with
  everything else so it stays about 1.3 times the Lodge's width. The
  exact-scale check on `spiritCircleScale` itself is unchanged (rules6 still
  sizes the circle at 1.7 steps; the factor is applied in ShapesView).
- `tests/client/shapes6.test.ts` (K's file, one marked line): `scaleOf` for
  the circle is `spiritCircleScale × drawScaleOf('spirit_circle')`.

## Screenshots

`docs/screenshots/stage-11f/scale/`, by `scripts/shots11f-scale.cjs` (paused
game, ticks advanced by hand, JPEG q90; `before-*` with `?bscale=1`):
`village` (normal zoom), `village-mid`, `village-far` (fully zoomed out),
`lodge-kin` (a Lodge with Kin on the nearest free nodes round it),
`tower-manned`, `site` (a site going up beside a finished Lodge).

## Edits outside part Z's files

- `src/client/entityView.ts`: drawBuilding's perPx and shadow decals, the
  selection ring, the code-site stakes, drawPlot (site plot and Flat
  foundation; a `drawn` flag keeps the ghost plot on the footprint), the Tower
  fallback, the Flat worn ring (marked `11f(Z)`).
- `src/client/relief/buildingLife.ts`: the shape placement, contact size and
  `perRaw` at the scaled perPx (marked).
- `src/client/proxy/shapesView.ts`: the import and the circle's `scaleOf`
  line (marked).

## Checks and loose ends

- tsc clean; `npm test` 64 files, 814 passed, 1 skipped (R's height ratio,
  waiting on P), 61 s; `npm run build` passes; `src/sim` unchanged against
  e11a79e.
- A site is still the flat picture (revealed behind the scaffold), which reads
  a little bigger on screen than the finished 3D shape beside it, as it did in
  11e; both are scaled by the same factor (`after-site`).
- The War Lodge and Balloon Lodge still reach past their sim depth (see
  above); a per-building factor in `BUILDING_SCALE_BY_ART` can't fix that
  without making them tiny. A deeper sim footprint would.
