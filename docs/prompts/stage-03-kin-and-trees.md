# Spiritlands: Prompt 3, Kin and trees

This is prompt 3 of the Spiritlands staged build. Read docs/DESIGN.md and docs/BUILD_LOG.md first. The determinism rules still apply: no floating point, Math.random or time in src/sim/, and every player action is a command stamped 2 ticks ahead.

## Goal
When you finish, the planet has life on it. A tribe of 10 Kin lives around its Spirit Circle. They chop trees, carry logs to a wood pile and wander when idle. The player can select Kin and send them to walk somewhere or chop a chosen tree. Trees regrow, and sculpting the land affects the trees and Kin standing on it.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-03-kin-and-trees.md.

## Part 1: Entities in the sim (src/sim/)
- Add an entity store with integer ids, and always process entities in id order so every client gets the same result.
- Positions are fixed-point coordinates on the cube-sphere grid (face plus position within the face), and they must move smoothly across face edges. Height always comes from the terrain under the entity, so units ride the land up and down as it is sculpted.
- Keep sizes as constants (guesses, tune them by eye): a Kin stands about 0.6 grid cells tall, a tree about 1.5 cells, and the Spirit Circle is about 3 cells across.

## Part 2: Trees
- Generate trees from the match seed in natural clusters on grass and earth. Avoid beaches, snow and steep rock. Aim for roughly 300 trees on a default planet. Use the three tree types (tree_orange, tree_spirit, tree_pine), with pines favoured at higher ground.
- Each tree holds 3 logs. Chopping takes a few seconds per log. When a tree is empty it becomes a stump (the stump sprite). Stumps regrow into a young tree after about 2 minutes, which grows to full size (scale it up in steps).
- If sculpting puts a tree or stump under water, it is removed. If sculpting makes the ground too steep, the tree stays (simpler for now).
- Trees don't block movement.

## Part 3: The tribe and its Kin
- At the start, place one tribe on a good flat spot of land: the Spirit Circle (spirit_circle sprite) as its home, a wood pile next to it (woodpile sprite), and 10 Kin around it. Flatten the ground under the Spirit Circle and wood pile when placing them.
- The tribe keeps a wood count. The wood pile sprite grows in steps as wood builds up (for example, scale it, or show 1 to 3 copies).
- Each Kin has a simple state machine:
  - Idle: stands and occasionally wanders a few cells near home.
  - Moving: walks a path to a target.
  - Chopping: plays the chop animation next to a tree, taking one log after a set time.
  - Carrying: walks back to the wood pile with the carry animation, adds 1 wood, then goes back to the same tree (or the nearest one with logs) until told otherwise.
- Idle Kin start gathering by themselves if a tree is within a short radius of home, so the village looks busy. Keep at least 2 Kin idle so they can be seen wandering (a constant; we'll change this when lodges arrive).
- If the ground under a Kin goes under water, the Kin walks (wades) to the nearest land. Drowning comes later.

## Part 4: Pathfinding
- Kin walk on land only, across face edges and corners. Use A* on the height grid with 8 neighbours, with extra cost for steep slopes and a maximum slope they can't climb.
- Tie-breaking must be fully deterministic.
- Cap the pathfinding work per tick (a node budget shared by all Kin, with a queue for waiting requests), so a tick stays cheap with hundreds of Kin.
- If a target can't be reached (for example on another island), walk to the closest reachable point.
- Paths are recalculated when the terrain along them changes.

## Part 5: Commands and controls
- New commands: MoveUnits (unit ids, target point) and GatherTree (unit ids, tree id).
- Selection is client-only. With no sculpt tool selected (Esc):
  - Left-click a Kin to select it, drag a box to select several, and Shift-click to add to the selection.
  - Right-click the ground to move the selected Kin there. Right-click a tree to send them to chop it.
  - Double-click a Kin to select every Kin on screen.
- Camera controls stay as before. Right-drag still turns the view: tell a right-click from a right-drag by the distance moved.
- With a sculpt tool selected, controls work as in stage 2.

## Part 6: Rendering (src/client/)
- Draw sprites as billboards that stand upright on the planet (their up direction is the surface normal) and turn only around that axis to face the camera.
- Use instanced rendering with the sprite atlas, so many Kin and trees cost a few draw calls. Use alpha testing for crisp edges, and sort or depth-write correctly so sprites overlap properly.
- Play animations at about 8 frames per second, with a random starting frame per unit so they don't move in step (that random is client-side and visual only, not in the sim).
- Units only have side views, so flip the sprite horizontally when the unit moves left on screen.
- Interpolate positions between ticks so movement is smooth.
- Show a soft round shadow under every sprite, a selection ring under selected Kin, a hover highlight, and a small move-target marker where you right-click.
- When a tree is chopped, add a few wood-chip particles. When a log lands on the wood pile, show a tiny +1 that floats up.

## Part 7: HUD and debug
- HUD: tribe wood count, and Kin count (busy and idle).
- Debug HUD: entity count, sim tick cost in ms, and pathfinding nodes used in the last tick.
- Press P to toggle drawing the selected Kin's paths.
- `?kin=200` spawns that many Kin, for stress testing.

## Part 8: Tests
- Determinism: a 2,000-tick run with Kin gathering, plus scripted move and gather commands, gives identical checksums on replay and in two separate sims.
- Pathfinding: finds a route around a lake, crosses a face edge and a cube corner, and walks to the closest point when the target is on another island.
- Trees: a chopped tree becomes a stump after 3 logs and regrows on schedule. A tree sunk under water is removed.
- Wood: carried logs add up correctly in the tribe's count.
- Performance: with 200 Kin all pathing at once, the average sim tick stays under 5 ms in Node.
- Keep all earlier tests passing.

## Part 9: Docs and delivery
- Add a stage 3 entry to docs/BUILD_LOG.md.
- When all tests pass and the build succeeds, commit and push to main so GitHub Pages deploys it. If the push is rejected, merge main in (never overwrite), and re-run the tests.

## Done when
- You can watch Kin chop trees, carry logs home and the wood count rise, with smooth animation.
- Selecting Kin and right-clicking sends them to walk or chop, including around water and across face edges.
- Sinking land under a forest removes the trees, and Kin wade out of new water.
- All tests pass.
- Finish with a short summary for Elliott: the live link, what to try, and anything that needs Elliott's attention.
