# Stage 11e, part B: four-view shapes

Branch `worktree-agent-a36179b60b795211a`. Fitted against A's split (`public/assets/buildings6/<id>.json`,
merged from `main` at ebcefb9). Screenshots of `?debug=proxies` are in `docs/screenshots/stage-11e/shapes/`.

## What is where

| File | What |
|---|---|
| `src/client/proxy/projection.ts` | Four-view camera: `ViewCam` (azimuth, pitch, scale, anchor), `projectView`, `viewDepth`, `camDirection`, `sheetToAtlas`, `viewUv`. At azimuth 0 and scale 1 it gives the same numbers as 11c's `project` (tested). |
| `src/client/proxy/proxyFile.ts` | New parts `lathe`, `ring`, `beam` (and v6 fields: views, cards, anchors, footprint, flipFacing). The old 11c parts still work. `proxyPatches()` gives every part as smooth patches for subdivision. |
| `src/client/proxy/bake6.ts` | Subdivision, view weights, `edge`, the `.bin` writer and reader, and the CPU outline match. No DOM, no three.js. |
| `tools/proxy6.mjs` | `node tools/proxy6.mjs` bakes all ten (run by `npm run art` after A's step). `--fit <id> [--init] [--rounds N] [--derive-only] [--show dir]` fits one building (slow, not part of `npm run art`). `--score [id]` prints the match. `--show <id> dir` writes a match picture. |
| `tools/outlines6.mjs` | Reads A's split (alpha of A's colour atlas inside each `atlasRect`). It falls back to its own split of the raw sheet if A's file is missing. |
| `tools/ts-hook.mjs` | Lets the `.mjs` tools import the `.ts` modules (Node's type stripping, plus a resolve hook for extensionless imports). |
| `src/client/proxyDebug.ts` | `?debug=proxies`: for each building and view, the picture, the proxy drawn from that view's camera, the difference, and the wireframe with the card rects. Also a turntable. Options: `&id=`, `&view=turn`, `&yaw=`, `&force=k` (every vertex from view k, as a projection check), `&blend=normal` (baked weights only). |
| `art/proxies/<id>.json` | Fitted v6 proxies. The copies in `public/assets/proxies/` are identical (tested). |
| `public/assets/proxies/<id>.v6.{high,low}.bin` | Baked meshes in the contract layout. |
| `public/assets/proxies/<id>.v6.{high,low}.vis.bin` | **Extra, not in the contract**: one byte per vertex, bit k set when view k sees that vertex (it faces the camera and passes the depth test). See "Blending" below. |

The `package.json` hook is `"art": "node tools/process-art.mjs && node tools/proxy6.mjs"`. JSON cannot hold the `// 11e(B)` marker, so the marker is this note.

## Fitted cameras

Each view's azimuth and pitch, in degrees. The scale is 1 for every view: the four sheets are painted at one size, and proxy units are front-view sheet pixels. The front azimuth is fixed at 0, which defines the frame.

| Building | front | right | back | left |
|---|---|---|---|---|
| lodge | 0, 45 | 78.7, 45 | 191.75, 45 | −78, 45.75 |
| truth_lodge | 0, 45 | 91.97, 46.69 | 185.24, 45 | −90.71, 45 |
| ember_lodge | 0, 60.1 | 49.19, 45 | 179.8, 46.28 | −49.65, 45 |
| spear_lodge | 0, 47 | 35.52, 45 | 178.1, 59.8 | −50.68, 47.65 |
| shade_lodge | 0, 47 | 44.89, 45 | 180.57, 46.3 | −46.44, 45 |
| tower | 0, 58.01 | 35.8, 46.8 | 188.03, 49.7 | −23, 54.96 |
| dock | 0, 62 | 53.72, 62 | 180, 56.8 | −51.7, 57.98 |
| balloon_lodge | 0, 48.02 | 39.21, 45 | 168, 55.99 | −33, 45 |
| spirit_circle | 0, 57.42 | 41.86, 52.93 | 191.5, 48.12 | −45.21, 52.47 |
| campfire | 0, 62 | 95.49, 59.56 | 175.33, 62 | −94.8, 62 |

(Small refits after this table change these by a few tenths. The JSON is the truth.)

- The round buildings (Lodge, Truth Lodge, Campfire) have their corner views painted from about ±90°, not ±45°. With nominal ±45° no fit came close, so for these three the nominal azimuths are ±90° and the fit range is ±12° around those. This differs from the prompt's "nominal ±12°".
- The Tower's corner views are painted from about ±35° (the tower is turned towards the viewer in them), so its nominal azimuths are ±35°.
- Many pitches sit on the 45° or 62° bound. The four paintings don't agree on one camera, and the fit uses pitch to absorb that.

## Match

The **outline** score is the share of the picture's pixels that the proxy and its cards leave uncovered, drawn from that view's camera. It is computed on the CPU at step 1 against A's alpha. The limit is 2.5%, and the test (`tests/client/proxyMatch.test.ts`, low LOD, step 2) checks it for every view.

| Building | front | right | back | left |
|---|---|---|---|---|
| lodge | 1.16% | 1.71% | 1.30% | 1.72% |
| truth_lodge | 0.26% | 1.00% | 0.24% | 0.95% |
| ember_lodge | 0.46% | 1.41% | 0.77% | 1.72% |
| spear_lodge | 1.16% | 1.42% | 1.00% | 1.66% |
| shade_lodge | 0.82% | 1.42% | 1.69% | 1.25% |
| tower | 1.80% | 1.69% | 1.75% | 1.88% |
| dock | 1.55% | 1.79% | 0.75% | 1.80% |
| balloon_lodge | 1.62% | 1.50% | 1.77% | 0.40% |
| spirit_circle | 1.58% | 0.92% | 1.35% | 1.19% |
| campfire | 1.40% | 0.86% | 0.65% | 1.01% |

The **debug page's** score is stricter. It renders the textured high mesh plus the cards in WebGL with A's atlas and the camera blend. A pixel counts as bad if it is missing or if its colour is off by more than 60 (RGB). These numbers come from SwiftShader at yaw 40:

| Building | front | right | back | left |
|---|---|---|---|---|
| lodge | 1.39% | 2.33% | 1.80% | 2.65% |
| truth_lodge | 0.25% | 1.02% | 0.24% | 0.93% |
| ember_lodge | 0.48% | 1.45% | 0.82% | 1.75% |
| spear_lodge | 1.17% | 1.50% | 1.05% | 2.64% |
| shade_lodge | 0.87% | 1.53% | 1.69% | 1.26% |
| tower | 1.86% | **3.79%** | 1.81% | **2.93%** |
| dock | 1.61% | **2.64%** | 1.37% | 1.80% |
| balloon_lodge | 1.76% | 2.27% | 1.94% | 0.98% |
| spirit_circle | 1.64% | 0.99% | 1.69% | 1.27% |
| campfire | **2.95%** | **3.17%** | 1.62% | 2.14% |

The views over 2.5% on this score all pass the outline limit. The extra misses are thin bits the four paintings place differently: the Tower's lantern and pennant, the Dock's stone base corner, the Campfire's far stone rim and spit tips, and the Spear Lodge's spear-rack tips. No single 3D place fits all four paintings there.

## Parts and cards

| Building | Parts | Cards |
|---|---|---|
| lodge | walls (lathe), roof (lathe), door (box), threshold (box) | crown, lantern |
| truth_lodge | walls (lathe), roof (lathe), door (box), threshold (box) | — |
| ember_lodge | plinth, walls (box), roof, pit (ring), door, 4 posts (beam) | smoke |
| spear_lodge | yard (quad), fence, 3 wings (box), 3 roofs, target, rack (quad) | crown, spears, torch l, torch r |
| shade_lodge | walls (box), roof, 4 posts (beam) | crown, smoke |
| tower | platform (box, thin deck), railing (ring, 4 sides), 4 legs (beam), ladder (quad), pole (beam), 4 braces (beam) | pennant, lantern |
| dock | plinth, walls (box), roof, deck (quad), slipway (quad), 4 stilts (beam), lantern post (beam), canoe (box) | crown, lantern |
| balloon_lodge | deck (lathe), railing (ring, arc 20–340°), ramp (quad), hut (lathe), mast (beam), balloon (lathe), basket (lathe) | crown, lantern l, lantern r |
| spirit_circle | floor (lathe), 6 stones (lathe), steps, step low, totem (box), altar (lathe), post l, post r (beam) | headdress, lantern l, lantern r, flame |
| campfire | stones (ring), floor (lathe), seat, bundles (box), spit l, spit r, spit bar (beam) | fire |

The card sizes were measured by hand on the pictures. The fit only slides a card's position, by at most 50 units, and keeps it on or above the ground (the Dock's may go down to −60, to reach the water).

