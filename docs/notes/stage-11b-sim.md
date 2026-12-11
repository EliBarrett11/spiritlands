# Stage 11b, sim part: canoes, balloons, the water rule, Wanderers drinking

Notes for the stage 11b build log entry. Sim only: `src/sim/`, `src/ai/rival.ts`,
tests, and the balance tools and recordings. Nothing in `src/client/`, `art/`
or `public/` changed. The contract (entities, events, commands) was kept as it
was given: fields were only added, nothing renamed or removed.

## What was built

**`src/sim/vehicles.ts` (new).** The canoe and the balloon, their commands,
damage, sinking and falling, and the water rule. The header comment of the
file is the full description; in short:

- **Building.** `BuildVehicle` at a finished Dock (canoe) or Balloon Lodge
  (balloon) of the player's. It queues like training (`Lodge.queue`, the one
  being built included; `trainTimer` counts it down). The wood is taken when
  building starts (it waits for wood, then takes it from the nearest store, as
  training does). At most 4 canoes and 3 balloons a tribe, queued ones
  included; a 5th canoe is refused (`vehicleFailed`). A new canoe waits on the
  water at the Dock's pier; a new balloon rests on the ground beside its lodge.
  `COMING_SOON` is now empty: both buildings can be placed in every match.
- **Moving.** A canoe moves only over water (height at or below sea level),
  along an A* path on the water graph (`PATH_WATER`, sharing the land paths'
  queue and per-tick node budget). A land goal means the water nearest it
  (an unreachable goal: the closest water point the search found). A balloon
  flies a straight line over anything, folding across cube face edges, and
  climbs as it goes. Neither moves without a passenger aboard. Canoes keep
  apart on the water like units on land.
- **Commands** (all through the command queue): `Board` (units walk to the
  land point nearest the vehicle and climb in while seats remain: 6 in a
  canoe, 4 in a balloon; the rest stay ashore), `MoveVehicle` (needs a
  passenger), `Unload` (a subset with `units`, or everyone; a canoe goes to
  the nearest shore or toward the given point, a balloon flies there then
  lowers for 2 s; no free land under it: `nowhereToLand` and it stays up),
  `BuildVehicle`.
- **Aboard.** `KIN_ABOARD`, `Kin.vehicle` set, carried with the vehicle each
  tick. Not active (`isActive` false): can't act, fight, cast, convert,
  sabotage, be ordered or targeted, heal or see; still counts as alive. A
  Spiritcaller fading or a converted unit leaves the vehicle first.
- **Damage.** Canoes: hit like buildings (fireballs, spells, tower spears,
  spears, and melee from a land point beside the canoe; friendly fire counts).
  Balloons: only ranged attacks aimed at them (Emberthrower fireballs, tower
  spears, targeted spells) and area spells they are in; never melee, and
  never fireball splash. Units that can't hit a balloon don't target it.
  Whirlwind wrecks any vehicle it touches; Earthquake wrecks canoes.
- **Sinking / falling.** At 0 health a canoe sinks over 3 s and its
  passengers go into the water at once; a balloon falls over 2.5 s with its
  passengers, who land under it with 30 fall damage (or go into the water).
  Then the wreck is removed (`vehicleGone`). Deaths in the water are credited
  to the tribe that last hit the vehicle (`hitBy`).
- **The water rule.** The existing wading rule (any unit the ground sinks
  under wades to the nearest land, never drowns) is unchanged. For units put
  in the water from a vehicle: land within one step: it climbs out
  (`climbedOut`, then wades); deep water: `inWater`, and after 2 s it drowns
  (`drowned` and a `splash`), unless land comes within a step meanwhile (a
  Land Bridge), when it climbs out. `Kin.drown` counts the 2 s down.
- **Sight.** Canoe 8 (plus the height bonus like units, at sea level that is
  0), balloon 10, wrecks 0; units aboard see nothing of their own. Vehicles
  are in the fog (`visibleTo`) like units.
- **Stats.** `canoesBuilt`, `canoesLost`, `balloonsBuilt`, `balloonsLost`,
  `carried` (units put ashore from a vehicle), in `STAT_KEYS` and the
  checksum, counted from the events.

**Wanderers drinking (`spirit.ts`).** A Wanderer group whose home is within 6
cells of water: at a wander step, 1 in 5 (match RNG) goes to drink instead.
It walks to a free land node beside water nearest its home, says
`drinkStart` (`node`: where it stands, `water`: the water node it faces),
drinks for 4 s (`KIN_DRINKING`, `jobNode` = the water node), then walks
back. Conversion, throws, panics and wading cut it short; it goes back to its
group's home afterwards. A group far from water never drinks.

