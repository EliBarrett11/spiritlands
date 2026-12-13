# Stage 14a: the interfaces between the parts

Prompt: docs/prompts/stage-14a-settlements-training-and-3d-vehicles.md. Four parts
are worked on side by side; this note fixes what each one gives the others, so they
can be built at the same time and merged in this order: sim, placement client,
vehicles.

## Sim (owner: sim agent; `src/sim/`, `src/ai/`, sim tests)

### Training (Part 1)
- `BUILDING_TYPES[*].trainWood` stays as a field, 0 for every type. `trainTicks`:
  spear (Shieldbearer) 12 s, shade 12 s, ember 16 s, truth 16 s (tuned later in Part 6).
- `trainline.ts`: no wood check or payment. Whatever helper the client used to ask
  "is this lodge waiting for wood" (`trainline.ts` around line 220) is removed or
  always false; the client must not show wood for training.

### Territory (Part 2): `src/sim/territory.ts`
```ts
export const LAND_CIRCLE = 12;   // cells round the Spirit Circle
export const LAND_TOWER = 10;    // round each finished Lookout Tower
export const LAND_BUILDING = 5;  // round each other finished building standing in your land (not Campfires)
export const LAND_NONE = -1;     // landOwner: nobody
export const LAND_SHARED = -2;   // landOwner: more than one tribe (nobody's for placement)

/** Per node: the tribe whose land it is, LAND_NONE or LAND_SHARED. Cached; rebuilt only when it changes. */
export function landOwner(w: World, node: number): number;
/** The whole cached array (Int8Array or Int16Array, length graph.n) for the client's border decal. Read only. */
export function landMap(w: World): ArrayLike<number>;
/** Bumps whenever the land is rebuilt, so the client knows when to rebuild its decal. */
export function landVersion(w: World): number;
```
- Derived from buildings (in the checksum through them); recomputed deterministically
  after a rejoin replay. Distances are walking-graph cells.

### Placement (Parts 2 and 3): `src/sim/lodges.ts`
- `checkLodgeSpot(w, face, i, j, facing, btype, tribe = -1)`: the new last argument is
  the placing tribe. `tribe < 0` skips the land rule (debug scenes, old callers).
  The sim's PlaceBuilding path and the AI always pass the tribe.
- New reason codes, after `SPOT_WALKWAY = 9`:
  - `SPOT_TERRITORY = 10`: outside your land ("Outside your land: build a Lookout Tower here first").
  - `SPOT_ENEMY_LAND = 11`: on another tribe's land. `enemyLandAt(w, face, i, j, facing, btype, tribe)`
    returns that tribe's id (or -1) so the client can name it ("That is the Owl Clan's land").
  - `SPOT_UNEXPLORED = 12`: a tower or Campfire on ground the tribe hasn't explored.
  - `SPOT_CLIFF = 13`: a Dock where the shore is too steep ("The shore is too steep here").
- `spotProblems(w, face, i, j, facing, btype, tribe): { node: number; reason: number }[]`:
  every footprint and walkway-ring node that breaks a rule, with its reason, for the
  ghost's red cells (same rules as `checkLodgeSpot`, which returns the first one).
- `levelWork(w, face, i, j, facing, btype): number[]` per footprint node: how many height
  steps the builders will move there (0 = none), for the ghost's levelling fill.

### Snapping (Part 3): `src/sim/placement.ts` (integer only, read only)
```ts
export interface Snap { face: number; i: number; j: number; facing: number; reason: number; moved: boolean }
/** The spot the ghost shows for a hover: the hovered one if valid, else the best valid one
 *  within 2 grid points (and every facing for a Dock), preferring shared lanes with neighbours
 *  and, for a Dock, least levelling with the pier toward open water. reason is SPOT_OK when found,
 *  else the hovered spot's own reason (moved false). */
export function snapSpot(w: World, tribe: number, btype: number, face: number, i: number, j: number, facing: number): Snap;
/** The default facing for a new ghost at this spot: door toward the Spirit Circle, or the nearest open side. */
export function defaultFacing(w: World, tribe: number, btype: number, face: number, i: number, j: number): number;
```
- Every spot `snapSpot` returns with `SPOT_OK` is accepted by the sim's PlaceBuilding.
- The AI may use it too.
- The client's ghost uses only these, so the ghost, the sim and `validCommand` agree.

