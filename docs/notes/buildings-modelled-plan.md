# Plan: buildings rebuilt as real 3D models

This is a fallback while 11f runs. If 11f doesn't win Elliott over, this replaces the painted-shape buildings. It is shape first, paint second:
1. Claude Code builds each building as a chunky low-poly 3D model, from a kit of parts in code.
2. ChatGPT makes small tileable textures and decals, which every building shares.
3. The game draws them with a pixel-art look: crisp texels, stepped light and dark outlines.
4. Elliott's v6 paintings are the reference for shape, colour and details.

**Why this time is different from the 9 December models:** those were flat-coloured shapes with no texture, so they looked plain. These carry Elliott's own textures and a pixel-art finish. The Lodge trial decides it before anything else is built.

## The stages

| Stage | What | Needs from Elliott |
| --- | --- | --- |
| **11g, Lodge trial** | The kit, the texture pipeline, the pixel look, and the Lodge only. It appears beside the painted Lodge with a toggle. | Texture Batch 1 (15 images) |
| **Decision** | Elliott compares in game. Go, adjust or stop. | A verdict |
| **11h, every building** | The other nine buildings from the kit, plus building sites that rise part by part, and burning and collapse. | Texture Batch 2 (19 images) |
| **11i, polish** | Tuning from Elliott's notes, removing the painted-shape code, speed, and night and living touches. | Notes from play |

Texture prompts: `prompts/art-v7-building-textures.md`. Prompt 11g: `prompts/stage-11g-modelled-lodge-trial.md`.

## Sizes

Sizes are in grid steps, and a Kin is 0.6 tall. **Size rule (Elliott, from player feedback that buildings were too large):** every door is exactly one Kin tall (0.6), and the rest of each building is sized from its door. Footprints don't change; buildings just fill less of them.

The Lodge numbers below are already scaled to this rule. The other buildings' numbers are from the first draft, so 11h scales each one down to its door the same way, about ×0.8.

## Parts list per building

Each building is a recipe of kit parts. All parts sit on or in the building and none float. Every textured part has its texture named.

### Lodge (3×3, round)
- Stone footing: a ring of 14 low-poly rounded stones (`stones`), radius 0.8.
- Walls: a ring of about 24 upright logs (`logs`/`bark`), radius 0.75, 0.68 tall, with a blue band wrapped round at 0.2 high (`band_blue`).
- Door: two posts (`bark`) and a lintel beam with rope ties (`rope`). The `banner_door` cloth hangs and sways in the opening, which is 0.36 wide and 0.6 tall.
- Windows: 3 `window` decals set into the wall at the sides and back. They glow at night.
- Roof: a cone from radius 1.0 at the eave (height 0.66) to the peak at 1.4, made as 3 stacked overlapping thatch skirts so the layers show in silhouette (`thatch`, `thatch_fringe` on each lower edge). A blue band (`band_blue`) runs round the middle skirt.
- Crown: a wrapped knot at the peak (`crown_band`) with about 12 feather cards (`feather_blue`/`feather_teal`/`feather_cream`) fanned upward from inside it. They are fixed geometry and sway a little.
- Lantern: a curved arm (a beam bent in 3 segments, `bark`) from the front-right of the roof. The lantern body is a small lathe with the `lantern` decal and an emissive glow.

### Truthsinger Lodge (3×3, round, wider)
- It uses the Lodge's kit at 1.15× the radius, with a low dome roof of 4 thatch skirts.
- Two blue rings and a blue cross band run over the dome to a raised turquoise medallion with a feather ring.
- Double door with two carved totem posts (`bark` with a small face).
- `spirit_eye` decal on the back wall, and 4 glowing windows.

### Ember Lodge (3×3, square)
- A stone plinth box (`stones`), log corner posts with turquoise-capped tops, and clay walls (`clay`, with `clay_hot` on the sides and back).
- A square hip roof (`thatch` plus fringe) with blue corner banners (`banner_tall`).
- A round stone fire pit on the roof centre (`stones`) with emissive embers, and 4 short clay vent tubes toward the corners that glow at their mouths.
- A door with posts and `banner_door`, and 2 clay braziers by the door with flames from the existing fire effect.

