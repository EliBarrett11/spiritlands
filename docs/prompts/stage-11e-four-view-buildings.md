# Spiritlands: Prompt 11e, the big building update with Elliott's four-view art

This update sits after stage 11d and before stage 12. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially the 4c, 5d, 9b, 11, 11b, 11c and 11d entries. If the build log has no stage 11d entry, stop and tell Elliott to run prompt 11d first. This is client-only work: change nothing in src/sim/, and all existing tests must keep passing.

## Goal
Every building gets Elliott's new v6 art and becomes the best-looking 3D building we can make from his own pictures. Each building now has four painted views (front, front-right, back, front-left), so the 11c side smear is gone. The building is a fitted 3D shape with the right painted view wrapped onto every side, rounded with his depth maps, lit by sun, moon and firelight, and casting its real shadow. Its feathers, banners, lanterns, smoke and flames are alive. From the default camera each building must look exactly like his painting, and it must look solid and right from any angle as you turn round it.

Elliott has seen this working in a concept: his new round Lodge beside the old one in a game-like scene, wrapped from four views with his depth map. Its source is in the project files, not the repo. The rules below are enough.

## Part 0: Housekeeping
- Work from the latest main and save this prompt as docs/prompts/stage-11e-four-view-buildings.md.
- **The new art is in art/raw/v6/**, all on magenta and 1312 × 1199:
  - `<id>_4v.png`: a 2 × 2 sheet.
  - `<id>_4v_depth.png`: the matching depth map, white near, black far.
  - Ids: lodge, truth_lodge, ember_lodge, spear_lodge (War Lodge), shade_lodge, tower, dock, balloon_lodge, spirit_circle and campfire.
  - The Campfire has no depth map: make one with the 11c method.
  - If the folder is missing, stop and tell Elliott.
- **These are new designs, not just new angles.** For example, the Lodge is now round, the Spirit Circle is a horseshoe with a great totem at the back, the Balloon Lodge is a round launch deck, the Tower has an open roofless platform, and the Dock is a land shed with a slipway on stilts. So every proxy in art/proxies/ is refitted from scratch.
- **Before changing anything,** take screenshots into docs/screenshots/stage-11e/before/:
  - a village with every building type at the default angle, then turned 45°, 90° and 180°, all at the 40° tilt limit;
  - the same village at dusk and at night;
  - a Lodge, a War Lodge and the Spirit Circle close up;
  - a Dock on a shore with a canoe;
  - a Balloon Lodge with a balloon;
  - a manned Tower.

## Part 1: Reading the sheets
- **Find the four views by outline, not by cutting the sheet into quarters.** Some views spill over the middle line, for example the Ember Lodge's smoke. Take the connected non-magenta pieces and give each to the quarter that holds its largest piece. Small loose bits (smoke, sparks, feather tips) go to the nearest main piece. Run every view through the same clean, pixel-grid and blue tribe-key steps as v5. Mark the deep royal-blue cloth, and never the turquoise or teal accents.
- **The views, in order:**
  - top left: front, at 0°;
  - top right: front-right corner, about 45° turned;
  - bottom left: back, at 180°;
  - bottom right: front-left corner, about −45°.
- **Measure each view's real angles.** Elliott asked for a 55° pitch and 45° corners, but a generator is never exact. Fit each view's pitch and azimuth together with the proxy (Part 2), allowing about ±12° on azimuth and 45–62° on pitch. Store the angles in the proxy file next to that view's crop, anchor and ground line. The four views of one building share one world scale. Fit the scale too, so a building never grows or shrinks as you turn.
- **Depth maps:**
  - Use the same crops. The depth maps are cleaned and lined up with their sheets (Elliott's Balloon Lodge, Tower and Dock maps were already rescaled to match).
  - They are partly shaded like clay, so treat them as surface detail, not as true distance. Use a band-pass of the depth for relief and a light blur of it for bump (Part 3), and never let it move the fitted shape's outline.
- **Glow maps:** make one per view, as 11c does, from the warm window, lantern and brazier pixels and the cyan spirit-flame pixels.
- **Cloth maps:** make one per view, as 11c does.
- **Flat look:** each building's front view replaces its v5 picture. That covers the Flat look, the Build menu and panel portraits, the placement ghost, building sites and burning. Keep the v5 art in the repo but unused.

## Part 2: Shapes fitted to four views
- **Add new proxy parts:**
  - **lathe:** a list of (radius, height) points turned round the up axis, for round walls, cone and dome roofs, round decks and stone rings;
  - **ring:** a lathe with a hole, for railings, pits and stone circles;
  - **beam:** a thin box between two points, for legs, braces, masts and poles.

  Keep each building to about 4 to 16 parts.
- **Fit every proxy against all four outlines at once,** using the 11c coordinate descent, together with the view angles from Part 1. Show all four on ?debug=proxies: picture, proxy, difference and wireframe for each view, plus the turntable. The limit is 2.5% of pixels differing in each view. Write every building's four scores in the build log.
- **Starting shapes.** These are guesses: check them against the pictures.
  - **Lodge:** round post walls (lathe); a wide thatch cone with a curved overhang (lathe); a flat quad for the door frame and banner.
  - **Truthsinger Lodge:** like the Lodge but wider, with a low dome roof and a flat quad for the carved double door and its two posts.
  - **Ember Lodge:** a box on a stone plinth; a square hip roof; a short cylinder for the fire pit and four short beams for the vents.
  - **War Lodge:**
    - a ground quad for the sandy yard;
    - a U of three thatched wings (boxes with sloping roofs);
    - a low fence across the front with gate posts;
    - upright quads for the target, dummy and rack.
  - **Shade Lodge:** a box with a tent-shaped pyramid roof and four post cylinders.
  - **Tower:**
    - four leg beams with cross braces;
    - a platform box with a knee-high railing ring;
    - a quad for the ladder;
    - a tall beam for the pennant pole at the back right.
  - **Dock:**
    - a box with a gabled roof for the land shed, on a stone plinth;
    - a long sloping quad for the slipway;
    - beams for the stilts;
    - a side walkway quad and a lantern post.
  - **Balloon Lodge:**
    - a round deck (lathe) with a railing ring;
    - a sloping quad for the ramp;
    - a small round hut at the back (lathe);
    - a mast beam;
    - a sphere-ish lathe for the balloon and a cylinder for the basket.
  - **Spirit Circle:**
    - a stone floor disc;
    - seven standing stones (short lathes or boxes) in a horseshoe;
    - three step boxes at the front;
    - a tall box for the great totem;
    - a cylinder for the altar;
    - two lantern posts.

    It is no longer flat in game: remove it from `SHAPES_FLAT_IN_GAME`.
  - **Campfire:** a low ring for the stones, the log seat and bundles as boxes, and the spit as two beams. The fire stays the stage 11 effect.
- **Thin sticking-out bits are cards, not geometry:** feather crowns, lanterns, pennants and the totem's feather headdress. Cut each one out of the views as an upright card at its fitted 3D position. A card faces the camera on its up axis and shows the view nearest the camera's direction, cross-fading over about 15° between views. They must still cast their outline into the sun shadow.

## Part 3: Wrapping four views onto the shape
- **Bake view weights per vertex, offline** in tools/art3d.mjs, for every proxy vertex after subdivision:
  - For each of the four views, decide whether the view can see the vertex. It sees it when the face points towards that view's camera and the proxy, drawn from that camera, doesn't hide it. Use a small depth test against the proxy itself.
  - Score each visible view by how squarely it sees the face (the dot of the normal and the view direction).
  - Keep the best two views as vertex attributes (view A, view B, weight). The weight is a smoothstep of the score difference.
  - When one view is clearly best, set both slots to it. That stops UVs blending across two views and leaving seams.
  - The shader samples both views from the building's atlas at their exact orthographic UVs (the 11c formula, per view, with its own pitch, azimuth and anchor) and mixes them.
  - A face no view sees well (it should be rare, mostly the back corners at ±135°) takes the nearer of the back and corner views. Never leave a hole or a stretched streak.
- **Relief:** subdivide each face (about 16 to 32 cells a side on big faces) and move vertices along the normal by the mixed band-passed depth × `BUILDING_RELIEF_V6`. Fade it to zero within a few pixels of a face's outline so silhouettes stay put. Start small and tune so noon from the default camera still matches the painting.
- **Bump:** a bump from the mixed, lightly blurred depth plus a little brightness, as in the concept, at a modest strength. Its job is to make thatch, wood grain, stone and woven panels catch a low sun and the moon.
- **Light:**
  - Keep the 11c light mix (`BUILDING_LIGHT_MIX`).
  - Keep the night look, moon rim and spell flashes.
  - Every view is painted with the same light from above-left, so mixing views needs no relighting.
- **Glow:**
  - Windows, door banners, lanterns, braziers and the Ember Lodge's fire pit glow from dusk, using the mixed glow map.
  - Each lit lantern and doorway also adds one of the stage 11 light pools.
  - The Spirit Circle's altar flame and spirit lanterns glow cyan and pulse slowly.
- **Filtering:** these are large painted pictures, so use a per-building atlas with mipmaps and anisotropic filtering, sRGB colour, and alpha-to-coverage or a soft alpha test so edges don't shimmer. Pixel-art sharpness should match the units close up.
- **Tribe recolour:** this works as it does now on every view, the cards included. Check every building in red and blue.

## Part 4: Living buildings
Extend the 11c living layers to every building:
- **Sway:**
  - Banners and door cloths sway from their top edge.
  - Feather crowns and pennants sway gently in the stage 11 wind.
  - The Balloon Lodge's balloon breathes slowly and leans a little with the wind.
- **Smoke:** from the Ember Lodge's pit, the Shade Lodge's vent and lodge smoke holes, as now.
- **Fire:**
  - The Ember Lodge's pit and vents flicker.
  - Braziers and the War Lodge's gate torches burn with small stage 11 flames.
  - The Campfire keeps its fire.
- **Contact shadow:** keep it, and fit it to each new footprint shape: round, square, U-shaped or long.

## Part 5: Building-specific rules
- **Lodge and Truthsinger Lodge:** round now. Fit them in the same footprints, and make sure the door faces the sim's door node.
- **Tower:**
  - The platform is open, with a bare floor.
  - Set the height and centre of the standing spot from the fitted platform, so the manned unit (stage 8, `KIN_TOWER`) stands in the middle of the floor at its true height and is visible from every angle.
  - The railing must not hide the unit's legs past the knee.
- **Dock:**
  - The painted front (the shed door) faces inland.
  - The slipway's open end faces the water side the sim marks with its door point (`SPOT_SHORE`). Turn the art 180° from the sim facing if needed.
  - The stilts reach down into the water and the stone plinth sits on land.
  - A new canoe waits on the water just beyond the slipway's end, not on top of the shed.
  - Remove the 11c Dock workaround that pinned its back faces to the back picture.
- **Balloon Lodge:**
  - A new balloon rests on the ground in front of the ramp.
  - While it waits there, hide the painted balloon and basket on the deck (a mask made from the view crops) so there aren't two.
  - Show the painted balloon and basket again once the balloon leaves.
- **Spirit Circle:**
  - The steps follow the building's sim facing, as a lodge's door does.
  - The sim's prayer ring (26 to 36 tenths of a step from the centre) can't change. Scale the shape so that ring falls on open floor or just outside the stones, never inside a stone.
- **Campfire:** keep it facing the camera if that looks better than Fixed. Decide with the turntable and say which in the build log.
- **Foundations:** fit each foundation to its new shape, using the round foundation for the round buildings.

## Part 6: Building sites, burning and charred
- **Building sites:**
  - The scaffold or frame stays as now.
  - When a site finishes, the finished shape rises out of it: clip from the ground up over about 0.8 s, with a little dust.
  - Use this in place of any flat-to-3D pop.
- **Burning:**
  - Burning buildings use the new shape, with the stage 11 layered fire placed on the roof and walls of the fitted shape.
  - Darken the picture towards charcoal as health falls, and glow the cracks.
- **Charred and collapse:**
  - Charred buildings are the same shape, fully darkened, with the roof partly sunk.
  - On collapse the shape drops and breaks into dust over the 4 s burn, as now.

## Part 7: Turning and settings
- Fixed is the default for every building.
  - Keep the Follow option for Elliott to compare.
  - Follow's 35° limit can widen to 60°, since the corners are painted.
- Keep Settings > Buildings (Flat, Relief, Shapes), Shift+B and the URL switches.
  - Shapes is the default from now on.
  - Write the frame times in the build log.
- **Speed:** use one instanced mesh per building type and keep the 11c budget.
  - The 61-building, 400-tree test village (`node scripts/perf3d.cjs`) must stay within 15% of the stage 11c Shapes frame time at High.
  - At Low, use the coarser relief grid.

## Part 8: Tests
- Every v6 building has four views, four crops with angles, a proxy, a depth map, glow and cloth maps, and a front-view flat picture. The Campfire's depth map is computed.
- View weights:
  - Every proxy vertex has at least one view that sees it.
  - The weights sum to 1.
  - A face looking straight at a view takes that view alone.
- Match: from each of the four painted cameras, the proxy matches its view to within 2.5% of pixels (CPU outline test plus the headless image test).
- Turning a building through 360° never shows a hole or a streak: sample every 15° in the headless browser and check for magenta or empty pixels inside the outline.
- The Tower's standing spot is on the platform floor. The Dock's slipway end faces the water. The Balloon Lodge hides its painted balloon while a built balloon waits.
- The determinism, replay and rivalry tests are unchanged and still pass (this is client-only). Keep `npm test` under 90 seconds.

## Part 9: Screenshots, docs and delivery
- Take the Part 0 views again into docs/screenshots/stage-11e/after/.
- Also take:
  - every building on a turntable at 0°, 45°, 90°, 135° and 180°, by day and by night;
  - a manned Tower;
  - the Dock with a canoe waiting;
  - the Balloon Lodge before and after its balloon leaves;
  - a Lodge rising from its site and one burning.

  Put before and after side by side in the build log.
- Add a stage 11e entry to docs/BUILD_LOG.md covering:
  - each view's measured pitch and azimuth;
  - the match scores;
  - which depth maps helped and which looked wrong;
  - the frame times;
  - any building that still looks weak from some angle, with what new art would fix it.

  Update docs/DESIGN.md.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- Every building uses Elliott's v6 art.
- From the default camera, each building looks like his painting.
- As you walk the camera all the way round, each building shows the right painted side, with no smear and no seams, and is rounded, lit, shadowed and alive.
- A unit stands visibly on the Tower.
- The Dock sits half on land and half over water, the right way round.
- The Spirit Circle is fully 3D.
- All tests pass and the test village stays smooth.
- Finish with a short summary for Elliott covering:
  - the live link;
  - what to try: orbit a Lodge, then a War Lodge and the Spirit Circle, then switch to dusk and night; man a Tower; build a Dock and a Balloon Lodge;
  - the screenshots;
  - any building that needs new art from him.