## Hard buildings

- **Tower.** The first fit merged the platform and the railing into one tall box, which put `stand` on top of the railing. I rebuilt it by hand: a thin deck (25 units) at the floor, a vertical 4-sided railing 45 units high, and legs, ladder and braces up to the deck's underside. All the heights are fixed and move together as one "lift" group (`extra.fit.lift`). `stand` is now on the deck's top (y ≈ 425–436), inside the railing.
- **Dock.** The views are steep (62°). The slipway runs to z ≈ −500, below the water line (the Dock's `minY` is −60).
- **Balloon Lodge.** The old ramp quad faced down, so no view saw it. The fit had also stretched it to cover the balloon in the back view. It is now fixed as a proper ramp facing up, and the balloon lathe covers the balloon. The back view's azimuth sits on the bound (168°).
- **Campfire.** The fit had turned the floor into an open cone that hid the fire card, leaving a hole at the centre. The floor is now a fixed flat disc, and the fire card is fixed at the centre.

## What the client (C) must know

1. **The format follows the contract**, with these additions:
   - Card `views[k]` also carries `sheet` (the same rect in sheet pixels) and `skyline`. `skyline` is 16 numbers, one per column of the rect from left to right. Each is the share of the rect's height, from the top, below which the proxy covers the card from that view. The card should discard pixels below that line, otherwise it draws over the roof in front of it. `rect` is in atlas pixels. It can run past the view's `atlasRect` (a card's one 3D place is shared by four pictures that don't quite agree), so **only sample inside `views[k].atlasRect`** and treat the rest as clear.
   - A card's `pos` is the **bottom middle** of an upright quad, `w` wide and `h` tall, in proxy units. Its rect in view k is `s·w` wide and `s·h·cos(pitch)` tall.
   - `anchors.balloon` also has `parts: [balloonPartIndex, basketPartIndex]`, the parts to hide along with the rect mask.
   - `extra.prayerRing` (Spirit Circle) and `extra.fit` / `extra.match` (fit settings and scores) can be ignored.
   - `views[k].crop` comes from A (end-exclusive). `groundRow` is recomputed from the proxy: the lowest projected point of the proxy standing on the ground.
2. **Blending.** Baked `viewA`/`viewB`/`weightB` follow the contract. The four paintings don't agree with each other, so a fixed per-vertex choice shows the wrong painting from most cameras. With baked weights alone, round buildings have 30–50% of pixels off colour against their own pictures. I recommend this instead:
   - Turn (A, B, w) into **four weights per vertex** (a `vec4`, `w[A] += 1 − w`, `w[B] += w`). It interpolates cleanly across triangles whose corners chose different views.
   - Better still, blend by the **camera's direction**. Read the `.vis.bin` bits (view k sees this vertex), multiply them by `exp(−(Δaz/σ)²)` for each view's azimuth distance from the camera, then normalise. Use σ = 0.4 × the azimuth gap to that view's nearest neighbour, clamped to 8–20°. Fall back to the baked weights when the sum is under 0.02. `src/client/proxyDebug.ts` (`cameraWeights` and the fragment shader) does exactly this, and it gives the scores above.
   - When sampling view k, return clear if the projected sheet point falls outside `views[k].crop`.
3. **Undersides.** Faces that no painted camera sees (deck bottoms, the balloon's belly, the Balloon Lodge hut's eaves) take the view they face most, so they never leave a hole. The contract says "the nearer of the back and the corner views". Mine is the view with the largest n·d, which for a downward face is usually one of those but can be the front.
4. **Front bias.** In the baked weights the front view gets a head start of 10°, growing to 30° on upward faces. It shrinks to nothing as another view comes square on. A face looking straight at a view takes that view alone (tested). The blend is never wider than the two views are apart.
5. **Dock: `flipFacing: true`.** The shed door is on the painted front (+z). The slipway runs to −z. The sim's door node is on the land side, and the slip must face the water (`SPOT_SHORE`), so the art turns 180° from the sim facing. `slipEnd` is at z ≈ −503, y ≈ −40.
6. **Spirit Circle size.** The stones reach radius `stoneOuterR` = 261 proxy units. To keep the prayer ring (2.6–3.6 steps, `PRAYER_INNER_TENTHS`/`OUTER` in `src/sim/solid.ts`) just outside the stones, the client scale must be at most `2.6 / 261` steps per proxy unit. `extra.prayerRing.stepsPerUnit` = `2.5 / 261` ≈ 0.00957 puts the stones at 2.5 steps. The solid footprint (1.6 steps) then covers the altar and the inner floor, and the stones sit between 1.6 and 2.5 steps.
7. **Tower `stand`** is the deck's top centre, inside the railing.
8. `src/client/proxy/library.ts` (C's file) still loads the v5 path. Until C lands, the game draws the v6 shapes with the old pictures.

## Tests

- `tests/client/proxyMatch.test.ts` was **rewritten** for v6: four-view CPU outline, at most 2.5% per view, for all ten. The 11c version checked the front and back of the v5 pictures. A's one-line `v5` change to the old file was dropped in the merge, because the file no longer reads `atlas.json`.
- `tests/tools/proxy6.test.ts` (new) covers:
  - projection equal to 11c at φ = 0, camera direction and azimuth sign;
  - per building: a valid v6 file, 4–16 parts, pitch 45–62°, front azimuth 0, back within 12° of 180°, cards on or above the ground, public copy equal, bins present;
  - every bin: indices in range, view ids 0–3, weights summing to 1, `weightB` ≤ 0.5, `edge` in 0..1, `isCard` 0, chosen views facing the vertex;
  - fallback vertices a game camera (pitch ≥ 45°) could see: under 5%;
  - a deterministic re-bake, and a straight-on face taking its view alone (for every building, plus a lone quad through the whole bake);
  - high LOD finer than low;
  - Tower `stand` on the platform top; Dock door on +z, `slipEnd` at z < −300, `flipFacing`; Spirit Circle prayer-ring scale; doors on the front.
- `tests/client/shapes.test.ts`: the 11c tests of v5 specifics (face pictures, relief, picking) now run against a fixture copy of the 11c Lodge proxy (`tests/client/fixtures/lodge_v5.json`), with one new test that this fixture stays valid. The per-building test now checks v6: ≤16 parts, finite patches. No coverage was dropped.
- `npx tsc --noEmit -p .`: passes. `npm test`: 58 files, 680 tests, all passed. It took 138 s, on a machine shared with other agents' browsers (load average about 10 on 4 cores). The two sim timing tests (combat 6 ms/tick, lodges 5 ms/tick) failed in one run under that load and pass on their own. My new files add about 8 s (proxy6) and 3 s (proxyMatch).
