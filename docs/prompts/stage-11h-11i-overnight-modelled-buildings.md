# Spiritlands: overnight run, prompts 11h and 11i (every building modelled, the old buildings removed)

Elliott is asleep for about 7 hours. Work through this on your own from start to finish:
- **Don't stop to ask questions.** When something is unclear, make the sensible choice that best fits the goal, write it under "Decisions" in that stage's build log entry, and carry on.
- **Commit after each stage and each building.** Push to main only when `npm test`, `npx tsc --noEmit` and `npm run build` all pass. If a push is rejected, merge main in (never force-push, never overwrite) and re-run the tests.
- **Never leave main broken.** If something can't be finished, ship what works, and log what's left and why.

This is client-only work: change nothing in src/sim/. The determinism, replay and rivalry tests must still pass.

Read docs/DESIGN.md and docs/BUILD_LOG.md first (the 11c, 11e, 11f and 11g entries), then docs/prompts/stage-11g-modelled-lodge-trial.md, docs/prompts/art-v7-building-textures.md and docs/notes/buildings-modelled-plan.md. Save this prompt as docs/prompts/stage-11h-11i-overnight-modelled-buildings.md.

## Step 1: Finish 11g
If stage 11g (the modelled Lodge trial) isn't fully done and pushed, finish it first, following its prompt: the texture pipeline, the kit, the modelled Lodge, the pixel look, tests, screenshots and the build log. Then go on.

## Step 2: Prompt 11h, every building modelled, old buildings removed

### The goal
Elliott has chosen the modelled buildings. Every building becomes a real low-poly 3D model built from the 11g kit and textured with his v7 art (`art/raw/v7/`, all 34 textures and decals). It is drawn with the 11g pixel look. The painted and projected buildings are removed completely, not kept as options.

### Size rule
**Every door is exactly one Kin tall (0.6 steps), and each building is sized from its door.** Players said the buildings were too large. Footprints in the sim don't change; buildings just fill less of them. Every building with a door has a test that its opening is 0.6 tall (±2%) at the sim's door node.

### The buildings
Build each one from the parts list in docs/notes/buildings-modelled-plan.md. A short copy is at the end of this prompt. The numbers there, apart from the Lodge's, are a first draft: scale each building so its door is one Kin tall, then tune proportions against Elliott's v6 painting of it (`art/raw/v6/<id>_4v.png`) from the default camera.

