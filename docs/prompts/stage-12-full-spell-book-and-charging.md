# Spiritlands: Prompt 12, the full spell book and per-spell charging

This is prompt 12 of the Spiritlands staged build. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially "The spell book (stage 9)" and the stage 11 entry. If docs/BUILD_LOG.md has no stage 11 entry, stop and tell Elliott to run prompt 11 first. The determinism rules still apply: no floating point, Math.random or time in src/sim/, every player and AI action is a command stamped 2 ticks ahead, and the AI only reads the match and issues commands. No new art is needed: icons and effects are made in code, using the stage 11 effects engine and the stage 9 icon tool.

## Goal
When you finish, the Spiritcaller has a full, genre-sized book of 19 spells with our own names and looks, and mana works the classic way: you choose which spells to charge, your mana income is shared between them, each spell stores charges up to its own limit, and casting spends a stored charge.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-12-full-spell-book-and-charging.md.
- Before changing anything, take a screenshot of the spell bar into docs/screenshots/stage-12/before/.

## Part 1: Charging spells
Replace "mana pays at the release tick" with per-spell charging:
- **Income** stays as it is now (base, per Kin, per praying Kin and warrior, per Campfire dancer).
- **Charging:** each unlocked spell is either charging or not. Each tick, the tribe's income is shared equally between the spells that are charging and not yet full (integer hundredths, with remainders carried so nothing is lost and the split is the same on every machine). A spell that fills stops drawing, and its share goes to the others.
- **Charges:** each spell has a charge cost (mana for one charge) and a maximum number of stored charges. When a spell's progress reaches its charge cost, it gains a charge. Casting spends one stored charge at the release tick; a spell with no charge can't be cast.
- **Spare mana:** income with nowhere to go (nothing charging, or everything full) goes into a small reserve, capped at 200. The reserve flows into spells at double rate as soon as something is charging again.
- **Start of match:** Spirit Bolt and Call of Kin are charging, with no charges stored. A spell that unlocks starts not charging, and the alert says so ("Sky Spear awakened: right-click to charge").
- **New command:** SetCharging (spell, on/off). Charging state, progress, stored charges and the reserve are part of the match state and the checksum.
- Spells still unlock by tier as now, and `spellUnlocked` stays the one place that decides, ready for totems later.

## Part 2: The spell book
Every number in one table in src/sim/spells.ts, copied into DESIGN.md. Keep the ten spells from stage 9 (adjusting their numbers to the charging system), and add nine more. All names and looks are Spiritlands' own. Friendly fire stays on for every spell that hurts, and the caster stays immune to her own spells.

| Spell | Tier | Charge cost | Max charges | Range | Effect |
| --- | --- | --- | --- | --- | --- |
| Spirit Bolt | 1 | 25 | 4 | 12 | As stage 9 |
| Call of Kin (new) | 1 | 30 | 3 | 12 | Every Wanderer within 3 cells of the target joins the tribe at once and walks home |
| Stinging Swarm | 1 | 60 | 3 | 12 | As stage 9 |
| Land Bridge | 1 | 80 | 3 | 15 | As stage 9 |
| Level Ground | 2 | 70 | 3 | 12 | As stage 9 |
| Sky Spear | 2 | 120 | 3 | 14 | As stage 9 |
| Spirit Ward | 2 | 110 | 2 | 10 | As stage 9 |
| Mist Veil (new) | 2 | 90 | 2 | 10 | Own units within 3 cells are hidden from the enemy for 30 s, as Shades are, until they attack |
| War Fever (new) | 2 | 100 | 2 | 10 | Own units within 3 cells deal 50% more damage and move 20% faster for 20 s |
| Mending Rain (new) | 2 | 90 | 2 | 12 | A soft rain over 4 cells heals everyone under it, own tribe or not, 10 health a second for 6 s |
| Spirit Step (new) | 2 | 80 | 2 | 30 | The Spiritcaller vanishes and reappears at the target (explored, dry land) |
| Trance Song (new) | 3 | 150 | 2 | 12 | Enemy units within 2.5 cells (not the Spiritcaller) fight for your tribe for 20 s, then return to their own |
| Whirlwind | 3 | 200 | 2 | 12 | As stage 9 |
| Sinking Mire | 3 | 180 | 2 | 12 | As stage 9 |
| Sea's Hunger (new) | 3 | 220 | 2 | 14 | The land sinks 2 steps along a 2-wide, 8-cell strip from the target toward the nearest coast, over 3 s; coasts flood and buildings on it are wrecked |
| Ember Rain (new) | 3 | 260 | 1 | 12 | 12 burning stones fall at seeded points within 4 cells over 5 s: 40 damage within 1 cell each, setting buildings and trees alight |
| Earthshake | 3 | 280 | 1 | 12 | As stage 9 |
| Fire Mountain | 4 | 500 | 1 | 14 | As stage 9 |
| Night Raptor (new) | 4 | 450 | 1 | 14 | A great spirit bird appears for 30 s and hunts the nearest visible enemy units, diving for 80 damage every 2 s; it has 400 health and can be hit by Emberthrowers, the tower and spells |

