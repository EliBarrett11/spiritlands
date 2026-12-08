# Spiritlands: Prompt 4b, grounded buildings, crisp Kin and small wood piles

This is a fix-up prompt after stage 4. Read docs/DESIGN.md and docs/BUILD_LOG.md first. The determinism rules still apply to anything in src/sim/.

Elliott played stage 4 and gave three pieces of feedback:
1. Buildings don't sit on the ground. They look like flat 2D pictures instead of being part of the 3D land, as they are in classic god games.
2. Kin look slightly out of focus, and their walk animation looks odd.
3. The wood pile is far too large. Kin should leave lots of little wood piles scattered around their base instead.

## Part 0: Housekeeping and before shots
- Work from the latest main. Save this prompt as docs/prompts/stage-04b-visual-fixes.md.
- Before changing anything, take the same set of screenshots in the headless browser: a close view of a lodge on a slope, a close view of 3 walking Kin, a mid view of the whole village, and a high, nearly top-down view of the village. Save them to docs/screenshots/stage-04b/before/.

## Part 1: Buildings that sit on the land
Buildings, the Spirit Circle and trees must look planted in the ground. Do all of the following for buildings and the Spirit Circle, and the shadow and depth parts for trees too.
- **No camera tipping for buildings.** Buildings turn only around their up axis (the surface normal). They must never tip toward the camera the way unit sprites do from above.
- **Lean back to match the art.** The building art is drawn from about 30 degrees above. Lean each building quad back from the camera by that angle (a constant to tune by eye), so the drawn base of the building lines up with the ground instead of standing up like a playing card.
- **Pin the base.** Each building's anchor is the bottom of its drawn base. Put that exactly on the levelled ground, so nothing floats or sinks.
- **Correct depth against terrain.** Write depth so each building's pixels test against the terrain as if the building were solid where it stands. Use a depth offset toward the camera based on height in the sprite, or a similar approach. A hill behind a lodge must never cut into the lodge, and a hill in front must still hide it.
- **Ground footprint decal.** Under every building, project a flat ground decal onto the terrain that follows the land: a patch of packed earth with a soft edge, a little larger than the footprint. Under-construction sites already use lodge_foundation art; for finished buildings, make the decal from the earth texture with a soft stone rim.
- **Contact shadow.** Add a soft dark ambient-occlusion ring hugging the base, plus the sloped shadow from stage 4, so the building looks heavy.
- **Light it like the land.** Tint building and tree sprites by the same sun and ambient light as the terrain at their position, so they darken at night and match the ground.
- Add a debug toggle (key G) that switches between the old and new building look, for comparison.

## Part 2: Crisp Kin
Find out where the blur comes from and fix it at each step.
- **Art pipeline.** The source art is AI-made "pixel art" whose pixels are really blocks of about 4 to 8 screen pixels, so smooth downscaling blurs it. In tools/process-art.mjs, detect each image's effective pixel block size and downsample by sampling block centres (or the most common colour in each block), so the output is true 1:1 pixel art. Then choose the final unit height as a whole multiple of that grid, near 48 to 64 pixels. Re-run npm run art and commit the output.
- **Texture sampling.** Use nearest-neighbour filtering for magnification on the sprite atlas. For minification, use nearest-mipmap or no mipmaps, whichever looks sharper at mid zoom. Pad every frame in the atlas by 2 pixels with edge colour so neighbours never bleed.
- **Edges.** Keep alpha testing (no soft alpha), and make sure there are no dark or pink fringes from premultiplied alpha.
- **Optional pixel snap.** At close zoom, round each sprite's screen position to whole screen pixels after interpolation, to stop shimmering.

## Part 3: Better walking
- **Tie animation to movement.** The walk animation's speed must match ground speed, so feet don't slide or run in place. Measure the stride in the art (how far the feet travel in one cycle) and advance frames by distance walked, not by time. Idle Kin use the idle sprite with a slight breathing bob, never a frozen walk frame.
- **Check frame order.** Play each walk sheet in the sprite check page, and fix any frame that is out of order or doubled (adjust the manifest if needed).
- **No flicker when flipping.** Units flip to face left or right by their screen-space direction. Add hysteresis, so a Kin walking almost straight toward or away from the camera doesn't flip back and forth every frame.
- **Smooth turns.** Smooth the path corners slightly in the client's interpolation (visual only), so Kin don't snap direction at every grid point.

## Part 4: Little wood piles around the base
Replace the single big wood pile with many small ones.
- In the sim, wood lives in small piles. Each pile holds up to 5 logs (a constant). The tribe's wood count is the total across all piles.
- A Kin carrying a log drops it on the nearest pile with room within a radius of the Spirit Circle and lodges. If there isn't one, the Kin starts a new pile on the nearest free, flat, dry spot in a ring around the base. Choose spots deterministically, keep a small gap between piles, and keep them off building footprints and doorways.
- Builders take logs from the nearest piles to their site. A pile with no logs left disappears.
- Draw piles small: about Kin height at full (5 logs). Show 1 to 5 logs by scaling in steps, or by drawing 1 to 3 small woodpile sprites together. Keep the +1 log effect.
- If sculpting sinks a pile under water, its logs are lost.
- Existing stage 4 rules for hauling and construction keep working with many piles.
- Starting wood: the tribe begins with 2 small piles of 5 logs each near the Spirit Circle.

## Part 5: Tests
- Wood: logs are never created or lost by moving between piles. The tribe total always equals the sum of the piles. Pile placement is deterministic, and piles never sit on footprints or in water. Builders draw from several piles correctly.
- Determinism: the 5,000-tick replay and two-sim tests still pass with the new pile system.
- Art pipeline: a test image made of 6 by 6 pixel blocks comes out as exact 1-pixel blocks with no blended colours.
- Keep all earlier tests passing.

## Part 6: After shots, docs and delivery
- Take the same screenshots again into docs/screenshots/stage-04b/after/, and put the before and after images side by side in the build log entry.
- Add a stage 4b entry to docs/BUILD_LOG.md that says what caused the blur and the odd walk, and what fixed them.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- Lodges and the Spirit Circle look planted: footprint, contact shadow, correct depth on slopes, and no camera tipping.
- Kin are crisp at every zoom level, and their feet don't slide when they walk.
- The base is ringed with small wood piles that fill and empty as Kin gather and build.
- All tests pass.
- Finish with a short summary for Elliott: the live link, the before and after screenshots, what to try, and anything that needs Elliott's attention.
