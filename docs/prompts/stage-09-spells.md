# Spiritlands: Prompt 9, the Spiritcaller's spells

This is prompt 9 of the Spiritlands staged build. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially "The Spiritcaller, mana and spells" in DESIGN.md and the stage 8 entry with its "Problems" section. If docs/BUILD_LOG.md has no stage 8 entry, stop and tell Elliott to run prompt 8 first. The determinism rules still apply: no floating point, Math.random or time in src/sim/, every player and AI action is a command stamped 2 ticks ahead, and the AI only reads the match and issues commands. No new art is needed: spell icons and every spell effect are made in code.

## Goal
When you finish, the Spiritcaller has a full book of god powers that reshape the planet and wreck armies, unlocked as the tribe grows, with a proper spell bar. Friendly fire stays on for every spell. The rival uses spells too. Truthsingers matter more in a fight, and the everyday test run is quick again.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-09-spells.md.
- Before changing anything, time `npx vitest run` and note the slowest files, for the build log.

## Part 1: A faster everyday test run
The full suite takes about 6 minutes, mostly the 20 rivalry seeds.
- `npm test` runs everything except the long rivalry sweep, plus 3 rivalry seeds (one that needs bridges), and should take under 90 seconds here.
- `npm run test:full` runs the whole suite, including all 20 seeds. `npm run balance` runs the balance sweep and rewrites the recorded tables.
- The deploy check on GitHub runs `npm test`. Add a separate GitHub Actions workflow that runs `npm run test:full` once a night and when started by hand, so the long checks still happen without slowing every push.
- Spread the rivalry seeds across Vitest's worker threads, so the full run uses every core.

## Part 2: The spell book
Put every number in one spell table in src/sim/spells.ts (a constant per value), and copy it into DESIGN.md. Spell names are ours, original to Spiritlands. Every spell hurts anyone in its area, own tribe included. Terrain changes go through the same height code as sculpting, so buildings on changed ground are wrecked by the existing rules, and units are moved or drowned by the existing rules.

