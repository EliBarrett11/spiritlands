# Spiritlands: Prompt 11, look and feel from Elliott's playtest

This is prompt 11 of the Spiritlands staged build. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially the stage 10 entry. If docs/BUILD_LOG.md has no stage 10 entry, stop and tell Elliott to run prompt 10 first. The determinism rules still apply to anything in src/sim/. No new art is needed: everything here is code. Where art would lift something further, say so in the build log.

## Goal
Elliott played the game and asked for six things, all covered here:
1. Night stays clearly night, but you can see what's happening.
2. Every unit has its own space; units never stand inside each other.
3. A building's plot always has the same shape and turn as its picture.
4. AAA-quality effects: Emberthrowers always have large fireballs on their hands, and every spell looks far better.
5. Buildings look fixed to the planet: an earthy foundation under each one, and no seeing units "through" them.
6. A polished, AAA-feeling interface.

Spells and mana are reworked in prompt 12; this prompt only makes the existing spells look better.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-11-look-and-feel.md.
- Before changing anything, take screenshots into docs/screenshots/stage-11/before/: a village at night from mid zoom; a crowd of 30 Kin sent to one spot; a hut plot while placing it, at two camera turns 45 degrees apart; the Spirit Circle with units walking behind it; a mixed battle with Emberthrowers; each spell mid-effect; and the full HUD.

## Part 1: Night you can see in
- Keep the orbiting sun and a clear day and night, but make night readable:
  - Add a moon on the far side from the sun that gives a cool, soft blue-silver directional light, so the night side has shape and shadows.
  - Raise night ambient so the ground, units and buildings read at a glance, while the colour stays clearly night (blue, lower saturation, darker sky, stars).
  - Units and buildings get a faint moonlit rim light at night, and tribe markers and selection rings glow softly so your own units are easy to find.
  - Lit doorways, braziers, Campfires, fireballs and spells light up their surroundings more at night, as warm pools of light.
- Add a "Night brightness" slider to the settings (remembered), from "dark" to "bright", with a sensible middle default. Show the before and after at the default.

## Part 2: Every unit has its own space
- In the sim, each unit has a small body radius (Kin and most units about 0.35 cells, the Spiritcaller 0.4). Standing units never overlap: when two would, they are pushed apart a little each tick, in id order, in integer steps, until they don't.
- Moving units steer round standing units and each other (a simple, deterministic separation and side-step), and slow or wait a moment rather than walk through. Groups arriving at one point spread into the stage 8 formation without stacking.
- Units waiting in a training line, praying, dancing or guarding each keep their own spot, as now.
- Keep it fast: use a spatial hash of units per grid point, and check only neighbours. A 300-unit match must still stay under 6 ms a tick. Add tests: two units ordered to the same point end apart; a crowd of 30 ends with no overlaps; replays match on two sims.

