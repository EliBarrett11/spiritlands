# Build log

## Stage 1: setup and planet (2026-12-08)

Prompt: [`prompts/stage-01-setup-and-planet.md`](prompts/stage-01-setup-and-planet.md)

### What was built

- **Project:** Vite, strict TypeScript, Three.js and Vitest, using npm. Scripts: `dev`, `build` (type-check, then bundle), `test` and `art`. Vite `base` is `/spiritlands/`. `.github/workflows/deploy.yml` runs the tests, builds and deploys to GitHub Pages on every push to `main`. It can also be started by hand.
- **Sim core (`src/sim/`):**
  - 16.16 fixed-point maths with exact integer multiply and divide (products are split so nothing exceeds 2^53).
  - Integer square root.
  - Sine and cosine from a 1,025-entry quarter-wave table, interpolated.
  - mulberry32 RNG owned by the match.
  - Command type and `CommandQueue`.
  - `step(state, commands)` at 10 ticks per second.
  - FNV-1a checksum over the full state, including every planet height.
- **Planet:**
  - Cube-sphere, 6 × 64 × 64 integer heights from −60 to 120.
  - Domain-warped fractal value noise for continents, positive-only hills, and ridged noise for mountains that are masked toward continent interiors.
  - Sea level is set from the sorted noise values, so land is always 40.0%.
- **Rendering (`src/client/`):**
  - Terrain is split into 96 patches of 16 × 16 quads (4 × 4 per face), with smooth normals shared across face edges. `PlanetView.fillPatch()` rebuilds a single patch.
  - The terrain shader blends 5 triplanar textures by height and slope, broken up with noise. It uses `textureGrad` so it can skip textures that have no weight. Filtering is nearest-neighbour with mipmaps.
  - Water is a second mesh at sea level on the same grid, carrying the depth under each vertex. Its shader shifts colour with depth, has animated ripples and sun glint, and draws a foam band at the shore.
  - The atmosphere is a back-faced shell. Its shader uses the air density at the ray's closest approach to the planet, so it glows as a rim from space and fills the sky when the camera is near the ground.
  - The sun orbits once every 2,400 ticks (4 minutes). There is a starfield and a sun sprite.
- **Camera:**
  - Left-drag spins the globe, and a fling carries on with inertia. Right-drag turns the view.
  - The scroll wheel zooms smoothly on a log scale, from a whole-globe view down to about 4.5 units from the ground. The view tilts up to 68° toward the horizon as it zooms in.
  - The camera is pushed out above the highest ground under and around it.
- **HUD:** shows fps, tick, checksum, seed and land %. The seed is read from `?seed=` or picked at random and written to the URL. **N** loads a new random seed in place.
- **Art pipeline (`tools/process-art.mjs`):**
  - File names are matched loosely.
  - Magenta is keyed out with a distance tolerance, edge fringe is pulled toward clean neighbours, and stray specks are removed.
  - Sheets are split by gaps or by grid. All frames of an animation are placed on one full-size canvas around a shared anchor before scaling, so every frame is resampled on the same grid.
  - Textures are made seamless with a dithered half-offset cross-fade.
  - Missing textures get procedural pixel-art placeholders.
  - Output is `public/assets/{textures,sprites,anims,icons}/` and `atlas.json`.
- **`?debug=sprites`:** shows every animation (playing at 8 fps), the full animation strips, sprites, icons, and textures tiled 2 × 2 to show seams. Each is on a checkerboard with the anchor and ground line marked, and anything missing is listed.

### Decisions

- **Integer-only intermediates.** `fxMul` splits operands into 16-bit halves rather than relying on double precision. `fxDiv` and `isqrt` start from a float guess but then correct it exactly with integer checks. The sine table is generated once and committed as integer literals.
- **The terrain seed comes from the match RNG** (the first draw), so the RNG really is the only source of randomness.
- **Shared edges by construction.** Grid points use integer cube coordinates `2i − (N − 1)`, so shared edges get the same integer point on both faces, and therefore the same height. A test checks this.
- **Exact land fraction.** Using a percentile for sea level makes every seed come out at exactly 40% land.
- **Sun direction is client-side and cosmetic.** It is computed from the tick (`DAY_TICKS = 2400`), plus a visual phase chosen at load so the first view is in daylight. If day and night ever affect gameplay, the phase must move into the sim.
- **Initial view.** The camera starts over the largest stretch of lowland, so the first close zoom shows land rather than open sea.
- **Sprite anchors.** The horizontal anchor is the centre of mass of the lowest 10% of the figure (the feet), not the bounding-box centre, so swinging weapons and tools don't shift the character. Death animations scale by their tallest frame (`scaleRef: "max"`); everything else uses the median frame height.
- **Alpha is hardened** (0 or 255) after scaling, which keeps pixel-art edges crisp.
- **Adaptive resolution.** If frames take longer than 20 ms for a while, the renderer lowers its pixel ratio in steps (down to 1). It steps back up when there is headroom.

