# Spiritlands: Prompt 11b, the last units, the canoe and the balloon

This update sits after stage 11 and before stage 12. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially the 9b and 9c entries (the v5 art, the blue tribe key, the per-sheet review and how animations are wired). If the build log has no stage 11 entry, it still works on top of stage 10: use the stage 9b effects and skip the stage 11 foundations and two-layer split for the Dock and Balloon Lodge, and say so in the build log. The determinism rules still apply to anything in src/sim/.

## Goal
When you finish, every unit in the game uses Elliott's v5 art with full animation sets. The Truthsinger and the Shade get their new looks. The Shieldbearer gets a better attack, and the Emberthrower gets its real dance. The Dock and Balloon Lodge stop being "Coming soon": the Dock builds canoes that carry units over water, the Balloon Lodge builds balloons that fly units over anything, and the rival uses both.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-11b-remaining-units-canoe-and-balloon.md.
- Before changing anything, take screenshots into docs/screenshots/stage-11b/before/: ?debug=anims, a Truthsinger converting, a hidden Shade, and a Dock and Balloon Lodge in ?debug=stages.

## Part 1: The new art (art/raw/v5/, tribe key blue)
Sheets are 8 frames, 4 by 2, on magenta, with no cell lines. Single pictures are on magenta.

| Id | Truthsinger (robed, carries a book) | Id | Shade (hooded) |
| --- | --- | --- | --- |
| truthsinger_idle | still, holding the book | shade_idle | still |
| truthsinger_idle_loop | standing | shade_idle_loop | crouched, waiting |
| truthsinger_walk | walking | shade_walk | walking |
| truthsinger_turn | turning round | shade_turn | turning round, crouched |
| truthsinger_attack | punching | shade_attack | striking |
| truthsinger_chant | reading aloud from the book | shade_sabotage | kneeling, setting something at a building |
| truthsinger_hurt | taking a hit, the book flies | shade_hurt | taking a hit |
| truthsinger_die | collapsing | shade_die | collapsing |
| truthsinger_ragdoll | flailing through the air | shade_ragdoll | flailing through the air |
| truthsinger_land | tumbling and getting up | shade_land | tumbling and getting up |
| truthsinger_pray | kneeling | shade_pray | kneeling |
| truthsinger_dance | dancing | shade_dance | dancing |

Also new:
- **spearbearer_attack:** a replacement Shieldbearer sword strike. It overwrites the 9c sheet of the same name.
- **emberthrower_dance:** the dance sheet 9c left a slot for.
- **boat:** one picture of a long wooden canoe with blue eye-sails at the bow and stern.
- **balloon:** one picture of a hot-air balloon with a blue and turquoise envelope and a woven basket.

What to do with the art:
- The Truthsinger and Shade sets replace their v4 pictures and sheets everywhere. That includes shade_prowl and shade_kneel: shade_walk and shade_sabotage take their place. Retire the v4 Truthsinger drum woman. Size both units to the Kin's v5 height, and give both the blue key as 9b does.
- Run every new sheet through the full 9b treatment: clean, measure, normalise, judge, reorder, in-betweens where they help, per-frame timing, blends and the report. Add them to the per-sheet table in the build log. Re-time the new Shieldbearer strike so its hit frame still lands on the sim's hit tick.
- The canoe and balloon have the blue key on their sails, envelope panels and basket cloths. Turquoise and gold stay as they are. Check both, and both units, in `?debug=sprites&tribe=0` and `&tribe=1`. Exclude anything the key marks by mistake, such as the Truthsinger's book or the Shade's skin in shadow.
- The Wanderer is still v4, because no v5 Wanderer arrived. Leave it as it is.

## Part 2: Wiring the unit animations
Wire these exactly as 9b and 9c do for the other units: turn, hurt, ragdoll, land, pray and dance.
- **Truthsinger chant:** reading from the book plays while it entrances or converts (stage 8 and 9 rules unchanged). It gets a soft glow of light rising from the pages, and the words drift towards the target as faint glyphs.
- **Truthsinger punch:** this replaces the old swat. It uses the same numbers, with the hit on the punch frame.
- **Shade, hidden:** it moves on shade_walk and waits on the crouched idle loop. Keep the existing hidden shimmer, so its own side sees it faintly and enemies don't see it at all.
- **Shade, sabotage:** shade_sabotage plays for the whole 6 s sabotage. Add a small code-drawn spark at the hands on the last frames, and when the sabotage lands, use the building fire effect.
- **Shade strike:** shade_attack, with the hit on the strike frame.
- **Emberthrower dance:** remove the stand-in sway and play emberthrower_dance at the Campfire and at Victory, with small embers rising from the hands.
- **Truthsinger and Shade:** both can pray and dance like the other warriors (9c rules).

