# Stage 11e: shared contract between the parts

Prompt: `docs/prompts/stage-11e-four-view-buildings.md`. All client-only: nothing in `src/sim/` changes. Four helper parts, each in its own worktree branch:

| Part | Owns | Delivers |
| --- | --- | --- |
| **A, art** | `tools/art3d.mjs` (a new "Stage 11e" section), `tools/process-art.mjs`, `art/manifest.json`, `public/assets/buildings6/`, `public/assets/sprites/` (new flat front pictures) | Part 1: reading the sheets, clean/pixel grid/tribe key per view, depth (relief + bump), glow, cloth, the Campfire depth, the flat look from the front view |
| **B, shapes** | `tools/proxy6.mjs` (new; `npm run art` calls it after A's step), `art/proxies/<id>.json` (rewritten as v6), `public/assets/proxies/`, `src/client/proxy/projection.ts`, `src/client/proxy/proxyFile.ts`, `src/client/proxyDebug.ts`, `tests/client/proxyMatch.test.ts`, new `tests/tools/proxy6.test.ts` | Part 2 and the offline half of Part 3: new parts, the four-view fit with angles and scale, cards, subdivision and baked view weights, `?debug=proxies` for four views, match and weight tests |
| **C, renderer** | `src/client/proxy/material.ts`, `library.ts`, `shapesView.ts`, `buildings3d.ts`, `sunShadow.ts`, `src/client/relief/buildingLife.ts`, `contactShadow.ts` | The online half of Part 3, Part 4, Part 7, and the turning check of Part 8 |
| **D, building rules** (after C) | `entityView.ts` hooks, `game.ts`, foundations, sites, burning | Parts 5 and 6 |

Where a part needs a change in a file another part owns, it makes the smallest marked change (`// 11e(<part>):`) and lists it in its notes. Notes go in `docs/notes/stage-11e-<art|shapes|renderer|rules>.md`.

Until A's files exist, B and C may cut the sheets into plain quarters themselves (a throwaway fallback), so nobody blocks. The coordinator relays when A's split lands; then `git merge --no-edit <A's branch>`.

## 1. Words and frames

- **Views**, in this order everywhere, index 0 to 3: `front` (sheet top left, azimuth about 0°), `right` (top right, about +45°), `back` (bottom left, 180°), `left` (bottom right, about −45°).
- **Proxy space**, as in 11c: units are **front-view sheet pixels**; x right, y up, z towards the front camera; origin at the footprint centre on the ground.
- **View camera k:** azimuth φk (degrees, positive = the camera moved round towards +x), pitch θk (degrees looking down), scale sk (sheet px per proxy unit), anchor (axk, arowk) in sheet px: the proxy origin's position in that view.

```
x' =  x·cos φ − z·sin φ
z' =  x·sin φ + z·cos φ
screenUp = y·cos θ − z'·sin θ
sheetX   = axk  + sk·x'
sheetRow = arowk − sk·screenUp
```

A view sees a face when its normal, rotated the same way, has z'·cos θ + y·sin θ > 0 and the proxy does not hide it from that camera. With φ = 0 and s = 1 this is exactly the 11c projection.

## 2. A's output: `public/assets/buildings6/<id>.json` plus textures

For each of: lodge, truth_lodge, ember_lodge, spear_lodge, shade_lodge, tower, dock, balloon_lodge, spirit_circle, campfire.

```jsonc
{
  "id": "lodge",
  "sheet": { "file": "v6/lodge_4v.png", "w": 1312, "h": 1199 },
  "atlas": { "w": 2048, "h": 2048 },   // every texture below has this size and layout; power of two
  "views": [                            // 0 front, 1 right, 2 back, 3 left
    {
      "name": "front",
      "crop": [x0, y0, x1, y1],         // sheet px: this view's bounding box (outline-found, not quarters)
      "atlasRect": [x0, y0, x1, y1],    // where that crop sits in the atlas, at 1:1 (atlas px, y down)
      "groundRow": 812,                 // sheet px: A's guess of the lowest ground contact row
      "anchorGuess": [x, row]           // sheet px: A's guess of the footprint centre (B's fit wins)
    }
  ],
  "textures": {
    "colour": "buildings6/lodge.png",       // cleaned, pixel grid, sRGB, straight alpha; tribe-key pixels as in v5 (pure red channel key)
    "relief": "buildings6/lodge_relief.png",// grey, 128 = 0: band-pass of the depth map (signed, normalised to -1..1)
    "bump": "buildings6/lodge_bump.png",    // grey: lightly blurred depth + a little brightness (the concept's bump)
    "glow": "buildings6/lodge_glow.png",    // RGB emissive mask: warm windows, lanterns, braziers; cyan spirit flames
    "cloth": "buildings6/lodge_cloth.png"   // grey mask: 255 at a hem, 0 at the top edge, 0 off cloth (sway weight)
  },
  "cloth": [ { "view": 0, "rect": [..] /* atlas px */, "top": 640 /* atlas row of the hanging edge */ } ],
  "lights": [ { "view": 0, "x": .., "row": .., "colour": "warm" | "cyan", "kind": "window" | "lantern" | "brazier" | "fire" | "door" } ],
  "flat": "sprites/lodge_v6.png"         // the processed front view used by the Flat look, menus, ghost, sites, burning
}
```

- The pixel layout of every texture is the colour atlas's, so one UV reads all of them.
- `sheet → atlas` for view k: `ax = atlasRect.x0 + (sheetX − crop.x0)`, `ay = atlasRect.y0 + (sheetRow − crop.y0)`; UV = `(ax / atlas.w, 1 − ay / atlas.h)` (flip if the loader uses top-down UVs, as 11c's library does).
- The Campfire's depth is computed with the 11c method, then made into relief and bump in the same way.
- The flat look (`views.<id>` in `atlas.json`, the build menu, portraits, ghost, sites, burning) switches to the front view of v6. The v5 files stay in the repo, unused.

## 3. B's proxy file: `art/proxies/<id>.json` (version 6)

```jsonc
{
  "id": "lodge", "version": 6,
  "views": [ { "name": "front", "azimuthDeg": 1.5, "pitchDeg": 54.0, "scale": 1.0, "anchor": [x, row], "groundRow": 812, "crop": [..] } /* ×4 */ ],
  "parts": [ /* 4–16 parts: box, roof, cylinder, quad, disc, prism (11c), plus: */
    { "name": "walls", "lathe": [[r, y], ...], "segments": 24 },
    { "name": "rail", "ring": { "outer": [[r, y], ...], "inner": [[r, y], ...] }, "segments": 24 },
    { "name": "leg", "beam": { "a": [x, y, z], "b": [x, y, z], "w": 14, "d": 14 } }
  ],
  "cards": [ { "name": "crown", "pos": [x, y, z], "w": 260, "h": 180, "views": [ { "rect": [..] /* atlas px */ }, ... ×4 ] } ],
  "anchors": {                     // proxy-space points the client places things at; all optional per building
    "stand": [x, y, z],            // Tower: the platform floor centre (a unit stands here)
    "slipEnd": [x, y, z],          // Dock: the slipway's open end (faces the water)
    "door": [x, y, z],             // lodges: the door, faces the sim's door node
    "balloon": { "rect": [[..], ..] /* atlas px per view */ }, // Balloon Lodge: the painted balloon and basket mask
    "smoke": [[x, y, z]], "fires": [[x, y, z]], "pools": [[x, y, z, "warm"|"cyan"]]
  },
  "footprint": { "shape": "round" | "rect" | "u" | "long", "r"?: .., "w"?: .., "d"?: .. },
  "flipFacing": false              // Dock: true if the art must turn 180° from the sim facing
}
```

A copy goes to `public/assets/proxies/<id>.json` (a test checks they match).

## 4. B's baked mesh: `public/assets/proxies/<id>.v6.<lod>.bin`, with `lod` = `high` or `low`

Written by `tools/proxy6.mjs` for every proxy, after subdivision (high: about 16 to 32 cells a side on big faces; low: about half). The binary layout is little-endian:

```
u32 vertexCount, u32 indexCount
f32 × 12 per vertex: px py pz  nx ny nz  viewA viewB weightB  edge  part  isCard
u32 × indexCount
```

- `weightB` is in 0..1 (view A gets 1 − weightB). When one view is clearly best, `viewA == viewB` and `weightB = 0`.
- `edge` is 0 at a face's outline, rising to 1 a few pixels in; the client multiplies the relief push by it.
- `part` is the part index. `isCard` is 0 for proxy faces. Cards are not in the bin: they come from `cards` in the JSON.
- Every vertex must be seen by at least one view. A face no view sees well takes the nearer of the back and the corner views.

## 5. Client (C)

- Per-building `THREE.Texture`s with mipmaps, anisotropy (the renderer's maximum, capped at 8), sRGB colour, and alpha-to-coverage or a soft alpha test.
- The shader projects each vertex with section 1 for view A and view B, samples the atlas at both and mixes by `weightB`.
  - The relief moves vertices along the normal by the mixed relief × `edge` × `BUILDING_RELIEF_V6`.
  - Bump comes from `bump`.
  - Glow, cloth sway, tribe recolour, the 11c light (`BUILDING_LIGHT_MIX`), the night look, moon rim, spell flashes and burning/charred all carry over.
- One InstancedMesh per type and LOD. Low quality uses `low`.
- Cards: an upright quad at `pos`, turned about its up axis to face the camera, showing the view nearest the camera's direction. It cross-fades over 15° between views and casts its outline into the sun shadow.
- Fixed is the default turning. Follow's limit is 60°. Shapes is the default look.
- Spirit Circle: removed from `SHAPES_FLAT_IN_GAME`.

## 6. Exports for D (C writes, D reads)

From `src/client/proxy/shapesView.ts` (or a small new `src/client/proxy/anchors.ts`):
- `worldAnchor(lodge, name): THREE.Vector3 | null`: a proxy anchor in world space with the current placement.
- `setRise(lodgeId, t01)`: clip from the ground up while a finished building rises.
- `setBurn(lodgeId, level01, charred)`.
- `setBalloonHidden(lodgeId, hidden)`.

D wires these to the sim's state through `entityView`.
