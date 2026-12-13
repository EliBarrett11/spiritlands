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