### Problems

- **`art/raw/` was empty.** The repository had no commits and no images, so there was no art to process. The pipeline was built and tested against synthetic fixtures instead: chunky figures on a drifting magenta background with pink edge fringes (`tests/tools/art.test.ts`). Those tests check that:
  - no magenta remains;
  - units come out 96 px tall and buildings 200 px wide;
  - feet and baseline line up across frames;
  - textures tile without visible seams;
  - icons come out at 128 px;
  - names are matched loosely;
  - missing files get placeholders.

  All 5 terrain textures are currently procedural placeholders, and `atlas.json` lists all 33 items as missing.
- **Speck removal was too aggressive at first.** It deleted a detached foot in one test frame. The threshold is now 0.003% of the image area.
- **The headless browser is slow** (about 10 fps with SwiftShader), so the 60 fps target could not be measured here. To help reach it, the terrain shader skips texture samples that have no weight, water detail fades with distance, and the resolution adapts.

### Follow-up

- Upload the art to `art/raw/`, run `npm run art`, and check `?debug=sprites`. Tune `KEY_TOLERANCE` and `FRINGE_*` in `tools/process-art.mjs` if any pink fringe survives. If a gap sheet warns that it found too few frames, switch it to grid mode in the manifest.
- Check the frame rate on a real mid-range laptop.
- Terrain detail is limited by the 64-point grid (about 2.5 world units per cell). Later stages may want N = 96 or 128, which is a single constant (`PLANET_N`).
- When the land is reshaped, call `computeNormals` for the affected area and `fillPatch` on the touched patches (plus their neighbours, for normals). Rebuild the water depth attribute too.

## Stage 2: sculpting the land (2026-12-08)

Prompt: [`prompts/stage-02-sculpting.md`](prompts/stage-02-sculpting.md)

### What was built

- **Sculpt commands (`src/sim/commands.ts`, `src/sim/sculpt.ts`):** `RaiseLand`, `LowerLand` and `FlattenLand`. Each carries `face, i, j, radius` and the issuing `player`.
  - Raise and lower move heights by up to `RAISE_STEP` (4) per tick. The falloff is an integer smoothstep bell from the centre to the brush edge.
  - Flatten moves every point in the brush `FLATTEN_STEP` (1) per tick toward the centre point's height.
  - Heights are clamped to `SCULPT_MIN`/`SCULPT_MAX` (−60 to 120, the same as generation).
  - Malformed commands (out-of-range face, i, j or radius, or non-integers) are ignored.
- **Shared-point topology (`src/sim/topology.ts`):** gives every physical grid point a unique id, with the list of its aliases (1, 2 or 3 grid indices) and a fixed-point direction. The brush edits unique points and writes each result to all aliases, so faces cannot disagree.
- **Change reporting:** `state.lastChanged` lists every grid index (every alias) whose height changed during the last `step()`. It is output for the renderer and not part of the checksum.
- **Input path:**
  - While the left button is held with a tool, the client pushes one command per tick into the `CommandQueue`, stamped `INPUT_DELAY` (2) ticks ahead, for the grid point under the cursor.
  - The sim applies it on that tick. The client never writes heights.
- **Rendering:**
  - The cursor is raycast against the terrain patches, falling back to the sea-level sphere.
  - The brush ring is a ground-hugging ribbon: green for raise, red for lower, white for flatten. It is sized with the same chord measure as the sim's brush.
  - `PlanetView` eases displayed heights toward the sim's heights between ticks. Each frame it recomputes normals only for changed points and their 1-ring, rebuilds only the patches containing those, and updates the water depth attribute.
  - The water mesh now covers every quad, so new seas appear anywhere.
  - Dust puffs show at the brush when our commands change land, pale spray underwater. There is a gentle camera rumble while raising or lowering, with an on/off button in the HUD.
