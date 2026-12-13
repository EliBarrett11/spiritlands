# Stage 11i (items 2–4): grounding, night and pixel-look tuning

Client only (nothing in `src/sim/`). Seed 42, a paused game, never unpaused.
Shots: `docs/screenshots/stage-11i/polish/`, taken with
`PORT=5260 node scripts/polish11i.cjs docs/screenshots/stage-11i/polish <ground|night|grid> <tag>`
(SwiftShader, 1280×800 at 2×, JPEG 90).

## 2. Grounding

State at the start: 11h already fitted each contact shadow to the model's
footing (the x/z box of the parts whose bottom is within 0.15 steps of the
ground, `modelContactSize`), so there was no generic size left to replace.
What was weak was that the band stopped short of the footing stones (the
dark edge sat at 93% of the footing, with a tight blur), so the stones met
bright grass at the front.

- **Contact shadow:** `CONTACT.fit` 0.93 → 0.98, `blurShare` 0.12 → 0.16
  (`reach` 1.05 → 1.14): the dark band now runs under the footing stones and a
  soft dark edge shows on the grass just outside them.
- **Base occlusion** (new, `src/client/model/polish11i.ts`, hooked into
  pixelLook's fragment shader): upright faces darken towards the ground by the
  vertex's model height, up to 50% at y = 0, fading out by 0.34 steps (about
  half a Kin), stepped in 3 bands so it stays pixel art. Weighted by
  uprightness², so floors, decks and the War Lodge's sand yard are untouched.
  Behind `uFx11i` with the other 11i shader fixes.
- **Spirit Circle floor (cheap extra):** the `stone_floor` tile is a cool mid
  grey (mean sRGB 110, 99, 103), which is why it read very dark grey; light and
  AO were not the cause (the floor faces up, the AO skips it). The shader lifts
  that slot by (2.6, 2.1, 1.35) linear, toward the painting's warm sandstone.
- Checked: Lodge, War Lodge, Tower, Dock, Spirit Circle
  (`ground-before.jpg`, `ground-after.jpg`, and one file each in `ground/`).
- Test: `tests/client/polish11i.test.ts` (the shadow's size follows each
  model's footing box; the occlusion only touches upright faces near the ground).

Honest before/after: the change is subtle at the default zoom. Close up, the
front of the Lodge now has a dark rim on the grass round the footing stones
and the stones' feet are darker; the Spirit Circle's floor is clearly warmer
and lighter, though still greyer than the painting's sandstone. The Tower's
shadow is still one rounded square under all four legs (not four feet).

## Decisions

- Kept the footing box (not a convex hull): every model's footing is close to
  a rectangle or a circle, and the box is what the shadow shader draws.
- Floor colour fixed in the shader rather than by repainting the tile (no new art).
- `window.spirit.models.uniforms` (the shared model uniforms) is exposed for live tuning from the console and the shot script.

## 3. Night

Found: the lanterns' pools were centred at the lantern head (plus a lift), so
little of the light reached the ground; empty Lodges (no one at home) had no
pool at all, which is every Lodge in a staged village; the braziers' and
torches' pools used the door pool's reach (`FIRE6.radiusCells` was unused);
the Spirit Circle and the Balloon Lodge's burner had anchors
(`extra.flameCyan`, `extra.totemFace`, `extra.burner`) that nothing lit.

- `MODEL_GLOW` 1.2 → 1.7 (windows, lanterns and the cyan self-glow in the model shader).
- `DOOR_POOL`: intensity 2.2 → 3.0, reach 3 → 3.6 cells, windows 0.55 → 0.8,
  16 pools offered (was 10; the light pool still keeps the best 8 as real
  lights and fakes the rest as ground glows). Lantern pools now sit halfway
  between the lantern and the ground (`lanternDrop` 0.5).
- Empty Lodges are lit at half strength (`EMPTY_HUT_LIGHT` 0.5).
- `FIRE6`: pool 1.6 → 2.4, reach 2.2 → 3 cells, now actually used.
- Spirit Circle: a cyan pool at the altar flame (`SPIRIT_LIGHT` flame 2.0, 30%
  of it by day, reach 3.8 cells) and a dimmer one at the totem's face (1.0, night
  only). A first try at 3.2 / 4.5 cells washed the whole floor and the grass
  round it pale green; 2.0 / 3.8 keeps a cyan centre that fades by the stones.