- Tiers unlock at the same follower counts as stage 9 (25, 45, 70).
- Night Raptor is a unit in the sim (owned by the caster's tribe, flying, unaffected by terrain), so fog, targeting and the checksum all treat it properly.
- Trance Song's units keep their health and return to their own tribe when it ends (or die trying). A Spirit Ward protects against it.
- Mist Veil and the Shade use the same hiding rules.
- Events and end-screen stats count casts, kills and wrecks for every spell.

## Part 3: The spell panel
Rework the stage 9 spell bar inside the stage 11 interface:
- **Layout:** a panel of round buttons grouped by tier, with locked spells dimmed and showing their follower count. Each button shows its icon, key, stored charges as pips (up to its maximum), and a ring that fills toward the next charge.
- **Charging:** right-click a spell (or press its key with Ctrl) to switch charging on or off. Charging spells have a glowing rim and a faint stream of mana flowing into them from the mana orb. A small readout over the panel shows how the income is being shared ("3 spells charging").
- **Casting:** left-click a spell or press its key to target it, as now. A spell with no stored charge can't be targeted; its button shakes and says why.
- **Keys:** the first ten spells keep Q W E R T Y U I O P; the next nine use Shift with the same keys. Move any clash (the planet reset moves to F9), and update the hotkey list.
- **Tooltips:** name, tier, charge cost, max charges, range, a one-line effect, and whether it's charging.
- **Icons:** add the nine new glyphs to `tools/spell-icons.mjs` in the same style.

## Part 4: Effects for the new spells
Using the stage 11 effects engine, at the same AAA bar: Call of Kin a warm beam of light with Wanderers lifting their arms; Mist Veil a drifting silver mist and units fading to a shimmer; War Fever red-gold war paint glowing on units and a pulse of heat; Mending Rain soft glowing rain with green-gold motes; Spirit Step a column of spirit light out and in; Trance Song swirling notes of light and a slow golden haze over the entranced; Sea's Hunger the land cracking and sliding into foaming water; Ember Rain burning stones streaking from the sky with trails and impact bursts; Night Raptor a huge translucent spirit bird made of light and feathers, with a shadow on the ground, a screech flash when it dives, and a fading burst when it dies or its time ends.

## Part 5: The rival charges and casts
- Each difficulty has a charging plan (in the difficulty table): Easy charges Spirit Bolt and Call of Kin only; Normal keeps 3 to 4 spells charging from tiers 1 to 3, changing its mix with the match; Hard charges toward Fire Mountain or Night Raptor once they unlock, alongside its usual spells.
- New spell rules: Call of Kin on Wanderer groups; Mist Veil on a wave as it sets out; War Fever as the wave meets the enemy; Mending Rain on its own wounded after a fight, never with more enemies than own units under it; Spirit Step to reach a wave or to escape when hurt; Trance Song on the biggest enemy group in reach; Sea's Hunger on enemy buildings near the coast; Ember Rain on clusters of enemy buildings; Night Raptor when the enemy has 10 or more warriors in the field.
- Keep the fairness rules from stage 9 (never on its own buildings, never with as many own units as enemies in a damaging area).

## Part 6: Balance
- Re-run the balance sweep (seeds 1 to 20, Normal). Keep the target: each tribe wins 8 to 12, and all 20 end within 60 minutes. Show how often each spell was charged and cast per side, and tune any spell that dominates or is never used. Re-record the tables.

## Part 7: Tests
- Charging: income is split equally between charging spells that aren't full, with exact integers; a full spell stops drawing; the reserve fills and drains as described; charges are gained at the charge cost and spent at the release tick; a spell with no charge can't be cast; SetCharging replays the same on two sims.
- Each new spell, from a fixed setup with exact results: Call of Kin converts the Wanderers in range; Mist Veil hides and breaks on attack; War Fever's damage and speed; Mending Rain heals everyone under it; Spirit Step moves her only to explored dry land; Trance Song's switch and return (and Ward blocking it); Sea's Hunger lowers the strip and floods; Ember Rain's seeded stones; Night Raptor hunts, can be killed, and leaves after 30 s.
- The rival only charges and casts what its difficulty allows.
- The rivalry seeds in `npm test`, and all 20 in `npm run test:full`, give their recorded results on two sims in step. Keep all earlier tests passing, and `npm test` under 90 seconds.

## Part 8: Screenshots, docs and delivery
- Take screenshots into docs/screenshots/stage-12/after/: the spell panel with several spells charging and some locked; each new spell mid-effect; and the rival's Night Raptor on Hard.
- Add a stage 12 entry to docs/BUILD_LOG.md: the spell table, how charging works, the balance tables with spell use, and anything that needs Elliott's attention. Update docs/DESIGN.md with the charging rules, the full spell table, the panel and keys, and the AI's spell plans.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- You choose which spells charge, your mana is shared between them, and each stores its own charges.
- All 19 spells work, unlock by tier, and look AAA.
- The rival plans its charging and uses the new spells sensibly by difficulty.
- AI against AI is still close to even, and all tests pass.
- Finish with a short summary for Elliott: the live link, how charging works, the spell list with keys, and anything that needs Elliott's attention.
