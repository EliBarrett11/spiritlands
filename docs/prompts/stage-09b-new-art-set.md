# Spiritlands: Prompt 9b, Elliott's new art set (v5)

This update sits between stages 9 and 10. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially the art pipeline, the animation sheets, the building families and the recolour masks. If docs/BUILD_LOG.md has no stage 9 entry, stop and tell Elliott to run prompt 9 first. The determinism rules still apply to anything in src/sim/: no floats, Math.random or Date; every player and AI action goes through the command queue, stamped 2 ticks ahead.

## Goal
When you finish, the Kin, the Spiritcaller and every building use Elliott's new v5 art: a cleaner, brighter painted style, drawn with **blue** as the tribe colour instead of red. The Kin and Spiritcaller get full animation sets, with new moves for jumping, getting hurt, flying through the air, landing, dancing, turning, and fighting. Three new buildings arrive: the Campfire, the Dock and the Balloon Lodge. Everything is reviewed and polished in code, as in stages 5d and 5e.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-09b-new-art-set.md.
- Before changing anything, take screenshots into docs/screenshots/stage-09b/before/: the village close up and from mid distance, ?debug=anims, ?debug=stages and ?debug=scale.

## Part 1: The v5 art (art/raw/v5/)
All on magenta. The figures are drawn side-on like v4; the buildings are drawn from steeply above, showing their roofs. In-game names stay Spiritlands' own (Kin, Spiritcaller, Spear Lodge and so on); only the pictures change.

Buildings (single pictures, finished state only):

| Id | Was | Notes |
| --- | --- | --- |
| lodge | lodge_s | square thatched hut with a door: the Kin's home |
| spirit_circle | spirit_circle | ring of standing stones round a carved altar |
| tower | tower | Lookout Tower, open platform and ladder |
| spear_lodge | spear_lodge | horseshoe-shaped thatched lodge |
| truth_lodge | truth_lodge | round thatched lodge with a sacred medallion roof |
| ember_lodge | ember_lodge | square lodge with a stone fire pit and four vents in the roof |
| shade_lodge | shade_lodge | blue cloth tent |
| campfire | new | ring of stones round a burning fire |
| dock | new | boat house with a canoe inside and a pier |
| balloon_lodge | new | round hut joined to an open, walled balloon pit |

(I matched the horseshoe lodge to the Spear Lodge, the round one to the Truthsinger Lodge and the fire-pit lodge to the Ember Lodge. If Elliott meant them the other way round, the ids are the only thing to swap.)

Kin (still: kin_idle). All sheets are 8 frames, 4 by 2, with no cell lines:

| Id | Use |
| --- | --- |
| kin_idle_loop | standing |
| kin_walk | running |
| kin_carry_walk | carrying a log |
| kin_chop | chopping |
| kin_build | building (hammer) |
| kin_pray | praying |
| kin_attack | club swing (new: see Part 5) |
| kin_hurt | taking a hit |
| kin_die | collapsing |
| kin_jump | jumping |
| kin_ragdoll | flailing through the air |
| kin_land | tumbling, rolling and landing |
| kin_dance | dancing forward |
| kin_turn | turning round: front, three-quarter, side and back views |

Spiritcaller (still: spiritcaller_idle):

| Id | Use |
| --- | --- |
| spiritcaller_idle_loop | standing |
| spiritcaller_walk | walking |
| spiritcaller_turn | turning round |
| spiritcaller_pray | praying |
| spiritcaller_attack | staff strike |
| spiritcaller_hurt | taking a hit |
| spiritcaller_die | collapsing |
| spiritcaller_ragdoll | flailing through the air |
| spiritcaller_land | tumbling and landing |
| spiritcaller_dance | dancing |
| spiritcaller_cast | casting a tier 1 or 2 spell |
| spiritcaller_cast_big | casting a tier 3 or 4 spell |

- The v5 pictures replace their v4 versions everywhere. Keep the v4 files in art/raw/v4/ for anything v5 doesn't cover: the Kin carry idle, the Wanderer, the Spearbearer, Emberthrower, Truthsinger and Shade, the woodpile, trees, stump and textures, and the old site, frame and charred pictures (see Part 3).
- Resolution and scale: the same targets as before (people about 128 px tall, buildings about 320 px wide). Size the v5 Kin and Spiritcaller to the v4 heights, and check every building against the Kin on ?debug=scale. Footprints don't change.
- Building lean: these buildings are drawn from higher up than v4. Try the 55-degree lean and a more upright one, pick whichever reads as standing on the ground best from mid and far zoom, and say what you chose.

## Part 2: Blue is the new tribe key
The v5 art uses its deep blue cloth as the tribe colour. The v4 art still uses red.
- Give each image a key in art/manifest.json: `tribeKey: "red"` (v4, as now) or `tribeKey: "blue"` (v5). For blue, mark the deep royal-blue cloth and trim (hue about 215 to 235 degrees, well saturated), and grow each marked patch as stage 7 does. **Don't** mark the turquoise and teal accents (beads, gems, crystal, braziers): they stay turquoise in every tribe as the spirit colour.
- The pipeline stores marked pixels the same way whatever the key, so the shader recolours v4 and v5 art alike: the Bison Clan shows red, the Heron Clan blue.
- Check every v5 picture and sheet at `?debug=sprites&tribe=0` and `&tribe=1`. Red Bison art made from blue cloth must keep its shading and look like red cloth, not flat paint. List anything that recolours badly.

