# Spiritlands: Prompt 9c, v5 art for the Spearbearer and Emberthrower

This update sits after stage 9b. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially the stage 9b entry (the v5 art, the blue tribe key, the per-sheet review and how the new animations are wired). If docs/BUILD_LOG.md has no stage 9b entry, stop and tell Elliott to run prompt 9b first. The determinism rules still apply to anything in src/sim/.

## Goal
When you finish, the Spearbearer and the Emberthrower use Elliott's new v5 art and full animation sets, in the same style and blue tribe key as the Kin and Spiritcaller. The Spearbearer now fights with a sword and shield, so it gets a new name in the game. Every sheet is reviewed and polished in code, as in 9b.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-09c-warrior-and-emberthrower-art.md.
- Before changing anything, take screenshots into docs/screenshots/stage-09c/before/: ?debug=anims, and a mixed battle at mid distance.

## Part 1: The new art (art/raw/v5/, tribe key blue)
All sheets are 8 frames, 4 by 2, on magenta, with no cell lines.

| Id | Spearbearer (sword and shield) | Id | Emberthrower |
| --- | --- | --- | --- |
| spearbearer_idle | still | emberthrower_idle | still |
| spearbearer_idle_loop | standing | emberthrower_idle_loop | standing |
| spearbearer_walk | running | emberthrower_walk | running |
| spearbearer_turn | turning round | emberthrower_turn | turning round |
| spearbearer_attack | sword strike | emberthrower_throw | throwing a fireball (no fireball is drawn) |
| spearbearer_hurt | taking a hit | emberthrower_hurt | taking a hit |
| spearbearer_die | collapsing (sword and shield fall) | emberthrower_die | collapsing |
| spearbearer_ragdoll | flailing through the air | emberthrower_ragdoll | flailing through the air |
| spearbearer_land | tumbling and getting up | emberthrower_land | tumbling and landing |
| spearbearer_pray | kneeling, sword and shield laid down | emberthrower_pray | kneeling |
| spearbearer_dance | dancing, sword raised | (missing) | the dance sheet comes later |

- These replace the v4 Spearbearer and Emberthrower pictures and sheets everywhere. Retire the v4 spear-thrust attack sheet. Size both to the Kin's v5 height (the Spearbearer a touch taller, as before), and set the tribe key to blue as 9b does for the Kin.
- Run every sheet through the full 9b treatment (clean, measure, normalise, judge, reorder, in-betweens where they help, per-frame timing, blends and the report) and add them to the per-sheet table in the build log.
- Check both in `?debug=sprites&tribe=0` and `&tribe=1`. The Emberthrower's turquoise belt gem and trim stay turquoise, and its flame motifs on the cloth should read as fire in both tribes (exclude them from the key if they get marked).

## Part 2: The new name
The Spearbearer now carries a sword and a round shield, not a spear. In everything the player sees (Build menu, Train button, selection panel, tooltips, end-screen stats, alerts and DESIGN.md), rename the **Spearbearer** to the **Shieldbearer**, and the **Spear Lodge** to the **War Lodge**. Keep the ids and constants in the code as they are (spearbearer_*, SPEAR_*) so nothing else breaks, and put both display names in one place so Elliott can change them again easily. A Shieldbearer in a Lookout Tower now throws a short blade instead of a spear: same numbers, new effect.

## Part 3: Wiring the animations
Use them exactly as 9b does for the Kin and Spiritcaller:
- **Turning, hurt, ragdoll and landing:** a turn of more than 90 degrees plays the turn sheet (back frames when walking away); every hit plays a short hurt; being thrown plays the ragdoll in the air and the landing on touchdown, timed to the sim's throw ticks.
- **Shieldbearer strike:** the hit lands on the sheet's strike frame, on the sim's hit tick, with a spark and a shield glint.
- **Emberthrower throw:** the release lands on the sim's release tick. A fireball made in code gathers in the raised hand over the wind-up frames (a glow that grows), then leaves the hand on release and becomes the existing stage 8 fireball. Add a faint ember flicker around the hands while it stands idle, so it reads as a fire warrior.
- **Prayer:** warriors can now be sent to pray at the Spirit Circle like Kin, using their pray sheet, and give the same mana a praying Kin does. The rival AI doesn't use this, so AI matches don't change.
- **Dance:** the Shieldbearer dances round a Campfire and at Victory with its dance sheet. Until the Emberthrower's dance sheet arrives, it sways in place on its idle loop with a small procedural bounce, both at the Campfire and at Victory. Leave a slot in the art table for emberthrower_dance so it only needs adding to the manifest later.

## Part 4: Loose ends from 9b
- Seeds 30 and 32 stalemated in an exploratory run. Look at why. If it's a bug (stuck units, unreachable targets), fix it; if it's a fair standoff, say so. Don't change the recorded results for seeds 1 to 20 unless the fix is a real bug, and re-record them if it is.

## Part 5: Tests
- The art manifest test covers every new id: it exists, has the blue key, and each sheet has a data file whose frames exist in the atlas.
- The display names come from the one table, and the old v4 Spearbearer and Emberthrower art is no longer in the atlas.
- Warriors can pray, give the praying mana, and replay the same on two sims.
- The rivalry seeds in `npm test` give their recorded results on two sims in step (the AI doesn't pray with warriors, so they shouldn't move). Keep all earlier tests passing, and `npm test` under 90 seconds.

## Part 6: Screenshots, docs and delivery
- Take the same screenshots again into docs/screenshots/stage-09c/after/, plus: both units in red and blue side by side; a Shieldbearer strike; an Emberthrower throw from wind-up to fireball; a thrown Shieldbearer (ragdoll then getting up); warriors praying at the circle; and Shieldbearers dancing round a Campfire. Put before and after side by side in the build log.
- Add a stage 9c entry to docs/BUILD_LOG.md: what changed, the per-sheet review, the recolour check, what happened with seeds 30 and 32, and the art still needed (the Emberthrower dance, then v5 sets for the Truthsinger, Shade and Wanderer). Update docs/DESIGN.md with the new names, warrior prayer and the animation wiring.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- The Shieldbearer and Emberthrower use the v5 art with every animation wired, in both tribe colours.
- The Spearbearer and Spear Lodge appear as the Shieldbearer and War Lodge everywhere the player looks.
- Warriors can pray, the Shieldbearer dances, and the Emberthrower has a stand-in dance until its sheet arrives.
- All tests pass.
- Finish with a short summary for Elliott: the live link, what to look at, and the art still needed.
