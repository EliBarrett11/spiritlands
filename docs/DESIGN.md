# Spiritlands: design summary

## Pitch

Spiritlands is an original multiplayer god game for the browser. Two to four tribes share a small 3D planet. Each player guides a masked **Spiritcaller** whose followers, the **Kin**, build, breed and fight. Modern pixel-art sprites stand on a smooth, lit 3D planet.

## Pillars

1. **The land is the weapon.** Raising, sinking and reshaping the planet is the main way to attack, defend and expand.
2. **The Spiritcaller is your avatar.** Your power acts through one character in the world. Lose them and you are exposed.
3. **Population is power.** More Kin means more spirit, more builders and more fighters.
4. **Short, readable matches.** A match is over in minutes, and the state of the world can be read at a glance.
5. **Spectacle.** Spells, collapsing coastlines and burning lodges should look and feel great.

## Determinism rules (lockstep multiplayer)

Every client runs the same simulation from the same commands, so the simulation must be perfectly deterministic.

- **Fixed tick.** The simulation advances at 10 ticks per second (`TICK_RATE` in `src/sim/state.ts`). The renderer runs at display rate and interpolates between ticks.
- **No floating point in sim state.** All sim values are integers. Fractional maths uses 16.16 fixed point (`src/sim/fixed.ts`): add, multiply, divide, square root and table-based sine and cosine. The sine table is baked into the source as integers (`tools/gen-sin-table.mjs`), because `Math.sin` can differ between engines.
- **One seeded RNG.** The match state owns a single mulberry32 generator, created from the match seed (`src/sim/rng.ts`). Nothing else in the sim makes random numbers. Terrain noise is a pure integer hash seeded from that RNG.
- **Commands.** Player input becomes command objects stamped with the tick they apply on. `step(state, commandsForThisTick)` applies them in a fixed order (by player, then by arrival).
- **Input goes through commands, even in single player.** The client stamps each command `INPUT_DELAY` (2) ticks ahead, and the sim applies it on that tick. The client never edits sim state directly. Sculpting (`RaiseLand`, `LowerLand`, `FlattenLand`) is the first real command.
- **Checksum.** After every tick the sim computes a 32-bit FNV-1a checksum over all sim state. Clients will compare these to detect desyncs.
- **Purity.** `src/sim/` never imports Three.js or client code, and never uses the DOM, `Math.random`, `Date`, `performance`, timers or float typed arrays. A test (`tests/sim/forbidden.test.ts`) scans the folder and fails if any of these appear.
- **Tests.** 1,000 ticks from one seed must give identical checksums every tick. A different seed must give different checksums.

## The planet

A cube-sphere: 6 faces of `PLANET_N` × `PLANET_N` (64) integer height points. Sea level is 0. Points on shared face edges map to the same integer cube point, so they always get the same height. Terrain is domain-warped fractal value noise, plus ridged noise for mountains. The sea level is set so that 40% of points are land.

## Entities, Kin and pathfinding

