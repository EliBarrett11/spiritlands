# Stage 11e (part D): the building rules

The game rules the v6 building shapes have to follow (prompt parts 5 and 6,
and the rules part of 8). Client only: nothing in `src/sim/` changed.

The pure pieces (anchors to world points, waiting spots, foundation sizes,
rise and burn curves) are in `src/client/rules6.ts`, tested on the CPU in
`tests/client/rules11e.test.ts`. The hooks that use them are marked
`11e(D)` in `entityView.ts`, `vehicleView.ts` and `proxy/library.ts`.
Screenshots: `docs/screenshots/stage-11e/rules/`, made by
`scripts/shots11e-rules.cjs` (JPEG, to keep them small) in a paused game (ticks advanced by hand).

## What

**Tower.** A manning unit stands on the deck floor: the proxy's `stand`
anchor placed with the shape (`placedPoint`), falling back to the old
`TOWER_PLATFORM_CELLS` lift when the Tower is not drawn as a shape. Its
sprite takes its depth and shadow from that deck point (`sortPos`), not the
ground under the Tower; before that, the whole sprite had the ground's depth
and the deck hid it. The railing in `art/proxies/tower.json` is now open: a
single top rail (y 474 to 486, the deck floor is at 435.8) on four corner
posts, so the gap under the rail is 38 proxy units, more than a Kin's knee
(0.28 of 0.6 cell, about 34 units at 203 units a cell). Opening it showed
where the old closed railing had been covering bad fits on the right-hand
legs, so the right legs, the brace and the pole were fitted again against the
turning test. All four views still match their outlines: front 1.71%,
right 1.72%, back 2.30%, left 2.10% (limit 2.5%; before 1.80, 1.69, 1.75,
1.88).

Turning test (`scripts/turn11e.cjs --only=tower`), holes (shape pixels no
view paints): worst angle 2.21% (75 deg) before, 1.30% (135 deg) after; mean
0.90% before, 0.66% after; streaks, worst 4.15% before, 1.95% after.

**Dock.** C's shape already has the shed door inland (proxy +z, with
`flipFacing`) and the slipway out to the water (sim facing); its stilts stand
in the water and the stone plinth on land. No 11c back-pinning is left: the
proxy has no `tex` parts and the test checks that. A new canoe waits on the
water just past the slipway's end (`slipEnd` anchor plus half a canoe out),
lying along the slipway with its bow to the water, until it moves off.

**Balloon Lodge.** A new balloon waits on the ground in front of the ramp
(the `door` anchor plus 0.75 cell). While one waits, the lodge's painted
balloon and basket are hidden (`setBalloonHidden(true)`); once none waits
(it lifted off, or moved more than 0.9 cell), they show again.

**Spirit Circle.** The steps follow the sim facing (C's placement). Praying
units are kept clear of the stones: at least the stones' outer radius plus
0.12 cell from the centre (the sim's 26 to 36 tenths ring is already just
outside them); the worn ground ring is drawn at the sim's prayer radius
(3.85 typical steps) instead of a cell count.

**Foundations.** Under a shape, the mud/ash pad is fitted to the proxy's
footprint (`foundation6`): a disc for the round ones (Lodge, Truth Lodge,
Spirit Circle, Campfire, Balloon Lodge), a rectangle sized to its width and
depth otherwise, the Dock's under its shed (`walls`, else `plinth`) only, 8%
larger than the shape.

**Rising, burning, collapsing.** A finished building rises out of its
scaffold over 0.8 s (ease-out, `setRise`), puffing dust round its foot four
times. Burning while standing: `setBurn` from 0.15 up to 0.6 as its health
falls (layered fire, darkening, glowing cracks from C's shader). Wrecked:
lodgeLook's burn, then charred (fully dark, the roof sunk) from 85% of the
way; it drops over the 4 s wreck with puffs of dust every 0.12 of it, and the
ruins after stay fully charred until they go.

## Decisions

- A vehicle "waits at its yard" only if it was first seen within 4.5 cells
  of its lodge's centre (the sim launches a balloon on any free side of the
  ring round the footprint, a canoe at the pier), so one seen first far off
  is never pulled back. It is drawn at the waiting spot while within 0.9
  cell of where it was launched and slides back to its sim place by 2.2
  cells (smoothstep).
- Distances the sim gives in steps use the typical step (0.8 of the graph's
  longest edge, about 1.02 client cells at n = 64), not the cell.
- `EntityView.debugRise` holds every rising building at one value, for
  screenshots (the rise is otherwise over in 0.8 s).
- The burning fire picks random points on the shape's picture; the picks now
  snap to a 1/64 grid (`proxy/library.ts`) so they hit the cache: each miss
  ray-casts every triangle of the shape and burning lodges were dropping
  frames.

## Weak spots

- Tower: angles between the views (75 to 135 deg) still show the most
  holes; the deck's underside there is painted by no view.
- The rise starts from flat: the frame stage before it is still the flat
  scaffold, so the shape appears under it at 0 and grows; the scaffold's
  cross-beam can look large very close up.
- A manning unit's tribe marker (and selection ring) stays on the ground
  under the Tower; only its sprite, depth and shadow moved up to the deck.
- Collapse breaks into dust as puffs over the falling shape, not as pieces.
- The waiting balloon/canoe is only drawn there: the sim's place for it
  (boarding, orders) is still on the lodge's ring or at the pier, up to a
  few cells away.
- The praying ring placement only pushes units outward; the sim still
  chooses where on the ring they kneel.

## Edits outside part D's files

- `src/client/vehicleView.ts`: waiting at the yard and the balloon mask.
- `src/client/proxy/library.ts`: the pick grid.
- `art/proxies/tower.json` and its baked files in `public/assets/proxies/`.
