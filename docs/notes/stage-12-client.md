# Stage 12, client part: the spell panel, icons and effects

Notes for the stage 12 build log entry, from the client part (12C). Built to
`docs/prompts/stage-12-full-spell-book-and-charging.md` (Parts 3, 4 and 8) as
changed by `docs/prompts/stage-12-amendment-spell-list.md`, on top of the sim
part (`docs/notes/stage-12-sim.md`). Client and tools only: nothing in
`src/sim/` or `src/ai/` changed.

## The spell panel (`src/client/spellBar.ts`, `src/client/spellPanelState.ts`)

- **Layout.** The stage 11 deck keeps its place (bottom centre, land tools
  under it). The spell plank now holds two rows of carved insets, one per
  kind, each with a small caption in its kind's colour: **Attack** (Spirit
  Bolt, Stinging Swarm, Sky Spear, Whirlwind, Ember Rain) and **People** (Call
  of Kin, Mist Veil, Spirit Ward, Trance Song) over **Land** (Land Bridge,
  Sinking Mire, Level Ground, Earthshake, Sea's Hunger) and **Great** (Night
  Raptor, Fire Mountain). Book order inside each group. No locked state.
- **Buttons** (46 px, were 52): the icon, the keycap (Q..P, or ⇧Q..⇧Y), the
  stored charges as pips up to the spell's maximum, and the conic ring filling
  toward the next charge (full when every charge is stored).
- **Charging** spells have a glowing rim that breathes while the spell draws
  mana and turns a steady gold when it is full. While a spell draws mana a
  faint stream of turquoise motes flows into it along a curve from the mana
  well at the top of the panel (an animated SVG path behind the buttons).
- **Readout** beside the well: "3 spells charging · 0.8/s each" (the income,
  doubled while the reserve pours in, split between the spells drawing), "All
  charged" or "Nothing charging · +1.5/s to the reserve".
- **Right-click** or **Ctrl+key** toggles charging (SetCharging through
  `game.ts`). **Left-click** or the **key** targets the spell; the same key
  again cancels. With no charge (or the Spiritcaller down) the button shakes,
  the "denied" sound plays and a small red note over it says why ("No charge
  yet: 40% of the first", "No charge: right-click to charge it", "The
  Spiritcaller is down").
- **Tooltips:** name and key, "N mana a charge · holds M", "Kind spell · range
  R · n of M stored", the one-line effect, and the charging state ("Charging:
  40% to the next (right-click to stop)" / "Not charging: right-click to
  charge it"), with the reason first when it can't be cast.
- **The hint.** On the sim's `chargeHint` the panel shows a turquoise bubble
  over it, "**Right-click** a spell to charge it", until a spell is toggled or
  16 s pass; the alert banner shows the same words, in the spirit style (not
  the red alarm).
- **Keys.** Spells 1-10 on Q W E R T Y U I O P, 11-16 on Shift+Q..Shift+Y;
  the planet reset is F9 (12A moved it and updated the key list; checked
  here). `spellForKey` in `spellPanelState.ts` is the one map; `game.ts` uses
  it. A test reads `game.ts`'s key handler and checks no other key takes a
  spell letter.
- **HUD layout.** The deck dock grew from 186 to 282 base px high
  (`DOCK_SIZE.deck`); the no-overlap test still passes at every screen.

## Icons (`tools/spell-icons.mjs`)

Six new glyphs in the stage 9 style (pale turquoise rune on the leather disc):
Call of Kin (a figure lifting its arms under rays of light), Mist Veil (a
closing eye over drifting bands of mist), Trance Song (a swirl with notes of
light), Sea's Hunger (a ragged round bite with waves in it, cracks running
off), Ember Rain (three burning stones on dashed trails, an impact), Night
Raptor (a spread-winged bird stooping). Ember Rain's stones are the lava
colour, like Fire Mountain's lava. `node tools/spell-icons.mjs` regenerated
them; the old ten icons came out byte-identical.

## Effects (`src/client/spellShow12.ts`, `src/client/raptorView.ts`)

