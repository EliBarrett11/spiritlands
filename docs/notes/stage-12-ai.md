# Stage 12, AI and balance part (12B)

Notes for the stage 12 build log entry, from the rival AI and balance part.
Built on the sim part (`docs/notes/stage-12-sim.md`) to Parts 5-7 of
`docs/prompts/stage-12-full-spell-book-and-charging.md` as changed by
`docs/prompts/stage-12-amendment-spell-list.md`. Files: `src/ai/rival.ts`,
`src/sim/difficulty.ts`, the two great spells' costs in `src/sim/spells.ts`,
the balance tools in `tools/balance/`, and tests.

## Charging plans (the difficulty table)

Each difficulty has `spells` (the only spells it may charge or cast),
`charging` (how many it keeps charging at once), `plan` (stages of the
match, each with the spells to charge, best first) and, for Hard, `great`
and `greatFrom`.

| Level | May charge and cast | At once | Plan |
| --- | --- | --- | --- |
| Easy | Spirit Bolt, Call of Kin | 2 | those two, all match |
| Normal | spells 1-13 | 4 | 0:00 Bolt, Swarm, Sky Spear; 7:00 Ward, Sky Spear, Veil, Bolt, Swarm; 16:00 Trance Song, Whirlwind, Ward, Sky Spear, Sea's Hunger, Bolt; 26:00 Earthshake, Sea's Hunger, Mire, Trance Song, Whirlwind, Ward, Sky Spear, Bolt |
| Hard | spells 1-14, Night Raptor, Fire Mountain | 4 | Normal's, with Ember Rain in the 16:00 and 26:00 mixes; from 10:00 it saves for a great spell |

How the rival picks (`RivalAI.chargeList`, every look, 2 s):
1. Spells it needs now go first: Call of Kin while it knows of Wanderers,
   Land Bridge while a wave with the Spiritcaller is cut off by water (or
   out with the target across water), Level Ground when it has no room to
   build.
2. Hard, from 10:00, with no great spell stored: one great spell, and
   nothing else beside it but the needs above (all spare income goes to
   it). It keeps to the one it has started on; otherwise Night Raptor if it
   has seen 10 or more enemy warriors in the field in the last 3 minutes,
   else Fire Mountain.
3. Then the plan's spells for the current stage of the match, then the
   later stages', then the earlier ones', skipping full spells, up to
   `charging`. So Normal always has 3-4 charging while anything isn't full.

It sends `SetCharging` only for what changes. Stored charges are still cast
after a spell drops out of the mix.

## Spell rules

All under the fairness rules: never with any of its own buildings in the
area (own buildings counted 2 cells further out), never a damaging spell with
as many of its own units as enemies there (a spell on buildings: none of its
own units). Order with the wave: Mist Veil (setting out), then Fire Mountain,
Night Raptor, Spirit Ward, Sky Spear on Truthsingers and Emberthrowers,
Trance Song, Stinging Swarm, Earthshake, Ember Rain, Whirlwind, Sea's
Hunger, Sky Spear on a building, Spirit Bolt.

