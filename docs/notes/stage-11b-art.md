# Stage 11b: unit art, animation and the War Lodge

Notes for the build log. Client and art pipeline only: nothing under
`src/sim/`, `src/ai/` or `tests/sim/` changed. Vehicle rendering, the canoe and
balloon UI and the boat and balloon art were left to the vehicle agent.

Screenshots are in `docs/screenshots/stage-11b/art/`.

## What changed

- **The v5 Truthsinger and Shade** replace the v4 art everywhere. Their sheets
  are `idle_loop`, `walk`, `turn`, `attack`, `hurt`, `die`, `ragdoll`, `land`,
  `pray` and `dance`, plus the Truthsinger's `chant` and the Shade's
  `sabotage`. `shade_walk` and `shade_sabotage` replace `shade_prowl` and
  `shade_kneel`, which are gone from the manifest and the atlas. So is the v4
  Truthsinger (the drum woman). The stills `truthsinger_idle` and `shade_idle`
  are now cut from the v5 pictures.
- **The v5 Wanderer**: `wanderer_idle` (still), `idle_loop`, `walk`, `drink`,
  `ragdoll`, `land` and `die`.
- **`emberthrower_dance`** is drawn, so `DANCE_STAND_IN` is gone. Every unit
  dances on its own sheet.
- **`spearbearer_attack`** (the new Shieldbearer sword swing) is re-timed so
  the blow lands on drawn frame 6, the sim's hit tick.
- **The War Lodge** (`spear_lodge`) is re-processed from the new picture with
  a new ground/upright split and footprint depth (see below).
- **Sizes**: the Truthsinger, Shade and Wanderer are scaled to the Kin's v5
  height (their idle pictures set the scale, as in 9b). The lineup shots show
  them standing level with the Kin and Shieldbearer.

Every new sheet went through the full 9b treatment in `tools/anim-sheets.mjs`:
cleaned, cell lines erased, loose shapes dropped, scaled to its idle picture,
anchored, colour-matched, facing checked, steps measured, and a report written
into its data file. `npm run art` builds 114 of 114 items with no warnings.

Pipeline changes (`tools/anim-sheets.mjs`, `tools/process-art.mjs`):

- `dropApart` takes a `closeTo` distance. The Shade's ragdoll drops its pouch,
  flask and charms; the Truthsinger's hurt and death drop the book on the
  ground.
