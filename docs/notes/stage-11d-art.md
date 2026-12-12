# Stage 11d, part A: unit depth strips

What `npm run art` now writes for the unit relief, how it is made, and what the client (part B) needs to know. The contract is `stage-11d-contract.md`. One change was agreed with the coordinator after the first review. The contract's "main shape" (the largest region only) is now **every 8-connected region of at least 2% of the largest one's area**, so only specks are dropped (see step 1 below). Everything else in the contract is unchanged.

## What was done

- Every unit animation sheet (74 sheets, 600 frames, all seven roles, the Wanderer included) and every unit still (8: `kin_idle`, `kin_carry_idle`, `spiritcaller_idle`, `spearbearer_idle`, `emberthrower_idle`, `truthsinger_idle`, `shade_idle`, `wanderer_idle`) gets a depth strip.
- The strip is made from the normalised frames exactly as the atlas shows them (the 9b clean, measure and normalise steps, the in-betweens included). It uses the colours from before tribe marking, which changes only colours, not alpha.
- Files: `public/assets/depth/units/<id>.png`, with the same file at `art/depth/units/<id>.png`.
- Manifest fields:
  - `atlas.json` `animations[id].depth = { file: "depth/units/<id>.png", cellW, cellH, max: 1.2 }`
  - the same object at `sprites[id].depth` for the unit stills (every sprite with `category: "unit"`).
- `src/client/assets.ts` has a new `AtlasDepthStrip` type, and the sprite and animation entries have an optional `depth` field. No rendering changed.
- `npm run art` is deterministic. Two runs in a row gave identical hashes for every file under `public/assets` and `art/depth`. No existing PNG or anim JSON changed; `atlas.json` only gained `depth` keys.

## Code

- `tools/art3d.mjs`, new section "Stage 11d":
  - `unitDepthStrip`: writes one strip and returns the atlas entry.
  - `unitDepthCellPixels`: one frame's cell.
  - `unitDepthFull`: the full-size depth and the kept-shape mask.
  - Helpers: `keptRegions`, `largestRegion`, `euclideanDistance` (exact EDT, Felzenszwalb–Huttenlocher), `fillPinholes`, `areaResample`, `cellAlpha`, `unitDepthCell`.
  - Constants: `UNIT_DEPTH_MAX`, `UNIT_DEPTH_BULGE`, `UNIT_DEPTH_DETAIL`, `UNIT_DETAIL_FINE_PX`, `UNIT_DETAIL_COARSE_PX`, `UNIT_BULGE_PERCENTILE`, `UNIT_DEPTH_CELL_DIV`, `UNIT_PINHOLE_PX`, `UNIT_SPECK_SHARE`.
- `tools/anim-sheets.mjs`: `processSheet(item, raw, ref, out, depthCtx)` writes the strip from the finished frame strip, before tribe marking, and adds `depth` to the atlas entry.
- `tools/process-art.mjs`:
  - The unit branch of `kind: "sprite"` writes a one-cell strip before tribe marking.
  - The legacy pixel-art `kind: "sheet"` (unit category) also gets a strip. The real manifest has none, but the `tests/tools/art.test.ts` fixture has.
- `tests/tools/art11d.test.ts`: 5 tests, about 1.5 s.

## The formula as implemented

The formula works on each normalised frame (`frameW × frameH`) at full size:

1. **M**, the kept shape: every 8-connected region of alpha ≥ 128 whose area is at least 2% (`UNIT_SPECK_SHARE`) of the largest region's area. Smaller regions are specks and count as outside.
   - So a flung shield, a dropped blade or a staff piece keeps its own depth. Each region bulges from its own edge distance.
   - All regions share one p98 (step 3).
2. **d**: the exact Euclidean distance from each pixel of M to the centre of the nearest pixel outside M. The image border counts as outside, so an edge pixel has d = 1.
   - Pinholes: enclosed holes in M of at most 16 px (4-connected) count as inside for this distance only (approved). Keying leaves pinholes in painted eyes and gems. Without this, the Truthsinger's robe emblem made a dark dent in the middle of the body.
   - The pinhole pixels stay 0 in the strip: they are transparent.
3. **bulge** = sqrt(min(1, d / p98)). p98 is the 98th percentile of d over all of M's pixels (every kept region together), and is at least 1. A small piece such as a blade is therefore low and thin, while a shield gets a dome of its own.
4. **detail** = blur(L, σ 2 px) − blur(L, σ 10 px).
   - L is the luminance (0.299 R + 0.587 G + 0.114 B) / 255.
   - The blurs are the gaussian-like three-box blur already in `art3d.mjs`, masked to M: transparent pixels neither give nor take. Without the mask, the transparent surround would read as black and darken every rim.
5. **depth** = clamp(0.9 · bulge + 0.6 · detail, 0, 1.2) inside M, and 0 outside.
6. The depth is blurred (the same blur, not masked) by σ = max(1, frameH / 120), then set to 0 outside M again. Unit frames are 100–157 px tall, so σ is about 1–1.3 px.
7. **Scaling to the cell**:
   - The cell is `cellW × cellH = round(frameW / 3) × round(frameH / 3)`.
   - The depth is resampled area-weighted, as a mean over M only, so rim cells are not pulled toward 0 by the outside.
   - The frame's alpha and M are resampled area-weighted to the cell.
   - A cell pixel is 0 where the scaled alpha < 128 or the scaled M < 0.5. Otherwise it is `max(1, round(depth / 1.2 · 255))`, so 0 always means outside.
