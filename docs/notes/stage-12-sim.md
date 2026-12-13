# Stage 12, sim part: the full spell book and charging

Notes for the stage 12 build log entry, from the sim part (12A). Built to
`docs/prompts/stage-12-full-spell-book-and-charging.md` as changed by
`docs/prompts/stage-12-amendment-spell-list.md` (16 spells, no tiers).
Mostly `src/sim/`, plus `src/ai/rival.ts` and a minimal client (spell bar,
keys, placeholder effects) so the game still runs. The look of the new
effects, the spell panel and balance are for the other stage 12 parts.

## The spell book

Exactly 16 spells, in this order (`SPELL_*` ids in `src/sim/spells.ts`,
every number there too). War Fever, Mending Rain and Spirit Step are gone
(their ids, stats, effects and AI use). Cost is mana for one charge; Max is
the most charges stored. Ranges and radii in cells.

| # | Key | Spell | Kind | Cost | Max | Range | What it does |
|---|-----|-------|------|------|-----|-------|--------------|
| 1 | Q | Spirit Bolt | attack | 25 | 4 | 12 | Damage in radius 1, units thrown 2-4 cells (into water: they drown by the water rule; a drop of 12+ height: 30 fall damage); buildings take 40 and burn briefly (20 over 3 s) |
| 2 | W | Call of Kin | people | 30 | 3 | 20 | Converts every Wanderer within 3 cells to the caster's tribe |
| 3 | E | Stinging Swarm | attack | 60 | 3 | 12 | As before |
| 4 | R | Mist Veil | people | 70 | 3 | 10 | Own units within 2 cells (not the Spiritcaller) hidden 20 s by the Shade rules; attacking breaks it for that unit |
| 5 | T | Spirit Ward | people | 90 | 2 | 10 | Radius 3, 15 s: units take 10% damage and can't be thrown, converted or entranced |
| 6 | Y | Land Bridge | land | 80 | 3 | 15 | As before |
| 7 | U | Sky Spear | attack | 120 | 3 | 14 | As before |
| 8 | I | Trance Song | people | 150 | 2 | 12 | Enemy followers within 2 cells (not the Spiritcaller) fight for the caster 20 s, then go home (or die); Ward blocks it |
| 9 | O | Whirlwind | attack | 200 | 2 | 12 | As before (Warded units and raptors aren't thrown) |
| 10 | P | Sinking Mire | land | 180 | 2 | 12 | As before |
| 11 | Shift+Q | Level Ground | land | 70 | 3 | 12 | As before |
| 12 | Shift+W | Earthshake | land | 280 | 1 | 12 | As before, plus 3-5 seeded fire fissures (8 s) that burn units on them, set nearby buildings and trees alight, and flood ground left just above sea level |
| 13 | Shift+E | Sea's Hunger | land | 220 | 2 | 14 | Round area radius 3 sinks below sea level over 3 s; buildings in it wrecked, units in it drown |
| 14 | Shift+R | Ember Rain | attack | 260 | 1 | 12 | 12 seeded stones over 5 s in radius 4; 40 damage within 1 cell of each, buildings and trees set alight |
| 15 | Shift+T | Night Raptor | great | 450 | 1 | 14 | A flying unit of the caster's for 30 s, 400 hp: hunts the nearest visible enemy follower, one at a time, diving for 80 every 2 s |
| 16 | Shift+Y | Fire Mountain | great | 500 | 1 | 14 | As before |

`SPELL_BAR` is 1..16 and `SPELL_KEYS` lists the keys above, in the same
order. `SpellStats.tier` is still there as a label (1-4) and gates nothing.

## How charging works

- Each tribe has, per spell: `charging[sp]` (0/1), `progress[sp]` (mana in
  hundredths toward the next charge) and `charges[sp]` (stored, at most
  `SPELLS[sp].charges`). Also `reserve` (hundredths; it replaces `mana`) and
  `shareRem` (the hundredths that didn't divide last tick).
- Every tick the income (`manaIncome(...).perSecond`, unchanged, turned into
  whole hundredths with the old `manaAcc` carry) is split equally between
  the spells that are charging and not full (`drawingSpells`), by integer
  division; the remainder carries in `shareRem` to the next tick, so nothing
  is lost and every machine splits alike.
- When a spell's progress reaches its cost (`SPELL_COST[sp]`, hundredths) it
  gains a charge (`charged` event). A full spell stops drawing; anything it
  got past its last charge goes to the reserve.
- With nothing to charge, the income goes to the reserve, capped at 200 mana
  (`RESERVE_MAX` = 20000 hundredths). While anything charges, the reserve
  flows into the pot too, as much again as the income (`RESERVE_DRAIN` = 1),
  so it feeds the charging spells at double the rate until it is empty.
- A match starts with Spirit Bolt and Call of Kin charging (`START_CHARGING`),
  no charges and an empty reserve. A `chargeHint` event per tribe at tick 0
  makes the client show "Right-click a spell to charge it" once.
- Casting needs a charge to order (`orderCast` refuses without one) and spends
  it at release; if the charge is gone by then the cast fizzles.
- Tiers no longer gate anything: `spellUnlocked` is true for every spell,
  `TIER_FOLLOWERS`, `updateTiers`, tribe `tier` and the `tierUp` event are gone.

### Command

`{ type: 'SetCharging', spell: string /* SPELLS[sp].id */, on: boolean }`:
the player's tribe starts or stops charging that spell. Bad ids or a
non-boolean `on` are ignored. Through the command queue like every other
command (2 ticks ahead), so it replays the same.

### In the checksum

Tribe `reserve`, `manaAcc`, `shareRem`, `charging[]`, `progress[]`,
`charges[]`; Kin `veil`, `song`, `songTribe`. Effects (fissures, stones, the
Hunger's drowning list) live in `SpellEffect.data`/`order`, already
checksummed. The Night Raptor is an ordinary Kin entity (role 7), so it's
in the checksum, fog and targeting like any unit.

## For the client and AI parts

**Fields for the spell panel.** `SPELLS[sp]`: `id`, `name`, `kind`
(`KIND_ATTACK`/`KIND_PEOPLE`/`KIND_LAND`/`KIND_GREAT`), `tier` (label), `cost`
(mana a charge), `charges` (max), `range`, `radius`, `blurb`. Per tribe:
`charging[sp]`, `progress[sp]` (hundredths; fraction = progress /
`SPELL_COST[sp]`), `charges[sp]` (or `chargesOf(tribe, sp)`), `reserve`
(hundredths, out of `RESERVE_MAX`), `drawingSpells(tribe)` (the spells
getting mana right now), `manaIncome(w, tribe).perSecond` (hundredths a
second). `SPELL_BAR`, `SPELL_KEYS`. `fillCharges(tribe)` is for tests and
debug pages only.

**Events added** (`SimEvent` in `src/sim/kin.ts`):

| Event | Fields | When |
|-------|--------|------|
| `chargeHint` | tribe | tick 0, once per tribe |
| `charged` | tribe, spell, charges | a spell gained a charge |
| `callOfKin` | node, tribe, count | Call of Kin landed (count converted) |
| `veiled` / `veilEnd` | unit, node | a unit hidden by Mist Veil / its veil ended or broke |
| `entranced` | unit, node, tribe, from | a unit switched sides by Trance Song |
| `tranceEnd` | unit, node, tribe | it went back (tribe = home) |
| `hungerDone` | node, tribe | Sea's Hunger finished sinking |
| `emberStone` | node, tribe | an Ember Rain stone landed |
| `fissureFlood` | node, tribe, spread | water spilled into a fissure's neighbours |
| `spellBurn` | spell, tribe, lodge, node | a spell set a building alight |
| `raptorSpawn` / `raptorGone` | unit, node, tribe | the Night Raptor came / left |
| `raptorDive` | unit, target, node | it dived on a follower |
| `fell` | unit, node, damage | a thrown unit took fall damage |

Removed: `tierUp`. `spellRelease`, `spellKill`, `spellWreck` are as before
and now cover the new spells; end stats count `spellCasts`, `spellKills` and
`spellWrecks` per spell. The placeholder effects (`src/client/spellFx.ts`)
alias `emberStone`/`raptorDive` to the bolt hit and `fissureFlood`/
`hungerDone` to the splash; the rest have none yet.

**Unit state.** `Kin.veil` (ticks of Mist Veil left), `Kin.song` (ticks of
Trance Song left) and `Kin.songTribe` (its home tribe while entranced, else
-1). `ROLE_RAPTOR` (7) and `isRaptor(e)` in `entities.ts`; the raptor uses
`Kin.timer` for its time left and `Kin.target` for its prey.

**AI.** `src/ai/rival.ts` casts only with charges and runs a charging plan:
it charges the first `diff.charging` spells of its difficulty's list that
aren't full (Easy 2, Normal 4, Hard 5), sending `SetCharging` only when that
changes. It casts Call of Kin on Wanderers it sees within range.

## Decisions

- **Reserve replaces mana.** `tribe.mana` is renamed `reserve`; the HUD shows
  it out of 200. `MANA_CAP` is gone (`RESERVE_MAX`).
- **"Drains at double rate"** is read as: while charging, the reserve adds as
  much again as the income to the pot, so spells fill at twice the income
  until it is empty (`RESERVE_DRAIN` = 1 extra share).
- **Order of overflow.** When a spell fills, its leftover goes to the reserve,
  not to the other spells directly; the reserve then feeds them next tick.
- **Spirit Bolt** throws 2-4 cells now (was 2-3) so a throw into the sea is
  practical. Drowning is the existing water rule; fall damage is the existing
  30 (`FALL_DAMAGE`) for a drop of 12 or more height. Units that drown after a
  Bolt aren't credited as Bolt kills (the water rule kills them, not the spell).
- **Earthshake fissures** are lines of 6 nodes from the centre in seeded
  directions, dropped 8 lower; fire burns units on them (15 a second), lights
  buildings and trees within 1 cell at the start; when the shake ends, ground
  next to a fissure left above sea level by at most one height step floods.
- **Sea's Hunger** sends units into the water rule as the ground under them
  goes below sea level (not all at the end), so they can't simply walk out.
  Units it drowns count as its kills.
- **Trance Song.** An entranced unit that dies counts as a death for its home
  tribe. A Truthsinger can convert an entranced unit for good (it comes from
  the home tribe). Spiritcallers, Warded units and raptors can't be entranced.
- **Mist Veil** uses the Shade's hiding (seen only up close) and breaks for a
  unit when it attacks; it doesn't hide the Spiritcaller.
- **Night Raptor** is a Kin entity with role 7 so fog, targeting, checksum and
  outcome handle it; it's not a follower (not counted for population, losses,
  spacing, healing, mana or prayer), can't be thrown, entranced, knocked down
  or melee'd: only Emberthrowers, towers and spells hit it. It uses the Kin
  art as a placeholder until the art part gives it its own.
- **Keys.** Spells 11-16 are Shift+Q..Shift+Y, so the planet reset moved from
  Shift+R to F9. Ctrl+key toggles charging as a keyboard alternative to
  right-click (Ctrl+W may close the browser tab in some browsers; right-click
  is the main way).
- **Icons.** New spells without an icon fall back to the Spirit Bolt icon.
- **AI.** Call of Kin is on every difficulty's list (it's cheap and the rival
  needs Wanderers); Normal's list is Bolt, Call, Swarm, Bridge, Level, Sky,
  Ward, then the third tier spells; Hard adds Fire Mountain.
- **Rivalry recordings** (`tests/sim/rivalry-recorded.json`) were re-recorded
  with `npm run balance` only so the tests pass with the new rules. They must
  be recorded again after the balance step. The quick seeds `npm test` plays
  were re-picked as 21, 23 and 34 (seeds 24 and 31 now run 40 and 49
  minutes, which would slow `npm test`): 23 and 34 are the cheapest of seeds
  21-45 now (17-18 minutes, Heron wins), 21 the cheapest Bison win (28
  minutes). With the new rules the sweep (seeds 1-20) has seed 7 running
  past 60 minutes and Bison winning 11 of the other 19.
- **The combat performance test** ("2 x 150 Kin ... under 6 ms") failed once
  at 6.45 ms during a run with everything in parallel; on its own it runs at
  about 3 ms a tick, as before stage 12. Left as it is.

## Left for the balance step

- `npm run test:full`: one failure, `tests/full/islands.test.ts` "Normal, seed
  3: ... a wave landed by canoe". Seed 3 is now a Heron win at 44:32 over Land
  Bridges (Bison cast 8, Heron 3) with no canoe wave by the winner. In the
  new sweep no seed has its winner land a canoe wave (seed 7, which runs past
  60 minutes, is the only one with a wave), so there's no seed to move the
  test to. The rest of `test:full` passes (866 tests).
- The rivalry recordings and quick seeds (above).
- Timing: the machine was shared with other agents while this was built
  (load average 20-26 on 4 cores), so `npm test` took 5 m 20 s here and the
  per-tick performance tests (combat, lodges, pathfinding) and one 60 s
  plots test failed on time only; each passes when run alone. The quick
  rivalry seeds are now 37,000 ticks between them, down from 45,000, so
  `npm test` should be no slower than before stage 12 on a quiet machine.
