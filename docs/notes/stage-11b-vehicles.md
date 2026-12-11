# Stage 11b: canoes and balloons (client)

The client half of the vehicles: their pictures, how they are drawn and
animated, their effects, selection, health bars, minimap marks, the build
cards, right-click orders and cursors, the passenger panel, alerts, end-screen
rows and the debug pages. The rules (boarding, paths, damage, wrecking) are
the sim's (`src/sim/vehicles.ts`, another branch); this side only reads the
`Vehicle` contract in `src/sim/entities.ts` and sends commands through the
queue.

## Files

| File | What |
| --- | --- |
| `art/manifest.json` (`boat`, `balloon`) | The two pictures, blue tribe key on the sails, envelope panels, basket cloths and the hull band; turquoise and gold stay. |
| `src/client/vehicleLook.ts` | Pure helpers and constants: heading to picture pose, seats, sinking curve, balloon heights while cruising, lowering and falling, frame crops, the right-click choice and its cursor, build costs. Tested in `tests/client/vehicles.test.ts`. |
| `src/client/vehicleView.ts` | Draws canoes (into the EntityView's sprite batch) and balloons (into their own batch), their passengers, decals, screen boxes and health bars; fills `drawn` for the effects. |
| `src/client/vehicleFx.ts` | Wake, bow spray, paddle splashes, sinking spray, bubbles and floaters, burner glow and light, falling smoke and flames, crash dust and debris, hits. |
| `src/client/vehicleUi.ts` | Glue (`VehicleClient`): ground kind under the cursor, the cursors, the Build card, the passenger panel, minimap mark, end-screen rows, alerts. |
| `src/client/vehicleDebug.ts` | Fake vehicles for `?debug=anims` and `?debug=fx`. |

Shared files touched (each edit marked `stage 11b`): `game.ts` (wiring),
`selection.ts` (picking and orders), `trainPanel.ts` (Build card),
`buildTool.ts` (Dock / Balloon Lodge open, hints), `entityView.ts` (aboard Kin
skipped), `minimap.ts`, `matchUi.ts` (stats rows), `fx/fxPanel.ts` (vehicles
row), `tools/spell-icons.mjs` + `ui/glyphs.ts` (six new glyphs: canoe,
balloon, board, sail, fly, unload).

## How each look works

**Canoe.** The boat picture is laid on the water like a building (grounded,
leaned back at `GROUNDED_LEAN_DEG`), `CANOE_CELLS` (1.9) cells long. The
picture's own long axis rises 17° to the right; for a heading seen on screen
(`canoeScreenPose`) it is mirrored for headings that fall to the right and
turned in its plane by what is left (at most 58°), and squeezed a little when
it points into the screen. A small hysteresis keeps the mirror from flicking
near horizontal. It bobs (lift and roll) on the water; an empty one rocks
slowly at its pier. Passengers sit in a row on the deck line
(`CANOE_DECK`, front seat first), drawn on their idle picture cut at the
gunwale (`topOf`, the top 56%), leaning to a procedural paddle stroke with a
pole for a paddle while it moves; each stroke that dips in makes a splash.
Sinking (`VEH_WRECKED`, 30 ticks) it tilts bow down and slides under: the
picture's bottom is cut away (`cropFrame`) as it goes and it fades at the
end; passengers are thrown out on ragdoll arcs and splash in. Selection ring,
shadow and hover are long pads along the heading; the health bar is the wide
bar.

**Balloon.** A standing picture floating `BALLOON_CRUISE_KIN` (6) Kin heights
above the ground when carrying or moving, 1.3 when empty and tethered. The
ground height under it is smoothed so it rides over hills without jolts; it
climbs at 1.6 and sinks at 2.2 Kin heights a second toward its target. It
sways slowly and tilts into its heading. Heads (top 30% of each passenger's
idle picture) show just above the basket's rim. Lowering (`VEH_UNLOADING`,
20 ticks) eases from wherever it was down to the ground; falling
(`VEH_WRECKED`, 25 ticks) drops faster and faster, sags, spins about itself
(the picture narrows and mirrors) and tips over. Balloons go into their own
`SpriteBatch` with no depth test, drawn after every ground sprite and sorted
far to near, so nothing on the ground covers them; ones round the back of the
planet are culled on the CPU. A soft shadow on the ground marks exactly where
it is (it shrinks and fades the higher it is), with the selection ring and
tribe pad round it; the screen box for picking covers the whole picture in
the air. The burner's warm light lights it at night.

## Input rules

- **Build.** A finished Dock shows *Build Canoe* (4 wood, 20 s, at most 4 a
  tribe, 6 seats); a finished Balloon Lodge *Build Balloon* (6 wood, 25 s, at
  most 3, 4 seats). Button or K sends `BuildVehicle { building }`. Progress
  shows like training. The Dock and Balloon Lodge are no longer "coming soon"
  on the build bar.