Work in this order, committing after each:
1. **Truthsinger Lodge**
2. **Ember Lodge.** Tone the plain `clay` darker and browner than `clay_hot` so the cracked walls stand out.
3. **War Lodge.** Tone `sand` towards the planet's dry-earth colour so the yard doesn't glare.
4. **Shade Lodge**
5. **Tower.** The manned unit stands visibly on the open deck, as in 11e's rules.
6. **Dock.** The land shed has its door inland, and the slipway on wet stilts faces the water (the sim's `SPOT_SHORE` side). A waiting canoe lies past its end.
7. **Balloon Lodge.** The painted balloon on the deck hides while a built balloon waits in front of the ramp.
8. **Spirit Circle.** Its stones are at about 1.6 steps radius and units pray outside them on the sim's ring. The great totem has `totem_face` on the front, and `spiral` and `banner_tall` on the back.
9. **Campfire.** The fire stays the existing effect.

Each building:
- Shows `?debug=model` beside its painting.
- Has every part touching the one below it (no floating), and nothing above its highest part.
- Is built deterministically from its seed.
- Uses tribe colour on its cloth parts.
- Glows at night where it has windows, lanterns, braziers or spirit lights.
- Has its living parts (cloth, feathers, pennants, the balloon) swaying.
- Keeps its existing smoke and fire effects, placed on the model's anchors.

### Building sites, burning and collapse (every building)
- A site assembles from the bottom up as building progress rises: footing, posts and walls, then doors and windows, roof pieces one by one, then crowns and lanterns. This replaces the scaffold sprites.
- Burning darkens parts towards charcoal with glowing edges. Charred sinks the roof. Collapse drops the parts in order with dust over the existing 4 s.

### Removing the old buildings
Remove from the game:
- the building sprites (the Flat look for buildings);
- the 11c, 11e and 11f shape and projection code (`src/client/proxy/`, the building parts of `src/client/relief/`, `public/assets/buildings6/`, the proxy files and their debug pages);
- the "Buildings" Flat/Relief/Shapes setting, Shift+B, `?buildings3d=`, the Lodge style setting and the foundations;
- their tests.

**Keep:**
- **Tree and unit relief:** trees, stumps, wood piles and units still use relief. Only the building parts go.
- **Elliott's art files:** `art/raw/v5/`, `art/raw/v6/` and the back pictures stay in the repo, unused. Don't delete art.
- Anything else that still uses the code. Check with tsc and the tests before deleting each piece.

**Replace:**
- **Portraits:** the Build menu, the building panel portraits and the minimap icons, if any use pictures. Use small renders of each model at the default camera angle, made once at load into an atlas.
- **Placement ghost:** the model, see-through, tinted green or red.

**Check:** a building type with no model must never appear invisible. Add a test that every building type in the sim has a model.

### Speed
- One instanced mesh per building type for the solid parts, plus one each for cloth and feathers.
- Beyond the mid zoom, use a simpler version of each model (fewer logs, stones and feathers, merged).
- The 61-building, 400-tree test village (`scripts/perf3d.cjs`) must be no slower than stage 11f. Write the frame times.

### Tests
- Every building type has a model.
- Door heights.
- The no-floating test for every building.
- Seed determinism.
- Rendering stability: a fixed point on each building keeps its colour every 5° round and at three zooms (the 11f test).
- The Tower stand, Dock orientation and Balloon Lodge rules.
- The Spirit Circle size, and praying units outside the stones.
- No building assets left loading from the removed folders.
- Keep `npm test` under 90 seconds.

### Screenshots and log
- Into docs/screenshots/stage-11h/:
  - every building on a turntable at 0°, 90° and 180°, by day and at night, each with a Kin in or beside its doorway for scale;
  - a whole village at the default angle and turned 45°;
  - a site assembling at 0%, 50% and 100%;
  - a burning building;
  - a manned Tower, a Dock with a canoe, and a Balloon Lodge.
- Add a stage 11h entry to docs/BUILD_LOG.md: sizes per building, decisions, what was removed, frame times, and anything weak.
- Update docs/DESIGN.md, replacing the 11c, 11e and 11f building sections with one "Modelled buildings" section.
- Commit and push.

## Step 3: Prompt 11i, polish and extras (use the rest of the night)
Work through these in order. Commit each one separately, and push whenever everything is green. Stop when you run out of time, and log what's done.
1. **Weak textures at game size.** Claude Code found rope, logs, window, lantern and feathers weak when shrunk. Don't ask for new art. Improve them in code:
   - Rope: draw it procedurally in the shader as twisted strands in rope colours.
   - Logs and bark: add stronger bark bump and vary each log's tint.
   - Window and lantern: shrink them with a sharpening filter before the palette step, and add a soft glow halo at night.
   - Feathers: shrink with an outline that keeps their silhouette, and add a lighter spine.

   Show before and after on `?debug=textures`.
2. **Grounding.** Add contact shadows sized to each model's real footprint, plus a little dark ambient occlusion where walls meet the ground.
3. **Night.** Tune the windows, lanterns and braziers so a village at night looks warm and cosy and the light pools reach the ground. Then tune the Spirit Circle's cyan glow and the balloon's burner.
4. **Pixel look tuning.** Check the outline colour and thickness, the number of light steps and the texel size against the unit sprites at three zooms. Pick the best settings, and log the comparison shots.
5. **Variation.** Give each building of a type a seed from its sim id, so neighbouring Lodges differ slightly: log lean, stone placement, feather order. The footprint and door never change.
6. **Speed check on Low quality,** and a frame-time table in the build log.
7. **A summary for Elliott** at the top of the stage 11i build log entry covering:
   - what changed overnight;
   - the live link;
   - what to try first;
   - the screenshots to look at;
   - every decision you made that he might want to change;
   - anything that needs new art from him.

## Parts lists, short copy (full version in docs/notes/buildings-modelled-plan.md)
Size each one by the door rule.
- **Lodge:** as built in 11g.
- **Truthsinger Lodge:** the Lodge kit 1.15× wider, a low dome roof of 4 thatch skirts with two blue rings and a cross band up to a raised turquoise medallion with a feather ring, a double door with two carved posts, `spirit_eye` on the back wall, and 4 windows.
- **Ember Lodge:** a stone plinth, log corner posts with turquoise caps, `clay` walls with `clay_hot` on the sides and back, a square thatch hip roof with `banner_tall` at the corners, a round stone fire pit on the roof with glowing embers, 4 clay vent tubes to the corners, a door with `banner_door`, and 2 clay braziers.
- **War Lodge:** a `sand` yard, a front log fence and gate with 2 torch posts, three thatched log wings in a U (the back one taller with a gable), `crossed_spears` and `banner_tall` over the back door, a fixed feather crest on the ridge, and a `target` on a stand, a practice dummy and a spear rack in the yard.
- **Shade Lodge:** four poles with turquoise caps, a `cloth_blue` tent box with a pyramid roof sagging between the poles, a front entrance with the flaps tied back and a dim glow, a back smoke vent and a feather-and-tusk charm.
- **Tower:** four log legs on stones with cross braces and rope joints, a front ladder, a `planks` deck with a top rail on 4 corner posts (open so the unit shows), a tall back-right pole with a `pennant` and a feather crown, and a lantern on the front-left post.
- **Dock:** on land, a stone plinth under a `woven` shed with a gabled thatch roof, a feather crown and an inland door. Over water, a `planks` slipway sloping down on `wet_wood` stilts, a canoe (`canoe_top` on a simple hull), a side walkway with a rope rail and an end lantern post.
- **Balloon Lodge:** a round plank deck on short posts and stones, a railing ring with `banner_tall` pieces, a front ramp with 2 lantern posts, a small round storage hut at the back (the Lodge kit at 0.4×) with rope coils and bales, a mast with a feather crown, a `woven` basket and a half-filled `patchwork` balloon that breathes.
- **Spirit Circle:** a `stone_floor` disc, 7 `standing_stone` blocks in a horseshoe with `diamond_glyph` decals and blue rope-tied bands, 3 front steps, 2 cyan lantern posts, a great totem about 2× the stones' height (`totem_face`, `spiral`, `banner_tall` and a feather headdress), and a round altar with the `flame_cyan` effect.
- **Campfire:** a ring of 10 `stones`, a log seat with a `band_blue` wrap, 2 `cloth_blue` bundles, a spit on 2 forked sticks and crossed fire logs.

# Spiritlands: overnight follow-up, a shorter polish and then the spell book (prompt 12)

Run this straight after the overnight buildings run (stage-11h-11i-overnight-modelled-buildings.md). The same unattended rules apply:
- **Don't stop to ask questions.** Make the sensible choice, write it under "Decisions" in the build log, and carry on.
- **Commit after each step.** Push to main only when `npm test`, `npx tsc --noEmit` and `npm run build` pass.
- **Never force-push and never leave main broken.** If a push is rejected, merge main in and re-test.

## Change to the overnight plan: keep 11i short
Elliott wants spare time spent on spells, so stage 11i gets a fixed amount of work:
- Do only its items 1 to 4: weak textures in code, grounding, night glow, and pixel-look tuning. Give them about 1.5 hours in total.
- Skip items 5 and 6, but list them in the build log as "next".
- Still write item 7, the summary for Elliott, before moving on.
- If 11i is already past item 4 when you read this, finish the item you're on, write the summary, and move on.

## Then: prompt 12, the full spell book and per-spell charging
Follow docs/prompts/stage-12-full-spell-book-and-charging.md in full. Its check for a "stage 11" build log entry is met, because stages 11 to 11i are all there.
- It was written before stages 11b to 11i. Wherever it disagrees with the current game (names, the spell bar layout, effects code, unit types), keep the current game's way and note it under Decisions.
- The sim rules matter most here. Spells and charging change `src/sim/`, so keep it deterministic: integer maths only, no `Math.random` or time, commands stamped ahead, and the checksum covering the new state. The determinism, replay and rivalry tests must pass before every push.
- Work in this order, committing after each:
  1. charging;
  2. the new spells in small groups;
  3. the spell panel;
  4. effects;
  5. the rival AI;
  6. balance;
  7. tests;
  8. screenshots and docs.
- If time runs out partway, push the last green state and put a clear list of what's done and what's left at the top of the stage 12 build log entry.

## When everything stops
At the very top of docs/BUILD_LOG.md, add a short "Overnight summary" for Elliott covering:
- what was finished;
- what's left;
- the live link;
- what to try first;
- every decision he might want to change.
