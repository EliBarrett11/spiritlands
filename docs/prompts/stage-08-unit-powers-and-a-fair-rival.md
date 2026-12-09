# Spiritlands: Prompt 8, unit powers, the Lookout Tower and a fair rival

This is prompt 8 of the Spiritlands staged build. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially the stage 7 entry and its "Problems" and "Recolour check" sections. If docs/BUILD_LOG.md has no stage 7 entry, stop and tell Elliott to run prompt 7 first. The determinism rules still apply: no floating point, Math.random or time in src/sim/, every player and AI action is a command stamped 2 ticks ahead, and the AI only reads the match and issues commands. No new art is needed: everything here uses the art already in the repo, plus effects made in code.

## Goal
When you finish, all four warrior types fight, each with its own job, and the Lookout Tower is useful. The rival builds a mixed army and uses it sensibly. Both tribes have a fair start, so AI against AI is close to even. Army control is easier with control groups.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-08-unit-powers-and-a-fair-rival.md.
- Before changing anything, run the AI-against-AI match on seeds 1 to 20 (Normal) and record the winner, the end tick or stalemate, and the stats in a table for the build log. This is the "before" for Part 5.

## Part 1: The four warriors
Put every number in one unit table in src/sim/ (a constant per value), and copy the table into DESIGN.md. Friendly fire stays on everywhere: splash, fire and spells hurt anyone in the area, own tribe included.

| Unit | Health | Speed | Attack | Strong against | Weak against |
| --- | --- | --- | --- | --- | --- |
| Spearbearer | 200 | Kin speed | melee, 12 every 1 s | Shades, Truthsingers, Emberthrowers caught up close | Emberthrower groups, Truthsingers chanting |
| Emberthrower | 150 | 90% | ranged 6 cells, a fireball every 2.5 s, 18 to the target and 8 splash within 1 cell; triple damage to buildings | buildings, clumps of Spearbearers | Spearbearers that reach it; it has a weak 4-damage swat at melee range |
| Truthsinger | 120 | 90% | chants (see below); 4-damage staff swat at melee | Spearbearers, enemy Kin | Emberthrowers, Shades |
| Shade | 120 | 110% | melee, 10 every 1 s; sabotage (see below) | buildings left unguarded, Emberthrowers | Spearbearers, towers |

- **Emberthrower:** plays emberthrower_throw. The fireball is released on the sheet's release frame from the hand, flies in an arc (a sim-side flight time in ticks, so it can miss a target that moves), and lands with a burst, sparks and scorch. A building hit by fireballs catches fire (use the 5e fire effects); a tree hit by one burns for a few seconds and becomes a stump, and that fire can't spread. It keeps its distance: when an enemy closes to melee range it steps back once before it swats.
- **Truthsinger:** plays truthsinger_chant with a ring of light on each drum beat. Chanting affects enemies within 4 cells:
  - Enemy warriors there stop attacking and stand entranced while she keeps chanting (the Spiritcaller is immune).
  - She converts one enemy at a time to her tribe: Kin and Wanderers after 4 s, Spearbearers and Shades after 8 s. Emberthrowers and other Truthsingers can't be converted, and neither can the Spiritcaller. A converted unit keeps its health and changes colour with a short burst of light.
  - Taking damage interrupts the chant for 2 s, which frees the entranced.
  - Two enemy Truthsingers in range of each other cancel each other's chant.
- **Shade:** plays shade_prowl when moving.
  - It is hidden from the enemy (the AI's view, auto-targeting and the player's view of enemy Shades) unless it is within 2 cells of an enemy unit, attacking, or seen by a tower or a Truthsinger within 6 cells. The owner sees their own Shades half transparent. Hidden is a sim fact, so the AI must read it and never target what it can't see.
  - Sabotage: order a Shade onto an enemy building; it kneels at the wall (shade_kneel) for 6 s, then the building catches fire and burns for 50% of its health over 10 s. Sabotaging reveals the Shade.
- **Fighting rules for all:** auto-targeting stays closest first with ties to the lowest id, and now also prefers units its type is strong against within the same range band. Ranged units fire at the closest target they can see, not just melee range. Update the guard and leash rules so Emberthrowers hold back behind Spearbearers.

## Part 2: The Lookout Tower
- One unit can go inside a finished tower (right-click the tower with a unit selected; it walks to the door and climbs in). It is drawn standing on the platform.
- From the tower it sees 10 cells (it reveals Shades in that range), Emberthrowers gain +3 range, and a Spearbearer inside throws its spear at range 5 for 8 damage every 2 s. The unit inside can't be hit until the tower falls; then it drops out with half its health.
- Order it out with the same right-click on open ground, or an Exit button.
- The tower is a fire target like any building. With no charred art, it burns and collapses in code, as in 5e.

