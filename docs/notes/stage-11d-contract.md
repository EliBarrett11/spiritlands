# Stage 11d contract: unit relief

The shared agreement between the two parts of stage 11d. The prompt is [`../prompts/stage-11d-unit-relief.md`](../prompts/stage-11d-unit-relief.md). Client only: nothing in `src/sim/` changes.

## Parts

- **A, the art pipeline** (`tools/`, `art/`, `public/assets/`, `tests/tools/`): a depth strip for every unit sheet and every unit still, the hand-made override, the manifest entries, and the tests on the strips.
- **B, the client** (`src/client/`, `tests/client/`, `scripts/`): relief units, lighting, shadows, distance steps, the setting, the URL switch, the debug toggles, the `?debug=anims` strips and turntable, the tests, and the frame times.

## Depth strips (A writes them, B reads them)

- **Which pictures:** every unit animation sheet in `public/assets/atlas.json` `animations`, for every role (Kin, Spiritcaller, Shieldbearer (`spearbearer_*`), Emberthrower, Truthsinger, Shade and Wanderer), whatever version they are. Also every still picture a unit is drawn from: the `sprites` entries the client uses for units (`ROLE_ART` in `src/client/entityView.ts` names them).
- **File:** `public/assets/depth/units/<id>.png`, with a copy at `art/depth/units/<id>.png`, as the prompt asks.
  - A greyscale PNG with the frames in a row, left to right, in the same order as `animations[id].frames`. A still is a one-frame strip.
  - Each cell is `cellW × cellH = round(frameW / 3) × round(frameH / 3)`. `frameW` and `frameH` are the sheet's normalised frame size, the same frame the atlas shows.
  - The stored value is `depth / 1.2` in 0..255 (white is near, black is far). It is 0 wherever the frame's alpha is under 128 (the cell scaled down from the frame's main shape).
- **Manifest:** `atlas.json` `animations[id].depth = { file: "depth/units/<id>.png", cellW, cellH, max: 1.2 }`, and the same for `sprites[id].depth` on unit stills. `file` is relative to the assets base, as `animations[id].file` is.
- **Formula** (the prompt's Part 1), worked on the normalised frame at full size and then scaled to the cell:
  - Keep only the main shape: the largest 8-connected alpha ≥ 128 region. Specks are dropped.
  - `d` = Euclidean distance to the edge; `bulge = sqrt(min(1, d / p98(d)))`.
  - `detail` = blur(lum, 2 px) − blur(lum, 10 px), with luminance in 0..1.
  - `depth = clamp(0.9 × bulge + 0.6 × detail, 0, 1.2)`, set to 0 outside the shape, then blurred by `max(1, frameH / 120)` px and set to 0 outside the shape again.
- **Hand-made override:** `art/raw/depth/units/<id>.png`, white near and black far, laid out like the sheet's strip, at any size: it is scaled to the strip. It replaces the generated strip.
- `npm run art` stays deterministic: running it twice changes nothing.

## Client (B)

- **Depth texture:** one single-channel texture laid out like the packed sprite atlas (any resolution; it shares the atlas's UVs). Each frame's depth is drawn into that frame's rect.
  - Until A's strips exist, or for any frame without one, a fallback depth is worked out in the client from the frame's alpha (a bulge, as `relief/reliefDepth.ts` does), so B can build and test before merging A.
- **Constants** (exported, debug-tunable):
  - `UNIT_RELIEF` = 0.17, the push at depth 1 as a share of the frame height.
  - `UNIT_LIGHT_MIX` = 0.5.
  - The grid sizes: near 40, mid 16, far a flat quad.
  - The distance steps and their dithered fade width.
- **Instancing:** units draw in a separate instanced batch (one per distance step). Instances carry the frame UVs, the mirror flag and the tribe. The atlas packs every sheet into one texture, so one batch per distance step covers all sheets. Units keep everything the flat sprite does: lean, mirror, frame blends, tribe recolour, flash, shimmer, silhouettes, ragdoll, pose and fade.
- **Lighting:** the 11c building lighting (sun, moon, ambient and light pools), with the normal taken from the depth slope. Mirroring flips the normal's sideways part. `lit = picture × mix(1, lighting, UNIT_LIGHT_MIX)`, and the stage 11 moon rim stays.
- **Shadows:** units are drawn into the 11c `SunShadow` pass with the same push and alpha test. The pass runs whenever Shapes or unit relief is on.
- **Switch:** `unitRelief` in settings (remembered, on by default) and `?unitrelief=0` for one visit. Also a Settings panel row, a debug HUD readout and a debug slider for `UNIT_RELIEF`. Exposed as `window.spirit.unitRelief` with `get()`, `set(on)` and `setAmount(x)`.
