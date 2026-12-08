# Spiritlands: Prompt 5, the Spiritcaller, mana and first spells

This is prompt 5 of the Spiritlands staged build. Read docs/DESIGN.md and docs/BUILD_LOG.md first. The determinism rules still apply: no floating point, Math.random or time in src/sim/, and every player action is a command stamped 2 ticks ahead.

## Goal
When you finish, the god sandbox is complete. The game uses Elliott's new 2.5D art throughout. The tribe's leader, the Spiritcaller, walks the world and converts wild Wanderers into Kin. Kin can pray at the Spirit Circle to build mana faster. The Spiritcaller casts the first two spells: Spirit Bolt, a cyan blast that throws units back, and Land Bridge, which raises a strip of land across water.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-05-spiritcaller-and-spells.md.
- Before changing anything, take screenshots of the village close up, from mid distance and from high above into docs/screenshots/stage-05/before/.

## Part 1: Switch to the 2.5D art (art/raw/v3/)
The new art is drawn from about 45 to 55 degrees above, in a steeper 2.5D style. Every image is on a magenta background. Units are 3/4 front views. Sheets are 8 frames in a row unless noted.

| Id | File | Notes |
| --- | --- | --- |
| kin_idle | kin_idle.png | |
| kin_walk | kin_walk.png | sheet, 8 |
| kin_carry | kin_carry.png | sheet, 8 |
| kin_chop | kin_chop.png | sheet, 8 |
| kin_pray | kin_pray.png | sheet, 8; kneels and raises hands; loop the last 4 frames while praying |
| kin_death | kin_death.png | sheet, 8; frames touch, so use grid mode |
| spiritcaller_idle | spiritcaller_idle.png | |
| spiritcaller_walk | spiritcaller_walk.png | sheet, 8 |
| spiritcaller_cast | spiritcaller_cast.png | sheet, 8; frames touch, so use grid mode; the staff touches the top edge, so allow content at the edge |
| spiritcaller_death | spiritcaller_death.png | sheet, 8; frames touch, so use grid mode |
| spearbearer_idle | spearbearer_idle.png | |
| spearbearer_walk | spearbearer_walk.png | sheet, 8 |
| spearbearer_attack | spearbearer_attack.png | sheet, 4 in one row |
| spearbearer_death | spearbearer_death.png | sheet, 8; frames touch, so use grid mode |
| wanderer_idle | wanderer_idle.png | single pose; animate walking with a bob and sway in code |
| tree_spirit, tree_pine, tree_orange | tree_*.png | |
| stump | stump.png | |
| woodpile | woodpile.png | |
| spirit_circle | spirit_circle.png | |
| lodge_s, lodge_m, lodge_l | lodge_*.png | finished lodges, no pad drawn |
| lodge_site | lodge_site.png | round site, pad included |
| lodge_s_frame, lodge_m_frame, lodge_l_frame | | half built, pad included |
| lodge_s_charred, lodge_m_charred, lodge_l_charred | | burnt, some with smoke drawn in |
| spear_lodge, spear_lodge_site, spear_lodge_frame, spear_lodge_charred | | wide images, 2:1; the frame touches the side edges |

- Process them with the existing pipeline (magenta key, despill, pixel-grid downsampling, frame slicing, shared anchors), and swap every sprite in the game to v3. Keep the textures and icons as they are.
- Retire the 4c view sets, the G toggle and ?buildings=old. Each v3 building has one view, used from every angle. Keep building facing in the sim (it sets where the door is), and keep the view-choice code so extra views can be added to the manifest later. While placing, show the facing with a small door arrow on the ground under the ghost, since R no longer changes the picture.
- Remove the old v1 and v2 sprites from the atlas, but leave their raw files in the repository.

## Part 2: Camera, angle and sizes
- **Camera angle:** the art is drawn from high above, so the camera must always look down at least 40 degrees from the horizon, at every zoom level. Replace the stage 1 tilt toward the horizon with a gentle range: about 40 degrees when fully zoomed in, up to about 75 degrees when zoomed out. Right-drag can still turn the view around, but not flatten it below 40 degrees.
- **Sprites:** draw units and trees as billboards facing the camera, with the base pinned to the ground. Draw buildings leaned back about 55 degrees from upright, matching the angle the art was drawn from, instead of the 4b lean of 30 degrees. A local preview found that 55 degrees reads well at mid and far zoom from every direction, but it looked like a tilted disc when the camera was nearly level. The 40-degree camera limit fixes that, so check the closest zoom again. Keep the depth offset, contact shadow and lighting.
- **Footprints:** lodges of every size now reserve a 3 by 3 footprint, so a lodge never spills over its neighbours when it grows. Use world-size constants so lodge_s fills about 70% of the footprint, lodge_m about 85% and lodge_l about 100%. The Spear Lodge has a 4 by 2 footprint.
- **Matching stages:** the site, frame, charred and finished images of one building are drawn at slightly different sizes. Scale each stage so its main structure matches the width of the finished building, then fine-tune the constants by eye. Add ?debug=stages, which shows each building's stages side by side and blinks between them on the ground, so mismatches are easy to spot.
- **Pads:** the site, frame and charred images include a stone-edged earth pad, but the finished lodges and the Spear Lodge don't. Draw a matching pad decal in code (packed earth with a ring of flat grey stones, following the terrain) under every lodge and Spear Lodge at every stage, sized to the footprint, so the pad doesn't vanish when a lodge is finished. Use a flagstone version under the Spirit Circle.

