# Spiritlands: Prompt 5e, new units and buildings, polished animations and building effects

This update sits between stages 5d and 6. Read docs/DESIGN.md and docs/BUILD_LOG.md first (especially the stage 5d per-sheet review). If docs/BUILD_LOG.md has no stage 5d entry, stop and tell Elliott to run prompt 5d first. The determinism rules still apply to anything in src/sim/: no floats, Math.random or Date; every player action goes through the command queue, stamped 2 ticks ahead.

## Goal
When you finish:
- woodpiles use the v4 woodpile picture again, never taller than a Kin;
- the four unit lodges (Spear Lodge, Ember Lodge, Truthsinger Lodge, Shade Lodge) and the Lookout Tower can be built, with their site, frame, finished and charred art;
- each unit lodge trains its unit (Spearbearer, Emberthrower, Truthsinger, Shade), who can be selected and moved, with their own animations;
- every sheet, old and new, has been reviewed again and plays as smoothly as code can make it;
- buildings come alive with effects: fire, smoke, embers, flags and pennants in the wind, glowing braziers, and more.

Fighting, the units' special powers and the rival tribe are not part of this update. They come in prompt 6 and later.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-05e-units-buildings-and-effects.md.
- Before changing anything, take screenshots into docs/screenshots/stage-05e/before/: the village close up and from mid distance, a woodpile next to a Kin, and ?debug=scale.

## Part 1: The woodpile picture comes back
- Stage 5d replaced the woodpile picture with piles drawn in code. Elliott prefers the picture: go back to art/raw/v4/woodpile.png for every pile.
- Size it from the Kin: a full pile (5 logs) is at most about 0.6 Kin heights tall on screen and never taller than a Kin, measured from the pile's base to the top of the drawn logs (not the picture's box). Smaller piles shrink in steps down to about 0.35 Kin heights for 1 log, keeping the picture's shape. If shrinking looks wrong, crop or thin the picture instead, and say what you did.
- Keep the 5d footprint rules for piles. Update ?debug=scale to show the picture piles, and check it by eye next to a Kin, a carrying Kin and the hut.

## Part 2: The new art (art/raw/v4/)
All on magenta and drawn from steeply above, like the rest of v4, unless the notes say otherwise. Single pictures are standing (idle) poses.

Buildings:

| Building | Finished | Site | Frame | Charred |
| --- | --- | --- | --- | --- |
| Spear Lodge | spear_lodge | spear_lodge_site | spear_lodge_frame | spear_lodge_charred |
| Ember Lodge | ember_lodge | missing: use ember_lodge_frame for the site stage too, drawn lower in the ground | ember_lodge_frame | ember_lodge_charred |
| Truthsinger Lodge | truth_lodge | truth_lodge_site | truth_lodge_frame | truth_lodge_charred |
| Shade Lodge | shade_lodge | shade_lodge_site | shade_lodge_frame | shade_lodge_charred |
| Lookout Tower | tower | tower_site | tower_frame | missing: use the code fire and collapse, no charred picture |

- Sites have painted ground (earth floors, stone rings, grass edges), as do some frames. As 5d found with the hut, a site's painted floor *is* the site, so ship sites as drawn. For frames and finished buildings, try `clearPad` on any painted ground that spreads past the footprint, and keep the drawn version wherever clearing eats the building. List what you did per image.
- The finished Spear Lodge, Ember Lodge and charred pictures have smoke drawn in. Trim smoke beyond the footprint, as 5d did, and let the code effects in Part 5 take over.
- Use one shared scale and base anchor for all the stages of each building, lined up by the building's base, so it doesn't jump or shift between stages. The tower is tall and narrow: anchor it at the foot of its legs and check it doesn't lean oddly at 55 degrees (stand it more upright if it does, and say so).

People:

| Who | Standing | Idle loop | Action | Death |
| --- | --- | --- | --- | --- |
| Kin | kin_idle (existing) | kin_idle_loop (8) | kin_build (6, kneeling stoneworker with a hammer: use it for building) | kin_die (6) |
| Spiritcaller | spiritcaller_idle (existing) | spiritcaller_idle_loop (8) | spiritcaller_cast (existing) | spiritcaller_die (6) |
| Spearbearer | spearbearer_idle | spearbearer_idle_loop (8) | spearbearer_attack (6 in one row; a real transparent background, not magenta) | spearbearer_die (6) |
| Emberthrower | emberthrower_idle | emberthrower_idle_loop (8) | emberthrower_throw (6) | emberthrower_die (6) |
| Truthsinger | truthsinger_idle | truthsinger_idle_loop (8, drumming) | truthsinger_chant (6, drum ritual) | truthsinger_die (6) |
| Shade | shade_idle | shade_prowl (8, crouched stalking) | shade_kneel (6, kneels to set something on the ground) | missing: use the 5c procedural death |

- Sheet layouts: the 8-frame sheets are 4 columns by 2 rows with thin white lines between cells; the 6-frame sheets are 3 columns by 2 rows with thin dark lines; spearbearer_attack is 6 in a row. Find the figures by shape, as 5d does.
- None of the new units has a walk sheet yet. Walk them with the 5c procedural motion from their standing picture, timed by distance, until walk sheets arrive. Use shade_prowl for the Shade's slow movement if it reads better than the procedural walk.
- The Spiritcaller's idle loop and death sheet don't show the cyan glow on her staff crystal that her standing picture has. Add the glow (and a soft pulse) in code so she matches.
- The Kin idle loop and Spiritcaller idle loop replace the single-image idles for those two. Idle loops play at a slow, varied pace: give each unit a random start frame and a small speed difference (client-side only) so a crowd doesn't move in step.
- Deaths: play the sheet once, hold the last frame, then fade the body after a few seconds. In this update deaths are only seen when a unit drowns, is hit by a Spirit Bolt, or on the showcase page.

## Part 3: Building and training (no combat yet)
- Add the new buildings to the Build tool, each with its cost and a hint saying what it trains or does. Footprints and costs (constants in one table):
  - Spear Lodge: 4 by 2, 8 wood. Trains a Spearbearer.
  - Ember Lodge: 3 by 3, 10 wood. Trains an Emberthrower.
  - Truthsinger Lodge: 3 by 3, 10 wood. Trains a Truthsinger.
  - Shade Lodge: 4 by 3, 8 wood. Trains a Shade.
  - Lookout Tower: 2 by 2, 4 wood. Does nothing yet beyond standing there; later, a unit inside it will see and shoot further.
- They follow the 5d rules: solid footprint, one door cell on the facing side, built through site, frame and finished stages by Kin using kin_build, a dust puff at each change, and the same placement checks.
- Select a finished unit lodge to see a Train button with its cost: 1 Kin plus 3 wood and 15 seconds for a Spearbearer or Shade, 1 Kin plus 4 wood and 20 seconds for an Emberthrower or Truthsinger. Up to 5 can be queued. A Kin walks in, and the new unit walks out of the door. Show a progress bar and the queue count over the lodge. New command: Train (building id, count).
- Trained units can be selected and moved like the Spiritcaller, and stand guard where they are told. Health is stored now so prompt 6 can use it: Kin 100, Spearbearer 200, Emberthrower 150, Truthsinger 120, Shade 120, Spiritcaller 300; lodges 300, unit lodges 400, tower 250.
- For testing the actions, add a debug key (only with ?debug=anims) that makes the selected units play their action animation on the spot.
- Wrecking: sculpting under any of the new buildings wrecks it the same way as a hut, and it shows its charred picture (or, for the tower, burns and collapses in code).