| Spell | Tier | Cost | Range | Charges | Effect |
| --- | --- | --- | --- | --- | --- |
| Spirit Bolt | 1 | 50 | 12 | 4 | As now |
| Stinging Swarm | 1 | 80 | 12 | 3 | A cloud of spirit hornets over a 3-cell radius for 8 s. Units inside panic: they drop what they're doing and run out of the cloud, taking 2 damage a second. Kin inside lodges in the area spill out and run. Warriors can't fight while panicking. |
| Land Bridge | 1 | 120 | 15 | 2 | As now |
| Level Ground | 2 | 100 | 12 | 3 | Flattens a 4-cell radius to the height of the centre over 2 s (never below sea level unless the centre is). For building room or cutting a hill. |
| Sky Spear | 2 | 150 | 14 | 2 | Lightning strikes the target spot 0.5 s after the cast: 120 damage to the unit standing there, 40 within 1 cell, and it sets a building alight. Trees there burn to stumps. |
| Spirit Ward | 2 | 150 | 10 | 2 | A shimmering dome on own units within 3 cells for 15 s: they take half damage, can't be converted and can't be entranced. |
| Whirlwind | 3 | 250 | 12 | 1 | A whirlwind forms at the target and wanders for 6 s along a path picked by the match RNG at cast time (so it's the same on every machine). It throws units it touches 4 to 6 cells for 30 damage, uproots trees, and wrecks buildings it crosses. |
| Sinking Mire | 3 | 200 | 12 | 1 | A 3-cell radius turns to mire for 60 s. Any unit (not the Spiritcaller) that steps in sinks and dies over 2 s. Paths avoid known mire, so it mostly catches units that are already standing there, thrown in or forced through. Buildings on it sink and are wrecked. |
| Earthshake | 3 | 300 | 12 | 1 | The ground shakes for 3 s over a 6-cell radius: heights drop by 1 to 2 steps in a cracked, seeded pattern, coasts flood, buildings in the area are wrecked, and units are knocked down for 2 s. |
| Fire Mountain | 4 | 600 | 14 | 1 | A volcano rises over 4 s: a cone up to 6 steps high and 6 cells wide. Lava runs down it for 20 s along the steepest slopes, killing units and burning buildings it touches, then cools to rock. Nothing can be built on the rock until it is levelled. |

- **Tiers unlock as the tribe grows:** tier 1 at the start, tier 2 at 25 followers (Kin plus warriors), tier 3 at 45, tier 4 at 70. Once a tier is unlocked it stays unlocked. Put the thresholds in the table. (Later, with art, Ancestor Totems will unlock spells instead. Leave a clean place for that.)
- **Charges:** as now, a spell holds as many casts as the mana covers, up to its charge limit, and each spell's cost is taken at its release tick.
- **The Spiritcaller is immune to her own spells** (only her own; the enemy's still hurt her). Spirit Ward's dome covers her too.
- **Order of effects:** when several spells change the same ground in the same tick, apply them in cast order (by tick, then tribe, alternating as stage 8 does).
- **Events:** every cast, every unit killed by a spell and every building wrecked by one is an event, so the end screen can count them per spell.

## Part 3: The spell bar and icons
- A spell bar along the bottom of the screen: one round button per spell in tier order, showing its icon, its hotkey, its charges as pips, and a fill that shows mana building toward the next charge. Locked spells are dimmed with their tier's follower count. A spell that unlocks gets a short glow and a line in the alerts ("Sky Spear awakened").
- Hotkeys: Q, W, E, R, T, Y, U, I, O, P in bar order (move any existing keys that clash, and update the hotkey list; Shift+R still resets). Clicking a spell or pressing its key enters targeting: a ground ring shows the spell's area and range, red if out of range or too expensive. Left-click casts, right-click or Esc cancels.
- Tooltips: name, cost, range, charges and a one-line effect.
- **Icons made in code:** a small tool (`tools/spell-icons.mjs`) draws every spell icon as a vector glyph (bolt, hornets, bridge, level, lightning, dome, whirlwind, mire, cracked ground, volcano) in one style: a pale turquoise rune with a soft glow on a dark leather disc with a thin bone rim. It renders them to PNGs in public/assets/icons/ at 128 px. Redraw Spirit Bolt and Land Bridge in the same style so the whole bar matches, and keep the old two as files in case Elliott prefers them. Show every icon on ?debug=sprites.

## Part 4: Spell effects (client only)
Make each spell a spectacle, scaled by the High/Low setting, with nothing that touches the sim:
- Stinging Swarm: a buzzing cloud of hundreds of tiny glowing specks, swirling and chasing the panicking units.
- Level Ground: dust rolling outward as the ground flattens, with small stones bouncing.
- Sky Spear: the sky darkens for a beat, then a branching lightning bolt, a white flash, a glowing scorch and lingering sparks.
- Spirit Ward: a translucent shimmering dome with slow-moving runes, flickering when a hit lands on it.
- Whirlwind: a twisting funnel of dust, leaves and debris, with picked-up units and logs spinning in it before they're thrown.
- Sinking Mire: dark bubbling mud with slow ripples, and sinking units going down with a gulp of bubbles.
- Earthshake: camera shake (scaled by distance), cracks spreading across the ground, dust bursts and falling rocks.
- Fire Mountain: the ground swelling, smoke and ash, glowing lava flowing down channels with a bright crust, embers and a red light on everything nearby, then cooling to dark rock with a faint glow.
- Every cast: the Spiritcaller's cast sheet with the release on the release tick, a spell-coloured glow on her staff, and a streak to the target for ranged spells.

## Part 5: The rival casts spells
Extend src/ai/rival.ts, with what each difficulty may use in the difficulty table:
- Easy: Spirit Bolt only (as now).
- Normal: tiers 1 and 2, and one tier 3 spell per wave at most.
- Hard: everything, including Fire Mountain on the player's home when it's unlocked.
- Rules: Swarm onto enemy groups that are fighting its warriors, or onto lodges full of enemy Kin. Sky Spear on enemy Truthsingers and Emberthrowers first, and burning buildings next. Spirit Ward on its own wave as the fighting starts. Whirlwind and Earthshake on clusters of enemy buildings. Mire in front of an enemy wave heading for its home. Level Ground to make room for its own buildings when it runs out of flat land. It keeps the stage 7 rule: never cast where its own units would be as many as the enemies hit, and it never casts on its own buildings, except Level Ground on empty ground.

## Part 6: Truthsinger tuning
Truthsingers converted only 41 units across the 20 stage 8 matches, because any hit hushes them and warriors take 8 s.
- Only direct hits hush a Truthsinger; splash damage doesn't.
- Converting a warrior takes 6 s instead of 8.
- Spirit Ward now protects your Truthsingers from being hushed (and from enemy chants), which makes a warded chant a strong combo.
- Check the counter triangle still holds in the stage 8 matchup tests, and report how many chant conversions the new sweep gets.

## Part 7: Fairness and balance
- Re-run the balance sweep (seeds 1 to 20, Normal) with spells on. The stage 8 target still applies: each tribe wins 8 to 12, and all 20 end within 60 minutes. Re-record the tables, and show before and after side by side in the build log, with counts of each spell cast per side.
- If a spell dominates (for example, matches end the moment Fire Mountain unlocks), tune its numbers in the table and say what you changed.

## Part 8: Tests
- Every spell's numbers come from the table; casting without the mana or out of range fizzles; charges and tier unlocks work, and unlocks never go back.
- Each spell's effect, from a fixed setup with exact results: Swarm panics units and empties lodges; Level Ground flattens to the centre height; Sky Spear's damage and fire; Ward halves damage and stops conversion; Whirlwind's path and throws are the same on two sims; Mire kills units that step in and paths avoid it; Earthshake drops the ground and wrecks buildings; Fire Mountain raises the cone, lava kills and burns, and the rock blocks building.
- Friendly fire: each damaging spell hurts own units, and the caster is immune to her own spells.
- Two spells changing the same ground in one tick apply in the right order, the same on two sims.
- The rival only casts what its difficulty allows, never on its own buildings, and never with its own units outnumbering enemies in the area.
- Truthsinger: splash doesn't hush, direct hits do, warriors convert in 6 s, Ward stops the hush.
- The 3 rivalry seeds in `npm test`, and all 20 in `npm run test:full`, give their recorded results on two sims in step.
- Speed: a 200-unit mixed battle with both AIs casting keeps the average sim tick under 6 ms in Node, and a Fire Mountain with lava flowing costs under 2 ms a tick.
- Keep all earlier tests passing.

## Part 9: Screenshots, docs and delivery
- Take screenshots into docs/screenshots/stage-09/ (day side): the spell bar with icons, locked and unlocked; every spell mid-effect; a rival Fire Mountain on Hard; and ?debug=sprites showing the icons.
- Add a stage 9 entry to docs/BUILD_LOG.md: the spell table, the test timing before and after, the balance tables, spell use per side, and anything that needs Elliott's attention. Update docs/DESIGN.md with the spell table, tiers, the spell bar and controls, the AI's spell rules and the Truthsinger changes.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- Ten spells work, unlock as the tribe grows, and look spectacular, with matching icons made in code.
- The rival casts spells by difficulty, and AI against AI is still close to even.
- Truthsingers convert noticeably more in real matches.
- `npm test` takes under 90 seconds, and the full suite runs nightly.
- All tests pass.
- Finish with a short summary for Elliott: the live link, the spells and their keys, what to try, the balance results, and anything that needs Elliott's attention.