| Spell | When the rival casts it |
| --- | --- |
| Call of Kin | At home: on the known Wanderer (within 20 cells of home or the spell's range of her) with the most Wanderers within 3 cells, if 2 or more (`CALL_GROUP`); on a lone one only with all 3 charges stored |
| Mist Veil | On its wave in the first 20 s after it leaves the gathering point (`VEIL_SETOUT`), before it is within 9 cells of enemy warriors, on the member with the most unveiled members within 2 cells (3 or more). From home only if the wave is near her |
| Spirit Ward | On its wave once a member is within 9 cells of enemy warriors (`WARD_FIGHT`, was 6: "about to meet" rather than "fighting"), on the member covering the most unwarded (3 or more), while under half are warded |
| Trance Song | On the enemy follower in reach with the most takeable enemy followers within 2 cells (not Spiritcallers, warded or already entranced): 3 or more with the wave, 5 or more near home |
| Sea's Hunger | On an enemy building in reach with water within 5 cells, whose area holds 2 or more enemy buildings (counted out to 4 cells, as a footprint touching the area is wrecked), none of its own units or buildings |
| Ember Rain (Hard) | On an enemy building with 3 or more enemy buildings within 5 cells (radius 4 plus a stone's reach) |
| Night Raptor (Hard) | When it sees 10 or more enemy warriors in the field: on the one in reach with the most warriors within 4 cells. With the wave, or near home |
| Others | As stage 9: Fire Mountain on the enemy building nearest their circle; Sky Spear, Swarm, Whirlwind, Earthshake, Spirit Bolt in the fight; Sinking Mire before a wave coming home; Level Ground with no room; Land Bridge when cut off |

## Decisions

- **Ember Rain is Hard only.** The amendment gives Normal spells 1-13 and
  says Hard "does the same" plus a great spell; read literally no level would
  ever cast Ember Rain (14), though its rule is asked for. Hard gets it in its
  later mixes.
- **The plan falls through to other stages.** "Keeps 3-4 charging" is met by
  taking the next stages' (and then the earlier stages') spells when the
  current stage's are full, so the rival rarely banks in the reserve.
- **Hard saves with everything spare.** With the great spells' new costs
  (below), half the income would take about 25 minutes to pay for one; all of
  it takes about 12, so Hard's first great spell comes around 20-25 minutes.
- **Night Raptor or Fire Mountain:** the one it has started on; else the
  Raptor if it saw 10 enemy warriors in the field in the last 3 minutes (the
  same count the casting rule uses), else the Mountain.
- **Spirit Bolt and the rival's own buildings.** Since stage 12 the bolt
  damages and lights buildings, but the rival's bolt rule (stage 9) recorded
  `ownLodges: 0` without looking. It now skips targets within its reach plus
  2 cells of its own buildings.
- **The fairness check in the tests** (`tests/sim/aimatch.ts`
  `spellOrderErrors`) now treats Mist Veil like Ward (own side only), and
  Sea's Hunger and Ember Rain like the other spells on buildings.
- **Great spell costs raised** (`src/sim/spells.ts`, and the table test in
  `tests/sim/spells.test.ts`): Night Raptor 450 to **1100**, Fire Mountain
  500 to **1200**. Measured over seeds 1-20 on Normal (the sweep now records
  each tribe's mana earned, summed every second): a tribe putting
  everything into one spell from the start could cast Night Raptor at 2:32
  (earliest) / 2:50 (median), Fire Mountain at 2:47 / 3:12. The median
  tribe earns 1122 mana by 10:00 (lowest 949, highest 1880). With the new
  costs: Night Raptor 6:03 earliest, 9:48 median; Fire Mountain 6:34
  earliest, 11:00 median. Earthshake (280), Sea's Hunger (220) and Ember Rain
  (260) aren't great spells and keep their costs.
- **Normal: 2 tier-3 spells a wave** (was 1). With one, Trance Song (tier 3)
  took the slot and Whirlwind, Earthshake, Sinking Mire and Sea's Hunger sat
  charged: 5, 1, 7 and 8 casts over the 20 seeds. With two: 9, 7, 20 and 15; with
  the Whirlwind change below as well (the final table): 12, 6, 16 and 12.
- **Whirlwind also on crowds** of 6 or more enemy units (`WHIRL_UNITS`, fair
  as any damaging spell). On buildings only it was cast 9 times for 71
  charges gained; with crowds, 12.
- **Night Raptor counts the army seen, not the army in sight.** The rival
  never sees 10 enemy warriors at once in most matches (peak in sight on Hard
  seeds 1-4: 4 to 20, under 10 in half), so it counts enemy warriors it has
  seen out of their buildings in the last minute (`FIELD_MEMORY`,
  `fieldArmy`), and needs one in reach as the target. Even so, on Hard
  seeds 1-8 it saved for and cast Fire Mountain each time (8 casts) and never
  the Raptor: when it starts saving the enemy rarely has 10 out. Left as
  asked (the rule is the prompt's); see "For Elliott".
- **Canoes.** 12A found no seed whose winner lands a canoe wave. After this
  balance, seed 3 (the islands test's seed) is a Heron win at 46:36 in which
  Heron lands a canoe wave (both sides send one), so
  `tests/full/islands.test.ts` passes unchanged. I tried making waves turn
  back from crossings wider than one Land Bridge and go by canoe instead:
  island seeds then had more canoe waves but 3-4 of the 20 ran past 60
  minutes (landed waves were too small to finish a base), so it was dropped.
- **The recorded-table test** (`tests/full/rivalry-01.test.ts`) now asks for
  all 20 seeds to end within 60 minutes (it allowed 18), the stated target.
- **Quick seeds** for `npm test`: **34, 43, 44** (were 21, 23, 34; 21 now runs
  42 minutes and 23 past 60). They're the cheapest of seeds 21-45 to play
  (19, 26 and 32 minutes at 0.4-0.9 ms a tick, 46,700 ticks between them,
  but at about half the cost a tick of the old set); 34 is a Heron win, 43
  and 44 Bison wins with Land Bridges cast. Under load 7 on 4 cores the three
  files ran in 44 s together.
- **Entranced Kin in the match checks.** `aiMatch` checks each tribe's Kin
  count against its stats every 100 ticks. Seed 44 failed it while Kin
  were entranced: a Kin on loan to the other side by Trance Song was counted
  for that side. It now counts for its home tribe, as the sim already counts
  its death.

## Balance (Normal, seeds 1-20, AI against AI)

`npm run balance` (`tools/balance/latest.jsonl`, kept as
`tools/balance/after-stage12.jsonl`); `node tools/balance/report.mjs` prints
these tables from any sweep file. Before is the sim part's (12A) code.

| Seed | Before (12A) | After (12B) |
| --- | --- | --- |
| 1 | Heron 32:34 | Heron 31:21 |
| 2 | Heron 29:46 | Heron 25:32 |
| 3 | Heron 44:32 | Heron 46:36 (canoe wave landed) |
| 4 | Bison 40:44 | Heron 39:46 |
| 5 | Bison 43:00 | Bison 37:08 |
| 6 | Heron 47:57 | Heron 33:44 |
| 7 | none, past 60:00 | Bison 45:58 |
| 8 | Bison 33:56 | Bison 27:32 |
| 9 | Bison 25:39 | Bison 25:16 |
| 10 | Heron 27:56 | Bison 45:46 |
| 11 | Bison 39:50 | Bison 38:49 |
| 12 | Bison 32:33 | Bison 28:50 |
| 13 | Bison 32:04 | Bison 45:33 |
| 14 | Bison 35:48 | Heron 35:20 |
| 15 | Heron 31:32 | Heron 37:53 |
| 16 | Bison 31:59 | Bison 37:43 |
| 17 | Bison 47:05 | Bison 44:27 |
| 18 | Bison 40:02 | Heron 28:59 |
| 19 | Heron 32:21 | Heron 29:45 |
| 20 | Heron 53:44 | Bison 57:58 |
| **Wins** | **Bison 11, Heron 8, 1 unfinished** | **Bison 11, Heron 9** |
| **Ended within 60 min** | 19 | **20** (longest 57:58, average 37:12) |

Spells over seeds 1-20 (charges gained / cast), per side:

| # | Spell | Bison charged | Bison cast | Heron charged | Heron cast | Seeds cast in |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Spirit Bolt | 151 | 115 | 104 | 74 | 20 |
| 2 | Call of Kin | 64 | 20 | 86 | 38 | 15 |
| 3 | Stinging Swarm | 71 | 38 | 62 | 30 | 18 |
| 4 | Mist Veil | 73 | 26 | 70 | 32 | 19 |
| 5 | Spirit Ward | 64 | 35 | 55 | 29 | 18 |
| 6 | Land Bridge | 18 | 13 | 21 | 13 | 10 |
| 7 | Sky Spear | 89 | 59 | 73 | 53 | 20 |
| 8 | Trance Song | 49 | 27 | 47 | 27 | 19 |
| 9 | Whirlwind | 37 | 6 | 34 | 6 | 9 |
| 10 | Sinking Mire | 23 | 4 | 28 | 12 | 8 |
| 11 | Level Ground | 0 | 0 | 3 | 1 | 1 |
| 12 | Earthshake | 14 | 5 | 13 | 1 | 5 |
| 13 | Sea's Hunger | 28 | 7 | 29 | 5 | 9 |
| 14-16 | Ember Rain, Night Raptor, Fire Mountain | - | - | - | - | not on Normal |

Before (12A), for comparison: Mist Veil, Trance Song and Sea's Hunger were
never charged or cast; Level Ground 2 casts; Spirit Bolt 279 casts.

- **Nothing dominates.** Spirit Bolt is cast most (189) as the cheapest
  spell (25 a charge, 4 stored); by mana spent Sky Spear (112 casts at 120)
  and Trance Song (54 at 150) lead.
- **Least used:** Level Ground (1 cast) is only for a base with no room left,
  which rarely happens; it isn't charged otherwise, so it costs nothing. Its
  cost doesn't matter to that, so it was left. Earthshake (6) and Whirlwind
  (12) are charged far more often than cast (they wait for 3 enemy buildings
  together, or a crowd, in reach of the Spiritcaller); left there after the
  two changes above.

Hard, seeds 1-8 (a check, not a target): Bison 5, Heron 3, all within 60
minutes (longest 50:35). Fire Mountain cast 8 times (saved for from 10:00),
Ember Rain once, Night Raptor never.

## For Elliott

- Night Raptor: Hard never had 10 enemy warriors in the field when it chose
  what to save for in the 8 Hard matches. Lowering `RAPTOR_WARRIORS` (in
  `src/ai/rival.ts`) or alternating the two great spells would bring it in.
- Canoe waves on Normal are rare (seed 3 of the 20): Land Bridge charges mean
  the first wave across water usually bridges, and the land stays joined.

## Checks

- `npx tsc --noEmit` clean; `npm run build` builds.
- `npm run test:full`: 81 files, 897 tests passed (1 skipped), 10:46 wall,
  under load 7-12 on 4 cores; the 20 seeds, the target test (all 20 in
  time) and the islands tests all pass.
- `npm test`: 70 files, 870 passed (1 skipped). The machine was shared and
  heavily loaded (load 12-20 on 4 cores) during the last run: it took 4:20,
  and the two per-tick speed tests (`combat.test.ts` 300-unit match,
  `lodges.test.ts` 200 Kin) failed on time only; alone they pass (2.5 ms a
  tick against 6). The under-90-s target couldn't be checked on this machine
  today. The quick seeds cost less than the set they replace (by the
  sweep's figures, about 32 s of sim time for the three against about 90 s),
  and the three quick files ran in 44 s together under load 7.
- New tests: `tests/sim/rival12.test.ts` (12: the plans by difficulty, a real
  match per difficulty charging and casting only what it may, and each spell
  rule from a fixed setup, fairness included).
