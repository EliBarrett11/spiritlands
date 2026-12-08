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
- **Rendering** draws all sprites in one instanced draw call from an atlas packed at load. Interpolation, animation phase and facing are visual only.
- **Lodges** (`src/sim/lodges.ts`) stand on a 2 × 2 cell footprint. A `PlaceBuilding` command starts a site. Builders level the footprint, haul 5 logs and build it, and the finished lodge then houses Kin. Lodges breed when 2 or more Kin are inside and grow after being full for a while. Housing (lodges plus the circle's 10) and a cap of 200 limit the population. Sculpting the ground under a lodge wrecks it, and the Spirit Circle's footprint can't be sculpted.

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
