# Stage 11d, part B: relief units (the client)

Part B of stage 11d (see `stage-11d-contract.md`). Units are drawn as softly rounded reliefs. The light falls on them from the side it comes from, and they cast shadows with their true outline. A remembered setting switches this off. Everything here is client-only, with nothing in `src/sim/`. Part A's depth strips are merged in, and all 82 unit pictures load their strip (`atlas.json` `animations[id].depth` and `sprites[id].depth`).

## Files

| File | What |
| --- | --- |
| `src/client/relief/unitDepth.ts` | The unit depth texture: one R8 texture at half the packed atlas's size, sharing its UVs. It holds the pipeline's strips, or the client fallback (the contract's formula) where a picture has none. |
| `src/client/relief/unitBatch.ts` | The instanced relief grid and its shader (main and shadow pass), the constants, and the CPU copies of the vertex placement and relief normal used by the tests. |
| `src/client/relief/unitRelief.ts` | The router (`SpriteBatch.divert`), the three distance steps and their dithered fades, the shadow pass, and the debug tuning. |
| `src/client/relief/unitReliefSetting.ts` | The Unit relief switch: the setting, `?unitrelief=`, and change listeners. |
| `src/client/relief/unitMatch.ts`, `scripts/unitmatch.cjs` | The headless match check (relief against the flat frame). |
| `src/client/relief/unitScene.ts` | `?debug=unitrelief` (a Lodge with every role in front, close up) and `?debug=perfunits` (a 300-unit battle), both on a paused world. |
| `src/client/relief/unitTurntable.ts` | `?debug=anims`: the depth strip under each sheet, and the relief turntable. |
| `scripts/perfunits.cjs` | The frame-time measurement. |
| `tests/client/unitRelief.test.ts` | Tests (13, about 0.3 s). |

Edits to existing files:
- `spriteBatch.ts`: the `divert` hook at the top of `add`.
- `entityView.ts`: `unitBlob`, which scales the soft blob under units and on the debug pages' sheets.
- `sunShadow.ts`: `render(..., clear = true)`, so the units can add to the map after the shapes.
- `proxy/material.ts`: `lightOn` moved into an exported `LIGHT_ON_GLSL`, unchanged, so the units reuse it.
- `settings.ts`: `unitRelief`.
- `ui/settingsPanel.ts`: the Unit relief row.
- `hud.ts`: a toggle, an amount slider and a readout line.
- `animsDebug.ts`: the strips and the turntable.
- `game.ts`: the wiring, the shadow pass condition, `window.spirit.unitRelief`, and the two debug scenes.

## Method

**Routing.** While Unit relief is on, `SpriteBatch.add` offers each sprite to `UnitRelief.divert` first. Any frame of a unit sheet or still (the depth texture's frame set) is drawn as relief, and everything else stays a flat sprite. That covers the units, the corpses, units sitting in canoes and balloons, and the debug pages' units, all through the existing calls. Some things stay flat:
- the silhouettes of hidden own units (their own batch);
- build ghosts and grounded or building pictures;
- the swimmers' cropped tops (`topOf` makes a new frame).

**The grid.** Each unit is an N x N grid in the same place and size as the flat quad. The vertex shader copies the sprite shader's placement:
- it faces the camera with the stage 4b lean;
- the anchor and the mirror;
- the pose (scale, shear and rotation about the anchor, so ragdoll spin and falls still work).

The texture position is worked out from the grid corner alone. The vertex shader then looks the depth up at that UV and pushes the vertex along the picture's normal, toward the camera, by `depth x UNIT_DEPTH_MAX x UNIT_RELIEF x frame height x pose scale y`. The texture position never changes. Everything else the flat sprite does is copied as well:
- the 9b cross-fades (complementary dither halves);
- opacity (dithered), including the hidden-Shade shimmer, which is just opacity;
- tribe-key recolour;
- hit flash and fog grey;
- hover highlight;
- haze.

**Depth.** As with the flat sprite, every pixel takes the depth of the ground at the unit's feet (`iDepthPos`, the same stage 11 foot bias). Buildings hide units exactly as before, and the silhouette batch (`GreaterDepth`) still finds hidden units. The turntable alone uses the relief's own depth (`uRealDepth`).

**Batches.** There is one instanced draw call per distance step, and the three steps cover every sheet. The packed atlas holds all the sheets, and each instance carries its frame's UVs, mirror, tribe, pose and effects.

## Constants (`unitBatch.ts`, `unitRelief.ts`)

| Constant | Value | What |
| --- | --- | --- |
| `UNIT_RELIEF` | 0.17 | Push at depth 1, as a share of the frame height. The strips store depth / 1.2, so white pushes 0.204 of the height. |
| `UNIT_LIGHT_MIX` | 0.5 | How much of the relief normal's change in light is added. |
| `UNIT_GRID_NEAR` / `MID` / `FAR` | 40 / 16 / 1 | Grid cells a side. Far is the flat quad. |
| `UNIT_LOD_NEAR` / `UNIT_LOD_MID` | 16 / 60 world units | Distance from the camera where the steps change. On Low quality they are scaled by `UNIT_LOD_LOW` = 0.6. |
| `UNIT_LOD_FADE` | 5 world units | Width of the dithered cross-fade round each step. |
| `UNIT_BLOB_SHADOWED` | 0.45 | Strength of the soft blob under a unit while it casts a real sun shadow. |
| `UNIT_DEPTH_SCALE` | 0.5 | Size of the depth texture against the atlas. |

## Distance steps

`unitLod(d)` gives each step a share (lo, hi] of the same 4x4 Bayer threshold. Inside a fade, one step draws `th > t` and the next draws `th <= t`, so no pixel is drawn twice or missed. The cross-fade and opacity dithers are subsets of the same pattern, so they compose correctly (this is tested). The far step is the 1-cell grid with the same shader, so all three steps light alike. The normal comes from the depth in the fragment shader, not from the grid. Only the outline's tiny push differs between steps, which is why the switch doesn't pop.

From the default camera (distance 55) almost every unit is at the mid step. The 40-grid is only for close-up zoom (under 16 units). With the first try of 26 units, about 250 units of the battle were at the near step at distance 18, which was 1.6 M triangles; see below.

## Lighting

The fragment shader works out the relief normal from four depth samples, one depth texel apart (central differences). It turns them into world tangents using the posed picture's axes (`vEx`, `vEy`) and the signed u step per grid column. The u step is negative when mirrored, so **mirroring flips the normal's sideways part**. The test checks this both on the CPU copy and on the shader line.

The light is the 11c buildings' `lightOn` (sun, moon, hemisphere ambient and spell flash):

```
lit = flat sprite's colour + nightGrade(picture) x (lightOn(relief normal) - lightOn(picture normal)) x UNIT_LIGHT_MIX
```

The flat sprite's colour is `shade(picture, ground normal x 0.8 + facing x 0.2)`, exactly as `spriteBatch.ts` does it. Part of the picture that faces straight out keeps its flat colour. Bulges brighten on the light's side and darken on the other. With the mix at 0 the result is the flat sprite exactly.

My first version was the prompt's literal `picture x mix(1, lightOn(relief) / lightOn(plane), mix)`. With a low side sun, the ratio blew up where the plane got only ambient light, which washed out and recoloured the lit side. The additive form is that formula expanded to first order (`lit ≈ flat x (1 + mix x Δlight / light)`) without the division.

The stage 11 effect light pools (`fxPointLights`) use the flat sprite's light normal mixed toward the relief normal by the same mix. The stage 11 moonlit rim (alpha edge, top and sides) is unchanged. At noon from the default camera the sun is high and the picture normal and relief normals catch about the same light, so a unit looks almost like its flat frame (see `lodge_noon_*`).

## Shadows

The shadow pass is the same shader with `SHADOW_PASS`. It has the same placement, push, alpha test and dithers, and writes no colour.

In that pass the picture stands straight up and turns about its up axis to face the sun, choosing the side nearer the camera so the outline isn't mirrored. A card facing the camera would cast only a sliver when the sun is to one side. Facing the sun, it always casts the unit's real outline, and the shadow doesn't swing as the camera orbits.

Near units cast with the 16-grid geometry. It shares the same instance buffers, and the outline comes from the alpha test, not the grid.

`game.ts` draws the 11c `SunShadow` map whenever the Shapes look has shapes **or** Unit relief has units. Shapes clear the map, then units add to it (`render(..., clear = false)`). The terrain samples it, so unit shadows fall on the ground in every building look. Units don't sample the map: they don't receive their own or the buildings' shadows, as before.

The soft blob under each unit stays as a faint contact shadow (`UNIT_BLOB_SHADOWED` = 0.45) while the map is drawn. At night (no map) and with relief off it is at full strength.

## Switching

- **Setting:** `settings.unitRelief`, remembered and on by default.
- **Settings panel:** a "Unit relief" On/Off row on the Game page.
- **URL:** `?unitrelief=0` (or `off`/`flat`) starts it off for one visit only; `?unitrelief=1` starts it on. Picking one in the panel ends the visit's choice.
- **Debug HUD (F3):** "Unit relief: on/off" button, an amount slider (0 to 0.5) and a readout line `units relief on, amount 0.17 (near n, mid n, far n)`.
- **Console:** `window.spirit.unitRelief`, with:
  - `get()`, `set(on)` (remembered) and `setAmount(x)`;
  - `setLightMix(x)`, `amount`, `lightMix` and `stats`;
  - `view` and `depth`;
  - `match(ids, fovs, images)` (the match check).

All of it is live: the router reads the switch on every sprite.

## ?debug=anims

Under every sheet is its depth strip (white near), from the pipeline's strip or the fallback, with the frame on screen outlined in gold.

**T** opens the turntable. It shows one role at a time: the still and every sheet of that role, every frame playing (`,` and `.` change the role). Each picture is relief, turning ±72° about its up axis, under a light circling round. It uses its own canvas and renderer and a copy of the light, so the game's light is untouched. Its tone mapping exposure is 0.75 (the game's is 1.1), because there is no colour grade on the plain backdrop. The caption counts the sheets that use pipeline strips: 16/16 for the Kin and 11/11 for the Shieldbearer.

## Tests

`tests/client/unitRelief.test.ts`, 13 tests, about 0.3 s:
- grid sizes and constants;
- relief never changes a vertex's texture position (with depth, mirror and pose; also the shader's uv line);
- the push runs only along the picture normal, by `depth x UNIT_RELIEF x 1.2 x height`;
- mirroring flips only the normal's sideways part (CPU copy, and the shader's signed u step);
- every unit sheet and still is listed for depth, and manifest strips are read;
- the fallback is cell-sized, zero outside the main shape (specks dropped) and bulges inside;
- largest-shape filtering;
- strip blitting stays in its rect with the right row order;
- the distance steps partition the dither pattern with no gaps;
- the setting (default on, remembered, bad values cleaned) and `?unitrelief=0` (visit only, ended by `set`);
- the panel, HUD and `window.spirit` go through the switch.

