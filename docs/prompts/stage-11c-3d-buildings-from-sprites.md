# Spiritlands: Prompt 11c, 3D buildings from Elliott's own sprites (trial)

This update sits after stage 11b and before stage 12. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially the 4c, 5b, 9b, 11 and 11b entries. If the build log has no stage 11b entry, stop and tell Elliott to run prompt 11b first. This is client-only work: change nothing in src/sim/, and all existing tests must keep passing. Elliott turned down separately made 3D models in stage 5b, so everything here must come from his own 2D pictures: the v5 fronts, plus the new back views in art/raw/v5/ (<id>_back.png). The current flat look stays available, so he can compare before deciding.

## Goal
Each finished building is drawn as a simple, low-poly 3D shape with Elliott's own picture projected onto it from the angle it was painted at. From the default camera it looks exactly like his painting. When the camera turns, it now has real depth, takes the sun and moon light, casts and receives shadows, and hides units behind it properly. Trees (and any building without a shape yet) get a cheaper "depth relief": the picture pushed out into 3D by a depth map. A setting switches between Flat, Relief and Shapes. On top of that come five upgrades Elliott has seen in a concept and approved: back views, depth relief on the shapes, light detail from the art, living layers (swaying banners, smoke, night glow), and soft contact shadows.

Elliott has seen two concepts of this working: the v5 Lodge and War Lodge, then the Lodge in a game-like scene with all five upgrades. Its source (index.html and prep.py) is in the project files, not the repo, so you may not see it; the rules below are enough.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-11c-3d-buildings-from-sprites.md.
- The back pictures are in art/raw/v5/: lodge_back, truth_lodge_back, tower_back, shade_lodge_back, dock_back and balloon_lodge_back (.png, magenta background, same canvas size as each front). If none of them are there, stop and tell Elliott they need to be added first. Run them through the same cleaning, pixel-grid and tribe-key steps as the fronts, and show each front and back side by side on ?debug=sprites.
- Before changing anything, take screenshots into docs/screenshots/stage-11c/before/: a village with every building type at the default angle, the same village after turning the camera 45 degrees and 90 degrees, the same at the 40 degree tilt limit, a forest close up, and units walking behind the Spirit Circle and the War Lodge.

## Part 1: How the projection works
- The building pictures are painted as if seen by an orthographic camera looking down at about 55 degrees (the Spirit Circle about 50 degrees; measure it and keep one view angle constant per building in art/manifest.json).
- Each building gets a "proxy": a handful of boxes, prisms, cylinders, cones and flat quads, in the building's local space, measured in pixels of the raw picture (x to the right, y up, z towards the painted viewer, origin at the centre of the footprint on the ground).
- Every proxy vertex gets its texture position by projecting it with that painted camera: screen up = y·cos(θ) − z·sin(θ), u = (x + anchorX) / width, v = 1 − (anchorRow − screen up) / height. Because the projection is orthographic it is linear, so these per-vertex UVs are exact and no special shader is needed. Work out the anchor from the 4c base line and anchor, so the raw picture and the processed sprite agree.
- The result: seen from the painted angle, the proxy shows the picture pixel for pixel, however rough the proxy is. The proxy only has to be close for the 3D to look right when the camera moves.
- **Back views:** a back picture is painted the same way from the opposite side, so its camera is the front camera turned 180 degrees about the building's up axis. Rotate a vertex by 180 degrees, then project it exactly as above. Measure each back picture's base line and anchor on its own (4c method) and line it up with the front, so the building never hops or changes size between views. Check its width against the front; if it differs by more than 2%, scale it to match and note it in the build log.
- Use the same processed texture, the same tribe-key recolour and the same pixel-art filtering as the flat sprite. Alpha-test the picture's transparent pixels, so a slightly too big proxy doesn't matter.

## Part 2: A shape for every building
- Put each proxy in art/proxies/<building>.json: a short list of parts, for example `{ "box": [x0, x1, y0, y1, z0, z1] }`, `{ "roof": { "base": half, "top": half, "y0": .., "y1": .. } }`, `{ "cylinder": .. }`, `{ "quad": .. }`. Keep each to about 3 to 12 parts. Write a small loader that turns them into one merged geometry per building.
- Fit each proxy on a new debug page, ?debug=proxies: for each building, show the flat sprite and the proxy rendered from the painted camera side by side and as a difference image, with the proxy's wireframe over the picture, plus a turntable with the sun moving. Tune until the difference at the painted angle is close to zero and the turntable looks solid.
- Starting shapes. These are guesses; check them against the pictures:
  - **Lodge:** the concept already fits this one. In raw pixels of the 1254 picture, with x centre 627 and the ground reference at row 806: walls a box ±395 wide and deep, 0 to 470 high; an overhanging thatch skirt ±452, 470 to 562 high; a hip roof from ±452 at 562 up to ±140 at 652, with a flat top; and the lantern a box ±130, 600 to 722 high. The Lodge back picture has no lantern, so the lantern always uses the front picture (Part 3).
  - **War Lodge:** the open yard as a ground-level quad, the back hall as a box with a gabled roof, two side wings as boxes with sloping roofs, and the front fence as low boxes with taller gate posts.
  - **Ember Lodge:** like the Lodge, with a short cylinder for the round chimney ring in the middle of the roof.
  - **Shade Lodge:** a low box with a tent-shaped pyramid roof.
  - **Truth Lodge:** a cylinder for the round walls and a low cone or dome for the roof.
  - **Balloon Lodge:** a round hut (cylinder and cone) and an open round pen (a ring wall with a floor quad), side by side.
  - **Tower:** four thin legs, a platform box with a low railing, and the ladder as a flat quad.
  - **Dock:** a long boathouse (box and gabled roof) and the pier as a sloping quad down to the water.
  - **Campfire:** a low ring for the stones and a few log boxes. The flames stay as the stage 11 particle effect.
  - **Spirit Circle:** a ground disc, a ring of thin cylinders where the totems stand, and the fire bowl.
