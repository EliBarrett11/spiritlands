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

Measured in this container: headless Chromium on SwiftShader (a CPU renderer, no GPU), 1280×800, High quality, the Shapes look, 30 frames after 10 warm-up frames, all runs back to back in one session:

```
node scripts/perf3d.cjs 5203 30 10 --looks=shapes --qualities=high \
  "--variants=painted:&lodge=painted,modelled:&lodge=modelled,painted-lodges:&lodges=all&lodge=painted,modelled-lodges:&lodges=all&lodge=modelled,modelled-lodges-nooutline:&lodges=all&lodge=modelled"
```

| Village | Style | Outline | Median frame | 95th pct | Draw calls | Triangles |
| --- | --- | --- | --- | --- | --- | --- |
| 61 buildings, every type | Painted | – | 3416.6 ms | 3516.5 ms | 217 | 2.99 M |
| 61 buildings, every type | Modelled (Lodge model + placeholder boxes) | on | **2849.9 ms** | 3116.5 ms | 281 | 1.65 M |
| all Lodges (43 fit) | Painted | – | 2866.5 ms | 3199.8 ms | 200 | 2.46 M |
| all Lodges (43 fit) | Modelled | on | **2816.6 ms** | 3066.6 ms | 208 | 2.44 M |
| all Lodges (43 fit) | Modelled | off | 2733.2 ms | 2999.8 ms | 204 | 2.06 M |

- 11f's figure for the first row was 3499.9 ms (BUILD_LOG); Painted here is the same within noise, so Painted mode costs nothing new.
- Modelled is no slower than Painted in both villages. With every Lodge modelled the frame is 50 ms faster than Painted, and the outline costs about 83 ms a frame (3%), 4 draw calls (its normal pass and the full-screen pass) and 0.38 M triangles (the normal pass draws the models again).
- `&lodges=all` asks for 61 Lodges, but only 43 find a free spot round the perf scene's centre (each type normally takes its own spots), so that row is 43 Lodges.
- In the mixed village the other types are F's placeholder boxes (the registry), so that row says little about 11h's final cost; the Lodge row is the real model. Draw calls grow by about 3 per modelled type in view (colour) plus 3 per type in the sun-shadow pass.
- JS time a frame is 11–17 ms in every row; the instance upload is not visible in it.
- Other agents were running on the same 4-core machine at the time (load average up to about 12), so single figures are noisy; the rows were taken back to back, and only their ratios mean anything.
- There are no real-hardware frame times.

## Stability

Two checks, both of the 11f kind (a fixed point on the Lodge keeps its colour every 5° round and at three zooms):

- **CPU (`tests/client/lodge11g.test.ts`, in `npm test`):** 200 seeded points on the solid mesh, 72 turns of 5° plus 3 headings × 3 zooms. The instance matrix is bit-identical to the reference in every frame, every point stays at exactly the same world position and reads the same texel, and the vertex shader does not read the camera position. Nothing about the model depends on the camera, so there is nothing to pop or morph.
- **Browser (`node scripts/stable11g.cjs 5203`, SwiftShader, `?debug=model`, unlit so only texels count):** 200 seeded texel centres on tiled solid triangles, only where they face the camera and a ray reaches them first. 81 frames (every 5° at distance 4, then 0°/45°/135° at 3, 4.5 and 7). Grouped by how many screen pixels a texel spans:

| Texel on screen | Observations | Exactly the same colour | 95th percentile change (0..255) |
| --- | --- | --- | --- |
| ≥ 3 px | 506 | 97.8% | 0 |
| 1–3 px | 513 | 91.4% | 51 |
| < 1 px | 59 | 84.7% | 99 |

Where a texel is 3 px or more, 97.8% of observations are exactly the same and the 95th percentile change is 0; the remaining 2.2% are points at silhouettes and seams, where the probed pixel lands on a neighbouring part. Below 3 px the single probed pixel can land on the next texel (a ±0.5 px projection error), so changes there are sampling, not the model moving. The dumped per-point colours show that pattern: a run of one colour, then the neighbouring texel's colour.

## Screenshots

`docs/screenshots/stage-11g/after/` (S's `scripts/shots11g.cjs`, port 5203): `painted/` and `modelled/` (close and default zoom, 0/90/180°, day and night), `turntable.jpg` (both styles, a row each) and `modelled/assembly.jpg` (0/25/50/75/100%: the parts appear by the sim's progress / BUILD_WORK).

`docs/screenshots/stage-11g/game/` (`PORT=5203 node scripts/game11g.cjs docs/screenshots/stage-11g/game [scene...]`): `village-modelled-day-default` (the registry's placeholder boxes show for the other types), `village-modelled-night-close` (lit windows, lantern), `burning`, `charred`, `collapsing` (the top parts gone, dust), `tribes` (a red and a blue Lodge). The script also has the Painted village scenes and its own build-000..100 strip; they were not run for these shots, to save time (the `after/` set covers Painted and the assembly).

## Weak points

- **Placeholders lose effects:** with the registry, Modelled now draws every sim type as a model, and the types that are still F's placeholder boxes have no smoke, fire or lantern anchors, so their smoke and light pools are gone in Modelled mode until 11h gives them models (the perf village's smoke points drop from 14 to 0). The Spirit Circle and the placement ghost stay painted (they are not drawn through the sim type path).
- **Scaffold sprites:** a modelled site still shows the painted site's stakes, scaffold poles and plot (the assembly strip); 11h replaces them.
- **Low quality has no outline** (the pass is High only).
- **Lantern seam:** the unmirrored back leaves a one-quad smear where the front and back mappings meet at the lantern's sides.
- **Remembered buildings** under fog are drawn as the model in full colour; there is no greyed "last seen" look.
- **Minified texels shimmer:** below one texel a pixel (far zooms) the nearest-texel look flickers as the camera turns (the < 1 px row of the stability table). Mipmaps start at `uMipStart`; 11h's tuning should check them against the sprites.
- **Effect points** (fire, smoke from the 11f picture anchors, picking box) map picture fractions onto a radius-per-height profile from the parts' boxes; for non-round models in 11h this is rough and should move to explicit anchors (`anchors.fire`).
- **M's debug screenshots** in `docs/screenshots/stage-11g/model/` predate the porch and notch.
- **Contact shadow radius** now comes from the widest part in the lowest height bin (the porch posts, about 1.0 step) rather than the stone ring (0.875), so it is slightly larger than in my first version.