- **Entities** (`src/sim/entities.ts`) have integer ids, never reused, and are always processed in id order. A position is a face plus 16.16 grid coordinates on that face. Heights are never stored: they come from the terrain, so units ride the land as it is sculpted.
- **The walking graph** (`src/sim/graph.ts`) has one node per unique grid point, with up to 8 neighbours. Each neighbour pair records a face they share, so movement between two nodes always happens in one face's coordinates. This is how units cross face edges and corners.
- **Pathfinding** (`src/sim/pathfind.ts`) is A* with integer costs and ties broken on (f, h, node id). All units share a budget of expanded nodes per tick through a queue, so a crowd asking at once waits a few ticks instead of making one tick slow. Unreachable targets lead to the closest reachable point.
- **Kin** (`src/sim/kin.ts`) are small state machines: idle, moving, chopping, carrying and wading. A tribe owns a Spirit Circle, a wood pile and a wood count. Player orders are the `MoveUnits` and `GatherTree` commands. Selection is client-only.
- **Rendering** draws all sprites in one instanced draw call from an atlas packed at load. Interpolation, animation and facing are visual only (see Art and rendering below).
- **Lodges** (`src/sim/lodges.ts`) reserve a 3 × 3 block of grid points around their centre (a 2 × 2 cell area between the points, kept at least 3 points apart from other buildings). The client draws them on a 3 × 3 cell pad. A `PlaceBuilding` command starts a site. Builders level the footprint, haul 5 logs and build it. There is one lodge size: a finished lodge houses 5 Kin (`LODGE_CAPACITY`) and, with 2 or more Kin inside, breeds a new Kin every 40 s (`BREED_TICKS` = 400). Housing (lodges plus the circle's 10) and a cap of 200 limit the population. Sculpting the ground under a lodge wrecks it, and the Spirit Circle's footprint can't be sculpted.

## The Spiritcaller, mana and spells

All numbers are in `src/sim/spirit.ts`.

- **The Spiritcaller** is a Kin-type unit with `role` = caller: 300 HP (Kin and Wanderers have 100). On death she lies dead for 1.6 s, then respawns at the Spirit Circle 30 s later at full health.
- **Mana** is an integer in hundredths, capped at 1000 (100,000 hundredths). Income per second is 0.5, plus 0.1 per Kin, plus 0.3 per praying Kin, added each tick through a remainder so nothing is lost to rounding. Mana starts at 0.
- **Prayer:** the `Pray` command sends Kin to free spots around the Spirit Circle, where they kneel until given another order.
- **Casting:** `CastSpell` makes her walk into range, then cast for 16 ticks (1.6 s). The spell is released on tick 6, and mana is paid then. The client's cast pose raises her staff to match that tick. With too little mana it fizzles and costs nothing. Charges are how many casts the mana covers, up to each spell's limit.

| Spell | Cost | Range (cells) | Charges | Effect |
| --- | --- | --- | --- | --- |
| Spirit Bolt | 50 | 12 | 4 | The orb flies for 5 ticks. Up to 60 damage within 2 cells, less toward the edge; units are thrown 2–3 cells away over 6 ticks. |
| Land Bridge | 120 | 15 | 2 | A 2-wide strip from the shore toward the target rolls out over 2 s and rises to 2 steps above sea level (about 3 s in all). It never lowers land. |

- **Wanderers** have no tribe. 24 are placed in groups of 3–6, at least 25 cells from any tribe. They wander at half speed. If a Spiritcaller stays within 4 cells of one for 3 s, it joins her tribe and walks home.

## Art and rendering

The client only; none of this touches the sim or its determinism.

- **Art style (stage 5c):** detailed painted art, scaled down smoothly (lanczos with a light sharpen) and drawn with nearest-neighbour magnification so it stays crisp up close. People are about 128 px tall, trees about 256 px, buildings about 320 px wide, terrain textures 1024 px and seamless. `npm run art` (`tools/process-art.mjs`) builds `public/assets/` from `art/raw/` using `art/manifest.json`. Pure tribe red in the art is marked for recolouring per tribe.
- **One image per person, animated in code** (`src/client/poses.ts`). Each person has one standing picture. Pure functions turn the unit's state into a pose (squash, stretch, shear, tilt, lift, flash, fade), applied in the sprite shader: idle breathing, a walk bob tied to distance walked (so feet never slide), carrying, chopping with a strike beat, kneeling to pray, a cast that peaks on the sim's release tick, a hit flash and knockback, falling over in death, and a glow while converting. Every unit has its own random phase. `?debug=sprites` plays every state for every person.
- **Lodges are one picture** with the build and burn drawn in code: the hut is revealed bottom-up behind scaffolding poles with dust, and burning darkens it to charcoal with flames, embers and smoke before it caves in. `?debug=stages` lays every stage out on the ground.
- **The planet** (`src/client/planetMesh.ts`, `src/client/shaders.ts`): the terrain mesh is drawn at twice the sim's grid with smooth (Catmull-Rom) heights and per-vertex ambient occlusion. The terrain shader blends 7 textures (grass, dry grass, sand, earth, rock, mossy rock, snow) by height, slope, moisture and noise, with texture bombing to hide tiling, a large-scale colour variation, bump from texture brightness, a wet sand band, and caustics on the sea bed, which is tinted turquoise to blue by depth. Water is coloured by depth, with vertex swell, scrolling wave normals, fresnel sky reflection, sun glint and sparkle, and shore foam. Lighting is a warm sun with golden hour near the terminator, a hemisphere sky light, a readable blue night, an atmosphere rim and aerial haze; sprites are lit and hazed the same way. ACES filmic tone mapping throughout.
- **Quality** (G key, HUD button, `?quality=high|low`, remembered in localStorage): High adds bloom, clouds and their shadows, the swell, extra wave layers and the bump. Low draws straight to the screen without those.

## Folder layout

| Path | Contents |
| --- | --- |
| `src/sim/` | Deterministic game rules: fixed-point maths, RNG, commands, checksum, planet, shared-point topology, sculpting, walking graph, pathfinding, entities, trees, Kin, match state and `step()` |
| `src/client/` | Rendering (Three.js): terrain, sprites and decals, effects, input (camera, sculpting, selection), HUD, debug views |
| `tools/` | Node scripts: the art pipeline (`process-art.mjs`) and the sine table generator |
| `art/raw/` | Original AI-generated art on magenta backgrounds |
| `art/manifest.json` | What each raw image is and how to process it |
| `public/assets/` | Processed, committed game assets plus `atlas.json` |
| `tests/` | Vitest tests for the sim and the art pipeline |
| `docs/` | This file, `BUILD_LOG.md` and the stage prompts in `prompts/` |