- Use the same proxy for the burning and charred looks of a building where those are made from its finished picture. Building sites and frames keep their flat sprites in this trial.

## Part 3: Buildings on the planet
- Place each proxy as stage 5b placed its models: at the lowest ground under the footprint, up axis along the ground normal, sized to the same footprint as the sprite (reuse the per-building world scale constants).
- What happens when the camera turns away from the painted view needs a choice, so build both and let Elliott compare:
  - **Follow:** the building turns on its up axis to stay within 35 degrees of its painted view, like a lazy version of the old face-the-camera rule. Inside that range you see real depth and parallax; beyond it, the building turns with you, so the unpainted back is never seen.
  - **Fixed:** the building keeps its sim facing on the planet, like the 4c lodges, and you can walk the camera all the way round it. Each proxy face picks its picture by which way it faces:
    - Faces towards the front, and flat tops (roofs' flat caps, yards, piers): the front picture.
    - Faces towards the back: the back picture, through the back camera.
    - Side faces: there are no side pictures, so they borrow the back picture's wall and roof. Turn the face 90 degrees about the up axis so it faces the back camera, then project it with the back picture. The back usually has no door, so this gives plain, believable sides.
    - A proxy part the back picture doesn't show (such as the Lodge's roof lantern) uses the front picture on every side, turned the same way.
    - Buildings with no back picture use the front picture turned 180 degrees for their back and sides. That suits the nearly symmetric Spirit Circle and Campfire. The War Lodge and Ember Lodge backs are being redrawn; until art/raw/v5/spear_lodge_back.png and ember_lodge_back.png exist, those two stay in Follow mode.
  - Default: Fixed for every building that has a back picture, plus the Spirit Circle and Campfire; Follow for the rest. The setting in Part 6 can force either for all buildings.