## Part 3: The Spiritcaller
- Each tribe has one Spiritcaller. She starts beside the Spirit Circle. She has 300 health (Kin have 100), walks at about the speed of a Kin, and is selected and moved like a Kin (click, box select and right-click).
- A portrait button in the HUD and the H key select her and move the camera to her.
- If she dies, she plays her death animation and respawns at the Spirit Circle 30 seconds later (a constant), with a cyan burst. A timer in the HUD shows the time left.
- Show health bars over any unit that has taken damage.

## Part 4: Mana and prayer
- The tribe has a mana pool, stored as an integer (hundredths of mana, so there are no fractions). The cap is 1,000 mana (a constant).
- Income per second: 0.5 base, plus 0.1 for every Kin, plus another 0.3 for every Kin praying (all constants).
- New command: Pray (unit ids). Praying Kin walk to the Spirit Circle, kneel in a ring around it and play the prayer loop. They don't gather or build until given another order. Add a Pray button to the HUD that sends the selected Kin.
- The HUD shows a mana bar with the current number and the income per second.

## Part 5: Spells
- New command: CastSpell (spell id, target point). The Spiritcaller walks until the target is in range, faces it, and plays the cast animation. The spell takes effect on the release frame (the 4th frame of the cast, a constant). If the tribe doesn't have enough mana at that moment, the cast fizzles with a small puff and costs nothing.
- Each spell has a mana cost, a range and a maximum of stored charges. The spell bar shows each spell's icon, cost and how many casts the current mana covers (up to its maximum).
- Controls: Z selects Spirit Bolt and X selects Land Bridge (or click the icons). While a spell is selected, a range ring shows around the Spiritcaller and a target marker follows the cursor. Left-click casts; Esc or right-click cancels.

**Spirit Bolt** (cost 50, range 12 cells, max 4 charges, all constants)
- A glowing cyan orb flies from her staff to the target in a short arc.
- On impact, every unit within 2 cells takes up to 60 damage, less toward the edge, and is thrown outward 2 to 3 cells in an arc, landing with a small dust puff. Units of any tribe are hit, including your own, and so are Wanderers.
- A unit that reaches 0 health plays its death animation and is removed.
- Effects: a bright flash and light pulse, an expanding cyan shockwave ring on the ground, sparks, and a small camera shake.

**Land Bridge** (cost 120, range 15 cells, max 2 charges)
- Raises a strip of land 2 cells wide from the nearest shore point to the Spiritcaller, toward the target point, up to the target.
- Over about 3 seconds, the ground along the strip rises to 2 height steps above sea level, starting at the near end and rolling forward. It never lowers land that is already higher. Use the existing deterministic sculpting path, so trees, buildings and Kin react as they do to sculpting.
- Effects: a rumble, water splashes along the edges as land breaks the surface, dust, and a gentle camera shake.
- Afterwards, Kin can walk across it (pathfinding picks up the change).

## Part 6: Wanderers
- At the start, place about 24 Wanderers (a constant) in groups of 3 to 6, chosen from the match seed, on land at least 25 cells from the tribe. They belong to no tribe, have 100 health and wander slowly near where they started.
- Converting: when the Spiritcaller stands within 4 cells of a Wanderer for 3 seconds, the Wanderer joins the tribe. Show a progress ring over it while converting, then a cyan sparkle as it becomes a Kin (with Kin art) and walks home to find a lodge.
- Show the number of Wanderers left in the debug HUD.

## Part 7: Controls clean-up
- Shift+R resets the world; R only rotates the building ghost.
- Add the new keys (H, Z and X) to the on-screen help.
- The sculpting tools (1, 2 and 3) stay as a free sandbox power for now.

## Part 8: Tests
- Mana: income matches the formula over 600 ticks with a fixed number of Kin and praying Kin, and never passes the cap.
- Prayer: praying Kin reach the circle, stop working and add the extra income.
- Spirit Bolt: a scripted cast deals the expected damage and throws units the expected distance (exact integer results), kills a unit at low health, and fizzles without mana.
- Cast flow: a target out of range makes her walk into range first, and the effect lands on the release tick.
- Land Bridge: a bridge between two islands lets a Kin path from one to the other, and it never lowers existing land.
- Spiritcaller: she dies at 0 health and respawns at the Spirit Circle after 30 seconds.
- Wanderers: placement is deterministic from the seed, and conversion takes 3 seconds within 4 cells, then the unit counts as Kin.
- Determinism: a 5,000-tick run with prayer, both spells, deaths, a respawn and conversions gives identical checksums on replay and in two separate sims.
- Keep all earlier tests passing.

## Part 9: Screenshots, docs and delivery
- Take the same screenshots again into docs/screenshots/stage-05/after/, plus a 4-shot sequence of a Land Bridge rising and one of a Spirit Bolt hitting a group of Wanderers. Put them in the build log entry.
- Add a stage 5 entry to docs/BUILD_LOG.md, and update docs/DESIGN.md with the Spiritcaller, mana and spell numbers.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- The whole game uses the v3 art, the camera always looks down steeply, and lodges fit their footprints at every size and stage, with a pad under them.
- You can walk the Spiritcaller out, convert Wanderers into Kin, send Kin to pray, and watch mana climb.
- Spirit Bolt throws units with cyan effects, and Land Bridge raises walkable land across water.
- All tests pass.
- Finish with a short summary for Elliott: the live link, the screenshots, what to try, and anything that needs Elliott's attention.
