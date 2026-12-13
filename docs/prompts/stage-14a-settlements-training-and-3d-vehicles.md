# Spiritlands: Prompt 14a, settlements, territory, training and 3D boats and balloons

This is prompt 14a of the Spiritlands staged build, the first of two halves of Elliott's "next little update" (14b covers combat, land spells and elevation). Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially "Determinism rules (lockstep multiplayer)", the stage 10 entry (walkways, plots, training lines), the stage 11g/11h entries (modelled buildings, the model kit, the door rule) and the stage 13 entry (lockstep, the relay, `validCommand`). If docs/BUILD_LOG.md has no stage 13 entry, stop and tell Elliott to run prompt 13 first.

The determinism rules still apply: no floating point, `Math.random`, `Date` or `performance` in `src/sim/`, Map/Set iteration order never decides anything, and every player and AI action is a command. Everything new in the sim must be in the checksum (or derived each tick from state that is). Keep all names original: never use the classic game's names for units, buildings or spells.

**No new art is needed.** Everything is built from the v7 textures already in `art/raw/v7/`. One optional texture is listed in Part 4.

## Goal
When you finish:
1. Training a warrior costs no wood: a Kin walks to the unit lodge, goes in, and comes out trained after a short time.
2. A tribe can only build near its own settlement. To start a new settlement away from home it must first build a Lookout Tower there. Campfires can still go anywhere.
3. Placing buildings is easy and tidy: clear rotation, snapping that packs buildings efficiently, trodden paths joining the doors, and a Dock that drops onto any stretch of coast correctly.
4. Canoes and balloons are modelled 3D like the buildings, with a setting to compare them against the old pictures.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-14a-settlements-training-and-3d-vehicles.md.
- Before changing anything, take screenshots into docs/screenshots/stage-14a/before/: a home settlement close up at the default camera, the Build menu with a Lodge ghost, a Dock ghost on a coast, a unit lodge with a training line, a canoe on the water close up, and a balloon in the air close up.
- **Online safety:** a push to main redeploys the site, and a change to `server/relay/**`, `src/net/protocol.ts` or `src/sim/commands.ts` also redeploys the relay, which drops any running online match. Keep command changes small. If a command's shape or the start message changes, bump `PROTOCOL_VERSION` so old clients are refused cleanly. Push at the two points named below and nowhere else.

## Part 1: Training costs time, not wood
In the classic games a follower simply walks into the training building and comes out as a warrior after a while. Make ours work that way:
- Set `trainWood` to 0 for every unit lodge and remove the wood check and the wood payment from `trainline.ts` (keep the field at 0 rather than deleting it, if that keeps the code simpler). The front Kin in the line goes in as soon as the lodge is free, trains for the lodge's `trainTicks`, and comes out as the warrior.
- Remove the "waiting for wood" log over the head and any "needs wood" text in the lodge panel, train panel and tooltips. The lodge panel shows the training progress and how many are queued.
- **Training times:** with wood gone, the time and the Kin themselves are the only costs. Start from these and tune in Part 6: Shieldbearer 12 s, Shade 12 s, Emberthrower 16 s, Truthsinger 16 s. One Kin trains at a time per lodge.
- The Kin used up by training must still count against population and housing as today (a trained warrior is still a person of the tribe).
- The rival AI (`src/ai/rival.ts`) stops budgeting wood for training (around `trainWood` in its training loop) and keeps its wood for buildings, boats and balloons.
- Tests: a line of 3 Kin at a Shieldbearer lodge with 0 wood turns into 3 Shieldbearers in 3 × the training time; wood is unchanged; wrecking the lodge mid-training lets the Kin out unharmed as a Kin.

## Part 2: Territory, and the Lookout Tower as a claim
In the classic games you could only build near your own settlement; to build somewhere new you had to put up a tower there first. Add this rule to the sim:
- **Your land** (computed in the sim from buildings, so it is deterministic and part of the checksum through the buildings it comes from; cache it and rebuild it only when a building is finished, wrecked or changes owner) is the union of:
  - 12 cells round your Spirit Circle;
  - 10 cells round each of your **finished** Lookout Towers;
  - 5 cells round each of your other finished buildings that stand in your land, so a settlement can grow outward step by step while it stays joined up. Campfires don't add land.
  Distances are walking-graph distances in cells, as the rest of the sim measures them. Put every number in one table in `src/sim/buildings.ts` (or a new `src/sim/territory.ts`) so DESIGN.md can copy it.
