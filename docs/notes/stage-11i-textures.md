# Stage 11i(1): weak textures at game size, fixed in code

Client and tools only; nothing in `src/sim/` changed. No new art: everything is either a processing step in `tools/art7.mjs` or a shader effect in `src/client/model/texFx11i.ts`.

The weak list came from `docs/notes/stage-11g-textures.md`: rope, logs and bark, window, lantern, feathers.

## What changed

### Tools (`tools/art7.mjs`)
After the shrink and before the palette step, three new steps run on the float image. They are set per decal in `DECALS`:
- **`sharpen`** (window 1.1, lantern 1.0): `unsharp(img, amount)` makes colour = colour + amount × (colour − 3×3 blur). The blur is weighted by alpha, so the clear magenta-keyed texels don't pull the edges. Alpha is unchanged. The window's cross lattice and the lantern's net come back as dark lines.
- **`spine`** (feathers: blue and teal 0.4, cream 0.3): in each row whose opaque span is at least 5 texels wide, the middle texel moves that share of the way to warm white. Rows within 8% of either end are skipped. The spine follows the feather's curve.
- **`rim`** (feathers: blue and teal 0.5, cream 0.42): every opaque texel with a clear 4-neighbour is darkened to that share. The silhouette is unchanged, because no texel gains or loses alpha.

Each processed decal also writes the plain shrink to `compare/<id>.png` (textures.json `before`), with the same trim, for the before and after row. The sizes are unchanged: window 53×49, lantern 33×77, feathers 21×85. The run stays deterministic, so re-running `node tools/art7.mjs` gives no diff, and the other textures are byte-identical.

### Shader (`texFx11i.ts`, hooked into `pixelLook.ts`)
All of it is behind the `uFx11i` uniform (`PIXEL_LOOK.fx11i`). pixelLook.ts has only the hooks, each marked `11i(1)`:
- an import;
- a vertex varying `vI11i` = (slot, aPart);
- the GLSL block after the fragment varyings;
- `fx11iSurface` on the texel colour;
- `fx11iBump` on the normal;
- `fx11iGlow` added after the 11h glow;
- `uFx11i` in MODEL_UNIFORMS, PIXEL_LOOK and applyPixelLook.

The effects:
- **Rope** (every tiled part in the `rope` slot): drawn procedurally. u runs along the rope in every rope part (round the pole for `ropeWrap` and tube rope, along the coil for `torus` and `loopTube`), and v runs across it.
  - Turns are 11 texels wide (`ROPE_TURN_TEXELS`). Each is made of strands twisted diagonally with a 9-texel pitch (`ROPE_PITCH_TEXELS`), so a wrap of 0.1 steps shows 2 turns of about 4 strands.
  - Shading is round across the strand and across the turn. Every third strand is darker (plies), with a little per-texel fibre noise.
  - The value maps to 6 of the rope tile's own palette colours (gap 88,37,19 up to highlight 249,181,59).
  - The UVs are floored to texel centres at `uTPS`, so the rope follows the texel slider and stays pixel art. It fades back to the tile from mip level 1 to 2, which keeps it from shimmering when far away.
- **Logs and bark** (`logs`, `bark` slots):
  - Bump: the normal is tilted by the bark tile's luminance gradient. The gradient is taken at ±2 texels plus half of ±1 texel, so it catches cracks and ridges rather than single-texel speckle, and it is applied in the surface's texel frame (screen-derivative cotangent frame). Strength `BARK_BUMP` is 2.6. The gradient is constant per texel, and the light is stepped after it, so the bump stays stepped.
  - Local contrast: × (1 + 0.6 × (L − mean of the 4 neighbours) / mean).
  - Per-log tint: brightness ±13% and a warm/cool shift of ±12%, from `hash13(aPart, …)`.
- **Window and lantern** (`window`, `lantern` slots), by night only, using the same dusk curve as the 11h glow:
  - the glowing texels get +35% (`GLOW_BOOST_NIGHT`);
  - a halo goes on the non-glowing texels around the glow: the strongest glow within 2 to 3 texels (8 directions), minus their own, stepped in thirds, × 0.6 (`GLOW_HALO_NIGHT`).