The whole `npm test` run: 56 files, 598 tests, 75.5 s on this machine (the limit is 90 s).

## Match scores (`node scripts/unitmatch.cjs`)

Each picture's first frame is rendered off screen in the real shaders, relief (40-grid, `UNIT_RELIEF` 0.17, pipeline strips, light mix 0) against the flat sprite batch. The score is the share of pixels covered by either render that differ: covered by only one, or a channel more than 40/255 apart. The limit is 2%.

| Picture | Pixels | Straight on (orthographic) | Game camera (perspective, fov 50, 9 units: the closest zoom) |
| --- | --- | --- | --- |
| kin_idle_loop | 23279 | 0.00% | 2.18% |
| spiritcaller_idle_loop | 27081 | 0.00% | 2.61% |
| spearbearer_idle_loop | 28150 | 0.02% | 1.30% |
| emberthrower_idle_loop | 25844 | 0.07% | 1.58% |
| truthsinger_idle_loop | 25668 | 0.00% | 1.43% |
| shade_idle_loop | 52228 | 0.08% | 2.02% |
| wanderer_idle_loop | 24241 | 0.00% | 1.95% |
| kin_idle (still) | 21980 | 0.00% | 1.53% |
| spiritcaller_idle | 24131 | 0.00% | 1.76% |
| spearbearer_idle | 29499 | 1.36% | 1.32% |
| emberthrower_idle | 25720 | 0.08% | 1.26% |
| truthsinger_idle | 26064 | 0.25% | 0.91% |
| shade_idle | 25364 | 0.00% | 0.77% |
| wanderer_idle | 23062 | 0.33% | 1.40% |

