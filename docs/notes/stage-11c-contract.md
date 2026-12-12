# Stage 11c: shared contract between the three parts

Three parts are built side by side:
- **A (art pipeline):** `tools/`, `art/` and `public/assets/`.
- **B (Shapes):** proxies and the Shapes mode.
- **C (Relief and polish):** Relief mode, contact shadows, smoke and light pools, and the performance scene.

All of it is client-only, with nothing in `src/sim/`. Each part codes against the formats below. Until A's files exist, B and C use a fallback (a flat 0 depth, no glow) so they never block. Each part notes in its notes file anything it added beyond this.

## 1. Atlas: building entries (A writes, B and C read)

`public/assets/atlas.json` already has `views.<id>` with `w`, `h`, `anchor`, `base`, `rawPerPx` and `views.front.file`. A adds the following to each v5 building entry (`views.<id>`). Every v5 building and the Spirit Circle and Campfire pictures are covered.

```jsonc
"raw": {                       // the raw picture this processed frame was cut from
  "file": "v5/lodge.png",      // under art/raw/
  "w": 1254, "h": 1254,        // raw canvas size
  "crop": [x0, y0, x1, y1],    // the raw-pixel rectangle that maps exactly onto the processed frame (0..w, 0..h)
  "anchorX": 627, "anchorRow": 806, // the 4c base-line anchor in raw pixels (centre of the footprint on the ground)
  "angleDeg": 55               // the painted camera's look-down angle (manifest `viewAngleDeg`, default 55; the Spirit Circle about 50)
},
"back": {                      // only if art/raw/v5/<id>_back.png exists
  "file": "sprites/lodge_back3d.png", // processed like the front: cleaned, pixel grid, tribe key; same rawPerPx as the front
  "w": .., "h": ..,
  "raw": { "file": "v5/lodge_back.png", "w": .., "h": .., "crop": [..], "anchorX": .., "anchorRow": .., "angleDeg": 55, "scale": 1.0 }
                               // scale: applied if its measured width differed from the front's by more than 2% (noted in the build log)
},
"maps": {                      // all the same size as the processed frame they belong to, so they share its UVs
  "depth": "depth/lodge.png",             // grey 8-bit, white near, black far (Part 4); a hand-made art/raw/depth/<id>.png wins
  "relief": "depth/lodge_relief.png",     // grey 8-bit, 128 = 0, signed band-pass of brightness (2.5 px minus 16 px blur, raw px), already normalised to -1..1 → 0..255
  "backRelief": "depth/lodge_back_relief.png",
  "glow": "depth/lodge_glow.png",         // RGB emissive mask (black = none): doorways warm orange, spirit diamonds and charms turquoise
  "backGlow": "depth/lodge_back_glow.png",
  "holed": "sprites/lodge_holed.png"      // the front with its cloth cut out and the hole filled with the dark doorway colour (only if the building has cloth)
},
"cloth": [                     // cut-out cloth pieces (from the manifest `living.cloth` rects)
  { "file": "sprites/lodge_cloth0.png", "w": .., "h": .., "rect": [x0, y0, x1, y1] /* raw px */, "frameRect": [x0, y0, x1, y1] /* px in the processed frame */ }
]
```

Trees, stumps and woodpiles (`sprites.<id>`) get `"maps": { "depth": "depth/<id>.png" }` the same way, sized to their processed frame.

Raw pixel `(rx, ry)` (ry counted down from the top) maps to processed-frame UV:
`u = (rx - crop.x0) / (crop.x1 - crop.x0)` and `v = 1 - (ry - crop.y0) / (crop.y1 - crop.y0)`.
`v` follows the existing atlas convention: check `spriteAtlas.ts` and flip if it is top-down.

## 2. Manifest additions (A writes, B and C read)

On each v5 building item in `art/manifest.json`:
- `"viewAngleDeg": 55`, the measured angle.
- `"living"`:

```jsonc
"living": {
  "cloth": [{ "rect": [543, 910, 724, 1044], "colour": "blue+pale" }],  // raw px of the front; reuse the existing `wind` boxes where they are banners
  "smoke": [{ "x": 0, "y": 722, "z": 0, "rate": 1 }],                    // proxy-local raw px (x right, y up, z toward the painted viewer)
  "glowLights": [{ "x": 0, "y": 120, "z": 400, "colour": "warm" }]       // doorway light pools, proxy-local raw px
}
```

## 3. Proxy files (B writes)

`art/proxies/<id>.json` gives the parts in proxy-local raw pixels: x right, y up, z towards the painted viewer, origin at the footprint centre on the ground (`anchorX`, `anchorRow`). B also copies them to `public/assets/proxies/`.

## 4. Projection (B owns `src/client/proxy/projection.ts`; C may import it)

```
screenUp = y·cos(θ) − z·sin(θ)
rawX = x + anchorX
rawRow = anchorRow − screenUp
```
Then convert to UV with section 1. A back face is rotated 180° about y (x → −x, z → −z) and projected with the back picture's raw block.

## 5. Settings and modes (B owns; C reads)

`src/client/buildings3d.ts` exports:
- `type Look3D = 'flat' | 'relief' | 'shapes'` and `type Turning = 'follow' | 'fixed'`.
- `getLook()`, `setLook()`, `getTurning()`, `setTurning()`, and `onLookChange(cb)`.
- The upgrade toggles `UPGRADES = { back, relief, bump, living, contact }`, all booleans and live.

Settings are stored in the existing settings store (`settings.ts`). `?buildings3d=` sets the starting look.

C must not edit the files B owns. If C needs a hook, it adds a small, marked call in `game.ts` or `entityView.ts` and says so in its notes.

## 6. Who draws what

| | Flat | Relief | Shapes |
|---|---|---|---|
| Finished buildings | existing sprites | C's relief mesh | B's proxies |
| Burning and charred | existing sprites | C's relief mesh | B's proxies (same proxy) |
| Sites and frames | existing | existing | existing |
| Trees, stumps, woodpiles | existing | C's relief (flat beyond `TREE_RELIEF_FAR`) | C's relief, the same as Relief mode |
| Contact shadows | off | C | C |
| Smoke and doorway light pools | off | C | C |
| Swaying cloth, bump, glow mask on the building | n/a | n/a | B |

Hook for skipping the flat sprite: `entityView` asks `buildings3d.drawsBuilding(lodge)`. If it returns true, it doesn't draw the building's sprite, but keeps the foundation, health bar, selection ring and silhouettes. B adds that hook; C registers its own claim through the same registry (`registerBuildingDrawer`).
