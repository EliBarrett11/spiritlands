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
