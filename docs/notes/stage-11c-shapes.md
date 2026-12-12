# Stage 11c, part B: Shapes

The Shapes look draws each finished building as a small 3D shape (a "proxy") with its painted picture projected onto it, lit by the game's sun, moon and spell lights and casting a real sun shadow. Flat and Relief stay as they were; Shapes is the default.

## Where things are

- `src/client/proxy/projection.ts`: the painted camera (raw picture pixels to proxy space and back, front and back pictures).
- `src/client/proxy/proxyFile.ts`: the proxy file format (box, roof, cylinder, quad, disc, prism parts), the faces, which picture each face takes, the relief grid and the geometry arrays.
- `art/proxies/<id>.json`: the nine buildings and the Spirit Circle. Copied as-is to `public/assets/proxies/` (a test checks the copies match).
- `src/client/proxy/library.ts`: loads the proxies with the atlas's pictures and maps (back, relief, glow, holed front, cloth). Missing maps are made in the browser (relief from the picture's brightness) or left out.
- `src/client/proxy/material.ts`: the shader (picture choice, tribe colour, burning and charred ported from the flat look, bump, glow, cloth sway, light mix, sun shadow).
- `src/client/proxy/shapesView.ts`: one InstancedMesh per type, placement, Follow and Fixed, the shadow pass.
- `src/client/sunShadow.ts`: the sun shadow map, sampled by the shapes and the terrain (`sunShadowMap` in `shaders.ts`).
- `src/client/buildings3d.ts`: the look and turning settings, the upgrades and the drawer registry (contract section 5).
- `src/client/proxyDebug.ts`: `?debug=proxies` (match page) and `?debug=proxies&view=turn` (turntable).

## Fitting the proxies

Each proxy is a few parts in raw picture pixels, with the origin at the painted footprint centre. The fit was done offline: silhouette masks of the front and back pictures, then coordinate descent on the part sizes and positions to cover the picture's pixels while spilling as little as possible past them. The proxy file's `raw.front` and `raw.back` blocks hold the anchors, angle and scale the fit used; the atlas only gives the crop. They go together, so the proxy file wins (`block()` in library.ts).

