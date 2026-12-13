# Stage 11g (T): the v7 texture pipeline

`tools/art7.mjs` turns Elliott's batch 1 art (`art/raw/v7/`) into small pixel-art textures for the modelled buildings in `public/assets/buildings7/`. It is the last step of `npm run art` (`... && node tools/bake11f.mjs && node tools/art7.mjs`). It can also run alone: `node tools/art7.mjs [--sheet docs/screenshots/stage-11g/textures/contact.jpg]`.

- **Speed and determinism:** it takes about 5 s. Every step is plain JS on float buffers; sharp only reads and writes PNGs. Two runs give byte-identical files (checked by md5).
- **Size:** the whole output is 184 KB.
- **Preview page:** `?debug=textures` (`src/client/model/texturesDebug.ts`).
- **Tests:** `tests/tools/art11g.test.ts`, which takes about 0.5 s.

## Output (the contract's "T's output")

- `tiles/<id>.png` (RGB) and `tiles/<id>_preview.png` (2×2).
- `decals/<id>.png` (RGBA, hard alpha 0/255, trimmed).
- `glow/<id>.png` (grey).
- `mask/<id>.png` (grey, 0 or 255; 255 means the texel takes the tribe colour).
- `textures.json`: the contract fields `palette`, `tiles`, `decals`, `file`, `size`, `mask` and `glow`, plus these extras:
  - `decalTexelsPerStep`: 213 (was 80; see Decals).
  - `tribeKeyLevel`: 214.
  - `wrap: "x"` on `band_blue` and `thatch_fringe`.
  - `steps` on each decal: the part size it was shrunk for.
  - `seam` on each tile: the numbers below.

## Sizes

**Tiles.** The contract sizes are 128² (rope 64², band_blue 128×64).

- **Square tiles:** the raw files are already square (1254²), so the "central square" is the whole image. It is area-averaged straight to size.
- **band_blue:** the 2172×724 strip keeps its full height. Its width is cropped from the middle to a whole number of pattern repeats closest to the 2:1 tile aspect. The period is found by column autocorrelation: 4 repeats of 361 px, a 1444×724 crop. The crop is then shrunk to 128×64, so the diamonds already meet across the wrap before any blending.
- **Scale of one repeat:** at a texel density of 80 per step, a 128 tile covers 1.6 steps. That gives:
  - thatch rows about 0.2 steps tall;
  - planks about 0.2 steps wide;
  - logs about 10 texels (0.12 steps) wide.

  The Lodge's 24 wall logs are about 0.2 steps each, so M will want to stretch the logs tile by about 1.6× round the wall, or put `bark` on each log.

**Decals.** These are shrunk to a texel density of `DECAL_TEXELS_PER_STEP` = 213. Each decal's size is its part's size in steps × 213, and the other side follows the art's aspect.

- **Why 213, not 80:** Part T first used 80, the middle of the 64 to 96 range a Lodge about 2 steps wide would use. Part M then set the model's `TEXELS_PER_STEP` to 128 / 0.6 = 213.3, so that a Lodge texel is exactly as big on screen as a Kin's sprite pixel, and raised `DECAL_TEXELS_PER_STEP` to match. At 80 the decals' texels were 2.7 times the tiles' texels on the same model.
- **The contact sheet** (`--sheet`) crashed after that change: the bigger decals (the fringe strip is 376 wide, repeated three times) no longer fitted the 1900-pixel sheet at their fixed 4–8× scale. Each item's scale now comes down until it fits the sheet's width and about 600 px of height (part G).

| Decal | Part size (steps) | Texels | Notes |
| --- | --- | --- | --- |
| thatch_fringe | 0.28 tall | 376×60 (138×22 at 80) | The middle 80% of the strip (the curled ends are dropped), made to repeat left to right |
| banner_door | 0.46 wide (the rod spans the posts; the opening is 0.36) | 98×121 (37×46) | Tribe mask |
| window | 0.25 wide | 53×49 (20×18) | Glow |
| feather_blue, feather_teal, feather_cream | 0.4 long | 21×85 each (8×30) | |
| crown_band | 0.55 wide | 117×71 (44×27) | |
| lantern | 0.36 tall | 33×77 (12×28) | Glow |

