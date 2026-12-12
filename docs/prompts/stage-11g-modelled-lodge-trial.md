# Spiritlands: Prompt 11g, modelled Lodge trial (real 3D buildings with a pixel-art look)

This update sits after stage 11f and before stage 12. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially the 11c, 11e and 11f entries. If the build log has no stage 11f entry, stop and tell Elliott to run prompt 11f first. This is client-only work: change nothing in src/sim/, and all existing tests must keep passing.

## Goal
Try a new way of making buildings, on the Lodge only. Elliott compares it in game with the painted-shape Lodge before anything else changes.

Instead of wrapping paintings round a guessed shape, the Lodge is built as a real low-poly 3D model in code, from a kit of parts, at exact sizes. It is covered in small tileable pixel-art textures and decals that Elliott made, and drawn with a pixel-art look: crisp texels, softly stepped light and a dark outline. Because it is a real model, it is solid and the same from every side and at every zoom. Nothing floats, and its size is exact.

The reference for its look is Elliott's v6 Lodge sheet, `art/raw/v6/lodge_4v.png`. It is a round log hut with a layered thatch cone roof, blue patterned bands, a cream door banner with a blue diamond, glowing windows, a feather crown with a turquoise gem and bone tusks, and a lantern hanging from a curved arm on the front right.

## Part 0: Housekeeping
- Work from the latest main and save this prompt as docs/prompts/stage-11g-modelled-lodge-trial.md.
- **Textures:** Elliott's Batch 1 textures are in `art/raw/v7/`:
  - tiles: thatch, logs, bark, planks, rope, stones, band_blue;
  - decals on magenta: thatch_fringe, banner_door, window, feather_blue, feather_teal, feather_cream, crown_band, lantern.
  - The prompts he used are in `docs/prompts/art-v7-building-textures.md`.
  - If the folder is missing, stop and tell Elliott.
- **Before changing anything,** take screenshots into docs/screenshots/stage-11g/before/: the 11f Lodge close up and at default zoom, at 0°, 90° and 180°, by day and at night, with Kin beside it.

## Part 1: The texture pipeline (tools/art3d.mjs, `npm run art`)
- **Tiles:**
  1. Crop to the central square.
  2. Shrink to the tile's pixel size (128 px by default; 64 for rope and band_blue's height) by area averaging.
  3. Make it tile: offset by half, blend the cross seam over 10% with a soft mask, then offset back.
  4. Match the colours to a 48-colour palette taken from Elliott's v6 art.
  5. Write `public/assets/buildings7/tiles/<id>.png` plus a 2×2 preview to check the seams.
- **Decals:** key out magenta (with the same edge clean as the sprites), trim, shrink to a sensible size for their part, match the palette, and write them out with alpha.
- **Glow maps:** for window and lantern, from their warm bright pixels.
- **Tribe mask:** for band_blue and banner_door, from the royal-blue pixels, using the same blue key as v5.
- **Preview page:** add `?debug=textures` showing every tile repeated 3×3 and every decal.

## Part 2: The building kit (src/client/model/)
Write small, seeded, deterministic part builders that output one merged geometry per building with UVs at a fixed texel density, `TEXELS_PER_STEP`. Each takes sizes in grid steps (a Kin is 0.6 tall).
- `ringOfLogs(radius, height, count, tex)`: upright cylinders with a little seeded lean and height jitter.
- `stoneRing(radius, count, size)`: rounded low-poly stones (jittered icosahedra).
- `post(from, to, radius)` and `beam(from, to, radius)`: optional rope wraps at the ends.
- `thatchSkirt(r0, h0, r1, h1, segments)`: a cone band with a jittered ragged lower edge and the fringe decal along it. Stack 2 to 4 for a layered roof.
- `band(radius, height, width, tex)`: a cloth band round a cylinder or cone.
- `clothQuad(w, h, tex)`: a hanging cloth that sways in the vertex shader from its top edge, with a tribe mask.
- `decalQuad(tex)`: a flat decal set just off a surface, such as a window.
- `featherFan(count, length, spread)`: curved feather strips in fixed positions round a point, each using one of the three feather decals. They sway a little in the stage 11 wind.
- `lathe(profile, segments, tex)`: for knots, lanterns and similar.
- `bentArm(points, radius)`: a beam in segments, for the lantern arm.

## Part 3: The Lodge model (src/client/model/lodge.ts)

**Size rule (from player feedback: buildings were too large).** A building's door is exactly as tall as a unit: one Kin height, 0.6 steps (`KIN_HEIGHT_MILLI`). Everything else is sized from the door, so the modelled Lodge comes out smaller than the painted one. The sim footprint stays 3×3, and the building simply doesn't fill all of it.

