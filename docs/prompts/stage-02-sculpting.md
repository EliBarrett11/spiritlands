# Spiritlands: Prompt 2, sculpting the land

This is prompt 2 of the Spiritlands staged build. Read `docs/DESIGN.md` and `docs/BUILD_LOG.md` first. The determinism rules there still apply: no floating point, `Math.random` or time in `src/sim/`.

## Goal

When you finish, the player can pick a sculpting tool and paint the planet: raise hills, dig seas, and flatten ground, live and smoothly. Every edit goes through the deterministic command path that multiplayer will use later.

## Part 0: Housekeeping

- Work from the latest `main`. If `main` doesn't have stage 1 yet, merge the stage 1 branch into it first.
- If `art/raw/` now holds images, run `npm run art`, commit the output and swap the placeholder textures for the real ones. Then check `?debug=sprites` in the headless browser and list in your summary any image that was missing, failed to match, or looks wrong (leftover magenta, jitter, clipped frames). If `art/raw/` is still empty, keep the placeholders and say so.
- Save this prompt as `docs/prompts/stage-02-sculpting.md`.

## Part 1: Sculpting in the sim (`src/sim/`)

- Add three commands: `RaiseLand`, `LowerLand` and `FlattenLand`. Each carries a target grid point (face, i, j), a brush radius in grid points and the issuing player.
- Raise and lower change heights by a fixed amount per tick, with a smooth integer falloff from the centre to the edge of the brush. Flatten moves every point in the brush one step per tick toward the target point's height.
- Clamp heights between a minimum (deep ocean) and a maximum (high peaks). Keep these as constants.
- The brush must work across cube face edges and corners. Shared edge and corner points must always keep identical heights on every face, so the planet never cracks.
- The sim reports which points changed each tick, so the renderer can rebuild only what's needed.

## Part 2: Input goes through the command queue

- Even in single player, the client never edits terrain directly. It sends a command stamped 2 ticks ahead (input delay), and the sim applies it on that tick. This is exactly the lockstep path that online play will use.
- While the mouse button is held, the client sends one command per tick for the point under the cursor.

## Part 3: Rendering and feel (`src/client/`)

- Raycast from the mouse to the planet to find the grid point under the cursor.
- Show a brush ring on the terrain that follows the cursor: green for raise, red for lower, white for flatten. It shows the brush radius and hugs the ground.
- Rebuild only the mesh patches containing changed points, plus their neighbours for normals, with no seams between patches or faces.
- Animate height changes smoothly between ticks instead of snapping.
- When land rises or falls, add a small dust puff at the brush and a gentle rumble (a tiny camera shake while sculpting, which can be switched off in the HUD).
- Coasts update automatically: land pushed below sea level becomes water, and land raised above it becomes beach.

## Part 4: Controls and HUD

- Keys: `1` raise, `2` lower, `3` flatten, `Esc` no tool (camera only). `[` and `]` change the brush size, with 4 sizes. `R` resets the world to its seed.
- With a tool selected, left button sculpts. The camera still spins with a middle-mouse drag or with Space plus left-drag, and right-drag and scroll still work as before. With no tool selected, the controls are the same as stage 1.
- Add a small tool bar at the bottom of the screen with the three tools (placeholder icons are fine), showing the selected tool and brush size. Clicking a tool selects it.
- Add to the debug HUD: the current tool, the brush size, land percentage, and the milliseconds spent rebuilding the mesh in the last frame.

## Part 5: Tests

- **Replay test:** record a scripted 500-tick session of mixed raise, lower and flatten commands, then replay it from the same seed. Every tick's checksum must match.
- **Two-sim test:** two separate sim instances fed the same command stream stay identical every tick. This is the core of lockstep.
- **Seam test:** sculpt across a face edge and across a cube corner, then check that every shared point has the same height on all faces.
- **Clamp test:** heights never go past the minimum or maximum.
- Keep all stage 1 tests passing.

## Part 6: Docs and delivery

- Add a stage 2 entry to `docs/BUILD_LOG.md`: what was built, decisions, problems, and follow-ups.
- When all tests pass and the build succeeds, commit and push to `main` so GitHub Pages deploys it.

## Done when

- Holding the mouse with a tool raises, lowers or flattens land smoothly at 60 frames per second, with no cracks at face edges.
- You can build an island in the middle of an ocean and dig a channel through a continent.
- The replay, two-sim, seam and clamp tests pass, along with all earlier tests.
- Finish with a short summary for Elliott: the live link, what to try, what the art check found, and anything that needs Elliott's attention.