- **Placement rule** (in `checkLodgeSpot`, so the client ghost, the sim and the relay's `validCommand` path all agree): every point of a building's footprint must be in your land. New reason code `SPOT_TERRITORY`, shown as "Outside your land: build a Lookout Tower here first".
- **Exceptions:** a Lookout Tower may be placed anywhere you have explored, and a Campfire may be placed anywhere you have explored. A tower's site gives no land until it is finished, which is the point: claiming takes time and can be stopped.
- **Enemy land:** no building of any kind, towers included, may be placed on another tribe's land (reason "That is the Owl Clan's land", naming the tribe). Burn their tower or the buildings that give it to free the ground. Your land and an enemy's may still overlap where both grew; overlapping points count as nobody's for placement.
- **Losing land:** when a tower or building is wrecked, the land it gave goes. Buildings and sites already standing there stay, but new ones there need land again. A captured building (if any rule converts ownership) gives land to its new owner.
- **Showing it:** while the Build tool is open, draw your land as a soft line along its edge in your tribe colour with a faint tint inside, and enemy land you have seen in their colour with diagonal hatching. Outside Build mode, show nothing (a setting "Show land borders: in Build mode / always" for players who want it). The minimap gets the same borders, faint. Make it cheap: one decal mesh rebuilt only when the land changes.
- **The AI** must follow the same rule: it builds a tower first wherever it wants a second settlement (for example by a far forest or a coast for its Dock) and builds there only after the tower is finished. Check the AI never gets stuck with wood and nowhere legal to build.
- Tests: building outside your land is refused with `SPOT_TERRITORY`; a tower far away is allowed, and a Lodge beside it is refused until the tower finishes and allowed after; a Campfire far away is allowed; a hut chained 4 cells past the last building is allowed, 7 cells past is not; enemy land refuses every type; wrecking the tower removes its land; land is identical on two sims and is rebuilt identically after a rejoin replay.

## Part 3: Placing buildings well
Rotation already exists (V turns a quarter turn), but Elliott didn't find it, and placing is fiddly. Make it feel easy:
- **Rotation:** keep V, and also turn with the mouse wheel while Shift is held (wheel without Shift still zooms). Show a small "V / Shift+wheel: turn" hint beside the ghost and an arrow on the ghost's door. The default facing keeps pointing the door toward the Spirit Circle, or, if that spot faces a neighbour's wall, toward the nearest path or open side.
- **Snapping that packs well:** when the hovered spot is invalid, the ghost slides to the nearest valid spot within 2 grid points (and the nearest valid facing, for a Dock) and shows faintly where the mouse really is. When a neighbour is close, prefer the spot whose walkway lines up with the neighbour's so they share one lane, rather than leaving a two-wide gap. Keep the stage 10 walkway rule (a clear lane all round every building) unchanged.
- **Placing several:** Shift+click places a plot and keeps the tool open for the same type (as plot marking does today, if it doesn't already); Esc or right-click leaves.
- **Clear feedback:** the ghost's footprint cells and its walkway ring are drawn on the ground: green where fine, red on the cells that break a rule, with the reason as text ("Too steep", "In the water", "Blocks a door", "Outside your land", and so on). Show the levelling the builders will need as a faint fill.
- **Across cube-face edges:** footprints are anchored to one cube face today and may not run off it, so some good ground near face seams can't be built on. If footprints can be allowed to cross a face edge through the walking graph without breaking determinism or the model placement, do it, with a test. If it turns out too large, keep the rule but make the snap find the nearest spot that fits, and note it in the build log.
- **Trodden paths (client only, cosmetic):** worn earth paths join each finished building's door to the settlement: run the sim's own pathfinder on the client's copy of the state (read only, never writing to it) from each door to the nearest point of the path network, starting from the Spirit Circle's door, and draw the result as a soft-edged, 1-cell-wide decal on the terrain, merged where paths meet. Rebuild only when a building is finished or wrecked, or the ground under a path changes. Paths never affect the sim. Use a code-made trodden-earth look from the existing ground textures (darker, packed earth with a few pebbles, a grass fringe at the edges) so it matches the pixel look. A setting "Paths: on/off".
- **Measure it:** before and after, count how many small Lodges fit within 12 cells of the Spirit Circle on seeds 1 to 5 using the snapping, and put the table in the build log. It should not go down.

### The Dock
The Dock must be easy to place on any coast:
- When the Dock is chosen, the ghost finds the shore near the mouse: it slides to the nearest spot where its back is on land and its pier (the door point) is over water, and turns itself so the pier faces the open water. The player can still turn it with V or Shift+wheel among the facings that work.
- Allow the front row of the Dock's footprint to stand on shallow water (one height step or less under the sea), on posts, instead of requiring all-dry ground; the builders level only the land part. Keep the pier point over water deep enough for a canoe.
- Irregular coasts: try every facing and a 2-point slide at each hovered point, and choose the one with the least levelling. On a straight, gentle coast it must be possible to place a Dock at almost every point; on cliffs it shows "The shore is too steep here".
- The Dock follows the territory rule (Part 2).
- Tests: on seeds 1 to 5, for each of 50 random coastal points within 8 cells of each home, the snap finds a valid Dock spot at least 80% of the time (record the rate before and after); the sim accepts every spot the ghost offers; a Dock with its front row on shallow water builds, launches a canoe and survives a reload.

- Commit and push to main once Parts 1 to 3 pass tests.

## Part 4: Canoes and balloons as modelled 3D (trial against the pictures)
In the classic games the boats and balloons were 3D like the buildings. Build ours the way the buildings were built in stages 11g to 11h, with the same model kit (`src/client/model/kit.ts`), the same v7 texture atlas, the same pixel look, outline, lighting, contact shadow and tribe recolouring:
- **Start from what exists:** the Dock model already has a modelled canoe waiting at the pier (`src/client/model/buildings/dock.ts`, the dugout hull with `canoe_top`), and the Balloon Lodge model likely has its balloon. Make each one a shared model so the vehicle on the move and the one at its lodge are the same object.
- **Canoe:** a dugout hull (`wet_wood`, `bark`, `canoe_top` on the deck), `rope` lashings, a tribe-colour stripe and `feather_*` at the prow. Size it from the Kin, as the door rule sizes buildings: it seats `CANOE_SEATS` Kin in a row, each sitting with its sprite cut off by the hull (use the depth buffer so the hull really hides their legs), with about 0.7 of a Kin's height of room each.
- **Balloon:** a woven basket (`woven`, `rope`) whose rim is at about 0.55 of a Kin's height so the passengers' heads and shoulders show, and an envelope about 3 Kin heights tall made of `patchwork` and `cloth_blue` panels (recoloured to the tribe), with `band_blue` bands, ropes to the basket, `pennant` streamers, and a glowing burner (`flame_cyan` or warm flame, as the balloon art shows).
- **Moving in 3D:** the canoe now really turns to its heading (no mirroring), pitches and rolls on the waves, sits low in the water with a wake, and the paddles stroke. The balloon turns to its heading, sways and tilts into its movement, the burner flares when it rises, and the ropes sway. Sinking, falling, landing and the passengers being thrown out all keep their current timings from the sim; redo their motion in 3D (the canoe tips and slides under, the balloon sags, spins and tips over).
- **Detail at every zoom:** they must look solid from every camera angle and at every zoom, with no morphing, floating pieces or z-fighting with the water, the same standards as stage 11f/11h.
- **Comparison:** a setting "Boats and balloons: Models / Pictures" (default Models), and `?vehicles=sprite` for screenshots. `?debug=model&building=canoe` and `&building=balloon` show each model beside Elliott's painting, like the buildings.
- **Speed:** measure the frame time with 8 canoes and 8 balloons on screen; it must stay within 1 ms of the pictures on Elliott's kind of PC. Instance or merge them like the buildings if needed.
- **Optional art** (not needed to finish): if Elliott would like a hide-panel look for the envelope, he could make one more 1024 × 1024 seamless texture, "stitched hide panels, pale cream leather with dark stitching, pixel art, top-down, flat light". Note it in the summary; don't wait for it.

## Part 5: Tests and checks
- **Sim:** the training tests (Part 1), the territory tests (Part 2), the Dock tests (Part 3), and two sims stepping a 4-tribe AI match for 6,000 ticks stay in step with the new rules.
- **Online:** the lockstep end-to-end test in `npm test` still passes with the new placement rule; a Place command that is valid on one client is valid on all (the rule depends only on sim state).
- **Browser check:** the placement ghost with snapping and its reasons, the land borders in Build mode, a Dock snapping on three different coasts, a trodden path network after 8 buildings, and a canoe and a balloon in motion close up.
- All earlier tests keep passing; `npm test` stays under 90 seconds.

## Part 6: Balance
With wood gone from training and the territory rule in, the AI and the match pace change. Re-run the sweeps and tune training times and the AI first, before anything else:
- 2 tribes, seeds 1 to 20, Normal: each side wins 8 to 12, all within 60 minutes.
- 4 AIs, seeds 1 to 12, Normal (in `npm run test:full`): no slot or colour wins more than 5, all within 90 minutes.
- Record army sizes at 10, 20 and 30 minutes before and after; if armies more than double, lengthen training times before changing anything else.
- Put the tables in the build log.

## Part 7: Screenshots, docs and delivery
- Screenshots into docs/screenshots/stage-14a/after/, matching the before set, plus: land borders with a tower outpost, the "Outside your land" ghost, three Docks on different coasts, a settlement with paths at the default camera and close up, and the canoe and balloon as models next to the pictures.
- A stage 14a entry in docs/BUILD_LOG.md with a short summary for Elliott at the top (what's new, what to try first, decisions he might want to change). Update DESIGN.md: training, territory (with the numbers table), placement, Docks, paths, and vehicles.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- A Kin sent to a unit lodge comes out as a warrior after the training time, with no wood spent.
- Buildings can only go up on your land, a Lookout Tower can claim new land anywhere you have explored, and the AI expands that way too.
- Placing buildings is quick and tidy: turning is obvious, the ghost snaps into good spots, paths join the doors, and a Dock drops onto any reasonable coast.
- Canoes and balloons are modelled 3D, with Pictures still available to compare.
- All tests pass and it is live. Finish with a short summary for Elliott: the live link, what to try first, and anything that needs his attention.