On the stage 11 effects engine, scaled by High and Low like the rest. Every
cast keeps the stage 11 wind-up, release flash and streak (new spells got
their own colours in `SPELL_COLORS`).

- **Call of Kin:** a warm cone of light (a shader mesh: shafts of light
  sliding down, soft edges) over the ring for 2.8 s, motes drifting down it,
  a gold rune ring and glow on the ground, warm light, a flash and ring when
  it lands. Every Wanderer it wins lifts its arms for 1.3 s (`entityView`
  shows the dance sheet's arms-up frame, `liftNext`) with a warm glow and
  rising motes, then the usual "joined!".
- **Mist Veil:** silver mist rolling out from the ring and thinning over
  4.5 s, glints in it. Veiled units of ours are drawn see-through and
  shimmering (the Shade rule `entityView` already had, since the sim marks
  them `hidden`) with silver motes and a wisp of mist at their feet; a puff
  when veiled, the mist torn off with a glint when the veil breaks.
- **Trance Song:** three arms of golden notes of light (rune and star
  particles) spiralling up round the ring, a gold rune ring and haze; each
  entranced unit flashes gold, then carries a slow golden haze with two notes
  circling its head until it goes home (a scatter of gold then).
- **Spirit Ward:** the stronger shield look: the dome shines half as bright
  again, six rune pillars shoot up round its rim as it seals, and every
  warded unit carries its own shell of spirit light with runes flickering on
  it (the hit ripples on the dome stay).
- **Sea's Hunger:** the ground splits round the rim at the cast; while it
  sinks, earth and rocks break off the rim and slide in, cracks open across
  it, foam and spray wherever the ground has reached the sea, and a churning
  whirl of foam turns in the middle; when it is done, spray all round and a
  white ring, and the foam keeps turning for 6 s. A light rumble.
- **Ember Rain:** the sky over it glows red and ash drifts down; each stone
  shows for the 0.9 s before it lands, streaking down a slanted path (one
  wind per rain) as a white-hot core in an ember glow, with a fire trail
  (ribbon), flames and smoke behind it; each impact is a flash, a fireball,
  sparks, flying rock, dust, smoke, embers, a shockwave, a scorch, heat haze,
  a light pulse and a small shake.
- **Night Raptor** (`raptorView.ts`): drawn in code, not with the Kin art
  (`entityView` skips raptors). A spirit bird of light 4.6 cells across:
  about 40 feathers, each a quad with a procedural vane (quill, barbs, bright
  rim, shimmer), merged into a mesh per wing part (inner wing and hand, so
  the wing bends as it beats), a fresnel body, head and beak, bright eyes, a
  violet glow and light. It flies 2.8 cells up: beating its wings when it
  travels, soaring in slow circles while it waits, banking into turns, with
  violet trails from its wingtips, motes and the odd feather shed. A
  bird-shaped shadow (a shader on a ground plane) follows under it, its wings
  spreading and folding with the beat. A dive: wings swept back, it stoops on
  its prey and climbs again; the screech is a flash of light at its head,
  three rings of light, sparks, a light pulse and a small shake; the strike
  is a violet burst with feathers and dust. When its time ends or it dies it
  fades and grows in a burst of light, feathers and motes. Enemy raptors are
  drawn only where we can see.
- **Earthshake:** the fire fissures glow along their whole length for their
  8 s (lava, hot cracks and a glow on the ground, flames between each point
  and the next, embers, smoke, heat haze, up to six lights), fading out over
  the last 2 s; where a fissure is under the sea now, steam instead. Where the
  sea floods in: a hiss of steam, spray and a wet mark.
- **Spirit Bolt** (and every spell that sets a building alight,
  `spellBurn`): the building flares up (flash, a burst of flames and sparks)
  and burns harder for 2 s (3 s for the Bolt, with spirit-turquoise sparks in
  its fire); the burning itself is the stage 11 building fire, which shows
  while the sim's `fire` lasts.
- 12A's placeholders (the bolt hit and splash standing in) are gone.
- `?debug=fx` has a "stage 12" row to set people round the target before a
  cast: Wanderers, enemies (near, or 6 steps out for the raptor to hunt), and
  a squad of ours.

## Screenshots (`docs/screenshots/stage-12/`)

`before/`: the stage 11 bar from main. `after/`: the panel with four
spells charging (01), a tooltip (02, 03), each new spell mid-effect (04-09),
Earthshake's fire fissures and flood (10), and a Night Raptor hunting and
diving (11, 12). Chromium with SwiftShader at 1280 x 800, device scale 2;
spells cast through `?debug=fx` with people set round the target. The
one-time hint bubble did not show in the headless shot (it was checked by a
probe instead: the class and the alert text are set on `chargeHint`).
Known look: Call of Kin's beam seen from above reads as a warm disc of light
over the ring, which hides the Wanderers under it for its 2.8 s.

## Decisions

Where the prompt and the current game disagreed, the current game's way was
kept (the amendment wins over the prompt).

1. **Kind groups, not tiers; nothing locked.** The prompt's tier rows and
   locked state are gone (the amendment: every spell unlocked from the
   start). Spells are grouped by kind (attack, people, land, great) in
   spell-id order inside each group.
2. **Two rows.** Sixteen buttons in one row do not fit between the selection
   panel and the minimap at 1280 x 800, so the deck is two rows (attack +
   people, then land + great) and `DOCK_SIZE.deck` grew from 186 to 282 px
   tall. The layout no-overlap test still passes.
3. **The mana stream starts at a small mana well on the panel**, an echo of
   the top-bar orb, not at the orb itself: a line across the whole screen to
   the bottom panel would cross the play area. The well shows the readout
   ("3 spells charging", the share per spell, or what goes to the reserve).
4. **Keys.** Q..P for the first ten in id order and Shift+Q..Shift+Y for the
   rest, as `SPELL_KEYS` in the sim says; keycaps show Shift as a small arrow
   ("⇧Q"). Ctrl (or Cmd) + key toggles charging, as right-click does. The
   same key again while targeting that spell cancels targeting (as before).
   Planet reset stays F9.
5. **No charge.** The button shakes, the "denied" sound plays, and a short
   reason bubble shows over the panel for key presses too (the tooltip only
   shows on hover). Reasons: the Spiritcaller is down; not charging (right-
   click to charge it); or how far the first charge has got.
6. **The one-time hint** ("Right-click a spell to charge it") on the sim's
   `chargeHint` event shows both as a bubble over the panel and as a
   spirit-styled alert, so it is seen even with the panel's top covered.
   The bubble uses display toggling, not a fade, so it shows in headless
   screenshots too.
7. **Call of Kin's "lifting arms"** uses the arms-up frame of the existing
   `kin_dance` sheet for 1.3 s on each Wanderer won by Call of Kin (the
   `converted` event from tribe -1 that is not a chant). There is no
   dedicated sheet; units slide on while they hold the pose. This also
   applies to Wanderers won by other means from -1 except chant.
8. **Spirit Ward's stronger shield** is the stage 11 dome with a stronger,
   more saturated colour, light pillars at the cast, and a shell on each
   warded unit while `ward` lasts. Brightness was tuned down after the first
   screenshots came out white.
9. **Night Raptor is drawn in code** (`raptorView.ts`), not from the kin
   sheets: `entityView` skips raptor entities, so the raptor is not hoverable
   or selectable as a sprite. It follows its unit 2.8 cells over the ground
   with a bird-shaped shadow under it; a dive is played on `raptorDive`.
10. **Earthshake fissures** glow for the sim's fissure time and fade over the
    last 2 s; the flood on `fissureFlood` is steam and splash over the
    stage 11 water.
11. **Spirit Bolt burning buildings** use the stage 11 building fire (from the
    sim's `fire`) plus a flare on `spellBurn`; no new fire system.
12. **Brightness.** Several effects were first too bright in screenshots
    (beam, haze, raptor, ember stones); their lights and glows were halved.
    SwiftShader at about 4 fps makes trails look longer than in a browser.
13. **Before shots** were taken from a `git archive` of main in a scratch
    folder, not from this branch.
14. BUILD_LOG and DESIGN updates are left to the stage coordinator; this part
    only touches the client, tools, tests, screenshots and this note.
