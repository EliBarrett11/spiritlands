# Stage 11, sim part: every unit has its own space

Notes for the stage 11 build log entry (Part 2 and the sim half of Part 7 of
`prompts/stage-11-look-and-feel.md`). Sim only: `src/sim/`, one AI fix in
`src/ai/rival.ts`, tests, and the balance tools and recordings. Nothing in
`src/client/` changed.

## What was built

**`src/sim/spacing.ts` (new): `separateUnits(state)`, run once a tick in
`step()` straight after `updateKin` (so after every unit has walked, fought
and arrived) and before `updateLodges`.**

- **Bodies.** Each role has a body radius (`BODY_RADIUS_MILLI` in `units.ts`,
  in thousandths of a cell): Kin, Wanderers and the four warriors 350, the
  Spiritcaller 400. Units inside a lodge or tower, thrown, dying or dead have
  no body.
- **Spatial hash.** Every body is bucketed by its nearest graph node (a linked
  list per node in typed arrays, reused each tick; only the touched heads are
  reset). A unit checks its own node's bucket and its up-to-8 graph
  neighbours' buckets. The graph's neighbours already cross face edges and
  cube corners, so pairs either side of an edge are found too; their
  positions are compared by unfolding the other face flat
  (`unfoldPosition`, the position form of `spirit.ts`'s `unfoldNode`).
- **Every other tick per pair.** To keep the cost small, a pair is looked at
  on the ticks matching the parity of its first unit's id (each unit is in
  the hash every tick; half the pairs are looked at each tick).
