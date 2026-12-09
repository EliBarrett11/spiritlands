# Spiritlands: Prompt 5c, detailed art and a realistic planet

This is an art and visuals update between stages 5 and 6. Read docs/DESIGN.md and docs/BUILD_LOG.md first. Gameplay rules don't change, except that lodges no longer grow in size. The determinism rules still apply to anything in src/sim/.

## Goal
When you finish, the game uses Elliott's new, more detailed and realistic fantasy pixel art (v4), and the planet looks far more realistic: richer terrain, lighting and water. People are animated in code from single images instead of frame sheets. There is one hut size.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-05c-detailed-art-and-realistic-planet.md.
- The 3D model trial (prompt 5b) was dropped. Remove public/models/ and any code that loads them.
- Before changing anything, take screenshots into docs/screenshots/stage-05c/before/: the village close up, from mid distance, from high above, a coastline close up, and the whole planet.

## Part 1: The v4 art (art/raw/v4/)
All sprites are on a magenta background and drawn from steeply above, like v3. Textures are top-down tiles.

| Id | File | Kind |
| --- | --- | --- |
| tex_grass | tex_grass.png | texture |
| tex_grass_dry | tex_grass_dry.png | texture (new) |
| tex_sand | tex_sand.png | texture |
| tex_earth | tex_earth.png | texture |
| tex_rock | tex_rock.png | texture |
| tex_rock_moss | tex_rock_moss.png | texture (new) |
| tex_snow | tex_snow.png | texture |
| lodge_s | lodge_s.png | building (the only hut; it has a small wisp of pale smoke drawn at the top, which the magenta keying may remove, and that's fine) |
| spirit_circle | spirit_circle.png | building |
| woodpile | woodpile.png | prop |
| stump | stump.png | prop |
| tree_spirit, tree_pine, tree_orange | tree_*.png | trees |
| spiritcaller_idle | spiritcaller_idle.png | person |
| kin_idle | kin_idle.png | person |
| wanderer_idle | wanderer_idle.png | person |

- Swap every matching sprite and texture to v4. Remove every animation sheet from the manifest and atlas (walk, carry, chop, pray, cast and death for every unit). Leave all raw files in the repository.
- Pieces with no v4 art yet keep their v3 single image as a stand-in: spearbearer_idle, the Spear Lodge and its site, frame and charred images, and the spell icons. List them in the build log as waiting for art.
- **Resolution:** this art has much finer detail than before, so raise sprite resolution in the pipeline: people about 128 pixels tall, trees about 256, and buildings about 320 pixels wide (constants). Don't force the pixel-grid snapping from 4b on v4 art if it can't find a clean grid. Downscale with a good filter and a light sharpen instead, then draw with nearest-neighbour magnification so it stays crisp up close. Check the atlas size stays reasonable, and use 2 atlas pages if needed.
- **Textures:** the v4 textures are 1254 pixels square and their edges don't match (edge difference 11 to 25 against 3 to 13 inside), so make them seamless with the existing edge blend and keep them at 1024 pixels.
- Check tribe recolouring on the new Kin, Spiritcaller and hut, and list anything that recolours badly.

## Part 2: One hut size
- Remove the medium and large lodges: the lodge_m and lodge_l art, lodge growth, and the size constants. Every lodge houses 5 Kin and breeds every 40 seconds.
- Keep the 3 by 3 footprint for now. Size lodge_s so it sits naturally in it (about 80% of the footprint width; tune by eye next to Kin and trees).
- Construction and burning without frame art: a lodge under construction shows the v4 hut rising out of the ground. Reveal it from the bottom up as progress grows, with scaffolding poles and dust drawn in code. A burning lodge shows the hut darkened toward charcoal with code fire, embers and smoke, then it collapses as before. Remove the old lodge site, frame and charred images.

## Part 3: People animated from one image
Every person (Kin, Spiritcaller and Wanderer, plus the Spearbearer stand-in) now has a single image. Animate them in the shader or the client, never in the sim, using the unit's state and the distance walked.
- **Idle:** a slow breathing scale (about 1.5%) and an occasional small weight shift.
- **Walk:** a bob of two small hops per stride, a slight side-to-side tilt (about 4 degrees) in step, and a light squash on each footfall, all driven by distance walked so feet don't slide. Flip to face the direction of travel, with the existing hysteresis.
- **Chop:** rhythmic lean forward and back with a sharp dip on each strike, plus wood chips and a small thunk flash at the tree.
- **Carry:** the walk motion, slightly slower and heavier, with a small log drawn on the shoulder (cut from the woodpile sprite or drawn in code).
- **Pray:** squash down to a kneel (about 75% height), with a slow bow and faint cyan motes rising.
- **Cast:** lean back while the staff crystal brightens, then snap forward on release, timed so the spell still fires on the same tick as before.
- **Hit and knock-back:** a quick white flash and a tilt away from the blow while flying.
- **Death:** tip over sideways about 80 degrees, sink a little, then fade out.
- **Converting Wanderer:** a gentle sway while the progress ring fills, then a sparkle.
- Give every unit a random phase offset (client-side only) so crowds don't move in step.
- Update ?debug=sprites to preview each procedural animation on each person.

## Part 4: A realistic planet
This is the biggest part. Keep 60 frames per second as the target, and add a graphics quality setting (High and Low) for slower machines.

**Terrain**
- Smoother shape: keep the sim height grid as it is, but render the terrain mesh at 2 times the resolution (or more), with smooth interpolation between sim points. This is visual only and must not touch the sim.
- Richer blending: blend the 7 textures by height, slope and two noise fields (moisture and variation). Dry grass on drier, higher ground, lush grass in lowlands, earth on mid slopes, rock on steep slopes, mossy rock on wet low slopes and near water, sand at the shore, and snow on peaks and steep north-facing tops. Use soft, noisy transition edges, never straight bands.
- Hide repetition: use stochastic or rotated tiling (texture bombing) and a large-scale colour variation layer, so the tiles never show a visible grid from any zoom.
- Surface detail in the light: derive a normal or bump detail from each texture's brightness, so the sun brings out cracks, ripples and tufts.
- Wet sand: darker, slightly glossy sand in a band just above the waterline.
- Ambient occlusion in valleys and creases (from curvature or height), and soft terrain self-shadowing from the sun if it fits the frame budget on High.

**Water**
- Colour by depth: clear turquoise in the shallows, deepening to dark blue-green in deep water. The depth comes from the terrain height under the water.
- Moving surface: two or more scrolling wave normal maps at different scales and directions, plus gentle vertex waves on High.
- Light: a fresnel reflection of the sky colour, a bright sun glint, and a soft specular sparkle.
- Shallows: you can see the sea bed through shallow water, with gently moving caustic light patterns on it.
- Shore: animated foam that laps in and out along every coastline, with a thin wet edge on the sand.
- Land Bridge and sculpting update the water's look straight away, since it reads the live terrain.

**Light and atmosphere**
- A warm sun and a cool sky ambient (hemisphere light). Golden light near the day-night edge, and a dark blue night that stays readable.
- A thin atmosphere with scattering: a blue rim around the planet, and slight haze on distant terrain toward the horizon.
- Filmic tone mapping and gentle bloom on bright things: the spirit fire, spell effects, the sun glint on water.
- Optional on High: a thin, slowly drifting cloud layer above the planet that casts soft moving shadows on the land.
- Sprites take the same sun, ambient and haze as the terrain at their position, so they sit in the world.

## Part 5: Tests
- Art: every v4 id is found and processed, no animation sheets remain in the atlas, and the people sprites are about 128 pixels tall.
- Lodges: there is only one size, it houses 5 and breeds every 40 seconds, and nothing references lodge_m or lodge_l.
- The procedural animation helpers are pure functions (state, distance walked, time) giving pose values. Test that walking speed changes the bob rate and that feet don't slide.
- Determinism: the existing replay and two-sim tests still pass. Rendering changes must not change any checksum.
- Keep all earlier tests passing (update the ones about lodge sizes and growth).

## Part 6: Screenshots, docs and delivery
- Take the same screenshots again into docs/screenshots/stage-05c/after/, plus a close-up of shallow water with caustics and a sunset view. Put before and after side by side in the build log entry, and include a High and Low comparison.
- Add a stage 5c entry to docs/BUILD_LOG.md, and update docs/DESIGN.md (one hut size, procedural animation, the art style).
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- Every person, tree, prop, the hut and the Spirit Circle use the v4 art, sharp at every zoom, with no frame sheets left.
- People walk, chop, carry, pray, cast and fall convincingly from their single images.
- There's one hut size, built rising from the ground and burnt in code.
- The planet looks realistic: smooth blended terrain with no visible tiling, depth-coloured moving water with foam, glints and caustics, warm and cool light, and haze.
- It holds 60 frames per second on High on a mid-range laptop, or Low is offered and clearly faster.
- All tests pass.
- Finish with a short summary for Elliott: the live link, the before and after screenshots, what to try, and anything that needs Elliott's attention (including which pieces still wait for v4 art).
