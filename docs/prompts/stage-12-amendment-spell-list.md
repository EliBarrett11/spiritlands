# Spiritlands: amendment to prompt 12 (Elliott's spell list, no tier locks)

Read this before starting prompt 12 (docs/prompts/stage-12-full-spell-book-and-charging.md). Where they differ, this wins. The same unattended rules as the overnight run apply: no questions, decisions logged, commit per step, push only when green.

## What changes
1. **16 spells, not 19.** Elliott's list sets the book. Each spell keeps its Spiritlands name. Cut **War Fever**, **Mending Rain** and **Spirit Step**: don't build them.
2. **No locking by follower count.** Remove the tiers. Every spell can be charged from the first second of a match. Stronger spells are held back by their charge cost and how long they take to charge, not by a gate.
   - `spellUnlocked` stays as the one place that decides, returning true for every spell, so totems can lock spells later.
   - Remove `TIER_FOLLOWERS`, the tier-up events and alerts, and the panel's locked and tier display. Group the panel by kind instead: attack, people, land, great spells.
   - Keep tier only as a label in the table, for the AI and balance.
3. **Charging is exactly as prompt 12 Part 1.** You switch a spell to charging, the tribe's mana income is shared between the charging spells, each one fills its own charges up to its maximum, and casting spends a charge. Mana income still comes from followers and praying, as now.
   - At match start nothing is charging except Spirit Bolt and Call of Kin.
   - The "awakened" alert is no longer needed. Replace it with a one-time hint: "Right-click a spell to charge it."

## The book

| # | Spiritlands name | Kind | Charge cost | Max charges | Range | What it does (behaviour to match) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Spirit Bolt | attack | 25 | 4 | 12 | Fireball projectile. As stage 9, and make sure: units are thrown hard enough to land in water and drown, or off heights and take fall damage. It damages buildings (40, and sets them burning briefly). |
| 2 | Call of Kin | people | 30 | 3 | 20 | A long-range ring (3 cells) at the target. Every Wanderer inside joins the tribe at once and walks home. |
| 3 | Stinging Swarm | attack | 60 | 3 | 12 | As stage 9: enemy followers inside can't work or fight, flee, and take damage. |
| 4 | Mist Veil | people | 70 | 3 | 10 | Own units within 2 cells, never the Spiritcaller, are hidden for 20 s, as Shades are, until they attack. For sneaking in. |
| 5 | Spirit Ward | people | 90 | 2 | 10 | Own units within 3 cells (the caster too) are shielded for 15 s. They take only 10% damage from attacks and spells and can't be thrown, converted or entranced. Stronger than stage 9's half damage. |
| 6 | Land Bridge | land | 80 | 3 | 15 | As stage 9: a crossing over water or gaps. |
| 7 | Sky Spear | attack | 120 | 3 | 14 | As stage 9: a heavy bolt of lightning. |
| 8 | Trance Song | people | 150 | 2 | 12 | Enemy followers within 2 cells (never a Spiritcaller) fight for your tribe for 20 s, then return. Spirit Ward blocks it. |
| 9 | Whirlwind | attack | 200 | 2 | 12 | As stage 9: a wandering twister that throws and kills units and wrecks buildings. |
| 10 | Sinking Mire | land | 180 | 2 | 12 | As stage 9: a bog that kills units that step in. |
| 11 | Level Ground | land | 70 | 3 | 12 | As stage 9: flattens the ground round the target. |
| 12 | Earthshake | land | 280 | 1 | 12 | As stage 9, plus fire and water: 3 to 5 seeded fissures glow with fire for 8 s, burning units on them and setting nearby buildings alight. Where a fissure reaches below sea level, water floods in. |
| 13 | Sea's Hunger | land | 220 | 2 | 14 | Erodes the land in a 3-cell round area at the target down below sea level over 3 s. Buildings there are wrecked and units drown, as raised water does. This replaces prompt 12's coast strip. |
| 14 | Ember Rain | attack | 260 | 1 | 12 | As prompt 12: burning stones rain over a 4-cell area. |
| 15 | Night Raptor | great | 450 | 1 | 14 | As prompt 12: a spirit creature that hunts down enemy followers one at a time. |
| 16 | Fire Mountain | great | 500 | 1 | 14 | As stage 9: a volcano that wrecks terrain, buildings and troops. |

- **Keys:** spells 1 to 10 use Q W E R T Y U I O P, and 11 to 16 use Shift+Q to Shift+Y. Rebind any clash and update the hotkey list.
- **Names:** use only Spiritlands' own names and looks. Never use names, chants or titles from other games.
- **Friendly fire** stays on for every damaging spell, and the caster stays immune to her own.

## Knock-on changes to prompt 12
- **Part 2:** use the table above. All numbers go in `src/sim/spells.ts` and are copied into DESIGN.md.
- **Part 3, panel:** groups by kind, no locked state. Charging works with right-click or Ctrl plus the key, with pips and a fill ring.
- **Part 4, effects:** skip the three cut spells. Add effects for the Earthshake fire fissures and the Sea's Hunger round erosion.
- **Part 5, rival AI:**
  - **Easy** charges Spirit Bolt and Call of Kin.
  - **Normal** keeps 3 to 4 spells charging, from spells 1 to 13, and changes the mix with the match.
  - **Hard** also saves toward Night Raptor or Fire Mountain from the 10-minute mark.
  - All difficulties follow the existing fairness rules.
  - Mist Veil goes on a wave as it sets out, Spirit Ward on a wave about to meet the enemy, and Sea's Hunger on enemy buildings near water.
- **Part 6, balance:** with no tier gates, check that no great spell can be cast before about 10 minutes on Normal income. If one can, raise its charge cost and log it. Keep the 8 to 12 wins target over seeds 1 to 20.
- **Part 7, tests:**
  - every spell can be charged and cast from tick 0;
  - income is shared between charging spells, with remainders carried;
  - the cut spells are gone;
  - Spirit Bolt can drown a unit;
  - Earthshake can flood;
  - Sea's Hunger lowers land below sea level;
  - plus the existing determinism, replay and rivalry tests.