## Part 3: Building stages without stage art
v5 has finished pictures only, and the v4 site, frame and charred pictures are in a different style. So:
- **Site:** the finished picture, cut to its bottom few rows and masked to the footprint, as a low outline of posts and stones, with a few logs from the woodpile picture lying by it. Or, if that looks poor, a code-drawn outline of stakes and rope. Pick the better one.
- **Building:** the finished picture rises out of the ground as wood arrives, revealed from the bottom up behind a code-drawn scaffold of poles, with dust and wood chips.
- **Charred:** the finished picture darkened, desaturated and partly broken up in the shader (holes in the roof, scorched edges), with the 5e fire, then smoke and embers. It stays a few seconds, then collapses in dust.
- Retire the v4 site, frame and charred pictures for every building that has v5 art. Keep them on ?debug=stages under a "v4" row for comparison.
- Effects from 5e (smoke holes, braziers, flags in the wind) need their masks moved to the new pictures. Redo the `wind` boxes, chimney points and glow points for each v5 building. The Campfire's fire is live: draw its flames with the fire effect on top of the painted ones, flickering and casting a warm light at night.

## Part 4: What the new animations do
Every new sheet goes through the full stage 5d and 5e treatment: clean, measure, normalise, judge, reorder, in-betweens where they help, per-frame timing, blends and the report. Then use them:
- **Turning:** when a unit changes direction by more than 90 degrees, play the turn frames between the two facings instead of flipping on the spot. Use the turn sheet's back-facing frames when a standing unit faces away from the camera.
- **Hurt:** a short hurt play on each hit, blended back into whatever the unit was doing (it doesn't stop the sim action).
- **Thrown:** units thrown by Spirit Bolt or Whirlwind play the ragdoll sheet in the air, then the land sheet on touching down, timed to the sim's throw ticks. This replaces the 5c procedural throw for the Kin and Spiritcaller.
- **Jump:** Kin jump when their path steps up or down 2 or more height steps between nodes, timed to that step.
- **Dance:** Kin dance round a Campfire (see Part 5). At Victory, every surviving unit of the winning tribe dances.
- **Pray:** the Spiritcaller kneels to pray at her Spirit Circle when she has been standing at home with no orders for 10 s (purely visual).
- **Casting:** spiritcaller_cast for tier 1 and 2 spells, spiritcaller_cast_big for tier 3 and 4, both with their release on the sim's release tick.
- **Attack:** the Spiritcaller's staff strike uses spiritcaller_attack. The Kin's club uses kin_attack (Part 5).
- Units without v5 sheets keep what they have.

## Part 5: The new buildings and the Kin's club
Add these to the unit and building tables (constants), DESIGN.md and the Build menu:
- **Kin fight back:** Kin now carry a club. A Kin who is hit and can't flee (cornered, or no safe direction) fights back, and you can order Kin to attack: 5 damage every 1.2 s, melee. They still flee from warriors by default. The AI may use Kin as a last defence when its home is attacked and it has no warriors.
- **Campfire:** 2 by 2, 3 wood. Kin sent to it dance round it, in up to 8 spots. Each dancing Kin gives 0.2 mana a second (less than prayer's 0.3), and any of your units resting within 3 cells heal 2 health a second. Only one Campfire per tribe. The rival builds one once it has 6 huts and sends 2 to 4 idle Kin to dance.
- **Dock:** 3 by 3, must touch the shore with its pier over water, 8 wood. It does nothing yet: canoes need art. Show it in the Build menu as "Coming soon" (greyed). It can still be placed with ?debug=stages.
- **Balloon Lodge:** 4 by 2, 10 wood. The same as the Dock: "Coming soon" until balloon art exists.
- **Rebalance:** re-run the balance sweep (seeds 1 to 20, Normal) with Kin fighting back and Campfires. Keep the stage 8 target: each tribe wins 8 to 12, and all 20 end within 60 minutes. Re-record the tables.

## Part 6: Tests
- The art manifest test: every v5 id exists, has a `tribeKey`, and each sheet has a data file whose frames exist in the atlas.
- The recolour test: v5 pictures carry marked pixels in the blue cloth and none in the turquoise accents.
- Kin fighting back: a cornered Kin hits back; an ordered Kin attacks; Kin still flee when they can; exact repeatable results.
- Campfire: dance spots, mana per dancer, healing nearby, one per tribe, and the AI builds one.
- The Dock must touch water and can't be built in a normal match yet.
- Jump timing follows path steps of 2 or more (client test on the animation choice).
- The rivalry seeds give their re-recorded results on two sims in step. Keep all earlier tests passing; `npm test` stays under 90 seconds.

## Part 7: Screenshots, docs and delivery
- Take the same screenshots again into docs/screenshots/stage-09b/after/, plus: both tribes' Kin and Spiritcaller side by side in red and blue; every building in both colours; Kin dancing round a Campfire at night; a Kin thrown by a Spirit Bolt (ragdoll then landing); a hut rising behind its scaffold; and a charred hut. Put before and after side by side in the build log.
- Add a stage 9b entry to docs/BUILD_LOG.md: what changed, the per-sheet review, the building lean you chose, the recolour check, the balance tables, and a list of art Elliott could make next to finish the v5 look (with one line on what each needs).
- Update docs/DESIGN.md with the v5 art, the tribe keys, the new animations and when they play, the Kin's club, and the Campfire, Dock and Balloon Lodge.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- The Kin, Spiritcaller and every building use the v5 art, and both tribes recolour cleanly.
- Every new animation plays where Part 4 says, smoothly.
- Buildings have code-made site, building and charred stages that match the v5 style.
- Kin can fight back, and the Campfire works; the Dock and Balloon Lodge are placeholders marked "Coming soon".
- AI against AI is still close to even, and all tests pass.
- Finish with a short summary for Elliott: the live link, what to look at, and the art still needed to finish the v5 look.