- Angle: 55 degrees for the lodges, 50 for the Spirit Circle. The art pipeline measured slightly different angles (Spirit Circle 61, Tower 41, backs 44 to 56); the fits at these angles matched better, so they keep their own.
- Placement: the origin goes on the lowest ground under the footprint, standing along the ground normal, sized like the flat sprite (`perPx / rawPerFramePx`), and moved forward by `originShiftRaw` so that, seen along the painted view, the shape's bottom edge is where the flat picture's is (the game footprint lines up with the flat sprite).
- Picture choice per face (`pickProjection`): faces the front camera sees take the front picture through the painted camera (so from the painted view every pixel is the picture's own); faces the back camera sees take the back picture; faces both see (flat tops, shallow roofs) carry both and the shader picks by the camera's side; side faces neither sees take the nearer picture turned 90 degrees about the part's middle.
- The Dock's back painting does not agree with its front (hull length and angle differ), so its back quads pin their own corners on the back picture (`backRaw`). It reads well from behind, but it cannot match through the back camera (see below).

### Match scores

Share of the picture's pixels that differ, seen from the painted camera. "WebGL" is the `?debug=proxies` page (colour difference over 40 counts as a miss), "CPU" is `tests/client/proxyMatch.test.ts` (outline only: picture pixels the shape leaves uncovered). The limit is 2%.

| Building | front WebGL | back WebGL | front CPU | back CPU |
| --- | --- | --- | --- | --- |
| Lodge | 0.07% | 0.70% | 0.07% | 0.70% |
| War Lodge (spear) | 1.06% | 1.35% | 1.05% | 1.25% |
| Ember Lodge | 0.16% | 0.24% | 0.08% | 0.11% |
| Truth Lodge | 0.33% | 0.45% | 0.30% | 0.44% |
| Shade Lodge | 1.05% | 1.31% | 0.94% | 1.31% |
| Tower | 0.06% | 0.06% | 0.06% | 0.06% |
| Campfire | 1.75% | (no back) | 1.66% | (no back) |
| Dock | 0.65% | 89.6% (pinned) | 0.60% | left out |
| Balloon Lodge | 1.38% | 1.53% | 1.19% | 1.37% |
| Spirit Circle | 0.49% | (no back) | 0.45% | (no back) |

The CPU test runs in `npm test` (under a second). The WebGL page cannot run headless in vitest; open it to see the picture, render, difference and wireframe side by side.

## Follow and Fixed

- **Fixed** (default): a building keeps its own facing. Walk round it and you see its back picture from behind and turned pictures on the sides. All eight buildings with back pictures do this.
- **Follow**: the shape keeps its facing until the camera is more than 35 degrees off the painted view (`FOLLOW_MAX_DEG`), then turns with the camera. The picture is never seen far from how it was painted, so it always looks like the art, but buildings visibly swivel as you orbit.
- The Spirit Circle and Campfire have no back pictures and are round: in both modes they face the camera square on, and are leaned (a shear of the up axis, at most 25 degrees, so the ground stays on the ground) so that from the game camera's steeper pitch their stones stand as tall on screen as they were painted. Turned pictures on their thin stones and logs looked like smeared slabs, and the steeper game camera stretched the stones; turning a ring with the view is hardly seen.
- Without the `back` upgrade, Fixed buildings show the front picture turned 180 degrees from behind.

Follow looks better from the sides; Fixed looks better from behind and is the more solid feel (buildings stay put). Sides are the weak spot of Fixed: no picture was painted from there, so they borrow the nearest one turned 90 degrees (see the 90-degree turntable).

## Lighting and shadows

- `colour = nightGrade(picture) × mix(light on the ground's normal, light on the face's normal, BUILDING_LIGHT_MIX = 0.5)` plus the spell point lights, haze and the stage 9b highlight, grey (remembered) and burning/charred looks. The night look and moonlight come from the same shader code as the terrain.
- Sun shadow: one 2048² depth map (`SunShadow`), an orthographic box round the point the camera looks at, half size `clamp(dist × 0.85, 5, 48)`, snapped to texels so shadows do not crawl. Rendered only when Shapes is on and something was drawn. Sampled with 8-tap PCF by the shapes and the terrain, fading out at the box's edge. The flat look's soft decal under buildings is skipped for shapes (they cast real shadows).
- Depth write is on; picking uses the shape's bounding box through the old sprite hooks (`drawer.draw` returns where picture points land on the shape, so the selection ring and fire sit right).

## Upgrades (debug panel toggles; constants in buildings3d.ts)

1. **back**: the back pictures (else the front turned 180 degrees).
2. **relief**: the faces are a grid moved along the view by the relief map, 30 raw pixels at most, fading to 0 at face edges so neighbours never crack. Seen from the painted view nothing moves (moves are along the view ray), so the match is unchanged.
3. **bump**: the relief map's slope tilts the lighting normal.
4. **living**: the cloth is cut out of the front (`holed`) and drawn back on as pieces that hang from their top edge and sway (`CLOTH_SWAY_PX = 2.5` frame pixels at the hem, with gusts); the glow mask lights doorways and charms from dusk, with a flicker.
5. **contact**: belongs to Relief (part C); Shapes ignores it.

## Costs

Triangles per building (no relief / with relief): Lodge 40 / 12k, War Lodge 124 / 23k, Ember 174 / 22k, Truth 168 / 26k, Shade 88 / 14k, Tower 46 / 15k, Campfire 114 / 17k, Dock 34 / 10k, Balloon 220 / 27k, Spirit Circle 360 / 39k. One draw call per type (instanced) plus the same again for the shadow pass, and one 2048² depth pass. A village of 20 buildings with relief is about 400k triangles; switch the relief upgrade off on weak machines (the Low quality preset could do this later).

## Hard buildings

- **Spirit Circle**: drawn flat in the game even in Shapes (`SHAPES_FLAT_IN_GAME` in shapesView.ts). Its proxy matches the picture from the painted camera (0.49%) and is fine on the turntable, but in the game the camera looks down more steeply than the painting, and eight thin stones turned that much came out as a jumble of slabs with a heavy ring of shadow. The flat picture reads far better. Remove it from the list to try again.

- **Dock**: its back picture is painted from a different angle and hull length than the front, so no rigid shape fits both. Its back quads are pinned to the back picture instead; it reads right from behind, but the side views at 90 degrees are poor.
- **Truth Lodge** and **Balloon Lodge**: round huts; from the sides the turned pictures squash the roof patterns.
- **Shade Lodge**: the tent's tall peak and curtain need a prism and quads; from the side it is a thin sheet.
- **War Lodge**: open yard with wings; the back fit needed a deeper, wider porch than the front alone suggests.

## Screenshots (`docs/screenshots/stage-11c/shapes/`)

- `turntable-000.png` to `turntable-180.png`: every building at 0, 45, 90, 135 and 180 degrees, noon.
- `lodge-<noon|dusk|night>-<all-on|relief-off|bump-off|living-off>.png` at 30 degrees, and `-back-on` / `-back-off` from behind (160 degrees).
- `village-flat.png`, `village-shapes-fixed.png`, `village-shapes-follow.png`, and both Shapes modes with the camera turned 126 degrees round (`village-shapes-fixed-turned.png`, `village-shapes-follow-turned.png`). Fixed shows the Lodge's own back picture; Follow keeps it near its front. The Spirit Circle is flat in all of them (see Hard buildings).

## Tests

`tests/client/shapes.test.ts` (projection, proxy files and their public copies, face pictures, relief UVs and cracks, picking points, look settings, URL and hotkey, drawer registry) and `tests/client/proxyMatch.test.ts` (the headless match) take about a second together. The whole `npm test` took 95 s here on a loaded 4-core machine (load average 5).

## Settings

Settings, Game page: **Buildings** (Flat / Relief / Shapes) and **Building turning** (Fixed / Follow), both remembered. `?buildings3d=flat|relief|shapes` sets the look for one visit. Shift+B cycles the look (in the help and the key list); the debug HUD shows the look, turning and upgrades, and the debug panel has the five upgrade toggles. Other parts draw buildings through `registerBuildingDrawer(look, drawer)`; `drawsBuilding()` returns the drawer for the current look.
