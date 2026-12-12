# Stage 11g: shared contract

Prompt: `docs/prompts/stage-11g-modelled-lodge-trial.md`. Client only; `src/sim/` is never touched. Starting point: main at edf867f (11f live, plus Elliott's v7 batch 1 art) plus this contract.

## Parts
- **S, before and after screenshots:**
  - Owns `scripts/shots11g.cjs` and `docs/screenshots/stage-11g/`.
  - Takes the Part 0 views of the 11f Lodge now; the same script later takes both styles via `?lodge=modelled`.
  - Port 5200.
- **T, texture pipeline (Part 1):**
  - Owns `tools/art7.mjs`, which `tools/art3d.mjs` or the `npm run art` chain calls.
  - Owns `public/assets/buildings7/`, `src/client/model/texturesDebug.ts` (`?debug=textures`) and `tests/tools/art11g.test.ts`.
  - Port 5201.
- **M, kit, Lodge and pixel look (Parts 2–4, the model tests in Part 6):**
  - Owns `src/client/model/` (except T's debug page), `?debug=model` and `tests/client/model11g.test.ts`.
  - Port 5202.
  - Starts on the geometry at once and uses T's textures once T lands.
- **G, the game (Part 5, the setting tests in Part 6, the stability run):**
  - Starts after M lands.
  - Owns the Lodge style setting and the placement, assembly, burn, char, collapse and instancing hooks.
  - Ports 5203/5204.

## T's output (M and G read this)
`public/assets/buildings7/`:
- `tiles/<id>.png`: tileable and palette-matched, 128² (rope 64², band_blue 128×64).
- `tiles/<id>_preview.png`: 2×2.
- `decals/<id>.png`: RGBA, trimmed, palette-matched.
- `glow/<id>.png`: window, lantern.
- `mask/<id>.png`: band_blue, banner_door; 255 = take the tribe colour.
- `textures.json`:
  ```json
  { "palette": ["#rrggbb", ...48],
    "tiles":  { "<id>": { "file": "tiles/<id>.png", "size": [w, h], "mask": "mask/<id>.png"? } },
    "decals": { "<id>": { "file": "decals/<id>.png", "size": [w, h], "glow": "glow/<id>.png"?, "mask": "mask/<id>.png"? } } }
  ```
  Sizes are in texels. The tribe mask uses the v5 royal-blue key (`tools/process-art.mjs`). Bake the masked pixels to grey key colour, so the shader can tint them as the sprites do; say which in the notes.

## M's model API (G reads this)
`src/client/model/lodge.ts`:
```ts
buildLodge(seed: number): LodgeModel
interface LodgeModel {
  solid: THREE.BufferGeometry;    // logs, stones, posts, thatch, bands, decals
  feathers: THREE.BufferGeometry; // swaying feather strips
  cloth: THREE.BufferGeometry;    // banner (swaying from its top edge)
  parts: { name: string; order: number; kind: string; min: [x,y,z]; max: [x,y,z] }[];
  anchors: { door: [x,y,z]; doorTop: number; lantern: [x,y,z]; smoke?: [x,y,z] };
  size: { eaves: number; height: number; footprint: [number, number] };
}
```
- **Units:** grid steps. x is right, y is up and +z is the front (door); the origin is the footprint centre on the ground.
- **Per-vertex attributes:** `aPart` (part index) and `aOrder` (assembly order, 0..1), so G's shader can show parts below the build progress and burn or sink them by order.
- **Textures:** M packs all tiles and decals into one atlas texture (a texture array is fine if WebGL2 is guaranteed), so each mesh has one material. M documents the UV and atlas scheme, and how tiles repeat inside an atlas, in its notes.
- **Look:** `pixelLook.ts` exports the constants (`TEXELS_PER_STEP`, `LIGHT_STEPS`, the outline and half-res switches) and the material factory.

## Rules for every part
- Mark edits in files you don't own with `// 11g(<letter>):`.
- Commit trailer, exactly:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01PfomRULRyyCVWKm95fj9gV
  ```
- No model names in repo content. `git add` specific paths only; never `.claude/`. Don't push.
- Stop your own dev servers when done. Foreground sleep is blocked: use until-loops with `sleep 30`.
- Screenshots: Playwright with `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`, 1280×800, deviceScaleFactor 2, screenshot timeout 240000. JPEG, quality 90. Never unpause in screenshot scenes.
- `npm test` stays under 90 s. Determinism, replay and rivalry are unchanged.