### Dock (Part 3)
- The front row of a Dock's footprint may stand on shallow water (height >= -1 step) on
  posts; the pier point must be over water deep enough for a canoe. Builders level only
  the land part.
- Cross-face footprints: the sim agent decides (prompt Part 3). If not done, `snapSpot`
  still finds the nearest spot that fits, and the build log says so.

### Commands and protocol
- `PlaceBuilding` keeps its shape. The placing tribe is the command's player, as now.
- No other command changes are planned. If a shape changes, bump `PROTOCOL_VERSION`.

## Placement client (owner: placement agent; `src/client/` except the vehicle files)
- `buildTool.ts`: ghost via `snapSpot`, default facing via `defaultFacing`; V and
  Shift+wheel turn; hint "V / Shift+wheel: turn"; door arrow; faint marker at the real
  mouse spot; Shift+click keeps the tool; Esc or right-click leaves; footprint and walkway
  ring cells green or red from `spotProblems`, the reason text, the levelling fill from
  `levelWork`.
- Land borders from `landMap` and `landVersion`: in Build mode, or always (setting).
  Minimap borders, faint.
- Trodden paths: client only, read only, setting "Paths: on/off".
- Training UI: no wood anywhere (train panel, lodge panel, tooltips, the log over the head).
- Reason texts for the new codes.

## Vehicles client (owner: vehicles agent)
- `src/client/model/vehicles/` (canoe, balloon), shared with the Dock and the Balloon
  Lodge models. `?debug=model&building=canoe|balloon` (with Elliott's painting beside
  each, as a reference).
- **Elliott's change (after the prompt):** the models fully replace the pictures. There's
  no Models / Pictures setting and no `?vehicles=sprite`; the picture path for moving
  canoes and balloons is removed.
- Doesn't touch `src/sim/` or the build tool.

## As built (sim agent): what differs from the above, and what was added
- **No command changes, no `PROTOCOL_VERSION` bump.** `PlaceBuilding` is unchanged; the
  sim passes the command's player as the tribe to `checkLodgeSpot`.
- `checkLodgeSpot`, `spotProblems` and `enemyLandAt` take one more optional last argument,
  `ctx: SpotContext | null` (from `spotContext(w)`): the blocked points, doors and walls
  worked out once, for callers that test many spots in a row (the AI, `snapSpot`). Leave it
  out and the result is the same.
- Order of the rules (the first one broken is what `checkLodgeSpot` returns): edge, land
  (enemy land, then territory or unexplored), water, steep / cliff, shore, ground, blocked,
  door, walkway, no door, seals.
- `territory.ts` also exports `landMask(w)` (per node a bit per tribe whose land it is, so
  overlaps are visible) and `inLandOf(w, tribe, node)` / `enemyLandOf(w, tribe, node)`.
  `landMap` is an `Int8Array`. `LAND_TABLE` holds the three numbers for DESIGN.md.
- A tribe's land: its circle's land is dropped when the tribe is defeated; wrecked
  buildings and sites give none; Campfires give none.
- `lodges.ts`: `DOCK_SHALLOW = 1` (posts may stand at heights 0 and -1), `isPost(lodge, k)`
  and `dockFrontRow(btype, k)` say which footprint points are posts. Builders never level
  posts and the "ground moved under it" wreck rule ignores them.
- **Trees under a Dock are felled** when its site is placed (a tree on the shore was the
  main reason a coastal Dock failed); their logs go to the site. Other buildings still
  need clear ground.
- `snapSpot` also slides an already-valid spot by one point (same facing) when that makes
  its walkway the same lane as a neighbour's, and reports `moved: true`. A valid Dock spot
  never moves.
- **Cross-face footprints: not done.** A footprint is still anchored to one face. Instead
  `snapSpot` tries every alias of the points near the hover on the neighbouring faces (the
  facing carried over by direction), so a spot that fits on the other face of a seam is
  found. See docs/notes/stage-14a-sim.md.
- `placement.ts`'s `defaultFacing(w, tribe, btype, face, i, j)` is new; the old
  `lodges.ts` `defaultFacing(w, tribe, face, i, j)` (door toward the circle) is still there
  for the sim's own use. The client should use the one in `placement.ts`.
- New sim event `trainCancelled { lodge, unit, node }`: a lodge wrecked mid-training lets
  its trainee out at the door as a Kin.
- `trainline.ts` `waitingForWood` is kept (the client imports it) and always returns false.