- **Straight on** (along the picture's normal) every role's idle frame is within 2%, nearly all at 0%. The push moves vertices only along the view.
- **Perspective at the closest zoom**: pushed parts are nearer, so slightly larger. That gives 1 to 2.6%, mostly one-pixel shifts at texel edges. At the default zoom (55 units) the shift is about six times smaller.
- **Earlier version**: a near-orthographic 2° perspective camera from 50 units scored 2.6 to 10.8%. The pushes' off-axis shift moved nearest-filtered texel edges by about a pixel. That is why the straight-on case is now truly orthographic.

## Frame times (`node scripts/perfunits.cjs 5174 30 6`)

**Measured** on 2026-12-12 in this container: headless Chromium, ANGLE on SwiftShader (a CPU rasteriser, no GPU), 1280 x 800, `?debug=perfunits` (300 battle units plus about 45 village and rival units, two tribes), world paused, 30 frames after 6 warm-up frames. SwiftShader has no GPU timer, so ratios matter more than absolute times, and its run-to-run noise is about ±10%. The two distance-34 rows were measured in one paired run. Triangles are summed over every pass, the sun shadow pass included.

| Camera distance | Quality | Relief | Frame mean / p95 (ms) | JS in frame (ms) | Draw calls | Triangles | Units near / mid / far |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 34 (page default) | High | off | 2160 / 2367 | 10.3 | 173 | 0.99 M | flat |
| 34 | High | on | 2418 / 2750 | 13.0 | 177 | 1.30 M | 0 / 311 / 35 |
| 34 | Low | off | 1168 / 1350 | 9.4 | 156 | 0.93 M | flat |
| 34 | Low | on | 1338 / 1617 | 9.4 | 160 | 1.10 M | 0 / 169 / 177 |
| 18 (close) | High | off | 2544 / 2917 | 10.8 | 137 | 0.95 M | flat |
| 18 | High | on | 3232 / 3700 | 12.5 | 143 | 1.58 M | 85 / 227 / 34 |
| 18 | Low | off | 1378 / 1584 | 10.3 | 120 | 0.90 M | flat |
| 18 | Low | on | 1773 / 2033 | 10.8 | 124 | 1.21 M | 0 / 307 / 39 |

- **Relief cost:** +4 to 6 draw calls (three steps plus their shadow passes). +0.17 to 0.31 M triangles at battle zoom, about half of it the shadow pass. +0.63 M at distance 18.
- **SwiftShader ratio:** relief on costs 1.12x (High) and 1.15x (Low) the flat frame at distance 34, and 1.27x to 1.29x at distance 18.
- **SwiftShader overstates vertex work:** it runs the vertex shader on the CPU, and each grid vertex does one texture read.
- **JS:** +0 to 3 ms (instance packing for 350 units; noisy).
- **First try:** with the near step at 26 units and near shadows on the 40-grid, distance 18 High was 2.71 M triangles and 1.37x. Moving the near step to 16 and casting near shadows with the 16-grid brought it to 1.58 M and 1.27x.

**Estimated** (not measured) for a mid-range laptop (Intel Iris Xe class integrated GPU, or a GTX 1650 class GPU):
- **Vertex work:** at battle zoom, 0.3 M extra vertices with one texture read each.
- **Fragment work:** the unit pixels already drawn now do four more depth reads and two extra `lightOn` calls, on about 5 to 10% of the screen.
- **Shadow pass:** one more 2048² depth pass when Shapes isn't already drawing one. It is cheap at about 0.16 M triangles.
- **Total:** about 0.5 to 1.5 ms a frame on Iris Xe, and under 0.5 ms on a GTX 1650. So a 300-unit battle should keep 60 fps at High wherever the flat look has about 2 ms to spare. This is not measured on real hardware, since this container has no GPU.

**What I'd cut, in order, if it doesn't hold 60 fps:**
1. On Low, no unit shadows; keep the full blob.
2. Mid grid 16 to 10 (60% fewer triangles at battle zoom; hardly visible on a 30-pixel unit).
3. Far step past 40 instead of 60.
4. The shadow pass's mid units on the flat quad.
5. Near step 16 to 12.

## Screenshots (`docs/screenshots/stage-11d/client/`)

- `lodge_<noon|dusk|night>_<relief|flat>.png`: `?debug=unitrelief`, every role in two rows in front of a Lodge (camera turned 180°, distance 9).
  - The hidden own Shade shimmers at the left.
  - At night the back row catches the doorway pool from the side and the moon rim shows.
- `sidelight_<relief|flat>.png`: a Shieldbearer close up with a low sun from the camera's right. The relief is brighter on the right of the body and the limbs and darker on the left. The mirrored unit at the right edge is lit from the same side.
- `battle_relief.png`: `?debug=perfunits`, both armies with their unit shadows.
- `anims_strips.png`: `?debug=anims` with the depth strips under each sheet.
- `turntable_<kin|shieldbearer|shade>.png`: the relief turntable.

Checked by eye (SwiftShader):
- No holes or cracks (the grid is continuous, and the alpha test cuts the outline exactly as the flat sprite's).
- No swimming. The texture position never moves, and the turn is the same as the flat sprite's.
- Shadows have the true outline.
- The fades between steps are invisible from the default camera.

## Known issues

- **Shadow mirror pop.** The shadow card faces the sun from the camera's side. When the camera orbits through 90° from the sun, the shadow outline flips to its mirror image in one frame. It is rarely noticeable, since the outline is roughly symmetric and blurred by PCF.
- **No self-occlusion in the game.** Units keep the feet's depth, needed for buildings and silhouettes. Seen straight on, as units always are, the grid doesn't fold, so this doesn't show. The turntable, seen from the side, uses real depth.
- **No shadows received.** Units don't receive sun shadows (from buildings or each other), as before.
- **Weak at noon by design.** The relief's light is subtle at noon and from the default camera: the 0.5 mix keeps the painted shading in charge. It shows most with a low sun from the side and in the doorway pools at night. Raise `UNIT_LIGHT_MIX` (the debug `setLightMix`) to try more.
- **Ignored fields.** `strip.max` is read but not used: the client assumes 1.2, as the contract fixes.
- **Unreliable file watching.** `vite` here doesn't always pick up changed files, including files added under `public/`. Restart the dev server after merging or editing before taking shots.

## After part A's strips

They are merged (main at 550b387, merged into this branch), and nothing needed changing: every unit picture loads its strip (82/82), and the match scores above are with the strips. The client fallback remains for any picture without a strip. Its cells follow the contract's size and formula, so a missing strip looks about the same.
