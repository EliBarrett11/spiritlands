# Stage 11, part 5: effects

Notes for the build log. Client only: nothing under `src/sim/` or `src/ai/`
changed, and the effects only read the match (a test plays a battle and every
spell with the effects watching and checks the state checksum is the same as
without them).

## What was built

**The engine** (`src/client/fx/`, one `FxEngine` owned by `SpellFx` and shared
by `UnitFx`, `BuildingFx`, `SpellShow` and the dust puffs):

- `particles.ts`: GPU particles. The CPU writes each particle once, when it is
  born (position, velocity, life, sizes, colour ramp, atlas tile, flipbook,
  drag, gravity toward the planet's centre, wander, spin or velocity stretch,
  minimum pixel size, the ground height under it) into a ring buffer; the
  vertex shader works out where it is now in closed form, so nothing is
  updated per frame on the CPU. Two pools in two draw calls: an alpha pool
  (smoke, dust, debris, mud: lit by the sun, the night and the point lights)
  and a glow pool (fire, sparks, magic: premultiplied, each particle anywhere
  from additive to alpha, so fire can have dark smoky tips). Particles fade
  out where they meet the ground (the ground height they carry) and, on High,
  softly against the terrain's depth.
- `textures.ts`: every texture made in code at start-up. A 4 x 4 atlas
  (glow, spark, two smokes, four flame flipbook frames, star, ring, rune, rock,
  leaf, dust, bubble, streak), a tiling noise texture (two fBm channels, ridged
  noise, cells) and 17 HDR colour-over-life ramps (fire, the Emberthrowers'
  hand fire, embers, smoke, dust, spirit, flash, lava, steam, splash, gold,
  violet, ash...).
- `ribbons.ts`: camera-facing trails in one draw call: flame and smoke trails
  behind fireballs and lava bombs, spirit streaks, and static branching
  lightning.
- `groundFx.ts`: marks on the ground in one draw call, as projected decals:
  each mark draws a box round its patch, and each pixel rebuilds the terrain
  point behind it from the half-size terrain depth pre-pass, so a mark hugs
  hills and the planet's curve at any size and hides behind hills in front.
  Kinds: light pools, glowing scorch, shock ripples, lava (dark crust, bright
  rivers, flowing), bubbling mire, glowing cracks, ward runes, cooled rock,
  dust rings, wet ground. They are seeded by world position, so the per-point
  marks of a lava flow or a mire join into one surface.
- `lights.ts`: the point-light pool. Everything that glows offers a light each
  frame; the pool joins lights close together (a squad's hands, a burning
  village) into one, picks the brightest few by screen importance for real
  (8 on High, 4 on Low; uniforms read by the terrain and sprite shaders through
  one `fxPointLights()` call each) and fakes the rest as glow decals. A soft
  ceiling keeps many lights in one spot from washing it out.
- `distort.ts`: the terrain depth pre-pass (half size; the decals use it on
  both levels, soft particles on High) and, High only, heat haze and shockwave
  ripples drawn as screen offsets into a half-size target and applied by a pass
  in the existing composer, before the bloom.
- `engine.ts`: quality levels, the effects clock (stops while paused), and the
  building blocks every effect is made of: flames, embers, sparks, smoke,
  dust, debris, splashes, flashes (with a short light), shockwaves, heat,
  scorch, timed marks and lights.
- `emberHands.ts`: where an Emberthrower's two hands are on each frame. The
  sheets carry no hand marks, so **the anchors were measured by eye** on the
  v5 sheets (idle, all 8 walk frames, all 8 throw frames, ragdoll). The turn,
  hurt, pray and land sheets use the idle pose's hands, which is close enough
  for a fireball the size of a head.
- `fxPanel.ts`: the `?debug=fx` page's new panel (see below).
- `dust.ts`: the old dust puffs, drawn by the engine.

**Emberthrowers** (`unitFx.ts`): both hands burn all the time: a hot core,
a flame glow, licking flipbook flames rising, embers, a thread of smoke, a warm
light on the ground and (High) heat haze. During the throw the fire is drawn
across from the other hand into the throwing hand's growing fireball (frames
1-3), the hand is empty just after the release and reignites over the
follow-through. In flight: a bright core, flame and smoke ribbons, shed
flames, smoke and embers, a moving light. Impact: flash, flame burst, sparks,
embers, smoke, clods, shock ripple, heat, a glowing scorch that cools; into
water it is a splash and a hiss of steam.

**Spells** (`spellShow.ts`, `spellFx.ts`): every spell has a wind-up at the
Spiritcaller (her staff glows in the spell's colour, motes spiral into it, a
rune ring turns at her feet), a release (flash at the staff, sparks, a ripple
at her feet, a streak of light to the target), its effect, and an aftermath.

| Spell | Effect | Aftermath |
| --- | --- | --- |
| Spirit Bolt | an orb with a spirit trail; blast: flash, ripple, sparks, crackling arcs over the ground, motes | scorch, rising motes |
| Stinging Swarm | a breathing cloud of dark specks and glints circling at many heights, a haze, chasers round every panicking unit | the cloud's shadow |
| Sky Spear | sky darkens over the target, a storm of flickers; branching lightning from high up, a blinding flash and light, sparks, clods, dust, ripple | a burning, smoking scorch |
| Spirit Ward | a dome: hex shimmer, a band of turning runes, a fresnel edge; blows ripple across it where they land | runes on the ground |
| Whirlwind | a tall leaning funnel (two twisting layers), dust climbing it, leaves and stones flung round, dust round its foot | |
| Sinking Mire | dark wet mud over the ground the spell turned to mire, bubbles, steam, plops | |
| Earthshake | rolling ripples every half second, dust walls at the front, rocks falling in dust, glowing cracks, camera shake | |
| Fire Mountain | rising: dust, rocks, glowing cracks, smoke; erupting: ash plume glowing red from beneath, lava fountain, burning bombs with flame trails, embers, volcanic lightning, heat haze, a big warm light | lava with a dark crust and bright flowing rivers, embers, smoke; cooled rock with faintly glowing cracks |
| Land Bridge | dust, stones and spray along the rising front, a rumble | |
| Level Ground | a warm glow over the area being planed, a rolling bank of dust at its rim, dust and stones thrown outward | dust ring |

