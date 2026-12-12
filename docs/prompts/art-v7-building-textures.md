# Art v7: building textures and decals (for the modelled buildings)

These replace whole-building paintings. Claude Code builds each building as a real 3D model and covers it with these. Every building shares the same set, so they all match. Each image is small and simple, which generators are good at.

There are two kinds:
- **Tiles** repeat in every direction (thatch, logs, planks, stone). Make each one with the tile style block.
- **Decals** are single pieces on magenta that Claude Code cuts out (feathers, banners, windows, a carved face). Make each one with the decal style block.

Don't worry about exact size or perfect seams. The game's art pipeline shrinks each image to its pixel size, makes tiles repeat cleanly and matches colours to your palette. It just needs the look right.

**Attach your v6 Lodge sheet (`lodge_4v.png`) as a style reference every time**, so colours and detail match your buildings.

## Tile style block (paste first)

```text
One seamless tileable texture swatch in highly detailed modern fantasy pixel art, matching the colours and style of the attached hut: rich painterly shading, warm golden thatch, dark wood, deep royal-blue cloth with cream patterns, turquoise accents, crisp clean pixels. Seen perfectly flat and straight on, like a scan of the material, evenly lit with no light direction, no shadows and no perspective. The pattern fills the whole square edge to edge and must tile seamlessly on all four sides. No border, no objects, no text.
```

## Decal style block (paste first)

```text
One single game decal in highly detailed modern fantasy pixel art, matching the colours and style of the attached hut: rich painterly shading, crisp clean pixels, a thin dark outline. Seen perfectly flat and straight on, evenly lit, no shadow, no perspective. Centred with a margin on all sides. Solid flat magenta #FF00FF background, not transparent and not a checkerboard. No text.
```

## Batch 1: the Lodge trial (make these first)

| Id | Kind | Prompt |
| --- | --- | --- |
| `thatch` | tile | Layered golden straw thatch seen straight on, horizontal rows of overlapping bundles with shaggy ends, darker gaps between rows. |
| `thatch_fringe` | decal | A long horizontal strip of shaggy golden straw thatch edge, ragged fringe hanging down along the bottom, about eight times wider than tall. |
| `logs` | tile | Upright round wooden logs side by side, dark warm brown bark with lighter worn edges, thin dark gaps between logs. |
| `bark` | tile | Close-up dark brown tree bark on a round post, vertical grain and cracks. |
| `planks` | tile | Weathered wooden planks running left to right, nail holes, warm brown with darker joints. |
| `rope` | tile | Tightly wound golden rope lashing, diagonal twists, running left to right. |
| `stones` | tile | Rounded grey fieldstones packed together with dark gaps, a little moss. |
| `band_blue` | tile | A horizontal woven band of deep royal-blue cloth with a cream zigzag border along top and bottom and a row of cream diamonds in the middle; repeats left to right. |
| `banner_door` | decal | A hanging cream cloth door banner with a large royal-blue diamond in the middle, a fringed bottom edge, and a wooden rod with rope ties along the top. |
| `window` | decal | A small square window with a wooden cross lattice, warm orange firelight glowing from inside. |
| `feather_blue` | decal | One long royal-blue feather with a lighter tip, seen flat, pointing up. |
| `feather_teal` | decal | One long turquoise-teal feather, seen flat, pointing up. |
| `feather_cream` | decal | One long cream and tan feather, seen flat, pointing up. |
| `crown_band` | decal | A woven rope band with a round turquoise gem in a carved wooden setting and five curved bone tusks hanging below. |
| `lantern` | decal | A round woven-and-wood lantern glowing warm orange inside, with a small blue feather tassel underneath. |

## Batch 2: everything else

| Id | Kind | Prompt |
| --- | --- | --- |
| `woven` | tile | Tightly woven reed or wicker panel, golden tan, basket-weave pattern. |
| `stone_floor` | tile | Fitted flat grey flagstones with worn edges and dark joints, seen from above. |
| `standing_stone` | tile | Weathered grey-brown carved stone surface, small cracks and lichen, faint chisel marks. |
| `clay` | tile | Rough sun-baked orange-brown clay wall with small straw bits and fine cracks. |
| `clay_hot` | tile | The same clay wall with glowing orange-red ember cracks running through it. |
| `sand` | tile | Packed sandy training-yard ground with footprints and small pebbles. |
| `cloth_blue` | tile | Deep royal-blue heavy tent cloth with a repeating pattern of small cream diamonds and soft folds. |
| `patchwork` | tile | Balloon cloth sewn from large squares of royal blue and cream, with thick stitched seams. |
| `wet_wood` | tile | Dark wet wooden posts with a green weed line, slimy near the bottom. |
| `banner_tall` | decal | A tall hanging royal-blue banner with a cream diamond and zigzag border, fringed bottom. |
| `pennant` | decal | A swallow-tailed royal-blue pennant with a cream diamond, flying to the right. |
| `crossed_spears` | decal | Two crossed wooden spears with stone heads, bound with rope where they cross. |
| `target` | decal | A round woven straw archery target with blue and cream rings. |
| `totem_face` | decal | A carved grey stone spirit face with glowing turquoise eyes and a long braided beard of rope and beads, front view. |
| `spiral` | decal | A carved stone spiral symbol glowing faintly turquoise. |
| `spirit_eye` | decal | A large painted spirit eye in royal blue and cream with zigzag lashes. |
| `diamond_glyph` | decal | A carved turquoise diamond symbol inset in stone. |
| `canoe_top` | decal | A long wooden canoe seen from directly above, blue and cream painted rim. |
| `flame_cyan` | decal | A soft cyan spirit flame. |

## File names
Name each file by its id, for example `thatch.png` and `feather_blue.png`. Send Batch 1 first. Claude Code only needs those for the Lodge trial.
