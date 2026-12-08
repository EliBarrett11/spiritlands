# Spiritlands: Prompt 4c, building views (trial)

This is a trial of the new building art. Read docs/DESIGN.md and docs/BUILD_LOG.md first. The determinism rules still apply to anything in src/sim/. Elliott wants to compare old and new in game before making the rest of the art, so the old look must stay available.

## Goal
Lodges keep a fixed facing on the planet. As the camera circles a lodge, it switches between front, right, back and left views, so it reads as a solid building planted in the land rather than a picture that turns to follow you. Lodges use separate art for each of their 3 sizes. The G key switches between the old and new looks.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-04c-building-views.md.
- This builds on prompt 4b (lean back, depth offset, footprint decal, contact shadow, lighting). If docs/BUILD_LOG.md has no stage 4b entry, stop and tell Elliott to run 4b first.
- The new art is in art/raw/buildings-v2/:
  - lodge_s_front.png, lodge_s_right.png, lodge_s_back.png (small lodge)
  - lodge_m_front.png, lodge_m_right.png, lodge_m_back.png (medium lodge)
  - lodge_l_front.png, lodge_l_right.png, lodge_l_back.png (large lodge)
  - spirit_circle_front.png (Spirit Circle, front only)
- If any file is missing, list it in your summary and keep the old art for that building.
- In the right views the doorway faces right, seen side-on. The left view is the right view mirrored. The construction stages, burning lodge, Spear Lodge and wood piles keep their old art for now. There are no footprint images yet, so keep the 4b footprint decal.

## Part 1: Art pipeline
- Add view sets to art/manifest.json: one entry per building with its views (front, right, back), and mark left as mirrored from right.
- Apply the 4b pixel-grid downsampling to the new images.
- **Alignment:** find each view's base line (the lowest row with a solid run of opaque pixels; ignore stray pixels and fringe tips) and the centre of its base. Put that point at the same anchor in every view, so switching views never makes the building hop.
- **Scale:** all views of one building use the scale factor from its front view, so its size never changes between views. The small lodge is drawn narrower in its image than the medium and large lodges, so don't size buildings by image width. Use world scale constants per building: small 1.0, medium 1.2, large 1.45, and Spirit Circle as before (all guesses to tune by eye).
- **Tribe colour:** the tribe red in this art measures about (214, 32, 26). Recolour only pixels close to that hue, with tight saturation and brightness limits, and list in the build log any other colours that got caught.
- Show every view set in the sprite check page (?debug=sprites) side by side with its mirrored left view, with the base line and anchor marked.

## Part 2: Facing in the sim
- Every building gets a facing (0 to 3, meaning the door points along one of the 4 directions of the local ground). The facing is part of the sim state and the checksum.
- PlaceBuilding carries a facing. By default the client picks the facing whose door points most toward the Spirit Circle, and R rotates the ghost a quarter turn before placing. The ghost shows the correct view for its facing.
- Lodges that already exist (including the starting lodge) get the default facing.
- The Spirit Circle has a fixed facing.

## Part 3: Choosing the view
- Each frame, project the camera direction onto the building's ground plane. Compare it with the building's facing to pick a view: front, right, back or left (mirrored right). Each view covers a 90-degree sector.
- Add 10 degrees of hysteresis on each side so a view doesn't flicker at a sector boundary. Cross-fade over about 150 ms when the view changes (with alpha testing, use a dithered fade).
- Within a sector the building still turns to face the camera around its up axis, as in 4b. The view switching is what makes it feel fixed in place.
- When the camera looks nearly straight down, keep the last view.
- Trial: the Spirit Circle has only a front view, so it uses the front view from every angle. Its art is drawn from a higher angle than the lodges (about 50 degrees), so give it its own lean-back constant.

## Part 4: Lodge sizes
- Lodge sizes 1, 2 and 3 use lodge_s, lodge_m and lodge_l art instead of scaling one sprite. Remove the old scale steps for the new look.
- Scale the 4b footprint decal and contact shadow to each size.
- When a lodge grows a size, cross-fade to the new art with a small dust puff.

## Part 5: Comparing old and new
- G switches all buildings between the old look (4b) and the new look (4c) live. ?buildings=old in the URL starts in the old look.
- Show the current look in the debug HUD.

## Part 6: Tests
- View choice: a pure function from (camera angle relative to facing, previous view) to view. Test every sector, the hysteresis at each boundary, and the straight-down case.
- Facing: placing with each facing stores it correctly, the default faces the Spirit Circle, and the replay and two-sim determinism tests still pass with facings in the checksum.
- Alignment: after processing, all views of a building share the same anchor and scale (within 1 pixel).
- Keep all earlier tests passing.

## Part 7: Screenshots, docs and delivery
- In the headless browser, circle the camera around a medium lodge in 8 steps of 45 degrees at a low angle, in both the old and new looks. Do the same for a small and a large lodge on a slope. Save them to docs/screenshots/stage-04c/ and put them side by side, old against new, in the build log entry.
- Add a stage 4c entry to docs/BUILD_LOG.md, including what to change in the art prompts if anything didn't line up (for example, if a right view's base doesn't match its front view).
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- Spinning the planet around a lodge switches cleanly between 4 views, with no hopping or size change, and the doorway always faces the same way on the ground.
- Small, medium and large lodges each use their own art.
- G switches between the old and new looks.
- All tests pass.
- Finish with a short summary for Elliott: the live link, the old versus new screenshots, what to try (spin around a lodge with G on and off), and anything that needs Elliott's attention.
