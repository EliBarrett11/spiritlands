# Spiritlands: Prompt 11d, rounded, lit units from Elliott's own sheets

This update sits after stage 11c and before stage 12. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially the 9b, 11, 11b and 11c entries. If the build log has no stage 11c entry, stop and tell Elliott to run prompt 11c first. This is client-only work: change nothing in src/sim/, and all existing tests must keep passing. No new art is needed: everything comes from the unit sheets already in art/raw/v5/.

## Goal
Every unit is drawn as a softly rounded relief instead of a flat card. Each animation frame gets its own depth map, made by the art pipeline, and the frame is pushed out by it towards the camera. Units still face the camera as now, but they take the sun, moon and warm light pools from the side the light is on, cast real shadows with their true outline, and look solid next to the stage 11c 3D buildings. Elliott has seen this working in a concept (the Kin run, Spiritcaller idle, Shieldbearer run and Emberthrower idle beside the 3D Lodge, by day and by night) and wants it in the game. A setting switches it off, so the flat look stays available.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-11d-unit-relief.md.
- Before changing anything, take screenshots into docs/screenshots/stage-11d/before/: a close-up of Kin, a Shieldbearer, an Emberthrower, a Truthsinger, a Shade, a Wanderer and the Spiritcaller beside a Lodge at noon, at dusk and at night; a mixed battle at mid zoom; and ?debug=anims.

## Part 1: A depth map for every frame
- In the art pipeline, after the 9b clean, measure and normalise steps, make a depth map for each frame of every unit sheet (every animation of every unit, the Wanderer included). Save each sheet's maps as one strip beside it (art/depth/units/<sheet>.png) at about a third of the frame size, and list them in the manifest.
- The depth of a pixel is a rounded bulge from the frame's own silhouette plus a little detail from the picture:
  - bulge = square root of (distance to the silhouette edge ÷ the 98th percentile of that distance in the frame), so thin limbs, staffs and spears stay thin and the body is rounded;
  - detail = brightness blurred by about 2 px minus brightness blurred by about 10 px (in normalised frame pixels), so belts, armour edges, shields and faces stand out a little;
  - depth = clamp(0.9 × bulge + 0.6 × detail, 0, 1.2), zero outside the silhouette, then blurred by about 1/120 of the frame size and stored 0 to 1.
- Use only each frame's main shape (ignore stray specks), and work on the normalised frames, so a unit's depth doesn't jump between frames.
- If Elliott puts a hand-made strip at art/raw/depth/units/<sheet>.png (white near, black far, same layout as the sheet), use it instead. Note this in DESIGN.md.
- Show the depth strips under each sheet on ?debug=anims, with a toggle to see each frame as relief on a turntable under a moving light.

## Part 2: Drawing units as relief
- Replace each unit's flat quad with a grid in the same place and size (about 40 by 40 cells close up). In the vertex shader, sample the frame's depth and push the vertex towards the camera by depth × UNIT_RELIEF (start at 0.17 of the frame height). The texture position never changes, so from straight on a unit looks exactly as now.
- Keep everything units do now: facing the camera with the 4b lean, mirroring for direction (flip the normals with the mirror so light still comes from the right side), the 9b frame timing and blends, tribe-key recolour, selection rings, hit flashes, hidden-Shade shimmer, the 5d silhouettes of hidden own units, ragdoll spin and fall.
- Lighting: compute normals from the depth (in the shader, from neighbouring depth samples) and light units with the same sun, moon, ambient and stage 11 light pools as the 11c buildings, using the same gentle mix so Elliott's painted shading stays in charge: lit colour = picture × mix(1, lighting, UNIT_LIGHT_MIX), starting at 0.5. At noon from the default camera a unit should look almost like its flat frame. Keep the stage 11 moonlit rim light at night.
- Shadows: units cast shadows with their real outline, using a depth material that applies the same push and the same alpha test. Units don't need to receive shadows from themselves.
- Keep it fast: draw units of one sheet as one instanced mesh with per-instance frame, mirror and tribe, and drop to a coarser grid (about 16 by 16) at mid zoom and the flat quad far away, with a short dithered fade between them. A 300-unit battle must keep 60 fps on a mid-range laptop at High; write frame times with relief on and off in the build log.

## Part 3: Switching
- Add a "Unit relief" setting (remembered), on by default, and `?unitrelief=0` in the URL to start with it off. Show it in the debug HUD and add a debug toggle for the relief amount.

## Part 4: Tests
- Every frame of every unit sheet in the manifest has a depth strip of the right size, and every depth is zero outside the frame's silhouette.
- Relief never changes a vertex's texture position; mirroring a unit flips its normals' sideways part.
- In the headless browser, a unit rendered straight on with relief on matches its flat frame to within 2% of pixels with lighting set to neutral. Write the scores in the build log.
- The setting and URL switch relief on and off.
- The determinism, replay and rivalry tests are unchanged and still pass (this is client-only). Keep `npm test` under 90 seconds.

## Part 5: Screenshots, docs and delivery
- Take the Part 0 views again into docs/screenshots/stage-11d/after/, plus each unit on ?debug=anims as a relief turntable, and put before and after side by side in the build log.
- Add a stage 11d entry to docs/BUILD_LOG.md: how the depth maps are made, the relief and light settings, the frame times, and any sheet whose depth looked wrong (for example a staff or spear that came out too fat, or an arm in front of the body that merged with it), where a hand-made strip would help. Update docs/DESIGN.md.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- Every unit and every animation is a lit, rounded relief that looks like Elliott's art from the default camera, catches sun, moon and firelight from the right side, and casts its real shadow.
- Far away, units fall back to flat frames smoothly, and a 300-unit battle stays smooth.
- The Unit relief setting switches it live.
- All tests pass.
- Finish with a short summary for Elliott: the live link, what to try (zoom in on a group beside a Lodge, then move to dusk and night, and switch Unit relief off and on), the screenshots, and anything that needs his attention.