If M settles on a different `TEXELS_PER_STEP`, change `DECAL_TEXELS_PER_STEP` (or a decal's `steps`) in `tools/art7.mjs` and re-run.

**Decal processing:** each decal is keyed with `keyMagenta` from `tools/process-art.mjs`, the same edge clean as the sprites (fringe removal, spill pull, despill and speck removal). It is then trimmed, area-averaged with premultiplied alpha, given hard alpha at 50%, matched to the palette, and trimmed again.

## Palette

The palette has 48 colours taken from `art/raw/v6/*_4v.png`: 10 sheets, the depth maps excluded, magenta keyed out with `keyMagenta`.

1. **Binning:** opaque pixels are binned at 6 bits per channel. Each bin is weighted by the square root of its pixel count, so small accents such as turquoise and cream trim get a say next to the large thatch and wood areas.
2. **Splitting:** the bins are split by median cut in CIELAB. Each round splits the box with the largest weighted error, along its widest axis, at the weighted median.
3. **Refining:** 8 rounds of k-means follow. Each centre becomes the mean RGB of its bins, so every palette entry is a real art colour.
4. **Order and matching:** the palette is sorted dark to light. Texels are matched to the nearest palette colour in CIELAB, with no dithering.

What the palette covers:

- **Covered:** warm golds and oranges (about 14), browns, royal and navy blues (about 6), turquoise and teal (about 6), cream, a few greys and one moss green.
- **Weak spot:** there are few neutral greys, so `stones` comes out warm grey-brown. The raw stones average (114, 94, 74), so the brown is mostly in the art.

## Tileable tiles and seam numbers

**Method.** The requested method is offset by half, blend the cross seam over 10% with a soft mask, then offset back. The result equals the tile itself with a band along its edges blended toward a copy shifted by about half. `makeTileable` works that way:

- **Mask:** a smoothstep falling from 1 at the wrap seam to 0 at 5% of the tile on each side, so the band is 10% wide in total.
- **Shift:** the shift isn't fixed at exactly half. It is searched between 30% and 70% of the tile on each axis for the copy that best matches the tile inside the band. This lines up rows of thatch, planks and rope instead of ghosting two rows over each other.
- **Wrap:** the shifted copy is continuous across the tile edge by construction, so the result wraps.
- **Bark:** bark uses a 30% band. With 10%, its long vertical cracks broke visibly where the top and bottom met, a soft horizontal line every tile in the 3×3 view.
- **band_blue:** blended on x only.

**Measures.** `seamRatio(img, axis)` in `tools/art7.mjs`, per axis, gives three numbers:

- **mean:** the colour step across the wrap divided by the mean step between neighbouring lines inside the tile. This is the measure the prompt suggested. It misreads striped tiles: a wrap that lands on the edge of a thatch row or plank joint scores 2+ without being a seam. It is reported but not tested.
- **p90:** the step across the wrap divided by the 90th percentile of interior line steps. It asks whether the wrap stands out from the tile's own big steps. Test limit: under 1.2.
- **band:** an edge strip, measured as how far the brightness of the 4 lines round the wrap strays from the tile mean. It is compared with the 90th percentile of the same measure at every position, plus 2 levels. This catches a dark or light border, which a one-line step can't see when both edges are dark. Test limit: under 1.0.

Results, before (cropped and shrunk) → after (final, palette-matched):

| Tile | p90 x | p90 y | band x | band y |
| --- | --- | --- | --- | --- |
| thatch | 0.95 → 0.87 | 0.78 → 0.95 | 0.38 → 0.38 | 0.95 → 0.92 |
| logs | 0.20 → 0.17 | 0.90 → 1.06 | 0.98 → 0.92 | 0.74 → 0.73 |
| bark | 0.36 → 0.88 | **1.13** → 0.91 | **1.16** → 0.80 | 0.85 → 0.14 |
| planks | 0.77 → 0.72 | 0.83 → 0.99 | **1.19** → 0.24 | 0.79 → 0.97 |
| rope | 0.86 → 0.87 | 0.26 → 0.39 | 0.77 → 0.05 | 0.04 → 0.38 |
| stones | 0.83 → 0.65 | 0.73 → 0.93 | 0.41 → 0.33 | 0.54 → 0.36 |
| band_blue | 0.43 → 0.53 | n/a | 0.24 → 0.09 | n/a |

**The delivered edges.** Two raw tiles had edges you can see when tiled; the seam blend removes both, and a test pins it.

- **bark:** a dark strip about 20 px wide down both sides of the raw image (columns at about 43 brightness against a mean of 74) and a step top to bottom.
- **planks:** a column of nail holes at both ends.

Some "after" numbers rise without the tile getting worse (thatch y, logs y). The wrap now lands on a real interior row pair of the art, which is sometimes a row edge. In the 3×3 views, none of the seven tiles shows a seam.

## Tribe masks

- **Method:** `band_blue` and `banner_door` are masked after palette matching, with `markTribeColour` from `tools/process-art.mjs`. It uses key `'blue'` (the v5 royal-blue key): seeds at hue 208 to 240°, grown through the wider blue range, never turquoise or teal, plus one pass of `fillHoles`.
- **How masked texels are baked:** they are baked to grey (v, v, v), with v = blue × 1.4 (`BLUE_GAIN`). That is the brightness the sprites store in their red key (v, 0, 0).
- **What the shader does:** where the mask is 255, colour = tribe colour × v / 214 (`tribeKeyLevel`, the sprites' `uTribeKey`). This is the same formula as `reliefBatch` and `unitBatch`, only reading the mask instead of testing g = b = 0.
- **Not on the palette:** masked texels are the only ones off the palette, and the test checks that they are grey.
- **Coverage:** `band_blue` has 4816 of 8192 texels masked (59%), the blue ground with its stitch shading. `banner_door` has 77 texels masked: the diamond and chevron. The red and blue tints on the debug page look right.
- **One stray texel:** on the banner's blue side lacing (a cord), one texel is masked. Harmless.
- **Unmasked texels:** the lantern's small blue band and tassel and `feather_blue` stay their own blue. The contract masks only band_blue and banner_door.

## Glow maps

- **The problem:** in the art, the window's golden rope ties are exactly the fire's orange: both about (252, 170, 10). Colour alone lit the rope corners.
- **The fix:** each glowing decal has a glow box, given in fractions of its trimmed art:
  - window: the pane, [0.23, 0.25, 0.77, 0.75];
  - lantern: the globe, [0.05, 0.26, 0.95, 0.55].
- **Which pixels glow:** inside the box, warm pixels (red ≥ 190, green ≥ 60, blue ≤ green, hue 12 to 62°) glow by brightness, smoothstep from 0.35 to 0.85.
- **Resolution:** this is done on the full-size art, then area-averaged to the decal's size. The maps are therefore soft greys (0 to 255) that only exist where the decal is opaque.
- **Result:** the window has 59 texels over 64 and the lantern 54: the pane and the globe, with the bright core at full strength.

## How they read (honest view)

(Written at 80 texels per step. At 213 the decals are 2.7 times bigger and their detail reads: the window's lattice, the lantern's net and the feathers' quills now show on the contact sheet. The sizes in brackets below are the old ones.)

The contact sheet is `docs/screenshots/stage-11g/textures/contact.jpg`. The debug page shot is `debug-textures.jpg`.

**Read well:**

- **thatch:** golden rows with dark gaps; the best of the set.
- **thatch_fringe:** a ragged edge that repeats cleanly.
- **planks:** clear joints and grain.
- **stones:** clear rounded stones, a little warm.
- **band_blue:** crisp zigzags and diamonds, and tints well red and blue.
- **banner_door:** the diamond and fringe read at 37×46.
- **crown_band:** the gem and five tusks still read at 44×27.

**Weak:**

- **rope (64²):** at 64 px each of the 11 strands is about 6 texels, so it reads as orange stripes. The twist barely shows.
  - Art fix: a rope tile with 4 to 5 thicker strands (bolder twists, darker gaps).
  - Code alternative: crop the middle half before shrinking. That doubles strand size, but the strands get coarser in the world.
- **logs:** about 13 logs per tile makes very thin logs at 80 texels per step, a fine corrugation. It works only if the model stretches it (see Sizes).
  - Art fix: a logs tile with 5 to 6 fatter logs.
- **window (20×18):** the cross lattice is lost. It reads as a glowing box with rope corners.
  - Art fix: a simpler window, a single bold cross or 2×2 panes and no rope corners, drawn for about 20 texels.
- **lantern (12×28):** the rope net and the blue band are lost; it reads as an orange glowing pod with a blue tassel. That is acceptable for its size.
  - Art fix: a chunkier lantern with fewer, thicker net cords.
- **feathers (8×30):** they read as coloured blades. The blue and teal hold up; the cream feather is pale against thatch.
  - Possible fix: a darker quill line, or making feathers 0.45 steps long.
- **bark:** fine, but the 30% blend softens a band near its top and bottom edges a little.
- **stones:** warmer and browner than "grey fieldstones", because of the art and the palette's few greys.
