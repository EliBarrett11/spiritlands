# Stage 11f, part K: one baked picture per building

Each building now has **one** picture, baked once offline onto its own
surfaces. As the camera turns or zooms, only the light changes. The shader
no longer knows where the camera is:
- no view weights;
- no second view;
- no cards;
- no Follow turning.

Everything here is measured on the proxies part P merged (main ed8ccbd), re-baked after the merge.

## What changed

| Where | What |
| --- | --- |
| `tools/bake11f.mjs` (new) | The bake. `npm run art` now runs `process-art.mjs && proxy6.mjs && bake11f.mjs` (`package.json` can't carry a marker, so it is noted here). |
| `public/assets/baked6/` (new) | Per building: colour and maps atlases as WebP with a Low copy of each, two mesh bins, the game json, and a debug json plus label image the game never loads (see Download size). |
| `src/client/proxy/v6.ts` | `parseBaked`/`writeBaked`, `Baked6Info` (what the game reads) and `Baked6Debug` (tests and the turntable). The card/view-weight code is gone (`cardViews`, `viewWeights4`, `CARD_FADE_DEG`). |
| `src/client/proxy/library.ts` | Loads the baked meshes and atlases. High uses the 2048² atlas with anisotropy 4 (`?aniso=`); Low uses the 1024² copy with anisotropy off. Both use mipmaps. Spirit Circle relief is ×1.5 (`SPIRIT_CIRCLE_RELIEF`). |
| `src/client/proxy/material.ts` | The shader: one colour read at the mesh UV and one maps read. See below. |
| `src/client/proxy/shapesView.ts` | No cards, no Follow, no `forceView`. The Spirit Circle is sized by R's `rules6.spiritCircleScale` (the stand-in was dropped on merge). |
| `src/client/proxy/turntable6.ts` | Reads the debug jsons itself. `?debug=shapes6` adds `&atlas=1` (the atlases with their seams), `&low=1` and `&zoom=`. `check()` now counts holes, magenta and black. `stable()` drives `scripts/stable11f.cjs`. |
| `src/client/buildings3d.ts`, `settings.ts`, `ui/settingsPanel.ts`, `hud.ts`, `game.ts`, `relief/buildingLife.ts` | The Follow turning is removed: the setting, the settings row, the HUD button, `FOLLOW_MAX_DEG` and the follow branch. The Campfire is no longer camera-facing; it is baked like the rest. Edits outside K's files are marked `// 11f(K)`. The Relief look keeps its own `FOLLOW_MAX_DEG` in `reliefView.ts`. |
| `scripts/stable11f.cjs` (new) | The stability check (below). |
| `scripts/turn11e.cjs` | The streak test is gone (there is no view blending left to streak); black pixels are counted instead. |
| `scripts/shots11f-renderer.cjs` (new) | The screenshots in `docs/screenshots/stage-11f/renderer/`. |
| `tests/tools/bake11f.test.ts` (new) and `tests/client/shapes6.test.ts` | Tests (below). |

### The shader

- **Vertex stage.** The position is the proxy position plus the baked relief
  (along the normal, faded to 0 at a patch's outline). Balloon parts move
  with the balloon. Pennant vertices sway along the normal by their baked
  sway weight. `vUv = uv`.
- **Fragment stage.** Rise, opacity and holes discards come first. Then:
  1. `maps = texture2D(uMaps, vUv)` (R bump, G cloth, B warm glow, A cyan glow);
  2. cloth shifts `uv.x` by a time sway;
  3. `c = texture2D(uColour, uv)`, whose alpha is the tribe mask;
  4. the tribe tint is applied from the mask.

  Then the unchanged lighting: bump, `BUILDING_LIGHT_MIX`, night glow, the
  cyan pulse, burn/char/collapse and the sun shadow.
- **Camera independence.** `tests/client/shapes6.test.ts` checks it in the
  shader source:
  - no `cameraPosition`, `uCamUp` or view uniform outside the shared haze;
  - `viewMatrix` appears only in `gl_Position`;
  - exactly two texture reads, at `uv`/`vUv`;
  - the only uv lines are `vec2 uv = vUv;` and the cloth shift.

  The colour that reaches the light is therefore a function of the mesh UV
  and time only.

## The bake (tools/bake11f.mjs)

1. **Charts.**
   - Every surface patch of the proxy (`proxyPatches`) is one chart. Both sides of a `double` part are two charts.
   - Grid patches are laid out by arc length, so High and Low share UVs.
   - Lathe bands longer than 900 texels are cut at segment lines.
   - A chart that no painted camera faces gets ×0.1 density.
   - Charts are skyline-packed (tallest first) into 2048² with 4 px padding, at the largest density that fits (at most 2 texels per proxy unit).
   - The Low copy is a 2×2 box downsample.
2. **Per texel**, rasterised from the High mesh (`meshMatchesBake6` checks it has the same triangles as `bake6.subdivide`), a view counts if:
   - the point faces its camera;
   - it passes a depth test against a CPU z-buffer of the proxy from that camera;
   - it lies in the view's crop;
   - the painting is opaque there.

   Score n·v, ×0.85 for the corner views. Colour comes from the exact 11e orthographic UV (`viewUv`).
3. **Keep-together areas** are connected texels where some view paints glow or cloth (doors, windows, banners, lanterns). Each area takes the one view with the best summed score.
4. **Seams.**
   - Inside a chart, where the best view changes, the boundary moves row by row, up to 4% of the building's width, to where the two paintings agree best over ±6 rows.
   - The two views then blend across a band 3% of the building's width, never inside a keep area.
   - A chart's own border is an edge (box corner, roof ridge, part outline), so a view change there needs no blend.
5. **Gap fill.** Texels no view paints grow breadth-first from their chart's painted texels, then two light 3×3 blurs smooth the grown texels. The rest of the atlas grows from everything. Nothing is magenta, empty or pure black.
6. **Same choice for every map.** Bump, glow, cloth, relief and the tribe mask come from the same views and weights. Tribe-keyed pixels are baked as grey with the mask in alpha.

**Deterministic:** two full runs gave byte-identical files (sha1), both with PNG and with the WebP output.

**Time:**
- With PNG output, `npm run art` took 170 s, of which `bake11f` was 61–68 s on one core.
- With WebP output (effort 4), `bake11f` takes 102–114 s (8–22 s per building). WebP encoding is the extra time; effort 6 made the bake 230 s for files about 3% smaller.

### Bin layout (`<id>.high.bin`, `<id>.low.bin`)

All values are little-endian. The header is 16 bytes:
- u32 vertexCount;
- u32 indexCount;
- u32 stride (12);
- u32 version (1).

Then, per vertex, 12 × f32:

| f32 | Meaning |
| --- | --- |
| 0–2 | px py pz: the proxy position (unmoved) |
| 3–5 | nx ny nz: the normal |
| 6–7 | u v: the atlas UV, 0..1, v from the top (textures upload with flipY off) |
| 8 | edge: 0 on a patch's outline, 1 inside (relief fades with it) |
| 9 | part: the part index (balloon parts move with the balloon) |
| 10 | relief: the baked relief, −1..1 (the client pushes it along the normal × edge × amount) |
| 11 | sway: 0..1 (pennant quads with `swayEdge`, 0 at the pole edge; 0 elsewhere) |

Then u32 × indexCount. `v6.ts` `parseBaked`/`writeBaked` read and write it,
with a round-trip test.

P's tower pennant (`swayEdge: [3,0]`) bakes to 374 swaying vertices (weight up to 1).

### Charts, seams and fill per building

"Filled" is the share of chart texels no view paints after the depth test:
undersides, insides, and the space between legs that every painted camera
has occluded. Gap fill covers them.

| Building | texels/unit | charts | seams | keep areas | filled | where the seam texels are (by part) |
| --- | --- | --- | --- | --- | --- | --- |
| lodge | 1.8 | 55 | 127 | 68 | 19.8% | roof 54%, walls 14%, crown 1 9%, crown 3 7% |
| truth_lodge | 1.81 | 20 | 28 | 25 | 15.7% | roof 61%, walls 38%, door 1% |
| ember_lodge | 1.48 | 51 | 186 | 146 | 41.1% | roof 48%, pit 19%, post fr 6%, post bl 6% |
| spear_lodge | 1.61 | 87 | 307 | 163 | 38.2% | back roof 32%, left roof 15%, back wing 14%, yard 9% |
| shade_lodge | 1.66 | 38 | 185 | 10 | 27.7% | roof 40%, crown 1 19%, crown 2 14%, crown 3 11% |
| tower | 1.83 | 120 | 240 | 102 | 51.2% | platform 27%, leg fr 15%, ladder 13%, leg fl 10% |
| dock | 1.84 | 76 | 182 | 55 | 46.3% | deck 61%, roof 22%, crown 1 3%, walls 3% |
| balloon_lodge | 1.6 | 104 | 289 | 144 | 33.3% | deck 34%, balloon 21%, hut 19%, railing 10% |
| spirit_circle | 1.66 | 100 | 342 | 163 | 26.4% | floor 31%, stone −70 10%, altar 7%, stone 70 6% |
| campfire | 1.99 | 46 | 379 | 149 | 12.2% | stones 42%, floor 39%, bundles 9%, fire 2 3% |

The debug json's `seams` list gives each one's part, views, atlas rect and 3D position.

The seam layout:
- On round shapes (the lodge roofs and walls, lathe bands), the seams are vertical lines on the curved surface, roughly halfway between two cameras' azimuths. A round roof has no edge to hide a seam on.
- On boxy shapes (Shade, Spear, Ember, the Tower's platform), most view changes fall on chart borders, which are the box's corners. The listed seams there are mostly short runs left inside faces, where one view is occluded part-way across.

## Colour match per painted view

Method:
1. Draw the baked High mesh unlit from each painted camera (CPU, 1 px = 1 sheet px).
2. Compare it with that view's painting, both blurred 5×5.
3. Count a pixel as **off** if Σ|ΔRGB| > 60.

Each cell reads **off / own off away from seams / off near seams / pixels taken from another view**:
- **off**: share of all painted pixels;
- **own**: of the pixels whose texel took *this* view, the share off that are not within a seam's band;
- **near seams**: off pixels within a seam's band, as a share of all painted pixels;
- **other**: share of pixels whose texel took another view.

| Building | front | right | back | left |
| --- | --- | --- | --- | --- |
| lodge | 35.8 / 0.9 / 4.7 / 42.5 | 54.4 / 2.0 / 6.4 / 67.3 | 28.1 / 0.8 / 3.6 / 29.6 | 52.7 / 1.3 / 5.8 / 73.1 |
| truth_lodge | 34.3 / 0.9 / 2.9 / 43.4 | 47.6 / 0.6 / 2.2 / 58.1 | 32.6 / 0.6 / 2.6 / 40.9 | 49.8 / 0.9 / 2.6 / 62.8 |
| ember_lodge | 42.9 / 0.9 / 5.7 / 47.9 | 40.6 / 0.5 / 5.1 / 46.2 | 50.0 / 1.0 / 7.8 / 55.4 | 42.5 / 0.7 / 5.4 / 48.8 |
| spear_lodge | 41.7 / 2.2 / 9.9 / 47.5 | 46.6 / 1.2 / 10.7 / 59.4 | 46.0 / 1.1 / 7.3 / 57.2 | 47.4 / 1.5 / 11.9 / 56.6 |
| shade_lodge | 42.8 / 0.9 / 4.6 / 45.8 | 55.8 / 1.3 / 4.9 / 61.4 | 41.4 / 0.8 / 3.3 / 44.2 | 54.8 / 1.1 / 4.6 / 59.5 |
| tower | 43.1 / 2.3 / 12.0 / 49.3 | 37.1 / 1.3 / 11.0 / 41.6 | 18.2 / 0.8 / 5.4 / 22.4 | 41.5 / 1.7 / 12.9 / 51.7 |
| dock | 51.0 / 3.7 / 11.4 / 53.9 | 53.9 / 2.9 / 10.6 / 58.7 | 51.8 / 3.9 / 8.7 / 54.0 | 45.4 / 4.3 / 9.9 / 46.1 |
| balloon_lodge | 35.9 / 2.4 / 12.6 / 37.9 | 53.5 / 2.4 / 12.1 / 68.0 | 20.5 / 1.2 / 6.5 / 19.3 | 58.0 / 3.4 / 14.0 / 72.0 |
| spirit_circle | 26.5 / 2.0 / 12.5 / 23.1 | 52.6 / 2.5 / 14.2 / 59.3 | 22.8 / 1.6 / 9.3 / 23.3 | 58.0 / 3.8 / 17.1 / 64.8 |
| campfire | 27.7 / 1.9 / 9.2 / 29.1 | 52.1 / 3.1 / 10.7 / 67.2 | 43.2 / 2.8 / 10.2 / 53.2 | 51.6 / 2.7 / 10.7 / 70.5 |

**The 4% target is not met as stated, and this is not because of seams.**
- Where a pixel's texel took that same view, the bake reproduces the painting: 0.5–2.5% off away from seams for most buildings. The exception is the Dock at 2.9–4.3%; its left view is the only own-view figure over 4%.
- Almost all of the "off" share is pixels whose texel took a *different* view. A side wall seen at a corner camera is painted from the side camera that faces it better, and a roof facet comes from the camera above it.
- There, the four paintings themselves disagree by more than the threshold. The views were painted separately and differ in colour, light and detail placement, which the 5×5 blur does not hide.
- A single picture per building cannot match all four paintings at once. This is the cost of a picture that does not change as the camera turns.
- **Decision (lead): keep the prompt's weighting.** That is ×0.85 for the corner views and no extra weight for the front. A steady building matters more than a perfect match from one angle. Weighting the front would make the front match better and move the mismatch to the back and sides.

**Summary:** 18–58% of each painted view's pixels are off. Where a texel took that same view, only 0.5–4.3% are off away from seams.

The match is measured on the bake before WebP compression. Compression adds a mean error of about 1.7 per channel, well under the threshold of 60 summed over RGB.

Seams that do sit on edges:
- the box-corner and ridge view changes (chart borders): Shade, Spear and Ember lodges, Tower platform, Dock walls;
- the stones' outlines on the Spirit Circle and Campfire.

Seams that do not sit on edges are all on curved surfaces with no edge to use:
- lodge and Truth Lodge roofs and walls;
- the Balloon Lodge balloon;
- the Dock deck (long and flat; occluded under the roof from two views).

## Stability (scripts/stable11f.cjs)

Setup:
- SwiftShader, 768² render target, pitch 55°, unlit (neutral light).
- 81 frames: every 5° round a full turn at zoom 1, plus zooms 0.6, 1.4 and 2.2 at 0°, 45° and 135°.
- 200 sample points per building, picked by the bake on smooth, unkeyed texels away from seams and keep areas (listed in the debug json).
- Each frame draws the atlas UV, then the unlit colour, and reads each sample point wherever it is visible.

The deviation is Σ|ΔRGB| from the point's median over the frames, in 0..765 units.

The main numbers count only observations where the pixel covers at most 4 texels (`--foot`). Beyond that, mipmapping at grazing angles changes the colour legitimately. The "all" columns count every observation.

**High** (2048² atlas, anisotropy 4)

| Building | points seen | observations | max | 95th pct | 99th pct | mean | within 12 | all: obs | all: 95th | all: max |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| balloon_lodge | 144/200 | 3067 | 9 | 4 | 6 | 0.97 | 100.0% | 10483 | 9 | 121 |
| campfire | 147/200 | 3202 | 25 | 3 | 6 | 0.9 | 99.9% | 10444 | 7 | 109 |
| dock | 48/200 | 1180 | 9 | 4 | 9 | 1.3 | 100.0% | 8122 | 9 | 71 |
| ember_lodge | 146/200 | 3623 | 9 | 4 | 6 | 0.85 | 100.0% | 12708 | 9 | 154 |
| lodge | 29/200 | 864 | 9 | 4 | 9 | 1.31 | 100.0% | 4953 | 15 | 155 |
| shade_lodge | 135/200 | 3411 | 9 | 4 | 9 | 0.99 | 100.0% | 12436 | 6 | 186 |
| spear_lodge | 88/200 | 4329 | 7 | 3 | 6 | 0.79 | 100.0% | 8351 | 11 | 130 |
| spirit_circle | 125/200 | 1554 | 4 | 2 | 3 | 0.76 | 100.0% | 10199 | 7 | 171 |
| tower | 53/200 | 785 | 9 | 6 | 6 | 1.17 | 100.0% | 5788 | 13 | 130 |
| truth_lodge | 114/200 | 2015 | 42 | 4 | 13 | 1.19 | 98.3% | 13165 | 16 | 216 |

**Low** (1024² atlas, Low mesh)

| Building | points seen | observations | max | 95th pct | 99th pct | mean | within 12 | all: obs | all: 95th | all: max |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| balloon_lodge | 149/200 | 2934 | 9 | 4 | 6 | 0.97 | 100.0% | 10405 | 19 | 104 |
| campfire | 142/200 | 3297 | 6 | 3 | 4 | 0.83 | 100.0% | 10569 | 15 | 114 |
| dock | 46/200 | 1116 | 9 | 4 | 9 | 1.26 | 100.0% | 8152 | 22 | 121 |
| ember_lodge | 145/200 | 3598 | 9 | 3 | 6 | 0.81 | 100.0% | 12917 | 21 | 137 |
| lodge | 33/200 | 950 | 50 | 4 | 9 | 1.34 | 99.9% | 4989 | 34 | 165 |
| shade_lodge | 140/200 | 3428 | 9 | 4 | 9 | 0.96 | 100.0% | 12518 | 13 | 97 |
| spear_lodge | 89/200 | 4323 | 6 | 3 | 6 | 0.77 | 100.0% | 8304 | 15 | 182 |
| spirit_circle | 124/200 | 1597 | 17 | 2 | 3 | 0.77 | 99.8% | 10256 | 17 | 150 |
| tower | 39/200 | 584 | 23 | 6 | 6 | 1.28 | 99.5% | 5886 | 28 | 127 |
| truth_lodge | 114/200 | 1929 | 47 | 4 | 13 | 1.23 | 97.9% | 13028 | 28 | 194 |

**Reading.**
- **Typical change.** With footprint ≤ 4, the 95th percentile is 2–6 units out of 765, about 1 sRGB step per channel. On High, 98.3–100% of observations are within 12; on Low, 97.9–100%.
- **Maxima.** The worst cases are single observations right at a part's outline, where the 768 px render and the atlas rect meet (the Truth Lodge crown at 42/47, the Lodge on Low at 50, the Tower plume on Low at 23).
- **"All" columns.** They include grazing views and outline pixels, where mip filtering mixes in neighbouring texels (the colour of the same texel area, filtered).
- **Not every point is seen.** Some sample points are never visible at pitch 55°: undersides and insides. The Lodge (29–33 of 200) and Dock (46–48) see the fewest, because their samples cluster on the roof's inner faces and under the deck.

After the WebP change, stability was re-run on three buildings (the same 81 frames, 768 px). The 95th percentile is unchanged; the mean rose by at most 0.33 units out of 765.

| Building | High p95 before → after | High mean | Low p95 before → after | Low mean |
| --- | --- | --- | --- | --- |
| lodge | 4 → 4 | 1.31 → 1.31 | 4 → 4 | 1.34 → 1.32 |
| tower | 6 → 6 | 1.17 → 1.49 | 6 → 6 | 1.28 → 1.61 |
| spirit_circle | 2 → 2 | 0.76 → 0.83 | 2 → 3 | 0.77 → 0.98 |

## Download size

**What alpha means in the colour atlas.** It is the **tribe mask**, not coverage:
- 0 means no tribe colour, and the RGB is the painting as it is;
- 255 means all tribe colour, and the RGB is the grey key that the shader tints with the tribe's colour.

So the ~3.5M texels with alpha 0 are the visible picture. Only the 397k with alpha 255 are tribe-coloured (banners, trims). The RGB under alpha 0 must be kept exactly, which is why the encoder runs with `exact`.

The PNGs were large because the painted detail compresses badly losslessly, not because of hidden fill.

**Changes:**
- **Colour atlas.** WebP with lossy RGB at quality 90 (`COLOUR_QUALITY`) and lossless alpha, so the tribe mask is exact. The mean RGB error is about 1.7 per channel; at most 0.4% of texels move more than 30 summed over RGB.
- **No pure black.** A colour texel with every channel under 8 is lifted to 8 (`DARK_FLOOR`). After encoding, the bake decodes the file again; any texel that came out pure black is lifted further and the file encoded again.
- **Maps atlas.** Lossless WebP: bump, cloth and both glows are exact.
- **Game json.** `<id>.json` now holds only what the game needs (about 0.7 KB). Charts, seams, keep-together areas, the colour match, the stability samples and stats moved to `<id>.debug.json`. That file is read only by the tests and `?debug=shapes6`; it was up to 155 KB inside the game json.
- **Label image.** `<id>_label.webp` (lossless, about 25 KB) is listed only in the debug json.
- **Verified.** A Playwright run of a game page requested only `<id>.json` for every building, plus, for the buildings on the map, `<id>.high.bin`, `<id>.webp` and `<id>_maps.webp`. A test also checks that the loader (`library.ts`) names no label or debug file.

The table shows the bytes one building downloads (json + mesh + colour + maps), in MB:

| Building | High before | High after | Low before | Low after |
| --- | --- | --- | --- | --- |
| lodge | 10.55 | 1.94 | 3.09 | 0.72 |
| truth_lodge | 10.38 | 1.96 | 3.00 | 0.74 |
| ember_lodge | 8.61 | 1.86 | 2.54 | 0.66 |
| spear_lodge | 9.18 | 1.98 | 2.77 | 0.75 |
| shade_lodge | 6.97 | 1.64 | 2.16 | 0.62 |
| tower | 8.01 | 1.63 | 2.49 | 0.64 |
| dock | 8.49 | 1.64 | 2.50 | 0.61 |
| balloon_lodge | 10.13 | 2.25 | 3.02 | 0.85 |
| spirit_circle | 10.64 | 2.14 | 3.24 | 0.82 |
| campfire | 9.39 | 1.63 | 2.92 | 0.62 |

All of `public/assets/baked6` went from 120.2 MB to 26.7 MB (debug files included).

Of a High building's ~1.9 MB:
- the colour atlas is 0.6–0.9 MB;
- the maps atlas 0.5–0.7 MB;
- the mesh bin 0.34–0.69 MB (uncompressed f32; a server's gzip would shrink it further).

`tests/tools/bake11f.test.ts` fails if any building passes 3 MB on High or 1 MB on Low.

Frame times were not re-measured. The GPU textures are the same RGBA8 with mipmaps; only the file format changed.

## Frame times

Method:
- `node scripts/perf3d.cjs <port> 40 10 --looks=shapes` (SwiftShader), run back to back.
- 11e is e11a79e, served from a temporary worktree on 5193; 11f is this branch on 5192, with P's proxies and the final bake.
- Times are milliseconds per frame (median, p95). Draw counts and triangles are medians.

| | 11e High | 11f High | 11e Low | 11f Low |
| --- | --- | --- | --- | --- |
| frame median | 4216.5 | **3499.9** | 2516.5 | **1966.6** |
| frame p95 | 4549.8 | **3833.2** | 2816.6 | **2183.3** |
| JS median | 8.0 | 8.2 | 8.1 | 7.6 |
| draw calls | 235 | 217 | 218 | 200 |
| triangles | 2 647 845 | 2 985 559 | 1 692 722 | 1 780 028 |

11f is 17% faster on High and 22% faster on Low, though it draws more
triangles (P's thin parts are now geometry, drawn twice). The gains come from:
- one texture read per map instead of two views' worth of reads;
- no per-fragment view weights;
- 18 fewer draw calls, now that cards are gone.

An earlier run on the 11e proxies (before P's merge) gave 3433 ms vs 4683 ms (High) and 1950 ms vs 3000 ms (Low).

## Other checks

- **Turn check:** `node scripts/turn11e.cjs 5192` (24 turns per building, unlit, no AA). No holes and no magenta. Black share is at most 0.06% (Tower at 165°, where its dark leg shadow is painted almost black). It passes.
- **`tests/tools/bake11f.test.ts`:**
  - every building is baked;
  - charts lie inside the atlas and don't overlap, padding included;
  - no seam runs through a keep-together area (from the label image);
  - no magenta or empty/black texel in the High or Low atlas (as decoded from the WebP);
  - at most 3 MB per building on High and 1 MB on Low; no debug data in the game json; the loader names no debug file;
  - mesh UVs lie inside their charts;
  - edge, sway and relief are in range.

## Screenshots (docs/screenshots/stage-11f/renderer/)

- `day-000` … `day-180`: every building on the turntable at 0/45/90/135/180°, noon.
- `night-045`, `night-135`, `dusk-090`: night and dusk light; the glow and cyan pulse come from the baked maps.
- `low-045`: the Low quality.
- `atlas-<id>`: each building's atlas. Chart borders are grey, seams red and keep-together areas cyan; dashes show the view each texel took (white front, red right, green back, blue left).

## Weak spots

- **Colour match:** see above. A single picture can't equal four paintings that disagree with each other.
- **Thin parts seen edge-on.** At 90° and 270°, the crowns, plumes and the Dock's clutter (P's double-sided thin parts) are seen side-on. They show as busy slivers that take their colour from the nearest painted view.
- **Occluded surfaces** (Tower 51%, Dock 46%, Ember 41% of chart texels) are gap-filled from their neighbours. They are rarely seen at pitch 55°, but under the Tower's platform the colour is smeared. They also take atlas space: a second pass that shrinks mostly-hidden charts would raise density for the rest.
- **Ragged seams.** Seams are moved row by row, so they are ragged at texel scale. The 3% blend band hides this in the colour, but the atlas view shows it.
- **Atlas density.** Density is 1.5–2 texels per proxy unit; the paintings are about 1 sheet px per unit. This is enough, but the Ember Lodge (1.48) is the softest.
- **Lossy colour.** WebP at quality 90 changes about 0.4% of colour texels by more than 30 (summed over RGB), mostly on hard painted edges. Nothing shows in the turntable or atlas screenshots; closer zooms were not checked.
- **Dock lantern post.** It still stands up as a long pole: a proxy matter.
