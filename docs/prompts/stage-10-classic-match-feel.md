# Spiritlands: Prompt 10, the classic match feel

This is prompt 10 of the Spiritlands staged build. Read docs/DESIGN.md and docs/BUILD_LOG.md first, especially the stage 9c entry. If docs/BUILD_LOG.md has no stage 9c entry, stop and tell Elliott to run prompt 9c first. The determinism rules still apply: no floating point, Math.random or time in src/sim/, every player and AI action is a command stamped 2 ticks ahead, and the AI only reads the match and issues commands. No new art is needed: everything here is code, using the art already in the repo.

## Goal
When you finish, a match against the AI plays the way the classic god games in this genre did, with our own names and art: the planet is hidden until you explore it, Kin jump to level a marked plot before they build, buildings keep walkways between them, warriors are trained by sending Kin to queue at a lodge, units can guard the Spiritcaller, and high ground gives ranged attacks and spells more reach.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-10-classic-match-feel.md.
- Before changing anything, take screenshots into docs/screenshots/stage-10/before/: the start of a match from high and mid zoom, a hut being built, a unit lodge training, and the Campfire with dancers.

## Part 1: Fog of war
- **In the sim:** each tribe has its own map of every grid point: unexplored, explored (seen before) or visible now. Fog is part of the match state and the checksum, so the AI sees only what its own tribe can see, and it plays by the same rules as the player.
- **Sight** (constants in one table): Kin 6 cells, warriors 7, the Spiritcaller 9, buildings 5, the Spirit Circle 8, a manned Lookout Tower 10 (as now). High ground sees further (Part 6). Update visibility every 5 ticks, and only around units that moved, so it stays cheap.
- **At the start:** each tribe has explored a circle of 14 cells round its home.
- **What fog hides:**
  - Enemy units in fog can't be seen, selected, targeted or attacked, by the player or the AI. Wanderers too.
  - Enemy buildings, once seen, stay on the map as their last-seen state (a greyed picture) until seen again. A building burnt or built while you weren't looking only changes when you look again.
  - Spells can only target explored ground. Ranged attacks need the target visible.
  - Shades keep their hiding rules on top of this.
- **On screen:** unexplored ground is near black with a faint blue tint, explored ground is darkened and desaturated, and visible ground is normal. Use soft edges blended in the terrain shader, not a hard grid. Sprites in fog are hidden; last-seen buildings are drawn greyed. The minimap shows the same fog. Clouds and water still animate in fog.
- **The AI** scouts: early on it sends a Kin or a Shade to explore toward the far side, and it only attacks what it has found. Keep the stage 8 fairness target (Part 8).
- `?fog=off` turns fog off for debugging and sandbox play. It's also an option on the title screen ("Reveal the map"), off by default.

## Part 2: Building plots, levelling with jumps, and walkways
- **The plot:** as soon as a building is placed, its footprint is marked on the ground in code: a pale, worn, flattened patch in a light chalky grey, with small stakes at the corners and a faint outline. It shows the ghost of the building on top until work starts. When the building is finished, the patch fades out under it.
- **Levelling:** builders level the footprint before they build, as now, but you can see them doing it. Up to 4 Kin stand on the footprint and jump (kin_jump) on the highest or lowest points. Each landing moves the point under them one step toward the target height, with a dust puff and a small thump shake on the ground. Replace the timer-based levelling with these jumps. The number of jumps needed comes from the heights, so a flat spot is ready at once and a rough one takes longer. Building only starts when every footprint point is level, as now.
- **Walkways:** a building's footprint must keep one clear cell all round it from every other building's footprint (the Campfire included), so units can always walk round. Refuse a placement that breaks this with a new reason ("Needs space to walk round") on the red ghost. Trees in that ring are fine. The AI follows the same rule.

## Part 3: Training by sending Kin
- Select Kin and right-click one of your unit lodges (War Lodge, Ember Lodge, Truthsinger Lodge, Shade Lodge) to send them to train. They walk over and queue in a line that wraps round the building from its door, each on its own spot, facing the door. One at a time, the Kin at the front goes in, pays the wood then (as now), and the warrior comes out when training is done. A Kin waiting when there isn't enough wood stays at the front with a small log icon over its head until the wood is there.
- The line holds up to 12 Kin. Others sent when it's full wait nearby. Giving a queued Kin another order takes it out of the line and the rest step up.
- The selected lodge shows the line's length and the time left for the Kin inside. The old Train button stays as a shortcut that sends the nearest idle Kin, so the queue command is the only way in.
- The AI trains the same way, by sending Kin.

