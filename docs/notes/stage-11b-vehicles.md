# Stage 11b: canoes and balloons (client)

The client half of the vehicles: their pictures, how they are drawn and
animated, their effects, selection, health bars, minimap marks, the build
cards, right-click orders and cursors, the passenger panel, alerts, end-screen
rows and the debug pages. The rules (boarding, paths, damage, wrecking) are
the sim's (`src/sim/vehicles.ts`, merged from main at 8638425); this side only
reads the `Vehicle` contract in `src/sim/entities.ts` and the sim's constants,
and sends commands through the queue.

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
`buildTool.ts` (Dock / Balloon Lodge hints), `entityView.ts` (aboard Kin
skipped, and Kin that vehicleView draws instead: thrown from a sinking canoe
or swimming), `minimap.ts`, `matchUi.ts` (stats rows), `fx/fxPanel.ts` (vehicles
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
end. The sim empties a sinking canoe at once and puts its passengers in the
water as ordinary units; the view remembers who sat where and throws them from
their seats on ragdoll arcs (¾ s) to where the sim has them, hiding them from
the EntityView meanwhile. A unit in deep water (`Kin.drown > 0`) is drawn by
the view too: head and shoulders above the water, bobbing and flailing, in a
faint tribe ring, until it climbs out (then the EntityView draws it wading) or
drowns. Selection ring,
shadow and hover are long pads along the heading; the health bar is the wide
bar.

**Balloon.** A standing picture whose height follows the sim's `Vehicle.alt`:
0 is the basket on the ground, 100 (`BALLOON_ALT_FULL`) is
`BALLOON_CRUISE_KIN` (6) Kin heights up. The ground height under it is
smoothed so it rides over hills without jolts, and the drawn height eases
toward the sim's at up to 3.2 Kin heights a second (the sim climbs to full in
2 s). It
sways slowly and tilts into its heading. Heads (top 30% of each passenger's
idle picture) show just above the basket's rim. Lowering (`VEH_UNLOADING`,
20 ticks) eases from wherever it was down to the ground; falling
(`VEH_WRECKED`, 25 ticks) drops faster and faster, sags, spins about itself
(the picture narrows to no less than 38% and mirrors) and tips over. Its
passengers' heads stay at the rim until near the bottom (the sim lands them
when it hits the ground). Balloons go into their own
`SpriteBatch` with no depth test, drawn after every ground sprite and sorted
far to near, so nothing on the ground covers them; ones round the back of the
planet are culled on the CPU. A soft shadow on the ground marks exactly where
it is (it shrinks and fades the higher it is), with the selection ring and
tribe pad round it; the screen box for picking covers the whole picture in
the air. The burner's warm light lights it at night.

## Input rules

- **Build.** A finished Dock shows *Build Canoe* (4 wood, 20 s, at most 4 a
  tribe, 6 seats); a finished Balloon Lodge *Build Balloon* (6 wood, 25 s, at
  most 3, 4 seats). The numbers come from `src/sim/units.ts`. Button or K
  sends `BuildVehicle { building }`. Progress shows like training; the count
  ("canoes 2/4") includes queued ones, as the sim's limit does. The sim's
  `COMING_SOON` is empty now, so both buildings are on the build bar.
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
ping. `vehicleFailed` and `vehicleBuilt` give short notes over the build bar
(failure: at the limit, the queue full, or no room to launch; short of wood is
no failure, the queue waits for it).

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

The fakes are handed to `VehicleView.extras`; they never enter the sim (and
are drawn whatever the fog says).

## Checked against the real sim (main at 8638425, merged)

- `Vehicle.timer` counts 20 (lowering), 30 (sinking) and 25 (falling) ticks as
  assumed; the constants are now imported from `src/sim/units.ts`, as are
  hp, costs, build times and limits.
- Balloon height now follows `Vehicle.alt` (it used to be guessed from the
  state and passenger count; the tethered rest height is gone: at alt 0 the
  basket is on the ground, as the sim says).
- Build progress reads `lodge.trainTimer` / `lodge.queue` as assumed (the
  queue counts the one being built); the bar scales by the tribe's
  `trainPercent`.
- Sinking canoe: the sim empties `passengers` on the wreck tick (see the
  canoe look above). Falling balloon: passengers stay aboard until it lands,
  as drawn.
- End-screen rows read `canoesBuilt`, `canoesLost`, `balloonsBuilt`,
  `balloonsLost`, `carried` directly.
- Heading (`dirX`/`dirY`), fog (`Vehicle.node`), `Unload` with `face/i/j` for
  a canoe and plain for a balloon: as assumed, no change.
- `npm run art` re-processes other agents' art too, so only the `boat` and
  `balloon` entries were added to `public/assets/atlas.json` by hand; re-run
  `npm run art` after the final merge to regenerate it cleanly.

Played on the real sim (seed 1, a script driving `window.spirit`): a Dock and
a Balloon Lodge, `BuildVehicle` ×3 (the wood taken, `vehicleBuilt` 200 / 250
ticks later), `Board` (4 into a canoe, 3 into a balloon), `MoveVehicle` (the
canoe paddles off with its wake; the balloon climbs to alt 100), `Unload` of
the balloon (lowers over 20 ticks, `unloaded` ×3), and a canoe wrecked in
deep water (passengers thrown, swimming, `drowned` ×4 after 2 s).

**Found on the way (sim side, not changed here):** the Dock's spot check
accepts a shore next to a one-cell water pit inland (seed 1, face 4 near
29,3: a single node below sea level); the canoe is launched on it, can't go
anywhere, and the pit doesn't render as water, so it sits on grass. Worth a
minimum water area for the pier in `checkLodgeSpot`.

## Screenshots (`docs/screenshots/stage-11b/vehicles/`)

Debug-page fakes: `canoe-wake`, `canoe-sinking`, `balloon-flight`,
`balloon-unloading`, `balloon-falling`, `canoes-tribe0/1`,
`balloons-tribe0/1`, `glyphs`, `ui-cursors` (the cursor sheet: headless
captures don't show CSS cursors), `ui-dock-build-canoe`,
`ui-canoe-passengers`, `ui-balloon-passengers`. Real sim: `real-dock-building`,
`real-canoe-sailing`, `real-balloon-flying`, `real-balloon-lowering`,
`real-canoe-sinking` (passengers thrown, page time frozen mid-arc),
`real-canoe-sinking-later` (swimming).

Taken at dsf 2 with a private vite (port 5192) and headless Chromium on
SwiftShader (about 4 fps): the sim paused and stepped with `spirit.advance`,
`controls.dist` snapped to its target, and page time frozen with a
`requestAnimationFrame` wrapper where a short animation had to be caught.
Known small flaw: a sinking canoe's bubbles rise about a cell from the
sprite's centre on some headings.