**Rival AI (`src/ai/rival.ts`).** `Difficulty.boats`: Easy 0, Normal 1, Hard 2.

- Easy: never builds a Dock or Balloon Lodge.
- Normal: once a minute it checks whether its current target (or the
  unexplored area it is searching) can be walked to: a BFS over land, and
  "too far" if the walk is more than 3 times the straight line. If not, and
  once a wave has gone the old way (on foot, the Spiritcaller bridging; the
  Land Bridge often joins the land for good), it builds a Dock on the shore
  within 40 steps of home whose water reaches within 8 cells of the target
  (shore points nearest the target first, 4 facings each). Then canoes, as
  many as the next wave needs (a rower each besides up to 5 fighters,
  `canoesFor`). A wave due for a target across water goes by canoe when
  enough canoes wait at the Dock: the wave boards in even loads (up to 6),
  then each canoe sails for the target, puts its fighters ashore near it and
  keeps its rower (the lowest id) aboard to sail home to the Dock. When all
  are ashore (or after 150 s) they attack-move on the target; there is no
  retreat for a wave that came by water. With no Dock, or too few canoes, the
  wave goes the old way.
- Hard: as Normal, and after the third wave a Balloon Lodge and 2 balloons.
  A balloon at home takes 2-4 raiders (Shades first, then Emberthrowers, then
  Spearbearers) and drops them at the door of the known enemy building
  farthest from the enemy's known towers; if there's nowhere to land it tries
  other spots near it, and after 6 tries flies home. Once down they attack the
  building and join the raiders.
- New wave phases for the debug HUD: `PHASE_EMBARK` (4, "embarking") and
  `PHASE_SAIL` (5, "sailing"). Counters `canoeWaves` and `balloonRaids` (in
  the balance rows).

**Fixes found on the way.**