- Balloon Lodge: a warm flickering pool at the burner (`BURNER_LIGHT` 2.4, 20% by
  day, 2.8 cells) while its own balloon is shown (not while a launched one waits,
  `ModelPlaced.hide`).

Shots: `night-{default,close,circle,balloon}-{before,after}.jpg`.

Honest before/after: the Spirit Circle changed most (a cyan-lit floor and altar
instead of a near-black disc). Windows read brighter and the War Lodge's yard
and the Ember Lodge are warmer. The pools round ordinary Lodges are still
modest at the default zoom: only 8 real lights exist and the Circle's and the
fires' outrank the doors; the rest are ground-glow decals. The balloon burner's
pool is hard to see in a still (the burner's flame particles do not run in a
paused game).

## 4. Pixel-look tuning

Grid: a Lodge with Kin and a Spearbearer beside it, by day, at close (12
units, pitch 40°), default (55, 71°) and far (90, 71°) zoom; `grid-{close,default,far}.jpg`
(8 variants in order a to h, left to right then top to bottom), single crops
in `grid/<variant>-<zoom>.jpg`:

| | outline darken | outline width (px) | LIGHT_STEPS | TEXELS_PER_STEP |
| --- | --- | --- | --- | --- |
| a-base | 0.35 | 1 | 4 | 213.3 |
| b-dark0.20 | 0.20 | 1 | 4 | 213.3 |
| c-dark0.50 | 0.50 | 1 | 4 | 213.3 |
| d-width2 | 0.35 | 2 | 4 | 213.3 |
| e-steps3 | 0.35 | 1 | 3 | 213.3 |
| f-steps5 | 0.35 | 1 | 5 | 213.3 |
| g-tps160 | 0.35 | 1 | 4 | 160 |
| h-tps280 | 0.35 | 1 | 4 | 280 |

Caveat: the haze and cloud drift between shots even in a paused game, so the
default and far crops differ in fog from one variant to the next (h-far is
almost fogged out); judge the edges and texels, not the overall brightness.

What the grid shows:
- **Outline colour:** the unit sprites have near-black outlines; at 0.35 the
  model's outline reads as a mid-brown line, weaker than the sprites'; 0.50 is
  weaker still. 0.20 matches the sprites best close up but goes harsh on the
  thatch's inner creases. **Chosen: 0.25** (between the two).
- **Outline width:** 2 px matches a sprite's outline close up (a sprite pixel
  is about 2 to 3 screen pixels there), but the width is in screen pixels and
  does not shrink with zoom, so at default and far it thickens every model into
  a cartoon line much heavier than the tiny sprites. **Kept 1 px.**
- **LIGHT_STEPS:** 3 flattens the Lodge's dome into two tones; 5 is hard to
  tell from 4 and loses some of the banding that makes it read as pixel art.
  **Kept 4.**
- **TEXELS_PER_STEP:** 160 makes the thatch texels visibly bigger than the
  sprites' pixels; 280 makes them smaller, so the model looks finer than the
  units next to it. 213.3 is the derived match (a texel = a Kin sprite pixel)
  and it reads as one pixel grid with the units. **Kept 213.3.**

So the only change is `OUTLINE_DARKEN` 0.35 → 0.25.

## Extras

- **Portraits:** `PORTRAIT_PITCH_DEG` 45 for every portrait (was the start
  camera's pitch, about 71°): the Lodges now show their walls and doors and the
  Dock its shed front (`build-menu.jpg`). All types use the same pitch so the
  menu stays consistent.
- **Spirit Circle floor:** see item 2.

## Checks

`npx tsc --noEmit` clean; `npm test` 74 files, 748 passed, 1 skipped, 66 s;
`npm run build` passes; `git diff main -- src/sim` empty.

## Not done

- The Tower's contact shadow is one square under all four legs, not four feet.
- Ground pools round ordinary Lodges are still modest at the default zoom
  (8 real lights). Raising `FX_LIGHTS_BY_QUALITY.high` would help but costs
  every lit shader; not tried.
- The balloon burner's flame particles and glow hold need a running game; only
  its pool shows in paused shots.