## Part 4: Review every animation again and polish it
Run every sheet, old and new, through the 5d pipeline in tools/anim-sheets.mjs, and go further than 5d did. 5d kept the drawn frame order for every sheet and added no in-betweens. This time, for each sheet:
1. Clean: key out the background, erase cell lines and painted numbers, remove fringe and stray pixels.
2. Measure and normalise: same height and size as the unit's standing picture, anchored at the feet, with matched colours.
3. Judge each frame: look for jumps, duplicates, size changes, a frame that breaks the motion, and figures that drift sideways within the cell. Fix drift by re-anchoring, and reorder or drop frames where it makes the motion better; explain each change.
4. In-betweens: where a step is clearly bigger than its neighbours, try a code in-between (a warp between the two frames, not a cross-fade). Keep it only if it looks clean at game size and at 4x; otherwise retime that step.
5. Timing per frame:
   - Idle loops: slow and breathing, with holds on the calm frames; ping-pong a loop if its last frame doesn't flow back into its first.
   - Attacks and throws: a clear wind-up, a fast strike, the hit or release on one frame (Spearbearer thrust, Emberthrower release with a fireball spawned at the hand), then a recover.
   - The Truthsinger chant: steady drum beats, with a soft ring of light on each beat.
   - Kin building: the hammer hits on a beat with a few stone chips and a puff of dust.
   - Deaths: a fast first fall, a slower settle, then a hold.
6. Blends between states (idle, walk, action, death) without pops, and no procedural bob stacked on a sheet that already moves.
7. Mirroring: note anything that swaps hands when mirrored (spears, shields, staffs, drums).
8. Write the data files as 5d does, and update report.json and the per-sheet table in the build log, including the 5d sheets you changed this time.

## Part 5: Building effects
Client-side only, so nothing here touches the sim. Make every building feel alive, using pooled GPU particles and small shader effects, all scaled by the High/Low quality setting:
- **Fire:** burning buildings get layered flames (flickering billboards plus sparks), rising embers, heat shimmer on High, and a warm flickering light on the ground and nearby sprites. Fire grows as health drops and dies down to glowing embers on charred buildings.
- **Smoke:** soft, wind-drifted smoke that grows and fades, from chimneys and smoke holes on finished lodges (a thin wisp), from charred ruins (thick, then thinning over time), and puffs of dust at each building stage.
- **Wind:** flags and pennants (the Spear Lodge's banner, the tower's pennant, feathers on crowns and posts) wave using a vertex or UV wave masked to those parts of the picture. Find the masks by colour and position in the art pipeline, and tune them on ?debug=fx. A single wind direction and gust strength drives flags, smoke and tree sway together, changing slowly over time.
- **Glows:** turquoise braziers and crystals (Truthsinger Lodge, Spirit Circle, the Spiritcaller's staff) get a soft pulsing glow and a few floating motes. The Ember Lodge's flame pots and the fire in its roof flicker. At night, lit doorways glow warmly.
- **Building life:** a small puff and a door-flap move when someone enters or leaves, and sparks fly from the Ember Lodge's roof now and then.
- Add ?debug=fx: every building in each state on flat ground, with sliders for wind strength and direction, a time-of-day slider, and toggles for each effect.
- Keep frame time in check: list the particle counts and their cost at High and Low in the build log.

## Part 6: Showcase, tests and finishing
- Add ?debug=anims: every unit in a row on flat ground playing idle, walk, action and death in turn, with buttons to play each, a speed slider, and the raw-order/my-order toggle.
- Tests: each building's cost, footprint, door and stages; training cost, time, queue and spawn at the door; deterministic replay and two-sim checksums with all buildings and training running; every animation data file loads and its frames exist in the atlas. Keep all earlier tests passing.
- Take the same screenshots again into docs/screenshots/stage-05e/after/, plus a village with every building, a burning building, ?debug=fx, ?debug=anims and ?debug=scale. Put before and after side by side in the build log.
- Add a stage 5e entry to docs/BUILD_LOG.md: what changed, the per-sheet review, the effects, and any art that needs a redo (one line each, saying what's wrong). Update docs/DESIGN.md with the buildings, units, costs and health.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.
