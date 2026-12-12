# Stage 11e, part C: the four-view renderer

Part C draws B's v6 proxies (`public/assets/proxies/<id>.v6.*`) with A's
four-view atlases (`public/assets/buildings6/<id>.*`), in game (Shapes look)
and on the debug page `?debug=shapes6`. Client only; nothing in `src/sim/`.

## Files

| File | What |
| --- | --- |
| `src/client/proxy/v6.ts` (new) | Types for the v6 proxy / building json, mesh read/write (contract section 4, 12-byte stride), the view projection (contract section 1), sheet → atlas (section 2), the shader's affine UV rows (`viewUvRows`), card view choice (`cardViews`, 15° cross-fade), weights helpers. |
| `src/client/proxy/library.ts` (rewritten) | Loads the v6 library: proxy json and atlas json for all buildings up front, meshes/vis/textures **lazily per type** the first time one is drawn (`ensureType`). Colour atlas sRGB with mipmaps; bump/cloth/glow packed into one RGBA `maps` texture (same layout). Relief is baked into the positions on the CPU (relief × edge × `BUILDING_RELIEF_V6`) so the relief PNG never goes to the GPU. `?proxydir=` (dev), `?aniso=N` (dev). |
| `src/client/proxy/material.ts` (rewritten) | The shape and card shaders (normal and depth-only). |
| `src/client/proxy/shapesView.ts` (rewritten) | One `InstancedMesh` per type and LOD (+ one for its cards), placement (Fixed/Follow, `flipFacing`, camera-facing Campfire), sun shadow pass, section 6 exports. |
| `src/client/proxy/turntable6.ts` (new) | `?debug=shapes6` page and `window.shapes6.check(yaw)` for the turning test. |
| `src/client/relief/buildingLife.ts` | Living from the v6 anchors: smoke (Ember pit, Shade vent as dark wisps, lodge smoke holes), fires (Ember pit/vents, braziers, War Lodge gate torches) with flickering light pools, lantern/door pools (cyan ones are "spirit"), contact shadow from the proxy footprint. |
| `src/client/relief/contactShadow.ts` | `contactShadowSize6(footprint)`: round, square, long and U (U: a notch open to the front, `CONTACT_U_NOTCH`). |
| `scripts/turn11e.cjs` (new) | The turning test. |
| `tests/client/shapes6.test.ts` (new) | 12 fast tests (see below). |

Marked changes in files owned by others (`// 11e(C):`):

- `src/client/game.ts`: import `loadLibrary6, setMaxAnisotropy` from `./proxy/library`;
  `setMaxAnisotropy(renderer.capabilities.getMaxAnisotropy())`; `new ShapesView(await loadLibrary6())`;
  `shapes.cell = entityView.cell`; `shapes.low = quality === 'low'`.
- `src/client/main.ts`: `?debug=shapes6` loads `./proxy/turntable6`.
- `src/client/proxyDebug.ts`: a merge conflict with B; I took B's version whole (my one-line import change dropped).

`buildings3d.ts` and `sunShadow.ts` needed no change: Shapes and Fixed were
already the defaults; Settings > Buildings, Shift+B and the URL switches are
as in 11c. Cards cast into the sun shadow through `ShapesView.renderShadow`
(depth materials swapped in, the sun camera used as the facing camera).

## How it draws

- **Projection.** The vertex shader computes each view's atlas UV from the
  vertex's unmoved proxy position (`aLocal`) with an affine row per view
  (`uViewU[k]`, `uViewV[k]`), which is exactly contract section 1 followed by
  section 2 (tested against `projection.ts`). All four UVs are interpolated
  (`vUv01`, `vUv23`), and the fragment picks the two heaviest of the
  interpolated weights, so a face never streaks across a view boundary.
- **Which views.** Per vertex, by camera direction (ported from B's
  `cameraWeights`): `w_k = vis_k · (exp(−(Δaz/σ_k)²) + 1e-3)`, σ_k = 0.4 × the
  gap to the nearest other view, clamped to 8°..20°; normalised. If no view
  that sees the vertex is near (sum < 0.02) it falls back to B's baked weights.
  A face seen by one view only takes only that view. View B is only sampled
  when its share is above 0.4%.
- **Never a hole.** Where the two blended views show nothing on the shape
  (alpha < 0.5), the next view that sees the point (vis bits) fills in.
- **Crop.** A point that projects outside a view's own `atlasRect` takes
  nothing from that view (no bleeding from the neighbouring view).