- **Board.** Units selected, right-click one of our vehicles with a free seat
  (cursor: board glyph) → `Board { units, vehicle }`.
- **Canoe selected.** Right-click water or a shore → `MoveVehicle` (sail
  cursor). Right-click land further in → `Unload { vehicle, face, i, j }`
  (unload cursor): the sim sails to the nearest shore and puts everyone off.
- **Balloon selected.** Right-click anywhere → `MoveVehicle` (fly cursor).
  Right-click the balloon itself or its shadow spot → `Unload { vehicle }`
  (it lowers where it is). *Interpretation:* the brief says "right-click land
  or U unloads" and also "anywhere flies"; for a balloon anywhere flies, and
  unloading is U, the panel button, or right-click on its own spot.
- **U** with a vehicle selected unloads everyone (otherwise U is still the
  spell key). Esc clears the vehicle selection.
- **Passenger panel.** Selecting one of our vehicles shows its picture, hp,
  what it is doing and a portrait per seat (empty seats dimmed); clicking a
  portrait sends `Unload { vehicle, units: [id] }`.
- Selecting units clears a selected vehicle and vice versa. Aboard Kin drop
  out of the selection and are not drawn by the EntityView or the minimap.
- Moving an empty vehicle shows the note "needs someone aboard" (the order
  is still sent; the sim decides).
- Enemy vehicles under the cursor count as attack targets (like buildings).

## Alerts and notes

`vehicleWrecked` for our tribe: "Our canoe is sinking!" / "Our balloon is
falling!"; `nowhereToLand`: "Nowhere to land" — both as alerts with a minimap
ping. `vehicleFailed` and `vehicleBuilt` give short notes over the build bar.

## Effects budget

Measured on the fx page (High): a canoe under way keeps about 40 alpha
particles alive (wake 16/s × ~2 s, bow spray 7/s, paddle splashes); a sinking
canoe about 30 (bubbles 20/s, one-off spray and floaters); a balloon a
handful of glow particles and one point light (the burner); a falling one
about 50 (smoke 18/s, flames, sparks) plus a one-off crash (dust ring mark,
debris or splash). Everything goes through the stage 11 engine's `count` and
`n()`, so Low quality halves it and the engine's caps still apply.

## Debug

- `?debug=sprites&tribe=0` / `&tribe=1`: both pictures in either colour.
- `?debug=anims`: seven fakes on loops — canoe bobbing, paddling round
  (wake), empty rocking, sinking; balloon cruising round (sway, burner),
  lowering and climbing again, falling. The bottom-left panel looks at the
  canoes or balloons and swaps the tribe.
- `?debug=fx`: the "vehicles (stage 11b)" row plays wake, burner, sinking or
  crash on their own.
- `window.spirit.vehicles` (the client) and `window.spirit.vehicleDebug`.

The fakes are handed to `VehicleView.extras`; they never enter the sim.

## Sim assumptions to check at the merge

1. **Build progress** reads `lodge.trainTimer` (counting down the one being
   built) and `lodge.queue` (those waiting) — `vehicleCard` in
   `vehicleUi.ts`. If the sim keeps vehicle builds elsewhere, change it there.
2. **Timers**: `Vehicle.timer` counts down from 20 (lowering), 30 (sinking)
   and 25 (falling) ticks — `BALLOON_LOWER_TICKS`, `CANOE_SINK_TICKS`,
   `BALLOON_FALL_TICKS` in `vehicleLook.ts`. After lowering, the view
   holds it on the ground while it stays `VEH_UNLOADING`.
3. **Passengers while wrecking**: drawn thrown out (ragdoll + splash) if they
   are still in `passengers` with `KIN_ABOARD` when the wreck starts; if the
   sim removes or drowns them at once, the view just shows fewer.
4. **Max hp** is a client constant (250 canoe, 150 balloon); move to the sim's
   if it exports one.
5. **End-screen stats** are placeholders: they read `canoesBuilt`,
   `canoesLost`, `balloonsBuilt`, `balloonsLost`, `unitsCarried` (or
   `carried`) from the tribe stats if the sim adds them, else show "–".
6. **Coming soon**: the client build tool now allows the Dock and Balloon
   Lodge whatever `isComingSoon` says; the sim must drop them from
   `COMING_SOON` too or placing them will fail.
7. **Heading**: `dirX`/`dirY` as a 16.16 unit step on the face grid (0, 0
   when still). The view keeps the last heading when it is zero.
8. **Fog**: other tribes' vehicles are drawn only where `known(node)` is in
   sight, using `Vehicle.node`.
9. **Atlas**: `npm run art` re-processes other agents' art too, so only the
   `boat` and `balloon` entries were added to `public/assets/atlas.json` by
   hand; re-run `npm run art` after the merge to regenerate it cleanly.
10. `Unload` with `face/i/j` for a canoe right-clicked inland; plain
    `Unload { vehicle }` for a balloon and for U.