## Part 3: Plots and foundations that match the picture
Buildings are pictures that always face the camera, while their footprint lies on the planet's grid. When the camera turns, a square footprint looks like a diamond under a square picture. Fix what the player sees, while the sim footprint stays on the grid:
- **The plot and ghost:** draw the building plot (stage 10's chalky patch and stakes) and the placement ghost's outline lined up with the picture, not the grid. Its turn follows the camera's turn, so a square hut always sits on a square plot, and a round lodge on a round one. Size it to cover the real footprint at every camera turn. The red/green placement check still uses the real grid footprint.
- **The foundation:** every finished building gets an earthy foundation under it, drawn the same way, lined up with its picture: packed dirt and a few flat stones, darker at the edge where it meets the grass, with soft ambient occlusion so the building sits in the ground. The Campfire gets a ring of ash and trodden earth, the Dock a muddy bank, the Spirit Circle a worn earth ring. Keep each foundation within the walkway ring from stage 10. A constant can switch foundations off.
- **Pictures that sit in the ground:** blend the bottom few rows of each building picture into the foundation (a soft fade and darkening) so there's no hard line where the picture meets the ground.

## Part 4: Buildings you can't see through
Units can sometimes be seen "through" a building, or look like they stand on its bottom edge, because the building is a flat picture. Fix it:
- **Two layers:** split each building picture into a ground layer and an upright layer, using a per-picture split in art/manifest.json (a mask or a line, tuned on ?debug=stages). The ground layer (the Spirit Circle's floor and altar base, paving, the Dock's pier, the Campfire's stones) is laid flat on the terrain like a decal. The upright layer (standing stones, walls, roofs, posts) stands up as now.
- **Depth:** draw units against the upright layer with a depth taken from where they really are relative to the footprint, so a unit behind the circle's stones is hidden by them, and a unit in front is drawn over them. Units never walk into a footprint (it's solid), so no unit should ever appear to stand on a building.
- **Gaps:** where a picture has see-through gaps (between the circle's stones, under the tower's legs), units behind are seen through the gaps at the right depth, not drawn on top.
- Keep the own-unit silhouettes from 5d for units hidden behind uprights.
- Check every building at every camera turn on ?debug=stages with units walking round it, and include the shots.

## Part 5: AAA effects
Rebuild the effects system for quality, keeping it client-only and scaled by High and Low:
- **Engine:** GPU particles with soft edges (fading where they meet the ground and sprites), additive and alpha layers, procedural noise textures for flame, smoke and magic, ribbon trails, light emitted onto the terrain and nearby sprites (a pool of the brightest few dynamic lights, the rest faked with glow decals), heat haze and shockwave distortion on High, and bloom tuned so fire and magic glow without washing out.
- **Emberthrowers:** both hands are always wrapped in large, roaring fireballs, with licking flames, embers drifting up and a warm light on the ground round them, so they read as fire warriors from any zoom. The throw draws the fire from one hand into a bigger fireball, and the hand reignites after. Fireballs in flight get a bright core, a flame trail and a smoke trail; impacts burst with fire, sparks, smoke and scorch.
- **Every spell, redone:** each gets a wind-up at the Spiritcaller (staff glow and gathering particles in the spell's colour), a release, an effect that reads clearly from mid zoom, and a lingering aftermath. Spirit Bolt a crackling spirit orb with a trail and a blast ring; Stinging Swarm a dense living cloud; Sky Spear a sky that darkens, branching lightning, a blinding flash and burning scorch; Spirit Ward a rune dome with shimmer and hit ripples; Whirlwind a tall twisting funnel with debris; Sinking Mire bubbling, steaming mud; Earthshake a rolling quake with cracks glowing, dust walls and falling rock; Fire Mountain a rising cone, ash plume, lava with a bright crust and glowing rivers, and burning debris; Land Bridge and Level Ground earth rising and settling with dust and stones.
- **Everywhere else:** hits flash and spark; deaths puff dust; conversion and Truthsinger chants glow; building fires get layered flames, sparks, smoke and light; water splashes when units or debris fall in.
- Keep frame time in check: list particle counts and GPU cost at High and Low in the build log, and keep 60 fps on a mid-range laptop at High in a big battle, or say what had to give.

## Part 6: An AAA interface
Redesign the HUD and menus as one polished, themed interface, drawn in code (CSS and SVG), so it doesn't need new art now and can take painted art later:
- **Style:** carved dark wood and bone frames with turquoise spirit accents and soft gold highlights; one display font for titles and one clear font for text (open-licence fonts served from the repo); subtle textures from code; consistent icons (extend the stage 9 icon tool).
- **Layout:** a top bar with population, wood, mana (as a glowing orb) and match time; the spell panel at the bottom centre; the selection panel with portraits and orders at the bottom left; the minimap in a round carved frame at the bottom right; alerts sliding in at the top. Nothing overlaps at 1280 by 720, 1920 by 1080 or 2560 by 1440, and the HUD scales with the screen.
- **Feel:** hover and press states, smooth transitions, tooltips with name, cost and a short description, click and hover sounds left as hooks for the sound stage, and keyboard hints on every button.
- **Menus:** title, pause, settings (quality, night brightness, sound placeholders) and the end screen in the same style. The title screen gets a slow cinematic camera over the planet.
- Check the whole UI at those three sizes, and include the shots.

## Part 7: Tests
- Unit spacing: no overlaps after crowding; separation is the same on two sims; speed stays under 6 ms a tick in a 300-unit match.
- The rivalry seeds in `npm test`, and all 20 in `npm run test:full`, give their recorded results on two sims in step. Unit spacing changes the sim, so re-run the balance sweep (seeds 1 to 20, Normal), keep the target (each tribe wins 8 to 12, all 20 end within 60 minutes), and re-record.
- Client tests: the plot's turn follows the camera; foundations are on and off with the constant; the two-layer split exists for every building.
- Keep all earlier tests passing, and `npm test` under 90 seconds.

## Part 8: Screenshots, docs and delivery
- Take the same screenshots again into docs/screenshots/stage-11/after/ and put before and after side by side in the build log, plus each building at two camera turns with its plot and foundation, and the UI at three screen sizes.
- Add a stage 11 entry to docs/BUILD_LOG.md: what changed, the effects budget, the balance tables, and anything that needs Elliott's attention (including art that would lift the UI or foundations further). Update docs/DESIGN.md.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- Night is clearly night and easy to read.
- Units never overlap.
- Plots and foundations line up with each building's picture at every camera turn, and buildings look set in the ground.
- Units are never seen through or standing on a building.
- Emberthrowers have flaming hands, and every spell and effect looks AAA.
- The interface feels like one polished, themed whole.
- All tests pass.
- Finish with a short summary for Elliott: the live link, what to look at, and anything that needs Elliott's attention.
