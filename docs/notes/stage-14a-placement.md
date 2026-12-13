# Stage 14a: the placement client (Parts 1 to 3, client side)

Owner: the placement agent. The sim side (territory, the new reason codes,
`spotProblems`, `levelWork`, `enemyLandAt`, `snapSpot`, `defaultFacing`) is the
sim agent's; the shapes are in `docs/notes/stage-14a-contract.md`.

## The adapter: `src/client/placementApi.ts`
Every placement and land question the client asks goes through this one file,
so the ghost, the sim's PlaceBuilding and the relay's `validCommand` agree.
It exports the contract's names: `LAND_*`, `landOwner`, `landMap`,
`landVersion`, `SPOT_*` (with `SPOT_TERRITORY` 10, `SPOT_ENEMY_LAND` 11,
`SPOT_UNEXPLORED` 12, `SPOT_CLIFF` 13), `checkLodgeSpot(..., tribe)`,
`spotProblems`, `levelWork`, `enemyLandAt`, `Snap`, `snapSpot`, `defaultFacing`.

All of them are now the sim's own exports, re-exported from
`src/sim/territory.ts`, `src/sim/lodges.ts` (with `spotContext`) and
`src/sim/placement.ts` (its `defaultFacing`, not the older one in
`lodges.ts`; and `SNAP_STEPS`). The stand-ins marked TEMP that filled in
before the sim landed are gone. Nothing else in the client calls the sim's
placement functions directly, except the debug scenes (relief/unitScene,
relief/perfScene), which place buildings straight into a local match and
pass no tribe, so the land rule is skipped there. The online debug order in
game.ts passes `LOCAL_PLAYER`, as PlaceBuilding does.

What changed with the real sim: `snapSpot` may slide an already-valid spot
by one point to share a neighbour's walkway lane (`moved: true`, so the
mouse ring shows), may find a spot on the next face over a seam, and a
Dock's site fells the trees under it, so coastal Docks fit far more often.

## Build tool (`src/client/buildTool.ts`)
- The ghost is drawn where `snapSpot` puts it; when it slid, a faint ring marks
  the grid point the mouse is really on.
- Default facing from `defaultFacing`; V turns (Shift+V back), and so does
  Shift+wheel (`GlobeCamera.wheelBlocked` leaves Shift+wheel alone while
  building; the plain wheel still zooms). A Dock turns to the next facing that
  works where it stands.
- Beside the ghost: the reason (red) and "V / Shift+wheel: turn". The door
  arrow on the ground was already there (entityView's ghost).
- The footprint and its walkway ring are drawn cell by cell on the ground
  (`ghostCells`): green, red where `spotProblems` says a cell breaks a rule;
  footprint cells the builders must level get faint earth-coloured stripes,
  stronger the more height steps `levelWork` says.
- Shift+click places and keeps the tool; Esc or right-click leaves.
- Reason texts: `src/client/placementText.ts` (`spotText`), naming the clan for
  enemy land through `clanName`. The tower's shown name is "Watchtower"
  (names.ts), so the territory reason reads "Outside your land: build a
  Watchtower here first".

## Land borders and trodden paths (`src/client/groundMarks.ts`)
Both are drawn by the terrain shader from one small data texture (one texel per
grid point, the fog's layout and `fogUV`), rather than a separate decal mesh:
it follows the ground exactly, is lit and fogged with it, and costs one lookup.
- R our land, G explored enemy land, B its colour index, A the paths.
- The land channels are rebuilt only when `landVersion` (or the viewer)
  changes, or (every 1.5 s check) the amount of enemy land we have explored.
- Ours: a soft line in our tribe colour along the edge and a faint tint; theirs:
  their colour, a line and diagonal hatching. Shown in Build mode, or always
  with the setting "Show land borders: In Build mode / Always". The minimap
  shows the edges as faint dots under the same rule.

## Trodden paths (`src/client/troddenPaths.ts`)
Per tribe the network starts at the prayer ring round its Spirit Circle; each
finished building's door, nearest first, is joined to the nearest network
point by the sim's A* (`runPathfinder`) on a pathfinder of our own, with the
match's `blocked` and `terrain` read only. Diagonal steps also wear a corner so
the band stays joined. Worked out again only when a finished building appears
or goes, or the ground under a path changes height or is built on (checked
twice a second). Enemy settlements only from what we know (`knowsLodge`).
The look is in the terrain shader: packed darker earth from the earth texture,
pebbles and grit in texel-sized blocks, trampled grass at the edges. Setting
"Paths: On / Off".

## Training text (Part 1)
No wood anywhere for training: the Build menu hints (time from `trainTicks`),
the train panel (button, tooltip, "training 1 · queued n/5"), the lodge
tooltip, the "can't train" note, and the log over a queuing Kin's head is gone
(the client no longer imports `waitingForWood`).

## Tests and checks
- `tests/client/placement14a.test.ts`: contract codes; every snapped spot is
  accepted by the adapter and by the sim; ghost cells; reason texts (clan
  named); outside-land and enemy-land reasons; trodden paths read only
  (checksum, heights, blocked and the match's pathfinder unchanged, and a twin
  match stays in step); paths rebuilt only on change; the border texture
  rebuilt only when `landVersion` changes.
- `scripts/place14a.cjs`: screenshots into
  `docs/screenshots/stage-14a/work-placement/`.

## Ghost black-screen fix

On some Dock spots and camera angles the whole 3D view went black while the
ghost showed. The ghost shader (src/client/model/lodgeView.ts, GHOST_FRAG)
took `pow(1.0 - f, 3.0)` with `f = abs(dot(n, v))`, which can come out a hair
over 1; pow() of a negative is NaN in GLSL, and the bloom pass spread the NaN
over the whole screen. `f` is now clamped to 1 (a one-line change in the
model folder, the only one there).
