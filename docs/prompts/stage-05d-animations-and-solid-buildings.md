# Spiritlands: Prompt 5d, polished animations and solid buildings

This update sits between stages 5c and 6. Read docs/DESIGN.md and docs/BUILD_LOG.md first. If docs/BUILD_LOG.md has no stage 5c entry, stop and tell Elliott to run prompt 5c first. The determinism rules still apply to anything in src/sim/: no floats, Math.random or Date; everything goes through the fixed-point maths, the seeded RNG and the command queue.

## Goal
When you finish:
- buildings stand straight on the planet surface with no stone ring or floor under them;
- buildings are solid, so nobody walks through them or disappears behind them;
- woodpiles are a believable size next to the Kin;
- Elliott's 11 new v4 images are in the game, the building-stage art and the people's animation sheets included;
- every animation has been reviewed frame by frame and rebuilt in code to be as smooth and polished as possible, instead of just playing the frames as drawn.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-05d-animations-and-solid-buildings.md.
- Before changing anything, take screenshots into docs/screenshots/stage-05d/before/: the village close up and from mid distance, a lodge being built, a burnt lodge, and a woodpile next to a Kin.

## Part 1: No floor under buildings
- Remove the stone pad decal and every other ground texture drawn under buildings and the Spirit Circle (the pad shader in spriteBatch, the pad sizes in entityView, the ?debug option for pads if there is one). A building's image sits on the planet surface on its own. Keep only a soft contact shadow so it doesn't float, with a constant to switch the shadow off.
- Two of the new images, lodge_site and lodge_frame, have a grey stone ring and packed earth painted around the hut. Remove it in the art pipeline: add a per-image `clearPad` option to art/manifest.json that keys out the stone ring and the bare-earth disc (grey stones and flat brown earth touching the outer edge of the drawing, found by colour plus connectivity from the outside in), leaving the poles, hides, logs and timber. Feather the new edge by a pixel. Show before and after for both images on ?debug=sprites. If the result looks chewed, keep the pad version, note it in the build log, and tell Elliott these two need a redo without the pad.
- lodge_charred has a little scorched ground around its base and smoke drawn in. Keep the scorch if it sits inside the hut's footprint; trim anything that spreads outside it.

## Part 2: Buildings are solid
- In the sim, every finished lodge, lodge site under construction, the Spirit Circle and (later) the Spear Lodge mark their footprint cells as blocked. A* treats blocked cells as walls, and the per-tick path budget stays as it is.
- Each building has one door cell just outside its footprint, on its facing side. Kin enter and leave lodges, deliver wood and pray only from that cell. The Spirit Circle gets a ring of prayer cells around its edge instead of one door.
- When a building is placed or finishes, any unit standing on its footprint is pushed to the nearest free cell (deterministically, in id order), and paths that cross the new footprint are re-planned.
- Building placement must leave a path from every door to the rest of the land: refuse a placement that would wall off another building's door or seal a region, and show the ghost red with a short reason.
- Trees and woodpiles are not walls (units may step around them as now), but no building may be placed over them.
- Draw order: sort every sprite (people, trees, piles, buildings) by depth on screen, using its base point on the ground, so a Kin in front of a lodge is drawn over it and a Kin behind it is drawn under it. Then, for any of the player's units that are hidden behind a building or tree, draw a faint tribe-coloured silhouette through it so they are never lost. Make the silhouette a constant you can turn off.
- Tests: a path never crosses a blocked cell; units route around a lodge to reach the other side; placing a lodge on top of Kin moves them out, the same way on two sims; a placement that would seal a door is refused; replay and two-sim checksums still match.

## Part 3: Woodpiles at a believable size
- Today a full pile is drawn at about 0.9 Kin heights, which reads as a mound. Scale woodpiles from the logs, not the person: a single log is about as long as a Kin is tall and about a hand thick. A full pile of 5 logs should come up to about a Kin's knee (about 0.3 Kin heights) and be about one Kin height wide, then shrink in steps as logs are taken, down to one log lying flat.
- Put the sizes in constants next to KIN_HEIGHT_MILLI and add a ?debug=scale page that draws a Kin, a Kin carrying logs, each pile size, a tree, a stump and the hut side by side on flat ground at game zoom, so the sizes can be checked by eye. Add that page to the screenshots.

## Part 4: The new art (art/raw/v4/)
All on magenta, drawn from steeply above like the rest of v4. The 8-frame sheets are 2 rows of 4 frames, about 1780 x 890.

