# Stage 13: the AI against several enemies

Prompt Part 2 (AI and balance), built to the "AI" line of
docs/notes/stage-13-contract.md. Code: src/ai/rival.ts. Tests:
tests/sim/target13.test.ts, tests/sim/ffa.ts + ffaseeds.ts,
tests/full/ffa-0[1-4].test.ts, tools/balance/ffa.run.ts.

## API

- `new RivalAI(tribeId, { difficulty })` plays any slot (unchanged signature).
- `targetTribe: number`: the tribe it goes for (-1: none found yet). Held
  while a wave is out (`phase !== PHASE_HOME`), so at `launchedAt` it names
  the tribe the wave is going for: "The Owl Clan is coming" when it is the
  player's tribe.
- Also public for tests and the debug HUD: `attackedAt[]`, `found[]`,
  `walk[]` (per tribe id), `updateTarget(m, tribe, home)`, `thinkPhase(n)`,
  `waypoint(m, from, to, steps)`, `seaFailAt`.
- New constants: `ATTACK_MEMORY` (3 min), `WATER_STEP` (2), `WALK_EVERY`
  (1 min), `FINISH_MAX` (2), `HOME_RECHECK` (3 min), `SEARCH_RINGS`,
  `LATE_JOIN_MIN` (6), `WAYPOINT_STEPS` (24), `WAYPOINT_SEARCHES` (4),
  `SEA_RAID_AFTER` (4 min), `SEA_RETRY` (6 min).

## The target tribe

Each look (`updateTarget`, before anything else):

1. **Attacks.** For each of its units with `hurtTick` after its last look
   and `hitBy` another tribe: that tribe attacked it at `hurtTick` (the unit
   keeps the tribe whose blow or spell last hurt it, so hits between looks
   are not missed; a unit killed since the last look still counts while it
   is in the list). For each enemy unit whose `target` is one of its units or
   buildings now: that tribe attacked it now (this is how attacks on
   buildings show).
2. **Found:** a tribe is found once a building of it is known (fog memory),
   one of its units (not a Wanderer) is in sight, its Spirit Circle's ground
   is explored, or it attacked. Found stays found.
3. **Walks** from home to every enemy home, once a minute: a search by cost
   buckets over the whole planet (about 25 000 points; cheap), a step onto
   land costing 1 and a step onto water `WATER_STEP` = 2. Why not land-only
   steps: on 30 of seeds 1-48 one home could not be walked to at all (an
   island or a far shore); counting it as the straight line times
   SEA_DETOUR (as seaRoute does) made it nobody's nearest, and those
   islands won most matches. Water at double cost says "a Land Bridge or a
   canoe gets there, more slowly", and the nearest-enemy walks became
   even: seeds 1-12, nearest walk per slot, before → after, e.g. seed 1:
   174/56/56/97 → 83/56/56/63, seed 3: 60/180/60/168 → 60/73/60/73. Not the
   straight chord: it would ignore a mountain range or a gulf the land
   walk goes round.
4. **Pick** (unless a wave is out and its tribe still stands): late in a
   match of three or four tribes, the found tribe with FINISH_MAX (2) or
   fewer known buildings (fewest, then nearest); else the tribe with the
   latest attack within ATTACK_MEMORY (ties: nearer walk, then lower id);
   else the nearest found (lower id on ties); else -1.

Determinism: it reads only the match and its own memory, which only
changes when it thinks; no randomness, no clocks, Map/Set only looked up
or iterated in sorted order. Two copies on one match give the same
commands (tested), and a match with every colour turned plays out exactly
the same (sections other than the tribe records hash the same every 200
ticks, same commands; tested).

## What uses the target

- Waves: `findGoal` looks among the target tribe's things (known building
  nearest home, else a unit in sight, else its circle) and only then any
  enemy's; the fight takes on any enemy warrior in reach but only the target
  tribe's buildings (others' if none of its are known).
- Shade raids and balloon raids: the target tribe's buildings (and its towers
  for the balloon's landing), others' if none are known.