## Part 3: The canoe (Dock)
- **Building it:** the Dock keeps its 9b placement rule (it touches the shore and has a pier over water). Remove it from COMING_SOON. Selecting a finished Dock shows **Build Canoe**, which costs 4 wood and 20 s and uses the same queue as training. A finished canoe waits at the pier. A tribe has at most 4 canoes.
- **In the sim:** a canoe is a new entity kind with tribe, hp 250, and a list of up to 6 passengers. It moves only on water nodes (height at or below sea level) at 1.3× Kin speed, using A* on the water graph with the same per-tick budget as land paths. Add it to the checksum and to fog of war, where it sees 8 cells.
- **Commands:** all of these go through the command queue with the 2-tick delay.
  - *Board:* select units and right-click your canoe. They walk to the nearest shore point beside it and climb in, up to 6.
  - *Sail:* select the canoe and right-click water or a shore. A canoe moves only with at least one passenger aboard.
  - *Unload:* right-click land with the canoe selected, or press U. The canoe sails to the nearest shore point and everyone steps off onto free land cells around it.
- **Aboard:** passengers can't fight, cast, convert or sabotage, and they can't be targeted on their own. The Spiritcaller can board, but she can't cast while aboard. Canoes block each other on water as units do on land.
- **Damage:** a canoe can be hit by anything that can hit a building: fireballs, spells, tower blades and melee from the shore. At 0 hp it sinks, and each passenger is thrown into the water. Use the existing rule for units in water if there is one. If not, a unit in deep water drowns after 2 s with a splash, and a unit in water one step from land climbs out. Friendly fire still applies.
- **Look:** the canoe lies flat on the water, turned to its heading like the stage 11 plots, and bobs gently. Draw a foam wake behind it and splashes at the paddle points while it moves. Passengers sit in a row, cropped at the hull, using their idle frame, with a short procedural paddle stroke.
  - An empty canoe rocks at the pier.
  - A sinking canoe tilts and slides under, with bubbles and floating debris, and its passengers play the ragdoll then a splash.
  - It gets a selection ring and a health bar, and shows on the minimap.

## Part 4: The balloon (Balloon Lodge)
- **Building it:** remove the Balloon Lodge from COMING_SOON. It gets **Build Balloon**, which costs 6 wood and 25 s, at most 3 a tribe. A finished balloon rests tethered beside the lodge.
- **In the sim:** a balloon is a new entity kind with tribe, hp 150, and up to 4 passengers. It flies in a straight line over land, water and buildings at 1.5× Kin speed. It ignores terrain and pathing, but not the planet edge between faces, which uses the existing topology. Add it to the checksum and to fog, where it sees 10 cells, more than anything on the ground.
- **Commands:** Board, Fly (right-click anywhere) and Unload (U, or right-click land) work like the canoe. Unloading lowers the balloon over 2 s and the passengers climb out onto free cells. If there's no free land under it, it says "Nowhere to land" and stays up.
- **Damage:** only ranged attacks can hit it in the air: Emberthrower fireballs, tower blades and targeted spells. Splash spells hit it if it's inside their area. At 0 hp it falls. Passengers play the ragdoll as they fall and the landing when they hit the ground, and take 30 fall damage. Over water they fall in and use the water rule above.
- **Look:** the balloon floats about 6 Kin heights above the ground and follows the terrain height smoothly. It sways slowly and tilts a little into its heading. There's a flickering burner glow under the envelope that brightens when it climbs, and the envelope and basket are lit by the night moon from stage 11.
  - A soft shadow on the ground beneath it shows exactly where it is.
  - Passengers show as heads above the basket rim.
  - A falling balloon sags, trails smoke and spins down.
  - It gets a selection ring on the ground under it, a health bar, and a minimap icon.
- **Depth:** draw balloons after every ground sprite, so buildings and trees never cover them.

## Part 5: The rival uses them
- **Easy:** builds neither.
- **Normal:** builds a Dock when its target has no land path from its base, or when the land path is over 3× the straight distance. It sends attack waves by canoe in loads of 6.
- **Hard:** does the same, and also builds a Balloon Lodge after its 3rd wave. It sends raids of 2 to 4 (Shades and Emberthrowers first) by balloon to drop behind the enemy's lines, aiming at lodges far from towers.
- The AI still only reads the match and issues commands, and it plays under fog. Its vehicles count as targets for the player's units and towers in the normal way.
- **Balance:** most seeds 1 to 20 are one landmass, so the results should barely move. Re-run `npm run balance`; the target is still 8 to 12 wins each and all 20 finished within 60 minutes. Add 2 island seeds to the full suite: find seeds where the two bases are on different landmasses. Both must finish within 60 minutes on Normal.

## Part 6: UI and debug
- The selection panel shows the canoe or balloon's passengers as small portraits. Clicking one unloads just that unit, if there's land.
- When units are selected, the cursor turns into a board icon over your own vehicle, and into a sail or fly icon with a vehicle selected.
- Add both vehicles to the end-screen stats (built, lost, units carried), and to the alerts ("Our canoe is sinking!", "Our balloon is falling!").
- Add the canoe and balloon to ?debug=sprites, ?debug=anims (bob, sway, sink and fall played on loop) and ?debug=fx (wake, burner, sinking, crash).

