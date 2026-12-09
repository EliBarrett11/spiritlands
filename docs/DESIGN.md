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
| Spear Lodge | 4 × 2 | 8 | 400 | Spearbearer | 1 Kin + 3 wood, 15 s |
| Ember Lodge | 3 × 3 | 10 | 400 | Emberthrower | 1 Kin + 4 wood, 20 s |
| Truthsinger Lodge | 3 × 3 | 10 | 400 | Truthsinger | 1 Kin + 4 wood, 20 s |
| Shade Lodge | 4 × 3 | 8 | 400 | Shade | 1 Kin + 3 wood, 15 s |
| Lookout Tower | 2 × 2 | 4 | 250 | | |

- **Training:** `Train` (building, count) queues up to `TRAIN_QUEUE_MAX` (5) units at a finished unit lodge, paying the wood for each as it is queued. The next free Kin (not building, not moving) walks in at the door, and the unit steps out exactly `trainTicks` later. A fire or wreck clears the queue, and the wood is lost.
- **Units and health** (`MAX_HP` in `src/sim/spirit.ts`): Kin 100, Spiritcaller 300, Wanderer 100, Spearbearer 200, Emberthrower 150, Truthsinger 120, Shade 120. Trained units are selected and moved like Kin. They don't gather, build or pray. Spearbearers fight (stage 6, below); the other units' powers come later.
- **Solid buildings** (`src/sim/solid.ts`, stage 5d): every lodge (site, finished or burning) and the Spirit Circle mark their footprint nodes in `blocked`, which A* treats as walls. `blocked` is rebuilt from the entities whenever a building appears or goes, so it isn't part of the checksum. Each lodge has one door node just outside its footprint, on the side it faces; the circle has its prayer ring (26 to 36 tenths of a step from its centre). A path goal inside a building is moved to the nearest free node. Units standing on a new footprint are pushed to the nearest free node in id order, and units whose path crosses it plan again. A placement is refused if the footprint covers trees, piles, locked ground, another lodge's door or the prayer ring, if it has no free door (`SPOT_DOOR`), or if blocking it would split the free land touching it, walling off a door or a pocket of ground (`SPOT_SEALS`). The build tool shows a red ghost and says why.

## Tribes, combat and the rival AI (stage 6)

- **Two tribes.** The player is the Bison Clan (tribe 0, red); with a rival (`createMatch(seed, { rival: true })`, on in the game unless the page has `?rival=off`) the Heron Clan is tribe 1 (blue). The rival's home is the flat spot scoring at least 3/4 of the best home score that lies farthest from the player's (walking distance), and it starts with the same kit: circle, Spiritcaller, Kin, wood and two forests nearby. One group of Wanderers starts near each home.
- **Tribe colour** is drawn by the sprite shader: pixels the art pipeline marked as pure (r, 0, 0) take the tribe colour at the same brightness. Kin, the Spiritcaller, all four trained units and all buildings are recoloured; Wanderers, trees and stumps never are.
- **Health:** Kin 100, Spearbearer 200, Spiritcaller 300, hut 300, Spear Lodge 400. The Spirit Circle can't be damaged.
- **Spearbearers** (`src/sim/combat.ts`) hit for 12 (`SPEAR_DAMAGE`) once a second (`ATTACK_TICKS` = 10). The blow lands `HIT_TICK` (5) ticks into the swing, matching the attack animation. Reach is 1.6 steps (`MELEE_TENTHS`), so one cell including diagonals. A building's distance is to its nearest footprint point.
- **Orders:** `Attack` (units, target: a unit or building) and `AttackMove` (units, point: walk there, fighting anything met on the way). In the game: right-click an enemy to attack; A then right-click the ground to attack-move. `Guard` (units, point, radius ≤ 20) is used by the AI: the units hold the point and fight anything within the radius.
- **Auto-fight:** an idle, guarding or attack-moving Spearbearer takes on the closest enemy within 6 cells (`AUTO_RANGE`; the guard radius if guarding). It gives up once the target is more than 4 cells (`LEASH_EXTRA`) beyond that range from its post, then walks back. Targets are picked deterministically: the closest enemy unit, then the closest building; ties go to the lowest id.
- **Fleeing:** a Kin with an enemy warrior within 5 cells (`FLEE_RANGE`) drops what it is doing and runs to its Spirit Circle. After 10 s (`FLEE_TICKS`) it goes back to what it was doing (gathering, building or praying), or idles.
- **The Spiritcaller hits back** with her staff for 6 (`STAFF_DAMAGE`) once a second at any enemy in reach that is attacking her.
- **Raided buildings** catch fire as they lose health (drawn only). At 0 a finished building burns for 4 s (`BURN_TICKS` = `WRECK_TICKS` = 40), collapses and is removed. Its Kin spill out and flee, and its training queue is lost. A building site at 0 is simply removed.
- **Deaths** use the death sheets; bodies fade (stage 5e).

