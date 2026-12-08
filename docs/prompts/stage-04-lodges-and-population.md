# Spiritlands: Prompt 4, lodges and population

This is prompt 4 of the Spiritlands staged build. Read docs/DESIGN.md and docs/BUILD_LOG.md first. The determinism rules still apply: no floating point, Math.random or time in src/sim/, and every player action is a command stamped 2 ticks ahead.

## Goal
When you finish, the player can place lodges. Kin level the ground, haul wood and build them in visible stages, then move in. Lodges breed new Kin, grow bigger when they're full, and are wrecked if the land under them is sculpted away. The village grows on its own, and housing is what limits it.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-04-lodges-and-population.md.

## Part 1: Placing a lodge
- Add a Build tool to the tool bar (key B) with a Lodge button showing its wood cost. Selecting it shows a ghost of the lodge under the cursor: green where it can go, red where it can't.
- A lodge has a 2 by 2 cell footprint (a constant). A spot is valid when the whole footprint is land, the height difference across it is within a limit, and no building or tree is inside it.
- New command: PlaceBuilding (building type, grid point). The sim checks the rules again when it applies the command, because the world may have changed in the 2 ticks since. An invalid placement is ignored, and the client shows a short "Can't build here" note.
- Left-click places the lodge. Shift-click places several in a row. Esc or right-click leaves the Build tool.

## Part 2: Construction
- A new lodge starts as the lodge_foundation sprite. It costs 5 wood (a constant).
- Up to 4 Kin are assigned automatically, nearest idle or gathering Kin first. They work in order:
  1. Level the ground: the footprint is flattened gradually toward its average height over a few seconds, using the same terrain path as sculpting, so the mesh and trees update.
  2. Haul wood: builders carry logs from the wood pile to the site (carry animation). If the pile is empty, they chop the nearest trees and bring the logs straight to the site.
  3. Build: builders work at the site (reuse the chop animation as hammering) until it's done.
- The sprite shows progress: lodge_foundation until half built, lodge_half until finished, then lodge. Show a small progress bar over sites under construction.
- Several sites can be under construction at once. Builders are shared fairly, oldest site first.
- When a site finishes, its builders go back to what they were doing before.

## Part 3: Living in lodges and breeding
- A lodge has 3 sizes, housing 5, 8 and 12 Kin (constants). Kin inside are hidden, and a small number over the lodge shows how many live there.
- Idle Kin walk home to the nearest lodge with room. Kin needed for work (gathering or building) come out, but at least 1 stays home in each lodge that has any occupants.
- A lodge with at least 2 Kin inside breeds a new Kin every 40, 30 or 20 seconds for sizes 1, 2 and 3 (constants). The new Kin walks out of the door with a small sparkle.
- A lodge that has been full for 60 seconds grows to the next size, using 3 wood if the tribe has it. Scale the sprite up a step for each size.
- The tribe population cap is 200 (a constant). Breeding stops at the cap.
- Remove the stage 3 rule that kept 2 Kin idle. Kin now rest in lodges instead.
- The tribe starts with its Spirit Circle, its wood pile, 10 Kin and 1 finished size 1 lodge, so breeding is visible from the start.

## Part 4: Sculpting and buildings (known gaps from stage 3)
- Lodges: if sculpting changes the ground under a lodge by more than a set amount, or puts any of it under water, the lodge is wrecked. It shows the lodge_burning sprite with fire and smoke particles for about 3 seconds, then collapses in a dust puff and disappears. The Kin inside spill out (those in water wade to shore), and its builders stop. A site under construction is simply cancelled, and its delivered wood is lost.
- The Spirit Circle can't be wrecked yet. The sculpt brush leaves the ground under its footprint unchanged, so it never stands in water.
- Shadows: lay each sprite's shadow on the ground following the surface slope, so it no longer sinks into hills.
- Crowding: at most 2 Kin chop the same tree. Extra Kin sent to a busy tree pick the nearest free tree with logs instead.

## Part 5: HUD and debug
- HUD: population and housing (for example "Kin 23 / housing 25"), wood, and lodges built or under construction.
- Hovering over a lodge shows its size, occupants and time to the next birth.
- Debug: `?speed=4` runs the sim at that multiple of normal speed (single player only, for testing). Show the speed in the debug HUD.

## Part 6: Tests
- Construction: placing a lodge with enough wood finishes it, uses exactly 5 wood, levels the footprint, and goes through the three sprite stages.
- Construction with an empty wood pile: builders chop trees and the lodge still finishes.
- Breeding: a lodge with 2 or more Kin breeds on schedule. Growth stops at housing limits and at the population cap.
- Growing: a full lodge grows a size after 60 seconds and uses 3 wood.
- Wrecking: sinking a lodge under water wrecks it and frees its Kin. The Spirit Circle footprint never changes height.
- Placement: invalid spots (water, too steep, overlapping a tree or building) are rejected, both when the client checks and when the sim applies the command.
- Determinism: a 5,000-tick run with building, breeding and sculpting gives identical checksums on replay and in two separate sims.
- Performance: a village of 200 Kin and 25 lodges keeps the average sim tick under 5 ms in Node.
- Keep all earlier tests passing.

## Part 7: Docs and delivery
- Add a stage 4 entry to docs/BUILD_LOG.md.
- When all tests pass and the build succeeds, commit and push to main so GitHub Pages deploys it. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- You can place lodges, watch Kin level, haul and build them through three stages, and see them move in.
- The population climbs on its own as lodges breed, up to the housing limit, and full lodges grow.
- Sinking a lodge wrecks it with fire and smoke, and the Spirit Circle never ends up in water.
- All tests pass.
- Finish with a short summary for Elliott: the live link, what to try, and anything that needs Elliott's attention.
