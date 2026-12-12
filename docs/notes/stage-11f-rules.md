# Stage 11f (part R): the building rules

Prompt parts 3 (placement) and 4. Client only: nothing in `src/sim/` changed.
The pure pieces are in `src/client/rules6.ts`, tested on the CPU in
`tests/client/rules11f.test.ts`. Hooks are marked `11f(R)`. Screenshots:
`docs/screenshots/stage-11f/rules/`, made by `scripts/shots11f-rules.cjs`
(JPEG q90) in a paused game (ticks advanced by hand, never unpaused).

## What

**Spirit Circle size.** `spiritCircleScale(proxy, cell)` gives world units
per proxy unit so that the stones' outer edge (`extra.stoneRadius`, else 11e's
`extra.prayerRing.stoneOuterR`, else 261) lies at `SPIRIT_STONE_STEPS` = 1.7
typical steps from the centre. The typical step comes from the cell size
(`stepOfCell`: the planet size the cell belongs to, then `typicalStep(n)`;
1.017 cells at n = 64; 1.02 cells if the cell matches no planet size).
At n = 64 the scale is 0.0165 world units per proxy unit, against 11e's
0.0239 (stepsPerUnit × cell): the circle is 0.69 times its 11e size. The
stones reach 1.73 cells from the centre, 1.34 times the Lodge's wall radius
(the prompt's "about 1.3 times the Lodge's width").

ShapesView calls it for `spirit_circle` (see "Edits outside" below). That
call is the only way the size reaches the game, so the in-game test places
the circle through `ShapesView.placement` (origin shift included) and fails if
the call is lost in the merge.

**Praying units.** The sim's prayer ring is 2.6 to 3.6 steps, the stones now
end at 1.7 (inside the sim's 1.6-step solid footprint plus a little), so units
kneel clear of the stones with nothing moved. The 11e push-out stays as a
guard (`clearOfStones` to the stones' radius plus 0.12 cell) but never
triggers on the ring. The test checks every prayer spot of both tribes on
three maps against each stone's own disc (`stoneDiscs`, from the proxy's
`stone...` lathe parts) at the in-game placement: none is within 0.3 cell of a
stone.

**Worn prayer path.** In Relief and Shapes the Spirit Circle no longer gets
the 11e worn-earth pad: a new decal, `DECAL_PRAYER_PATH` (36), draws a thin,
slightly broken band of pale trodden earth at the middle of the prayer ring
(3.1 steps; the band sits at 0.9 of a 3.44-step decal, 0.3 to 0.45 step wide at full
strength, about 0.6 with its soft edges). It takes the light like the other earth marks. The Flat
look keeps its old worn ring under the picture.

**Foundations.** `foundationShown(look, stage)`: a finished or charred
building gets its foundation only in the Flat look (`FOUNDATION_LOOKS`).
`FOUNDATIONS` and `foundationKind` are unchanged (stage 11 tests, debug
pages). Sites and frames keep their scaffold ground (plot, code site) in
every look: they never had a foundation.

**Contact shadow.** `CONTACT.strength` 0.75 → 0.9 (×1.2). It is tight: the
dark edge at 0.93 of the footprint, the blur `blurShare` 0.12 of the shorter
half side (it was a fixed 0.42 cell), so the soft edge ends at the footprint
plus 5% (`CONTACT.reach`) on every side, for v6 footprints and the flat
families alike. On a Shapes building it is now centred on the shape's origin
(ShapesView's line-up shift) rather than the sim's footprint middle.

## Heights (P's `extra.heights`)

The ratio test (stones 0.9, totem 1.6 of `extra.lodgeRef.wallRoof`, ±15%) is
skipped until P's refit writes `extra.heights` and `extra.lodgeRef`; a second
test marks the skip. On the 11e geometry, in world units at the new scale, the
stones stand 0.50 and the totem 0.90 of the Lodge's wall and roof (stone tops
150 to 196, totem 267, Lodge 350 proxy units; the circle's world scale is 1.18
times the Lodge's). If P's numbers are in each sheet's front pixels, the
in-game ratio is P's ratio times that 1.18 (scale ratio at the new size), so
P's 0.9 would show as about 1.06 in game.

## Screenshots

- `circle-praying.jpg`: the circle at its new size, eight Kin kneeling on the
  thin worn path well outside the stones.
- `circle-lodge.jpg`: the circle beside a Lodge (about 1.3 times its width).
- `lodges-shapes.jpg`, `lodges-relief.jpg`: a Lodge and a War Lodge with no
  brown pad, standing on their contact shadows.
- `lodges-flat.jpg`: the same in Flat, foundations kept.
- `site-scaffold.jpg`: a site on its chalk plot with the scaffold, next to a
  finished Lodge with no pad.

## Weak spots

- The Spirit Circle's footprint (r 330) is larger than its floor (263), so
  its contact shadow shows as a dark ring just outside the floor. P could set
  the footprint to the floor's radius.
- Until P lands, the stones and totem are the 11e heights, so at the smaller
  size the circle looks lower than the prompt wants.
- In Relief the circle is the relief picture at its old size; only the path
  changed there.

## Edits outside part R's files

- `src/client/proxy/shapesView.ts` (K): two marked lines, the import of
  `spiritCircleScale` and `scaleOf` calling it for `spirit_circle` (replacing
  the 11e `prayerRing.stepsPerUnit` line).
- `src/client/spriteBatch.ts`: `DECAL_PRAYER_PATH` and its shader branch, and
  the decal's place in the lit list (marked).
- `src/client/relief/buildingLife.ts`: the contact shadow's centre only (one
  marked line).
- `scripts/shots11f-rules.cjs` (new).
