# Stage 11g (G): the Modelled Lodge in the game

Client only; nothing in `src/sim/` changed. Painted (the 11f picture) stays the default.

Files:
- `src/client/lodgeStyle.ts`: the setting switch (`?lodge=` and the saved setting).
- `src/client/model/lodgeView.ts`: placement, assembly and collapse progress, the instance buffers, `ModelBuildingView` (keyed by building type).
- Hooks marked `// 11g(G):` in `settings.ts`, `ui/settingsPanel.ts`, `entityView.ts`, `relief/buildingLife.ts`, `relief/perfScene.ts`, `game.ts`, and in M's `model/pixelLook.ts`, `model/kit.ts`, `model/lodge.ts`, `model/modelDebug.ts`, T's `tools/art7.mjs` and `scripts/perf3d.cjs`.
- `tests/client/lodge11g.test.ts`: setting, URL, instance bookkeeping, assembly order and CPU stability (about 0.5 s, in `npm test`).
- `scripts/stable11g.cjs`: the browser stability run. `scripts/game11g.cjs`: the game screenshots.

## The setting

Settings menu, after Unit relief: **Lodge style**, Painted (default) or Modelled. It is saved with the other client settings (`lodgeStyle`) and takes effect at once: the model loads the first time Modelled is chosen (geometry and atlas, under a second), and until it is ready the painted Lodge is drawn.

`?lodge=modelled` or `?lodge=painted` (also `modeled`, `model`, `paint`) overrides it for one visit without saving; choosing in the menu then wins for the rest of the visit. `window.spirit.lodgeStyle` has `get`, `set`, the view, the outline pass and `PIXEL_LOOK`.

## In the game

- **Placement:** the model stands where the painted Lodge stands: the same ground point, ground normal and facing (the door faces the sim's door point), and the same size rule. One model step is `cell × drawScaleOf('lodge') / BUILDING_DRAW_SCALE` world units, so the door is one Kin tall, the eaves (2.07 steps) are as wide as the painted picture (2.06), and `?bscale=` scales it as it scales the pictures.
- **Ground:** a round contact shadow (the 11f contact decal, radius the footing ring plus half a stone) and, when the sun shadow is on, the model's own cast shadow instead of the blob. No foundation slab: the footing stones sit on the ground.
- **Building:** the parts appear in M's assembly order. Model progress is the sim's `progress / BUILD_WORK`; before any work, the footing stones go down as the wood is hauled (11% of the order). Sites that are only planned (faint ghost) show nothing but the contact shadow and the scaffold.
- **Fire:** a burning Lodge darkens with the fire level (more up the walls as it spreads); charred is black. When the ruin caves in, parts drop from the top (crown, lantern, skirts, then the walls down to stumps), each with a dust puff; fire, smoke and dust use the painted Lodge's anchors mapped onto the model's front surface.
- **Selection and picking:** the box round the model (its screen width and height) is what the picking, the selection ring and the health bar use, as for a picture; the highlight is the model's own (`iFx.w`).
- **Tribe:** the band and banner take the tribe colour per instance (red / blue as the sprites).
- **Light:** the model casts and receives the sun shadow (`useModelPass(root, 'depth')`), its lantern makes the stage-11 light pool from dusk, smoke rises from its peak, wind sways its feathers and banner.

## Instancing

`ModelBuildingView` is keyed by building type (the art family name, `'lodge'`): `setModelLookup(type → build(seed))` says which types have a model, and only the Lodge does in 11g (`DEFAULT_MODEL_LOOKUP`). Stage 11h only has to set its registry's lookup there: `EntityView.modelledType(art)` and `buildingLife` already ask the view per type, and smoke, light pools, the contact shadow and the effect points come from each model's anchors, parts and size (`anchors.smoke`, `anchors.door`, `anchors.lantern`; the front-surface radius per height and the contact radius are taken from the parts' boxes).

Per type: one shared model (seed 1), built the first time a building of that type is drawn, and three `InstancedMesh`es: solid, feathers and cloth. The three share one `instanceMatrix` attribute and two per-instance attributes:

| Attribute | Size | Meaning |
| --- | --- | --- |
| `instanceMatrix` | 16 | placement: footprint centre, ground normal, facing, world-per-step scale |
| `iTint` | 4 | tribe colour (rgb), w 1 to use it |
| `iFx` | 4 | x build progress (parts with `aOrder` above it are discarded), y burn, z charred, w highlight |

Each frame: `begin()`, then `draw(id, …)` for each Lodge in view (writes its slot), then `end(camera)` (sets the counts and update ranges once for all three meshes). Slots are packed every frame in draw order, so there are no holes; the arrays double when they run out, and only then are new attributes made (a generation counter). Lodges out of view cost nothing. Draw calls: 3 per modelled type for any number of buildings in the colour pass, 3 more in the sun shadow pass, plus the outline's normal pass (3) and its full-screen pass when the outline is on.

## The outline

M's `ModelOutlinePass` runs right after the RenderPass, before haze and bloom, and only:
- in Modelled mode, at High quality, with `PIXEL_LOOK.outline` on;
- in frames where at least one modelled Lodge is in view (`view.visible > 0`, a frustum test of its bounding sphere).

Otherwise the pass is disabled: Painted mode pays nothing (no extra render target, no depth texture; the composer's targets get a depth texture only the first time the outline is enabled).

**Sprites in front:** the pass used to draw the model's edges over anything in front of it (Kin, trees, other buildings), because its normal pass sees only the model. It now reads the scene's depth (the composer's depth texture after the RenderPass) and drops an edge texel where the scene is nearer than the model there by more than a small margin. This fixes it for every sprite and every other building at once, without drawing them again.

## Fixes to M's model and T's tools

- **Lintel and banner under the eave:** at the game's 71° pitch the eave hid the door frame. The door posts now stand on a small porch (`LODGE.porch`: z 0.96, with side rails back to the wall) and the lowest thatch skirt is notched up over the door (`thatchSkirt` `notch`, ±0.3 wide, lifted 0.22, eased). The door is still 0.60 × 0.36, and M's touch and eave tests still pass.
- **Lantern back mirrored:** the lathe's planar mapping now flips u on the back half, so the back reads the right way round. It leaves a one-quad smear where front and back meet at the sides.
- **Night thatch mauve:** the stepped light quantised each light term on its own, so the moon's blue and the ambient purple stepped apart and the thatch went mauve. At night the stepped light now keeps the unstepped colour and steps only its brightness; the moon rim is also weaker (`MOON_RIM_SHARE` 0.3). It now matches the painted moon tint.
- **`node tools/art7.mjs --sheet` crashed** on items wider than the sheet; their scale is now clamped to fit. `docs/screenshots/stage-11g/textures/contact.jpg` is regenerated, and `docs/notes/stage-11g-textures.md` explains the density change (80 → 213 texels a step).

## Frame times

FRAME_TIMES

## Stability

STABILITY

## Screenshots

`docs/screenshots/stage-11g/game/` (`PORT=5203 node scripts/game11g.cjs docs/screenshots/stage-11g/game`): the village Modelled and Painted, day and night, default and close; a Lodge at 0/25/50/75/100% building; burning, charred and caving in; a red and a blue Lodge. `docs/screenshots/stage-11g/after/` (S's `scripts/shots11g.cjs`): the before/after set for both styles, the two-style turntable and the modelled assembly strip.

## Weak points

WEAK
