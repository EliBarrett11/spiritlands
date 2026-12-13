# Stage 14a: the sim side (training, land, placement, Docks, AI, balance)

Prompt: docs/prompts/stage-14a-settlements-training-and-3d-vehicles.md, Parts 1-3, 5 and 6
(the sim, the AI and their tests). Interfaces: docs/notes/stage-14a-contract.md, whose
last section lists what was built differently. Before = main at b4a9822.

## Training (Part 1)
| Lodge | Unit | Wood before | Wood now | Time before | Time now |
|---|---|---|---|---|---|
| Spear Lodge | Shieldbearer | 3 | 0 | 15 s | 12 s |
| Shade Lodge | Shade | 3 | 0 | 15 s | 12 s |
| Ember Lodge | Emberthrower | 4 | 0 | 20 s | 16 s |
| Truth Lodge | Truthsinger | 4 | 0 | 20 s | 16 s |

(The "before" figures are the stage 13 table in `src/sim/buildings.ts`; the new times are
the prompt's starting values.) The front Kin goes
in as soon as the lodge is free; one at a time per lodge. `trainWood` stays as a field, 0.
The Kin in training still counts in the population (`expectedKin` unchanged). A lodge
wrecked mid-training lets the Kin out at its door, unharmed, as a Kin (new event
`trainCancelled`, which gives the Kin back to the tribe's `enlisted` count). The armies did
not double (see Balance), so the times were not lengthened past the prompt's starting values.

## Territory (Part 2): `src/sim/territory.ts`
| Source | Land round it (walking-graph cells) |
|---|---|
| Spirit Circle | 12 (`LAND_CIRCLE`) |
| finished Lookout Tower | 10 (`LAND_TOWER`), wherever it stands |
| other finished building standing in the tribe's land | 5 (`LAND_BUILDING`) |
| Campfire, any site, a wrecked building | none |

- Each tribe's land is a spread over the walking graph from its sources (the reach left at
  each point), so a building gives land only if its footprint touches land from the circle,
  a tower or another building that does (chains grow outward step by step; a building cut
  off when a tower falls stops giving land).
- Points in two tribes' land are `LAND_SHARED` (nobody's for placement).
- Cached per world, keyed on the exact list of sources (tribe, type, place, facing of every
  finished building and every undefeated circle), compared on every call: it rebuilds only
  when that list changes, and a rejoin replay rebuilds the same land (tested:
  `tests/sim/territory14a.test.ts`, a 2,500-tick AI match replayed fresh gives the same
  checksum and land map). Nothing in it is in the checksum itself; it is derived from the
  buildings, which are.
- Placement: every footprint point in the placing tribe's land (`SPOT_TERRITORY`), none on
  another tribe's (`SPOT_ENEMY_LAND`, all types, towers too). Towers and Campfires may go
  anywhere explored (`SPOT_UNEXPLORED` otherwise; with fog off everything is explored).

How much land the AIs hold (points of the walking graph, about 24,600 on the planet; seeds
1-5, 2 tribes, Normal; "outposts" = towers placed away from home):

| Seed | 10 min land (Bison/Heron) | 20 min | 30 min | outposts at 20 min |
|---|---|---|---|---|
| 1 | 1097 / 1477 | 1613 / 1193 | 1613 / 1003 | 1 / 2 |
| 2 | 1024 / 1009 | 1024 / 1493 | 813 / 1477 | 1 / 1 |
| 3 | 1153 / 1131 | 1422 / 1131 | 1445 / 1615 | 1 / 0 |
| 4 | 1031 / 1019 | 1449 / 1556 | 1449 / 1525 | 1 / 1 |
| 5 | 1291 / 1067 | 1775 / 1067 | 1775 / 901 | 2 / 1 |