### War Lodge (4×2, U-shape round an open yard)
- A yard floor (`sand`) with a low log fence and gate across the front (`logs`, `rope`) and 2 torch posts.
- Three thatched wings (boxes in `logs`, sloped thatch roofs with blue bands) in a U, the back wing taller with a gable.
- `crossed_spears` and `banner_tall` over the back door, and a feather crest of fixed feather cards on the back ridge.
- In the yard: a `target` on a stand, a practice dummy (cylinders with `rope` wrap), and a spear rack (beams).

### Shade Lodge (4×3, tent)
- Four corner poles with turquoise caps (`bark`).
- A tent box with a pyramid roof in `cloth_blue`, its walls slightly sagging between poles.
- A front entrance with the flaps tied back and a dim glow inside. A back smoke vent with the existing smoke effect, and a charm of `feather_*` cards and bone tusks.

### Tower (2×2, tall, open top)
- Four leg logs on `stones` footings with crossed braces (beams, `bark`, `rope` at joints), and a ladder up the front (2 rails and rungs).
- A plank deck (`planks`) at about 1.6 high, with a top rail on 4 corner posts so a unit stands visible in the middle.
- A tall back-right pole with a `pennant` (sways) and a feather crown, and a lantern on the front-left post.

### Dock (3×3, half land and half water)
- **Land half:** a stone plinth (`stones`) under a small shed (`woven` walls, a gabled `thatch` roof with a feather crown, a door facing inland).
- **Water half:** a slipway of `planks` sloping down to the water on tall `wet_wood` stilts, a canoe (`canoe_top` on a simple hull), a side walkway with a rope rail, and a lantern post at the end.
- The water end faces the sim's shore direction.

### Balloon Lodge (4×2, round launch deck)
- A round plank deck on short posts and `stones`, with a railing ring hung with `banner_tall` pieces, and a ramp at the front with 2 lantern posts.
- A small round storage hut at the back (the Lodge kit at 0.4×), with rope coils and cloth bales.
- A mast with a feather crown, a wicker basket (`woven` lathe) and a half-filled balloon (a lathe in `patchwork`) that breathes and leans. The balloon is hidden while a built balloon waits outside.

### Spirit Circle (round, about 1.3× the Lodge's width)
- A floor disc (`stone_floor`).
- 7 standing stones (bevelled, slightly irregular boxes in `standing_stone`, with a `diamond_glyph` and a blue cloth band with `rope`) in a horseshoe of radius about 1.6. They stand about 0.8 tall.
- 3 front steps, and 2 lantern posts with cyan emissive lanterns.
- A great totem at the back: a tall stone block about 1.4 tall with the `totem_face` decal on front, the `spiral` and a `banner_tall` on the back, and a feather headdress of fixed cards.
- A round altar (stone lathe) with the `flame_cyan` effect.
- Praying units kneel round the outside on the sim's prayer ring.

### Campfire (2×2)
- A ring of 10 `stones`, a log seat (`bark` cylinder with a `band_blue` wrap), 2 cloth bundles (`cloth_blue`), a spit on 2 forked sticks and crossed fire logs.
- The fire stays the existing effect.

## The pixel-art look (built once in 11g, used by every building)
- **Texels:** textures are drawn with nearest filtering at one texel density for every building (`TEXELS_PER_STEP`). It is tuned so a building's texels are the same size on screen as a unit's sprite pixels at the default zoom. A debug slider sets it.
- **Light:** sun, moon and ambient light in 3 or 4 soft steps, not smooth gradients, so it shades like painted pixel art. Real shadows come from the sun.
- **Outline:** a 1-pixel dark outline round each building and along its big creases. It comes from a depth-and-normal edge pass, coloured by a darkened version of the colour underneath, not black.
- **Optional for the trial:** draw the whole scene at half resolution with nearest upscaling (crisper pixels), and soft palette matching to Elliott's art. Both are toggles to compare.
- **Tribe colour:** parts marked as cloth take the tribe colour directly. There is no colour keying any more.
- **Building sites:** later (11h), a site shows its parts appearing bottom up as the Kin build: footing, posts, walls, roof, crown. Burning darkens the parts and drops them in turn.