- Lighting: light the picture gently so Elliott's painted shading stays in charge: lit colour = picture × mix(1, lighting, BUILDING_LIGHT_MIX), starting at 0.5. At noon from the default view it must look like the flat sprite. Keep the stage 11 night look, moon light and warm light pools.
- Shadows: proxies cast and receive shadows, using a depth material that alpha-tests the same picture, so the shadow has the building's real outline.
- Depth: proxies write to the depth buffer, so units behind a building are hidden by its real shape. In Shapes mode the stage 11 ground and upright layer split is not used for that building (the proxy's flat parts are its ground layer). Keep the stage 11 foundations under each building and the own-unit silhouettes for hidden units.
- Clicking and hovering hit the proxy (raycast or its bounding box). The placement ghost stays a flat sprite.
- Draw each building type as one InstancedMesh.

## Part 3b: The five upgrades
Each has a constant and a debug toggle so Elliott can compare, and all are client-only.
1. **Back views:** as Part 3 Fixed mode.
2. **Relief on the shapes:** subdivide each proxy face into a grid (about 16 to 24 cells a side for big faces, 6 to 8 for small ones). Move each grid vertex along the direction of the camera that face is projected from, by a relief value from the picture, so its texture position doesn't change and the painted view stays exact. The relief value is a band-pass of the picture's brightness (blur radius about 2.5 px minus blur radius about 16 px, raw pixels), so thatch tiers, posts and banding stand out. Fade it to zero at each face's edges so faces still meet cleanly. Start at an amplitude of 30 raw pixels. The pipeline makes these maps itself (art/depth/<id>_relief.png and <id>_back_relief.png); no hand-made depth map is needed.
3. **Light detail:** a bump map from each picture's brightness (lightly blurred), on the same texture positions, so a low sun or the moon picks out straw, bark and weave. Start at a modest strength and tune it so noon from the default view still looks like the flat sprite.
4. **Living layers:** a per-building list in art/manifest.json of things that move or glow, made from the pictures themselves:
   - **Cut-out cloth:** door banners and hanging cloths are cut out of the picture by colour inside a given rectangle, and the hole behind is filled with the dark doorway colour. Each becomes its own small grid in front of its wall, swaying gently from its top edge, with stronger gusts now and then. The Lodge's door banner is about x 543 to 724, rows 910 to 1044 of the 1254 picture. Find the others (War Lodge, Truth Lodge, Ember Lodge and Shade Lodge banners, the Shade Lodge's tent flaps) on ?debug=proxies.
   - **Smoke:** soft, slow smoke from chimneys, roof lanterns and the Ember Lodge's chimney ring, using the stage 11 effects engine, drifting with the wind and darker at night.
   - **Night glow:** an emissive mask per picture (doorways in warm orange, spirit diamonds and charms in turquoise), off by day and rising at dusk with a slight flicker, plus a warm light pool at each lit doorway (stage 11's pool of dynamic lights).
5. **Contact shadow:** a soft, dark band on the ground hugging each footprint (a blurred, rounded rectangle or ring sized to the footprint), under the stage 11 foundation, so every building sits firmly in the earth even when the sun is overhead. Real shadows from Part 3 still fall as before.

## Part 4: Depth relief for trees and anything without a shape
- In the art pipeline, make a depth map for each tree, stump, wood pile and building picture: a smooth bulge from the distance to the picture's edge, plus a little detail from brightness, blurred. Save them to art/depth/<id>.png and list them in the manifest.
- If Elliott puts a hand-made depth map at art/raw/depth/<id>.png (white near, black far, same size as the picture), use it instead. Note this in DESIGN.md so he can make better ones with his image generator.
- A relief is a grid in the painted view plane, pushed towards the painted viewer by the depth, with the base planted on the ground. Like Follow mode, it turns to stay within 35 degrees of its painted view.
- Trees: use an instanced relief with a modest grid (about 32 by 32), and fall back to the flat sprite beyond a zoom distance (a constant), with a short dithered fade. Trees sway as they do now.
- In Relief mode, buildings use their relief too, so Elliott can compare all three looks on buildings.

## Part 5: Speed
- Measure frame time at High and Low in a village of 60 buildings and a forest of 400 trees, in Flat, Relief and Shapes. Write the numbers in the build log. Relief and Shapes must keep 60 fps on a mid-range laptop at High, or say what had to give.

## Part 6: Switching looks
- Add a "3D buildings" setting (remembered): Flat, Relief or Shapes, defaulting to Shapes, and a "Building turning" setting: Follow or Fixed.
- `?buildings3d=flat|relief|shapes` in the URL starts in that mode. A hotkey cycles the three modes (B, or the nearest free key; add it to the on-screen help and the hotkey list).
- Show the current mode in the debug HUD. The debug panel gets a toggle for each of the five upgrades.

## Part 7: Tests
- Projection: for every building, a proxy vertex at the anchor maps to the anchor's texture position, and a vertex's UV stays the same when it moves along the painted view direction.
- Every building in the manifest has a proxy file that loads, and every tree has a depth map.
- In the headless browser, the Shapes render of each building from the painted camera matches its flat sprite to within 2% of pixels (compare with a small tolerance). Write each building's score in the build log.
- Each building with a back picture matches it within 2% when rendered from the back camera in Fixed mode, with relief and living layers off. Write the scores in the build log.
- Relief never changes a vertex's texture position, and faces still meet at their edges (no cracks) with relief on.
- Settings and the URL switch modes; the hotkey cycles them.
- The determinism, replay and rivalry tests are unchanged and still pass (this is client-only). Keep `npm test` under 90 seconds.

## Part 8: Screenshots, docs and delivery
- Take the Part 0 views again in all three modes into docs/screenshots/stage-11c/after/, with Follow and Fixed for Shapes, plus each building's turntable from ?debug=proxies at 0, 45, 90, 135 and 180 degrees, and the Lodge at noon, dusk and night with each upgrade off and on. Put them side by side in the build log.
- Add a stage 11c entry to docs/BUILD_LOG.md: how the proxies were fitted, each building's match score, the frame times, how Follow and Fixed compare, and any building whose picture made a good shape hard (for example a hidden back that matters in Fixed mode, where a back-view picture would help). Update docs/DESIGN.md.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- In Shapes mode every finished building is a lit, shadow-casting 3D shape that looks exactly like Elliott's picture from the default camera, shows his back picture from behind, and stays solid all the way round.
- Banners sway, smoke rises, doorways and spirit charms glow at night, and every building sits in a soft contact shadow.
- Trees and shapeless pictures have depth relief, falling back to flat sprites far away.
- Flat, Relief and Shapes, and Follow and Fixed, switch live.
- Frame times are recorded and acceptable.
- All tests pass.
- Finish with a short summary for Elliott: the live link with `?buildings3d=shapes`, what to try (turn the camera round a village in each mode, then move to night), the screenshots, and your honest opinion of which mode and turning rule fit the game best.