- **Controls:**
  - `1`/`2`/`3`/`Esc` choose a tool, `[`/`]` cycle 4 brush sizes (radius 2, 4, 7, 11), and `R` resets to the seed.
  - With a tool selected, left-drag sculpts. Middle-drag or Space plus left-drag spins the camera. Right-drag and the wheel work as before.
  - A tool bar at the bottom has placeholder pixel icons and the brush size.
  - The HUD adds tool, brush, land % and rebuild time (milliseconds and patch count).

### Decisions

- **The brush is measured on the sphere, not on a face.** The radius in grid points is converted to a chord length using the grid step at the brush centre. Every unique point within it is then tested using exact integer squared distances between 16.16 directions (below 2^36, so exact as doubles). This makes edges and corners free of special cases. It scans all ~24.6k unique points per command, which costs about 0.6 ms per tick with the largest brush, including the checksum.
- **One normal per unique point** is computed from every triangle that touches it on every face. So partial rebuilds produce the same normals as a full rebuild, and there are no lighting seams at patch or face edges.
- **Easing, not tick interpolation.** Displayed heights chase the sim's heights with exponential easing (rate 16/s). This stays smooth however many ticks run in a frame, and settles exactly on the integer height.
- **Determinism tests:**
  - The two-sim test feeds the second sim its commands in a different arrival order across players. The queue's player-then-arrival sort must make them agree.
  - The replay test scripts strokes that wander across faces, with a second player sculpting at the same time.
- **Reset (`R`)** rebuilds the match from the same seed but keeps the camera and sun where they are.

### Problems

- **The art arrived on `main` during this stage** (all 33 images). All 33 matched and processed, including the names that had been changed on upload (for example `Pixel-Art_Shaman_s_Final_Collapse.png`). The 5 real textures replace the placeholders. They were already seamless (seam ratio about 1.0), so no blending was applied. Checking `?debug=sprites` found 3 problems, all fixed in the pipeline:
  - **Grid sheets bled between frames.** In `kin_pray`, `kin_chop` and `spiritcaller_death` the figures are not centred in equal cells, so each frame picked up slivers of its neighbours, and raised axes were cut off. Grid mode now assigns each connected blob to the cell that holds its centre and keeps it whole. A blob wider than 1.4 cells falls back to cell lines.
  - **Purple drop shadows** under the feet of many sheets: shadows painted on magenta come out as dark magenta (red equals blue, no green). These are now keyed by hue (`isMagentaShadow`).
  - **Translucent art had magenta baked in:** the burning lodge's smoke was purple and the axe-swing trail was pink. A despill step now removes the magenta part from clearly magenta-hued pixels. Reds, skin, pink masks and lavender spell glows are not affected. Afterwards, no opaque pixel in any output is magenta-hued.
  - **Scale:** `kin_pray` is mostly kneeling, so its median frame height made the standing frames 135 px tall. It now scales by its tallest frame (`scaleRef: "max"`), like the death animations.
  - **Jitter check:** in every animation the feet stay within 1 px of the shared anchor, and all frames share one baseline.
- **Earlier deploy runs failed or were cancelled.** The first run failed because Pages was not enabled yet. The workflow's `cancel-in-progress: true` could cancel a deploy that was already running. It is now `false`, as GitHub's own Pages template recommends.
- **The 60 fps target was not measured.** The headless browser renders in software at about 5–11 fps. Measured in that browser, the work added per frame is small: mesh rebuilds take a median of 0.2 ms (worst 1.8 ms, at most 6 patches) while painting with the largest brush.

### Follow-up

- Brush strength might want tuning once there is gameplay. `RAISE_STEP = 4` raises a radius-11 brush from the sea floor to a peak in about 4 seconds.
- Holding raise for a long time makes flat-topped mesas at the height cap. A later stage could soften the cap.
- The brush scan is O(unique points) per command. If many players sculpt at once with bigger grids, add a spatial prefilter (for example, per-face bounding boxes).
- Online play will need commands to be serialised and to arrive in the same order on every client. The queue already sorts by player and then by arrival.