- **Alpha.** Sharpened by `fwidth` and drawn with alpha-to-coverage (the game
  composer has 4× MSAA).
- **Shading** (11c kept): light mix `BUILDING_LIGHT_MIX`, night grade, moon
  rim, spell point lights, cloud and sun shadow, highlight, grey, haze;
  burning/charred with glowing cracks and the char sink; tribe recolour on
  every view and on the cards (red and blue checked, shots below).
- **Glow**: the glow map's warm part flickers and rises with dusk; the cyan
  part (Spirit Circle, Shade) pulses, a quarter on by day. Light pools at
  lanterns/doors/fires come from buildingLife.
- **Cards**: upright quads standing on `pos` (bottom middle), turned about
  the building's up axis to the camera, the nearest view's picture with a 15°
  cross-fade to the next; sampled only inside that view's `atlasRect`, and
  pixels below the view's 16-column `skyline` dropped. They sway (feathers,
  pennants) and cast into the sun shadow.
- **Balloon** (`anchors.balloon.parts`): the balloon and basket parts breathe
  and lean; `setBalloonHidden` collapses them and masks the balloon rect.
- **LOD**: High uses the `high` bin, Low the `low` bin.
- **Spirit Circle**: drawn 3D (`SHAPES_FLAT_IN_GAME` is empty), scaled by
  `extra.prayerRing.stepsPerUnit` × the grid cell.
- **Dock**: `flipFacing` honoured (door +z, slip end at −z); no 11c
  back-pinning left.
- **Campfire**: camera-facing (`CAMERA_FACING`). It is round and its front
  painting is the best of the four; on the turntable at 135° the blended
  views smear the fire, so it keeps the front painting square to the camera.

## Constants