8. **Hand-made override**: `art/raw/depth/units/<id>.png` (white near, laid out like the strip, any size).
   - It is read as grey and resized (fill) to `cellW·frames × cellH`. It then replaces the generated cells.
   - It is still set to 0 where the cell's scaled alpha < 128, and to at least 1 inside.
   - There are no hand strips yet.

The strips are greyscale PNGs, 720 KB in all. The bulge alone gives 0.9, stored as 191. Detail moves it by up to about ±0.1, so most bodies peak at 180–215.

## How the strips look, and where a hand-made strip would help

Contact images (frames over their depth, ×2) are in `docs/screenshots/stage-11d/art/`:
- `depth-contact-1.png`: Kin walk, Spiritcaller idle, Shieldbearer attack.
- `depth-contact-2.png`: Emberthrower throw, Truthsinger idle, Shade walk, Wanderer walk.
- `depth-contact-3.png`: Shieldbearer ragdoll, Spiritcaller die, Kin land. These show the separate pieces after the region change. I also looked at the Shieldbearer idle, walk, land and ragdoll, the Spiritcaller cast, walk and die, the Kin chop and land, the Shade attack and the Truthsinger chant.

On the whole it works as the prompt meant:
- Bodies are soft domes.
- Legs, arms, the Spiritcaller's staff, the Shieldbearer's blade and the Kin's axe handle stay thin and low.
- Running poses keep separate legs.
- The bulge is stable from frame to frame.

These looked wrong:

- **Pieces apart from the body: fixed by the region change.**
  - In the first pass, which kept the largest region only, these got no depth: the shield and blade in `spearbearer_land` and `spearbearer_ragdoll` (20–30% of the figure), the blade in `spearbearer_die` frame 4, the staff pieces in `spiritcaller_die`, `spiritcaller_land` and `spiritcaller_ragdoll` (10–14%), and the bundle in `kin_land` and `kin_ragdoll` (about 10%).
  - They now have their own depth. Only those 8 strips changed. No frame of any sheet now has more than 3% of its figure at depth 0.
  - The flung shield is now its own dome, peaking like a body. A flatter disc would look truer, so a hand strip could still help there.
- **The Shieldbearer's shield is merged with the body** in every sheet (idle, walk, attack, turn, hurt, pray and dance). It comes out as the biggest, brightest dome, and its rim falls away into the torso. It should be a nearly flat disc standing in front of the body. Hand-made strips would help most here, because the Shieldbearer is the commonest soldier.
- **Arms in front of the body merge with it:**
  - Kin walk: the back arm across the hip;
  - Emberthrower throw frames 1, 7 and 8: the arms across the chest;
  - Shade attack: the punching arm against the cloak;
  - Truthsinger chant: the book in both hands.

  Edge distance can't tell them apart, so they read as part of one dome. Brightness detail separates them only a little.
- **The Spiritcaller's staff** is thin (good), except where it crosses the hand and the robe, where it is part of the body's dome. The feather headdress is a flat fan of low depth. That is right for feathers, but its outline is busy.
- **Pinholes**: transparent pinholes inside a body stay 0 when they cover more than half a cell (one cell in `truthsinger_idle_loop` frames 4 and 8, `spearbearer_ragdoll` frame 4, and `kin_chop` frame 5). Bilinear sampling will dip a little around them. The alpha test hides the pinhole itself.
- **Courtyard and long shapes**: `wanderer_land` (175 × 100) and the lying deaths are long low domes. That looks fine.

## Notes for the client (B)

- Cell sizes differ per sheet, because frame sizes do. Frames range from 61 × 132 (`truthsinger_idle_loop`) to 193 × 133 (`kin_attack`), so cells range from 20 × 44 to 64 × 44. All frames within one sheet share one size.
- Frame k of a sheet is at x = k · cellW in its strip. `animations[id].frames[k]` is at x = k · frameW in the sheet.
- Some sheets have 9 or 10 frames (the in-betweens and idles): for example `emberthrower_idle_loop`, `truthsinger_idle_loop`, `shade_idle_loop`, `wanderer_idle_loop`, `kin_pray` and `truthsinger_pray`. Always use `frames.length`.
- A depth of 0 means outside, or a speck: a region under 2% of the largest. Inside the kept shape it is at least 1/255.
- Separate pieces (a flung shield or blade) have their own bulge. Where a piece touches nothing, the depth falls to 0 around it.
- The stored value v maps to depth = v / 255 · `max` (1.2).

## Timings

- `npm run art`: 67–69 s for 116/116 items, with no warnings. It was about 71 s in stage 11c, on a busier machine. The unit depth itself is about 3.3 s for the 600 sheet frames, plus the stills.
- `tests/tools/art11d.test.ts`: about 1.5 s. All of `tests/tools`: 2.2 s.
- `npm test`: 585 tests passed in 81 s after the region change (584 in 84 s before it, at a load of about 3.5 on 4 cores). An earlier run, while the machine was busier with part B (load about 5.6), took 94 s. The new tests add under 2 s, so the difference is the shared load.