## Part 4: Orders and hotkeys
- **Guard the Spiritcaller:** X (or the nearest free key; update the hotkey list) makes the selected units guard her. They follow her in a loose ring within 3 cells, attack any enemy that comes within 6 cells of her, and return to the ring after. A small shield icon shows over guards when she's selected. Any other order cancels guarding. The AI uses it for its wave escorts.
- **Dance in a circle:** Kin and warriors at the Campfire now dance round it in a slow ring, moving from spot to spot, instead of standing still on their spots.
- **Patrol:** a Patrol button in the selection panel, then click two or more points: the units walk the loop and fight what they meet.
- **Stand ground:** a toggle in the selection panel: the units fight only what comes into reach and never chase.
- **Selecting:** comma selects the next idle Kin and flies the camera to it, cycling. Full stop selects all your warriors on screen; Shift+full stop selects all your warriors anywhere.
- Update the hotkey list and the title screen's help.

## Part 5: The Spiritcaller's health (Elliott's choice; default below)
After stage 9c, she only heals by resting at a Campfire, so once the rival's Spiritcaller falls below 30% health she stays out of the fight (no more bridges or converting) for the rest of the match. Default, unless Elliott chooses otherwise:
- Every unit heals slowly when it hasn't been hurt for 10 s: 1 health a second. The Spiritcaller heals 5 a second within 6 cells of her own Spirit Circle.
- The rival sends its Spiritcaller home below 30% health and back out once she's above 80%.
- Put the numbers in the unit table.

## Part 6: High ground
- **Ranged reach:** a ranged attack (Emberthrower fireballs, the tower's throws) gets +1 cell of range for every 2 height steps the attacker stands above the target, up to +4. The fireball's arc and flight time follow the real distance.
- **Spells:** the Spiritcaller's cast range gets the same bonus from the height of the spot she casts from.
- **Sight:** units and buildings see +1 cell for every 2 height steps above the ground round them, up to +3.
- All of this is integer maths in the sim. When a unit or ranged unit is selected, show its reach as a faint ring that grows on hills.

## Part 7: Effects and feedback (client only)
- The plot's chalky patch and stakes; dust and thumps from jumping builders; a soft ripple of the ground mesh as each point moves.
- The training line: Kin waiting in their spots shuffle and look toward the door, and the front Kin steps in with a door-flap puff.
- Fog edges drift slightly, and newly revealed ground brightens in over a moment.
- A short "Discovered" ping on the minimap when you first see an enemy building.

## Part 8: Balance
- Fog, walkways, scouting and the new training all change how the AI plays. Re-run the balance sweep (seeds 1 to 20, Normal, fog on). Keep the target: each tribe wins 8 to 12, and all 20 end within 60 minutes. Re-record the tables and put before and after side by side in the build log.

## Part 9: Tests
- Fog: units are explored and seen within their sight; enemy units in fog can't be targeted by the player's commands or the AI; last-seen buildings keep their old state until seen again; spells can't target unexplored ground; fog is in the checksum and identical on two sims.
- Levelling: jumps move points one step each, a flat site needs none, and building starts only when level.
- Walkways: a placement next to a building with no gap is refused; a 1-cell gap is accepted.
- Training: sent Kin queue in order, enter one at a time, pay wood on entry, wait for wood, leave the line when given another order; the Train shortcut sends the nearest idle Kin.
- Guarding, patrol and stand ground do what they say, the same on two sims.
- High ground: the range and sight bonuses at 0, 2, 4 and 8 steps above, capped.
- Healing (with the default numbers), and the rival's Spiritcaller going home and coming back.
- The rivalry seeds in `npm test`, and all 20 in `npm run test:full`, give their recorded results on two sims in step. Keep all earlier tests passing; `npm test` stays under 90 seconds.
- Speed: fog updates for a 300-unit match cost under 1 ms a tick, and the whole tick stays under 6 ms.

## Part 10: Screenshots, docs and delivery
- Take screenshots into docs/screenshots/stage-10/after/: the match start under fog from high zoom (beside the before shot); explored and visible ground with a last-seen enemy building; a plot being levelled by jumping Kin; buildings with walkways; a training line round a War Lodge; guards round the Spiritcaller; a reach ring on a hill; and dancers circling the Campfire.
- Add a stage 10 entry to docs/BUILD_LOG.md, with the balance tables and anything that needs Elliott's attention. Update docs/DESIGN.md with fog, sight, plots and levelling, walkways, training lines, the new orders and keys, healing and high ground.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- Matches start in fog, and both the player and the AI must explore to find each other.
- Kin jump to level a marked plot before building, and buildings keep walkways round them.
- Warriors are trained by sending Kin to queue round a lodge.
- Units can guard the Spiritcaller, patrol and hold ground, and high ground gives more reach.
- AI against AI is still close to even, and all tests pass.
- Finish with a short summary for Elliott: the live link, what to try, the new keys, the balance results, and anything that needs Elliott's attention.