| Id | File | What it is | Notes |
| --- | --- | --- | --- |
| lodge_site | lodge_site.png | hut foundation site | painted stone ring pad to remove (Part 1) |
| lodge_frame | lodge_frame.png | half-built hut | painted pad to remove; small smoke wisp drawn in |
| lodge_charred | lodge_charred.png | burnt hut | smoke drawn in |
| kin_carry_idle | kin_carry_idle.png | Kin standing with logs on their back | single image |
| kin_walk | kin_walk.png | Kin running, 8 frames | the background is a painted white and grey checkerboard, not magenta: flood-fill it out from the cell edges |
| kin_carry_walk | kin_carry_walk.png | Kin running with logs, 8 frames | |
| kin_chop | kin_chop.png | Kin chopping, 8 frames | dark lines are drawn between the cells |
| kin_pray | kin_pray.png | Kin kneeling in prayer, 8 frames | frame numbers 1 to 8 are painted in the cell corners |
| spiritcaller_walk | spiritcaller_walk.png | Spiritcaller walking, 8 frames | dark lines between the cells |
| spiritcaller_cast | spiritcaller_cast.png | Spiritcaller casting with the staff, 8 frames | |
| wanderer_walk | wanderer_walk.png | Wanderer running, 8 frames | dark lines between the cells |

- Building stages: a lodge being built now shows lodge_site while the ground is levelled and the first wood arrives, then lodge_frame, then lodge_s, with a short dust puff at each change. Keep the "rising out of the ground" effect from 5c only as a gentle settle on each change. A wrecked or burnt lodge shows lodge_charred after the code fire dies down. Use one shared scale and base anchor for all four hut images so the hut doesn't jump or shift between stages; line them up by the hut's base, not by the picture's edges.
- Kin carrying wood use kin_carry_walk when moving and kin_carry_idle when standing.
- Anything with no sheet yet (Kin idle, Wanderer idle, Spiritcaller idle, Spearbearer) keeps its single image and the procedural motion from 5c.

## Part 5: Review every sheet and build the best animation from it
Don't just slice the sheets and play the frames in order. Treat the frames as raw material and build the smoothest, most accurate animation code can make from them. For each sheet, in tools/ (Node, run by the art script), and with the results on ?debug=sprites:

1. **Clean.** Key out magenta (and the checkerboard on kin_walk), erase the dark cell lines and the painted frame numbers, and remove stray pixels and leftover fringe. Find each figure by its connected shape, not by cutting the cell in a fixed grid, so a pose that crosses a cell line isn't cut off.
2. **Measure.** For each frame record the figure's bounding box, its height, its foot contact point(s), its centre of mass, and for the chop and cast sheets the axe or staff tip. Write the measurements to a JSON report and print a table in the build log.
3. **Normalise.** Scale frames so the character is the same height from frame to frame (ignoring raised arms, tools and bobbing) and the same size as its idle image. Anchor every frame at the planted foot, or the midpoint of the feet, so the body doesn't slide or jitter. Match colours across frames if one frame is noticeably lighter or darker.
4. **Judge.** Score each frame for fit in the cycle: a pose that jumps (large change in limb positions next to small ones elsewhere), a duplicate, a frame facing the wrong way, a mismatched size, or a missing step in the run. Order frames by pose similarity into the best loop, drop or move frames that break the motion, and note every change in the report with the reason.
5. **Fill in.** Where the gap between two kept frames is big, add an in-between frame made in code (for example by blending or warping between the two neighbours) only if it looks clean at game size; if it smears, leave the gap and slow that step's timing instead. Never ship a frame that looks like a cross-fade ghost.
6. **Time.** Give each frame its own duration instead of one flat rate:
   - Walk and run cycles are driven by distance travelled, so feet match the ground speed and never skate. Note which frames are foot plants and tie them to the stride.
   - Chopping holds the wind-up, snaps through the swing, and plays the hit on the sim's chop tick, with a small wood-chip puff and a tiny camera-independent shake on the tree.
   - Prayer eases in when a Kin kneels, loops a slow breathing bow, and eases out when they stand.
   - Casting plays the wind-up, holds a beat at the peak, and releases the spell on the cast frame; then it blends back to idle.
7. **Blend.** Add short transitions between states (idle to walk, walk to carry, kneel and stand) so characters don't pop. Keep the small procedural extras from 5c that still help (a slight lean into turns, a squash on landing), but don't stack bobbing on top of a sheet that already bobs.
8. **Facing.** Mirror for the opposite direction with the same flip hysteresis as before, and check the mirrored version for asymmetric details (a staff that swaps hands, for example) and note them.

Write all of this as a data file per animation (frame order, durations, anchors, events) produced by the tool and loaded by the client, so it can be tuned without code changes. The sim decides what a unit is doing and when a chop or cast lands; the client only chooses frames, so animation never affects determinism.

## Part 6: Check it and finish
- ?debug=sprites shows each sheet as raw cells, cleaned frames, and the final loop playing at game size and at 4x, with its report next to it. Add a slider to scrub frames and a toggle for the raw order versus your order.
- Run all existing tests and add the Part 2 tests. Add a test that the animation data loads and every animation's frames exist in the atlas.
- Take the same screenshots again into docs/screenshots/stage-05d/after/, plus the ?debug=scale page and a short sequence of a Kin walking around a lodge (frames as images is fine). Put before and after side by side in the build log.
- Add a stage 5d entry to docs/BUILD_LOG.md: what changed, the per-sheet review (what you kept, dropped, reordered or added, and why), and any art that needs a redo, with a one-line description of what's wrong with each. Update docs/DESIGN.md (solid buildings, door cells, no pads, animation data files).
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.
