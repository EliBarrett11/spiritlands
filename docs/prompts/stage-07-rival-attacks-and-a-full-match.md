# Spiritlands: Prompt 7, the rival attacks, win and lose, and a full match

This is prompt 7 of the Spiritlands staged build. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially the stage 6 entry and its "Colour check" and "Changes to earlier behaviour" sections. If docs/BUILD_LOG.md has no stage 6 entry, stop and tell Elliott to run prompt 6 first. The determinism rules still apply: no floating point, Math.random or time in src/sim/, every player and AI action is a command stamped 2 ticks ahead, and the AI only reads the match and issues commands.

## Goal
When you finish, Spiritlands is a complete single-player match from start to finish. You start from a title screen, pick a difficulty, grow your village, and the Heron Clan grows too and then comes for you in waves, with its Spiritcaller casting spells. The match ends when one tribe is wiped out, with a victory or defeat screen, stats, and a button to play again.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-07-rival-attacks-and-a-full-match.md.
- Before changing anything, take screenshots into docs/screenshots/stage-07/before/: the village at mid distance from high zoom-out (to show how tribe colour reads), and `?debug=sprites&tribe=1` for the tower, Ember Lodge, Truthsinger Lodge, Shade Lodge and Shade.

## Part 1: Fixes from stage 6
- **Friendly fire stays on (Elliott's choice):** Spirit Bolt and Land Bridge keep hurting every unit, your own tribe included, as now; it's part of the chaos. Name the rule with one constant, `FRIENDLY_FIRE = true`, and add a test that a bolt hurts your own units. The rival AI must aim its spells so they don't land on its own units where it can avoid it.
- **Tribe colour at a distance:** the Kin's red sash and headband are too small to read when zoomed out, and the Shade has almost no tribe colour at all. Add a code marker under every tribe-owned unit: a small soft ellipse on the ground in the tribe colour, faint when close and stronger as the camera zooms out, so a crowd of Kin reads clearly as red or blue from far away. Selected units keep their brighter ring on top of it. Also tint the minimap dots the same colours. Make the marker strength a constant and show it on ?debug=anims.
- **Recolour masks:** the tower's flag and zigzag trim stay red, the Ember Lodge and Truthsinger Lodge come out patchy, and the Shade Lodge and Shade have almost no tribe colour. Fix this in the art pipeline, not with new art:
  - Widen the tribe-red match to a hue and saturation range (reds from deep crimson to orange-red, excluding skin tones, wood and fire), then grow each marked region to the whole connected red patch, so patterns are marked in full instead of in speckles.
  - Add per-image overrides in art/manifest.json: `tribeExclude` regions (for example the Ember Lodge's painted flames, which should stay fire-orange) and `tribeInclude` regions or colours (for example the Shade Lodge's red door cords and the tower's flag and trim).
  - Where a picture still has too little tribe colour (the Shade and Shade Lodge), add a small code accent in the tribe colour: a sash or band for the Shade, and a pennant or cloth over the doorway for the Shade Lodge, drawn as an overlay sprite made in code and lined up with the art.
  - Check every sprite at `?debug=sprites&tribe=1`, and list anything still wrong in the build log with what Elliott would need to redraw.

## Part 2: The rival goes on the attack
Extend src/ai/rival.ts. It still only reads the match and issues commands.
- **Army:** after its economy is going (at least 6 huts), the rival keeps a home guard of Spearbearers and builds up an attack group. Its army is Spearbearers only for now, since the other units can't fight until their powers are added in a later prompt.
- **Waves:** the first attack comes after a grace period, then waves come at intervals, each a little bigger. The group gathers at the edge of its base, attack-moves to the nearest player buildings, and fights anything on the way. It targets warriors first, then huts and other buildings, then Kin. It retreats home when it has lost about 60% of the group, and then regroups.
- **Spiritcaller:** the rival's Spiritcaller goes with the bigger waves. She casts Spirit Bolt at the largest cluster of player units within range when she has the mana, and Land Bridge when water blocks her army's path home or to the target. She retreats when hurt below 30%. She respawns at her Spirit Circle as now.
- **Rebuilding:** the rival rebuilds lost huts and its Spear Lodge, and keeps converting Wanderers.
- **Difficulty:** three levels, as constants in one table:
  - Easy: first wave at 12 minutes, every 6 minutes, 4 Spearbearers to start, no spells.
  - Normal: first wave at 8 minutes, every 5 minutes, 6 to start, spells.
  - Hard: first wave at 5 minutes, every 4 minutes, 8 to start, spells, and it trains faster (a 20% discount on training time).
  - Waves grow by 2 each time, up to 20.
- **Warnings:** when a wave sets out, and when enemy units first come within 15 cells of any of your buildings, show a short alert ("The Heron Clan is coming", "Your village is under attack") with a screen-edge flash (there's no sound yet), a ping on the minimap, and a click-to-jump on the alert. Press H to jump the camera home.

## Part 3: Winning and losing
- A tribe is **defeated** when it has no Kin, no warriors and no buildings left (lodges, unit lodges, tower, and their sites). The Spiritcaller and the Spirit Circle don't keep a tribe alive on their own: when the tribe is defeated, the Spiritcaller fades away and the circle goes dark.
- The Spirit Circle still can't be damaged.
- The match ends with **Victory** when the rival is defeated, and **Defeat** when you are. The sim records the result and the tick it happened on, in the checksum. The game stops issuing commands and the world keeps animating softly behind the screen.
- The end screen shows the result, the match time, and stats for both tribes: peak population, Kin born, Wanderers converted, wood gathered, buildings built and lost, units trained and lost, enemies defeated, and spells cast. Buttons: Play again (same settings, new seed), Main menu.

## Part 4: A full match flow
- **Title screen** over a slowly turning planet: the game name, Play, and a small settings panel with difficulty (Easy, Normal, Hard), seed (random by default, editable), rival on or off, and quality (High, Low). Remember the last choices in localStorage.
- **Pause:** P or a HUD button pauses the sim (not the camera), with Resume, Restart and Main menu. Esc keeps its stage 6 job of cancelling the current tool.
- **Game speed:** 1x and 2x on the HUD (the sim already supports speeding up). Keep ?speed= for debugging.
- **The URL options still work** and skip the title screen: ?seed=, ?rival=off, ?difficulty=easy|normal|hard, ?quality=.
- **The sandbox:** with the rival off, there is no win or lose, as now.

## Part 5: Tests
- Friendly fire: Spirit Bolt and Land Bridge hurt your own units.
- From a fixed seed on Normal, the rival sends its first wave on time, the wave reaches the player's base, and it retreats after heavy losses.
- The rival Spiritcaller casts Spirit Bolt only with enough mana, and never at a spot where it would hit more of its own units than enemies.
- Defeat is detected exactly when the last Kin, warrior and building of a tribe is gone, and not before.
- A headless AI-versus-AI match: run the rival AI for both tribes (attacks on, Normal) from 3 fixed seeds. Each ends with a winner within 60 minutes of game time, and the result and end tick are identical on replay and in two sims in step.
- The end-of-match stats add up (for example, Kin born plus converted plus starting Kin minus deaths equals the final count).
- Speed: the AI-versus-AI match's average sim tick stays under 6 ms in Node, with both AIs thinking.
- Keep all earlier tests passing.

## Part 6: Screenshots, docs and delivery
- Take screenshots into docs/screenshots/stage-07/after/: the title screen, the zoomed-out village with the new tribe markers (beside the before shot), a rival wave arriving, the rival Spiritcaller casting, the victory screen and the defeat screen, and the recolour check for the five fixed sprites in blue (beside the before shots). Choose seeds where the fighting happens on the day side.
- Add a stage 7 entry to docs/BUILD_LOG.md, and update docs/DESIGN.md with the attack rules, the difficulty table, the defeat rule and friendly fire (on).
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- You can start a match from the title screen, choose a difficulty, and play it to a victory or defeat screen and back again.
- The Heron Clan attacks in waves that grow, with its Spiritcaller casting spells, and retreats and regroups.
- Each tribe's colour reads from far away.
- The tower, Ember Lodge, Truthsinger Lodge, Shade Lodge and Shade recolour cleanly, or the build log says exactly what still needs redrawing.
- All tests pass.
- Finish with a short summary for Elliott: the live link, what to try (each difficulty, and ?rival=off for the sandbox), the screenshots, and anything that needs Elliott's attention.
