# Stage 13: the sim side (up to four tribes)

The sim part of stage 13 (prompt Part 1, and the section hashes from Part 7),
built to the "Sim" section of docs/notes/stage-13-contract.md.

## API

- `src/sim/tribes.ts` (new; also exported from `src/sim/index.ts`):
  `COLOUR_BLUE = 0`, `COLOUR_RED = 1`, `COLOUR_YELLOW = 2`, `COLOUR_GREEN = 3`,
  `COLOUR_COUNT = 4`, `MAX_TRIBES = 4`, `AI_HUMAN = -1`,
  `interface TribeOption { colour: number; ai: number | null }`,
  `interface TribeSetup { colour: number; ai: number }`,
  `matchTribes(tribes: unknown, rival: boolean, difficulty: number): TribeSetup[]`.
- `MatchOptions.tribes?: TribeOption[]`. `rival` and `difficulty` stay.
- `Tribe.colour: number`, `Tribe.ai: number` (-1 human, else DIFF_*), both in the checksum.
- `src/sim/kin.ts`: `findHomes(graph, heights, n): number[]`,
  `findHomeSet(graph, heights, n): number[]`, `homeCandidates(graph, heights): { cands; scores }`,
  `HOME_SET_SCORE_PERCENT`, `HOME_SET_SPREAD_PERCENT`, `HOME_SET_SLACK_PERCENT`.
  `placeTribeAndTrees(w, player, kinCount, count: number | boolean = 1)` (true = 2, false = 1).
- `src/sim/trees.ts`: `evenForests(..., reach2, trim = false)`.
- `src/sim/commands.ts` (still no imports): `orderCommands<C extends { player: number }>(cmds: readonly C[], tick: number, n: number): C[]`,
  `validCommand(cmd: unknown): cmd is CommandPayload`, `CMD_MAX_UNITS = 512`, `CMD_MAX_POINTS = 8`, `CMD_MAX_ID = 32`.
- `src/sim/state.ts`: `CHECKSUM_SECTIONS` (= protocol's `SECTION_NAMES`),
  `checksumSections(state): number[]`, `combineSections(sections): number`,
  `checksumState(state)` (= `combineSections(checksumSections(state))`),
  `dumpState(state): Record<string, unknown>`.

## Tribes and options

`matchTribes` turns the options into the tribe list. With `tribes` (1 or more
entries): only the first 4; a colour that is missing, out of range or already
taken becomes the first free colour; `ai` null/undefined is a human, a known
difficulty is kept, anything else becomes Normal. An empty list falls back to
the shorthand. Shorthand: `rival: true` = red human + blue AI at `difficulty`
(default Normal); otherwise the red tribe alone. Each AI tribe's
`trainPercent` comes from its own difficulty (humans 100). `state.difficulty`
is `opts.difficulty` if valid, else the first AI tribe's, else Normal.

## Homes

- n = 1: `findHomeSpot`, as before. n = 2: `findHomePair`, and the same single
  `rngInt(rng, 2)` deal as before. n = 3 or 4: `findHomeSet`, then a
  Fisher-Yates shuffle with the match RNG.
- `findHomePair`'s candidate scan moved into `homeCandidates` (same order,
  same scores), so the pair is unchanged; `rivalry-recorded.json` and the
  three quick rivalry tests pass untouched.
- `findHomeSet`: (1) score floors of 75, 67, 50, 0 % of the best spot's score.
  The first floor whose spots can spread `n` homes at least 45 % (3) / 38 %
  (4) of the planet's widest squared chord sets the reach D (otherwise the
  floor that spread most). (2) The floor for distance is D less 10 %; a
  binary search finds the fewest best spots (by score) that hold a set that
  far apart, so its worst score is as good as it gets. (3) Among every spot
  scoring at least that, the most spread set. "Most spread" = greedy
  farthest-point from each of the 8 best spots, plus a bounded (200 000
  steps) depth-first search that only keeps sets better than the best so
  far. All integer, ties by score order then node.
- Distance: the straight chord, as `findHomePair` uses. Homes a third of the
  world apart are far apart by walking too where land joins; walking
  distance would treat a sea as a wall although bridges, canoes and balloons
  cross it, and would cost a search per spot.
- Results, seeds 1 to 20 (nearest pair, % of widest squared chord; a sphere's
  best is 75 for three, 67 for four):
  - n = 3: 59 50 56 57 68 63 53 54 46 55 59 64 57 67 51 59 50 51 58 53
  - n = 4: 44 42 48 50 39 51 41 54 48 44 50 30 51 41 52 51 43 44 39 49
  - Score spread within the set (max−min)/max, seeds 1 to 6: n = 3: 4 18 17 6 13 3 %;
    n = 4: 6 36 23 18 8 27 %. (Forests are evened afterwards anyway, so
    the remaining gap is mostly flat land.) Worst home ≥ half the planet's best spot in the test.