## Placement (Part 3): `src/sim/placement.ts`
- `snapSpot`: the hovered spot when it is fine (and, for a building other than a Dock,
  already shares a lane or can't slide one point to share one); otherwise the best fine spot
  within `SNAP_STEPS = 2` steps of the hover, on its face or the neighbouring faces at a seam.
  Score for a building: crow-flies distance from the hover in quarter cells, +4 when the
  slide is longer than 2 steps (a facing carried across a seam), minus the walkway points it
  shares with neighbours (up to 8). For a Dock: every facing, 4 × the levelling jumps + 3 ×
  the steps (another facing than the one asked for counts one step).
- `defaultFacing`: a Dock, the fine facing with least levelling, else one whose pier is over
  water; another building, the door toward the Spirit Circle, then a quarter turn either
  way, then away, taking the first fine facing whose door does not open onto a wall.
- The walkway rule of stage 10 is unchanged.

Lodges (small huts) that fit within 12 cells of tribe 0's circle, placed one after another
in walking order from the circle, each where the ghost offers (`lodgesWithin12` in
`tests/sim/placement14a.test.ts`, which checks it never goes below "before"):

| Seed | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| before (hovered spot, no snapping) | 16 | 18 | 12 | 19 | 9 |
| after (snapping) | 16 | 18 | 12 | 21 | 9 |

(Before counted with the old rules and no land rule; after with the land rule, which here
changes nothing as the circle's 12 cells are all its own.) The first snap tried (nearest
spot by steps) gave 15 on seed 5; scoring by crow-flies distance and shared lanes fixed it.

### Cross-face footprints: kept the rule
A footprint is still anchored to one face and may not run off it. Letting it cross means
walking the footprint through the graph instead of the face grid, which changes the
footprint's shape at the 8 cube corners (3 faces meet; a 3 × 3 has no consistent square
there), the model placement on the client (anchored to a face's grid), the door and pier
rules and the levelling targets. Instead `snapSpot` looks at the points near the hover
through the walking graph and tries each of them on every face it lies on (a seam point is
on 2 faces, a corner on 3), carrying the facing over by direction, so near a seam the ghost
finds the nearest spot that fits on either side. The client's ghost needs no change for it.

## The Dock (Part 3)
- The front row may stand on posts on water at most `DOCK_SHALLOW = 1` height step under
  the sea; the pier point must be water (as before, deep enough for a canoe). The slope
  rule leaves the posts out; a too-steep shore gives `SPOT_CLIFF` ("The shore is too steep
  here"). Builders level only the land part (the target is the mean of the land points, at
  least 1) and never touch the posts; the wreck-on-moved-ground rule ignores them.
- Trees on a Dock's footprint are felled when it is placed (their logs go to the site). The
  shore is often wooded, and without this a third of coastal points failed.
- Snap rate: 50 coastal points (land next to open water, a body of at least 60 points)
  within 8 steps of each home, chosen by a fixed LCG, seeds 1-5 × 2 tribes = 500 points:

| | Dock found |
|---|---|
| before (hovered point, every facing tried by hand) | 0 / 500 (0%) |
| after, the shore rules (`snapSpot` with tribe -1) | 473 / 500 (94.6%) |
| after, the shore rules and the land rule | 392 / 500 (78%) |

Before, the whole 3 × 3 had to be dry and the pier water, so a point on the shore itself
never took a Dock (the anchor had to be 2 points inland). With the land rule, the misses
are points outside the tribe's land (a tower is needed first); the test checks the shore
rules (≥ 80%).

`DOCK_SHALLOW` at 1, 2 and 3 steps gives 473, 476 and 476 of 500 (the misses are cliffs
and small ponds), so it stays at the prompt's one step.

## The AI (`src/ai/rival.ts`)
- Training: no wood is budgeted for it any more; all wood goes to buildings, boats and
  balloons.
- Every spot it builds on passes the land rule (`buildSpot` gathers candidates round home
  and round its finished outposts).
- **Outposts:** a tower placed away from home (more than 14 cells out) to claim land.
  - No room left at home for the building it wants: it puts a tower on explored, unclaimed
    land 13-28 steps from home, where most trees grow (up to 4 outposts), and builds there
    once the tower is finished.
  - Its forest is low (fewer than 12 grown trees within 12 cells, after 4 huts): a tower by
    the best forest farther out (up to 2, none already near a forest).
  - A Dock with no shore in its land: a tower 3-6 steps from a claimable shore spot, then
    the Dock once it is finished.
  - A failed search waits 60 s before the next, and so does a new outpost after the last
  (one whose site the enemy tears down is not put straight back up: on island seed 3 one
  AI re-placed the same tower 45 times in 4 minutes before this).
- The Dock it claimed a shore for goes there as soon as the tower is finished, whatever
  the sea check (which flips as Land Bridges come and go) says by then; without this the
  island seed 3 winner never sailed (the `tests/full/islands.test.ts` canoe-wave check).
- Outposts are not manned as watchtowers and don't count toward its tower plans.
- Builders are only sent to sites on their own land mass (a Kin on an island can't reach a
  site and was being counted as wood on its way for ever, which stalled a whole match);
  `landPart` in `src/sim/solid.ts` labels the land masses.
- `tests/full/twin14a.test.ts`: in a 4-AI match no tribe ever sits with wood for a hut and
  neither a site nor a placement (longest stretch: 0 ticks for all four).

## Balance (Part 6)
Army = warriors (Shieldbearers, Emberthrowers, Truthsingers, Shades: `isWarrior`) per
tribe still in the match at 10, 20 and 30 minutes (`army` in the sweep rows).

### 2 tribes, seeds 1-20, Normal
| Seed | Before | After |
|---|---|---|
| 1 | Heron 31:21 | Bison 43:37 |
| 2 | Heron 25:32 | Heron 33:00 |
| 3 | Heron 46:21 | Heron 52:58 |
| 4 | Heron 25:18 | Bison 46:19 |
| 5 | Bison 37:08 | Bison 31:40 |
| 6 | Heron 33:44 | Bison 37:31 |
| 7 | Bison 45:58 | Bison 24:36 |
| 8 | Bison 27:32 | Bison 25:15 |
| 9 | Bison 25:16 | Heron 36:46 |
| 10 | Bison 45:46 | Heron 24:15 |
| 11 | Bison 39:33 | Bison 31:04 |
| 12 | Bison 28:50 | Heron 33:24 |
| 13 | Bison 45:33 | Heron 23:44 |
| 14 | Heron 35:20 | Bison 35:00 |
| 15 | Heron 37:53 | Heron 48:25 |
| 16 | Bison 37:43 | Bison 30:28 |
| 17 | Bison 44:27 | Heron 27:38 |
| 18 | Heron 28:59 | Bison 53:50 |
| 19 | Heron 29:45 | Heron 30:33 |
| 20 | Bison 57:58 | Heron 42:42 |
| **wins** | **Bison 11, Heron 9** | **Bison 10, Heron 10** |
| longest | 57:58 | 53:50 |
| mean length | 36:30 | 35:38 |

Army per tribe still in (40 tribe-samples at 10 and 20 min; at 30 min only the matches
still going):

| | 10 min | 20 min | 30 min |
|---|---|---|---|
| before, mean | 6.8 | 7.5 | 8.5 (n 26) |
| after, mean | 6.7 | 8.4 | 11.0 (n 30) |
| before, median | 7 | 8 | 8 |
| after, median | 7 | 7 | 10 |
| before, max | 9 | 21 | 22 |
| after, max | 9 | 19 | 33 |

Armies grow by about a third by 30 minutes (not double), so the training times stay at
12 / 12 / 16 / 16 s and the AI needed no balance change. Seeds 1-20 are all within 60
minutes and the wins are even.

Quick seeds for `npm test` re-picked to 34, 38 and 28 (43 and 44 now run 38 minutes; the
three quick files take about 37 s together). Of seeds 21-45 played to choose them, 23, 30
and 39 run past 60 minutes (outside the 1-20 sweep the prompt sets; noted for a later look
at stalemates).

### 4 AIs, seeds 1-12, Normal
Slot k plays colour k (Blue, Red, Yellow, Green), so the slot and colour counts are the same.

| Seed | Before | After |
|---|---|---|
| 1 | slot 3 61:02 | slot 0 61:50 |
| 2 | slot 1 73:22 | slot 1 54:01 |
| 3 | slot 1 71:23 | slot 3 70:47 |
| 4 | slot 0 79:32 | slot 0 41:39 |
| 5 | slot 3 66:40 | slot 0 65:05 |
| 6 | slot 0 48:53 | slot 2 42:27 |
| 7 | slot 2 49:22 | slot 2 46:31 |
| 8 | slot 0 52:51 | slot 2 61:51 |
| 9 | slot 3 53:58 | slot 1 68:48 |
| 10 | slot 0 40:23 | slot 0 46:40 |
| 11 | slot 1 35:50 | slot 1 49:57 |
| 12 | slot 2 71:55 | slot 2 44:05 |
| **wins, slots 0/1/2/3** | **4 / 3 / 2 / 3** | **4 / 3 / 4 / 1** |
| longest | 79:32 | 70:47 |
| mean length | 58:46 | 54:28 |

All within 90 minutes; no slot or colour wins more than 4.

| Army per tribe still in (48 samples each) | 10 min | 20 min | 30 min |
|---|---|---|---|
| before, mean / median / max | 7.1 / 8 / 9 | 6.7 / 8 / 17 | 6.8 / 6 / 21 |
| after, mean / median / max | 6.9 / 8 / 9 | 7.0 / 7 / 16 | 8.2 / 7 / 28 |

Re-recorded: `tests/sim/rivalry-recorded.json`, `tools/balance/latest.jsonl`,
`tests/sim/ffa-recorded.json`, `tools/balance/ffa-latest.jsonl` (the rows now carry `army`).

## Tests
- `tests/sim/territory14a.test.ts` (9): the land table, outside land refused, the far
  tower and the hut beside it, the far Campfire, unexplored towers and Campfires, the chain
  (4 cells past fine, 7 not, Campfires give none), enemy land refuses all 9 types (shared
  points nobody's), wrecking a tower, `spotProblems` agrees with `checkLodgeSpot` on 300
  spots, a rejoin replay rebuilds the same land.
- `tests/sim/placement14a.test.ts` (7): the Lodges table, every offered spot accepted by
  PlaceBuilding, sliding to share a lane, the Dock snap rate, posts on shallow water (and
  cliffs), a Dock on shallow water that is built, launches a canoe and replays the same with
  and without client queries, the AI's outpost when there is no room.
- `tests/sim/buildings.test.ts`, `trainline.test.ts`: training with 0 wood, a lodge wrecked
  mid-training.
- `tests/full/twin14a.test.ts`: two sims, one 4-AI match, 6,000 ticks, the checksum every
  tick and the land map at the end; no AI stuck with wood.