Build it to these sizes, then tune the proportions against the painting from the game's default camera. Keep the door rule fixed while tuning.
- **Footing:** 14 stones on a ring of radius 0.8.
- **Walls:** about 24 logs at radius 0.75, 0.68 tall, with a blue band at height 0.2.
- **Door:** two posts and a lintel with rope ties, at the front. The opening is 0.6 tall (one Kin height) and 0.36 wide, at the sim's door node. A Kin walking in must just fit. The banner_door cloth sways in it.
- **Windows:** three window decals in the wall, one on each side and one at the back. They glow from dusk.
- **Roof:** three thatch skirts from radius 1.0 at height 0.66 up to a peak at 1.4, each overlapping the one below, with a blue band round the middle skirt. The lowest skirt's ragged edge must clear the door top.
- **Crown:** the crown_band wrapped round the peak, with a fan of about 12 feathers rising from inside it. The bone tusks face the front. Nothing may sit above the feather tips.
- **Lantern:** an arm from the front-right of the roof in 3 bent segments, with the lantern body hanging from its end. It glows and adds one stage 11 light pool from dusk.
- The whole Lodge is about 2.0 steps wide at the eaves and about 1.7 steps tall to the feather tips. It sits inside its 3×3 footprint. Its shape from the default camera should match the painting's proportions. Show a side by side on `?debug=model`, with a Kin standing in the doorway.

## Part 4: The pixel-art look (src/client/model/pixelLook.ts)
Make each of these a constant with a debug toggle, so Elliott can compare:
- **Crisp texels:**
  - Use nearest filtering with mipmaps off up close and on far away.
  - Tune `TEXELS_PER_STEP` so the Lodge's texels match the size of a Kin's sprite pixels on screen at the default zoom.
  - Add a debug slider for it.
- **Stepped light:**
  - Sun, moon and ambient light fall in 4 soft steps (`LIGHT_STEPS`, with a smoothed edge about 10% wide), not a smooth gradient.
  - Keep the 11c light mix, the moon rim and the light pools.
  - The Lodge casts and receives sun shadows.
- **Outline:**
  - Add a post pass over the model's depth and normals only. It draws a 1-pixel outline where depth or normal jumps, coloured as the colour under it × 0.35, not black.
  - It outlines the building's outer edge and the big creases (roof skirt edges, door frame), not every log.
  - Units and terrain aren't outlined.
- **Half resolution (optional toggle, off by default):** draw the whole scene at half resolution and scale it up with nearest filtering. Report the look and the cost.
- **Tribe colour:** the band and banner cloth take the tribe colour from their mask, as the sprites do. Check it in red and blue.

## Part 5: In the game
- Add a "Lodge style" setting: Painted (the 11f shape) or Modelled. Also add `?lodge=modelled` for one visit. The default stays Painted until Elliott decides.
- **Placement:** the Modelled Lodge sits like the painted one: on the ground under its footprint, up axis on the ground normal, facing its sim facing, picked by its bounds, with the 11f contact shadow and no foundation.
- **Building sites (trial version):** the Lodge assembles from the bottom up as building progress rises. The stones come first, then the walls rising log by log, then the door and windows, the roof skirts one by one, and the crown and lantern last. Burning darkens its parts. Charred sinks the roof. Collapse drops the parts in order with dust.
- **Speed:** draw all Lodges as one instanced mesh, and the feathers and cloth as one instanced mesh each. The 61-building test village with every Lodge modelled must be no slower than 11f.

## Part 6: Tests
- Every Batch 1 texture is processed (some of Elliott's tiles have visible edges as delivered, so check that the seam blend removes them). Tiles repeat with no visible seam (the edge difference is under a small limit). Decals have alpha and are trimmed.
- The Lodge model fits its footprint. Its door opening is one Kin height (0.6 steps, within 2%) and sits at the sim's door node.
- Every part touches the part below it (a gap under 0.01 steps). Nothing sits above the feather tips.
- The model is built the same way every time from its seed: compare hashes.
- **Stability:** render the Lodge every 5° round and at three zooms. A fixed point on it keeps its colour under neutral light (11f's test, reused).
- The setting and URL switch styles. The determinism, replay and rivalry tests are unchanged. Keep `npm test` under 90 seconds.

## Part 7: Screenshots, docs and delivery
- Take the Part 0 views again into docs/screenshots/stage-11g/after/ for both styles.
- Also add:
  - a turntable strip (every 30°) of the Modelled Lodge beside the painted one;
  - the Lodge assembling at 0%, 25%, 50%, 75% and 100%;
  - each pixel-look toggle on and off.
- Add a stage 11g entry to docs/BUILD_LOG.md covering the kit, the texture pipeline, the pixel-look settings, the frame times and what didn't work well. Update docs/DESIGN.md.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- The Modelled Lodge looks like Elliott's Lodge, as solid pixel-art 3D from every angle and zoom.
- It is built up part by part while under construction.
- One setting switches between the two styles.
- All tests pass.
- Finish with a short summary for Elliott covering:
  - the live link;
  - what to try: set Lodge style to Modelled, orbit and zoom round a Lodge by day and night, watch one being built, and try each pixel-look toggle;
  - the screenshots;
  - your own honest view of whether it beats the painted Lodge.
