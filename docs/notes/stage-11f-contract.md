# Stage 11f: shared contract

Prompt: `docs/prompts/stage-11f-solid-buildings.md`. Client only; `src/sim/` is never touched. Starting point: main at the 11e deploy (04dfca0) plus the saved prompt.

Four parts run side by side on their own branches; the coordinator merges them.

## S: before/after screenshots
- Owns `scripts/shots11f.cjs` and `docs/screenshots/stage-11f/`.
- Takes the Part 0 views from the current main, including the four stability strips (13 turning frames 0°→60° in 5° steps, then 6 zoom frames closest→farthest at a fixed angle, laid out side by side as one image per building).
- The same script must work again for the after shots.

## P: proxies (Parts 2, 3 geometry, 5)
- Owns `tools/proxy6.mjs`, `art/proxies/*.json`, `public/assets/proxies/*`, `tests/tools/proxy6.test.ts`, `tests/client/proxyMatch.test.ts`, `src/client/proxy/bake6.ts`, `src/client/proxy/projection.ts` and a new `tests/tools/touch11f.test.ts`.
- **One shared pitch per building** (50–60°). Azimuths free within ±20° of 0, ±45 and 180 (the Lodge, Truth Lodge and Campfire may use ±90). Outline match at most 3% per view.
- **No cards.** Every `cards[]` entry becomes fixed geometry in `parts[]`:
  - a star (3 upright quads crossed at 60°) for feather crowns and the totem headdress;
  - a cylinder plus a beam arm for lanterns;
  - a thin quad on the pole for pennants and banners, with the fixed edge marked in the part (`swayEdge`) for cloth sway;
  - the War Lodge crest refitted smaller, as crossed quads in the ridge.
  
  `cards` stays in the format as an empty array, so old readers don't break; `isCard` is 0 for every vertex.
- **Touch test:** every part's lowest point is within 2 proxy px of the shape below it. Nothing is higher than the highest painted pixel in any view, plus 3%.
- **Spirit Circle:** the stones, totem and lantern posts are refitted with heights tied to the shared pitch of 55°. The stones should be about 0.9 times the Lodge's wall-and-roof height and the great totem about 1.6 times, both in proxy units (scale 1 = front-sheet pixels on both sheets). Write `extra.stoneRadius` (proxy units, outermost stone edge from the centre) and `extra.heights {stones, totem}`, plus `extra.lodgeRef {wallRoof, width}` measured from the Lodge proxy.
- **The baked bins keep their 11e layout** (12 f32 per vertex), plus one new per-vertex value: `part` is already there. Part types are listed in the JSON so K can chart them.

## K: bake and renderer (Parts 1, 6 stability/seams/gaps, Follow removal, Campfire)
- Owns:
  - a new `tools/bake11f.mjs`, run by `npm run art` after `proxy6.mjs`;
  - `public/assets/baked6/<id>.*`;
  - `src/client/proxy/material.ts`, `library.ts`, `shapesView.ts`, `v6.ts`, `turntable6.ts`;
  - `src/client/buildings3d.ts` (the Follow setting);
  - `scripts/turn11e.cjs`, and a new `scripts/stable11f.cjs`;
  - `tests/client/shapes6.test.ts` and new `tests/tools/bake11f.test.ts`.
- **UV unwrap:**
  - one chart per box face, lathe band, roof facet and quad;
  - packed into a 2048² atlas with 4 px padding, plus a 1024² copy for Low.
- **Per-texel view choice by the surface:**
  - a view counts only if it faces the point and its depth test passes;
  - score = n·v, × 0.85 for corner views;
  - colour from the exact 11e orthographic UV;
  - blend across a band of about 3% of the building's width, fixed in object space;
  - seams moved onto edges;
  - "keep together" areas (from the glow and cloth maps) take one view whole.
- **Gap fill:** grow outwards, then blur lightly. Never magenta or black.
- **Same view for every map:** bump, glow, cloth and the tribe-key mask are baked from the same choice.
- **Output:** `public/assets/baked6/<id>.json` (atlas size, charts, seam list) plus the textures. The mesh with UVs is `<id>.<lod>.bin`; K defines its layout and documents it in its notes.
- **Shader:**
  - one texture read (colour) plus the packed maps;
  - mipmaps, anisotropy 4 on High and off on Low;
  - none of the camera weights, view-B branch or per-frame view maths;
  - keeps relief faded at outlines, bump, light mix, night glow, tribe recolour, rise, burn, char and collapse.
- **Follow removed;** everything is Fixed. The Campfire gets a baked texture and stops facing the camera.
- **Section 6 exports stay:** `worldAnchor`, `setRise`, `setBurn`, `setBalloonHidden`.
- **Spirit Circle in game:** use `rules6.spiritCircleScale(proxy, cell)` from R. Until R lands, a local stand-in is fine.
- **Stability test** (the heart of the stage), headless:
  - every building, 0–360° every 5°, and three zooms at 0°, 45° and 135°;
  - 200 fixed surface points found by their baked UV;
  - neutral lighting;
  - each point's colour stays within a small tolerance wherever it is seen.
- **Seam and gap tests:** no seam through a keep-together area; no magenta or empty texel.
- **Frame times** against 11e (`perf3d.cjs`).
- K works on the current 11e proxies first and re-bakes once P lands.

## R: rules (Parts 3 placement, 4)
- Owns `src/client/rules6.ts`, `src/client/relief/contactShadow.ts`, `src/client/relief/buildingLife.ts` (shadow strength only), the marked foundation and prayer code in `src/client/entityView.ts`, and `tests/client/rules11e.test.ts` plus a new `tests/client/rules11f.test.ts`.
- **Spirit Circle size:**
  - `spiritCircleScale(proxy, cell)` puts the stones at about 1.7 steps from the centre (use the typical-step conversion from 11e D, about 1.02 cells at n = 64);
  - read `extra.stoneRadius` and fall back to the current value;
  - praying units keep the sim's prayer ring (2.6–3.6 steps) and never stand inside a stone;
  - the worn prayer path is a thin circle of pale trodden earth, not a pad.
- **Foundations:** none under finished buildings in Shapes and Relief; kept in Flat. Sites keep their scaffold ground.
- **Contact shadow:** ×1.2 stronger, tightened to the footprint plus 5%.
- **Tests:**
  - stones within 1.6–1.8 steps;
  - no praying spot inside a stone;
  - height ratios to the Lodge within ±15% of 0.9 and 1.6 (from P's `extra.heights`; skip with a note if P hasn't landed);
  - no foundations in Shapes or Relief.

## Rules for every part
- Mark edits in files you don't own with `// 11f(<letter>):`.
- Commit trailer, exactly:
  ```
  Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
  Claude-Session: https://claude.ai/code/session_01PfomRULRyyCVWKm95fj9gV
  ```
- No model names in repo content. `git add` specific paths only; never `.claude/`. Don't push.
- Dev-server ports: S 5190, P 5191, K 5192 and 5193, R 5194. Base path `/spiritlands/`. Stop your own servers when done.
- Foreground sleep is blocked: use until-loops with `sleep 30`.
- Screenshots: Playwright with `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`, 1280×800, deviceScaleFactor 2, screenshot timeout 240000. Save as JPEG, quality 90. Never unpause the game in screenshot scenes.
- `npm test` stays under 90 s. Determinism, replay and rivalry are unchanged.