- Fire Mountain: the target tribe's home.
- Spells: the sight lists put the target tribe's units and buildings first,
  so a spell that takes the first fair spot (Sky Spear) or the best by a
  strict count goes on the target's things when they are as good; Spirit
  Bolt with the wave centres only on the target tribe's units (at home on
  anyone's). Every other tribe's units count as enemies in the fairness
  checks (they always did: `e.tribe !== tribe`), and Wanderers never do.
- Land Bridge and canoes follow the wave's goal, so they follow the target.
- Scouting goes on until a building of every enemy tribe still standing is
  known (with two tribes: until one is, as before).
- `known()` leaves out the remembered buildings of a beaten tribe (all fell
  with it).

## Fixes the 4-AI matches needed (why matches never ended)

The first 4-AI runs ran past 90 minutes on most seeds. In order of finding:

1. **Canoe wave stuck "out".** A wave landed by canoe "fights on, no going
   back", and late-game joiners skip a sea wave: two survivors far off (or
   still aboard a canoe that could not land) held the wave for the rest of
   the match while 20 warriors idled at home. Now after `SEA_RAID_AFTER`
   (4 min) it puts off anyone still aboard and the survivors raid on their
   own (like Shades); the next wave can go.
2. **Walks too long to find.** The pathfinder gives up after 8000 nodes and
   walks a unit to the nearest point it reached, often a dead end 20 cells
   short; the unit stood idle with no target, and the wave stood with it
   for 30 minutes. Now a member idle on one spot for STUCK_THINKS looks is
   sent `WAYPOINT_STEPS` along a shortest walk to the goal (a search from the
   goal over land, round buildings, no climb past MAX_CLIMB, as units walk),
   and on to the next part each time it stops; at most 4 searches a look.
   If no walk exists from where it stands, the goal is given up
   (`unreachable`), as for a target it can't reach.
3. **Canoe waves that never boarded.** A wave whose members could not reach
   the canoes went back to "home" after EMBARK_WAIT and was sent again at
   once, 20 times in a match. Now after a canoe wave with no one aboard the
   next waves go on foot (Land Bridge) for `SEA_RETRY` (6 min).
4. **The last hut.** (Three or four tribes.) A beaten-down tribe's last hut
   or a far Dock, built after its ground was explored, is never on the
   unexplored land a searching wave walks to. Now a wave with nothing of the
   target tribe known looks round its home: the home, then rings of 4 points
   8 cells out, 6 at 16, 8 at 24 and 10 at 32, each again once out of sight
   for HOME_RECHECK (3 min), the longest unseen first; then the old search.
5. **Trickling joiners.** (Three or four tribes.) Late joiners walked one by
   one across the planet and were picked off by Kin clubs and towers; now
   they join in batches of `LATE_JOIN_MIN` (6).
6. **Finishing off.** (Three or four tribes.) Late, a tribe down to 2 known
   buildings or fewer is the target before an attacker or the nearest; two
   strong tribes used to trade waves for 40 minutes while a third lived on
   with one hut nobody went for.

Fixes 1-3 apply to two-tribe matches too (they are bugs there as well); 4-6
and the think phases only with three or four tribes, to keep two-tribe play
as tuned.

## Home placement (slot bias)

Before any tuning I checked placement: for n = 4, `findHomeSet` and then
a Fisher-Yates shuffle with the match RNG deal homes to slots. Over seeds
1-48, the most isolated home (the longest walk to its nearest enemy) went to
slots 0/1/2/3: 16/22/14/11 times (ties counted for each): chi-square 4.1, 3
degrees of freedom, p about 0.25, so no slot bias in the deal. What there
was: in the first sweeps the most isolated home (often an island) won 6 of
11 finished matches, and on seeds 1-12 slot 1 happened to get it 5 times,
so slot 1 won 6. That was the AI's walk treating a sea as nearly a wall
(above, point 3 of the target); with water at double cost the islands are
targeted like the rest. I did not change src/sim/kin.ts.

## Colours

