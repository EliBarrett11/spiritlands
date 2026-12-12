# Spiritlands: Prompt 11f, solid buildings (fix the morphing, floating pieces and Spirit Circle)

This update sits after stage 11e and before stage 12. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially the 11c and 11e entries and docs/notes/stage-11e-*.md. If the build log has no stage 11e entry, stop and tell Elliott to run prompt 11e first. This is client-only work: change nothing in src/sim/, and all existing tests must keep passing. No new art is needed.

## What Elliott saw, and why
Elliott played 11e. These are his notes, and the cause of each:
1. **"Buildings change and morph badly when I zoom out or rotate round them."**
   - The shape shader picks and cross-fades the four paintings per vertex by the camera's direction (`cameraWeights`, σ = 0.4 × the view gap).
   - The four paintings never agree exactly. The fitted cameras disagree by up to 15° in pitch, and the round buildings' corner views came out near ±90°.
   - So as the camera turns, the picture on a wall slides from one painting to another.
   - With the perspective game camera, the direction to each vertex also changes as you zoom, so zooming morphs it too.
2. **"The brown earth under the buildings is no longer needed and makes them look worse."** These are the stage 5d/11 foundations, which 11e refitted under every shape.
3. **"The stone circle looked too large and too flat."**
   - The 11e rules scaled the Spirit Circle so that the sim's prayer ring (2.6 to 3.6 steps) falls just outside its stones. That makes it far bigger than the Lodge.
   - Its stones and totem are also short for how they're painted.
4. **"Floating pieces way above their buildings."** These are the camera-facing cards (feather crowns, the War Lodge crest, pennants and lanterns). A card stands on one point and turns to face the camera, so from most angles it hangs off its roof or post.

## Goal
Every building becomes a solid 3D object with Elliott's paintings fixed onto it. Its picture never changes as the camera turns or zooms; only the light changes. Every part sits on the building, nothing floats, and there's no brown pad underneath. The Spirit Circle sits at a believable size next to the Lodge and stands up tall.

## Part 0: Housekeeping
- Work from the latest main and save this prompt as docs/prompts/stage-11f-solid-buildings.md.
- Before changing anything, take screenshots into docs/screenshots/stage-11f/before/:
  - The 11e village at 0°, 45°, 90° and 180°.
  - The Spirit Circle with the Lodge beside it.
  - The War Lodge and the Balloon Lodge close up.
  - **Stability strips:** for the Lodge, War Lodge, Spirit Circle and Tower, take 13 frames turning from 0° to 60° in 5° steps, then 6 frames zooming from closest to farthest at a fixed angle. Lay each set out side by side as one image.

## Part 1: Bake the paintings onto each building once (the main fix)
Replace "choose views by the camera" with a texture made once, offline, in tools/art3d.mjs (`npm run art`). Afterwards each building is an ordinary textured 3D model.

1. **UV unwrap.** Give each proxy, after subdivision, its own non-overlapping texture layout. A simple per-part chart is enough: each box face, each lathe band and each roof facet gets its own patch, packed into one 2048² atlas per building, plus a 1024² copy for Low. Leave 4 px of padding round each patch.
2. **Choose one painting per surface point, by the surface, not the camera.** For each texel:
   - Find its 3D point and normal.
   - For each of the four views, check the view sees it: the point faces that view's camera and isn't hidden from it (use a depth test against the proxy drawn from that camera).
   - Among the views that see it, score how squarely each one sees the surface: the dot of the normal and the view direction, × 0.85 for corner views so front and back paintings win ties.
   - Take the best view's colour at the exact 11e orthographic UV.