- Time: `findHomes` itself is about 60 to 70 ms for 3 or 4 (most of it the
  candidate scan `findHomePair` does too). `createMatch` for 2 tribes is
  unchanged (old vs new side by side: 213 to 259 ms vs 190 to 230 ms under
  load); 3 and 4 tribes take about the same as 2.

## Even starts

`evenForests` already worked per home (Voronoi side within reach). New for
3 or 4 (`trim`): if a side runs out of good ground before it catches up, the
other sides lose their trees farthest from home until every home has the
same count. Two tribes skip the trim so their matches are unchanged.
`placeWanderers` already dealt matched sets to any number of tribes; the
test checks every tribe's side gets the same number of groups with the same
sizes.

## Commands

- `step()` checks every command's tick, drops commands whose `player` is not
  0..n−1, and applies the rest in `orderCommands` order: stable sort by
  `(player − tick) mod n`, then the order given. For n = 2 that is exactly
  CommandQueue's order (tested on random lists); CommandQueue still sorts.
  Ignored commands don't count in `commandsApplied`.
- `validCommand`: plain object, known `type`, exactly that type's fields
  (optional ones may be missing), safe integers only, unit lists ≤ 512,
  patrol points ≤ 8 (each exactly `{face, i, j}`), string ids ≤ 32 chars;
  `tick`/`player` allowed if integers. `step()` does not call it (the order
  functions already check their own inputs).

## Ownership audit

Every order behind `applyCommand` was read: `orderMove`, `orderGather`,
`orderPray`, `orderGuardCaller`, `orderPatrol`, `orderExitTower`, `orderAttack`,
`orderAttackMove`, `orderGuard` all go through `ownUnits` (units of the
player's tribe only; it only brings the player's own units out of lodges and
towers). `orderStandGround` checks the owner itself. Building orders
(`orderPlace`, `orderTrain`, `orderQueueTrain`, `orderEnterTower`, `orderDance`,
`orderBuildVehicle`) check the building's tribe's player; vehicle orders go
through `ownVehicle`. `orderCast` and `orderSetCharging` use the player's own
tribe. Attacking one's own things is refused by `isEnemyOf` as before. No
change was needed. `tests/sim/ownership13.test.ts` has one test per command
type (25) where tribe 1 names tribe 0's units, buildings and vehicles and
tribe 0's entities and tribe record must match a world that never got the
command, after 1 and 21 ticks; each is also given by tribe 0 to show it does
change something (except noop, sculpting and EnterTower into a full tower).

Sculpting (`RaiseLand`, `LowerLand`, `FlattenLand`) names no one's things and
has no owner rule: any player can sculpt anywhere except Spirit Circle
ground, so lowering ground under an enemy hut wrecks it, as before. Flag for
the online design if that should change.

## Free for all

Searched the sim for two-tribe assumptions (`1 - tribe`, `tribes[1]`, parity
by `& 1`): the only ones were the rival's training discount in `createMatch`
(now per tribe) and `placeTribeAndTrees`. `isEnemyOf` is "any other tribe",
conversion and spell ordering already rotate through all n tribes, fog is per
tribe, and `updateOutcome` already ends the match when at most one tribe
stands (none: a draw). Tested with 4 tribes: the last standing wins; the last
two falling on one tick draw; each tribe sees only its own home at the start.

## Checksum sections and dumps

`checksumSections` hashes six parts separately (planet: heights hash and
spell ground; entities: every entity and the path queue; tribes: tribes
with colour and AI, result, difficulty, comingSoon; fog; missiles and spell
effects; rng: seed, tick, RNG state, commands applied). `checksumState` mixes
the six with FNV. Speed is the same as before (old vs new on one match:
58 to 62 µs vs 59 to 76 µs, noisy, machine loaded). Checksum values changed,
but nothing recorded depends on them.

`dumpState` returns plain JSON: checksum and named sections, seed, tick, rng,
commands applied, result, difficulty, comingSoon, the planet's heights hash
plus `[index, height]` for every point differing from a freshly generated
planet, spell ground, every entity with all its fields, tribes, effects,
missiles, the path queue and fog (sums, hash, sight sources, memories).

## Tick time with 4 tribes

`tribes13.test.ts` steps a 4-tribe match (seed 31, no AI) 2000 ticks with
scripted orders from every tribe every 25 ticks and prints the times:
average 0.64 to 0.73 ms a tick, worst 4 to 18 ms (the worst is the machine,
which had load 3 to 11 from parallel agents). The test fails above 5 ms average.

## Tests

- `tests/sim/tribes13.test.ts` (20 tests, about 10 s single-threaded): options,
  1/3/4 tribes in step on two sims for 300 ticks (the second sim gets each
  tick's commands reversed), homes, dealing, forests and Wanderers, turn
  order, checksums and dumps, 4-tribe fog and outcomes, tick time.
- `tests/sim/ownership13.test.ts` (27 tests, about 3 s).
- Whole suite: 77 files, 797 passed, 1 skipped; 147 s wall on a machine at
  load 11 (parallel agents), so not comparable with the 90 s target.