- A hand-set frame order is now reported, with the order the outline matcher
  would have picked (the Truthsinger's jab and cross only read in drawn order).
- `clearStrayKey`: a sprite with no tribe colour (the Wanderer) has any pixel
  that happens to land on the key cleared, so nothing on it recolours.
- `isTribeBlueWide` and the `tribeGrow` / `tribeFillHoles` options on
  `markTribeColour`. The v5 Truthsinger and Shade use the blue key with a
  little growth (`growSat 0.25`) and hole filling (2 px), so the cloth marks
  as one area rather than speckles.
- The three dances (`emberthrower_dance`, `truthsinger_dance`, `shade_dance`)
  are anchored on the torso, not the feet. On the feet anchor a dancer slid
  from side to side when it lunged onto one leg.

## Per-sheet review (11b)

Every sheet has 8 frames (the idle loops have 9 and the Truthsinger's prayer
has 10). The figures are the pipeline's own measurements.

| Sheet | Plays | Notes |
| --- | --- | --- |
| truthsinger_idle_loop | idle, random start | Drawn order kept (the best reorder saved 6%); 0.82x step back to the start; the book swaps hands mirrored |
| truthsinger_walk | by ground covered | 1.39 body heights a loop; drawn order kept (the outline order swapped legs 6 times); frame 5 was 5% light, matched |
| truthsinger_turn | once, by quarter turns | Front, three-quarter, side, back; largest step 1.35x |
| truthsinger_attack | strike, hit frame 6 on HIT_TICK | Jab on 3, cross lands on 6; order set by hand |
| truthsinger_chant | loop while chanting (3.0 s) | Reads aloud from the book; beats on 2 and 6; page glow and glyphs from unitFx |
| truthsinger_hurt | once, blended | The flying and fallen book dropped, so it doesn't pop back into his hands |
| truthsinger_die | death, 1.78 s, last frame held | The book beside him dropped so the fall anchors on the body |
| truthsinger_ragdoll | loop in flight | Frames 3, 7, 8 were 6–8% dark, matched |
| truthsinger_land | once after a throw | Rolls and gets up |
| truthsinger_pray | in 1–4, loop 5–8–6, out 4–1 | Big step from 3 to 4 (2.27x) as he kneels; reads fine at game size |
| truthsinger_dance | loop, 2.0 s, beats 4 and 8 | Torso anchor |
| shade_idle_loop | idle, random start (crouched) | 4.1 s; 1.72x step at 6 to 7 is the head turn, kept |
| shade_walk | by ground covered | 1.38 body heights a loop; replaces shade_prowl |
| shade_turn | once, by quarter turns | Crouched turn; 1.88x step at 6 to 7 (side to back) |
| shade_attack | strike, hit frame 4 on HIT_TICK | Wind-up on 2–3, arm straight out on 4 |
| shade_sabotage | in 1–4, loop 5 6 7 6 5 6 7 8, out 3–1, stretched over the sim's 6 s | Replaces shade_kneel; code spark at the hands on 7–8, flare at the end |
| shade_hurt | once, blended | 1.98x step at the end (getting up); fine blended |
| shade_die | death, 1.78 s | Frame 8 was 6% light, matched |
| shade_ragdoll | loop in flight | Pouch, flask and charms dropped (19 shapes) |
| shade_land | once after a throw | Good |
| shade_pray | in 1–4, loop 5–8–6, out 4–1 | One cell line erased; 2.35x step at 1 to 2 as it kneels |
| shade_dance | loop, 2.0 s, beats 4 and 8 | Torso anchor |
| wanderer_idle_loop | idle, random start | 4.1 s; 0.3x step back to the start |
| wanderer_walk | by ground covered | 1.59 body heights a loop; the fur cape swaps shoulders mirrored |
| wanderer_drink | in 1–3, loop 4–8, out 3–1, over the sim's 4 s | 4.6x step from 1 to 2 (standing to crouched); it is the crouch, it reads |
| wanderer_ragdoll | loop in flight | Good |
| wanderer_land | once after a throw | Wide (175 px) roll |
| wanderer_die | death, 1.78 s | Frames 7–8 were 5–9% light, matched |
| emberthrower_dance | loop, 2.0 s, beats 4 and 8 | Torso anchor; embers rise from both hands |
| spearbearer_attack | strike, hit frame 6 on HIT_TICK | Re-timed: drawn back 2–3, swung 4–5, lands at full reach on 6, back on guard |

## Recolour check

- The Truthsinger and Shade use the blue key (the cloth is drawn blue). The
  Truthsinger's book and the Shade's skin are outside the key and stay their
  drawn colours. `tests/tools/art11b.test.ts` checks that the Truthsinger and
  Shade have tribe pixels and the Wanderer has none.
- The Wanderer has no tribe colour at all: `clearStrayKey` clears any pixel
  that lands on the key by chance, and the shader leaves tribe -1 untouched.
- Checked on `?debug=sprites&tribe=0` (red) and `&tribe=1` (blue), and in the
  lineup scene: robes, sashes and hoods take the tribe colour; skin, book,
  leather and fur don't. Shots: `debug-sprites-tribe0-red-top-tribe1-blue-bottom.png`
  (the walk loops and stills), `debug-sprites-*-tribe0/1.png` and
  `units-red-blue.png`. On that page the raw and cleaned frames are shown
  before marking, so only the loop and the stills change colour.
- The War Lodge marks its banners, roof bands and shields; it was checked red
  and blue (`war-lodge-turn68-blue.png`, `war-lodge-turn246-blue.png`).

## How each animation is wired

All in `src/client/entityView.ts` (`sheetFrame`, `drawKin`), with the timing
helpers in `src/client/anims.ts` and the effects in `src/client/unitFx.ts`
(`art11b`).

- **Truthsinger and Shade**: walk, idle loop, turn, hurt, ragdoll, land, pray,
  dance and death all go through the shared 9b paths by sheet prefix.
- **Strikes**: `truthsinger_attack`, `shade_attack` and `spearbearer_attack`
  play through `strikeTime`, so their hit frame is on stroke 0, the sim's hit
  tick. Each has a `SHEET_POINTS.strike` point for the hit spark.
- **Truthsinger chant** (`KIN_CHANTING`): `truthsinger_chant` loops. unitFx
  adds a soft glow off the pages (pulsing on the beat) and rune glyphs that
  drift from the book to the target Kin it is converting.
- **Shade hidden**: walks on `shade_walk`, waits on the crouched
  `shade_idle_loop`, and keeps the hidden shimmer (unchanged).
- **Shade sabotage** (`KIN_SABOTAGE`): `sabotageFrame` stretches the in, loop
  and out over the sim's 6 s from its timer, so the Shade kneels at the start
  and gets up as it ends. A code spark plays at the hands on loop frames 7–8,
  and a flare in the last second. The building fire shows on the target as
  soon as it is alight (building fx `hurt` is at least 0.7 while `fire > 0`).
- **Emberthrower dance**: at the Campfire and at Victory, with embers rising
  from both hands (hand points per frame in `fx/emberHands.ts`).
- **Wanderer**: walk, idle loop, ragdoll, land and death by prefix. It has no
  turn sheet, so a flip round plays a short squash (`turnSquash`, 0.22 s), and
  a hit tilts it back (`knockBack`) instead of a hurt sheet.
- **Wanderer drink** (`KIN_DRINKING = 20`): `drinkFrame` plays in, loop and
  out over 4 s from the sim's timer, facing the water node. A ripple and splash
  on the water when the hands go in (frame 4), drips from the hands on 5–6.
  Matches the sim as merged from main (8638425): `KIN_DRINKING` with
  `JOB_DRINK`, `jobNode` = the water node, `timer` counting down from
  `DRINK_TICKS` 40. A conversion, throw or panic ends the state, so the sheet
  simply stops. The screenshots force the state by hand at a lake shore.
- Screenshot scenes step a paused game with `advance`; `advance` now steps
  the building fire as well (a small, marked edit in `game.ts`), or a burning
  building shows no flames in a paused shot.
- `?debug=anims` has rows for the Truthsinger, Shade and Wanderer (v5), and
  `emberthrower_dance` in the Emberthrower row; sabotage and drink play through
  the same frame helpers, with their effects.

## The War Lodge

- Re-processed from the new picture (the compound round an open training
  yard). The base and footprint were measured again: `cells 3.9` and
  `footprint [4, 2]` still fit.
- **Ground/upright split**: `ground {cx 0.5, cy 0.23, rx 0.52, ry 0.27}`. The
  top of the ground layer (0.50 of the height) is where the main hall's footing
  meets the yard, so the yard floor and the front fence are ground and the
  halls and banners stand up. Walkers in the yard draw over the floor and
  behind the halls.
- **Footprint depth**: `SPEAR_FAMILY.frontCells` 0.8 to 0.95, so the front
  fence sits on the footprint's front edge.
- **Site, scaffold and charred stages** are the shared code-drawn stages, sized
  from the new footprint. Checked on `?debug=stages&row=2&fog=off` at two
  camera turns with walkers. `?debug=stages` now takes `&tribe=N` for the v5
  building rows, to check the blue key.
- Known, not from this stage: the scaffold's rails draw as long diagonal poles
  on the "rising" stage for every building.

## Art that would still help

- A painted ground mask for the War Lodge. The rectangle split is right on
  flat ground, but on a slope in front a hill can cut the yard floor.
- A Wanderer turn sheet and hurt sheet (the squash and tilt stand in).
- A Wanderer pray and dance, if Wanderers are ever meant to join in.
- A Truthsinger sheet for converting a building or a crowd (the chant reads,
  but a raised book would sell it from far away).
- A Shade reveal (stepping out of hiding).
- The War Lodge's own site, frame and charred pictures, to replace the
  code-drawn stages.

## Checks

After merging main (the sim, 8638425): `npx tsc --noEmit -p .` is clean;
`npm test` passes, 49 files and 507 tests, in 108 s. That is over the 90 s
target, but the machine was shared and a dev server was running. `npm run build`
is clean, and `npm run art` builds 114 of 114 items with no warnings.