### The rival AI (`src/ai/rival.ts`)

The AI runs in the client. It only reads the match and returns commands for player 1, stamped 2 ticks ahead (`COMMAND_LEAD`), which go through the same queue as the player's. It keeps no state, uses no randomness and never changes the match. Every 2 s (`AI_THINK_TICKS`):

| Rule | Detail |
| --- | --- |
| Build | A hut whenever it has 5 wood and fewer than 10 lodges (`MAX_LODGES`), one site at a time, on the first valid spot found outward from home (4 to 16 cells). From 4 huts (`SPEAR_AFTER_LODGES`), a Spear Lodge comes first. |
| Train | Spearbearers at the Spear Lodge, one at a time, up to 6 (`MAX_SPEARS`), only while it has more than 8 Kin (`TRAIN_MIN_POP`). |
| Pray | Up to 3 Kin (`PRAYERS`) pray, only from 10 Kin (`PRAY_MIN_POP`); below that, praying Kin are sent back to chop. |
| Convert | The Spiritcaller walks to the nearest Wanderer within 20 cells of home (`CONVERT_RADIUS`), then walks home. |
| Guard | Spearbearers get `Guard` at home with radius 12 (`GUARD_RADIUS`). |
| Never | It casts no spells and never attacks the player. |

From seeds 42, 7 and 4242 it reaches 10 huts, a Spear Lodge and 6 Spearbearers in about 15 minutes, at roughly 1 ms of thinking every 2 s.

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

## Art and rendering

The client only; none of this touches the sim or its determinism.

- **Art style (stage 5c):** detailed painted art, scaled down smoothly (lanczos with a light sharpen) and drawn with nearest-neighbour magnification so it stays crisp up close. People are about 128 px tall, trees about 256 px, buildings about 320 px wide, terrain textures 1024 px and seamless. `npm run art` (`tools/process-art.mjs`) builds `public/assets/` from `art/raw/` using `art/manifest.json`. Pure tribe red in the art is marked for recolouring per tribe.
- **Animation sheets** (stage 5d; `tools/anim-sheets.mjs`, `src/client/anims.ts`): the v4 8-frame sheets (Kin walk, Kin carrying, chop, pray, Spiritcaller walk and cast, Wanderer walk) are cleaned (background, cell lines, frame numbers), measured, scaled to match the standing picture, anchored at the feet, checked for facing, duplicates and order, colour-matched and timed. Each gets a strip in the atlas and a data file (`public/assets/anims/<id>.json`) with per-frame timing and marks. Walks play by ground covered (one loop is `cycleBodyHeights` of ground, so feet don't slide); the chop plays one cycle per axe stroke of the sim's chop timer (`CHOP_STRIKE_TICKS`), with the hit frame landing on the stroke, chips and a small tree shake; the cast maps the sim's cast timer so its release frame lands on the release tick; prayer eases in, loops and eases out. Changes of animation cross-fade (dithered). No procedural bob is added on top of a sheet. Carrying Kin use `kin_carry_walk` moving and `kin_carry_idle` standing. Animation only reads the sim, so it can't affect determinism.
- **Procedural poses** (`src/client/poses.ts`) still animate states without a sheet from the single picture: idle breathing, being thrown, dying, converting and the hit flash.
- **Lodges have stage pictures** (stage 5d): site while levelling and hauling, frame while building, then the finished hut; a fire darkens the hut, then shows the charred picture, which stays a few seconds after the sim removes the lodge. All four share one frame, scale and base point. Each change cross-fades with a dust puff and a gentle settle. Buildings stand straight on the terrain with no pad drawn in code, only a soft contact shadow (`CONTACT_SHADOWS`); the site and frame pictures still carry their painted pad (clearing it chewed the art; see BUILD_LOG stage 5d). `?debug=stages` lays every stage out on the ground.
- **Depth sorting** (stage 5d): sprites are drawn far to near by their base point (buildings by their footprint's middle) without writing depth, testing only against the terrain, so a unit behind a hut is hidden by it and one in front isn't cut by it. Own units hidden behind a building or tree get a faint tribe-coloured silhouette (`SILHOUETTES`).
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