The sim never reads a tribe's colour (only the checksum hashes it), and
neither does the AI. The sweep gives slot k colour k, and the test checks
slot and colour wins apart; `target13.test.ts` shows that turning every
colour changes nothing else. (With colours turned by the seed, the colour
count is only the slot count shifted by the seed number: the final slot
wins of 4/3/2/3 gave Blue 7.)

## 4-AI free-for-all sweep (seeds 1-12, Normal, slot k = colour k)

`npm run balance -- --ffa` writes tests/sim/ffa-recorded.json and
tools/balance/ffa-latest.jsonl; `npm run test:full` plays the 12 seeds again
(tests/full/ffa-01 to -04) and checks the target. Colours: 0 Blue, 1 Red,
2 Yellow, 3 Green. Times are game time.

| Seed | Winner slot | Colour | End | Tribes fell (slot: min) | Waves per slot |
| --- | --- | --- | --- | --- | --- |
| 1 | 3 | Green | 61:02 | 1: 27.6, 2: 42.8, 0: 61.0 | 7 1 1 7 |
| 2 | 1 | Red | 73:22 | 3: 40.3, 2: 63.8, 0: 73.4 | 10 10 10 2 |
| 3 | 1 | Red | 71:23 | 2: 44.2, 0: 47.4, 3: 71.4 | 1 8 4 1 |
| 4 | 0 | Blue | 79:32 | 3: 25.2, 2: 63.8, 1: 79.5 | 11 14 3 1 |
| 5 | 3 | Green | 66:40 | 2: 38.1, 0: 41.7, 1: 66.7 | 2 9 2 2 |
| 6 | 0 | Blue | 48:53 | 3: 29.8, 1: 45.4, 2: 48.9 | 6 5 1 1 |
| 7 | 2 | Yellow | 49:22 | 0: 28.9, 1: 31.6, 3: 49.4 | 1 1 5 6 |
| 8 | 0 | Blue | 52:51 | 2: 30.1, 3: 47.5, 1: 52.9 | 7 7 1 4 |
| 9 | 3 | Green | 53:58 | 0: 29.5, 1: 49.5, 2: 54.0 | 1 7 4 6 |
| 10 | 0 | Blue | 40:23 | 2: 22.2, 3: 24.0, 1: 40.4 | 6 5 1 1 |
| 11 | 1 | Red | 35:50 | 3: 24.4, 0: 31.0, 2: 35.8 | 2 4 4 1 |
| 12 | 2 | Yellow | 71:55 | 1: 23.4, 3: 43.9, 0: 71.9 | 3 1 7 5 |

Wins by slot (= colour): 0 Blue 4, 1 Red 3, 2 Yellow 2, 3 Green 3: none
above 5. All 12 end within 90 minutes; the longest is 79:32 (seed 4), mean
58:46. Before the fixes above: 1 to 3 of the 12 ran past 90 minutes,
depending on the step.

## Two-tribe sweep (seeds 1-20 and the quick seeds, Normal)

Re-run with `npm run balance`; the recorded results moved (fixes 1-3 above
change two-tribe play where it happens; I did not bisect which moved which
seed), so tests/sim/rivalry-recorded.json is re-recorded. Winners are all
the same; four end times moved (*):

| Seed | Before | After |
| --- | --- | --- |
| 1 | Heron 31:21 | Heron 31:21 |
| 2 | Heron 25:32 | Heron 25:32 |
| 3 | Heron 46:36 | Heron 46:21 * |
| 4 | Heron 39:46 | Heron 25:18 * |
| 5 | Bison 37:08 | Bison 37:08 |
| 6 | Heron 33:44 | Heron 33:44 |
| 7 | Bison 45:58 | Bison 45:58 |
| 8 | Bison 27:32 | Bison 27:32 |
| 9 | Bison 25:16 | Bison 25:16 |
| 10 | Bison 45:46 | Bison 45:46 |
| 11 | Bison 38:49 | Bison 39:33 * |
| 12 | Bison 28:50 | Bison 28:50 |
| 13 | Bison 45:33 | Bison 45:33 |
| 14 | Heron 35:20 | Heron 35:20 |
| 15 | Heron 37:53 | Heron 37:53 |
| 16 | Bison 37:43 | Bison 37:43 |
| 17 | Bison 44:27 | Bison 44:27 |
| 18 | Heron 28:59 | Heron 28:59 |
| 19 | Heron 29:45 | Heron 29:45 |
| 20 | Bison 57:58 | Bison 57:58 |
| quick 34 | Heron 19:11 | Heron 19:11 |
| quick 43 | Bison 25:39 | Bison 28:32 * |
| quick 44 | Bison 31:35 | Bison 31:35 |