| Constant | Value | Where |
| --- | --- | --- |
| `BUILDING_RELIEF_V6` | 5 proxy units at full relief and edge | library.ts |
| `MAX_ANISOTROPY` / `ANISOTROPY_DEFAULT` | 8 / **1** (see speed) | library.ts |
| `BUMP_V6` | 6 (× the building's scale) | material.ts |
| `BUMP_BRIGHT` | 0.12 | material.ts |
| `GLOW_V6` | 1.4 | material.ts |
| `CLOTH_SWAY_V6` | 3.5 atlas px | material.ts |
| `CHAR_SINK` | from 0.5 of the height, 0.3 down | material.ts |
| `MAX_CARDS6` | 8 per building | material.ts |
| `CARD_FADE_DEG` | 15 | v6.ts |
| camera blend σ | 0.4 × view gap, 8°..20° | material.ts `sigmaDeg` |
| `FOLLOW_MAX_DEG` | 60 | shapesView.ts |
| `FIRE6` | rate 7, size 0.1, life 0.5, pool 1.6 (0.35 by day) | buildingLife.ts |
| `CONTACT_U_NOTCH` | [0.5, 0.62] | contactShadow.ts |

## Speed (`node scripts/perf3d.cjs <port> 40 10 --looks=shapes`)

SwiftShader, one sitting, 11c (df41fd6) served on 5183 and this branch on
5182, run back to back; load ~1.

| | 11c Shapes | 11e Shapes | |
| --- | --- | --- | --- |
| High, median frame | 3999.8 ms (mean 4121.7) | 4466.4 ms (mean 4589.7) | **+11.7%** |
| Low, median frame | 2783.2 ms (mean 2930.4) | 2516.6 ms (mean 2629.6) | −9.6% |
| High draw calls / triangles | 215 / 3.64 M | 235 / 2.65 M | |
| Low draw calls / triangles | 198 / 3.59 M | 218 / 1.69 M | |

On the way: the first working version was +160% (High 10083 vs 3833 ms):
fragment bound. Cuts: one maps read per view (packed RGBA), view B only when
blended, an alpha-only depth/shadow pass, derivatives hoisted. Then
anisotropy: **on SwiftShader anisotropy 8 cost +35% (5150 ms) and 2 cost
+21% (4617 ms) at High**, so the colour atlas gets 1 (trilinear mipmaps) by
default. On a real GPU anisotropy is nearly free; if the coordinator wants
it back, `ANISOTROPY_DEFAULT` is one line (and `?aniso=8` shows it).

## Turning test (`node scripts/turn11e.cjs 5182`)

Every building, every 15° through 360°, pitch 55°, 256 px, unlit. *Holes* =
empty pixels inside the outline where the geometry is (openings in the
geometry are not holes); *magenta* = missing-texture colour; *streaks* =
pixels where one texel is smeared over many pixels one way. Thresholds in the
script: holes 0.2%, streaks 5%.

| Building | Worst holes | Worst magenta | Worst streaks | |
| --- | --- | --- | --- | --- |
| balloon_lodge | 0.88% (225°) | 0 | 4.20% (60°) | holes over |
| campfire | 0.01% (0°) | 0 | 1.53% (165°) | ok |
| dock | 1.23% (330°) | 0 | 1.03% (120°) | holes over |
| ember_lodge | 0.26% (270°) | 0 | 1.43% (150°) | holes just over |
| lodge | 0.01% (195°) | 0 | 0.84% (135°) | ok |
| shade_lodge | 0.29% (210°) | 0 | 0.34% (270°) | holes just over |
| spear_lodge | 0.04% (60°) | 0 | 1.15% (345°) | ok |
| spirit_circle | 0.24% (15°) | 0 | 2.33% (90°) | holes just over |
| tower | 2.21% (75°) | 0 | 4.15% (210°) | holes over |
| truth_lodge | 0.02% (60°) | 0 | 1.60% (45°) | ok |

No magenta and no empty building at any angle. The remaining holes are
pixels that no view painted (gaps between B's geometry and every picture's
outline), not renderer seams: the four exact painted cameras (`&ortho=1&view=k`)
reproduce the paintings pixel for pixel.

## Weak from some angles

- **Tower**, 60°–90° and 240°–285°: its railings and braces are open-work in
  the paintings but solid in the proxy, so up to 2.2% of the shape shows
  through; at 135°/225° the pennant card floats off the post (the card's view
  positions disagree between views; the same in B's own turntable).
- **Spirit Circle**, 135°/225°: lantern cards float a little off the ring
  (same cause); 90°: streaky steps.
- **Balloon Lodge**, 60° and 225°: the balloon between views streaks (4%)
  and the far side of the ring has small gaps.
- **Dock**, 300°–345°: the slip's underside, painted by no view, shows small gaps.
- Diagonals (45°, 135°, …) generally look softer than the painted angles:
  that is the cross-fade between two paintings.
- The turntable uses a close perspective camera; the long Dock looks cut off
  at 0° there, but the game's camera (and `&ortho=1`) shows it whole.

## Section 6 API for part D (`src/client/proxy/shapesView.ts`)

```ts
worldAnchor(lodge: number | { id: number }, name: string, out?: THREE.Vector3): THREE.Vector3 | null
//   name: 'stand' (Tower platform), 'slipEnd' (Dock), 'door', 'smoke:k', 'fires:k', 'pools:k'
//   world position where the building was last drawn as a shape; null if not drawn / no anchor
setRise(lodgeId: number, t01: number): void              // clip from the ground up (0 nothing, 1 all) with a dusty band
setBurn(lodgeId: number, level01: number, charred: boolean): void  // darken, glowing cracks; charred: dark, roof sunk
setBalloonHidden(lodgeId: number, hidden: boolean): void // Balloon Lodge without its balloon and basket
activeShapes(): ShapesView | null                        // the view these act on
```

State is per sim entity id and survives until `ShapesView.forget(id)`. On the
debug page: `?debug=shapes6&burn=0.6`, `&charred=1`, `&rise=0.45`, `&balloon=0`
(shots below).

## Tests

`tests/client/shapes6.test.ts`: the shader's UV rows against
`projection.ts` `viewUv` with B's real cameras, against `projectView` +
`sheetToAtlas` for every view of every building; azimuth 0 equals the 11c
projection; view facing; weights sum to 1; card view choice and the 15°
cross-fade; mesh round trip; B's v6 files valid; contact footprints (round,
rect, long, U); settings defaults (Shapes, Fixed, Follow 60°, nothing flat in
game); section 6 state. `npm test`: 59 files, 692 tests, 69 s (load ~0.8).

## Screenshots (`docs/screenshots/stage-11e/renderer/`, DSF 2)

`turn-<yaw>-day-red.png` and `turn-<yaw>-night-blue.png` for 0/45/90/135/180;
`turn-0-day-blue.png`, `turn-0-night-red.png`, `turn-30-dusk-red.png`;
`fx-burn.png`, `fx-charred.png`, `fx-rise.png`, `fx-balloon-hidden.png`;
`game-perf3d-shapes.png` (the perf scene in game).