- **Pushes.** Two bodies closer than their radii plus a 1/32-cell slack are
  pushed apart along the line between them, each by its share of the
  overlap (+1 so it always ends), in id order, in 16.16 integer steps.
  Shares follow mobility:
  - *anchor* (0): queuing in a training line, praying, dancing, levelling a
    plot, building, chopping, sinking in a mire. Never moved by others, but
    pushes them. Two overlapping anchors (two units given one spot) push
    apart like any pair.
  - *standing* (1): pushed at most 1/8 cell per look (`PUSH_STAND`).
  - *walking* (3): pushed at most 1/5 cell per look (`PUSH_MOVE`). Of two
    walkers, the one with less path left goes first and the other gives way
    (so a crowd can't lock).
  - Units manning a tower or inside a lodge have no body. A warrior idle on
    guard is a *standing* unit: a nudge of a fraction of a cell keeps it well
    inside the 1.5-cell leash that would walk it back to its post.
- **Steering (walkers).** A walker with a body ahead of it side-steps: to the
  side the other isn't on, or to its right when the other is dead ahead, so
  two walkers meeting head-on pass right shoulder to right shoulder and a
  walker goes round a standing unit. Being pushed back slows it, but never by
  more than half its pace in one push, so it always gets on.
- **Arriving at a taken spot.** A walker whose next path node has someone
  standing on it counts that node as passed. On its last leg, if its spot is
  taken or someone stands just ahead of it (within 60 degrees), it ends its
  walk there and that becomes its spot (`jobNode` for a move, `amove` for an
  attack-move, `post` for a guard walking back). This is what makes a crowd
  sent to one point end in a ring round it, and stops anyone circling a taken
  spot. It applies to moves, attack-moves, guard posts, gathering, going
  home, building, guarding the Spiritcaller, patrols and fleeing (their
  arrival checks allow a near miss). It does not apply to prayers, dancers,
  a Spiritcaller walking into casting range, one going into a tower, a wader
  heading for land or a unit still in the water: they walk on to their exact
  place and the unit there is pushed off it.
- **Ground rules.** A push never takes a unit onto a node it couldn't walk to
  from where it stands: a building's footprint (`blocked`), water from land,
  mire or lava (unless already on it), or a step steeper than `MAX_CLIMB`.
  Such a push goes only as far as the edge of the unit's own grid point's
  square. A unit stays on its own face, clamped to its edges (an edge position
  is the same point as the neighbour's edge, so walking on across works as
  before). `atNode` is cleared when a push takes a unit to another node.
- **Determinism.** No new persistent state: the pass works only from
  positions, paths and jobs, which `checksumState` already covers. Integer
  maths throughout; the only divisions done in doubles are by powers of two
  or with small operands where truncating the double quotient is provably
  exact (`fx` and `div` in `spacing.ts`, explained there). Pairs are visited
  in a fixed order.

**Constants** (`spacing.ts` unless noted): `BODY_RADIUS_MILLI` = 350 / 400
(Spiritcaller) in `units.ts`; `PUSH_STAND` 1/8 cell; `PUSH_MOVE` 1/5 cell;
`SPACE_SLACK` 1/32 cell; `MOBILITY_ANCHOR/STAND/MOVE` 0/1/3; `AHEAD_STOP`
cos 60 degrees; back-push limit half the unit's flat pace.

**AI fix (`src/ai/rival.ts`).** With spacing on, seed 3 ran past the hour:
Heron was beaten at 45 minutes but for one Spear Lodge out in the fog, and
Bison's wave camped at Heron's Spirit Circle (its goal when it knows of
nothing else) for 15 minutes. A wave now drops an enemy circle as a goal once
its units have had it in sight (`circlesSeen`), and searches the unexplored
land instead (the stage 10 search). Seed 3 now ends at 47:21.

## Tests

- **New `tests/sim/spacing.test.ts` (8 tests):** the radii asked for; two
  units ordered separately to one point end apart (distance >= the two radii);
  two units placed on one spot step apart; a crowd of 30 sent to one spot ends
  with no overlaps, both as one order (formation; settles in 318 ticks) and
  as thirty single orders to the same point (settles in 307 ticks); a walker
  goes round a standing unit instead of through it, and the standing unit
  isn't shoved off its spot; two sims with 30 units of two tribes crowding
  one spot give the same checksum every tick for 600 ticks. The 300-unit
  speed is held by the existing test in `combat.test.ts`, which prints it.
- **Old tests changed:**
  - Exact recorded fights (`units.test.ts` pairings, `combat.test.ts` 3 v 2):
    same winners, new ticks and health (units no longer fight from inside
    each other). The 3 v 2: `158:326=200,327=dead,328=164` (was `157:...`).
  - Spirit Bolt (`spirit.test.ts`): two thrown units land on the spot where a
    third stands, so they now step apart; the test checks each is within
    half a step of its landing point instead of exactly on it.
  - Land Bridge walker (`spirit.test.ts`) and Land Bridge friendly fire
    (`units.test.ts`): both depended on what an idle Kin did with the shared
    random stream after arriving, which spacing moves. The first now checks
    the Kin got there (not where it wandered after); the second compares the
    two tribes at 90 ticks instead of 120 (before one tribe's Kin goes home).
- **Rivalry recordings** re-recorded with `npm run balance`. The quick seeds
  in `npm test` are now **37, 41 and 43** (`tools/balance/balance.mjs`):
  33 no longer bridges water and 34 now takes 34 minutes; 37 and 41 are the
  cheapest of 21-45 now (22-23 minutes) and 43 still has both Spiritcallers
  bridging and is a Bison win. Quick seeds 21-45 played: 21 Bison 27:55, 22
  Heron 27:10, 23 Bison 40:37, 24 Bison 46:11, 25 Heron 43:33, 26 Heron
  44:28, 27 Heron 43:47, 28 Bison 32:19, 29 Heron 29:43, 30 Heron 32:29, 31
  Bison 27:39, 32 Bison 56:03, 33 Bison 24:08, 34 Bison 34:16, 35 Bison
  33:50, 36 Bison 25:03, 37 Heron 22:13, 38 Bison 27:06, 39 Heron 40:00, 40
  Heron 33:28, 41 Heron 22:58, 42 Heron 30:42, 43 Bison 29:51, 44 Bison 22:49,
  45 Heron 38:33.

## Speed

The machine was shared with other jobs (headless browsers, load average 4 to
12 on 4 cores) for most of this work, so figures are noisy; the cleanest are
interleaved runs, best of several.

- **The 300-unit match** (`combat.test.ts`, 2 x 150 Kin and 20 Spearbearers,
  fog on), separation off and on, runs interleaved: **2.18-2.31 ms a tick
  without, 2.40-2.48 with: about +0.2 ms** (best 2.18 vs 2.40). A lone run at
  lighter load gave 2.36 ms with it. Before any tuning (every pair every
  tick), it cost about +0.5 ms; looking at each pair every other tick halved
  that.
- Where the +0.2 ms goes (CPU profile): the pass itself about 0.15 ms a tick
  (in this test a crowd of 150 Kin per side round each home keeps about 370
  pairs overlapping at any time, most of them involving walkers); about
  0.035 ms more pathfinding (idle Kin that stop short at a crowd's edge
  finish their wander sooner and pick the next one sooner); about 0.05 ms
  more fog work (units nudged across grid points move their sight discs).
- **On the 2-core GitHub runner** that test measured 5.34 ms a tick before
  this; if the runner is about twice as slow as here, it should read about
  5.8 ms, under the 6 ms limit but with little room. Worth watching on the
  first push; if it fails, the next steps are to look at each pair every third
  tick, or to make walker-walker pairs softer.
- **`npm test`**: 41 files, 425 tests, all pass; 2:03 here at load average
  about 8 (`npm test` on the unchanged main, at a load of about 10, took 4:43
  and failed the same two timing tests, so the machine, not the change, is
  the slow part). User CPU time: 4:31 with this change vs 4:22 for main.
  On an idle machine this should be close to stage 10's 61-73 s; the new
  quick seeds play about 45,000 ticks against the old set's 41,000.
- **`npm run test:full`**: 51 files, 446 tests, all pass (the 20 sweep seeds
  give their recorded results on two sims in step), 7:09 at load average
  about 8. An earlier run at load 11-12 failed only the two timing tests, as
  the unchanged main did at that load.

## Balance (Normal, seeds 1-20, fog on)

Before is stage 10's recording (`tools/balance/after-stage10.jsonl`); after is
this stage's (`tools/balance/after-stage11.jsonl`, also `latest.jsonl`).

| Seed | Before | After |
| --- | --- | --- |
| 1 | Heron 25:59 | Heron 25:48 |
| 2 | Heron 27:36 | Heron 19:23 |
| 3 | Heron 49:45 | Bison 47:21 |
| 4 | Heron 25:54 | Heron 38:14 |
| 5 | Bison 23:47 | Bison 25:08 |
| 6 | Bison 21:32 | Heron 31:04 |
| 7 | Bison 45:01 | Heron 44:57 |
| 8 | Bison 27:25 | Bison 23:47 |
| 9 | Bison 28:13 | Heron 46:51 |
| 10 | Heron 43:12 | Bison 42:52 |
| 11 | Heron 43:49 | Bison 26:32 |
| 12 | Bison 47:25 | Bison 21:42 |
| 13 | Bison 29:48 | Bison 23:58 |
| 14 | Heron 29:23 | Bison 43:45 |
| 15 | Heron 36:12 | Heron 58:41 |
| 16 | Heron 35:50 | Heron 35:17 |
| 17 | Heron 28:15 | Heron 46:30 |
| 18 | Heron 47:37 | Heron 44:47 |
| 19 | Heron 26:07 | Heron 28:33 |
| 20 | Bison 56:20 | Bison 20:50 |
| **Wins** | **Bison 8, Heron 12** | **Bison 9, Heron 11** |

The target is met: each tribe wins 8-12 and all 20 end within 60 minutes. The
longest is now seed 15 at 58:41 (was seed 20 at 56:20); the average is 34:48
(was 34:57). The winner flips on 7 seeds, the same churn stage 10 saw, so the
9-11 split is within noise.

With spacing alone (before the AI fix) the sweep was Bison 9, Heron 10 and
seed 3 unfinished at 60:00 (Bison far ahead, see above). The AI fix changed
only seeds 3, 12 (26:26 to 21:42), 17 (35:00 to 46:30) and 18 (45:22 to
44:47); none flipped.

## Problems met

- **Units circled a taken spot for ever.** A walker can't reach a node a
  standing unit holds, and the first version left it orbiting. Fixed by the
  arrive-next-to-it rule; units that need their exact place (prayer ring,
  dance ring, casting range, towers) walk on to it and push the holder off.
- **A crowd gridlocked** when every walker gave way to every other. Fixed by
  letting the walker with less path left go first, and by capping how far a
  walker is pushed back.
- **Thirty units sent to one point (thirty single orders)** kept walking back
  to the point, which had become each warrior's guard post, more than 1.5
  cells away. An early arrival now makes where it stopped its post.
- **Waders stopped short in the water** next to a unit on the shore; nobody
  in the water, or wading to land, stops short now.
- **Two units pinned against a building** stayed overlapped when every push
  would cross into the footprint; such a push now goes as far as the edge of
  the unit's own grid point's square.
- **Cost.** The first working version added 0.5 ms a tick in the 300-unit
  match; see Speed for what brought it to about 0.2 ms.

## For Elliott's attention

- Units now end a group move in a ring round the clicked point rather than
  piling onto it; a single unit sent to an occupied spot stops next to it.
- The 300-unit timing test's margin on the 2-core runner is small (estimated
  5.8 of 6 ms); see Speed.