Bison 11, Heron 9 (target 8-12 each), all within 60 minutes (longest
57:58). (The mm:ss here are from the recorded end ticks; `npm run balance`
prints them the same way.)

## Speed (4-AI Normal, game minutes 29-31)

Measured with a script over `ffaMatch` (tests/sim/ffa.ts), 1200 ticks
around 30:00, times per tick in ms, machine shared with other agents
(load 3.5-5 on 4 cores), so the worst ticks are noisy:

| Seed | Tribes standing / units at 30:00 | Think avg / worst | Step avg / worst | Both avg / worst |
| --- | --- | --- | --- | --- |
| 1 | 3 / 70 | 0.81 / 20.0 | 1.95 / 7.5 | 2.76 / 23.4 |
| 4 | 3 / 48 | 0.58 / 15.3 | 1.43 / 4.9 | 2.01 / 17.2 |
| 8 | 4 / 67 | 0.70 / 21.7 | 1.59 / 4.8 | 2.29 / 23.9 |

The same with every AI thinking on tick 0 of the 20 (the old way): worst
think 25.5 / 30.7 / 44.3 ms and worst tick 27.7 / 32.7 / 47.8 ms, so with
three or four tribes each AI now thinks on its own tick of the 20
(`thinkPhase`: tribe id × 20 / n; two tribes: 0 as before, so two-tribe
matches are unchanged by it). The average stays far under the 6 ms
budget (whole 4-AI matches: 0.9-2.7 ms a tick think and step together,
in ffa-latest.jsonl); the 4-AI test asserts under 6 ms on average. A tick
is 100 ms of game time, so a worst tick of about 20-25 ms (one AI's look,
when it searches for building spots and walks) does not drop frames.

## Tests

- `tests/sim/target13.test.ts` (6 tests, about 6 s): no target before
  anything is found; with all found, the nearest by walk (checked against a
  plain Dijkstra with water steps at 2) from each of the 4 slots on two
  seeds; attacked by a far tribe → that one, a later attack by another →
  that one, a unit going for a building counts, after 3 minutes back to the
  nearest, a beaten tribe never; held while a wave is out; two copies on one
  match give the same commands and the wave's goal is a building of the
  target; with two tribes the target is the other; colours turned play the
  same.
- `tests/full/ffa-01..04.test.ts` (test:full): the recorded table meets the
  target (no slot or colour over 5, all 12 within 90 minutes), and each seed
  replays to its recorded winner, colour and end tick, with every loser
  beaten and left with no standing building, and under 6 ms a tick on
  average. About 2-4 minutes a seed on this machine; the four files run side
  by side.
- `npm test`: 84 files, 880 passed; 137 s wall at load 3.5-5 (other agents),
  where the stage 13 sim note measured 147 s at load 11 before this work, so
  not comparable with the 90 s target. combat.test.ts's 300-unit speed check
  failed once under that load and passes alone.
- `npm run test:full` tests/full/: 17 files, 40 tests passed, 9 minutes.

## Left / notes

- The 4-AI matches are long (mean about an hour) because a weakened tribe
  is often left alone while the strong two trade waves; FINISH_MAX helps
  late. 3-tribe matches and mixed difficulties weren't swept (the net agent
  saw them stall before these fixes); the fixes are general, but no table.
- Slot wins of 4/3/2/3 on 12 seeds are in the target but small numbers: a
  change to the AI or sim will move the table and may need a re-record
  (`npm run balance -- --ffa`).
