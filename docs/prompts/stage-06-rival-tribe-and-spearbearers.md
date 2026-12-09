# Spiritlands: Prompt 6, a rival tribe and Spearbearers

This is prompt 6 of the Spiritlands staged build. Read docs/DESIGN.md and docs/BUILD_LOG.md first. The determinism rules still apply: no floating point, Math.random or time in src/sim/, and every player action is a command stamped 2 ticks ahead.

## Goal
When you finish, the planet has a second tribe. A rival tribe in blue grows its own village on the far side of the world. The player can build a Spear Lodge, train Spearbearers and raid it: warriors fight warriors, Kin flee, and lodges can be burnt down. The rival defends its home but doesn't attack yet. That comes in prompt 7, along with winning and losing.

## Part 0: Housekeeping
- Work from the latest main. Save this prompt as docs/prompts/stage-06-rival-tribe-and-spearbearers.md.
- If docs/BUILD_LOG.md has no stage 5e entry, stop and tell Elliott to run prompt 5e first.
- The 3D model trial (prompt 5b) was dropped. If any of its code is on main, remove it, along with public/models/.

## Part 1: What 5e already built
- Stage 5e added every unit lodge, the tower, training (the Train command) and each unit's animations, including attack and death sheets. Use them; don't rebuild them. This stage adds fighting for Spearbearers only. The other units' powers come later.

## Part 2: Tribe colours
- Each tribe has a colour. The player is the Bison Clan (red, as drawn), and the rival is the Heron Clan (blue).
- Recolour tribe-owned sprites (Kin, Spiritcaller, all four unit types and all buildings) by swapping the tribe red (about #E02020 and its shades) for the tribe colour in the shader. Wanderers, trees and stumps are never recoloured.
- Check every sprite in ?debug=sprites in both colours, and list anything that recolours badly.

## Part 3: The rival tribe
- At the start, place the rival on a good flat spot as far from the player as possible (roughly the other side of the planet), with the same starting kit: Spirit Circle, 1 small lodge, wood, 10 Kin and a Spiritcaller.
- The rival is run by a simple AI that lives in a new folder, src/ai/. It reads the sim state and issues commands through exactly the same command queue as a player, stamped 2 ticks ahead. It never changes the state directly. This is the foundation for the real AI later.
- Its behaviour, checked every 2 seconds:
  - Kin gather wood and build. It places a new lodge on a valid spot near its base whenever it has 5 wood and fewer than 10 lodges.
  - Up to 3 Kin pray at its Spirit Circle.
  - Its Spiritcaller converts Wanderers within 20 cells of its base, then returns home.
  - Once it has 4 lodges, it builds a Spear Lodge and trains up to 6 Spearbearers.
  - Its Spearbearers guard: they stand near the base and attack any enemy unit that comes within 12 cells, then return.
  - It never casts spells and never attacks the player in this stage.
- Add ?rival=off to start without a rival, for sandbox play.

## Part 4: Training
- Training already exists from 5e. Check that the rival AI can use it through commands, and that training costs come out of the right tribe.

## Part 5: Combat
- Health: Kin 100, Spearbearer 200, Spiritcaller 300, lodge 300, Spear Lodge 400. The Spirit Circle can't be damaged yet.
- Spearbearer: melee range 1 cell, 12 damage per hit, one hit a second, played with the attack animation. Walk speed is the same as a Kin.
- New commands: Attack (unit ids, target entity) and AttackMove (unit ids, point). Right-click an enemy unit or building to attack it. Press A, then right-click the ground, to attack-move: walk there and fight anything met on the way.
- Spearbearers that are idle or guarding fight any enemy that comes within 6 cells, then go back to where they were.
- Kin don't fight. When an enemy warrior comes within 5 cells, Kin flee toward their own Spirit Circle, then go back to work after 10 seconds.
- The Spiritcaller fights back with her staff (6 damage a hit) if attacked at close range. Spirit Bolt now matters: it hits enemy units, as already built.
- Buildings: Spearbearers attacking a lodge or Spear Lodge set it alight. At 0 health it burns with the code fire from stage 5c (each building uses its charred picture and the 5e fire effects) for about 4 seconds, then collapses in dust and is removed. Kin inside spill out and flee.
- Deaths use each unit's death animation, and the body fades after a few seconds.
- Targeting must be deterministic: when several enemies are in range, pick the closest, and break ties by lowest entity id.

## Part 6: Feedback, HUD and controls
- Selected units show a ring in their tribe colour. Enemy units under the cursor show a red ring and a sword cursor.
- Floating damage numbers are optional (debug toggle). Hit sparks and a small flash on every hit are not optional.
- HUD: your Spearbearer count, and a small rival panel showing their population and lodges, so you can watch them grow.
- A simple minimap in a corner: a small globe that follows the main camera and shows both tribes' units and buildings as coloured dots. Clicking it turns the camera to that spot.

## Part 7: Tests
- Training: costs 1 Kin and 3 wood, takes 15 seconds, the queue works, and a Spearbearer appears at the door.
- Combat: a fixed 3 against 2 Spearbearer fight always ends with the same survivors and health (exact integers).
- Buildings: a lodge attacked to 0 health burns, frees its Kin and is removed.
- Fleeing: Kin flee from an enemy warrior and return to work.
- Rival AI: from a fixed seed, the rival has at least 4 lodges and a Spear Lodge within 15 minutes of game time, issues only commands (no direct state changes), and its guards attack an intruder.
- Determinism: a 10,000-tick run with both tribes, training, a raid and burning buildings gives identical checksums on replay and in two separate sims.
- Performance: two tribes of 150 Kin each plus 20 Spearbearers keep the average sim tick under 6 ms in Node.
- Keep all earlier tests passing.

## Part 8: Screenshots, docs and delivery
- Take screenshots of the rival village, a raid in progress, a lodge burning, and both tribes' colours side by side. Put them in docs/screenshots/stage-06/ and the build log entry.
- Add a stage 6 entry to docs/BUILD_LOG.md, and update docs/DESIGN.md with the combat numbers and the rival AI's rules.
- When all tests pass and the build succeeds, commit and push to main. If the push is rejected, merge main in (never overwrite) and re-run the tests.

## Done when
- Buildings sit on the planet with no floor texture under them.
- A blue rival tribe grows its own village on the far side of the world and guards it.
- You can build a Spear Lodge, train Spearbearers, march them across the world, fight the rival's guards and burn its lodges.
- All tests pass.
- Finish with a short summary for Elliott: the live link, the screenshots, what to try (?rival=off for sandbox play), and anything that needs Elliott's attention.