### Debug pages
- `?debug=textures`: a new "11i(1): small decals, before / after" row at the top (`#before-after`). Each decal is shown big and at 1×, before and after. Under the row are links to `?debug=model` for the Lodge, the Tower and the War Lodge, by day and night, with the shader fixes on and off.
- `?debug=model`: a "11i(1) texture fixes" checkbox, and `&fx11i=0` in the URL; `window.model11g.set({ fx11i })` sets it too.

### Tests
- `tests/client/texFx11i.test.ts`:
  - the slot constants are the right ones;
  - same seed gives the same buffers and aPart (Lodge, Tower, War Lodge);
  - the Lodge's bark parts are many separate parts whose tints are repeatable, in range and spread out;
  - a CPU `hash13` mirror.
- `tests/tools/art11g` and `art11h` pass unchanged on the new window, lantern and feathers: they are in the palette, hard-alpha, trimmed, with sizes as in the json and glow only inside the decal.
- `npm test`: 86 s (82 files).

## Decisions (for Elliott to change)
1. **Per-log tint uses a hash of `aPart`, not a new attribute.** Each log in `ringOfLogs` (and each post or beam) is already its own part, so the geometry and buffers don't change at all, and H's wiring isn't touched. Downside: a building's tints shift if parts are added before the logs. That is still deterministic per build, just not stable across edits to the kit.
2. **Rope runs along u.** That holds for every rope part in the kit today (wrap, coil, tie, the Lodge's crown ring). The thin lantern cord (a tube) runs along v, so its strands lie across it; at 0.008 steps radius nobody can see that. The crown ring's flat cap also shows the pattern in polar UVs (it reads as a coiled basket top, acceptable).
3. **Rope fades to the old tile past mip level 1.** Far away, the procedural pattern would alias.
4. **Halo is inside the decal only.** The window and lantern quads have no clear margin round the glow (the art is trimmed, and the window's frame surrounds the pane), so the "halo" lights the frame texels next to the pane. It doesn't spill onto the wall. Light pools on the wall and ground belong to item 3 (night tuning).
5. **The night boost is kept small (+35%).** At +70% the ACES tonemap turned the window panes white rather than warm orange.
6. **The cream feather's spine is fainter (0.3) and its rim lighter (0.42).** The fix that matters for it is the rim: its problem was being pale against thatch.
7. **Sizes are unchanged.** "Shrink with a sharpening filter" was read as sharpening the existing shrink, not making the decals smaller.

## Before and after, honestly
Shots are in `docs/screenshots/stage-11i/textures/`:
- `decals_before_after.jpg`;
- `<lodge|tower|spear_lodge>_<day|night>_fx<on|off>.jpg`.

Run `PORT=5240 node scripts/textures11i.cjs` with the dev server running.

- **Rope: clearly better.** Wraps on the Tower legs and the Lodge door frame now read as coiled rope, turns and twisted strands, instead of smeared orange stripes. The Lodge's crown ring reads as a thick coiled rope. This is the biggest win.
- **Window: better.** The lattice is a crisp dark X again, and the frame's rope corners are sharper. At night the boost and halo are subtle.
- **Feathers: better.** The dark rim separates them from the thatch (the cream feather most of all). The lighter spine shows on blue and teal; on cream it is faint.
- **Lantern: a little better.** The net lines are crisper, but at game size it still reads as a glowing pod, as before.
- **Logs and bark: modest.** The per-log tint is visible on the War Lodge's walls and fence (neighbouring logs differ), which breaks up the corrugation. The bump adds relief close up on the Tower's legs, but at the default zoom it mostly reads as extra contrast. The real fix is still a bark and logs tile with bolder features.
- **Night halo: small.** It is within the decal, so there's no spill onto the wall (see decision 4).

## Not done
- No 3D swatch on `?debug=textures`; it links to `?debug=model` with the toggle instead.
- No change to the `logs` tile's density (13 logs per tile); art is still wanted for that.