## Part 3: The rival uses a mixed army
Extend src/ai/rival.ts.
- Once it has a Spear Lodge, it builds an Ember Lodge, then a Truthsinger Lodge (Normal and Hard), then a Shade Lodge (Hard only), as wood allows, plus one tower by its home that it keeps manned.
- Waves become mixed, with the share per difficulty in the table: Spearbearers in front, Emberthrowers 3 cells behind and aimed at buildings and clumps, Truthsingers just behind the front chanting at the biggest enemy group, and Shades sent separately to sabotage outlying buildings.
- It reacts: it trains more Spearbearers when the player has many Emberthrowers or Shades, and more Emberthrowers when the player masses Spearbearers.
- Its Spiritcaller keeps the stage 7 bolt rules (never more own units than enemies under the blast) and now aims her bolts at enemy Truthsingers first when one is in range.

## Part 4: Army control
- Ctrl+1 to 9 saves the selection as a control group; 1 to 9 selects it, and pressing the number twice flies the camera to it. Show the groups as small numbered tabs on the HUD.
- Double-click a unit to select every unit of that type on screen.
- Tab cycles through the types inside a mixed selection for type-specific orders. The selection panel shows a count per type with its portrait (crop the portraits from the standing pictures in the art pipeline).
- Shift+right-click queues orders. Show queued waypoints as small markers while the units are selected.
- Units given a move together arrive together: the group moves at the speed of its slowest member and spreads into a loose formation at the destination, warriors in front and ranged units behind, facing the way they walked.

## Part 5: A fair rival and loose ends from stage 7
- **Even starts:** the Heron Clan won 5 of the 7 finished AI-against-AI matches. Find out why and fix it at the root. Likely suspects:
  - Home spots: pick both homes together, as the pair that maximises the worse of the two spots' scores (flatness, land area, trees, Wanderers nearby), instead of the player's first and the rival's last.
  - Processing order: alternate which tribe acts first each tick (commands, combat, conversion), or resolve hits from both tribes at the same time, so neither tribe always strikes first.
  - Anything else the measurements point to.
- **Stalemates:** seeds 5 and 99 hit 60 minutes with no winner. After 40 minutes, waves come more often and the AI commits its whole army; make sure a stalemate between two AIs ends by itself.
- **Target:** across seeds 1 to 20 on Normal, AI against AI, each tribe wins between 8 and 12, and at least 18 matches end within 60 minutes. Put the before and after tables side by side in the build log.
- **Bridge friendly fire test:** add the missing test that a Land Bridge raising ground under the caster's own building wrecks it, and under own units moves them, exactly like enemy ones. Build the test case directly in the sim state if placing it through commands is fiddly.
- **Shade Lodge berries:** add a `tribeExclude` box for the red berries on the roof twigs so they stay red in every tribe.

## Part 6: Effects and feedback (code only)
- Fireballs: a glowing core, a trail of embers, a light on the ground beneath, and a burst on impact. Scorch decals fade over 20 s.
- Truthsinger: a ring of light on each drum beat; entranced enemies show a faint swirl above their heads; conversion is a burst of light and the colour change.
- Shade: hidden Shades of your own tribe shimmer; revealing an enemy Shade plays a short dark puff. Sabotage shows a small smouldering glow at the wall before the fire breaks out.
- Health bars over units and buildings that are damaged, in the tribe colour, fading out a few seconds after the last hit.
- Every new action, conversion and death is in the event list, so the end-screen stats count fireballs thrown, buildings burnt by sabotage, and units converted.

## Part 7: Tests
- Each unit's numbers come from the table, and a fixed small fight for each pairing (for example 3 Spearbearers against 3 Emberthrowers, 2 Truthsingers against 4 Spearbearers, 2 Shades against an unguarded hut) ends with exact, repeatable results that match "strong against" in the table.
- Fireball flight: a moving target can be missed, and splash hurts own units (friendly fire).
- Truthsinger: entrancement, conversion times, immunity, interruption by damage, and two Truthsingers cancelling.
- Shade: hidden units are never targeted by auto-targeting or the AI, revealed ones are; sabotage sets a building alight after 6 s.
- Tower: one unit in, range and sight bonuses, untouchable until the tower falls, drops out at half health.
- Control groups and queued orders produce the same commands on replay.
- The bridge friendly-fire test from Part 5.
- AI against AI: seeds 1 to 20 meet the Part 5 target, each run on two sims in step with identical checksums.
- Speed: a 200-unit mixed battle keeps the average sim tick under 6 ms in Node, with both AIs thinking.
- Keep all earlier tests passing.

## Part 8: Screenshots, docs and delivery
- Take screenshots into docs/screenshots/stage-08/ (choose seeds and times on the day side): a mixed battle, an Emberthrower volley hitting a building, a Truthsinger converting Spearbearers, a Shade sabotaging a hut, a manned tower, the control group tabs and selection panel, and a rival mixed wave.
- Add a stage 8 entry to docs/BUILD_LOG.md, with the balance tables and what you changed to even the starts. Update docs/DESIGN.md with the unit table, the tower, the AI's army rules and the controls.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- Spearbearers, Emberthrowers, Truthsingers and Shades each play their own role, and the counters in the table hold in real fights.
- The tower can be manned and helps defence.
- The rival builds and uses a mixed army, and AI against AI is close to even.
- Control groups, double-click selection and queued orders work.
- All tests pass.
- Finish with a short summary for Elliott: the live link, what to try with each unit, the balance results, and anything that needs Elliott's attention.