## Part 7: Tests
- **Art manifest:** the test covers every new id. Each exists, has the blue key, and each sheet has a data file whose frames exist in the atlas. The v4 Truthsinger and Shade art is no longer in the atlas.
- **Canoe:**
  - It only moves on water.
  - It needs a passenger to move, and holds at most 6.
  - Boarding and unloading put units on free land cells.
  - Sinking throws passengers into the water, and they drown or climb out by the rule.
  - A tribe can't build a 5th canoe.
- **Balloon:**
  - It flies over a mountain and a lake in a straight line.
  - Melee can't hit it, but a fireball can.
  - A falling balloon deals fall damage, and kills passengers over deep water.
  - "Nowhere to land" leaves it up.
- **Determinism:** a match with canoes and balloons, sinking and crashing, replays the same on two sims in step, and vehicles are in the checksum and fog.
- **The AI:** on an island seed, Normal builds a Dock and lands a wave by canoe, and Hard drops a balloon raid. The rivalry seeds in `npm test` give their recorded results on two sims in step. If they move, it must be because a seed now uses vehicles; say which seeds and re-record them.
- Keep all earlier tests passing, and `npm test` under 90 seconds. The island seeds go in the full suite.

## Part 8: Screenshots, docs and delivery
- Take the same screenshots again into docs/screenshots/stage-11b/after/, plus:
  - the Truthsinger and Shade in red and blue side by side;
  - a Truthsinger reading to convert;
  - a Shade sabotaging a lodge;
  - the new Shieldbearer strike;
  - Emberthrowers dancing at a Campfire;
  - a loaded canoe crossing water with its wake;
  - a canoe sinking;
  - a balloon in flight with its shadow;
  - a balloon unloading;
  - a balloon falling.
- Put before and after side by side in the build log.
- Add a stage 11b entry to docs/BUILD_LOG.md: what changed, the per-sheet review, the recolour check, the vehicle rules and numbers, the balance results, and the island seeds. Also list the art still needed:
  - the v5 Wanderer set;
  - Kin carry idle;
  - a woodpile;
  - optional canoe and balloon frames such as paddling, a burner flare and wreckage.
- Update docs/DESIGN.md with the vehicles, the new animations and the AI's use of both.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- The Truthsinger and Shade use the v5 art with every animation wired, in both tribe colours.
- The Shieldbearer has its new strike and the Emberthrower has its real dance.
- The Dock builds canoes and the Balloon Lodge builds balloons. Both carry units, can be destroyed, and are used by the rival on Normal and Hard.
- Nothing says "Coming soon" any more.
- All tests pass, and the balance sweep is in range.
- Finish with a short summary for Elliott: the live link, what to try (a canoe crossing and a balloon drop), and the art still needed.

---

Also: art/raw/v5/spear_lodge.png has been replaced with a new War Lodge picture (a thatched compound round an open training yard). Re-process it, re-measure its base and footprint, redo its foundation, ground/upright split (the yard floor is the ground layer) and its code-made site, scaffold and charred stages, check the blue tribe key on its banners and shields in both tribe colours, add a before/after screenshot to the build log, then run the tests and push to main.

---

Also: Elliott's v5 Wanderer (a wild man in furs) is now in art/raw/v5/ as wanderer_idle, wanderer_walk (running), wanderer_idle_loop, wanderer_drink (crouching and scooping water), wanderer_ragdoll, wanderer_land (tumble, roll, get up) and wanderer_die. Use it like the other v5 units:
- Replace the v4 Wanderer art everywhere and size it to the Kin's v5 height.
- Give it the full 9b sheet treatment. It has no tribe key, so check nothing on it is recoloured.
- Wire walk, idle loop, ragdoll, land and die. A turn of over 90 degrees flips it with a short squash, and a hit plays a quick knock-back tilt.
- Classic drinking, in the sim: a Wanderer whose group home is within 6 cells of water has a 1 in 5 chance (seeded RNG) at each wander step to walk to the nearest land node beside water within 6 cells. It faces the water and drinks for 4 s, then goes back to wandering. Drink ticks go in the checksum, and conversion interrupts a drink.
- In the client, play wanderer_drink with the scoop timed at the water, plus a small ripple and drips.
- Tests:
  - manifest coverage, with no tribe key;
  - a group beside a lake drinks within 60 s, and one far from water never does;
  - two sims stay in step;
  - converting a drinking Wanderer works;
  - the rivalry seeds still match. Re-record any that move and say which.
- Screenshots: wandering, drinking, thrown, and being converted.
- Update the build log and DESIGN.md, run the tests and push to main.
