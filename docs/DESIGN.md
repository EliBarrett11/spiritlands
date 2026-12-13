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
- **Lodges** (`src/sim/lodges.ts`) are built from a `PlaceBuilding` command naming a type. Builders level the footprint, haul its cost in logs to the door and build it from a spot on the ring round it. A finished hut houses 5 Kin (`LODGE_CAPACITY`) and, with 2 or more Kin inside, breeds a new Kin every 40 s (`BREED_TICKS` = 400). Housing (huts plus the circle's 10) and a cap of 200 limit the population. Sculpting the ground under a building wrecks it, and the Spirit Circle's footprint can't be sculpted.
- **Buildings** (`src/sim/buildings.ts`, stage 5e): a footprint is `width` grid points across by `depth` deep, turned by its facing, with the door one point past the middle of the front.

| Building | Footprint | Cost (wood) | Health | Trains | Training |
| --- | --- | --- | --- | --- | --- |
| Lodge (hut) | 3 × 3 | 5 | 300 | (houses 5 Kin) | |
| War Lodge | 4 × 2 | 8 | 400 | Shieldbearer | 1 Kin, 12 s (stage 14a; was + 3 wood, 15 s) |
| Ember Lodge | 3 × 3 | 10 | 400 | Emberthrower | 1 Kin, 16 s (stage 14a; was + 4 wood, 20 s) |
| Truthsinger Lodge | 3 × 3 | 10 | 400 | Truthsinger | 1 Kin, 16 s (stage 14a; was + 4 wood, 20 s) |
| Shade Lodge | 4 × 3 | 8 | 400 | Shade | 1 Kin, 12 s (stage 14a; was + 3 wood, 15 s) |
| Lookout Tower | 2 × 2 | 4 | 250 | | |

- **Training:** `Train` (building, count) queues up to `TRAIN_QUEUE_MAX` (5) units at a finished unit lodge. The next free Kin (not building, not moving) walks in at the door, and the unit steps out exactly `trainTicks` later. A fire or wreck clears the queue (stage 14a: training costs no wood).
- **Units and health** (`MAX_HP` in `src/sim/spirit.ts`): Kin 100, Spiritcaller 300, Wanderer 100, Shieldbearer 200, Emberthrower 150, Truthsinger 120, Shade 120. Trained units are selected and moved like Kin. They don't gather or build (since stage 9c they can pray, and Shieldbearers and Emberthrowers can dance). Shieldbearers fight (stage 6, below); the other units' powers come later.
- **Solid buildings** (`src/sim/solid.ts`, stage 5d): every lodge (site, finished or burning) and the Spirit Circle mark their footprint nodes in `blocked`, which A* treats as walls. `blocked` is rebuilt from the entities whenever a building appears or goes, so it isn't part of the checksum. Each lodge has one door node just outside its footprint, on the side it faces; the circle has its prayer ring (26 to 36 tenths of a step from its centre). A path goal inside a building is moved to the nearest free node. Units standing on a new footprint are pushed to the nearest free node in id order, and units whose path crosses it plan again. A placement is refused if the footprint covers trees, piles, locked ground, another lodge's door or the prayer ring, if it has no free door (`SPOT_DOOR`), or if blocking it would split the free land touching it, walling off a door or a pocket of ground (`SPOT_SEALS`). The build tool shows a red ghost and says why.

## Tribes, combat and the rival AI (stage 6)

- **Two tribes.** The player is the Bison Clan (tribe 0, red); with a rival (`createMatch(seed, { rival: true })`, on in the game unless the page has `?rival=off`) the Heron Clan is tribe 1 (blue). The rival's home is the flat spot scoring at least 3/4 of the best home score that lies farthest from the player's (walking distance), and it starts with the same kit: circle, Spiritcaller, Kin, wood and two forests nearby. One group of Wanderers starts near each home.
- **Tribe colour** is drawn by the sprite shader: pixels the art pipeline marked as pure (r, 0, 0) take the tribe colour at the same brightness. Kin, the Spiritcaller, all four trained units and all buildings are recoloured; Wanderers, trees and stumps never are. Since stage 7 the pipeline marks a pixel if it is close to the key red, then grows each mark through the whole connected patch of reds (deep crimson to orange-red, not skin, wood or fire). `art/manifest.json` can add `tribeExclude` boxes (never marked, e.g. the Ember Lodge's painted flames), `tribeInclude` boxes (all reds and orange-reds marked, e.g. the tower's flag), `tribeColours` and `tribeAccent` bands painted in code (the Shade's sash, the Shade Lodge's door cloth).
- **Health:** Kin 100, Shieldbearer 200, Spiritcaller 300, hut 300, War Lodge 400. The Spirit Circle can't be damaged.
- **Shieldbearers** (`src/sim/combat.ts`) hit for 12 (`SPEAR_DAMAGE`) once a second (`ATTACK_TICKS` = 10). The blow lands `HIT_TICK` (5) ticks into the swing, matching the attack animation. Reach is 1.6 steps (`MELEE_TENTHS`), so one cell including diagonals. A building's distance is to its nearest footprint point.
- **Orders:** `Attack` (units, target: a unit or building) and `AttackMove` (units, point: walk there, fighting anything met on the way). In the game: right-click an enemy to attack; A then right-click the ground to attack-move. `Guard` (units, point, radius ≤ 20) is used by the AI: the units hold the point and fight anything within the radius.
- **Auto-fight:** an idle, guarding or attack-moving Shieldbearer takes on the closest enemy within 6 cells (`AUTO_RANGE`; the guard radius if guarding). It gives up once the target is more than 4 cells (`LEASH_EXTRA`) beyond that range from its post, then walks back. Targets are picked deterministically: the closest enemy unit, then the closest building; ties go to the lowest id.
- **Fleeing:** a Kin with an enemy warrior within 5 cells (`FLEE_RANGE`) drops what it is doing and runs to its Spirit Circle. After 10 s (`FLEE_TICKS`) it goes back to what it was doing (gathering, building or praying), or idles.
- **The Spiritcaller hits back** with her staff for 6 (`STAFF_DAMAGE`) once a second at any enemy in reach that is attacking her.
- **Raided buildings** catch fire as they lose health (drawn only). At 0 a finished building burns for 4 s (`BURN_TICKS` = `WRECK_TICKS` = 40), collapses and is removed. Its Kin spill out and flee, and its training queue is lost. A building site at 0 is simply removed.
- **Deaths** use the death sheets; bodies fade (stage 5e).

### The rival AI (`src/ai/rival.ts`)

The AI runs in the client. It only reads the match and returns commands for player 1, stamped 2 ticks ahead (`COMMAND_LEAD`), which go through the same queue as the player's. It keeps no state, uses no randomness and never changes the match. Every 2 s (`AI_THINK_TICKS`):

| Rule | Detail |
| --- | --- |
| Build | A hut whenever it has 5 wood and fewer than 10 lodges (`MAX_LODGES`), one site at a time, on the first valid spot found outward from home (4 to 16 cells). From 4 huts (`SPEAR_AFTER_LODGES`), a War Lodge comes first. |
| Train | Shieldbearers at the War Lodge, one at a time, up to 6 (`MAX_SPEARS`), only while it has more than 8 Kin (`TRAIN_MIN_POP`). |
| Pray | Up to 3 Kin (`PRAYERS`) pray, only from 10 Kin (`PRAY_MIN_POP`); below that, praying Kin are sent back to chop. |
| Convert | The Spiritcaller walks to the nearest Wanderer within 20 cells of home (`CONVERT_RADIUS`), then walks home. |
| Guard | Shieldbearers get `Guard` at home with radius 12 (`GUARD_RADIUS`). |
| Rebuild | Lost huts and War Lodges are rebuilt by the same Build rule. |

From seeds 42, 7 and 4242 it reaches 10 huts, a War Lodge and 6 Shieldbearers in about 15 minutes, at roughly 1 ms of thinking every 2 s.

Since stage 7 the AI keeps a little memory of its own (the next wave, the attack group and its phase), changed only when it thinks, so two AIs watching the same match give the same commands. With attacks on (`new RivalAI(1, { difficulty })`; `attacks: false` gives the stage 6 behaviour) it also trains a second War Lodge from 8 huts and keeps a home guard of 3 (`HOME_GUARD`) plus the next wave's size.

### Attack waves (stage 7)

| Step | Rule |
| --- | --- |
| Due | Wave n is due at first wave + n × interval (table below). None goes before the rival has 6 finished huts (`WAVE_MIN_HUTS`). |
| Size | The first wave's size, +2 a wave (`WAVE_GROWTH`), at most 20 (`WAVE_MAX`). Shieldbearers only until stage 8; now the whole mixed army counts (see stage 8). It goes once the Shieldbearers beyond the home guard number the wave, or with half of it after waiting 2 minutes (`WAVE_WAIT`). The newest Shieldbearers go. |
| Gather | The group walks to a point 9 cells (`GATHER_DIST`) from home toward the enemy and waits for everyone, or 30 s (`GATHER_WAIT`). |
| Attack | It attack-moves on the enemy building nearest its home. Within 8 cells (`ENGAGE_RANGE`) of each member it attacks enemy warriors first, then buildings; Kin are fought when the attack-move meets them. A member stuck on a target it can't reach gives it up. |
| Retreat | At 60% losses (`RETREAT_LOSS`), or with nothing left to attack, it walks home; the survivors rejoin the guard. |
| Spiritcaller | She goes with waves of 8 or more (`CALLER_WAVE_MIN`), or when water cuts the target off, if the difficulty allows spells. She casts Spirit Bolt at the enemy unit in range with the most enemies round it, only with the mana, and never where her own units would be as many as the enemies in the blast. When water cuts the army off she casts Land Bridge toward the target, in hops if the gap is wider than one bridge. Below 30% health (`CALLER_RETREAT_HP`) she goes home. |

### Difficulty (`src/sim/difficulty.ts`)

| Level | First wave | Interval | First size | Spells | Training |
| --- | --- | --- | --- | --- | --- |
| Easy | 12 min | 6 min | 4 | Spirit Bolt (stage 9) | normal |
| Normal | 8 min | 5 min | 6 | tiers 1–3, one tier 3 a wave | normal |
| Hard | 5 min | 4 min | 8 | all | 20% faster |

The difficulty is part of the match (`createMatch(seed, { difficulty })`, in the checksum); Hard's faster training is the rival tribe's `trainPercent` (80).

### Winning and losing (`src/sim/outcome.ts`)

- **Defeat:** a tribe with no Kin, no warriors and no buildings (building sites count; the Spirit Circle doesn't) is defeated on that tick. Its Spiritcaller fades and never respawns, and its circle goes dark.
- **The result:** with one tribe left it wins; if the last tribes fall on the same tick it's a draw. The winner and the end tick are in the checksum. The world goes on animating, but the game issues no more commands.
- **Sandbox:** with one tribe (`?rival=off`) there is no win or lose.
- **Stats** per tribe, counted from the sim's own events: peak population, Kin born, Wanderers converted, Kin lost, wood, buildings built and lost, Kin enlisted for training, warriors trained and lost, kills (including Spiritcallers) and spells cast. The Kin alive always equal start + born + converted − Kin lost − enlisted (a test checks this all through whole matches).

### Friendly fire

**On** (`FRIENDLY_FIRE` in `spirit.ts`). A Spirit Bolt hurts every unit in the blast, the caster's own included; a Land Bridge wrecks any building whose ground it changes, whoever owns it. The AI avoids bolting its own units (above).

## Warriors, the Lookout Tower and the mixed rival (stage 8)

**Names (stage 9c).** The player sees the Spearbearer as the **Shieldbearer** (it carries a sword and shield in the v5 art) and the Spear Lodge as the **War Lodge**. Only the shown names changed. The code keeps its ids (`ROLE_SPEAR`, `BT_SPEAR`, `SPEAR_*`, `spearbearer_*` art), and every name the player sees comes from one table, `src/client/names.ts` (`UNIT_NAMES`, `BUILDING_NAMES`). This document uses the shown names.

### The unit table (`src/sim/units.ts`)

Every number lives in one table in `src/sim/units.ts`, one constant per value. Times are ticks (10 a second), ranges are cells, and speeds are per cent of a Kin's walk. Friendly fire is on everywhere: splash, fire and spells hurt anyone in the area, own tribe included.

| Unit | Health | Speed | Attack | Strong against | Weak against |
| --- | --- | --- | --- | --- | --- |
| Shieldbearer | 200 | 100% | melee, 12 every 1 s | Shades, Truthsingers, Emberthrowers caught up close | Emberthrower groups, Truthsingers chanting |
| Emberthrower | 150 | 90% | fireball, range 6, every 2.5 s: 18 to the target, 8 splash within 1 cell, ×3 to buildings; 4-damage swat at melee | buildings, clumps of Shieldbearers | Shieldbearers that reach it |
| Truthsinger | 120 | 90% | chant within 4 cells; 4-damage staff swat at melee | Shieldbearers, enemy Kin | Emberthrowers, Shades |
| Shade | 120 | 110% | melee, 10 every 1 s; sabotage | buildings left unguarded, Emberthrowers | Shieldbearers, towers |

- **Emberthrower:**
  - The fireball leaves the hand on the throw sheet's release frame (tick 9 of the throw).
  - It flies for 8 ticks (`FIREBALL_FLIGHT_TICKS`) to where the target stood, so a target that moves away is missed.
  - It lands for 18 on whatever is within 0.7 cells of the spot, and 8 splash within 1.5 grid steps (one cell all round), own units included.
  - Buildings take triple damage and catch fire: 10 more over 3 s.
  - A tree hit burns for 4 s and becomes a stump. Its fire doesn't spread.
  - When an enemy closes to melee range it steps back once, then swats.
- **Truthsinger:** chants at enemies within 4 cells (`CHANT_RANGE`).
  - Enemy warriors there stand entranced and don't attack while she chants. The Spiritcaller is immune.
  - She converts one enemy at a time: Kin and Wanderers after 4 s, Shieldbearers and Shades after 8 s. Emberthrowers, Truthsingers and the Spiritcaller can't be converted.
  - A converted unit keeps its health and joins her tribe (event `converted` with `chant`; stats `kinWon`/`unitsTaken`).
  - Any damage hushes her for 2 s, which frees the entranced.
  - Two enemy Truthsingers in range of each other cancel each other's chant, and fall back on the staff.
  - Kin don't flee from Truthsingers, only from armed warriors.
- **Shade:** hidden from the enemy (`canSee` in `combat.ts`) unless:
  - it is within 2 cells of an enemy unit,
  - it is attacking or sabotaging, or was revealed in the last 3 s,
  - or it is within 6 cells of an enemy tower or Truthsinger.

  Hidden is a sim fact. Auto-targeting, the AI and the player's view all skip hidden enemies. The owner sees their own Shades half transparent.

  Sabotage: ordered onto an enemy building, a Shade kneels at the wall for 6 s, then the building burns for 50% of its full health over 10 s.
- **Targeting (every warrior):**
  - Closest first, ties to the lowest id, as before.
  - Within the same range band (2 cells, `TARGET_BAND`) a unit prefers the types it is strong against.
  - Ranged units take the closest target they can see within their range, not just melee range.
  - Guarding Emberthrowers hold their post rather than run in after a target.
- **Groups move together.** Units given one move order (within 12 cells of each other) walk at the slowest member's pace and spread into a loose formation at the far end: warriors in front, ranged units behind, facing the way they walked.

### The Lookout Tower

- **Going in:**
  - One unit fits inside a finished tower: right-click the tower with a warrior selected (an Emberthrower first, else a Shieldbearer).
  - It walks to the door, climbs in (`KIN_TOWER`), and is drawn standing on the platform.
- **From the tower:**
  - It sees 10 cells and reveals Shades in that range.
  - An Emberthrower gets +3 range.
  - A Shieldbearer throws a short blade at range 5 for 8 every 2 s (a spear until stage 9c; the numbers are the same).
- **Safety:** the unit can't be hit until the tower falls. Then it drops out with half its health.
- **Getting out:** right-click open ground, or press the Exit button in the tower's panel (or the selection panel).

### The rival's mixed army (`src/ai/rival.ts`)

- **Build order:**
  - With a War Lodge: an Ember Lodge, then a Truthsinger Lodge (Normal and Hard), the tower by home, then a Shade Lodge (Hard only).
  - Then a second War Lodge, with huts between, as wood allows.
  - It keeps the tower manned (an Emberthrower first).
- **Army mix:** it trains toward the difficulty's share of each kind. Spear / Ember / Truth / Shade per cent:

  | Difficulty | Spear | Ember | Truth | Shade |
  | --- | --- | --- | --- | --- |
  | Easy | 70 | 30 | 0 | 0 |
  | Normal | 55 | 25 | 20 | 0 |
  | Hard | 45 | 25 | 15 | 15 |
- **Reacting** to the warriors it can see (at least 4):
  - 40% or more Emberthrowers and Shades: 20 points more Shieldbearers.
  - 60% or more Shieldbearers: 20 points more Emberthrowers.
- **Waves (mixed):**
  - Shieldbearers lead.
  - Emberthrowers hold 3 cells behind the front Shieldbearer (a short Guard). They aim at clumps first: an enemy warrior with 3 or more enemies within splash and none of their own. Then at warriors in range, then buildings.
  - Truthsingers walk to the spot with the most enemies within chant range.
  - Shades go separately after the first wave. They raid the enemy building farthest from its home: outlying ones (8 cells or more out) first, skipping any already burning.
- **Seeing:** it never targets, picks a goal or bolts at what it can't see (hidden Shades), or at a unit inside a tower.
- **Bolts:** its Spiritcaller keeps the stage 7 rules and aims at an enemy Truthsinger first when one is in range.
- **Late game (from 40 minutes, `LATE_GAME`):**
  - A wave every 2 minutes (`LATE_WAVE_EVERY`).
  - No home guard: the whole army goes, joined by anyone trained while it is out.
  - No retreat, and the Spiritcaller goes too.
- **Stuck targets:** a member that hasn't moved, struck or hurt its target for several thinks gives the target up. A unit standing at a building's wall counts as reaching it.

### Even starts

- **Homes:** both homes are chosen together (`findHomePair`): the pair whose worse spot scores best, far enough apart. The match RNG then deals them out.
- **Forests:** after the forests grow, each home's trees within 12 steps (`FOREST_FAIR_STEPS`, nearer that home than the other) are counted. Groves are planted on the poorer side until both match (`evenForests` in `trees.ts`).
- **Wanderers:** placed in matched sets (`placeWanderers`). Each set has one size, and each tribe's group stands within 2 cells (`WANDERER_FAIR_SLACK`) of the same distance from its own home. Which tribe is placed first rotates per set.
- **Processing order:**
  - Commands on the same tick are applied with the players taking turns to go first.
  - Hits from both tribes are resolved together at the start of each tick (`prepareCombat`), so neither tribe always strikes first.

### Army control (client)

| Input | Does |
| --- | --- |
| Ctrl+1–9 | Save the selection as a control group (a Ctrl-click on a group tab does the same; on Mac, Cmd works too) |
| 1–9 | Select the group (the dead drop out); press twice within 0.35 s to fly the camera to it |
| Group tabs | Numbered tabs along the bottom of the screen, with each group's count; click to select |
| Double-click | Select every unit of that type on screen |
| Tab / Shift+Tab, Enter | Move the highlight through the types in a mixed selection; Enter (or a click on the type's row) keeps just that type, for orders to it alone |
| Selection panel | A row per type: portrait (cropped from the standing pictures by the art pipeline, `public/assets/portraits/`) and count |
| Shift+right-click | Queue the order after the current ones; queued waypoints show as small markers while selected |
| Right-click own tower | Send a warrior in; Exit button to bring it out |

While building, 1–9 still pick the building type, and with a sculpt tool active 1–3 pick the tool.

## The match flow (stage 7, client)

- **Title screen** over the turning planet: Play, and settings for the rival's difficulty, rival on or off (sandbox), graphics and the world seed (blank for a random one). They are remembered in `localStorage` (`spiritlands.settings`).
- **URL options skip the title:** `?seed=`, `?rival=off`, `?difficulty=easy|normal|hard`, `?quality=low|high` (also any `?debug=`, `?kin=`, `?speed=` or `?autoplay=1`, a debug option where an AI plays the Bison Clan too).
- **Pause:** M (it was P until stage 9) or the II button (above the minimap): Resume, Restart (same seed), Main menu. Esc still cancels the current tool.
- **Speed:** F or the 1x/2x button. `?speed=` still sets any speed.
- **Keys:** H flies home, C selects the Spiritcaller (it was H), L shows paths (it was P, then O).
- **Alerts:** "The Heron Clan is coming" when a wave sets off, and "Your village is under attack" when enemy warriors come within 15 cells of one of our buildings (at most every 25 s). Each flashes the screen edge red, pings the minimap and shows a banner; clicking the banner flies there.
- **End screen:** Victory, Defeat or a draw, the match time and both tribes' stats, with Play again (a new seed) and Main menu.
- **Tribe markers:** a soft ellipse in the tribe colour under every tribe unit, faint close up and stronger and wider zoomed out (`TRIBE_MARKER_*` in `entityView.ts`, shown on `?debug=anims`). Selection rings draw on top. Minimap dots use the same colours.

## The Spiritcaller, mana and spells

All numbers are in `src/sim/spirit.ts`.

- **The Spiritcaller** is a Kin-type unit with `role` = caller: 300 HP (Kin and Wanderers have 100). On death she lies dead for 1.6 s, then respawns at the Spirit Circle 30 s later at full health.
- **Mana** is an integer in hundredths, capped at 1000 (100,000 hundredths). Income per second is 0.5, plus 0.1 per Kin, plus 0.3 per praying Kin, added each tick through a remainder so nothing is lost to rounding. Mana starts at 0.
- **Prayer:** the `Pray` command sends Kin to free spots around the Spirit Circle, where they kneel until given another order.
- **Casting:** `CastSpell` makes her walk into range, then cast for 16 ticks (1.6 s). The spell is released on tick 6, and mana is paid then. The client's cast sheet reaches its release frame on that tick. With too little mana it fizzles and costs nothing. Charges are how many casts the mana covers, up to each spell's limit.

| Spell | Cost | Range (cells) | Charges | Effect |
| --- | --- | --- | --- | --- |
| Spirit Bolt | 50 | 12 | 4 | The orb flies for 5 ticks. Up to 60 damage within 2 cells, less toward the edge; units are thrown 2–3 cells away over 6 ticks. |
| Land Bridge | 120 | 15 | 2 | A 2-wide strip from the shore toward the target rolls out over 2 s and rises to 2 steps above sea level (about 3 s in all). It never lowers land. |

- **Wanderers** have no tribe. 24 are placed in groups of 3–6, at least 25 cells from any tribe. They wander at half speed. If a Spiritcaller stays within 4 cells of one for 3 s, it joins her tribe and walks home.

## The spell book (stage 9)

Every spell number is a constant in `src/sim/spells.ts` (which imports nothing else from the sim); `SPELLS` is the table the client, the AI and the tests read. Times are at 10 ticks a second; ranges and radii are in cells; a "step" is 4 height units.

| Spell | Key | Tier | Cost | Range | Charges | Effect |
| --- | --- | --- | --- | --- | --- | --- |
| Spirit Bolt | Q | 1 | 50 | 12 | 4 | The orb flies 5 ticks; up to 60 damage within 2 cells (half at the edge); units thrown 2–3 cells. |
| Stinging Swarm | W | 1 | 80 | 12 | 3 | A 3-cell cloud for 8 s. Units inside panic (drop their work, can't fight, run 2 cells past the edge, and keep panicking 1 s after leaving), taking 2 damage a second. Kin in lodges in the cloud spill out and run. |
| Land Bridge | E | 1 | 120 | 15 | 2 | As stage 5: a 2-wide strip rolls out over 2 s and rises to 2 steps above sea level; it never lowers land. |
| Level Ground | R | 2 | 100 | 12 | 3 | Flattens 4 cells round the target to the centre's height over 2 s (never below sea level unless the centre is). |
| Sky Spear | T | 2 | 150 | 14 | 2 | Strikes 0.5 s after the release: 120 damage to the unit at the spot (within 0.7 cells), 40 to everyone within 1.5 cells; a building there burns for 150 over 8 s; trees there burn to stumps. |
| Spirit Ward | Y | 2 | 150 | 10 | 2 | Own units within 3 cells (the caster too) are warded for 15 s: half damage, can't be converted, entranced or hushed. |
| Whirlwind | U | 3 | 250 | 12 | 1 | Wanders 6 s, a step every 4 ticks, toward points the match RNG picks at the cast (within 5 cells of the last). Units it touches (within 1.5 cells) take 30 and are thrown 4–6 cells; it uproots trees and wrecks buildings it crosses. |
| Sinking Mire | I | 3 | 200 | 12 | 1 | 3 cells of mire for 60 s. A unit that steps in (not a Spiritcaller) sinks and dies over 2 s; paths avoid it; buildings on it sink and are wrecked. |
| Earthshake | O | 3 | 300 | 12 | 1 | 3 s over 6 cells: the ground breaks into 5 seeded plates and drops 1–2 steps (the cracks between plates the most); coasts flood, buildings in the area are wrecked, units are knocked down for 2 s. |
| Fire Mountain | P | 4 | 600 | 14 | 1 | A cone 3 cells round rises 6 steps over 4 s; lava then runs down the 3 steepest channels, a point every 5 ticks (up to 14), for 20 s, killing units and burning buildings (their whole health over 5 s), then cools to rock. Nothing can be built on rock until its height changes. |

- **Tiers:** tier 1 from the start, tier 2 at 25 followers (Kin plus warriors), tier 3 at 45, tier 4 at 70 (`TIER_FOLLOWERS`). `updateTiers` raises a tribe's tier and never lowers it, with a `tierUp` event. `spellUnlocked` in `spellbook.ts` is the one place that decides, so Ancestor Totems can take over later.
- **Casting** is as stage 5: she walks into range, the spell is released (and paid for) on cast tick 6, and with too little mana it fizzles. Charges are how many casts the mana covers, up to the limit.
- **Immunity:** a Spiritcaller is immune to her own spells (only her own). Ward's dome covers her too.
- **Order:** spells released in a tick are queued (`newEffects`) and added after combat in tribe order `(k + tick) % n`, as stage 8 alternates; `updateEffects` runs first in the next tick, so two spells on the same ground apply in cast order.
- **Ground:** `terrain` per graph node holds plain, mire, lava or rock. Terrain changes go through `setHeight`, as sculpting does, so the existing rules wreck buildings and drown units. A building wrecked on ground a spell touched that tick is a `spellWreck`.
- **Events:** `spellRelease`, `spellKill` and `spellWreck` (with the spell), counted per tribe and spell in the stats (`spellCasts`, `spellKills`, `spellWrecks`) and shown on the end screen.
- **Friendly fire:** every spell hurts everyone in its area, own tribe included (apart from the caster).

### The spell bar and keys (client)

- **The bar** (`spellBar.ts`) sits above the land toolbar: a round button per spell in tier order with its icon, key, charge pips and a ring that fills with mana toward the next charge. Locked spells are dimmed with their tier's follower count. A spell that unlocks glows, and the alerts say "Sky Spear awakened".
- **Keys:** Q W E R T Y U I O P in bar order. Shift+R still resets the planet. Keys that moved: train is K (was T), pause is M (was P), show paths is L (was O), turn the build ghost is V (was R); the old Z and X spell keys are gone.
- **Targeting:** a key or click enters targeting: a ring shows the area (and the range round her). It turns red when the target is out of range or the mana doesn't cover it. Left-click casts; right-click or Esc cancels.
- **Tooltips:** name, key, cost, range, charges and a one-line effect.
- **Icons** are drawn in code by `tools/spell-icons.mjs` (a pale turquoise rune with a soft glow on a dark leather disc with a bone rim, 128 px) into `public/assets/icons/`. The old Bolt and Bridge icons are kept as `icon_spirit_bolt_v1.png` and `icon_land_bridge_v1.png`. `?debug=sprites` shows them all.
- **Effects** (`spellShow.ts`, client only, fewer particles on Low): a staff glow and a streak on every cast; the swarm's specks chasing panicking units; Level Ground's dust and stones; Sky Spear's darkened sky, branching lightning, flash and scorch; the Ward's rune dome that flickers on hits; the Whirlwind's funnel and debris; the Mire's bubbles and sinking units; Earthshake's cracks, dust and camera shake by distance; Fire Mountain's rise, smoke, embers, lava glow and red light, cooling to dark rock.

### The rival's spells (`src/ai/rival.ts`)

| Level | Spells it may cast |
| --- | --- |
| Easy | Spirit Bolt |
| Normal | Tiers 1 and 2, and Whirlwind, Mire and Earthshake, at most one tier 3 spell a wave |
| Hard | All ten; Fire Mountain at most once a wave, and it saves its mana for it once it's awake |

- With its wave, in order: Fire Mountain on the enemy building nearest their circle (only if she's within 10 cells of range); Spirit Ward on her wave as the fighting starts; Sky Spear on Truthsingers, then Emberthrowers; Stinging Swarm on enemies fighting her warriors, or on a lodge with 3 or more Kin inside; Earthshake and Whirlwind on clusters of 3 or more enemy buildings; Sky Spear on an enemy building not yet alight; Spirit Bolt on the biggest cluster.
- At home: Sinking Mire in front of an enemy wave coming in, and Level Ground when there's no room left to build.
- **Fairness:** never with any of its own buildings in the area, never with as many of its own units as enemies, and with none of its own units for a spell on buildings.

### Truthsinger changes

- Only a direct hit hushes a Truthsinger; splash (a bolt's blast, a Sky Spear's edge, an ember's splash) doesn't.
- Converting a warrior takes 6 s (it was 8).
- A warded Truthsinger can't be hushed, and warded units can't be converted or entranced.

## Charging and the full spell book (stage 12)

This replaces the stage 9 tiers and "mana pays at release". Where it disagrees with the stage 9 section, this one holds.

- **Charging:**
  - Each spell is charging or not (`SetCharging`: right-click, or Ctrl plus its key).
  - The tribe's income is split equally, in whole hundredths, between charging spells that aren't full, with remainders carried.
  - A spell stores a charge each time its progress reaches its charge cost, up to its maximum. Casting spends a charge at release.
  - Spare income fills a reserve (at most 200), which pours in at double rate when something charges.
  - At the start, Spirit Bolt and Call of Kin charge.
  - No tiers gate anything; `spellUnlocked` returns true, ready for totems.
- **Book:** 16 spells, all numbers in `src/sim/spells.ts`. The table is in the stage 12 build log entry. Night Raptor costs 1100 and Fire Mountain 1200 a charge, so no great spell comes before about 10 minutes on Normal income.
- **Keys:** spells 1–10 are Q–P, and 11–16 are Shift+Q to Shift+Y. The planet reset is F9.
- **Panel:**
  - Buttons grouped by kind (attack, people, land, great), with pips, a fill ring and a glowing rim while charging.
  - A readout of how the income is shared.
  - A shake and a reason when there is no charge.
- **Rival plans:**
  - Easy charges Bolt and Call of Kin.
  - Normal keeps 3–4 charging from spells 1–13, changing at 7, 16 and 26 minutes.
  - Hard adds Ember Rain, and from 10:00 saves for Night Raptor or Fire Mountain.
  - Fairness rules as stage 9.

## Kin clubs, the Campfire and coming-soon buildings (stage 9b)

**Kin carry a club.** Kin are still workers first: when hurt they drop their task and run for home. Running only helps if it gets them away, though. A Kin that is caught while fleeing, cornered by an enemy standing between it and home, or already within four cells of home (`KIN_HOME_STAND`) turns and fights the attacker with its club. Ranged hits and spells always make it flee. The club does 5 damage every 1.2 s, so it is weak, but five Kin together bring down a Shieldbearer. The Kin chases for up to three seconds after losing reach. Then, or once the attacker is dead, it goes back to the tree, building site, prayer spot or campfire it left. Players can also send Kin into battle on purpose with Attack or Attack-move, but not Guard. That makes it a desperate choice, and the rival AI makes it only when it has no warriors left.

**The Campfire** (`src/sim/campfire.ts`) is a small, cheap building, and each tribe may have only one (a site under construction counts). Up to eight Kin can dance on the ring of cells around it. Each dancer gives 0.2 mana per second, two-thirds of what a praying Kin gives, without walking to a shrine. If the fire is wrecked, the dancers stop. The fire also heals: a tribe's resting units (idle or dancing) within three cells of it regain 2 hp per second. Units that are moving or fighting don't heal. That makes the campfire the tribe's place to recover between fights. The rival lights one when it has six huts and keeps two to four of its idle Kin dancing, always leaving enough workers to keep training warriors.

**The Dock and the Balloon Lodge** (stage 11b: no longer coming soon, see "Canoes and balloons" below; this paragraph describes stage 9b) already exist in the building table, but they are switched off ("coming soon"). They can only be placed in a match started with `comingSoon` (the client turns it on with `?debug=stages`); otherwise they are greyed out in the Build menu. The Dock must stand on a shore with its door point in the water (`SPOT_SHORE`); its walk-in door is on the land side. The AI never builds either.

| Constant | Value | Meaning |
|---|---|---|
| `KIN_CLUB_DAMAGE` | 5 | Damage of one Kin club blow |
| `KIN_CLUB_TICKS` / `KIN_CLUB_HIT_TICK` | 12 / 6 | Ticks per swing (1.2 s) / tick within the swing when the blow lands |
| `KIN_FIGHT_BACK_TICKS` | 30 | How long a Kin chases an attacker it has lost reach of (3 s) |
| `KIN_HOME_STAND` | 4 | Within this many cells of home, a Kin stands and fights instead of fleeing |
| `BT_CAMPFIRE` | 2x2, cost 3, hp 150 | One per tribe (`CAMPFIRE_MAX=1`) |
| `CAMPFIRE_SPOTS` | 8 | Dancers per campfire |
| `CAMPFIRE_MANA_PER_DANCER` | 20 hundredths/s | 0.2 mana per second per dancer |
| `CAMPFIRE_HEAL_RANGE` / `CAMPFIRE_HEAL_PER_SECOND` | 3 cells / 2 hp | Healing for resting own units near the fire |
| `BT_DOCK` | 3x3, cost 8, hp 300 | Builds canoes (stage 11b); door point must be water (`SPOT_SHORE=8`) |
| `BT_BALLOON` | 4x2, cost 10, hp 350 | Builds balloons (stage 11b) |
| AI: `CAMPFIRE_HUTS` | 6 | Built huts before the AI lights a campfire |
| AI: `DANCE_MIN_POP` / `DANCERS_MIN` / `DANCERS_MAX` | 8 / 2 / 4 | No dancing below 8 Kin; 2 dancers, plus 1 per 4 extra Kin, up to 4 |
| AI: `KIN_DEFEND_RANGE` / `KIN_DEFEND_REACH` | 8 / 14 cells | With no warriors: enemy this close to home → Kin this close attack |

## Warriors pray and dance (stage 9c)

**Warriors pray and dance.** Any warrior (Shieldbearer, Emberthrower, Truthsinger or Shade) can be sent to the Spirit Circle with Pray, just as Kin are. It walks to a free spot in the prayer ring and kneels until given another order. A praying warrior brings exactly what a praying Kin brings, 0.3 mana per second, but it is not a Kin, so it adds nothing to the 0.1 per Kin. Shieldbearers and Emberthrowers can also dance at the Campfire on the same eight spots, for the same 0.2 mana per second, and rest there to heal like Kin. Any other order ends prayer or dancing. A warrior hit while praying or dancing gets up and fights as an idle warrior guarding that spot, and stays standing there afterwards. Praying trades an army for mana: warriors on their knees aren't guarding anything. The rival never sends warriors to pray or dance. `canPray` (`src/sim/spirit.ts`) and `canDance` (`src/sim/campfire.ts`) say who may.

In the client, right-click your Spirit Circle with units selected to send the ones that can pray, or your Campfire to send the ones that can dance. The Pray button sends the selected Kin and warriors (or every idle Kin if none are selected).

**The rival's reach check (stage 9c).** To decide whether water cuts its army off from a target, the rival now searches the whole land mass (`REACH_STEPS` = 4096). It used to search 160 steps. On maps where the walk between villages is longer than that (seed 30), every wave thought it was cut off and turned back, and the Spiritcaller cast bridges where no water was in the way (seeds 2, 4 and 5). In the exploratory run, seed 32 still reaches the time limit. That is a fair war of attrition: each side's waves die against the other's guard, tower and spells.

## The classic match feel (stage 10)

**Fog of war** (`src/sim/fog.ts`). Each tribe sees the world in three shades: unexplored (never seen), explored (seen before, terrain known, nothing live shown) and visible (in sight now). At the start each tribe has explored 14 cells round its home. Visibility is worked out every 5 ticks. Enemy units, Wanderers too, show only on visible ground. Enemy buildings show greyed, as they were last seen, until the tribe looks again. You can't order an attack on what you can't see, units lose targets that slip into the fog, ranged attacks need a visible target, and spells can only be cast on explored ground. The rival plays by the same rules: it sends a Kin to scout, searches for an enemy it hasn't found, and attacks only what it has seen. The fog is part of the match state and the checksum. `?fog=off` or "Reveal the map" on the title screen turns it off for both tribes.

**Sight.** Kin see 6 cells, warriors 7, the Spiritcaller 9. Buildings see 5, the Spirit Circle 8, a manned Lookout Tower 10. Units inside lodges and towers see nothing themselves.

**High ground.** Height pays. A unit or building standing above the ground round it sees 1 cell farther per 2 height steps (up to +3). Fireballs, tower throws and spells reach 1 cell farther per 2 height steps above their target (up to +4). Nothing is gained shooting uphill. Selecting a ranged unit shows a faint ring at its current reach.

**Healing** (`src/sim/healing.ts`). A unit that hasn't been hurt for 10 seconds heals 1 health a second. The Spiritcaller heals 5 a second within 6 cells of her own Spirit Circle. The rival sends hers home below 30% health and back out above 80% (until the 40-minute late game, when she stays out). This adds to the Campfire's healing.

**Plots and levelling.** A building is placed as a plot: a chalky patch with stakes, an outline and a ghost of the building. If the ground under it is flat, builders start hauling wood at once. If not, up to four builders level it by jumping. Each picks the footprint point furthest from the target height that no one else has claimed, jumps for 7 ticks, and on landing moves that point one height step toward the target (dust, a thump and a ripple). Building starts only when every point is level. While it is being levelled the plot can be walked across; once level it turns solid. The rival picks the spot needing the fewest jumps among its first 6 valid ones.

**Walkways.** Every building keeps one clear grid point all round its footprint from every other building, the Campfire and the Spirit Circle included, so there is always a lane between them ("Needs space to walk round"). Trees may stand in the lane.

**Training lines** (`src/sim/trainline.ts`). Right-click a unit lodge with Kin selected and they queue in a line that starts at the door and wraps round the building outside its walkway, each on its own point facing the door, up to 12. The front Kin goes in as soon as the lodge is free and comes out as a warrior (since stage 14a training costs no wood; before, it waited at the door with a log over its head until the tribe had the wood). A full line turns new Kin away. Any other order takes a Kin out of the line and the rest step up. Wrecking the lodge breaks up the line. The lodge panel's "Send a Kin" button (K) sends the nearest free Kin; the rival trains the same way.

**New orders** (`src/sim/orders.ts`). *Guard Spiritcaller* (X): warriors keep in a loose ring round her and fight anything that comes within 6 cells of her, then come back; guards show a shield while she is selected. The rival gives its Spiritcaller one Shieldbearer escort on waves of 8 or more. *Patrol* (Z, then click 2–8 points; Enter or click the first point to finish): units walk the loop for ever, fighting what they meet like an attack-move. *Stand Ground* (S): a stance kept through other orders; the unit fights only what is already in its reach and never chases. At the Campfire, dancers step slowly round the ring together.

**Keys.** `,` jumps the camera to the next idle Kin; `.` selects the warriors on screen, `Shift+.` all warriors.

**Endgame rules.** A tribe with fewer than 4 Kin sends none out to gather; two lodges with one Kin each pool them so they can breed; and the rival places no new site with no Kin left. These stop beaten tribes dragging matches past the time limit.

## Look and feel (stage 11)

**Unit spacing** (`src/sim/spacing.ts`). Every unit has a body: 0.35 cell, the Spiritcaller 0.4. Once a tick, after everyone has moved, overlapping bodies are pushed apart in integer steps, found through a spatial hash on the walking graph. Units in a training line, praying, dancing, levelling, building or chopping are anchors: they push others but are never moved. Walkers side-step what is ahead of them (passing right shoulder to right shoulder) and, on their last leg, stop at a taken spot, so a crowd sent to one point ends in a ring round it. A push never takes a unit somewhere it couldn't walk. No new state; it is covered by the checksum.

**Night you can see in** (client). A moon rides opposite the sun and lights the night side blue-silver; the night ambient is raised but still reads as night. Sprites get a faint moonlit rim on their top and sides. Markers and rings glow softly instead of shining solid. Fires, lit doorways, fireballs and spells light warm pools on the ground and on sprites (the effects lights). The settings menu's "Night brightness" slider (remembered; the middle is the default) moves the moonlight and night ambient, and darker nights make the warm lights a little stronger.

**Plots and foundations.** A plot and the build ghost line up with the picture and turn with the camera, sized to cover the footprint; the green/red placement check stays on the grid. A finished building sits on an earthy foundation that stays inside its walkway: worn earth for lodges, a round one for the Truthsinger Lodge and the Spirit Circle, an ash ring for the Campfire, a muddy bank for the Dock (`FOUNDATIONS` in `src/client/entityView.ts` turns them off). The bottom rows of each picture fade into it.

**Buildings you can't see through.** Each building picture is split into a ground part and an upright part by an ellipse per picture (`ground` in `art/manifest.json`, as fractions of the frame; tuned on `?debug=stages`, which walks three Kin round every finished building). The upright part writes depth as if it stood up from the building's base line, so units behind it are hidden pixel by pixel and units in front aren't cut, at every camera turn; the ground part lies flat. Units write depth from their feet. Own units hidden behind a building still get their silhouette.

**Effects** (`src/client/fx/`, client only). GPU particles moved in the shader (alpha and additive pools), ribbon trails, ground marks that follow the terrain, a pool of point lights (the brightest 8 on High, 4 on Low are real; the rest become ground glows), heat haze and shockwaves on High, and tuned bloom. Emberthrowers' hands burn; a throw draws the fire into one hand. Every spell has a wind-up, a release, its effect and an aftermath. Hits flash, deaths raise dust, chants and conversions glow, burning buildings have layered fire, and water splashes. Effects never touch the sim: a test plays a battle with every spell with and without them and compares checksums. `?debug=fx` has the panel. The budget is in the build log (stage 11).

**Interface** (`src/client/ui/`). One themed interface drawn in code: carved dark wood with bone inlay, turquoise spirit light for anything live, soft gold for costs and titles; Cinzel and Alegreya Sans (OFL, in `public/fonts/`). Eight docks scaled together by `hudScale` (0.78 at 720p, 1 at 1080p, 1.17 at 1440p) with a no-overlap test. Settings (quality, camera shake, night brightness, volumes) are remembered in `spiritlands.client`. J prays.

## Canoes and balloons (stage 11b)

**Vehicles** (`src/sim/vehicles.ts`). Two new entity kinds carry units: the canoe (`KIND_CANOE`) over water and the balloon (`KIND_BALLOON`) over anything. A finished Dock builds canoes and a finished Balloon Lodge builds balloons. Building one queues like training a warrior and takes the wood when it starts. A new canoe waits on the water at the Dock's pier; a new balloon rests on the ground beside its lodge. The Dock's pier must open onto at least 8 connected water points, not a one-cell pit.

| | Canoe | Balloon |
|---|---|---|
| Built at | Dock | Balloon Lodge |
| Cost, time | 4 wood, 20 s | 6 wood, 25 s |
| Most a tribe (queued ones count) | 4 | 3 |
| Health | 250 | 150 |
| Seats | 6 | 4 |
| Speed | 1.3× a Kin | 1.5× a Kin |
| Sight | 8 | 10 |
| Moves | A* over water only | straight line over anything, across cube faces |
| At 0 health | sinks over 3 s; passengers go into the water at once | falls over 2.5 s; passengers land with 30 damage, or in water |

**Orders** (all through the command queue).
- `Board` walks units to the nearest land point and climbs them in while seats remain.
- `MoveVehicle` sails or flies. A vehicle needs a passenger to move.
- `Unload` takes all passengers off, or a chosen few.
  - A canoe makes for the nearest shore, or toward a given point.
  - A balloon flies there, then lowers for 2 s. With no free land under it, it says "Nowhere to land" and stays up.
- `BuildVehicle` queues a canoe or balloon at its building.

Units aboard (`KIN_ABOARD`) can't act, be ordered, be targeted, heal or see.

**Damage.**
- Canoes are hit like buildings: by fireballs, spells, tower spears, and melee from the shore beside them.
- Balloons are hit only by ranged attacks aimed at them and by area spells they are in. Melee and fireball splash never hit a balloon.
- Whirlwind wrecks any vehicle it touches; Earthquake wrecks canoes.
- Deaths in the water count for the tribe that last hit the vehicle.

**The water rule.** A unit put into the water from a vehicle climbs out if land is within one step. Otherwise it drowns after 2 s, unless land appears within a step in that time (a Land Bridge). Units the ground sinks under still wade to land and never drown, as before.

**Stats.** Canoes and balloons built and lost, and units carried ashore, are counted in the match stats and the checksum, and shown on the end screen.

**The client.**
- **Canoe:** lies on the water and turns to its heading. It bobs, and the passengers sit in a row and paddle, leaving a wake. A sinking canoe tilts and slides under, and its passengers are thrown out.
- **Units in deep water:** shown as a bobbing head and shoulders until they climb out or drown.
- **Balloon:** its height follows the sim (`Vehicle.alt`, full height about 6 Kin heights), with a shadow on the ground under it. It sways, and its burner glows. It lowers to unload; when falling it spins, smokes and crashes.
  - Balloons are drawn after every ground sprite, so nothing on the ground covers them.
- **Controls:**
  - Select units and right-click one of your vehicles to board.
  - Select a vehicle and right-click to sail or fly. Right-click land with a canoe selected to unload it.
  - U unloads everyone. Clicking a passenger's portrait unloads just that one.
  - Each order has its own cursor.
- **Alerts:** "Our canoe is sinking!", "Our balloon is falling!" and "Nowhere to land".

**The rival.**
- **Easy** builds neither.
- **Normal** checks once a minute whether its target can be walked to. Water in the way, or a walk more than 3 times the straight line, counts as cut off.
  - After one wave has gone the old way, if the target is still across water, it builds a Dock on the shore nearest the target and canoes to carry the next wave.
  - The wave boards in loads of up to 6, lands near the target and attacks; one rower in each canoe paddles home.
  - The Dock waits for that first wave on purpose. Building it earlier cost the economy and tipped the balance.
- **Hard** does the same. After its third wave it also builds a Balloon Lodge and keeps 2 balloons.
  - A balloon carries 2–4 raiders (Shades first, then Emberthrowers, then Spearbearers) and drops them at the door of the known enemy building farthest from the enemy's known towers.

**Wanderers drink.** A Wanderer group whose home is within 6 cells of water sometimes goes to drink: 1 wander step in 5, a seeded roll. The Wanderer walks to the shore, crouches and drinks for 4 s, then goes back to its group. Being converted, thrown or panicked cuts the drink short.

**New unit art and animation (client).**
- The v5 Truthsinger, Shade and Wanderer replace the v4 art.
  - The Truthsinger reads from his book to convert, with a page glow and glyphs drifting to the target, and punches.
  - The Shade walks and crouches hidden, and its sabotage lasts the full 6 s, ending in the building catching fire.
  - The Wanderer squashes as it turns round and tilts back when hit, as it has no turn or hurt sheets.
- Emberthrowers have a real dance, with embers from their hands.
- The Shieldbearer has a new sword strike, timed to the hit.
- The War Lodge is drawn from the new picture.

## Modelled buildings (stages 11g–11i)

Client only. Every building is a real low-poly 3D model, built in code from a kit of parts, textured with Elliott's v7 art and drawn with a pixel-art look. This section replaces the 11c (relief), 11e (four views), 11f (baked shapes) and 11g (Lodge trial) building sections. That code, its settings and its assets were removed in 11h; Elliott's paintings in `art/raw/` stay, unused except as references.

- **Size rule:** every door opening is exactly one Kin tall (0.60 steps) at the sim's door node, and each building is sized from its door. Sim footprints are unchanged; buildings fill less of them.

  | Building | Width | Height |
  | --- | --- | --- |
  | Lodge | 2.07 at the eaves | 1.70 |
  | Truthsinger Lodge | 2.04 | 1.52 |
  | Ember Lodge | 1.44 square | 1.28 |
  | War Lodge | 3.9 × 1.9 | 1.64 |
  | Shade Lodge | 2.1 | 2.05 |
  | Tower | – | deck 1.30, top 2.72 |
  | Dock | – | 1.38 |
  | Balloon Lodge | 2.64 × 1.44 deck | 1.55 |
  | Spirit Circle | stones at radius 1.6 | 1.82 |
  | Campfire | – | 0.49 |

- **Textures** (`tools/art7.mjs`, the last step of `npm run art`):
  - The 34 files in `art/raw/v7/` become seamless tiles (128²) and trimmed decals in `public/assets/buildings7/`, with `textures.json`.
  - Everything is palette-matched to 48 colours from the v6 art.
  - Glow maps (windows, lanterns, clay_hot cracks, the cyan spirit art) and tribe masks (grey key, tint × v/214) come with them.
  - Window and lantern are sharpened before the palette step. Feathers get a dark rim and a lighter spine (11i).
- **Kit** (`src/client/model/kit.ts`):
  - Seeded, deterministic builders for logs, stones, posts, beams, rope, skirts, bands, cloth, decals, feathers, lathes, boxes, hip and gable roofs and more.
  - Units are grid steps. +z is the door side, the origin is the footprint centre, and +x runs across (up × front; no mirroring).
  - UVs are in steps, at a fixed 213 texels a step (one Kin sprite pixel).
  - Each vertex carries a texture slot and mode, sway, outline group, shell normal, part index and assembly order.
- **Models:** one file per building in `src/client/model/buildings/` (the Lodge is `lodge.ts`), listed in `registry.ts`. Each gives solid, feathers and cloth geometry, parts (with order and what they rest on), anchors (door, door node, lanterns, windows, smoke, fire, extras) and size.
  - **Tower:** the manning unit stands on `extra.stand`.
  - **Dock:** the shed door faces inland, and the slipway and model canoe face the sim's shore side. The model canoe hides while a real canoe waits.
  - **Balloon Lodge:** the deck balloon hides while a built balloon waits in front of the ramp.
  - **Spirit Circle:** it stays inside the prayer ring.
- **Pixel look** (`pixelLook.ts`):
  - nearest texels, with mipmaps only far away;
  - light in 4 steps with soft edges, keeping the light mix, moon rim, pools and sun shadows;
  - a 1 px outline from model depth and shell normals, colour × 0.35, at High only, hidden behind sprites;
  - cloth sways and the balloon breathes;
  - procedural twisted rope, a stepped bark bump and per-log tint (11i).
- **In the game** (`lodgeView.ts`, `buildingLife.ts`, `light.ts`, `portraits.ts`):
  - **Instancing:** one InstancedMesh per type per mesh kind, with per-instance tint, progress, burn, charred and highlight.
  - **Far version:** beyond 55 cells, a thinner version (every other stone and feather) in one draw call per type.
  - **Sites:** they assemble bottom up by each vertex's assembly order, over a plain plot mark.
  - **Burning, charred and collapse:** burning darkens toward charcoal with glowing edges; charred sinks the roof; collapse drops the parts in order with dust over 4 s.
  - **Effects:** smoke, fire and light pools sit on each model's anchors.
  - **Portraits and ghost:** the portraits in the Build menu and the panels are small renders made at load. The placement ghost is the model, see-through, tinted green or red.
- **Debug:** `?debug=model&building=<id>` shows any model beside its v6 painting, with a Kin, a turntable and the toggles. `?debug=textures` shows every texture.

## Rounded, lit units (stage 11d)

Client only; the sim does not know about any of this. It uses no new art: every unit frame is rounded using a depth map made from Elliott's own sheets.

- **Depth strips** (`tools/art3d.mjs`, run by `npm run art`):
  - Every unit sheet and still has a greyscale strip, `public/assets/depth/units/<id>.png`, with a copy in `art/depth/units/`.
  - The strip has one cell per frame, about 1/3 of the frame size, in the sheet's frame order. It is listed as `depth` in `atlas.json` (white = near, stored as depth / 1.2, 0 outside the figure).
  - **How a cell is made:**
    1. Bulge: sqrt(edge distance / its 98th percentile).
    2. Add painted detail: a 2 px blur minus a 10 px blur of the brightness.
    3. Combine as clamp(0.9 · bulge + 0.6 · detail, 0, 1.2), then blur by 1/120 of the frame height.
  - Only specks smaller than 2% of the largest piece are dropped, so a flung shield or blade keeps its own depth.
  - **Hand-made override:** put a strip at `art/raw/depth/units/<id>.png`, laid out like the generated one (white near, any size, same frame order), and `npm run art` uses it in place of the computed cells. It is still cut to the figure's outline. None exist yet; BUILD_LOG stage 11d lists the sheets that would gain most.
- **Relief** (`src/client/relief/unit*.ts`):
  - While Unit relief is on, every unit frame (corpses and units in canoes and balloons too) is drawn as a grid pushed toward the camera by depth × `UNIT_RELIEF` (0.17) of the frame height. The texture position never moves.
  - Grid sizes: 40×40 under 16 units from the camera, 16×16 under 60, and a flat quad beyond. Low quality brings the steps closer (× 0.6). Neighbouring steps cross-fade with a dither.
  - Each step is one instanced draw call.
  - Everything the flat sprite does is kept: lean, mirror, poses and ragdoll, cross-fades, opacity and the Shade shimmer, tribe colours, flash, grey, highlight, haze and rings.
  - Pixels still take the depth at the unit's feet, so buildings and silhouettes hide units exactly as before.
- **Light:** the 11c light (sun, moon, ambient, spell flash and doorway pools) falls on the relief normal.
  - Result = flat colour + picture × (light on relief − light on flat picture) × `UNIT_LIGHT_MIX` (0.5).
  - This is the "picture × mix(1, lighting, 0.5)" idea in a form that does not wash out under a low sun.
  - The moonlit rim is kept, and mirroring flips the normal's sideways part.
- **Shadows:** while relief is on, units add their true outline to the 11c sun shadow map, in every building look. In the shadow pass each unit stands upright facing the sun. The soft blob under a unit drops to 0.45 strength while real shadows are drawn.
- **Switch:**
  - Settings > Unit relief (remembered, on by default).
  - `?unitrelief=0` for one visit.
  - The debug HUD has a toggle, an amount slider and a near/mid/far count.
  - Console: `window.spirit.unitRelief`.
- **Debug pages:**
  - `?debug=anims` shows each sheet's depth strip with the current frame outlined. T opens the relief turntable with a circling light; `,` and `.` change the role.
  - `?debug=unitrelief`: every role in front of a Lodge.
  - `?debug=perfunits`: the 300-unit battle, timed by `node scripts/perfunits.cjs`.
  - `node scripts/unitmatch.cjs`: the relief-against-flat match check.

## Four tribes and online matches (stage 13)

### Up to four tribes (`src/sim/tribes.ts`)
- `createMatch(seed, { tribes: [{ colour, ai }, ...] })` makes 2 to 4 tribes. The old
  `rival: true` shorthand still makes the 2-tribe match: tribe 0 the human (Red, Bison
  Clan), tribe 1 the AI (Blue, Heron Clan), and plays exactly as before.
- **Colours:** 0 Blue (Heron Clan), 1 Red (Bison Clan), 2 Yellow (Owl Clan), 3 Green
  (Serpent Clan). The sim and AI never read a colour; it is only drawn and hashed.
  Offline and in lobbies, slot k has colour k unless a player picks another.
- **Homes:** chosen from candidate spots so that the closest pair is as far apart as
  possible (by chord across the planet), on fair ground, then dealt to the tribes in an
  order the match RNG picks. 3 tribes sit 46–68% of the widest chord apart, 4 tribes 39–54%.
- **Rules between tribes:** every other tribe is an enemy (no teams). A tribe is out
  when it has no Kin, units or standing buildings left; the last tribe standing wins.
- **Command order:** each tick's commands are sorted by player, starting from a player
  that rotates with the tick (`orderCommands`), so no slot always acts first.
  Commands from players that aren't tribes of the match are dropped.

### The AI with several enemies (`src/ai/rival.ts`)
- `targetTribe`: the tribe that attacked it within the last 3 minutes, else the nearest
  tribe it knows (by walking distance from home, water steps counting double), else -1.
  Late in a 3–4 tribe match, a tribe down to 2 or fewer known buildings is finished first.
- Waves, raids, spells and Fire Mountain go for the target's things first. The target is
  held while a wave is out, so "The Owl Clan is coming" names the right clan.
- With 3–4 tribes each AI thinks on its own tick of the 2-second cycle.
- Balance (Normal): 2 tribes, seeds 1–20: Bison 11, Heron 9, all within 60 min.
  4 AIs, seeds 1–12: wins by slot 4/3/2/3, all within 90 min (longest 79:32).

### Lobbies (client, `src/client/lobby/`)
- The title has **Single player** and **Play online**. Single player opens an offline
  lobby: up to 3 AI tribes, each with a difficulty and colour, plus seed, reveal map and speed.
- **Play online:** your name (remembered), **Create lobby** or **Join** with a 5-letter
  code. An invite link `…/spiritlands/?join=CODE` goes straight to that lobby.
- In a lobby: the code in large letters, Copy code / Copy invite link, the 4 slots
  (open, human, AI with difficulty, closed), colours, pings, ready ticks, chat. The host
  sets the slots and settings, can kick, and presses Start when everyone is ready; the
  relay counts 3-2-1.

### The relay (`server/relay/`, docs/RELAY.md)
- A Cloudflare Worker plus one Durable Object per lobby, on the free plan. It holds the
  lobby, stamps each command with the sender's player, and is the match clock: it sends
  one turn every 100 ms (50 ms at speed 2) carrying that tick's commands.
- Safety: messages over 4 KB or more than 30 a second are dropped (3 seconds of flooding
  closes the socket); every command is checked with the sim's own `validCommand`;
  a game whose build or protocol differs from the lobby's is refused with a clear message.
- Lobbies close after 10 minutes with nobody connected, or 4 hours after they were made.

### The networked match (`src/net/`)
- **Lockstep:** every client runs the same sim and applies turn T's commands on tick T.
  Your orders go to the relay and come back in a later turn (about 0.1–0.2 s on a good
  connection). A small jitter buffer (0–2 turns) smooths uneven arrival; a client that
  falls behind catches up several ticks a frame.
- **AI tribes online:** every client runs the AIs (they're deterministic); only the host
  sends their commands.
- **Desync check:** every 10 ticks each client sends a checksum in six sections (planet,
  entities, tribes, fog, missiles, rng). If they differ, everyone sees the desync screen,
  can save a report (JSON) and go back to the lobby; `npm run replay <report>` finds the
  first tick and section that differ.
- **Pause:** 3 pauses per player, up to 60 s each; the banner shows who paused.
- **Dropped players:** after 30 s without a connection an AI takes over that tribe.
  Coming back with the same browser (the rejoin token is
  kept per lobby) replays the match to the current tick and hands the tribe back.
  **Leave match** gives the tribe to the AI for good.
- **Spectators:** joining a running match offers **Watch**: the whole map revealed, no
  orders, the players panel shown. Defeated players become spectators.
- **In the match:** players panel (colour, clan, name, AI/human, ping, status), chat
  (Enter), notes such as "Red (Bison Clan) lost connection", the end screen for up to 4
  tribes, and **Back to lobby** for a rematch.

## Settlements, land and 3D vehicles (stage 14a)

### Training costs no wood
Training a warrior costs only the Kin and time: Shieldbearer and Shade 12 s, Emberthrower and Truthsinger 16 s (`trainWood` is 0 for every type; the field stays). Wood now goes only to buildings, canoes and balloons, and the rival no longer budgets wood for training. A lodge wrecked mid-training lets the Kin inside out at its door, unharmed (`trainCancelled`). Armies grew by about a third by 30 minutes, not double, so the times were not lengthened.

### Land (`src/sim/territory.ts`)
| Source | Land round it (walking-graph cells) |
|---|---|
| Spirit Circle | 12 |
| finished Lookout Tower (Watchtower) | 10, wherever it stands |
| other finished building standing in the tribe's land | 5 |
| Campfire, a site, a wrecked building | none |

- Land spreads over the walking graph, so a building cut off from the rest of the land gives none. Points in two tribes' land belong to nobody.
- It is derived from the finished buildings (which are in the checksum), cached per match and rebuilt only when the list of sources changes, so a rejoin replay rebuilds the same land.
- **Placement:** every footprint point must be in your land (`SPOT_TERRITORY`, "Outside your land: build a Watchtower here first"). No type may touch another tribe's land (`SPOT_ENEMY_LAND`). Towers and Campfires may go anywhere explored (`SPOT_UNEXPLORED` otherwise), which is how a tribe expands.
- **The rival** puts up an outpost tower 13–28 steps out when it has no room at home, when its forest runs low, or when it needs a shore for a Dock, and builds there once the tower is finished. It waits 60 s between outposts, and builders go only to sites on their own land mass.
- **Client:** borders show in Build mode (soft line and tint in your colour; enemy land you have seen in their colour, hatched), or always with the setting "Show land borders: Always". Faint borders show on the minimap. They are drawn in the terrain shader from one texture, rebuilt only when the land, the viewer or the explored ground changes.

### Placing buildings (`src/sim/placement.ts`, `src/client/buildTool.ts`)
- **Snapping:** `snapSpot` keeps the hovered spot if it is fine, or slides it one point to share a walkway lane with a neighbour. Otherwise it takes the best fine spot within 2 steps, also on the neighbouring face at a seam. A faint ring shows where the mouse really is.
- **Turning:** V or Shift+wheel turns the ghost (plain wheel still zooms). The default facing turns the door toward the Spirit Circle, and a Dock's pier toward the water.
- **Feedback:** each footprint and walkway cell shows green or red, with a faint fill where builders must level. A red reason shows above the ghost (texts in `src/client/placementText.ts`; enemy land names the clan).
- **Shift+click** places and keeps the tool; Esc or right-click leaves.
- **Footprints still stay on one face.** Crossing a cube seam would change the footprint shape at the 8 corners, the model placement, and the door, pier and levelling rules. Snapping across the seam gives most of the benefit.
- Lodges that fit within 12 cells of the circle (seeds 1–5): before 16/18/12/19/9, after 16/18/12/21/9.

### Docks
A Dock's front row may stand on posts on water at most one height step under the sea; builders level only the land part. A too-steep shore gives `SPOT_CLIFF` ("The shore is too steep here"). Trees under a Dock are felled when it is placed, their logs going to the site. A Dock now fits at 94.6% of 500 coastal points on seeds 1–5 (0% before); with the land rule as well, 78%, the rest needing a tower first.

### Trodden paths (client only, `src/client/troddenPaths.ts`)
Packed-earth paths, one cell wide, run from each finished building's door to the paths round the Spirit Circle. They are rebuilt when a building is finished or wrecked or the ground changes, never touch match state, and the setting "Paths: On/Off" hides them.

### Canoes and balloons as 3D models (`src/client/model/vehicles/`)
The canoe and the balloon are now low-poly models made with the building kit (v7 atlas, pixel look, outline, lighting, shadow, tribe colour). They replace the 11b pictures completely: the pictures, their atlas entries and their drawing code are gone, and there is no setting to bring them back. Elliott's paintings are kept in `public/assets/v6insets/` for the debug page (`?debug=model&building=canoe` or `balloon`).
- **Canoe:** a dugout 3.24 steps long with 6 seats 0.7 Kin apart, decked ends, thwarts, a tribe-colour stripe and carved posts. Sitters stay Kin pictures with their legs hidden by the hull. Paddles stroke on alternate sides, and the hull bobs, pitches and rolls on the waves. Sinking keeps the sim's timing.
- **Balloon:** a woven basket for 4 and a 3-Kin envelope of 12 tribe-colour gores with a rope net, a glowing burner and swaying pennants. It sways, tilts into its speed and flares its burner as it climbs; falling keeps the sim's timing.
- **Speed:** each vehicle type is one instanced mesh, and paddles are placed only within 40 cells. 16 vehicles on screen add about the same script time per frame as the pictures did (within 0.3 ms), plus about 9 draw calls.

## Art and rendering

The client only; none of this touches the sim or its determinism.

- **Art style (stage 5c):** detailed painted art, scaled down smoothly (lanczos with a light sharpen) and drawn with nearest-neighbour magnification so it stays crisp up close. People are about 128 px tall, trees about 256 px, buildings about 320 px wide, terrain textures 1024 px and seamless. `npm run art` (`tools/process-art.mjs`) builds `public/assets/` from `art/raw/` using `art/manifest.json`. Pure tribe red in the art is marked for recolouring per tribe.
- **Animation sheets** (stage 5d; `tools/anim-sheets.mjs`, `src/client/anims.ts`): the v4 8-frame sheets (Kin walk, Kin carrying, chop, pray, Spiritcaller walk and cast, Wanderer walk) are cleaned (background, cell lines, frame numbers), measured, scaled to match the standing picture, anchored at the feet, checked for facing, duplicates and order, colour-matched and timed. Each gets a strip in the atlas and a data file (`public/assets/anims/<id>.json`) with per-frame timing and marks. Walks play by ground covered (one loop is `cycleBodyHeights` of ground, so feet don't slide); the chop plays one cycle per axe stroke of the sim's chop timer (`CHOP_STRIKE_TICKS`), with the hit frame landing on the stroke, chips and a small tree shake; the cast maps the sim's cast timer so its release frame lands on the release tick; prayer eases in, loops and eases out. Changes of animation cross-fade (dithered). No procedural bob is added on top of a sheet. Carrying Kin use `kin_carry_walk` moving and `kin_carry_idle` standing. Animation only reads the sim, so it can't affect determinism.
- **Elliott's v5 art (stage 9b):** the Kin, the Spiritcaller and every building come from `art/raw/v5/`; the rest (Kin carry idle, Wanderer, Truthsinger, Shade, woodpile, trees, textures) stays v4; the Shieldbearer and Emberthrower followed in stage 9c. v5 pictures carry `tribeKey: "blue"` in `art/manifest.json` (v4: `"red"`). The blue key marks royal-blue cloth (hue 208-240) and grows each patch through its shading and dark navy folds, never into turquoise or teal; it stores the blue channel ×1.4 as brightness, so red made from blue keeps its shading. People are about 128 px tall and buildings 320 px wide, as before; footprints didn't change. Buildings keep the shared 55° lean (the tower 40°): the v5 pictures are drawn from high above, and a more upright lean stood their roofs on end.
- **Code-made building stages (stage 9b):** each v5 building has one finished picture. The site is its bottom rows (`SITE_REVEAL`) with corner stakes and the logs brought so far; while building, the picture is revealed bottom-up behind a code scaffold (poles pinned to the picture, two lashed rails), with dust and chips off the rising edge. A fire darkens and desaturates the picture with the 5e flames, smoke and embers; then holes break through it with scorched, glowing edges and it caves in under a puff of dust. The v4 stage pictures are retired but stay in the last row of `?debug=stages` (`&row=N` looks at one row up close).
- **The Campfire** burns live: flickering flames, sparks and smoke over the painted fire, and a warm light that grows at night. Units behind it don't get silhouettes (it is too low to hide them).
- **v5 unit sheets (stage 9b, `src/client/anims.ts`):** a unit that changes direction by more than 90° plays the turn sheet (through its back when walking away); a standing unit whose last walk went up the screen shows its back. Each hit blends in a short hurt play. Thrown units ragdoll in the air for the sim's throw ticks, then play the landing roll. A path step of two height steps or more plays the jump. Kin dance round the Campfire, and the winning tribe's survivors dance at Victory (stage 9c: warriors too; see below). The Spiritcaller kneels to pray at her circle after 10 s idle at home with no orders. She casts tiers 1-2 with `spiritcaller_cast` and tiers 3-4 with `spiritcaller_cast_big`, each released on the sim's release tick; her staff strike and the Kin club have their own attack sheets.
- **v5 warriors (stage 9c):** the Shieldbearer and Emberthrower come from `art/raw/v5/` too (blue key), with the same 9b wiring as the Kin: idle loop, walk, turn over 90° and back frames, hurt, ragdoll and landing on the sim's throw ticks, death, and pray in, loop and out. Both stand at the Kin's height, the Shieldbearer a touch taller (`ROLE_SCALE`: 1.06; the Spiritcaller 1.12).
  - The Shieldbearer's sword strike lands on drawn frame 5 on the sim's hit tick (`HIT_TICK`), with a flash at the blade and a glint off its shield rim (`SHEET_POINTS` in `src/client/entityView.ts`).
  - The Emberthrower's throw releases on drawn frame 5 on the sim's release tick (`EMBER_RELEASE_TICK`). No fireball is drawn: a code fireball gathers in the hand over the wind-up (a glow growing over drawn frames 2-4), leaves on the release and becomes the stage 8 fireball. Standing, a faint ember flickers round its hands.
  - Dancing: the Shieldbearer has its dance sheet, at the Campfire and at Victory. A unit with no dance sheet (the Emberthrower, for now) sways on its idle loop with a small bounce on the beat (`DANCE_STAND_IN`). `emberthrower_dance` is already listed in `OPTIONAL_SHEETS`, so adding it to `art/manifest.json` is all it needs.
  - The Lookout Tower's thrown blade is a short spinning streak of steel with a glint on its edge.
- **Procedural poses** (`src/client/poses.ts`) still animate states without a sheet from the single picture: idle breathing, being thrown, dying, converting and the hit flash.
- **Lodges have stage pictures** (stage 5d): site while levelling and hauling, frame while building, then the finished hut; a fire darkens the hut, then shows the charred picture, which stays a few seconds after the sim removes the lodge. All four share one frame, scale and base point. Each change cross-fades with a dust puff and a gentle settle. Buildings stand straight on the terrain with no pad drawn in code, only a soft contact shadow (`CONTACT_SHADOWS`); the site and frame pictures still carry their painted pad (clearing it chewed the art; see BUILD_LOG stage 5d). `?debug=stages` lays every stage out on the ground.
- **Depth sorting** (stage 5d; stage 11 replaced the building part): sprites are drawn far to near by their base point. Since stage 11 they write depth: units from their feet, buildings per pixel from their ground/upright split (see "Buildings you can't see through" above), so a unit behind a hut is hidden by it and one in front isn't cut by it. Own units hidden behind a building or tree get a faint tribe-coloured silhouette (`SILHOUETTES`).
- **Wood piles** (stage 5e): every pile uses the woodpile picture, 0.6 of a Kin tall when full and a step smaller per log, down to 0.35 at one log (`PILE_HEIGHT_MILLI`). `?debug=scale` shows a Kin, a carrying Kin, each pile, a tree, a stump and the hut side by side.
- **Building families** (stage 5e, `FAMILIES` in `src/client/entityView.ts`): each building type has its stage pictures (site, frame, finished, charred), its width in cells and its lean. All stages share one scale and base point, taken from the finished picture. Missing pictures are stood in for in code: the Ember Lodge's site is its frame sunk into the ground, and the tower burns with the code fire and caves in. The tower leans back 40° rather than the shared 55° (`TOWER_LEAN_DEG`).
- **Unit sheets** (stage 5e): every role has its art in `ROLE_ART`: a still, an idle loop, a walk (a sheet, or the procedural walk on the still), an action and a death. Idles start on a random frame and play at 0.85× to 1.15× speed. Deaths play once, hold the last frame for 1.2 s, then fade over 0.8 s. Frame marks (`hit`, `release`, `beat` in the data files) fire effects as a sheet enters that frame. Big pose jumps get a warped in-between where it doesn't smear, and are slowed where it would.
- **Building effects** (stage 5e, `src/client/buildingFx.ts`): client-only particles and glows:
  - fire, smoke and embers on burning buildings;
  - chimney and roof smoke, sparks, braziers, the Truthsinger Lodge's spirit flames, and the Shade Lodge's wisp;
  - site dust and door puffs;
  - the unit action effects (hammer chips, spear flash, fireball, chant ring, staff glow).
  Flags, banners and pennants wave in the wind: masked pixels (`wind` boxes in `art/manifest.json`) are moved inside their own frame in the sprite shader. Everything scales with High and Low (`FX_HIGH`, `FX_LOW`). `?debug=fx` lays every building out with toggles, sliders and a particle and cost readout.
- **`?debug=anims`** shows one row per unit (idle, walk, action, death, plus the Kin's chop, carry and pray). In any game with it on, A makes the selected units play their action.
- **`?debug=sprites`** shows each sheet's raw cells, cleaned frames and final loop at game size and 4x with the pipeline's report, a scrub slider and a raw-order / my-order toggle, then the lodge pads before and after clearing, then everything else.
- **The planet** (`src/client/planetMesh.ts`, `src/client/shaders.ts`): the terrain mesh is drawn at twice the sim's grid with smooth (Catmull-Rom) heights and per-vertex ambient occlusion. The terrain shader blends 7 textures (grass, dry grass, sand, earth, rock, mossy rock, snow) by height, slope, moisture and noise, with texture bombing to hide tiling, a large-scale colour variation, bump from texture brightness, a wet sand band, and caustics on the sea bed, which is tinted turquoise to blue by depth. Water is coloured by depth, with vertex swell, scrolling wave normals, fresnel sky reflection, sun glint and sparkle, and shore foam. Lighting is a warm sun with golden hour near the terminator, a hemisphere sky light, a readable blue night, an atmosphere rim and aerial haze; sprites are lit and hazed the same way. ACES filmic tone mapping throughout.
- **Quality** (G key, HUD button, `?quality=high|low`, remembered in localStorage): High adds bloom, clouds and their shadows, the swell, extra wave layers and the bump. Low draws straight to the screen without those.

## Folder layout

| Path | Contents |
| --- | --- |
| `src/sim/` | Deterministic game rules: fixed-point maths, RNG, commands, checksum, planet, shared-point topology, sculpting, walking graph, pathfinding, entities, trees, Kin, match state and `step()` |
| `src/ai/` | The rival tribe's AI: reads the match and returns commands (never changes the state) |
| `src/client/` | Rendering (Three.js): terrain, sprites and decals, effects, input (camera, sculpting, selection, attack orders), HUD, minimap, debug views |
| `tools/` | Node scripts: the art pipeline (`process-art.mjs`) and the sine table generator |
| `art/raw/` | Original AI-generated art on magenta backgrounds |
| `art/manifest.json` | What each raw image is and how to process it |
| `public/assets/` | Processed, committed game assets plus `atlas.json` |
| `tests/` | Vitest tests for the sim and the art pipeline |
| `docs/` | This file, `BUILD_LOG.md` and the stage prompts in `prompts/` |