3. **Hide the seams in fixed places.** Where the best view changes, blend the two best views across a narrow band (about 3% of the building's width), fixed in object space.
   - Move seams onto natural edges where possible: a post, a box corner, a roof ridge, the edge of a banner.
   - Never put a seam through a door, window, banner or emblem. Mark those as "keep together" areas from the glow and cloth maps, and give each area its own best view whole.
4. **Fill gaps.** Texels no view sees fill from their neighbours: grow the colours outward, then blur them lightly. These are undersides, the Dock's slip and the gaps in the Balloon Lodge's ring. Never leave magenta or black.
5. **Bake every other map the same way**, from the same chosen view and band: bump, glow, cloth and the tribe-key mask. This way the glow, tribe colour and swaying cloth stay glued to the same spot too.
6. **Shader.** The shape shader becomes a plain lit, textured material: one texture read, with mipmaps and anisotropy 4 on High (keep it off on Low). Delete the camera weights, the view-B branch and the per-frame view maths. It should come out faster than 11e: write the frame times.
7. Keep the 11e relief: move vertices by the baked depth, faded to zero at outlines. Keep the bump, the light mix, night glow, tribe recolour, rise, burn, char and collapse, all reading the baked maps.
8. **Follow mode** isn't needed any more, so remove the setting. Everything is Fixed. The Campfire stops facing the camera and gets a baked texture like the rest.

**Check:** from each of the four painted cameras, a building must still look like its painting. Write the colour match per view in the build log. Above 4% on a view is fine if it's from a seam moved to an edge; say where. Elliott values a steady building over one that matches the painting perfectly at one angle.

## Part 2: No floating pieces
- **Remove the camera-facing cards.** Each card becomes geometry fixed to the building:
  - **Feather crowns and the totem headdress:** three upright quads crossed at 60° (a star), each baked from the views that see it as in Part 1. Their bottom sits inside the roof peak.
  - **Lanterns:** a short cylinder hanging from its arm, with the arm as a beam.
  - **Pennants and banners on poles:** a thin quad fixed to the pole. It can still sway from its fixed edge.
  - **The War Lodge crest:** refit it smaller, as crossed quads standing in the roof ridge.
- **Every part must touch its building.** Add a test: for every part, the gap between its lowest point and the shape below it is under 2 proxy px. For every building, nothing sits higher than the highest painted pixel in any view, plus 3%.
- Check the turntable at every 15° for anything that floats. List any you fixed in the build log.

## Part 3: The Spirit Circle
- **Size:** scale it from Elliott's art, not from the prayer ring. Its stones should reach about 1.7 steps from the centre, which makes it about 1.3 times the Lodge's width. Check this against the painting with the Lodge beside it.
  - Praying units still use the sim's prayer ring (2.6 to 3.6 steps), so they kneel in a ring around the outside of the stones.
  - Draw the existing worn prayer path on the ground there, a thin circle of pale trodden earth, not a pad.
  - Make sure no unit stands inside a stone.
- **Height:**
  - Refit the standing stones, the totem and the lantern posts with their heights tied to one shared pitch of 55°, not each view's own pitch.
  - The stones should stand about 0.9 times the Lodge's wall-and-roof height and the great totem about 1.6 times. Check this on the side turntable against the back and corner paintings.
  - Raise the relief strength for this building only (×1.5), so the carved faces and diamonds stand out.

## Part 4: No brown earth
- Turn off the foundations under finished buildings in Shapes and Relief: set `FOUNDATIONS` to false for those looks. Keep them in the Flat look, where the old pictures fade into them.
- Keep the contact shadow; it is what grounds the building now. Make it a little stronger (×1.2) and tighter (to the footprint plus 5%) so buildings don't look like they hover.
- Building sites keep their own scaffold ground as now.

## Part 5: One camera per building
11e let each view's pitch drift to its fit limit, so the paintings fight each other. Refit every proxy in tools/art3d.mjs with these rules:
- One shared pitch per building, between 50° and 60°.
- The azimuths stay free, but are kept within ±20° of 0, ±45 and 180 (the round Lodge, Truthsinger Lodge and Campfire may use ±90 as they did).
- Re-run the outline match. Accept up to 3% per view where one shared pitch costs a little.
- In the build log, compare the turntable before and after.

## Part 6: Tests
- **Stability:**
  - In the headless browser, render each building from 0° to 360° every 5°, and at three zoom distances at 0°, 45° and 135°.
  - Sample 200 fixed surface points, found by their baked texture position.
  - With lighting set to neutral, a point's colour must stay the same at every angle and zoom that sees it (within a small tolerance for filtering).
  - This test is the heart of the stage.
- **Seams:** no seam passes through a "keep together" area.
- **Gaps:** no baked texel is magenta or empty.
- **Floating parts:** the touch test from Part 2.
- **Spirit Circle:**
  - The stones are within 1.6 to 1.8 steps of the centre.
  - No praying unit's position is inside a stone.
  - Its height ratios to the Lodge are within ±15% of Part 3's targets.
- **Foundations:** none are drawn under a finished building in Shapes or Relief.
- Remove the tests for camera weights and Follow mode, and replace them with these.
- The determinism, replay and rivalry tests are unchanged and still pass. Keep `npm test` under 90 seconds.

## Part 7: Screenshots, docs and delivery
- Take the Part 0 views again into docs/screenshots/stage-11f/after/, including the stability strips. Put before and after side by side in the build log.
- Add a stage 11f entry to docs/BUILD_LOG.md: the baked atlases and their sizes, where each building's seams fell, the colour match per view, frame times against 11e, the floating parts fixed, and the Spirit Circle's new size. Update docs/DESIGN.md.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- Turning or zooming round any building, only the light changes: the picture on it stays put, like a real model.
- Nothing floats, and there's no brown pad under buildings.
- The Spirit Circle sits at a sensible size beside the Lodge, its stones and totem standing tall, with units praying round it.
- All tests pass and frame times are no worse than 11e.
- Finish with a short summary for Elliott covering:
  - the live link;
  - what to try: orbit and zoom on the Lodge, War Lodge and Spirit Circle, then at night;
  - the before and after stability strips;
  - any building that still has a weak side and what would fix it.