- `kin.ts` walking: a walker cutting a building's corner (its nearest node
  blocked) keeps its last node instead of taking the blocked one. Together
  with spacing pushes and eviction this could livelock a carrier (it showed up
  as the combat test's fixed seed no longer building its 4 lodges).
- `campfire.ts` `stopDancers`: a Campfire burning down stood up every dancer,
  including one that was dying, who then died a second time (counted twice in
  `kinLost`; found by the quick seed 34's identity check). Dying, dead or
  thrown dancers now just lose the job.

## Constants (`src/sim/units.ts` unless noted)

| | Canoe | Balloon |
|---|---|---|
| Built at | Dock | Balloon Lodge |
| Cost, time | 4 wood, 20 s (`CANOE_WOOD`, `CANOE_BUILD_TICKS`) | 6 wood, 25 s |
| Most a tribe | 4 (`CANOE_MAX`) | 3 (`BALLOON_MAX`) |
| Health | 250 (`CANOE_HP`) | 150 (`BALLOON_HP`) |
| Seats | 6 (`CANOE_SEATS`, entities.ts) | 4 (`BALLOON_SEATS`) |
| Speed (per cent of a Kin's pace) | 130 (`CANOE_SPEED`) | 150 (`BALLOON_SPEED`) |
| Sight | 8 | 10 |
| At 0 health | sinks 3 s (`CANOE_SINK_TICKS` 30) | falls 2.5 s (`BALLOON_FALL_TICKS` 25), 30 fall damage (`FALL_DAMAGE`) |

Others: `BALLOON_LOWER_TICKS` 20 (2 s), `BALLOON_ALT_FULL` 100,
`BALLOON_CLIMB` 5 a tick, `DROWN_TICKS` 20 (2 s), `BOARD_REACH_TENTHS` 25
(2.5 cells: how close a boarder must get), `CANOE_RADIUS_MILLI` 600,
`DRINK_RANGE` 6 cells, `DRINK_CHANCE` 5 (1 in 5), `DRINK_TICKS` 40 (4 s).
AI (`rival.ts`): `SEA_DETOUR` 3, `DOCK_SEARCH` 40, `DOCK_TRIES` 80,
`SEA_REACH` 8, `DOCK_RETRY` 2 min, `DOCK_NEAR` 12, `EMBARK_WAIT` 60 s,
`SAIL_WAIT` 150 s, `BALLOON_AFTER_WAVES` 3, `BALLOONS_WANTED` 2, `RAID_MIN` 2,
`RAID_MAX` 4, `RAID_BOARD_WAIT` 30 s, `RAID_FLY_WAIT` 120 s, `BALLOON_NEAR` 8.

## Island seeds

Seeds whose two homes start on different landmasses (no land path): 1, 2, 3,
4, 5, 7, 14, 15, 20, 21, 22, 24, 29, 37, 39, 40, 43, 44, 45, 49, 50, among
others. On Normal most still end with the Spiritcaller's Land Bridge joining
the land during the first wave. `tests/full/islands.test.ts`
(`npm run test:full`):

- Normal seed 3: Bison builds a Dock, 6 canoes over the match, and lands a
  wave of 6 by canoe; Bison wins at 53:08 (as recorded), the same on two sims.
- Normal seed 1: Heron wins at 30:58 (as recorded).
- Hard seed 4: Bison builds a Balloon Lodge after its third wave and makes 5
  balloon raids (7 balloons built, 5 lost, 13 units put down), at least two
  of the landings nearer the enemy's home than its own.
- All three start with the homes on different landmasses (checked).

Other Hard runs (seeds 1-6, for reference): balloon raids on seeds 2 (1), 4
(5 and 1) and 6 (1); Hard games ended in 20-56 minutes.

## Balance

`npm run balance`, Normal, seeds 1-20. Before is
`tools/balance/after-stage11.jsonl` (Bison 9 / Heron 11, all ended); after is
`tools/balance/after-stage11b.jsonl`: **Bison 11 / Heron 9, all 20 ended
within 60 minutes** (longest 53:08, seed 3).

| Seed | Before (stage 11) | After (stage 11b) | Canoe waves / canoes built (Bison, Heron) |
|---|---|---|---|
| 1 | Heron 25:48 | Heron 30:58 | 0, 0 / 0, 2 |
| 2 | Heron 19:23 | Heron 35:05 | |
| 3 | Bison 47:21 | Bison 53:08 | 1, 0 / 6, 0 (6 carried) |
| 4 | Heron 38:14 | Heron 29:05 | |
| 5 | Bison 25:08 | Bison 39:40 | |
| 6 | Heron 31:04 | Heron 41:44 | 0, 0 / 2, 0 |
| 7 | Heron 44:57 | Bison 46:42 | 0, 0 / 3, 0 |
| 8 | Bison 23:47 | Bison 24:10 | |
| 9 | Heron 46:51 | Bison 25:41 | |
| 10 | Bison 42:52 | Heron 44:35 | |
| 11 | Bison 26:32 | Heron 39:01 | |
| 12 | Bison 21:42 | Bison 25:22 | |
| 13 | Bison 23:58 | Bison 43:35 | |
| 14 | Bison 43:45 | Bison 38:51 | |
| 15 | Heron 58:41 | Heron 28:14 | |
| 16 | Heron 35:17 | Bison 28:23 | |
| 17 | Heron 46:30 | Bison 42:07 | |
| 18 | Heron 44:47 | Bison 35:04 | |
| 19 | Heron 28:33 | Heron 21:44 | |
| 20 | Bison 20:50 | Heron 25:10 | |

Why so many results moved: the Wanderers' drinking draws on the single match
RNG at their wander steps from the first seconds of every match, so every
later draw (combat rolls, AI-free sim choices) shifts and each match plays
out differently. Turning the drinking off brings the stage 11 results back
(checked on the quick seeds). The boats themselves matter on few seeds.

How the AI's boat timing was chosen: building the Dock before the first wave
(2 or 8 minutes ahead of it) cost the economy early and tilted the table to
Bison 14 / Heron 5-6 with one match not ending; building it only once a wave
has gone the old way, and only while the target is still across water, keeps
it to the maps that need it (4 of the 20 seeds build canoes at all) and gave
11 / 9.

**Quick seeds** (`npm test`, played on two sims in step): were 37, 41, 43;
they moved with the drinking (now 36-50 minute matches), so they were
re-picked from seeds 21-45: **24** (Heron 31:05, homes on different
landmasses, the Heron Spiritcaller bridges), **31** (Bison 27:49) and **34**
(Heron 16:34), among the cheapest to play. Recorded in
`tests/sim/rivalry-recorded.json`; the reason is in `balance.mjs`'s comment.

## Tests

- `npm test`: 468 tests in 47 files, all passing (stage 11: 454 in 45). New:
  `tests/sim/vehicles.test.ts` (10: canoe build and limit, seats and water
  only, unloading a subset at the nearest shore, sinking (drowning and
  climbing out), melee from the shore, balloon build, flight over a mountain
  and a lake / nowhereToLand / unloading, who can hit a balloon, falling,
  two-sim determinism with vehicles in the checksum and fog) and
  `tests/sim/drinking.test.ts` (3: a group by a lake drinks within a minute
  and one far from water never does, two-sim determinism, winning over a
  drinking Wanderer). `campfire.test.ts`: Docks and Balloon Lodges are
  placeable in every match now.
- `npm run test:full`: adds `tests/full/islands.test.ts` (4 tests, about 2
  minutes alone). The whole full suite: 493 tests in 58 files, all passing,
  431 s on the loaded machine.
- Time: the machine was shared with other agents throughout (load average
  4-8 on 4 cores), so wall times are noisy. Interleaved runs of the whole
  `npm test`: stage 11 86, 109, 128 s; stage 11b 113, 126, 130, 134 s. Most of
  the difference is the quick seeds (the new set is about 3 s more to play on
  one sim, outside vitest: 24 7.2 s, 31 6.1 s, 34 4.9 s, against 37 5.2 s,
  41 4.4 s, 43 6.2 s at stage 11) and the 13 new tests (about 13 s of CPU).
  Stage 11's best here was 86 s and 11b's 113 s: under 90 s for 11b could not
  be confirmed on this machine (stage 11 itself ranged 86-128 s under the same
  load).
- The 300-unit test ("2 x 150 Kin and 20 Spearbearers ..., fog of war on"),
  interleaved, three rounds: stage 11 2.49 / 2.62 / 2.41 ms a tick, stage 11b
  2.73 / 2.97 / 2.78 (best 2.41 against 2.73, about +13%; limit 6). AI-vs-AI
  per tick, one sim, 12000 ticks: comparable (seed 24: 0.34 / 0.35 ms sim
  stage 11 against 0.32 / 0.32 stage 11b; seed 43: 0.31 / 0.42 against
  0.35 / 0.40).

## For the client

- **New fields.** `Kin.drown` (ticks left before a unit in deep water drowns,
  20 down to 1; 0 otherwise). `Vehicle.goal`, `pathPending`, `atNode`, `drop`,
  `alt`, `hitBy` (see `entities.ts`). `vehiclesOf(entities)` lists the
  vehicles (cached like `kinOf`). New constants: `JOB_BOARD` 15 (walking to
  board; `site` = the vehicle id), `JOB_DRINK` 16, `PATH_WATER` 2,
  `Difficulty.boats`, `PHASE_EMBARK` / `PHASE_SAIL` and the extended
  `PHASE_NAMES`, the five new stats keys, and the constants above.
- **Balloon height.** Read `Vehicle.alt` (0-100; 100 = flying, about 6 Kin
  heights). Flying off it climbs 5 a tick (2 s from the ground to full).
  Lowering (`state` `VEH_UNLOADING`, `timer` 20 down to 0):
  `alt = timer * 100 / 20`, so it reaches the ground as the passengers climb
  out. Falling (`state` `VEH_WRECKED`, `timer` 25 down to 0, balloon): `alt`
  goes down in even steps from where it was to 0 at the end, when the
  passengers land (`landed` events, each with 30 fall damage, or `inWater`).
  A sinking canoe (`VEH_WRECKED`, `timer` 30 down to 0) has `alt` 0 the whole
  time: draw it sinking from `timer / 30`. `vehicleGone` follows the end of
  either.
- **Event timings.** `vehicleQueued` on the command, `vehicleStart` when the
  wood is taken (both with `vehicle` -1: it doesn't exist yet), `vehicleBuilt` 200 (canoe) or 250 (balloon) ticks later at
  `node`. `boarded` as each unit climbs in (it disappears into the vehicle:
  draw it in a seat; seat order is `passengers` order). `unloaded` per unit as
  it steps off, at its new node. `nowhereToLand` when a balloon finds no free
  land under it (it stays up, `VEH_IDLE`). `vehicleHit` per hit (`by` = the
  tribe), `vehicleWrecked` at 0 health, `vehicleGone` when the wreck is
  removed. `inWater` when a unit is put in deep water, then `drowned` and
  `splash` 20 ticks later, or `climbedOut` (it then wades as usual).
  `drinkStart` when a Wanderer starts its 4 s drink (`KIN_DRINKING`; it faces
  `water`).
- `vehicleCount` / `vehicleMax` (`vehicles.ts`) give the numbers for a "3/4"
  style counter on the Dock and Balloon Lodge panels; `seatsOf` the seats.