**Elsewhere**: hit flashes and sparks, death dust, conversion and
Truthsinger chant glow, layered building fires (flames, roof tongues, embers,
smoke, sparks, light, heat), campfires and Ember Lodge fire pits, lit hut
doorways at night, water splashes.

**Night**: lights and glows are stronger at night: `uFxNight`
(`FX_NIGHT_BOOST`, 2.2 here but lowered to 1.0 at the merge because it lit the whole village; `setFxNightBoost()`, driven by the Night brightness setting) multiplies every
point light and glow decal by `mix(uFxNight, 1, daylight)`, the same daylight
term the terrain and sprite shaders use; glowing particles get a third of it.

**Debug**: `?debug=fx` keeps the old effects test page and adds a panel: every
spell (grows the tribe once, fills the mana, casts at a spot in front of the
camera), an Ember squad, a 12 v 12 Ember battle, Truthsingers, every one-off
effect from a made-up event (fireball impact, bolt blast, sky strike, splash,
death, conversion, chant conversion), day/night, near/mid/far zoom, High/Low,
and a readout (particles alive per pool, ribbons, marks, lights offered and
lit, fx CPU ms, draw calls).

## Budget

Set in `FX_QUALITY` (`src/client/fx/engine.ts`); Low is picked with the
existing High/Low setting.

| | High | Low |
| --- | --- | --- |
| Spawn density (share of each effect's particles) | 1 | 0.45 |
| Alpha particles alive, at most | 8,192 | 3,072 |
| Glow particles alive, at most | 16,384 | 6,144 |
| Distortion particles | 512 | none |
| Real point lights (rest faked as glow decals) | 8 | 4 |
| Soft particles (fade against terrain depth) | yes | no |
| Heat haze and shockwave distortion | yes | no |
| Smallest particle on screen | 5 px | 4 px |
| Draw calls added | 4 (alpha, glow, ribbons, marks) + depth pre-pass + distortion target + 1 composer pass | 4 + depth pre-pass |

GPU cost per particle is one instanced quad (4 vertices, 7 vec4 attributes, no
per-frame upload: only newly born particles are uploaded, as a sub-range of
the ring buffer). The depth pre-pass draws the visible terrain patches again
at half size with a plain depth material; the distortion target is half size.

## Measured

A 30 v 30 battle (two thirds Emberthrowers, so about 40 pairs of burning
hands, fireballs in the air, impacts and scorches) at mid zoom (camera 26 cells
away), on top of the 46 units the world starts with: 106 kin. Measured
headless in Chromium with SwiftShader at 1280 x 800 (`renderer.info`, the
effects' own stats), over 120 frames per level:

| | High | Low |
| --- | --- | --- |
| Effects CPU per frame (update + lights + trails + pre-passes), mean / max | 0.99 ms / 4.2 ms | 0.90 ms / 2.9 ms |
| Alpha particles alive, mean / max | 209 / 277 | 119 / 172 |
| Glow particles alive, mean / max | 2,260 / 2,729 | 1,304 / 1,619 |
| Ribbon vertices, max | 414 | 706 |
| Ground marks, max | 48 | 60 |
| Lights offered / real | 49 / 8 | 44 / 4 |
| Draw calls, whole frame / with the effects hidden | 154 / 150 | 137 / 133 |

The pools run at about a sixth of their caps in this battle, so a much bigger
fight (or a Fire Mountain erupting in it) still fits. The CPU side costs
about a millisecond because particles are written once and never touched
again. In a software renderer the frame times themselves mean nothing; on a
mid-range laptop GPU the cost is fill rate (overlapping soft quads at
the hands and in smoke), which is what the density, caps and smallest-size
settings trade off. (With the effects hidden the count still includes the
depth pre-pass and the composer passes; the effects' own draw calls are the
four pools.)

## What art would lift it

- Real flipbook flame and smoke sheets (8 x 8 frames, hand-painted or
  simulated) instead of the procedural ones: the biggest single step up for
  fire, the ash plume and the whirlwind.
- Hand marks in the Emberthrower sheets (a pixel of a key colour, or a JSON
  of anchors per frame) instead of anchors measured by eye.
- A lightning strip texture and a ward rune alphabet drawn to match the
  sprites' style.
- A depth or height channel for the unit and building sprites, so particles
  could fade softly against them too (now only against the terrain).
- A few hand-drawn ground decals (scorch, crack, mud) to mix with the noise.

## Problems and limits

- Sprites don't write depth, so soft fading is only against the terrain; a
  ground mark can't hide behind a building (marks draw before the sprites, so
  sprites still cover them).
- Decals are projected along the ground's average slope round them, so a
  very big mark on rough ground can smear a little on steep slopes.
- The headless screenshots step the sim tick by tick and freeze time between
  frames, so ribbons that are smooth in play can look straight in stills.
- Fire on bright daytime grass: many additive flames over a light ground
  wash out to cream under the ACES tone mapping. The hand fire therefore has
  its own deeper ramp and is mostly alpha-blended; the general fire ramp was
  pulled toward orange for the same reason.
- GPU cost was measured in a software renderer (SwiftShader); the draw call,
  particle and triangle counts are exact, the milliseconds are only relative.
